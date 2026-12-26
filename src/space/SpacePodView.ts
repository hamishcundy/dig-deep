import Phaser from 'phaser';
import { DRILL_FRAMES, POD_ORIGIN_Y, podFrame } from '../scenes/textures';
import type { SpacePod } from './SpacePod';

const ANGLE = { down: 0, left: 90, up: 180, right: -90 }; // turns the drill bit to face the rock

// The pod in space: jets fire opposite to the way it's thrusting.
export class SpacePodView {
  readonly sprite: Phaser.GameObjects.Sprite;
  private jets: Phaser.GameObjects.Particles.ParticleEmitter;
  private dirt: Phaser.GameObjects.Particles.ParticleEmitter;
  private jetAngle = 90;
  private dirtAngle = 0;
  private tint = 0xffffff;
  private clock = 0;
  private frame = 0;
  private tilt = 0;
  private flashUntil = 0;

  constructor(private scene: Phaser.Scene, private pod: SpacePod) {
    this.jets = scene.add
      .particles(0, 0, 'puff', {
        emitting: false,
        lifespan: { min: 200, max: 380 },
        speed: { min: 70, max: 150 },
        angle: { onEmit: () => this.jetAngle + Phaser.Math.Between(-10, 10) },
        scale: { start: 0.9, end: 1.8 },
        alpha: { start: 0.9, end: 0 },
        color: [0xfff2a8, 0xffa13b, 0xd9480f, 0x4a4a4a],
        colorEase: 'quad.out',
      })
      .setDepth(2);
    this.sprite = scene.add.sprite(0, 0, 'pod', 0).setOrigin(0.5, POD_ORIGIN_Y).setDepth(3);
    this.dirt = scene.add
      .particles(0, 0, 'px', {
        emitting: false,
        lifespan: { min: 300, max: 700 },
        speed: { min: 30, max: 110 },
        angle: { onEmit: () => this.dirtAngle + Phaser.Math.Between(-60, 60) },
        scale: { start: 1.4, end: 0.6 },
        alpha: { start: 1, end: 0.1 },
        tint: { onEmit: () => this.tint },
      })
      .setDepth(4);
  }

  // Flash red after taking damage.
  hit(): void {
    this.flashUntil = this.scene.time.now + 160;
  }

  // Bits flying out of a cell that just broke.
  burst(x: number, y: number, color: number): void {
    this.tint = color;
    for (let i = 0; i < 4; i++) {
      this.dirtAngle = i * 90;
      this.dirt.emitParticleAt(x, y, 3);
    }
  }

  update(dt: number, dead: boolean, drillColor: number): void {
    const { pod } = this;
    const dir = dt > 0 ? pod.drillDir : null;
    this.clock += dt;
    if (dir && this.clock > 0.05) {
      this.clock = 0;
      this.frame = (this.frame + 1) % DRILL_FRAMES;
    }
    const lean = dir ? 0 : pod.thrust.x * 10;
    this.tilt += (lean - this.tilt) * Math.min(1, dt * 10);
    const shake = dir ? (Math.random() - 0.5) * 1.5 : 0;
    this.sprite
      .setFrame(podFrame(this.frame, 0))
      .setPosition(pod.cx + shake, pod.cy + shake)
      .setAngle((dir ? ANGLE[dir] : 0) + this.tilt)
      .setFlipX(pod.facing < 0)
      .setTint(dead || this.scene.time.now < this.flashUntil ? 0xff5050 : 0xffffff);

    const push = Math.hypot(pod.thrust.x, pod.thrust.y);
    if (push > 0.1) {
      const [ux, uy] = [pod.thrust.x / push, pod.thrust.y / push];
      this.jetAngle = Phaser.Math.RadToDeg(Math.atan2(-uy, -ux));
      for (const side of [-7, 7]) this.jets.emitParticleAt(pod.cx - ux * 14 - uy * side, pod.cy - uy * 13 + ux * side, 1);
    }
    if (dir) {
      const [dx, dy] = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }[dir];
      this.tint = drillColor;
      this.dirtAngle = Phaser.Math.RadToDeg(Math.atan2(-dy, -dx));
      this.dirt.emitParticleAt(pod.cx + dx * 18, pod.cy + dy * 18, 2);
    }
  }
}
