import type Phaser from 'phaser';
import { TILE } from '../config';
import { Cell, type Field } from './Field';
import { drawCell } from './spaceArt';

const CHUNK = 8; // cells across; small, so digging only re-uploads a small texture
const KEEP = 3; // chunks beyond the view that stay loaded

interface Chunk {
  i: number;
  j: number;
  tex: Phaser.Textures.CanvasTexture | null; // null where there is no rock
  image: Phaser.GameObjects.Image | null;
}

// Draws the asteroids in square chunks, made as they come near the view and
// dropped once they're well out of it, since phones can't hold the whole field.
export class AsteroidView {
  private chunks = new Map<string, Chunk>();

  constructor(private scene: Phaser.Scene, private field: Field) {}

  update(view: Phaser.Geom.Rectangle): void {
    const size = CHUNK * TILE;
    const last = Math.ceil(this.field.size / CHUNK) - 1;
    const clamp = (n: number) => Math.max(0, Math.min(last, Math.floor(n)));
    const [i0, i1] = [clamp(view.x / size), clamp(view.right / size)];
    const [j0, j1] = [clamp(view.y / size), clamp(view.bottom / size)];
    let ahead = 1; // chunks just outside the view are made one a frame, so flying stays smooth
    for (let j = clamp(j0 - 1); j <= clamp(j1 + 1); j++) {
      for (let i = clamp(i0 - 1); i <= clamp(i1 + 1); i++) {
        if (this.chunks.has(`${i},${j}`)) continue;
        const inView = i >= i0 && i <= i1 && j >= j0 && j <= j1;
        if (inView || ahead-- > 0) this.make(i, j);
      }
    }
    for (const c of this.chunks.values()) {
      if (c.i < i0 - KEEP || c.i > i1 + KEEP || c.j < j0 - KEEP || c.j > j1 + KEEP) this.drop(c);
    }
  }

  // After a cell is dug: redraw it and the cells around it.
  dug(col: number, row: number): void {
    const changed = new Set<Phaser.Textures.CanvasTexture>();
    for (const [c, r] of [[col, row], [col, row - 1], [col + 1, row], [col, row + 1], [col - 1, row]]) {
      if (this.field.inGrob(c, r)) continue; // GrobView draws him
      const tex = this.chunks.get(`${Math.floor(c / CHUNK)},${Math.floor(r / CHUNK)}`)?.tex;
      if (!tex) continue;
      drawCell(tex.getContext(), (c % CHUNK) * TILE, (r % CHUNK) * TILE, this.field, c, r);
      changed.add(tex);
    }
    changed.forEach((tex) => tex.refresh());
  }

  // Forget everything drawn, for when the field changes or the scene ends.
  clear(): void {
    for (const c of this.chunks.values()) this.drop(c);
  }

  private drop(c: Chunk): void {
    c.image?.destroy();
    c.tex?.destroy();
    this.chunks.delete(`${c.i},${c.j}`);
  }

  private make(i: number, j: number): void {
    const key = `${i},${j}`;
    const cells: [number, number][] = [];
    for (let r = 0; r < CHUNK; r++) {
      for (let c = 0; c < CHUNK; c++) {
        if (this.field.inGrob(i * CHUNK + c, j * CHUNK + r)) continue;
        const cell = this.field.get(i * CHUNK + c, j * CHUNK + r);
        if (cell !== Cell.Space && cell !== Cell.Hull) cells.push([c, r]);
      }
    }
    if (!cells.length) {
      this.chunks.set(key, { i, j, tex: null, image: null });
      return;
    }
    const tex = this.scene.textures.createCanvas(`rocks-${key}`, CHUNK * TILE, CHUNK * TILE)!;
    for (const [c, r] of cells) drawCell(tex.getContext(), c * TILE, r * TILE, this.field, i * CHUNK + c, j * CHUNK + r);
    tex.refresh();
    const image = this.scene.add.image(i * CHUNK * TILE, j * CHUNK * TILE, tex.key).setOrigin(0).setDepth(1);
    this.chunks.set(key, { i, j, tex, image });
  }
}
