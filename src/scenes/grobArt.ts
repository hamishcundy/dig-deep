import type Phaser from 'phaser';
import { TILE } from '../config';
import { GROB } from '../space/config';

// Art for Grob, drawn in code: his hull, block by block, and his eye.

type Ctx = CanvasRenderingContext2D;

// For each mood: dark, mid, bright, glow.
export const MOODS = [
  ['#0e3322', '#1fae5e', '#7dffb4', '#3dff8e'],
  ['#3a2408', '#c9761a', '#ffd08a', '#ffa13b'],
  ['#3a0d10', '#c4232a', '#ff9d92', '#ff4b45'],
];
export const moodColor = (mood: number, shade = 3) => parseInt(MOODS[mood][shade].slice(1), 16);

const EYE_R = 42;
const LAST = GROB.size - 1;

function hash(i: number, j: number, k = 0): number {
  const s = Math.sin(i * 127.1 + j * 311.7 + k * 74.7) * 43758.5453;
  return s - Math.floor(s);
}

function rect(ctx: Ctx, color: string, x: number, y: number, w: number, h: number): void {
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w, h);
}

function glow(ctx: Ctx, x: number, y: number, r: number, color: string, alpha: number): void {
  const grad = ctx.createRadialGradient(x, y, 0, x, y, r);
  const [cr, cg, cb] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
  grad.addColorStop(0, `rgba(${cr},${cg},${cb},${alpha})`);
  grad.addColorStop(1, `rgba(${cr},${cg},${cb},0)`);
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.fillStyle = grad;
  ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
  ctx.restore();
}

// One block of hull. `kind` (0 to 1) picks its detail; lamp: the colour of its light, or null for a dead one.
export function drawPlate(ctx: Ctx, x: number, y: number, kind: number, edge: boolean, lamp: string | null): void {
  const s = TILE;
  rect(ctx, '#0a1210', x, y, s, s);
  rect(ctx, edge ? '#6d7a80' : '#4a5559', x + 1, y + 1, s - 2, s - 2);
  rect(ctx, edge ? '#a2b0b5' : '#6c7a7e', x + 1, y + 1, s - 2, 3);
  rect(ctx, '#293236', x + 1, y + s - 5, s - 2, 4);
  if (kind < 0.24) {
    for (let i = 0; i < 4; i++) rect(ctx, '#1b2427', x + 6, y + 8 + i * 5, 20, 2);
  } else if (kind < 0.42) {
    rect(ctx, '#17211f', x + 7, y + 8, 18, 15);
    rect(ctx, lamp ?? '#33403d', x + 9, y + 13, 14, 3);
    if (lamp) glow(ctx, x + 16, y + 14, 16, lamp, 0.35);
  } else if (kind < 0.6) {
    rect(ctx, '#2f3b3e', x, y + 12, s, 7);
    rect(ctx, '#7e8f94', x, y + 12, s, 2);
  } else if (kind < 0.74 && edge) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(x + 2, y + 9, s - 4, 12);
    ctx.clip();
    rect(ctx, '#ffc531', x + 2, y + 9, s - 4, 12);
    ctx.fillStyle = '#22242c';
    for (let i = -1; i < 4; i++) {
      ctx.beginPath();
      for (const [px, py] of [[0, 21], [6, 21], [15, 9], [9, 9]]) ctx.lineTo(x + i * 12 + px, y + py);
      ctx.fill();
    }
    ctx.restore();
  } else if (kind < 0.84) {
    rect(ctx, '#17211f', x + 9, y + 8, 6, 6);
    rect(ctx, '#17211f', x + 18, y + 15, 6, 6);
  }
}

// One cell of his body at its place in the hull texture. The middle nine are the
// eye's housing and the corners hold the guns, neither of which can be dug.
export function drawHullCell(ctx: Ctx, col: number, row: number, mood: number, dug: boolean): void {
  const [x, y] = [col * TILE, row * TILE];
  const color = MOODS[mood][3];
  if (dug) {
    rect(ctx, '#0b1416', x, y, TILE, TILE);
    for (let i = 0; i < 5; i++) rect(ctx, '#1b2b2e', x + Math.floor(hash(col, row, i) * 27), y + Math.floor(hash(col, row, i + 9) * 29), 4, 2);
    return;
  }
  drawPlate(ctx, x, y, hash(col, row, 41), col === 0 || row === 0 || col === LAST || row === LAST, color);
  // Lines of light running in to the eye along the middle row and column.
  const mid = LAST / 2;
  for (let i = 0; i < TILE; i += 16) {
    if (col === mid) rect(ctx, color, x + TILE / 2 - 3, y + i + 2, 6, 10);
    if (row === mid) rect(ctx, color, x + i + 2, y + TILE / 2 - 3, 10, 6);
  }
}

function drawHousing(ctx: Ctx, mood: number): void {
  const mid = (GROB.size * TILE) / 2;
  const color = MOODS[mood][3];
  rect(ctx, '#0a1210', mid - 48, mid - 48, 96, 96);
  rect(ctx, '#5d6a6f', mid - 46, mid - 46, 92, 92);
  rect(ctx, '#8b999e', mid - 46, mid - 46, 92, 3);
  rect(ctx, '#293236', mid - 46, mid + 41, 92, 5);
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) rect(ctx, '#20282b', mid + sx * 40 - 3, mid + sy * 40 - 3, 6, 6);
  disc(ctx, mid, mid, (d, i, j) => (d > 0.93 ? '#0a1210' : d > 0.8 ? '#8b999e' : d > 0.76 ? '#293236' : Math.floor(Math.atan2(j, i) * 7) % 2 ? MOODS[mood][0] : '#07100d'));
  glow(ctx, mid, mid, 90, color, 0.35);
}

function drawGun(ctx: Ctx, x: number, y: number): void {
  rect(ctx, '#0a1210', x - 13, y - 13, 26, 26);
  rect(ctx, '#7e8f94', x - 11, y - 11, 22, 22);
  rect(ctx, '#b9c6ca', x - 11, y - 11, 22, 3);
  rect(ctx, '#ff3b3b', x - 5, y - 5, 10, 10);
  rect(ctx, '#ffd0c8', x - 3, y - 3, 4, 4);
}

// Fills a circle of the eye's size in 2px blocks. color gets the distance out (0 to 1) and the place.
function disc(ctx: Ctx, x: number, y: number, color: (d: number, i: number, j: number) => string | null): void {
  for (let j = -EYE_R; j < EYE_R; j += 2) {
    for (let i = -EYE_R; i < EYE_R; i += 2) {
      const d = Math.hypot(i + 1, j + 1) / EYE_R;
      const c = d <= 1 ? color(d, i, j) : null;
      if (c) rect(ctx, c, x + i, y + j, 2, 2);
    }
  }
}

export function drawHull(ctx: Ctx, mood: number, dug: (col: number, row: number) => boolean): void {
  const size = GROB.size * TILE;
  ctx.clearRect(0, 0, size, size);
  for (let row = 0; row <= LAST; row++) for (let col = 0; col <= LAST; col++) drawHullCell(ctx, col, row, mood, dug(col, row));
  drawHousing(ctx, mood);
  for (const x of [15, size - 15]) for (const y of [15, size - 15]) drawGun(ctx, x, y);
}

// The parts that move: the iris for each mood, two eyelids, and a soft glow to tint.
export function makeGrobParts(scene: Phaser.Scene): void {
  const make = (key: string, size: number, draw: (ctx: Ctx) => void) => {
    const tex = scene.textures.createCanvas(key, size, size)!;
    draw(tex.getContext());
    tex.refresh();
  };
  const size = EYE_R * 2;
  MOODS.forEach((shades, mood) =>
    make(`grob-iris${mood}`, size, (ctx) =>
      disc(ctx, EYE_R, EYE_R, (d) => (d < 0.13 ? '#07100d' : d < 0.2 ? '#f4fff8' : d < 0.36 ? shades[2] : d < 0.47 ? shades[1] : null)),
    ),
  );
  [0.42, 1].forEach((shut, i) =>
    make(`grob-lid${i}`, size, (ctx) =>
      disc(ctx, EYE_R, EYE_R, (d, _i, j) => {
        const cover = EYE_R * 0.76 * (1 - shut);
        return d > 0.76 || Math.abs(j) < cover ? null : j & 2 ? '#4a5559' : '#5d6a6f';
      }),
    ),
  );
  make('grob-glow', 128, (ctx) => glow(ctx, 64, 64, 64, '#ffffff', 1));
}
