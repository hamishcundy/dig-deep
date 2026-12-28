// All tuning numbers live here. Distances are in tiles, times in seconds,
// unless the name says otherwise.

export const TILE = 32; // px per tile

export const WORLD = {
  width: 36, // tiles across
  depth: 300, // diggable rows below the surface
  skyRows: 308, // rows above the surface: most stay closed off until Gorlab falls (see SKY)
};

export const VIEW = {
  minTilesAcross: 11, // tiles visible across the shorter screen side
};

export const METRES_PER_TILE = 2;

// The sky level, opened by beating Gorlab: floating islands above the surface.
export const SKY = {
  lockedRows: 8, // open rows above the surface until then
  islandsFrom: 14, // lowest islands, in rows above the surface
  islandsTo: 298, // highest islands
  islandThreshold: 0.6, // value noise (0..1) above this is island; lower means more cloud
  oreChance: 0.16, // chance an island tile holds ore
  bounceChance: 0.04,
  crumbleThreshold: 0.76, // noise above this is a patch of crumbling cloud
  blastThreshold: { low: 0.8, high: 0.7 }, // noise above this is blast cloud: more of it higher up
  cloudTimeFactor: 0.5, // drilling cloud takes this share of the usual time
  maxShatter: 0.8, // share of sky ore lost landing at top speed (safe speed loses none)
  blast: { fuse: 1, chainFuse: 0.2, radius: 1, hurtRange: 2, damage: 10, knock: 10, hurtGap: 0.3 },
  bounce: { speed: 14, minLanding: 3 }, // launch speed, and the landing speed needed to launch (tiles/s)
  crumble: { delay: 0.8, chainDelay: 0.15 }, // seconds until it falls, once stood on or once a neighbour goes
  loose: { gravity: 14, maxFall: 10, life: 20 }, // ore thrown clear by a blast
};

// It gets darker with depth; the pod's headlight lights a pool around it.
export const DARKNESS = {
  startDepth: 10, // rows below the surface where it starts getting dark
  fullDepth: 150, // rows where it reaches max
  max: 0.9, // opacity of the dark at its deepest
  lightInner: 3, // tiles of full light around the pod
  lightOuter: 7, // tiles where the light has faded out
};

export const POD = {
  width: 0.8,
  height: 0.75,
};

export const PHYSICS = {
  gravity: 14, // tiles/s²
  thrust: 28, // tiles/s², upward, applied against gravity
  maxRise: 8, // tiles/s
  maxFall: 16, // tiles/s
  accel: 28, // tiles/s², horizontal
  maxSpeedX: 6, // tiles/s
  groundFriction: 24, // tiles/s², slowdown with no input on the ground
  airDrag: 3, // tiles/s², slowdown with no input in the air
  cornerNudge: 0.5, // tiles; how far the pod slides to line up with a shaft above
  cornerNudgeSpeed: 6, // tiles/s
  fullCargoThrustPenalty: 0.3, // thrust lost with a full cargo bay (0.3 = 30%), scaled by how full it is
};

export type UpgradeKey = 'drill' | 'hull' | 'engine' | 'fuel' | 'cargo' | 'slots' | 'padding' | 'air' | 'shield' | 'scanner';

export interface UpgradeDef {
  name: string;
  values: number[]; // [stock, level 1, level 2, ...]
  format: (v: number) => string;
  prices?: number[]; // its own price ladder, instead of UPGRADE_PRICES
  skyOnly?: boolean; // not on sale until the sky opens
  only?: 'earth' | 'space'; // sold in one place only, since it does nothing in the other
}

// Price of each level, shared by most upgrades. Levels from BASE_LEVELS on go on
// sale when the sky opens.
export const UPGRADE_PRICES = [500, 2500, 10000, 40000, 100000, 250000];
export const BASE_LEVELS = 5;
const SPACE_PRICES = [250000, 500000, 1000000, 2000000];

export const UPGRADES: Record<UpgradeKey, UpgradeDef> = {
  drill: { name: 'Drill', values: [1, 1.4, 1.9, 2.6, 3.5, 4.5, 6], format: (v) => `x${v}` }, // drill speed multiplier
  hull: { name: 'Hull', values: [10, 15, 22, 32, 45, 60, 80], format: (v) => `${v}` }, // max hull
  engine: { name: 'Engine', values: [1, 1.12, 1.25, 1.4, 1.55, 1.7, 1.85], format: (v) => `${Math.round(v * 100)}%`, only: 'earth' }, // thrust and top speed
  fuel: { name: 'Fuel', values: [10, 15, 22, 32, 45, 60, 80], format: (v) => `${v}L` }, // tank litres
  cargo: { name: 'Cargo', values: [10, 15, 22, 32, 45, 60, 80], format: (v) => `${v}` }, // ore
  slots: { name: 'Item slots', values: [1, 2, 3, 4, 5], format: (v) => `${v}` }, // items carried
  // share of the shattering it prevents
  padding: { name: 'Cargo padding', values: [0, 0.25, 0.5, 0.7, 0.85], format: (v) => `${Math.round(v * 100)}%`, prices: [50000, 100000, 200000, 400000], skyOnly: true, only: 'earth' },
  air: { name: 'Air', values: [60, 100, 150, 210, 270], format: (v) => `${v} s`, prices: SPACE_PRICES, only: 'space' }, // seconds of air
  // share of the damage from meteoroids and flares it blocks
  shield: { name: 'Shield', values: [0, 0.25, 0.45, 0.6, 0.75], format: (v) => `${Math.round(v * 100)}%`, prices: SPACE_PRICES, only: 'space' },
  // Tiles it reaches. Each level also picks up one more kind of ore, in order of price.
  scanner: { name: 'Scanner', values: [0, 25, 40, 60, 90], format: (v) => (v ? `${v * METRES_PER_TILE} m` : 'none'), prices: SPACE_PRICES, only: 'space' },
};

export const FUEL = {
  idle: 0.06, // litres/s, always while the engine runs
  thrust: 0.12, // extra litres/s while thrusting
  drill: 0.15, // extra litres/s while drilling
  // Fuel to get home: the straight climb and drive to the fuel pad, times homeMargin,
  // plus homeBuffer litres for finding the way. Below it the gauge warns.
  homeMargin: 1.5,
  homeBuffer: 1, // litres
  minSnapshot: 1, // litres; the surface save point isn't updated with less than this
};

export const FALL = {
  safeSpeed: 8, // tiles/s; landing slower than this does no damage
  damagePerSpeed: 0.8, // hull lost per tile/s above safeSpeed
  // Landing thrusters only fire for landings at least this fast (about a 7-tile drop),
  // so they're saved for the bottom of a long shaft rather than small hops.
  thrusterMinImpact: 13.5, // tiles/s
};

export const ECONOMY = {
  startMoney: 20,
  fuelPrice: 2, // $ per litre
  repairPrice: 10, // $ per hull point
};

// Single-use items, bought at the repair shop and carried in a few slots.
export type ItemKey = 'fuel' | 'repair' | 'dynamite' | 'teleport' | 'thrusters' | 'air';
export interface ItemDef {
  name: string;
  icon: string; // texture key
  price?: number; // fixed price; refills are priced from the pod's tank or hull instead
  auto?: boolean; // used by itself rather than by the player
  only?: 'earth' | 'space'; // sold in one place only
  stack?: number; // how many fit in one slot; 1 if left out
}
export const ITEMS: Record<ItemKey, ItemDef> = {
  fuel: { name: 'Reserve fuel', icon: 'icon-fuel' }, // fills the tank
  repair: { name: 'Repair kit', icon: 'item-repair' }, // restores the hull
  dynamite: { name: 'Dynamite', icon: 'item-dynamite', price: 250, stack: 3 }, // clears the tiles around the pod
  teleport: { name: 'Teleport', icon: 'item-teleport', price: 1500 }, // back to the surface, or the station
  thrusters: { name: 'Landing thrusters', icon: 'item-thrusters', price: 120, auto: true, only: 'earth' }, // brakes one hard landing
  air: { name: 'Air canister', icon: 'icon-air', price: 5000, only: 'space' }, // fills the air tank
};
export const MAX_ITEM_SLOTS = UPGRADES.slots.values[UPGRADES.slots.values.length - 1];
export const ITEM_REFILL_MARKUP = 5; // a refill costs this many times a full fill or repair at the surface
// Repair kits that work in one boss fight. A few of them would outlast any boss.
export const KITS_PER_FIGHT = 1;
export const DYNAMITE_RADIUS = 1; // tiles each way from the pod: 1 clears 3x3

// Boss damage: about four hits destroy the best pod a player can have by then
// (hull 45 at Gorlab, 80 at Guams and Grob).

// Gorlab: the creature asleep in a cavern at the bottom of every world. Entering
// the cavern wakes it; enough dynamite blasts beside it win the game.
export const GORLAB = {
  cavernWidth: 26, // tiles
  cavernHeight: 12, // tiles, open down to the bedrock floor
  hits: 5, // dynamite blasts to defeat it; damage stays between trips
  hitRange: 2, // tiles from its body that a blast still hurts it
  body: { width: 2.3, height: 3.3 }, // tiles; the part that hurts to touch and takes hits
  turnDelay: 1.5, // seconds the pod must stay behind it before it turns round
  contactDps: 6.5, // hull per second while touching it
  // Fire breath: rears up (windup), then breathes a cone at where the pod was.
  breath: { interval: 3.5, windup: 0.8, duration: 1.2, length: 7, halfAngle: 0.4, dps: 10.4 },
  // Tail swipe: hits a pod close behind it, along the floor, and knocks it away.
  tail: { interval: 2.5, windup: 0.5, reach: 4, height: 2.5, damage: 13, knock: 12 },
  reward: 500000,
};

// Guams: the dragon asleep on a hoard at the top of the sky. Taking hoard tiles
// stirs him; once awake he stays awake until beaten, flying at the pod whenever it
// comes up into his lair. Only dynamite at the bare patch on his chest hurts him,
// and that only shows while he rears up to breathe, or reels from a blast cloud.
export const GUAMS = {
  lair: { c0: 11, c1: 24, islandTop: 7, islandRows: 3 }, // cloud island, in tiles; hoard heaped on top
  arenaRows: 14, // the pod is in his lair above this row
  stirsToWake: [2, 4], // hoard tiles taken before he wakes (picked per world)
  hits: 6, // dynamite blasts on the patch to win; damage stays between trips
  hitRange: 2, // tiles from the patch that a blast still counts
  wakeRange: 3, // tiles: dynamite this close wakes him
  speed: 7, // tiles/s flying; a maxed pod does 11 across, 14.8 up
  accel: 3, // how quickly he turns (1/s)
  attackGap: 2.2, // seconds between attacks
  contactDps: 7.5, // hull per second while touching him
  swoop: { windup: 0.5, speed: 16, damage: 22.5, knock: 10 },
  // Rears up (windup, patch showing), then breathes a stream at the pod. It can
  // only aim forward and down, so tucked in under his chest is safe from it.
  breath: { range: 7, windup: 1, duration: 1.5, length: 8, halfAngle: 0.35, dps: 15, maxDown: 0.8 },
  reel: 2, // seconds stunned, patch showing, after a blast cloud goes off beside him
  reelRange: 1.5, // tiles from his body
  fightZoom: 0.8, // camera zooms out this much in his lair, so he fits on a phone
};

// Earthquakes (after Motherload): a chance each time the pod leaves a building,
// once the pod has been deep enough. There's no warning. The ground below the surface splits into thin
// layers that each slide a tile left, right or not at all, breaking old shafts.
export const EARTHQUAKE = {
  chance: 1 / 40, // per building left
  minDepth: 100, // metres; first reaching this starts them, so brand new players learn the basics first
  layerMin: 3, // rows per layer
  layerMax: 5,
};

export type BuildingKind = 'fuel' | 'sell' | 'repair' | 'shop';

export interface BuildingDef {
  kind: BuildingKind;
  label: string;
  col: number; // leftmost column
  width: number; // columns
  color: number;
}

// Buildings sit on concrete pads on the surface; drive onto a pad to use one.
export const BUILDINGS: BuildingDef[] = [
  { kind: 'fuel', label: 'FUEL', col: 3, width: 4, color: 0xc0392b },
  { kind: 'sell', label: 'SELL', col: 10, width: 4, color: 0x2e86c1 },
  { kind: 'repair', label: 'REPAIR', col: 24, width: 4, color: 0x27ae60 },
  { kind: 'shop', label: 'SHOP', col: 30, width: 4, color: 0x8e44ad },
];

export const SPAWN_COL = 18;

// The rocket to space, on its own pad once Guams is beaten.
export const ROCKET_PAD = { col: 20, width: 3 };

export const DRILL = {
  baseTime: 0.35, // seconds to drill one dirt tile at the surface
  depthHardness: 1 / 150, // +100% drill time every 150 rows
  oreTimeFactor: 1.2,
};

export interface OreDef {
  name: string;
  price: number;
  minDepth: number; // rows below the surface; for sky ore, rows above it
  weight: number; // relative spawn weight once unlocked
  color: number;
  sky?: boolean; // found on islands instead of underground, and fragile
  hoard?: boolean; // Guams' gold: only in his lair, never generated, doesn't shatter
  space?: boolean; // only in asteroids (see src/space)
}

export const ORES: OreDef[] = [
  { name: 'Copper', price: 30, minDepth: 1, weight: 10, color: 0xc87533 },
  { name: 'Iron', price: 60, minDepth: 10, weight: 8, color: 0xa9a29a },
  { name: 'Silver', price: 100, minDepth: 30, weight: 6, color: 0xe8eef2 },
  { name: 'Gold', price: 250, minDepth: 60, weight: 5, color: 0xffcf33 },
  { name: 'Platinum', price: 750, minDepth: 100, weight: 4, color: 0xa8e6ff },
  { name: 'Emerald', price: 2000, minDepth: 150, weight: 3, color: 0x2ecc71 },
  { name: 'Ruby', price: 5000, minDepth: 200, weight: 2, color: 0xe0115f },
  { name: 'Diamond', price: 20000, minDepth: 250, weight: 1, color: 0xf4fdff },
  { name: 'Silver Lining', price: 400, minDepth: 14, weight: 6, color: 0xdde8f8, sky: true },
  { name: 'Stormglass', price: 1500, minDepth: 100, weight: 6, color: 0x35dcf0, sky: true },
  { name: 'Sunstone', price: 5000, minDepth: 180, weight: 6, color: 0xffa81f, sky: true },
  { name: 'Stardust', price: 15000, minDepth: 240, weight: 5, color: 0xb9a8ff, sky: true },
  { name: 'Hoard', price: 40000, minDepth: Infinity, weight: 0, color: 0xffcf33, sky: true, hoard: true },
  { name: 'Iridium', price: 8000, minDepth: Infinity, weight: 0, color: 0xc9d4ff, space: true },
  { name: 'Comet Glass', price: 20000, minDepth: Infinity, weight: 0, color: 0x54f0d0, space: true },
  { name: 'Nebulite', price: 50000, minDepth: Infinity, weight: 0, color: 0xff5fc8, space: true },
  { name: 'Dark Matter', price: 150000, minDepth: Infinity, weight: 0, color: 0xa06bff, space: true },
];

// Ground layers by depth. Each changes the look of dirt and tunnel walls.
export interface BandDef {
  from: number; // rows below the surface
  style: 'soil' | 'clay' | 'stone' | 'basalt' | 'hot';
  base: number; // dirt colour
  dark: number; // specks and shadowed edges
  light: number; // highlights and lit edges
  back: number; // tunnel back wall
}

export const BANDS: BandDef[] = [
  { from: 0, style: 'soil', base: 0x8a5a35, dark: 0x6b4428, light: 0xa8774c, back: 0x2a1a10 },
  { from: 30, style: 'clay', base: 0x9c5f3a, dark: 0x7a4529, light: 0xbd7c52, back: 0x2e1b12 },
  { from: 80, style: 'stone', base: 0x6e6862, dark: 0x54504b, light: 0x8b857e, back: 0x1e1c1b },
  { from: 150, style: 'basalt', base: 0x434051, dark: 0x302e3b, light: 0x5c5970, back: 0x16151c },
  { from: 230, style: 'hot', base: 0x5c2b22, dark: 0x401c16, light: 0x7d3b2e, back: 0x1c0b08 },
];

export const GEN = {
  oreChance: 0.09, // chance a dirt tile holds ore
  boulderStartDepth: 15,
  boulderChanceMax: 0.06,
  boulderRampDepth: 200, // depth where boulder chance reaches its max
};
