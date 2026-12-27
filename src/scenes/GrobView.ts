import Phaser from 'phaser';
import type { Grob, Laser, Side } from '../boss/Grob';
import { TILE } from '../config';
import { GROB } from '../space/config';
import { Cell, type Field } from '../space/Field';
import { drawHull, makeGrobParts, moodColor } from './grobArt';

const Depth = { glow: 0.8, hull: 1, eye: 1.1, tunnel: 1.2, shield: 2.5, laser: 3.4, sparks: 4 }; // the pod is at 3
const SIZE = GROB.size * TILE;
const RED = 0xff3b3b;

// Draws Grob: the hull, the eye that follows the pod, the shields and the lasers.
export class GrobView {
  private tex: Phaser.Textures.CanvasTexture;
  private hull: Phaser.GameObjects.Image;
  private iris: Phaser.GameObjects.Image;
  private lid: Phaser.GameObjects.Image;
  private aura: Phaser.GameObjects.Image;
  private muzzles: Phaser.GameObjects.Image[];
  private tunnel: Phaser.GameObjects.Graphics;
  private shield: Phaser.GameObjects.Graphics;
  private beams: Phaser.GameObjects.Graphics;
  private sparks: Phaser.GameObjects.Particles.ParticleEmitter;
  private shownMood = -1;
  private clock = 0;
  private blinkUntil = 0;
  private x0: number; // top left, px
  private y0: number;

  constructor(private scene: Phaser.Scene, private grob: Grob, private field: Field) {
    if (!scene.textures.exists('grob-glow')) makeGrobParts(scene);
    if (scene.textures.exists('grob')) scene.textures.remove('grob');
    this.tex = scene.textures.createCanvas('grob', SIZE, SIZE)!;
    [this.x0, this.y0] = [grob.x0 * TILE, grob.y0 * TILE];
    const [x, y] = [grob.mid.x * TILE, grob.mid.y * TILE];
    const lit = (key: string, depth: number) => scene.add.image(x, y, key).setDepth(depth).setBlendMode(Phaser.BlendModes.ADD);
    this.aura = lit('grob-glow', Depth.glow).setDisplaySize(SIZE * 2, SIZE * 2);
    this.hull = scene.add.image(x, y, 'grob').setDepth(Depth.hull);
    this.iris = scene.add.image(x, y, 'grob-iris0').setDepth(Depth.eye);
    this.lid = scene.add.image(x, y, 'grob-lid1').setDepth(Depth.eye + 0.01);
    this.muzzles = [0, 1, 2, 3].map((i) => {
      const g = grob.gun(i);
      return lit('grob-glow', Depth.laser).setPosition(g.x * TILE, g.y * TILE).setTint(RED);
    });
    this.tunnel = scene.add.graphics().setDepth(Depth.tunnel);
    this.shield = scene.add.graphics().setDepth(Depth.shield).setBlendMode(Phaser.BlendModes.ADD);
    this.beams = scene.add.graphics().setDepth(Depth.laser);
    this.sparks = scene.add
      .particles(0, 0, 'px', {
        emitting: false,
        lifespan: { min: 300, max: 800 },
        speed: { min: 60, max: 330 },
        scale: { start: 2.6, end: 0.4 },
        color: [0xfff2b8, 0xffd36b, 0xffa13b, 0x93a39e],
      })
      .setDepth(Depth.sparks);
  }

  update(dt: number): void {
    const { grob } = this;
    this.clock += dt;
    if (grob.mood !== this.shownMood) {
      this.shownMood = grob.mood;
      this.redraw();
      this.iris.setTexture(`grob-iris${grob.mood}`);
      this.aura.setTint(moodColor(grob.mood));
    }
    const reach = grob.awake ? 10 : 0;
    this.iris.setPosition(this.hull.x + Math.cos(grob.look) * reach, this.hull.y + Math.sin(grob.look) * reach);
    // Shut while he sleeps or takes a hit, narrowed while the pod is inside him.
    const shut = !grob.awake || this.clock < this.blinkUntil;
    this.lid.setVisible(shut || grob.inside !== null).setTexture(shut ? 'grob-lid1' : 'grob-lid0');
    this.aura.setAlpha((grob.awake ? 0.22 : 0.08) + 0.04 * Math.sin(this.clock * 2.5));
    this.drawTunnel();
    this.drawShields();
    this.drawLasers();
  }

  // Cells of his hull that were dug out, or closed up again.
  redraw(): void {
    const { x0, y0 } = this.grob;
    drawHull(this.tex.getContext(), this.grob.mood, (col, row) => this.field.get(x0 + col, y0 + row) === Cell.Dug);
    this.tex.refresh();
  }

  hit(x: number, y: number): void {
    this.blinkUntil = this.clock + 0.9;
    this.sparks.emitParticleAt(x, y, 50);
  }

  crush(x: number, y: number): void {
    this.sparks.emitParticleAt(x, y, 14);
  }

  // Breaks up in a run of blasts. The wreck in the field takes his place as the hull goes.
  defeat(): void {
    const { scene, hull } = this;
    for (const part of [this.tunnel, this.shield, this.beams, this.iris, ...this.muzzles]) part.setVisible(false);
    this.lid.setVisible(true).setTexture('grob-lid1');
    for (let i = 0; i < 12; i++) {
      scene.time.delayedCall(i * 150, () => {
        const at = () => (Math.random() - 0.5) * SIZE * 0.9;
        this.sparks.emitParticleAt(hull.x + at(), hull.y + at(), 24);
      });
    }
    this.aura.setTint(0xffd36b).setAlpha(0.9);
    scene.tweens.add({ targets: [hull, this.lid, this.aura], alpha: 0, delay: 700, duration: 1200, onComplete: () => [hull, this.lid, this.aura].forEach((part) => part.setVisible(false)) });
  }

  // The walls of the way in glow red, blinking faster as he gets ready to crush it.
  private drawTunnel(): void {
    const { tunnel, grob, field } = this;
    tunnel.clear();
    if (grob.crushIn === null) return;
    const left = grob.crushIn / GROB.crush.after;
    const alpha = 0.55 + 0.45 * Math.sin(this.clock * (8 + 16 * (1 - left)));
    tunnel.fillStyle(RED, alpha);
    for (let row = 0; row < GROB.size; row++) {
      for (let col = 0; col < GROB.size; col++) {
        const [c, r] = [grob.x0 + col, grob.y0 + row];
        if (field.get(c, r) !== Cell.Dug) continue;
        const [x, y] = [this.x0 + col * TILE, this.y0 + row * TILE];
        if (field.solid(c - 1, r)) tunnel.fillRect(x, y + 4, 4, TILE - 8);
        if (field.solid(c + 1, r)) tunnel.fillRect(x + TILE - 4, y + 4, 4, TILE - 8);
        if (field.solid(c, r - 1)) tunnel.fillRect(x + 4, y, TILE - 8, 4);
        if (field.solid(c, r + 1)) tunnel.fillRect(x + 4, y + TILE - 4, TILE - 8, 4);
      }
    }
  }

  // Red hexagons along the sides that are shut.
  private drawShields(): void {
    const { shield, grob } = this;
    shield.clear();
    for (const side of grob.shielded) {
      for (let i = 0; i < 22; i++) {
        const [x, y] = this.along(side, i * 16.8);
        shield.fillStyle(0xff4638, 0.42 + 0.2 * Math.sin(this.clock * 5 + i * 1.3));
        shield.fillPoints([[-8, -5], [0, -10], [8, -5], [8, 5], [0, 10], [-8, 5]].map(([px, py]) => new Phaser.Math.Vector2(x + px, y + py)), true);
      }
    }
  }

  private along(side: Side, d: number): [number, number] {
    const out = 12;
    if (side === 'left') return [this.x0 - out, this.y0 + d];
    if (side === 'right') return [this.x0 + SIZE + out, this.y0 + d];
    if (side === 'top') return [this.x0 + d, this.y0 - out];
    return [this.x0 + d, this.y0 + SIZE + out];
  }

  // A thin dashed line first, then the beam. The gun glows brighter as it charges.
  private drawLasers(): void {
    const { beams, grob } = this;
    beams.clear();
    const charge = [0.25, 0.25, 0.25, 0.25];
    for (const l of grob.lasers) {
      if (l.t < 0) continue;
      const g = grob.gun(l.gun);
      const [x, y] = [g.x * TILE, g.y * TILE];
      const firing = grob.firing(l);
      charge[l.gun] = firing ? 1 : 0.3 + 0.6 * (l.t / (l.sweep ? GROB.sweep.warning : GROB.laser.warning));
      if (firing) this.beam(l, x, y);
      else this.warning(l, x, y);
    }
    this.muzzles.forEach((m, i) => m.setAlpha(grob.awake ? charge[i] : 0).setDisplaySize(TILE * (1.4 + 2 * charge[i]), TILE * (1.4 + 2 * charge[i])));
  }

  private warning(l: Laser, x: number, y: number): void {
    const [ux, uy] = [Math.cos(l.angle), Math.sin(l.angle)];
    const locked = l.sweep !== 0 || l.t >= GROB.laser.lock;
    this.beams.lineStyle(locked ? 3 : 2, RED, locked ? 0.95 : 0.55);
    const length = GROB.laser.length * TILE;
    for (let d = (this.clock * 60) % 14; d < length; d += 14) this.beams.lineBetween(x + ux * d, y + uy * d, x + ux * (d + 7), y + uy * (d + 7));
  }

  private beam(l: Laser, x: number, y: number): void {
    const length = GROB.laser.length * TILE;
    const flicker = 1 + 0.15 * Math.sin(this.clock * 60);
    for (const [width, color, alpha] of [[22, RED, 0.25], [13, 0xff5a4a, 0.6], [5, 0xfff0ea, 1]]) {
      this.beams.lineStyle(width * flicker, color, alpha).lineBetween(x, y, x + Math.cos(l.angle) * length, y + Math.sin(l.angle) * length);
    }
  }
}
