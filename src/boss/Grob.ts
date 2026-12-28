import { TILE } from '../config';
import { Cell, type Field, type Overlay } from '../space/Field';
import type { SpacePod } from '../space/SpacePod';
import { GROB } from '../space/config';

// Grob, the machine cube. Plain logic with no Phaser, in tiles. His hull is laid
// over the field's cells, so the pod drills it like rock.

export type Side = 'top' | 'right' | 'bottom' | 'left';
const OUT: Record<Side, [number, number]> = { top: [0, -1], right: [1, 0], bottom: [0, 1], left: [-1, 0] };
const CORNERS: [number, number][] = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
const RAD = Math.PI / 180;

export interface Laser {
  gun: number;
  angle: number;
  t: number; // seconds since its warning began; below 0 it hasn't yet
  sweep: 1 | -1 | 0; // the way it swings, or 0 for an aimed shot
  spent: boolean; // an aimed shot hits once
}

export interface GrobFrame {
  damage: number;
  reason: 'laser' | 'crush' | 'shield' | null;
  woke: boolean;
  slept: boolean;
  aimed: boolean; // a warning line appeared
  fired: boolean;
  crushed: boolean;
  changed: { col: number; row: number }[]; // hull that needs redrawing
}

export type GrobBlast = 'hit' | 'defeated' | 'short'; // short: in his hull, but not at the eye

export class Grob {
  awake = false;
  lasers: Laser[] = [];
  shielded: Side[] = []; // oldest first
  inside: number | null = null; // seconds since the pod got into the hull
  look = 0; // the way the eye looks, in radians
  readonly x0: number; // top left of the hull, in tiles
  readonly y0: number;
  readonly mid: { x: number; y: number };
  private overlay: Overlay;
  private entry: Side = 'top';
  private wait = 1.5; // until the next attack
  private attacks = 0;
  private zapWait = 0;
  private sweepWait = 0;
  private thrown: { fromX: number; fromY: number; toX: number; toY: number; side: Side; t: number } | null = null;

  constructor(private field: Field, site: { x: number; y: number }, public hits: number, private rand: () => number = Math.random) {
    const { size } = GROB;
    this.x0 = site.x - (size - 1) / 2;
    this.y0 = site.y - (size - 1) / 2;
    this.mid = { x: this.x0 + size / 2, y: this.y0 + size / 2 };
    this.overlay = { col: this.x0, row: this.y0, size, cells: new Uint8Array(size * size) };
    this.rebuild();
    field.overlay = this.overlay;
  }

  // 0 green, 1 orange, 2 red.
  get mood(): 0 | 1 | 2 {
    return Math.min(2, Math.floor((this.hits / GROB.hits) * 3)) as 0 | 1 | 2;
  }

  // The pod is being thrown out, so it can't be steered.
  get throwing(): boolean {
    return this.thrown !== null;
  }

  // Seconds until the tunnel shuts, or null when the pod isn't in his hull.
  get crushIn(): number | null {
    return this.inside === null ? null : Math.max(0, GROB.crush.after - this.inside);
  }

  gun(i: number): { x: number; y: number } {
    const [sx, sy] = CORNERS[i];
    return { x: this.mid.x + sx * (GROB.size / 2 + 0.15), y: this.mid.y + sy * (GROB.size / 2 + 0.15) };
  }

  firing(l: Laser): boolean {
    return l.t >= (l.sweep ? GROB.sweep.warning : GROB.laser.warning);
  }

  // As he was when the fight began.
  heal(hits: number, shielded: Side[]): void {
    this.hits = hits;
    this.shielded = [...shielded];
  }

  // After the pod is lost or leaves by teleport.
  calm(): { col: number; row: number }[] {
    this.awake = false;
    this.lasers = [];
    this.inside = null;
    this.thrown = null;
    this.wait = 1.5;
    return this.rebuild();
  }

  update(dt: number, pod: SpacePod): GrobFrame {
    const frame: GrobFrame = { damage: 0, reason: null, woke: false, slept: false, aimed: false, fired: false, crushed: false, changed: [] };
    const [x, y] = [pod.cx / TILE, pod.cy / TILE];
    const far = Math.hypot(x - this.mid.x, y - this.mid.y);
    if (!this.awake) {
      if (far > GROB.wakeRange) return frame;
      this.awake = frame.woke = true;
    } else if (far > GROB.sleepRange) {
      frame.changed = this.calm();
      frame.slept = true;
      return frame;
    }
    this.look = Math.atan2(y - this.mid.y, x - this.mid.x);
    if (this.thrown) {
      this.updateThrow(dt, pod);
      return frame;
    }
    this.updateInside(dt, pod, x, y, frame);
    this.updateShields(dt, pod, frame);
    this.updateLasers(dt, pod, x, y, frame);
    return frame;
  }

  // Dynamite set off by the pod. null if it isn't in his hull.
  blast(pod: SpacePod): GrobBlast | null {
    if (this.inside === null || this.thrown) return null;
    const half = GROB.core / 2;
    const dx = Math.max(0, Math.abs(pod.cx / TILE - this.mid.x) - half);
    const dy = Math.max(0, Math.abs(pod.cy / TILE - this.mid.y) - half);
    if (Math.hypot(dx, dy) > GROB.hitRange) return 'short';
    this.hits++;
    if (this.hits >= GROB.hits) {
      this.lasers = [];
      this.shielded = [];
      this.throwOut(pod);
      return 'defeated';
    }
    this.shielded = [...this.shielded.filter((s) => s !== this.entry), this.entry].slice(-GROB.shieldedSides);
    this.lasers = [];
    this.wait = GROB.stun;
    this.throwOut(pod);
    return 'hit';
  }

  private updateInside(dt: number, pod: SpacePod, x: number, y: number, frame: GrobFrame): void {
    const depth: [Side, number][] = [['left', x - this.x0], ['right', this.x0 + GROB.size - x], ['top', y - this.y0], ['bottom', this.y0 + GROB.size - y]];
    const [side, least] = depth.reduce((a, b) => (b[1] < a[1] ? b : a));
    if (least > 0) {
      if (this.inside === null) {
        this.inside = 0;
        this.entry = side;
      }
      this.inside += dt;
      if (this.inside < GROB.crush.after) return;
      frame.damage += GROB.crush.damage;
      frame.reason = 'crush';
      frame.crushed = true;
      this.wait = GROB.stun;
      this.throwOut(pod);
    } else {
      this.inside = null;
      // Out of the hull altogether, it heals. Not while the pod is still drilling into it.
      if (least < -Math.max(pod.w, pod.h) / TILE / 2 && !pod.drillDir) frame.changed = this.rebuild();
    }
  }

  private throwOut(pod: SpacePod): void {
    const [ox, oy] = OUT[this.entry];
    const reach = GROB.size / 2 + GROB.eject.out;
    const inLine = (v: number, mid: number) => Math.max(mid - 4, Math.min(mid + 4, v)) * TILE;
    const toX = ox ? (this.mid.x + ox * reach) * TILE : inLine(pod.cx / TILE, this.mid.x);
    const toY = oy ? (this.mid.y + oy * reach) * TILE : inLine(pod.cy / TILE, this.mid.y);
    pod.stopDrill();
    this.inside = null;
    this.thrown = { fromX: pod.cx, fromY: pod.cy, toX, toY, side: this.entry, t: 0 };
  }

  private updateThrow(dt: number, pod: SpacePod): void {
    const e = this.thrown!;
    e.t = Math.min(1, e.t + dt / GROB.eject.time);
    pod.placeAt(e.fromX + (e.toX - e.fromX) * e.t, e.fromY + (e.toY - e.fromY) * e.t);
    if (e.t < 1) return;
    pod.vx = OUT[e.side][0] * GROB.eject.speed * TILE;
    pod.vy = OUT[e.side][1] * GROB.eject.speed * TILE;
    this.thrown = null;
  }

  private updateShields(dt: number, pod: SpacePod, frame: GrobFrame): void {
    this.zapWait -= dt;
    if (this.inside !== null) return;
    const { size, shield } = GROB;
    const [x, y] = [pod.cx / TILE, pod.cy / TILE];
    const [l, r, t, b] = [pod.x / TILE, (pod.x + pod.w) / TILE, pod.y / TILE, (pod.y + pod.h) / TILE];
    const [x1, y1] = [this.x0 + size, this.y0 + size];
    for (const side of this.shielded) {
      const across = side === 'left' || side === 'right' ? b > this.y0 && t < y1 : r > this.x0 && l < x1;
      const into = { left: r - (this.x0 - shield.reach), right: x1 + shield.reach - l, top: b - (this.y0 - shield.reach), bottom: y1 + shield.reach - t }[side];
      const beyond = { left: x < this.x0, right: x > x1, top: y < this.y0, bottom: y > y1 }[side];
      if (!across || !beyond || into <= 0) continue;
      const [ox, oy] = OUT[side];
      if (ox) pod.vx = ox * shield.knock * TILE;
      else pod.vy = oy * shield.knock * TILE;
      if (this.zapWait > 0) continue;
      this.zapWait = shield.again;
      frame.damage += shield.damage;
      frame.reason = 'shield';
    }
  }

  private updateLasers(dt: number, pod: SpacePod, x: number, y: number, frame: GrobFrame): void {
    const { laser, sweep } = GROB;
    this.sweepWait -= dt;
    // Safe from the guns inside his hull, so he saves his next attack for after.
    if (!this.lasers.length && this.inside === null && (this.wait -= dt) <= 0) this.attack(x, y);
    for (const l of this.lasers) {
      const before = l.t;
      const wasFiring = this.firing(l);
      l.t += dt;
      if (before < 0 && l.t >= 0) frame.aimed = true;
      if (l.sweep) l.angle = this.diagonal(l.gun) + l.sweep * sweepAt(l.t - sweep.warning);
      else if (l.t < laser.lock) l.angle = this.aim(l.gun, pod);
      if (!this.firing(l)) continue;
      if (!wasFiring) frame.fired = true;
      if (this.inside !== null || l.spent || (l.sweep && this.sweepWait > 0) || !this.onBeam(l, x, y)) continue;
      if (l.sweep) this.sweepWait = sweep.again;
      else l.spent = true;
      frame.damage += laser.damage;
      frame.reason = 'laser';
    }
    if (!this.lasers.length) return;
    this.lasers = this.lasers.filter((l) => l.t < (l.sweep ? sweep.warning + sweep.time : laser.warning + laser.burn));
    if (!this.lasers.length) this.wait = GROB.gap[this.mood];
  }

  private attack(x: number, y: number): void {
    const { mood } = this;
    if (mood === 2 && this.attacks++ % 2 === 0) {
      const way = this.rand() < 0.5 ? 1 : -1;
      this.lasers = CORNERS.map((_, gun) => ({ gun, angle: 0, t: -0.001, sweep: way, spent: false }));
      return;
    }
    // The nearest guns that can see the pod past his own hull.
    const guns = CORNERS.map((_, gun) => gun)
      .filter((gun) => this.clear(gun, x, y))
      .sort((a, b) => this.gunDistance(a, x, y) - this.gunDistance(b, x, y));
    this.lasers = guns.slice(0, GROB.volley[mood]).map((gun, i) => ({ gun, angle: 0, t: -0.001 - i * GROB.between, sweep: 0, spent: false }));
  }

  private clear(gun: number, x: number, y: number): boolean {
    const g = this.gun(gun);
    const [sx, sy] = CORNERS[gun];
    return (x - g.x) * sx > 0 || (y - g.y) * sy > 0;
  }

  private gunDistance(gun: number, x: number, y: number): number {
    const g = this.gun(gun);
    return Math.hypot(x - g.x, y - g.y);
  }

  private aim(gun: number, pod: SpacePod): number {
    const g = this.gun(gun);
    const { lead } = GROB.laser;
    return Math.atan2((pod.cy + pod.vy * lead) / TILE - g.y, (pod.cx + pod.vx * lead) / TILE - g.x);
  }

  private diagonal(gun: number): number {
    const [sx, sy] = CORNERS[gun];
    return Math.atan2(sy, sx);
  }

  private onBeam(l: Laser, x: number, y: number): boolean {
    const g = this.gun(l.gun);
    const [ux, uy] = [Math.cos(l.angle), Math.sin(l.angle)];
    const along = (x - g.x) * ux + (y - g.y) * uy;
    const across = Math.abs((x - g.x) * uy - (y - g.y) * ux);
    return along > 0 && along < GROB.laser.length && across < GROB.laser.width + POD_RADIUS;
  }

  // Makes the hull whole, with the shielded sides, the guns and the eye's housing
  // closed to the drill. Returns the cells that changed.
  private rebuild(): { col: number; row: number }[] {
    const { size, core } = GROB;
    const { cells } = this.overlay;
    const changed: { col: number; row: number }[] = [];
    const last = size - 1;
    const eye = (last - core + 1) / 2;
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        const corner = (c === 0 || c === last) && (r === 0 || r === last);
        const housing = c >= eye && c < eye + core && r >= eye && r < eye + core;
        const shut = this.shielded.some((s) => (s === 'left' && c === 0) || (s === 'right' && c === last) || (s === 'top' && r === 0) || (s === 'bottom' && r === last));
        const cell = corner || housing || shut ? Cell.Armour : Cell.Plate;
        const i = r * size + c;
        if (cells[i] === Cell.Dug) changed.push({ col: this.x0 + c, row: this.y0 + r });
        cells[i] = cell;
      }
    }
    return changed;
  }
}

const POD_RADIUS = 0.38; // tiles, for lasers

// Degrees from the corner's diagonal, in radians, this long after the sweep starts.
function sweepAt(t: number): number {
  const { from, to, time } = GROB.sweep;
  return (from + (to - from) * Math.max(0, Math.min(1, t / time))) * RAD;
}
