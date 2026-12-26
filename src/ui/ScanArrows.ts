import type Phaser from 'phaser';
import type { ScanHit } from '../scenes/SpaceScene';
import { SPACE_ORES } from '../space/config';

const EDGE = 30; // px from the nearer screen edges

// The scanner's arrows: a ring round the middle of the screen, each in the
// colour of the ore it points to.
export class ScanArrows {
  private arrows: Phaser.GameObjects.Triangle[];

  constructor(private scene: Phaser.Scene) {
    this.arrows = SPACE_ORES.map(() => scene.add.triangle(0, 0, 0, 0, 20, 9, 0, 18, 0xffffff).setStrokeStyle(2, 0x000000, 0.9).setVisible(false).setDepth(-1));
  }

  update(hits: readonly ScanHit[]): void {
    const { width, height } = this.scene.scale;
    const radius = Math.min(width, height) / 2 - EDGE;
    this.arrows.forEach((arrow, i) => {
      const hit = hits[i];
      arrow.setVisible(!!hit);
      if (hit) arrow.setPosition(width / 2 + Math.cos(hit.angle) * radius, height / 2 + Math.sin(hit.angle) * radius).setRotation(hit.angle).setFillStyle(hit.color);
    });
  }
}
