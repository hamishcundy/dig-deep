import { sound } from '../audio/sound';
import type { PodStats } from './PodStats';

// Reserve fuel and repair kits. Returns why it can't be used, or null once it has been.
export function refill(stats: PodStats, key: 'fuel' | 'repair'): string | null {
  if (key === 'fuel') {
    if (stats.fuel >= stats.fuelCapacity - 0.05) return 'Tank is full';
    stats.fuel = stats.fuelCapacity;
    sound.fill();
  } else {
    if (stats.hull >= stats.maxHull - 0.05) return 'Hull is fine';
    stats.hull = stats.maxHull;
    sound.repair();
  }
  return null;
}
