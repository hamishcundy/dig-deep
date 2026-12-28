import { ECONOMY, ORES } from '../config';
import { isIos } from '../pwa';
import { PROGRESS_KEY } from './progress';
import { parseSave, SAVE_KEY, SPOT_KEY, stopSaving, type SaveData } from './save';

// Copies of the game: the last save that opened, the game before this one, and
// backup files. A copy holds the save and progress exactly as stored, so an old
// one loads the same way an old save does.

export interface GameCopy {
  at: number; // when it was copied, ms
  save: string;
  progress: string | null;
}

const LAST_GOOD_KEY = 'digdeep-lastgood';
const PREVIOUS_KEY = 'digdeep-previous';
const BACKUP_AT_KEY = 'digdeep-backup-at'; // when this world was last saved to a file: { seed, at }
const MAX_FILE = 1_000_000; // bytes; a backup is about 30 KB, or 120 KB with an asteroid field

export const lastGood = (): GameCopy | null => readCopy(LAST_GOOD_KEY);
export const previousGame = (): GameCopy | null => readCopy(PREVIOUS_KEY);
export const openCopy = (copy: GameCopy): SaveData | null => parseSave(copy.save);

// The game in storage now: the last surface stop.
export function currentGame(): GameCopy | null {
  const save = read(SAVE_KEY);
  return save ? { at: Date.now(), save, progress: read(PROGRESS_KEY) } : null;
}

// The current game, unless it's a new world nobody has dug in yet, which isn't
// worth keeping. A save that won't open counts as played.
export function playedGame(): GameCopy | null {
  const game = currentGame();
  const stats = game && openCopy(game)?.stats;
  // Saves from before `deepest` was recorded read as 0, so check the rest too.
  const untouched =
    stats && stats.deepest === 0 && stats.money === ECONOMY.startMoney && stats.cargoCount === 0 && !stats.items.length && Object.values(stats.levels).every((n) => n === 0);
  return untouched ? null : game;
}

export function keepLastGood(): void {
  try {
    const game = currentGame();
    if (game) localStorage.setItem(LAST_GOOD_KEY, JSON.stringify(game));
  } catch {
    // storage full: keep the older copy
  }
}

// The game that becomes the previous game if `next` takes over: none if nothing
// has been played, or if `next` is the very same save.
export function movedBy(next: GameCopy | null): GameCopy | null {
  const played = playedGame();
  return played && played.save !== next?.save ? played : null;
}

// Swaps the game in storage for another (null for a new world), keeping the
// current one as the previous game. All or nothing: if storage is full, nothing
// changes and it returns false. The page must reload after it works.
export function replaceGame(next: GameCopy | null): boolean {
  const moved = movedBy(next);
  let previous = read(PREVIOUS_KEY);
  if (moved) previous = JSON.stringify(moved);
  else if (next && next.save === previousGame()?.save) previous = null; // it's the current game now
  const changes: [string, string | null][] = [
    [PREVIOUS_KEY, previous],
    [SAVE_KEY, next?.save ?? null],
    [PROGRESS_KEY, next?.progress ?? null],
    [SPOT_KEY, null],
  ];
  const before = changes.map(([key]): [string, string | null] => [key, read(key)]);
  try {
    write(changes);
  } catch {
    try {
      for (const [key] of changes) localStorage.removeItem(key); // make room to put them back
      write(before);
    } catch {
      // storage blocked, so there was no game to lose
    }
    return before.every(([, value]) => value === null) && next === null;
  }
  stopSaving(); // the running game must not write over it before the reload
  return true;
}

// --- Backup files ---

// Must be called from a tap. Returns false if the player backed out.
export async function saveBackupFile(): Promise<boolean> {
  const game = currentGame();
  if (!game) return false;
  const now = new Date(game.at);
  const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
  const text = JSON.stringify({ game: 'dig-deep', backup: 1, at: now.toISOString(), save: game.save, progress: game.progress });
  const file = new File([text], `dig-deep-backup-${day}.json`, { type: 'application/json' });
  // Downloads can fail in an iPhone home-screen app, so use the share sheet there (it has Save to Files).
  if (isIos() && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      noteBackup(game);
      return true;
    } catch (e) {
      if ((e as Error).name === 'AbortError') return false;
      // sharing refused: try a download
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
  noteBackup(game);
  return true;
}

// Must be called from a tap. Calls back with the copy, or null if the file isn't
// a backup this version can open; not at all if the player picks nothing.
export function pickBackupFile(done: (copy: GameCopy | null) => void): void {
  document.getElementById('backup-file')?.remove(); // left over from a cancelled pick
  const input = document.createElement('input');
  input.id = 'backup-file';
  input.type = 'file';
  input.accept = '.json,application/json';
  input.style.display = 'none';
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    input.remove();
    if (!file) return;
    done(file.size > MAX_FILE ? null : parseBackup(await file.text().catch(() => '')));
  });
  document.body.append(input);
  input.click();
}

function parseBackup(text: string): GameCopy | null {
  try {
    const o = JSON.parse(text);
    if (o.game !== 'dig-deep' || typeof o.save !== 'string') return null;
    const save = parseSave(o.save);
    if (!save || !isSound(save)) return null;
    const ofThisWorld = typeof o.progress === 'string' && JSON.parse(o.progress)?.seed === save.seed;
    return { at: Date.parse(o.at) || Date.now(), save: o.save, progress: ofThisWorld ? o.progress : null };
  } catch {
    return null;
  }
}

// A file can be damaged or edited, so check it harder than our own storage.
function isSound({ seed, cells, stats, col }: SaveData): boolean {
  const { money, deepest, fuel, hull, cargo, levels } = stats;
  const numbers = [seed, col, money, deepest, fuel, hull, ...cargo, ...Object.values(levels)];
  return cells.length > 0 && cargo.length === ORES.length && numbers.every((n) => Number.isFinite(n) && n >= 0);
}

// When the current world was last saved to a file, or null for never.
export function lastBackupAt(): number | null {
  try {
    const o = JSON.parse(read(BACKUP_AT_KEY) ?? 'null');
    const game = currentGame();
    return o && game && openCopy(game)?.seed === o.seed ? o.at : null;
  } catch {
    return null;
  }
}

export function noteBackup(copy: GameCopy): void {
  try {
    localStorage.setItem(BACKUP_AT_KEY, JSON.stringify({ seed: openCopy(copy)?.seed, at: copy.at }));
  } catch {
    // only the date is lost
  }
}

function readCopy(key: string): GameCopy | null {
  try {
    const o = JSON.parse(read(key) ?? 'null');
    return typeof o?.save === 'string' ? o : null;
  } catch {
    return null;
  }
}

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(values: [string, string | null][]): void {
  for (const [key, value] of values) {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  }
}
