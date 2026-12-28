import type { Progress } from './progress';
import { isSaving, packSave, parseSave, SAVE_KEY, SPOT_KEY, type SaveData } from './save';

// Where the player left off between stops, so closing the game mid-trip doesn't
// send them back. It sits beside the save and never replaces it: losing the pod
// still rolls back to the last stop, and a spot that won't open is just ignored.

export interface Spot {
  data: SaveData; // the world and pod as they were, in the same format as a save
  x: number; // the pod's top left, px
  y: number;
  air?: number; // in space: seconds left in the tank, and since it ran dry
  airless?: number;
  wounds?: Partial<Progress>; // left mid-fight: the boss as he was at the door
}

export function writeSpot({ data, ...rest }: Spot): void {
  if (!isSaving()) return;
  try {
    const base = hash(localStorage.getItem(SAVE_KEY) ?? '');
    localStorage.setItem(SPOT_KEY, JSON.stringify({ base, data: packSave(data), ...rest }));
  } catch {
    clearSpot(); // storage full: an older spot would be wrong by now
  }
}

// null if there's none, or it doesn't belong to the save in storage.
export function loadSpot(save: SaveData): Spot | null {
  try {
    const o = JSON.parse(localStorage.getItem(SPOT_KEY) ?? 'null');
    if (!o || o.base !== hash(localStorage.getItem(SAVE_KEY) ?? '')) return null;
    const data = parseSave(JSON.stringify(o.data));
    if (!data || data.seed !== save.seed || ![o.x, o.y].every(Number.isFinite)) return null;
    if (data.inSpace && !(save.space && Number.isFinite(o.air))) return null; // no stop up there to roll back to
    return { data, x: o.x, y: o.y, air: o.air, airless: o.airless ?? 0, wounds: o.wounds };
  } catch {
    return null;
  }
}

export function clearSpot(): void {
  if (!isSaving()) return;
  try {
    localStorage.removeItem(SPOT_KEY);
  } catch {
    // storage blocked, so there's nothing there
  }
}

function hash(text: string): number {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (Math.imul(h, 31) + text.charCodeAt(i)) | 0;
  return h;
}
