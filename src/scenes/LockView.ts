import Phaser from 'phaser';
import { TILE } from '../config';
import { hash } from '../space/spaceArt';

const Depth = { gorlab: 6, guams: 3, grob: 4 }; // Gorlab's glows above the darkness

// Draws what shuts the way out during a boss fight: hot rock round Gorlab's
// cavern, a storm under Guams' lair, and a ring of light round Grob.
export class LockView {
  private wall: Phaser.GameObjects.Graphics;
  private glow: Phaser.GameObjects.Graphics;
  private clock = 0;

  constructor(scene: Phaser.Scene, private kind: 'gorlab' | 'guams' | 'grob') {
    this.wall = scene.add.graphics().setDepth(Depth[kind]);
    this.glow = scene.add.graphics().setDepth(Depth[kind]);
  }

  // Cells of the wall, in tiles.
  drawCells(cells: [number, number][]): void {
    const { wall, glow } = this;
    for (const [c, r] of cells) {
      const [x, y, h] = [c * TILE, r * TILE, Math.floor(hash(c, r, 7) * 2 ** 20)];
      if (this.kind === 'gorlab') {
        wall.fillStyle(0x2a0f0a).fillRect(x, y, TILE, TILE);
        wall.fillStyle(0x431811).fillRect(x + 2, y + 2, TILE - 6, TILE - 6);
        glow.fillStyle(0xff6a1a);
        for (let i = 0; i < 3; i++) glow.fillRect(x + 4 + ((h >> (i * 4)) & 15), y + 5 + i * 9, 8, 2);
      } else {
        wall.fillStyle([0x3b4160, 0x474e70, 0x323753][h % 3]).fillCircle(x + TILE / 2, y + TILE / 2 + (h % 5) - 2, TILE * 0.72);
        if (h % 3 === 0) glow.fillStyle(0xcfd8ff).fillRect(x + 12, y + 4, 4, 10).fillRect(x + 8, y + 12, 8, 4).fillRect(x + 8, y + 16, 4, 12);
      }
    }
  }

  // Middle and radius in tiles.
  drawRing(mid: { x: number; y: number }, radius: number): void {
    this.wall.lineStyle(10, 0x7dffb4, 0.12).strokeCircle(mid.x * TILE, mid.y * TILE, (radius + 0.5) * TILE);
    const steps = 72;
    this.glow.lineStyle(3, 0x7dffb4);
    for (let i = 0; i < steps; i += 2) {
      this.glow.beginPath().arc(mid.x * TILE, mid.y * TILE, (radius + 0.5) * TILE, (i / steps) * Math.PI * 2, ((i + 1) / steps) * Math.PI * 2).strokePath();
    }
  }

  update(dt: number): void {
    this.clock += dt;
    const beat = 0.5 + 0.5 * Math.sin(this.clock * 4);
    this.glow.setAlpha(this.kind === 'guams' ? (Math.floor(this.clock * 7) % 5 === 0 ? 1 : 0.15) : 0.45 + 0.55 * beat);
  }

  destroy(): void {
    this.wall.destroy();
    this.glow.destroy();
  }
}
