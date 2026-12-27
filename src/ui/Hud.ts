import Phaser from 'phaser';
import type { PodStats } from '../game/PodStats';
import type { Alarm } from '../scenes/Level';
import { textStyle } from './theme';

const BAR_W = 104;
const BAR_H = 10;
const ROW_H = 22;
const PANEL_X = 8;
const PANEL_Y = 8;
const BAR_X = PANEL_X + 32; // after the icon
const TOAST_Y = 130;

export interface Gauge {
  share: number; // how full, 0..1
  mark: number; // share needed to get home, drawn as a tick
  state: Alarm;
}

export interface HudState {
  stats: PodStats;
  fuel: Gauge;
  depth?: number; // on Earth: metres below the surface, or negative for height above it
  space?: { air: Gauge; home: { metres: number; angle: number } | null }; // the way to the station; null when at it
}

// A framed gauge with a little shine, and an optional tick mark.
class Bar {
  private fill: Phaser.GameObjects.Rectangle;
  private shine: Phaser.GameObjects.Rectangle;
  private mark: Phaser.GameObjects.Rectangle;
  readonly frame: Phaser.GameObjects.Rectangle;

  constructor(scene: Phaser.Scene, x: number, y: number) {
    this.frame = scene.add.rectangle(x, y, BAR_W, BAR_H, 0x0b0d12, 0.85).setOrigin(0, 0.5).setStrokeStyle(2, 0x000000, 0.9);
    this.fill = scene.add.rectangle(x + 1, y, BAR_W - 2, BAR_H - 4, 0xffffff).setOrigin(0, 0.5);
    this.shine = scene.add.rectangle(x + 1, y - 2, BAR_W - 2, 1, 0xffffff, 0.25).setOrigin(0, 0.5);
    this.mark = scene.add.rectangle(x, y, 2, BAR_H + 6, 0xffffff).setStrokeStyle(1, 0x000000, 0.8).setVisible(false);
  }

  set(share: number, color: number): void {
    this.fill.width = (BAR_W - 2) * Phaser.Math.Clamp(share, 0, 1);
    this.fill.fillColor = color;
  }

  setY(y: number): void {
    this.frame.y = this.fill.y = this.mark.y = y;
    this.shine.y = y - 2;
  }

  setVisible(on: boolean): void {
    for (const part of [this.frame, this.fill, this.shine]) part.setVisible(on);
    if (!on) this.mark.setVisible(false);
  }

  setMark(share: number): void {
    this.mark.x = this.frame.x + 1 + (BAR_W - 2) * Phaser.Math.Clamp(share, 0, 1);
    this.mark.setVisible(true);
  }
}

// Fuel, hull, cargo and depth on a panel at the top left; cash at the top
// right; short pop-up messages in the middle.
export class Hud {
  private frame: Phaser.GameObjects.Rectangle;
  private icons: Record<'air' | 'fuel' | 'hull' | 'cargo' | 'depth', Phaser.GameObjects.Image>;
  private air: Bar;
  private inSpace = false;
  drop = 0; // px that messages move down, to clear a boss's bar
  private fuel: Bar;
  private hull: Bar;
  private cargo: Bar;
  private cargoShare = 0;
  private cargoText: Phaser.GameObjects.Text;
  private depth: Phaser.GameObjects.Text;
  private money: Phaser.GameObjects.Text;
  private coin: Phaser.GameObjects.Image;
  private toastText: Phaser.GameObjects.Text | null = null;
  private sayText: Phaser.GameObjects.Text | null = null;
  private shownMoney = -1; // counts up toward the real amount

  constructor(private scene: Phaser.Scene) {
    this.frame = scene.add
      .rectangle(PANEL_X, PANEL_Y, BAR_X - PANEL_X + BAR_W + 52, ROW_H * 4 + 6, 0x000000, 0.4)
      .setOrigin(0)
      .setStrokeStyle(1, 0xffffff, 0.15);
    const icon = (key: string) => scene.add.image(PANEL_X + 14, 0, key).setScale(1.25);
    const label = (x: number, size: number) => scene.add.text(x, 0, '', textStyle(size)).setOrigin(0, 0.5).setStroke('#000000', 3);
    this.icons = { air: icon('icon-air'), fuel: icon('icon-fuel'), hull: icon('icon-hull'), cargo: icon('icon-cargo'), depth: icon('icon-depth') };
    this.air = new Bar(scene, BAR_X, 0);
    this.fuel = new Bar(scene, BAR_X, 0);
    this.hull = new Bar(scene, BAR_X, 0);
    this.cargo = new Bar(scene, BAR_X, 0);
    this.cargoText = label(BAR_X + BAR_W + 6, 20);
    this.depth = label(BAR_X, 22);
    this.layoutRows();

    this.money = scene.add.text(0, 10, '', textStyle(30, '#ffe066')).setStroke('#000000', 4).setOrigin(1, 0);
    this.coin = scene.add.image(0, 24, 'icon-coin').setScale(1.4);
    this.layout();
    scene.scale.on('resize', this.layout, this);
  }

  // In space an air gauge goes on top and pushes the rest down a row.
  private layoutRows(): void {
    const first = this.inSpace ? 1 : 0;
    const rowY = (i: number) => PANEL_Y + 14 + (first + i) * ROW_H;
    this.icons.air.setVisible(this.inSpace).y = rowY(-1);
    this.air.setY(rowY(-1));
    this.air.setVisible(this.inSpace);
    [this.icons.fuel, this.icons.hull, this.icons.cargo, this.icons.depth].forEach((icon, i) => (icon.y = rowY(i)));
    [this.fuel, this.hull, this.cargo].forEach((bar, i) => bar.setY(rowY(i)));
    this.cargoText.y = rowY(2);
    this.depth.y = rowY(3);
    this.frame.setSize(this.frame.width, ROW_H * (4 + first) + 6);
  }

  private layout(): void {
    this.money.x = this.scene.scale.width - 12;
    this.coin.x = this.money.x - this.money.displayWidth - 14;
  }

  update({ stats, fuel, depth, space }: HudState, time: number, dt: number): void {
    if (this.inSpace !== !!space) {
      this.inSpace = !!space;
      this.layoutRows();
    }
    showGauge(this.fuel, fuel, 0xffc531, time);
    if (space) showGauge(this.air, space.air, 0x38c8ef, time);
    const hullShare = stats.hull / stats.maxHull;
    this.hull.set(hullShare, hullShare < 0.3 ? 0xff3b3b : 0x4ade80);

    // Full bay: the gauge and count flash orange. Nearly full: amber.
    const full = stats.cargoFull;
    const blink = full && Math.floor(time / 400) % 2 === 0;
    const nearly = stats.cargoCount >= stats.cargoCapacity * 0.8;
    this.cargoShare = stats.cargoCount / stats.cargoCapacity;
    this.cargo.set(this.cargoShare, blink ? 0xff6a1a : full ? 0xd9480f : nearly ? 0xffc531 : 0x5ab4ff);
    this.cargoText.setText(full ? 'FULL' : `${stats.cargoCount}/${stats.cargoCapacity}`);
    this.cargoText.setColor(full ? (blink ? '#ff8a3b' : '#ffffff') : nearly ? '#ffc531' : '#ffffff');

    const arrow = this.icons.depth.setAngle(0).setFlipY(false);
    if (space) {
      this.depth.setText(space.home ? `${space.home.metres} m` : 'Station');
      arrow.setVisible(!!space.home).setRotation((space.home?.angle ?? 0) - Math.PI / 2); // the icon points down
    } else if (depth !== undefined) {
      this.depth.setText(depth < 0 ? `+${-depth} m` : `${depth} m`);
      arrow.setVisible(true).setFlipY(depth < 0);
    }
    this.updateMoney(stats.money, dt);
  }

  private updateMoney(money: number, dt: number): void {
    if (this.shownMoney < 0 || money < this.shownMoney) this.shownMoney = money; // spending shows at once
    if (this.shownMoney < money) {
      const step = Math.max(1, Math.round((money - this.shownMoney) * Math.min(1, dt * 6)));
      this.shownMoney = Math.min(money, this.shownMoney + step);
    }
    this.money.setText(this.shownMoney.toLocaleString());
    this.money.setScale(this.shownMoney < money ? 1.15 : 1); // swells while counting up
    this.layout();
  }

  // An ore icon flies from where it was dug (screen px) to the end of the cargo gauge.
  flyToCargo(frame: string, x: number, y: number): void {
    const bar = this.cargo.frame;
    const icon = this.scene.add.image(x, y, 'terrain', frame).setScale(0.9).setDepth(50);
    this.scene.tweens.add({
      targets: icon,
      x: bar.x + BAR_W * this.cargoShare,
      y: bar.y,
      scale: 0.4,
      duration: 450,
      ease: 'Cubic.easeIn',
      onComplete: () => {
        icon.destroy();
        this.icons.cargo.setScale(1.6);
        this.scene.tweens.add({ targets: this.icons.cargo, scale: 1.25, duration: 150 });
      },
    });
  }

  // hold: ms the message stays fully visible before fading.
  toast(message: string, color = 0xffffff, hold = 600): void {
    if (this.toastText) {
      this.scene.tweens.killTweensOf(this.toastText);
      this.toastText.destroy();
    }
    const { width } = this.scene.scale;
    const y = TOAST_Y + (this.inSpace ? ROW_H : 0) + this.drop;
    const text = this.scene.add
      .text(width / 2, y, message, textStyle(30, '#' + color.toString(16).padStart(6, '0')))
      .setStroke('#000000', 5)
      .setOrigin(0.5);
    this.toastText = text;
    this.scene.tweens.add({ targets: text, y: y - 30, alpha: 0, delay: hold, duration: 700, onComplete: () => text.destroy() });
  }

  // A longer line under the toasts, wrapped to the screen: what a boss says, or a tip.
  say(message: string, color = 0xffffff, hold = 2600): void {
    if (this.sayText) {
      this.scene.tweens.killTweensOf(this.sayText);
      this.sayText.destroy();
    }
    const { width } = this.scene.scale;
    const style = { ...textStyle(26, '#' + color.toString(16).padStart(6, '0')), align: 'center', wordWrap: { width: Math.min(560, width - 40) } };
    const text = this.scene.add.text(width / 2, TOAST_Y + 38 + (this.inSpace ? ROW_H : 0) + this.drop, message, style).setStroke('#000000', 5).setOrigin(0.5, 0);
    this.sayText = text;
    this.scene.tweens.add({ targets: text, alpha: 0, delay: hold, duration: 600, onComplete: () => text.destroy() });
  }
}

// Low flashes the gauge; critical flashes it faster.
function showGauge(bar: Bar, { share, mark, state }: Gauge, color: number, time: number): void {
  const flash = state !== 'ok' && Math.floor(time / (state === 'critical' ? 150 : 300)) % 2 === 0;
  bar.set(share, flash ? 0xff3b3b : state !== 'ok' ? 0xff8a3b : color);
  bar.setMark(mark);
}
