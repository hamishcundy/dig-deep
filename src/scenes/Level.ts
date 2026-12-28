import type { PodStats } from '../game/PodStats';

// What the interface needs from whichever place is being played: Earth or space.
export interface Level {
  readonly stats: PodStats;
  useItem(slot: number): void;
  pause(): void;
  resume(): void;
  startPlaying(): void;
  closeMenu(): void;
  readonly canRetry: boolean; // the pod was lost in a boss fight, so it can go back to the start of it
  retryFight(): void;
  continueAfterDeath(): void;
  launchRocket(): void;
}

export type Alarm = 'ok' | 'low' | 'critical'; // a tank, against what it takes to get home
