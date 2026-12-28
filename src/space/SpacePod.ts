import { DRILL, POD, TILE } from '../config';
import type { DrillDir, Stick } from '../pod/Pod';
import { Cell, type Field } from './Field';
import { SPACE } from './config';

export interface Dug {
  col: number;
  row: number;
  cell: number;
}

const EPS = 0.001;
const DIRS: Record<DrillDir, [number, number]> = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };

// Zero-gravity flight and drilling. Plain logic with no Phaser, positions in px.
// The stick thrusts in any direction. Speed the pod has in other directions is
// braked away, and so is all of it once the stick is released. Pushing into a
// rock drills it, in any of the four directions.
export class SpacePod {
  readonly w = POD.width * TILE;
  readonly h = POD.height * TILE;
  x: number; // top-left
  y: number;
  vx = 0;
  vy = 0;
  facing: 1 | -1 = 1;
  thrust: Stick = { x: 0, y: 0 }; // where it is thrusting this frame
  pull: Stick = { x: 0, y: 0 }; // tiles/s², from gravity wells
  bump = 0; // px/s of the hardest knock this frame, 0 if none
  private drill: { dir: DrillDir; col: number; row: number; fromX: number; fromY: number; t: number; duration: number } | null = null;
  private pushDir: DrillDir | null = null; // rock being pushed into, and for how long
  private pushTime = 0;
  private sinceDrill = Infinity;

  constructor(private field: Field, cx: number, cy: number) {
    this.x = cx - this.w / 2;
    this.y = cy - this.h / 2;
  }

  get cx(): number {
    return this.x + this.w / 2;
  }

  get cy(): number {
    return this.y + this.h / 2;
  }

  get drillDir(): DrillDir | null {
    return this.drill?.dir ?? null;
  }

  get drillCell(): { col: number; row: number } | null {
    return this.drill;
  }

  get speed(): number {
    return Math.hypot(this.vx, this.vy) / TILE;
  }

  // Stopped at a place, given by its middle in px.
  placeAt(cx: number, cy: number): void {
    this.pull = { x: 0, y: 0 };
    this.x = cx - this.w / 2;
    this.y = cy - this.h / 2;
    this.vx = 0;
    this.vy = 0;
    this.stopDrill();
  }

  // Where it was last clear of rock: mid-drill it's part way into a cell.
  get spot(): { x: number; y: number } {
    return this.drill ? { x: this.drill.fromX, y: this.drill.fromY } : { x: this.x, y: this.y };
  }

  // Back to a spot, at rest.
  returnTo({ x, y }: { x: number; y: number }): void {
    this.placeAt(x + this.w / 2, y + this.h / 2);
  }

  // Keeps it inside a circle (in tiles). Returns true if it ran into the edge.
  keepWithin(mid: { x: number; y: number }, radius: number): boolean {
    const [dx, dy] = [this.cx - mid.x * TILE, this.cy - mid.y * TILE];
    const d = Math.hypot(dx, dy);
    if (d <= radius * TILE) return false;
    const [ux, uy] = [dx / d, dy / d];
    const out = this.vx * ux + this.vy * uy;
    if (this.drill) this.returnTo(this.spot);
    else {
      const back = d - radius * TILE;
      const [x, y] = [this.x - ux * back, this.y - uy * back];
      if (!this.overlapsSolid(x, y)) [this.x, this.y] = [x, y];
      if (out > 0) {
        this.vx -= out * ux;
        this.vy -= out * uy;
      }
    }
    return true;
  }

  stopDrill(): void {
    this.drill = null;
    this.pushDir = null;
    this.pushTime = 0;
  }

  // drillSpeed: the drill upgrade's multiplier. Returns the cell dug out this frame, if any.
  update(dt: number, stick: Stick, drillSpeed: number): Dug | null {
    this.bump = 0;
    this.thrust = { x: 0, y: 0 };
    if (this.drill) return this.updateDrill(dt);
    this.sinceDrill += dt;

    if (Math.abs(stick.x) > 0.3) this.facing = stick.x > 0 ? 1 : -1;
    if (this.pushInto(dt, stick, drillSpeed)) return null;
    this.updateVelocity(dt, stick);
    this.vx += this.pull.x * TILE * dt;
    this.vy += this.pull.y * TILE * dt;

    const dx = this.vx * dt;
    const dy = this.vy * dt;
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / (TILE / 4)));
    for (let i = 0; i < steps; i++) {
      this.move(dx / steps, 0, stick, dt / steps);
      this.move(0, dy / steps, stick, dt / steps);
    }
    return null;
  }

  private updateVelocity(dt: number, stick: Stick): void {
    const push = Math.min(1, Math.hypot(stick.x, stick.y));
    const slow = SPACE.brake * TILE * dt;
    if (push < 0.1) {
      const v = Math.hypot(this.vx, this.vy);
      const keep = v <= slow ? 0 : (v - slow) / v;
      this.vx *= keep;
      this.vy *= keep;
      return;
    }
    const ux = stick.x / Math.hypot(stick.x, stick.y);
    const uy = stick.y / Math.hypot(stick.x, stick.y);
    this.thrust = { x: ux * push, y: uy * push };
    // Split the speed into along the stick and across it.
    let along = this.vx * ux + this.vy * uy;
    let across = -this.vx * uy + this.vy * ux;
    const top = SPACE.speed * push * TILE; // a half-pushed stick flies at half speed
    if (along < top) along = Math.min(top, along + SPACE.accel * TILE * dt);
    else along = Math.max(top, along - slow);
    across = Math.abs(across) <= slow ? 0 : across - Math.sign(across) * slow;
    this.vx = along * ux - across * uy;
    this.vy = along * uy + across * ux;
  }

  // Pushing into a rock the pod is touching: after a moment, drill it.
  private pushInto(dt: number, stick: Stick, drillSpeed: number): boolean {
    const dir = pushedDir(stick);
    const [dx, dy] = dir ? DIRS[dir] : [0, 0];
    const col = Math.floor(this.cx / TILE) + dx;
    const row = Math.floor(this.cy / TILE) + dy;
    const reach = SPACE.drill.reach * TILE;
    if (!dir || !this.field.drillable(col, row) || !this.overlapsSolid(this.x + dx * reach, this.y + dy * reach)) {
      this.pushDir = null;
      this.pushTime = 0;
      return false;
    }
    if (dir !== this.pushDir) this.pushTime = 0;
    this.pushDir = dir;
    this.pushTime += dt;
    if (this.sinceDrill > SPACE.drill.chain && this.pushTime < SPACE.drill.hold) return false;

    const isOre = this.field.get(col, row) >= Cell.FirstOre;
    const duration = ((DRILL.baseTime * this.field.hardness(col, row)) / drillSpeed) * (isOre ? SPACE.drill.oreFactor : 1);
    this.drill = { dir, col, row, fromX: this.x, fromY: this.y, t: 0, duration };
    this.vx = 0;
    this.vy = 0;
    return true;
  }

  private updateDrill(dt: number): Dug | null {
    const d = this.drill!;
    d.t += dt;
    const p = Math.min(1, d.t / d.duration);
    // Ends in the middle of the cell, so it can turn any way from there.
    this.x = d.fromX + (d.col * TILE + (TILE - this.w) / 2 - d.fromX) * p;
    this.y = d.fromY + (d.row * TILE + (TILE - this.h) / 2 - d.fromY) * p;
    if (p < 1) return null;
    const cell = this.field.get(d.col, d.row);
    this.field.dig(d.col, d.row);
    this.drill = null;
    this.sinceDrill = 0;
    return { col: d.col, row: d.row, cell };
  }

  // Move along one axis, stopping at rock.
  private move(dx: number, dy: number, stick: Stick, dt: number): void {
    if (dx === 0 && dy === 0) return;
    const nx = this.x + dx;
    const ny = this.y + dy;
    if (!this.overlapsSolid(nx, ny)) {
      this.x = nx;
      this.y = ny;
      return;
    }
    if (this.slideIntoGap(dx, dy, stick, dt)) return;
    if (dx !== 0) {
      this.x = dx > 0 ? Math.floor((nx + this.w - EPS) / TILE) * TILE - this.w : (Math.floor(nx / TILE) + 1) * TILE;
      this.bump = Math.max(this.bump, Math.abs(this.vx));
      this.vx = 0;
    } else {
      this.y = dy > 0 ? Math.floor((ny + this.h - EPS) / TILE) * TILE - this.h : (Math.floor(ny / TILE) + 1) * TILE;
      this.bump = Math.max(this.bump, Math.abs(this.vy));
      this.vy = 0;
    }
  }

  // Caught on the corner of an opening the pod's middle is lined up with: ease it
  // across, so entering a one-tile tunnel doesn't need pixel-perfect steering.
  private slideIntoGap(dx: number, dy: number, stick: Stick, dt: number): boolean {
    const dir = pushedDir(stick);
    if (!dir) return false;
    const [sx, sy] = DIRS[dir];
    if (Math.sign(dx) !== sx || Math.sign(dy) !== sy) return false;
    const col = Math.floor(this.cx / TILE);
    const row = Math.floor(this.cy / TILE);
    if (this.field.solid(col + sx, row + sy)) return false;
    const step = 6 * TILE * dt;
    const toX = dx ? this.x : approach(this.x, col * TILE + (TILE - this.w) / 2, step);
    const toY = dy ? this.y : approach(this.y, row * TILE + (TILE - this.h) / 2, step);
    if (this.overlapsSolid(toX, toY)) return false;
    this.x = toX;
    this.y = toY;
    return true;
  }

  private overlapsSolid(x: number, y: number): boolean {
    const c1 = Math.floor((x + this.w - EPS) / TILE);
    const r1 = Math.floor((y + this.h - EPS) / TILE);
    for (let r = Math.floor(y / TILE); r <= r1; r++) {
      for (let c = Math.floor(x / TILE); c <= c1; c++) if (this.field.solid(c, r)) return true;
    }
    return false;
  }
}

// The way the stick is mostly pushed, if it's pushed firmly.
function pushedDir({ x, y }: Stick): DrillDir | null {
  if (Math.max(Math.abs(x), Math.abs(y)) < 0.5) return null;
  if (Math.abs(x) > Math.abs(y)) return x > 0 ? 'right' : 'left';
  return y > 0 ? 'down' : 'up';
}

function approach(from: number, to: number, step: number): number {
  return Math.abs(to - from) <= step ? to : from + Math.sign(to - from) * step;
}
