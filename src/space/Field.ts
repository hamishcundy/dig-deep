import type { BuildingKind } from '../config';
import { fromBase64, toBase64 } from '../game/base64';
import { mulberry32 } from '../world/World';
import { BELTS, GROB, ICE_SHARE, ORE_SHARE, SPACE, WELL, type Belt, type Rock } from './config';

// The asteroid field: a square grid of cells with a station in the middle and
// belts of asteroids round it. Cell ids are stored in saves, so existing ones
// must not change. A cell's low 5 bits are its kind, the next 2 its belt's rock.
export const Cell = {
  Space: 0,
  Dug: 1, // drilled out: open, but with rock behind it
  Rock: 2,
  Hull: 3, // the station: solid, can't be drilled
  Ice: 4, // holds air
  Plate: 5, // Grob's hull, or a piece of his wreck
  Armour: 6, // a part of Grob that can't be drilled; never in a save
  FirstOre: 8, // SPACE_ORES[i] is cell FirstOre + i
} as const;
const KIND = 31;

// A place an asteroid sits. When it is mined out another grows there.
export interface Asteroid {
  x: number;
  y: number;
  r: number;
  belt: number;
  ore: number; // cells of ore it started with
  gen: number; // how many have grown here before
}

// Everything about the field that a save keeps.
export interface SpaceState {
  seed: number;
  size: number;
  cells: Uint8Array;
  seen: Uint8Array; // explored squares, SPACE.seenCell tiles each: 0 or 1
  asteroids: Asteroid[];
  reserved: Site[]; // gravity wells, and Grob's place
  wreck?: boolean; // Grob's wreck has been added
}

export interface Site {
  kind: 'well' | 'grob';
  x: number;
  y: number;
  r: number;
}

// Grob's cells, laid over the field while he's alive, so saves never hold them.
export interface Overlay {
  col: number;
  row: number;
  size: number;
  cells: Uint8Array;
}

export type BayKind = BuildingKind | 'rocket';
export interface Bay {
  kind: BayKind;
  name: string;
  icon?: string;
  color: number;
  col: number;
  row: number;
  cols: number;
  rows: number;
}

export const STATION = { cols: 10, rows: 7 };
const BAY = { cols: 3, rows: 2 }; // open space inside a bay, tiles

export class Field {
  readonly size: number;
  readonly station: { col: number; row: number }; // top-left cell
  readonly mid: { x: number; y: number }; // the station's middle, in tiles
  readonly bays: Bay[];
  overlay: Overlay | null = null;
  private state: SpaceState;

  constructor(from: number | SpaceState) {
    const fresh = typeof from === 'number';
    this.size = fresh ? SPACE.size : from.size;
    const { size } = this;
    const col = size / 2 - STATION.cols / 2;
    const row = Math.floor(size / 2 - STATION.rows / 2);
    this.station = { col, row };
    this.mid = { x: col + STATION.cols / 2, y: row + STATION.rows / 2 };
    const right = col + STATION.cols - BAY.cols;
    this.bays = [
      { kind: 'fuel', name: 'FUEL', icon: 'icon-fuel', color: 0xffc531, col, row: row + 1, ...BAY },
      { kind: 'sell', name: 'SELL', icon: 'icon-coin', color: 0xffe066, col: right, row: row + 1, ...BAY },
      { kind: 'repair', name: 'REPAIR', icon: 'item-repair', color: 0x4ade80, col, row: row + 4, ...BAY },
      { kind: 'shop', name: 'SHOP', icon: 'icon-cargo', color: 0x5ab4ff, col: right, row: row + 4, ...BAY },
      // The space round the rocket, which stands on the roof.
      { kind: 'rocket', name: 'ROCKET', color: 0xffffff, col: col + 3, row: row - 3, cols: 4, rows: 3 },
    ];
    if (fresh) {
      this.state = { seed: from, size, cells: new Uint8Array(size * size), seen: new Uint8Array(seenSize(size) ** 2), asteroids: [], reserved: [] };
      this.scatter();
    } else this.state = copyState(from);
    this.buildStation(); // stamped on loaded fields too, so a later change to it shows up
    this.explore(this.mid.x, this.mid.y);
  }

  // A copy of the field as it is now.
  save(): SpaceState {
    return copyState(this.state);
  }

  // Back to a saved copy, except that what has been explored stays explored.
  restore(state: SpaceState): void {
    const { seen } = this.state;
    this.state = { ...copyState(state), seen };
  }

  // Outside the field is solid, so the pod can't leave it.
  get(col: number, row: number): number {
    if (!this.inside(col, row)) return Cell.Hull;
    const i = this.overlayIndex(col, row);
    if (i >= 0) return this.overlay!.cells[i];
    return this.state.cells[row * this.size + col] & KIND;
  }

  solid(col: number, row: number): boolean {
    return this.get(col, row) >= Cell.Rock;
  }

  drillable(col: number, row: number): boolean {
    const cell = this.get(col, row);
    return cell >= Cell.Rock && cell !== Cell.Hull && cell !== Cell.Armour;
  }

  dig(col: number, row: number): void {
    const o = this.overlayIndex(col, row);
    if (o >= 0) {
      this.overlay!.cells[o] = Cell.Dug;
      return;
    }
    const i = row * this.size + col;
    const scrap = this.get(col, row) === Cell.Plate; // nothing behind it
    this.state.cells[i] = scrap ? Cell.Space : (this.state.cells[i] & ~KIND) | Cell.Dug;
  }

  // Whether a cell is part of Grob, dug or not.
  inGrob(col: number, row: number): boolean {
    return this.overlayIndex(col, row) >= 0;
  }

  private overlayIndex(col: number, row: number): number {
    const o = this.overlay;
    if (!o || col < o.col || col >= o.col + o.size || row < o.row || row >= o.row + o.size) return -1;
    return (row - o.row) * o.size + col - o.col;
  }

  rock(col: number, row: number): Rock {
    return BELTS[this.belt(col, row)].rock;
  }

  hardness(col: number, row: number): number {
    return this.get(col, row) === Cell.Plate ? GROB.hardness : BELTS[this.belt(col, row)].hardness;
  }

  private belt(col: number, row: number): number {
    return this.inside(col, row) ? Math.min(BELTS.length - 1, this.state.cells[row * this.size + col] >> 5) : 0;
  }

  private inside(col: number, row: number): boolean {
    return col >= 0 && col < this.size && row >= 0 && row < this.size;
  }

  get wells(): Site[] {
    return this.state.reserved.filter((s) => s.kind === 'well');
  }

  // The cell in Grob's middle.
  get grob(): Site | null {
    return this.state.reserved.find((s) => s.kind === 'grob') ?? null;
  }

  // Whether any of the outer belt has been explored.
  get reachedDeep(): boolean {
    const n = seenSize(this.size);
    const { x, y } = this.mid;
    return this.state.seen.some((v, i) => v === 1 && Math.hypot(((i % n) + 0.5) * SPACE.seenCell - x, (Math.floor(i / n) + 0.5) * SPACE.seenCell - y) > BELTS[2].from + SPACE.seenRadius);
  }

  // Leaves Grob's wreck to mine, once. Fields saved before he fell get it when they load.
  addWreck(): void {
    const site = this.grob;
    if (!site || this.state.wreck) return;
    this.state.wreck = true;
    const rand = mulberry32(this.state.seed ^ 0x6b0b);
    const half = (GROB.size - 1) / 2;
    const spots: number[] = [];
    for (let r = -half; r <= half; r++) {
      for (let c = -half; c <= half; c++) {
        const i = (site.y + r) * this.size + site.x + c;
        const d = Math.hypot(c, r);
        if (d < 3) spots.push(i);
        else if (rand() < GROB.hullShare) this.state.cells[i] = (2 << 5) | Cell.Plate;
      }
    }
    // What he had collected, in a lump where his eye was.
    spots.sort(() => rand() - 0.5);
    spots.forEach((i, n) => (this.state.cells[i] = (2 << 5) | (n < GROB.wreckOre ? Cell.FirstOre + 3 : Cell.Rock)));
  }

  // The belt a point is in, by its distance from the station.
  beltAt(x: number, y: number): Belt {
    const d = Math.hypot(x - this.mid.x, y - this.mid.y);
    return BELTS.find((b) => d < b.to) ?? BELTS[BELTS.length - 1];
  }

  // Tiles from the edge of the station's zone; 0 inside it.
  fromStation(x: number, y: number): number {
    return Math.max(0, Math.hypot(x - this.mid.x, y - this.mid.y) - SPACE.station.zone);
  }

  bayAt(x: number, y: number): Bay | null {
    return this.bays.find((b) => x > b.col && x < b.col + b.cols && y > b.row && y < b.row + b.rows) ?? null;
  }

  // Marks the squares round a point (tiles) as explored.
  explore(x: number, y: number): void {
    const n = seenSize(this.size);
    const cell = SPACE.seenCell;
    const reach = Math.ceil(SPACE.seenRadius / cell);
    const [ci, cj] = [Math.floor(x / cell), Math.floor(y / cell)];
    for (let j = Math.max(0, cj - reach); j <= Math.min(n - 1, cj + reach); j++) {
      for (let i = Math.max(0, ci - reach); i <= Math.min(n - 1, ci + reach); i++) {
        if (Math.hypot((i + 0.5) * cell - x, (j + 0.5) * cell - y) <= SPACE.seenRadius) this.state.seen[j * n + i] = 1;
      }
    }
  }

  seen(col: number, row: number): boolean {
    const cell = SPACE.seenCell;
    return this.state.seen[Math.floor(row / cell) * seenSize(this.size) + Math.floor(col / cell)] === 1;
  }

  // The nearest cell of each space ore within `range` tiles, or null for none.
  nearestOres(x: number, y: number, range: number, kinds: number): ({ x: number; y: number } | null)[] {
    const best = Array.from({ length: kinds }, () => ({ d: range, x: 0, y: 0 }));
    for (let r = Math.max(0, Math.floor(y - range)); r <= Math.min(this.size - 1, y + range); r++) {
      for (let c = Math.max(0, Math.floor(x - range)); c <= Math.min(this.size - 1, x + range); c++) {
        const ore = (this.state.cells[r * this.size + c] & KIND) - Cell.FirstOre;
        if (ore < 0 || ore >= kinds) continue;
        const d = Math.hypot(c + 0.5 - x, r + 0.5 - y);
        if (d < best[ore].d) best[ore] = { d, x: c + 0.5, y: r + 0.5 };
      }
    }
    return best.map((b) => (b.d < range ? { x: b.x, y: b.y } : null));
  }

  // Grows a new asteroid wherever one has been mined out, unless it's near (x, y).
  // Returns whether any grew.
  regrow(x: number, y: number): boolean {
    let any = false;
    for (const a of this.state.asteroids) {
      if (Math.hypot(a.x - x, a.y - y) < a.r + SPACE.regrowDistance) continue;
      const cells = this.cellsNear(a);
      const left = cells.filter((i) => (this.state.cells[i] & KIND) >= Cell.FirstOre).length;
      if (left > a.ore * SPACE.minedOut) continue;
      for (const i of cells) this.state.cells[i] = Cell.Space;
      a.gen++;
      this.grow(a);
      any = true;
    }
    return any;
  }

  // Every cell an asteroid could cover. They are kept far enough apart that these never overlap.
  private cellsNear({ x, y, r }: Asteroid): number[] {
    const out: number[] = [];
    const reach = r * WOBBLE + 0.5;
    for (let row = Math.floor(y - reach); row <= y + reach; row++) {
      for (let col = Math.floor(x - reach); col <= x + reach; col++) {
        if (this.inside(col, row) && Math.hypot(col - x, row - y) <= reach) out.push(row * this.size + col);
      }
    }
    return out;
  }

  private buildStation(): void {
    const { cells } = this.state;
    const { col, row } = this.station;
    for (let r = 0; r < STATION.rows; r++) {
      for (let c = 0; c < STATION.cols; c++) cells[(row + r) * this.size + col + c] = Cell.Hull;
    }
    for (const b of this.bays) {
      for (let r = 0; r < b.rows; r++) for (let c = 0; c < b.cols; c++) cells[(b.row + r) * this.size + b.col + c] = Cell.Space;
    }
  }

  // Fills each belt with asteroids that never touch, leaving the reserved places clear.
  private scatter(): void {
    const rand = mulberry32(this.state.seed);
    const { asteroids, reserved } = this.state;
    const { x: mx, y: my } = this.mid;
    const deep = (BELTS[2].from + BELTS[2].to) / 2;
    const turn = rand() * Math.PI * 2;
    (['grob', 'well', 'well', 'well'] as const).forEach((kind, i) => {
      const a = turn + ((i + (rand() - 0.5) * 0.3) * Math.PI) / 2;
      reserved.push({ kind, x: Math.round(mx + Math.cos(a) * deep), y: Math.round(my + Math.sin(a) * deep), r: kind === 'grob' ? 14 : WELL.clear });
    });

    // A few asteroids close round each well, so the best ore is where the pull is.
    for (const well of this.wells) {
      const first = rand() * Math.PI * 2;
      for (let i = 0; i < WELL.rocks; i++) {
        const r = 2.2 + rand() * 0.8;
        const a = first + (i / WELL.rocks) * Math.PI * 2;
        const d = WELL.clear + r * WOBBLE + rand() * 2;
        const asteroid = { x: well.x + Math.cos(a) * d, y: well.y + Math.sin(a) * d, r, belt: 2, ore: 0, gen: 0 };
        asteroids.push(asteroid);
        this.grow(asteroid);
      }
    }

    BELTS.forEach((belt, i) => {
      const target = Math.PI * (belt.to ** 2 - belt.from ** 2) * belt.cover;
      let area = 0;
      for (let tries = 0; tries < 6000 && area < target; tries++) {
        const r = belt.radius[0] + rand() ** 1.3 * (belt.radius[1] - belt.radius[0]);
        const d = Math.sqrt(belt.from ** 2 + rand() * (belt.to ** 2 - belt.from ** 2));
        const a = rand() * Math.PI * 2;
        const x = mx + Math.cos(a) * d;
        const y = my + Math.sin(a) * d;
        if (d - r * WOBBLE < BELTS[0].from || d + r * WOBBLE > BELTS[2].to) continue;
        if (reserved.some((s) => Math.hypot(s.x - x, s.y - y) < s.r + r * WOBBLE)) continue;
        if (asteroids.some((p) => Math.hypot(p.x - x, p.y - y) < (p.r + r) * WOBBLE + 2)) continue;
        const asteroid = { x, y, r, belt: i, ore: 0, gen: 0 };
        asteroids.push(asteroid);
        area += this.grow(asteroid);
      }
    });
  }

  // Draws a lumpy asteroid into the cells. Returns how many it covers.
  private grow(a: Asteroid): number {
    const { cells } = this.state;
    const rich = this.wells.some((w) => Math.hypot(w.x - a.x, w.y - a.y) < WELL.richRange);
    const ores = rich ? WELL.ores : BELTS[a.belt].ores;
    const rand = mulberry32(this.state.seed ^ Math.imul(Math.round(a.x * 8) * 4099 + Math.round(a.y * 8), 2654435761) ^ Math.imul(a.gen, 40503));
    const phase = rand() * 6;
    const inside = new Set<number>();
    for (const i of this.cellsNear(a)) {
      const [c, r] = [i % this.size, Math.floor(i / this.size)];
      const angle = Math.atan2(r - a.y, c - a.x);
      const wobble = 1 + 0.16 * Math.sin(angle * 2 + phase) + 0.1 * Math.sin(angle * 3 + phase * 2.3);
      if (Math.hypot(c - a.x, r - a.y) < a.r * wobble) inside.add(i);
    }
    // Drop one-tile stubs, so the outline reads as a rock.
    for (let pass = 0; pass < 4; pass++) {
      for (const i of [...inside]) {
        if ((!inside.has(i - this.size) && !inside.has(i + this.size)) || (!inside.has(i - 1) && !inside.has(i + 1))) inside.delete(i);
      }
    }
    a.ore = 0;
    const list = [...inside];
    const setKind = (i: number, kind: number) => (cells[i] = (a.belt << 5) | kind);
    for (const i of list) {
      const roll = rand();
      if (roll < ORE_SHARE) {
        setKind(i, Cell.FirstOre + pickOre(ores, rand));
        a.ore++;
      } else setKind(i, roll < ORE_SHARE + ICE_SHARE ? Cell.Ice : Cell.Rock);
    }
    // Always something worth stopping for.
    if (a.ore === 0 && list.length) {
      setKind(list[Math.floor(rand() * list.length)], Cell.FirstOre + pickOre(ores, rand));
      a.ore = 1;
    }
    return list.length;
  }
}

const WOBBLE = 1.26; // an asteroid can bulge to this many times its radius

function pickOre(weights: number[], rand: () => number): number {
  let roll = rand() * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < weights.length; i++) if ((roll -= weights[i]) < 0) return i;
  return weights.findIndex((w) => w > 0);
}

const seenSize = (size: number) => Math.ceil(size / SPACE.seenCell);

function copyState(s: SpaceState): SpaceState {
  return { ...s, cells: s.cells.slice(), seen: s.seen.slice(), asteroids: s.asteroids.map((a) => ({ ...a })) };
}

// --- In the save file ---

export function packSpace(s: SpaceState): object {
  const round = (n: number) => Math.round(n * 100) / 100;
  return {
    ...s,
    cells: toBase64(s.cells),
    seen: toBase64(s.seen),
    asteroids: s.asteroids.map((a) => [round(a.x), round(a.y), round(a.r), a.belt, a.ore, a.gen]),
  };
}

// Throws if it's damaged, so the save counts as one that won't open and is kept.
export function unpackSpace(o: ReturnType<typeof JSON.parse>): SpaceState {
  const cells = fromBase64(o.cells);
  const seen = fromBase64(o.seen);
  if (!Number.isFinite(o.seed) || cells.length !== o.size ** 2 || seen.length !== seenSize(o.size) ** 2) throw new Error('bad asteroid field');
  const asteroids = o.asteroids.map((a: number[]): Asteroid => {
    if (a.length < 6 || !a.every(Number.isFinite) || !BELTS[a[3]]) throw new Error('bad asteroid');
    const [x, y, r, belt, ore, gen] = a;
    return { x, y, r, belt, ore, gen };
  });
  return { seed: o.seed, size: o.size, cells, seen, asteroids, reserved: o.reserved ?? [], wreck: o.wreck === true };
}
