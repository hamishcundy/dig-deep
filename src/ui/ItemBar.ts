import Phaser from 'phaser';
import { ITEMS, MAX_ITEM_SLOTS } from '../config';
import type { ItemStack } from '../game/PodStats';
import { onTap } from './tap';
import { textStyle } from './theme';

const SIZE = 52;
const GAP = 8;
const MARGIN = 12;

interface Slot {
  bg: Phaser.GameObjects.Rectangle;
  icon: Phaser.GameObjects.Image;
  auto: Phaser.GameObjects.Text;
  count: Phaser.GameObjects.Text;
}

// The item slots at the bottom right, clear of the joystick on the left.
// Shows the slots the pod has (more come with the Item slots upgrade). Tap a
// slot to use its item (one of them, if it holds a few); items that work by themselves are marked AUTO.
export class ItemBar {
  private slots: Slot[] = [];
  private shown = '';
  private count = 0; // slots shown

  constructor(
    private scene: Phaser.Scene,
    onUse: (slot: number) => void,
  ) {
    for (let i = 0; i < MAX_ITEM_SLOTS; i++) {
      const bg = scene.add.rectangle(0, 0, SIZE, SIZE, 0x000000, 0.5).setStrokeStyle(1, 0xffffff, 0.4);
      onTap(bg.setInteractive({ useHandCursor: true }), () => onUse(i));
      const icon = scene.add.image(0, 0, '__DEFAULT').setScale(2);
      const auto = scene.add.text(0, 0, 'AUTO', textStyle(14, '#ffc531')).setOrigin(0.5, 0).setStroke('#000000', 3);
      const count = scene.add.text(0, 0, '', textStyle(20)).setOrigin(1, 1).setStroke('#000000', 4);
      this.slots.push({ bg, icon, auto, count });
    }
    this.layout();
    scene.scale.on('resize', this.layout, this);
  }

  private layout(): void {
    const { width, height } = this.scene.scale;
    this.slots.forEach(({ bg, icon, auto, count }, i) => {
      const x = width - MARGIN - SIZE / 2 - (this.count - 1 - i) * (SIZE + GAP);
      const y = height - MARGIN - SIZE / 2;
      bg.setPosition(x, y);
      icon.setPosition(x, y + 2);
      auto.setPosition(x, y - SIZE / 2 + 1);
      count.setPosition(x + SIZE / 2 - 3, y + SIZE / 2);
    });
    this.shown = ''; // redo the per-item icon offsets at the new position
  }

  update(stacks: readonly ItemStack[], slots: number): void {
    const count = Math.max(slots, stacks.length);
    const key = `${count}:${stacks.map((s) => s.key + s.count).join()}`;
    if (key === this.shown) return;
    if (count !== this.count) {
      this.count = count;
      this.layout(); // clears `shown`
    }
    this.shown = key;
    this.slots.forEach(({ bg, icon, auto, count: label }, i) => {
      const item = stacks[i]?.key;
      label.setText(stacks[i]?.count > 1 ? `x${stacks[i].count}` : '');
      bg.setVisible(i < count);
      bg.setFillStyle(0x000000, item ? 0.5 : 0.2).setStrokeStyle(1, 0xffffff, item ? 0.4 : 0.15);
      icon.setVisible(!!item);
      if (item) icon.setTexture(ITEMS[item].icon);
      const isAuto = !!item && !!ITEMS[item].auto;
      auto.setVisible(isAuto);
      icon.y = bg.y + (isAuto ? 6 : 2); // room for the AUTO label
    });
  }
}
