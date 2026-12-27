import { TILE } from '../config';
import { BELTS, FLARE, METEOROID, SPACE, WELL } from './config';
import type { Field } from './Field';
import type { SpacePod } from './SpacePod';

// The dangers of space: meteoroids, solar flares and gravity wells. Plain logic
// with no Phaser, in tiles.

export interface Meteoroid {
  x: number;
  y: number;
  vx: number; // tiles/s
  vy: number;
  wait: number; // seconds until it sets off, for the later ones in a shower
  life: number; // seconds until it's gone if it hits nothing
}

export interface Flare {
  dir: 1 | -1; // way the light travels: 1 is left to right
  t: number; // seconds since the warning began
}

export interface View {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface HazardFrame {
  damage: number; // hull, before the shield
  hit: boolean; // a meteoroid struck the pod
  broken: { x: number; y: number }[]; // where meteoroids broke up
  flare: 'warning' | 'burning' | null; // set on the frame each stage starts
  swallowed: boolean; // fell into a gravity well
}

export class Hazards {
  meteoroids: Meteoroid[] = [];
  flare: Flare | null = null;
  pulled = false; // in reach of a gravity well
  private nextMeteoroid = BELTS[0].meteoroidGap;
  private nextFlare = 30;

  constructor(private field: Field, private rand: () => number = Math.random) {}

  // Clear skies, for a pod back at the station.
  reset(): void {
    this.meteoroids = [];
    this.flare = null;
    this.pulled = false;
    this.nextMeteoroid = BELTS[0].meteoroidGap;
    this.nextFlare = 30;
  }

  get burning(): boolean {
    return this.flare !== null && this.flare.t >= FLARE.warning;
  }

  update(dt: number, pod: SpacePod, view: View): HazardFrame {
    const frame: HazardFrame = { damage: 0, hit: false, broken: [], flare: null, swallowed: false };
    const [x, y] = [pod.cx / TILE, pod.cy / TILE];
    const safe = this.field.fromStation(x, y) === 0;
    this.updateMeteoroids(dt, pod, view, safe, frame);
    this.updateFlare(dt, x, y, pod.h / TILE, safe, frame);
    this.updateWells(pod, x, y, frame);
    return frame;
  }

  private updateMeteoroids(dt: number, pod: SpacePod, view: View, safe: boolean, frame: HazardFrame): void {
    const [px, py] = [pod.cx / TILE, pod.cy / TILE];
    if (!safe && (this.nextMeteoroid -= dt) <= 0) {
      const belt = this.field.beltAt(px, py);
      this.nextMeteoroid = belt.meteoroidGap * (0.6 + this.rand() * 0.8);
      const count = this.rand() < belt.shower ? 3 : 1;
      for (let i = 0; i < count; i++) this.meteoroids.push(this.launch(pod, view, i * 0.4));
    }
    this.meteoroids = this.meteoroids.filter((m) => {
      if (m.wait > 0) {
        m.wait -= dt;
        return true;
      }
      m.x += m.vx * dt;
      m.y += m.vy * dt;
      m.life -= dt;
      if (Math.hypot(m.x - px, m.y - py) < METEOROID.radius + 0.4) {
        const speed = Math.hypot(m.vx, m.vy);
        frame.damage += METEOROID.damage;
        frame.hit = true;
        if (!pod.drillDir) {
          pod.vx += (m.vx / speed) * METEOROID.knock * TILE;
          pod.vy += (m.vy / speed) * METEOROID.knock * TILE;
        }
        frame.broken.push(m);
        return false;
      }
      // They break up on rock, and at the station's zone.
      if (this.field.solid(Math.floor(m.x), Math.floor(m.y)) || this.field.fromStation(m.x, m.y) === 0) {
        frame.broken.push(m);
        return false;
      }
      return m.life > 0;
    });
  }

  // Starts out of view, heading for about where the pod will be. Tries for a
  // direction with open space up to the view, so most of them get there.
  private launch(pod: SpacePod, view: View, wait: number): Meteoroid {
    const speed = METEOROID.speed[0] + this.rand() * (METEOROID.speed[1] - METEOROID.speed[0]);
    const spread = () => (this.rand() * 2 - 1) * METEOROID.aimSpread;
    let best!: Meteoroid;
    for (let tries = 0; tries < 6; tries++) {
      const a = this.rand() * Math.PI * 2;
      const [ux, uy] = [Math.cos(a), Math.sin(a)];
      const inView = Math.min(view.width / 2 / Math.max(0.01, Math.abs(ux)), view.height / 2 / Math.max(0.01, Math.abs(uy)));
      const far = inView + METEOROID.leadIn;
      const time = far / speed;
      const tx = pod.cx / TILE + (pod.vx / TILE) * time * 0.5 + spread();
      const ty = pod.cy / TILE + (pod.vy / TILE) * time * 0.5 + spread();
      best = { x: tx - ux * far, y: ty - uy * far, vx: ux * speed, vy: uy * speed, wait, life: time * 2.2 };
      let clear = true;
      for (let d = 0; d < METEOROID.leadIn && clear; d += 0.5) clear = !this.field.solid(Math.floor(best.x + ux * d), Math.floor(best.y + uy * d));
      if (clear) break;
    }
    return best;
  }

  private updateFlare(dt: number, x: number, y: number, height: number, safe: boolean, frame: HazardFrame): void {
    if (!this.flare) {
      const gap = safe ? null : this.field.beltAt(x, y).flareGap;
      if (!gap || (this.nextFlare -= dt) > 0) return;
      this.nextFlare = gap[0] + this.rand() * (gap[1] - gap[0]);
      this.flare = { dir: this.rand() < 0.5 ? 1 : -1, t: 0 };
      frame.flare = 'warning';
      return;
    }
    const before = this.burning;
    this.flare.t += dt;
    if (!before && this.burning) frame.flare = 'burning';
    if (this.flare.t >= FLARE.warning + FLARE.burn) this.flare = null;
    else if (this.burning && !safe) frame.damage += FLARE.dps * dt * this.light(x, y, height);
  }

  // How much of something `height` tall is in the flare's light: 0 to 1.
  light(x: number, y: number, height: number): number {
    const rows = [-0.4, 0, 0.4].map((f) => Math.floor(y + f * height));
    return rows.filter((row) => !this.shaded(Math.floor(x), row)).length / rows.length;
  }

  private shaded(col: number, row: number): boolean {
    for (let i = 1; i <= FLARE.shade; i++) if (this.field.solid(col - i * this.flare!.dir, row)) return this.insideField(col - i * this.flare!.dir, row);
    return false;
  }

  // The runs of open cells in `row` that the light reaches between two columns,
  // each from the light's side, and whether it ends against rock.
  litRuns(row: number, c0: number, c1: number): { from: number; to: number; rock: boolean }[] {
    const { dir } = this.flare!;
    const runs: { from: number; to: number; rock: boolean }[] = [];
    const [start, end] = dir > 0 ? [c0, c1] : [c1, c0];
    let dark = 0; // cells of shadow still to go
    let run: { from: number; to: number; rock: boolean } | null = null;
    for (let c = start - dir * FLARE.shade; c !== end + dir; c += dir) {
      const shown = c >= c0 && c <= c1;
      if (this.field.solid(c, row) && this.insideField(c, row)) {
        if (run) run.rock = true;
        run = null;
        dark = FLARE.shade;
      } else if (dark > 0) dark--;
      else if (shown) {
        if (run) run.to = c;
        else runs.push((run = { from: c, to: c, rock: false }));
      }
    }
    return runs;
  }

  private insideField(col: number, row: number): boolean {
    return col >= 0 && col < this.field.size && row >= 0 && row < this.field.size;
  }

  private updateWells(pod: SpacePod, x: number, y: number, frame: HazardFrame): void {
    pod.pull = { x: 0, y: 0 };
    this.pulled = false;
    for (const well of this.field.wells) {
      const [dx, dy] = [well.x - x, well.y - y];
      const d = Math.hypot(dx, dy);
      if (d > WELL.range) continue;
      this.pulled = true;
      if (d < WELL.core) frame.swallowed = true;
      const pull = WELL.pull * (2 / Math.max(d, 1)) ** WELL.falloff;
      pod.pull = { x: (dx / d) * pull, y: (dy / d) * pull };
    }
  }
}
