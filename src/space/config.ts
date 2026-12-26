import { ORES } from '../config';

// Tuning for the space level. Distances in tiles, times in seconds. Upgrades,
// items and ore prices are in src/config.ts with the rest.

export const SPACE = {
  size: 250, // tiles each way
  tilesAcross: 14, // tiles visible across the shorter screen side
  accel: 16, // tiles/s², thrust in the direction of the stick
  brake: 3, // tiles/s², slowdown with the stick released; the owner's pick from a phone test
  speed: 7, // top speed, tiles/s; also the owner's pick
  bumpSpeed: 3, // tiles/s; hitting rock faster than this shakes the pod (it never hurts)
  drill: {
    oreFactor: 1.2,
    reach: 0.15, // tiles; this close to a rock counts as touching it (more than the gap round the pod in a tunnel)
    hold: 0.12, // seconds of pushing into a rock before drilling starts, so brushing past one doesn't dig it
    chain: 0.2, // seconds after a tile in which the next one starts at once
  },
  dockSpeed: 2.5, // tiles/s; slower than this inside a bay counts as docked
  station: {
    zone: 12, // tiles from the middle: in here nothing uses air or fuel, and the engine runs on an empty tank
    airFill: 0.5, // share of the air tank filled per second in the zone
  },
  air: {
    ice: 8, // seconds of air from one piece of ice
    grace: 10, // seconds left once the tank is empty
    homeMargin: 1.4, // air to get home: the straight flight times this, plus homeBuffer
    homeBuffer: 4, // seconds
  },
  fuel: {
    burn: 0.3, // litres/s at full thrust, and while drilling; coasting is free. The biggest tank lasts about as long as the biggest air tank
    homeMargin: 1.5,
    homeBuffer: 1, // litres
  },
  seenCell: 5, // tiles per square of the explored map
  seenRadius: 10, // tiles round the pod that get marked as explored
  minedOut: 0.15, // an asteroid with no more than this share of its ore left is replaced
  regrowDistance: 24, // tiles from the pod: nearer asteroids aren't replaced, since that would show
};

export type Rock = 'near' | 'far' | 'deep';

// Rings round the station, in tiles from its middle. `ores` are weights for the
// space ores in order: Iridium, Comet Glass, Nebulite, Dark Matter.
export interface Belt {
  rock: Rock;
  name: string;
  from: number;
  to: number;
  cover: number; // share of the ring that is rock
  radius: [number, number]; // smallest and largest asteroid
  hardness: number; // drill time, against dirt at the Earth's surface
  ores: number[];
  meteoroidGap: number; // average seconds between meteoroids
  shower: number; // chance that one brings two more
  flareGap: [number, number] | null; // seconds between solar flares; null for none
}

export const BELTS: Belt[] = [
  { rock: 'near', name: 'Near belt', from: 17, to: 50, cover: 0.16, radius: [2.2, 4.6], hardness: 3, ores: [1, 0, 0, 0], meteoroidGap: 15, shower: 0, flareGap: null },
  { rock: 'far', name: 'Far belt', from: 50, to: 90, cover: 0.14, radius: [2.2, 5.2], hardness: 5, ores: [50, 50, 0, 0], meteoroidGap: 11, shower: 0.1, flareGap: [45, 70] },
  { rock: 'deep', name: 'Deep space', from: 90, to: 123, cover: 0.13, radius: [2.4, 6], hardness: 7, ores: [0, 49, 50, 1], meteoroidGap: 8, shower: 0.25, flareGap: [35, 60] },
];

// Meteoroids fly in from out of view, aimed near the pod, and break on rock.
export const METEOROID = {
  speed: [8, 11], // tiles/s
  radius: 0.45, // tiles
  aimSpread: 2.5, // tiles they can be aimed wide by
  leadIn: 12, // tiles beyond the edge of the view they start at, which is how long the warning lasts
  damage: 12, // hull, before the shield
  knock: 4, // tiles/s
};

// Solar flares: light sweeps in from one side and burns whatever isn't behind rock.
export const FLARE = {
  warning: 5, // seconds
  burn: 4, // seconds
  dps: 6, // hull per second in full light, before the shield
  shade: 14, // tiles of shadow behind a rock: about a screen, so what casts it is usually in view
};

// Gravity wells, at the places each field reserves for them. Faster than
// thrust can fight at about 2.5 tiles from the middle, and gentle at the edge.
export const WELL = {
  range: 11, // tiles from the middle that it pulls
  core: 1.6, // tiles; a pod this close is lost
  pull: 22, // tiles/s² at 2 tiles from the middle
  falloff: 1.3,
  clear: 6.5, // tiles round it with no rock
  rocks: 4, // asteroids placed close round each one
  richRange: 17, // asteroids within this many tiles hold the ores below
  ores: [0, 15, 50, 35],
};

export const ORE_SHARE = 0.18; // of an asteroid's cells
export const ICE_SHARE = 0.02;

export const FIRST_SPACE_ORE = ORES.findIndex((o) => o.space); // the space ores sit together at the end of ORES
export const SPACE_ORES = ORES.slice(FIRST_SPACE_ORE);
