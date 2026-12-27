// Progress for one world that survives losing the pod (unlike the surface save,
// which rolls back): the bosses' wounds, and totals for the ending screens.

import { isSaving } from './save';

export const PROGRESS_KEY = 'digdeep-progress';

export interface Progress {
  seed: number;
  gorlabHits: number;
  gorlabDefeated: boolean;
  guamsStirs: number; // hoard tiles taken while he slept
  guamsAwake: boolean; // once woken, he stays awake until beaten
  guamsHits: number;
  guamsDefeated: boolean;
  grobFound: boolean;
  grobHits: number;
  grobDefeated: boolean;
  playTime: number; // seconds
  trips: number; // returns to the surface from underground
  deaths: number;
}

export function loadProgress(seed: number): Progress {
  const fresh: Progress = { seed, gorlabHits: 0, gorlabDefeated: false, guamsStirs: 0, guamsAwake: false, guamsHits: 0, guamsDefeated: false, grobFound: false, grobHits: 0, grobDefeated: false, playTime: 0, trips: 0, deaths: 0 };
  try {
    const o = JSON.parse(localStorage.getItem(PROGRESS_KEY) ?? 'null');
    return o && o.seed === seed ? { ...fresh, ...o } : fresh;
  } catch {
    return fresh;
  }
}

export function saveProgress(p: Progress): void {
  if (!isSaving()) return;
  try {
    localStorage.setItem(PROGRESS_KEY, JSON.stringify(p));
  } catch {
    // storage full or blocked: carry on without it
  }
}
