import { ITEMS, MAX_ITEM_SLOTS, ORES, WORLD, type ItemKey } from '../config';
import { fromBase64, toBase64 } from './base64';
import { PodStats } from './PodStats';
import { packSpace, unpackSpace, type SpaceState } from '../space/Field';

// Progress lives in this browser's localStorage: the last stop at the surface or
// space station, the same point a lost pod rolls back to. A save that won't open is never written
// over: saving stays off until the player picks what to do (see backup.ts).

export const SAVE_KEY = 'digdeep-save';
export const SPOT_KEY = 'digdeep-spot'; // where the player left off since that save: see spot.ts
const VERSION = 1;
const MAX_ITEMS = MAX_ITEM_SLOTS * Math.max(...Object.values(ITEMS).map((i) => i.stack ?? 1));
const WORLD_CELLS = WORLD.width * (WORLD.skyRows + WORLD.depth + 1); // as in World

let savingOn = true;

// Turns off all writes to the save and progress until the page reloads.
export function stopSaving(): void {
  savingOn = false;
}

export function isSaving(): boolean {
  return savingOn;
}

export interface SaveData {
  seed: number;
  cells: Uint8Array;
  stats: PodStats;
  col: number;
  lair?: boolean; // the cells include Guams' lair; saves from before it don't
  space?: SpaceState | null; // the asteroid field; null until the first flight, and in saves from before it existed
  inSpace?: boolean; // the last stop was at the space station
}

// null if there is no save; 'failed' if there is one but it won't open.
export function loadSave(): SaveData | 'failed' | null {
  let raw: string | null;
  try {
    raw = localStorage.getItem(SAVE_KEY);
  } catch {
    return null; // storage blocked, so nothing was ever saved
  }
  return raw ? (parseSave(raw) ?? 'failed') : null;
}

// Reads a save as stored, or returns null if this version can't open it.
export function parseSave(raw: string): SaveData | null {
  try {
    const o = JSON.parse(raw);
    if (o.v !== VERSION) return null;
    const stats = new PodStats();
    stats.money = o.stats.money;
    stats.deepest = o.stats.deepest ?? 0;
    stats.fuel = o.stats.fuel;
    stats.hull = o.stats.hull;
    stats.cargo = ORES.map((_, i) => o.stats.cargo[i] ?? 0); // saves from before the sky ores have fewer
    stats.levels = { ...stats.levels, ...o.stats.levels };
    stats.items = (Array.isArray(o.stats.items) ? o.stats.items : []).filter((k: string): k is ItemKey => k in ITEMS).slice(0, MAX_ITEMS);
    const cells = fromBase64(o.cells);
    // An older world can have fewer rows, but only whole ones (see GameScene.create).
    const missing = WORLD_CELLS - cells.length;
    if (missing < 0 || missing % WORLD.width !== 0) return null;
    return { seed: o.seed, cells, stats, col: o.col, lair: o.lair === true, space: o.space ? unpackSpace(o.space) : null, inSpace: !!o.space && o.inSpace === true };
  } catch {
    return null;
  }
}

// Ready to turn into text, as kept in storage.
export function packSave(data: SaveData): object {
  const { money, deepest, fuel, hull, cargo, levels, items } = data.stats;
  return {
    v: VERSION,
    seed: data.seed,
    cells: toBase64(data.cells),
    stats: { money, deepest, fuel, hull, cargo, levels, items },
    col: data.col,
    lair: true,
    ...(data.space ? { space: packSpace(data.space), inSpace: data.inSpace === true } : {}),
  };
}

export function writeSave(data: SaveData): void {
  if (!savingOn) return;
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(packSave(data)));
    localStorage.removeItem(SPOT_KEY); // it was from before this stop
  } catch {
    // storage full or blocked (e.g. private browsing): play on without saving
  }
}
