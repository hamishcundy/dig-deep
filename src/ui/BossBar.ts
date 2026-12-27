import Phaser from 'phaser';
import { textStyle } from './theme';

const SEGMENT = { w: 30, h: 10, gap: 3 };

export interface BossState {
  name: string;
  left: number; // hits he can still take
  hits: number;
  color: number;
}

// A boss's name over a bar with one block for each hit left. Under the gauges on
// a phone held upright; between them and the cash on a wide screen.
export class BossBar {
  private name: Phaser.GameObjects.Text;
  private bar: Phaser.GameObjects.Graphics;
  private shown = '';

  constructor(private scene: Phaser.Scene) {
    this.name = scene.add.text(0, 0, '', textStyle(26)).setOrigin(0.5).setStroke('#000000', 4);
    this.bar = scene.add.graphics();
  }

  // Returns how far (px) to move messages down: clear of the bar on a phone held
  // upright, or up off the middle of a wide screen, where the fight is.
  update(boss: BossState | null): number {
    const { width } = this.scene.scale;
    const wide = width > 620;
    const key = boss ? `${boss.left} ${boss.color} ${width}` : '';
    if (key !== this.shown) {
      this.shown = key;
      this.draw(boss, width / 2, wide ? 18 : 142);
    }
    if (!boss) return 0;
    return wide ? -60 : 48;
  }

  private draw(boss: BossState | null, x: number, y: number): void {
    this.bar.clear();
    this.name.setVisible(!!boss);
    if (!boss) return;
    this.name.setText(boss.name).setPosition(x, y).setTint(boss.color);
    const step = SEGMENT.w + SEGMENT.gap;
    const w = boss.hits * step + SEGMENT.gap;
    const [left, top] = [x - w / 2, y + 15];
    this.bar.fillStyle(0x000000).fillRect(left, top, w, SEGMENT.h + 6);
    for (let i = 0; i < boss.hits; i++) this.bar.fillStyle(i < boss.left ? boss.color : 0x20262b).fillRect(left + SEGMENT.gap + i * step, top + 3, SEGMENT.w, SEGMENT.h);
  }
}
