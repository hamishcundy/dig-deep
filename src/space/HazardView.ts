import Phaser from 'phaser';
import { TILE } from '../config';
import { FLARE } from './config';
import type { Field } from './Field';
import type { Hazards, Meteoroid } from './Hazards';
import { makeMeteoroid, makeWell } from './spaceArt';

const LIGHT = 0xff9a3b;
const Depth = { well: 0.4, light: 0.5, rim: 1.5, meteoroid: 3.5 }; // rocks are at 1, the pod at 3

// Draws the dangers: meteoroids with their trails, a flare's light and shadows,
// and the gravity wells.
export class HazardView {
  private rocks = new Map<Meteoroid, Phaser.GameObjects.Image>();
  private wells: Phaser.GameObjects.Image[];
  private light: Phaser.GameObjects.Graphics;
  private rim: Phaser.GameObjects.Graphics;
  private trail: Phaser.GameObjects.Particles.ParticleEmitter;
  private clock = 0;

  constructor(private scene: Phaser.Scene, private field: Field, private hazards: Hazards) {
    if (!scene.textures.exists('well')) {
      makeWell(scene);
      makeMeteoroid(scene);
    }
    this.wells = field.wells.map((w) => {
      scene.add.circle(w.x * TILE, w.y * TILE, 44, 0x000000).setDepth(Depth.well + 0.01);
      return scene.add.image(w.x * TILE, w.y * TILE, 'well').setDepth(Depth.well);
    });
    this.light = scene.add.graphics().setDepth(Depth.light);
    this.rim = scene.add.graphics().setDepth(Depth.rim);
    this.trail = scene.add
      .particles(0, 0, 'puff', {
        emitting: false,
        lifespan: { min: 250, max: 550 },
        speed: { min: 0, max: 25 },
        scale: { start: 1.7, end: 0.4 },
        alpha: { start: 0.9, end: 0 },
        color: [0xfff2a8, 0xffa13b, 0xd9480f, 0x4a3030],
        colorEase: 'quad.out',
      })
      .setDepth(Depth.meteoroid - 0.1);
  }

  update(dt: number, view: Phaser.Geom.Rectangle): void {
    this.clock += dt;
    for (const well of this.wells) well.rotation += dt * 0.6;
    this.drawMeteoroids(dt);
    this.drawFlare(view);
  }

  // Where meteoroids still out of view will come in, as shares of the view.
  threats(view: Phaser.Geom.Rectangle): { x: number; y: number }[] {
    return this.hazards.meteoroids.flatMap((m) => {
      if (view.contains(m.x * TILE, m.y * TILE)) return [];
      // How long until it crosses each pair of edges; it's in view between the later start and the earlier end.
      const cross = (p: number, v: number, from: number, to: number) => {
        const [a, b] = [(from - p) / v, (to - p) / v];
        return a < b ? [a, b] : [b, a];
      };
      const [x0, x1] = cross(m.x * TILE, m.vx * TILE || 0.001, view.x, view.right);
      const [y0, y1] = cross(m.y * TILE, m.vy * TILE || 0.001, view.y, view.bottom);
      const t = Math.max(x0, y0);
      if (t < 0 || t > Math.min(x1, y1)) return [];
      return [{ x: (m.x * TILE + m.vx * TILE * t - view.x) / view.width, y: (m.y * TILE + m.vy * TILE * t - view.y) / view.height }];
    });
  }

  private drawMeteoroids(dt: number): void {
    for (const [m, image] of this.rocks) {
      if (this.hazards.meteoroids.includes(m)) continue;
      image.destroy();
      this.rocks.delete(m);
    }
    for (const m of this.hazards.meteoroids) {
      if (m.wait > 0) continue;
      let image = this.rocks.get(m);
      if (!image) this.rocks.set(m, (image = this.scene.add.image(0, 0, 'meteoroid').setDepth(Depth.meteoroid)));
      image.setPosition(m.x * TILE, m.y * TILE).rotation += dt * 5;
      if (dt > 0) this.trail.emitParticleAt(m.x * TILE - m.vx * 1.2, m.y * TILE - m.vy * 1.2, 1);
    }
  }

  // Bands of light with a shadow behind each rock. During the warning they show
  // faintly, so it's clear which places will be safe.
  private drawFlare(view: Phaser.Geom.Rectangle): void {
    const { light, rim, hazards, clock } = this;
    light.clear();
    rim.clear();
    if (!hazards.flare) return;
    const { dir, t } = hazards.flare;
    const { burning } = hazards;
    const left = FLARE.warning + FLARE.burn - t;
    const alpha = burning ? Math.min(1, left * 3) * (0.44 + 0.05 * Math.sin(clock * 23)) : 0.07 + 0.06 * (0.5 + 0.5 * Math.sin(t * Math.PI * 2 - 1.5)) + 0.05 * (t / FLARE.warning);
    const c0 = Math.floor(view.x / TILE);
    const c1 = Math.floor(view.right / TILE);
    for (let row = Math.floor(view.y / TILE); row <= view.bottom / TILE; row++) {
      for (const { from, to, rock } of hazards.litRuns(row, c0, c1)) {
        const x = Math.min(from, to) * TILE;
        const w = (Math.abs(to - from) + 1) * TILE;
        light.fillStyle(LIGHT, alpha).fillRect(x, row * TILE, w, TILE);
        if (rock) rim.fillStyle(0xfff2c8, burning ? 0.95 : alpha * 2).fillRect(dir > 0 ? x + w - 1 : x - 3, row * TILE, 4, TILE);
        if (!burning) continue;
        // Streaks rushing past in the light.
        for (let i = 0; i < 2; i++) {
          const phase = (row * 0.377 + i * 0.53 + clock * (1.6 + ((row * 7 + i * 3) % 5) * 0.25)) % 1;
          const sx = dir > 0 ? view.x - 60 + phase * (view.width + 120) : view.right + 60 - phase * (view.width + 120);
          if (sx > x && sx + 40 < x + w) light.fillStyle(0xfff2c8, 0.8).fillRect(sx, row * TILE + ((row * 13 + i * 17) % 28), 40, 2);
        }
      }
    }
  }
}
