import type Phaser from 'phaser';
import { TILE } from '../config';
import { drawPlate } from '../scenes/grobArt';
import { drawOre } from '../scenes/terrainArt';
import { FONT } from '../ui/theme';
import { mulberry32 } from '../world/World';
import { Cell, STATION, type Field } from './Field';
import { BELTS, FIRST_SPACE_ORE, SPACE_ORES, WELL, type Rock } from './config';

// Art for the space level, drawn in code: asteroid cells, the starry backdrop,
// the station, the rocket, Earth, the dangers and the map.

type Ctx = CanvasRenderingContext2D;
type Rgb = [number, number, number];

const rgb = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;

// Highlight to deepest shadow.
const ROCK: Record<Rock, Rgb[]> = {
  near: ['#a7988c', '#7d6f69', '#5b4f50', '#3b3340', '#241f2c'].map(rgb),
  far: ['#93a0b5', '#697489', '#4a5268', '#31364b', '#1e2133'].map(rgb),
  deep: ['#9a7fb0', '#6e5688', '#4c3a68', '#32264a', '#1e1731'].map(rgb),
};

export function rockColor(rock: Rock): number {
  const [r, g, b] = ROCK[rock][0];
  return (r << 16) | (g << 8) | b;
}

export function hash(x: number, y: number, seed: number): number {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 982451653);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function noise(x: number, y: number, cell: number, seed: number): number {
  const i = Math.floor(x / cell);
  const j = Math.floor(y / cell);
  const smooth = (t: number) => t * t * (3 - 2 * t);
  const u = smooth(x / cell - i);
  const v = smooth(y / cell - j);
  const top = hash(i, j, seed) + (hash(i + 1, j, seed) - hash(i, j, seed)) * u;
  const low = hash(i, j + 1, seed) + (hash(i + 1, j + 1, seed) - hash(i, j + 1, seed)) * u;
  return top + (low - top) * v;
}

// One cell at (x, y) on the canvas. Corners open to space are rounded off; the
// top left is lit and the bottom right in shadow. Noise uses the cell's place in
// the field, so the rock runs on from one cell to the next.
export function drawCell(ctx: Ctx, x: number, y: number, field: Field, col: number, row: number): void {
  ctx.clearRect(x, y, TILE, TILE);
  const cell = field.get(col, row);
  if (cell === Cell.Space || cell === Cell.Hull) return;
  if (cell === Cell.Plate) return drawPlate(ctx, x, y, hash(col, row, 41), true, null);
  const palette = ROCK[field.rock(col, row)];
  const img = ctx.createImageData(TILE, TILE);
  const put = (i: number, [r, g, b]: Rgb, f = 1) => {
    img.data[i] = r * f;
    img.data[i + 1] = g * f;
    img.data[i + 2] = b * f;
    img.data[i + 3] = 255;
  };
  // Rock is shaped by where it meets open cells; the hollow behind a dug cell only by where it meets space.
  const joins = (c: number, r: number) => (cell === Cell.Dug ? field.get(c, r) !== Cell.Space : field.solid(c, r));
  const up = joins(col, row - 1);
  const down = joins(col, row + 1);
  const left = joins(col - 1, row);
  const right = joins(col + 1, row);
  const RADIUS = 14;
  const cut = (a: number, b: number) => a < RADIUS && b < RADIUS && (RADIUS - a) ** 2 + (RADIUS - b) ** 2 > RADIUS * RADIUS;

  // Drawn in 2px blocks, to match the rest of the game.
  for (let py = 0; py < TILE; py += 2) {
    for (let px = 0; px < TILE; px += 2) {
      const wx = col * TILE + px;
      const wy = row * TILE + py;
      let color = palette[4];
      let light = 1;
      const rough = (noise(wx, wy, 7, 11) - 0.5) * 5 + 1;
      const t = up ? 99 : py + rough;
      const b = down ? 99 : TILE - 1 - py + rough;
      const l = left ? 99 : px + rough;
      const r = right ? 99 : TILE - 1 - px + rough;
      if (Math.min(t, b, l, r) < 1 || cut(t, l) || cut(t, r) || cut(b, l) || cut(b, r)) continue;
      if (cell === Cell.Dug) {
        light = noise(wx, wy, 9, 3) * 0.6 + hash(wx, wy, 5) * 0.4 > 0.6 ? 0.84 : 0.62;
      } else {
        const n = noise(wx, wy, 22, 21) * 0.5 + noise(wx, wy, 8, 22) * 0.3 + hash(wx, wy, 23) * 0.2;
        let shade = 1.2 + (1 - n) * 2.1;
        if (noise(wx, wy, 15, 31) > 0.74) shade += 0.9; // craters, lit on the far rim
        else if (noise(wx - 3, wy - 3, 15, 31) > 0.74) shade -= 0.8;
        if (t < 4 || l < 4) shade = 0.1 + n * 0.7;
        else if (t < 8 || l < 8) shade -= 0.5;
        if (b < 4 || r < 4) shade = 3.5;
        else if (b < 9 || r < 9) shade += 0.8;
        color = palette[Math.floor(Math.max(0, Math.min(3.99, shade)))];
      }
      for (const i of [0, 1, TILE, TILE + 1]) put((py * TILE + px + i) * 4, color, light);
    }
  }
  ctx.putImageData(img, x, y);
  if (cell === Cell.Ice) drawIce(ctx, x, y);
  if (cell >= Cell.FirstOre) drawOre(ctx, x, y, FIRST_SPACE_ORE + cell - Cell.FirstOre, mulberry32(col * 7919 + row * 104729));
}

function poly(ctx: Ctx, color: string, points: number[][]): void {
  ctx.fillStyle = color;
  ctx.beginPath();
  points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.fill();
}

// A lump of blue ice set in the rock.
function drawIce(ctx: Ctx, x: number, y: number): void {
  const at = (points: number[][]) => points.map(([px, py]) => [x + px, y + py]);
  poly(ctx, '#2f7fa8', at([[4, 17], [10, 4], [22, 3], [29, 14], [25, 27], [11, 29]]));
  poly(ctx, '#7fdcf7', at([[6, 16], [11, 6], [21, 5], [26, 14], [19, 20], [10, 21]]));
  poly(ctx, '#dffaff', at([[8, 15], [12, 7], [17, 7], [13, 17]]));
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(x + 20, y + 8, 3, 2);
  ctx.fillRect(x + 14, y + 23, 4, 2);
}

// Stars over faint clouds of colour, made to repeat without a seam.
export function makeBackdrop(scene: Phaser.Scene, size = 512): void {
  const tex = scene.textures.createCanvas('space', size, size)!;
  const ctx = tex.getContext();
  const img = ctx.createImageData(size, size);
  const base = rgb('#070914');
  const tints = [rgb('#1c2a5c'), rgb('#3a1f52')];
  const wrap = (x: number, y: number, cells: number, seed: number) => {
    // blend four shifted copies, so opposite edges meet
    const c = size / cells;
    const [u, v] = [x / size, y / size];
    const at = (dx: number, dy: number) => noise(x + dx * size, y + dy * size, c, seed);
    return (at(0, 0) * (1 - u) + at(-1, 0) * u) * (1 - v) + (at(0, -1) * (1 - u) + at(-1, -1) * u) * v;
  };
  for (let y = 0; y < size; y += 2) {
    for (let x = 0; x < size; x += 2) {
      const dither = (hash(x, y, 7) - 0.5) * 0.08;
      const color = [...base];
      tints.forEach((tint, i) => {
        const n = wrap(x, y, 4, 40 + i) * 0.7 + wrap(x, y, 12, 50 + i) * 0.3 + dither;
        const amount = Math.max(0, Math.floor((n - 0.46) * 14) / 14) * 1.6;
        for (let k = 0; k < 3; k++) color[k] += (tint[k] - base[k]) * Math.min(1, amount);
      });
      for (const i of [0, 1, size, size + 1]) img.data.set([...color, 255], (y * size + x + i) * 4);
    }
  }
  ctx.putImageData(img, 0, 0);
  const rand = mulberry32(99);
  for (let i = 0; i < 190; i++) {
    const s = rand();
    ctx.fillStyle = s > 0.9 ? '#ffffff' : s > 0.75 ? '#ffe3b0' : s > 0.55 ? '#a9c4ff' : '#5a6690';
    const d = s > 0.93 ? 2 : 1;
    ctx.fillRect(Math.floor(rand() * (size - 2)), Math.floor(rand() * (size - 2)), d, d);
  }
  tex.refresh();
}

export const STATION_PAD = { x: TILE, y: 5 * TILE }; // room round the hull for the panels and masts

// The station, on the same grid as its solid cells.
export function makeStation(scene: Phaser.Scene, field: Field): void {
  const w = STATION.cols * TILE + STATION_PAD.x * 2;
  const h = STATION.rows * TILE + STATION_PAD.y * 2;
  const tex = scene.textures.createCanvas('station', w, h)!;
  const ctx = tex.getContext();
  ctx.translate(STATION_PAD.x, STATION_PAD.y);
  const rect = (color: string, x: number, y: number, rw: number, rh: number) => {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, rw, rh);
  };
  const plate = (x: number, y: number, pw: number, ph: number, body = '#8e99ad') => {
    rect('#1a1f2d', x, y, pw, ph);
    rect(body, x + 2, y + 2, pw - 4, ph - 4);
    rect('#c6cfde', x + 2, y + 2, pw - 4, 3);
    rect('#535d73', x + 2, y + ph - 6, pw - 4, 4);
  };
  const W = STATION.cols * TILE;
  const H = STATION.rows * TILE;

  // Two rows of solar panels on a mast below, clear of the bays and the rocket on the roof.
  rect('#535d73', W / 2 - 4, H, 8, 4.4 * TILE);
  rect('#6b7486', W / 2 - 4, H, 3, 4.4 * TILE);
  for (const top of [H + 1.1 * TILE, H + 3 * TILE]) {
    rect('#535d73', W / 2 - 40, top + 23, 80, 6);
    for (const x of [W / 2 - 40 - 118, W / 2 + 40]) {
      rect('#1a1f2d', x, top, 118, 52);
      for (let c = 0; c < 5; c++) {
        for (let r = 0; r < 2; r++) {
          rect((c + r) % 2 ? '#27509c' : '#2f62bd', x + 2 + c * 23, top + 2 + r * 24, 21, 22);
          rect('#6fa3f0', x + 4 + c * 23, top + 4 + r * 24, 9, 2);
        }
      }
    }
  }

  plate(0, 0, W, TILE);
  plate(0, 3 * TILE, W, TILE);
  plate(0, 6 * TILE, W, TILE);
  const { cols } = field.bays[0];
  plate(cols * TILE, 0, W - 2 * cols * TILE, H, '#7b869b');
  for (let i = 0; i < 8; i++) rect(i % 2 ? '#ffd84d' : '#22242c', W / 2 - 48 + i * 12, 0, 12, 5); // the rocket's pad
  for (let i = 0; i < 4; i++) rect('#ffe9a6', W / 2 - 25 + i * 14, H / 2 - 5, 8, 10);

  for (const bay of field.bays) {
    if (!bay.icon) continue; // the rocket stands in the open
    const x = (bay.col - field.station.col) * TILE;
    const y = (bay.row - field.station.row) * TILE;
    const bw = bay.cols * TILE;
    const bh = bay.rows * TILE;
    const color = '#' + bay.color.toString(16).padStart(6, '0');
    const atLeft = x === 0;
    rect('#10141f', x, y, bw, bh);
    rect('#1d2536', x, y, bw, 5);
    rect(color, x, y + bh - 4, bw, 4);
    ctx.globalAlpha = 0.12;
    rect(color, x, y + bh - 22, bw, 18);
    ctx.globalAlpha = 1;
    // hazard stripes on the inner wall, and the bay's icon
    for (let i = 0; i < 6; i++) rect(i % 2 ? '#ffd84d' : '#22242c', atLeft ? x + bw - 8 : x, y + 5 + i * 9, 8, 9);
    ctx.imageSmoothingEnabled = false;
    ctx.globalAlpha = 0.55;
    ctx.drawImage(scene.textures.get(bay.icon).getSourceImage() as HTMLCanvasElement, x + bw / 2 - 16, y + bh / 2 - 16, 32, 32);
    ctx.globalAlpha = 1;
  }
  tex.refresh();
}

export const ROCKET_SIZE = { w: 80, h: 124 };

// The rocket, standing on the bottom of its texture.
export function makeRocket(scene: Phaser.Scene): void {
  const tex = scene.textures.createCanvas('rocket', ROCKET_SIZE.w, ROCKET_SIZE.h)!;
  const ctx = tex.getContext();
  ctx.translate(ROCKET_SIZE.w / 2, ROCKET_SIZE.h);
  ctx.scale(1.3, 1.3);
  const rect = (color: string, x: number, y: number, w: number, h: number) => {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
  };
  poly(ctx, '#1a1f2d', [[-19, -12], [-19, -58], [0, -94], [19, -58], [19, -12]]);
  poly(ctx, '#e8edf5', [[-16, -14], [-16, -57], [16, -57], [16, -14]]);
  poly(ctx, '#d63a2b', [[-16, -57], [0, -89], [16, -57]]);
  rect('#b5bfce', 8, -57, 8, 43);
  rect('#d63a2b', -16, -24, 32, 5);
  rect('#2b4a5e', -7, -50, 14, 14);
  rect('#8fd3ff', -5, -48, 10, 10);
  rect('#ffffff', -4, -47, 3, 3);
  poly(ctx, '#a8241a', [[-16, -34], [-29, 0], [-16, -14]]);
  poly(ctx, '#a8241a', [[16, -34], [29, 0], [16, -14]]);
  rect('#535d73', -9, -14, 18, 6);
  tex.refresh();
}

// Earth, far behind the station, lit from the top left.
export function makeEarth(scene: Phaser.Scene, radius = 150): void {
  const pad = 40;
  const size = (radius + pad) * 2;
  const tex = scene.textures.createCanvas('earth', size, size)!;
  const ctx = tex.getContext();
  const mid = size / 2;
  const glow = ctx.createRadialGradient(mid, mid, radius * 0.9, mid, mid, radius + pad);
  glow.addColorStop(0, 'rgba(90,156,255,0.35)');
  glow.addColorStop(1, 'rgba(90,156,255,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, size, size);
  for (let y = -radius; y <= radius; y += 2) {
    for (let x = -radius; x <= radius; x += 2) {
      if (x * x + y * y > radius * radius) continue;
      const land = noise(x + 500, y + 500, radius * 0.55, 61) * 0.65 + noise(x + 500, y + 500, radius * 0.18, 62) * 0.35;
      const cloud = noise(x + 900, (y + 900) * 2.4, radius * 0.5, 63);
      const color = cloud > 0.68 ? '#e9f2fb' : land > 0.56 ? '#5d9c4a' : land > 0.52 ? '#b99a5b' : '#2b6cc4';
      const dark = Math.min(0.82, Math.max(0, ((x * 0.6 + y * 0.7) / radius - 0.1) * 1.3));
      const [r, g, b] = rgb(color);
      ctx.fillStyle = `rgb(${r * (1 - dark) + 5 * dark},${g * (1 - dark) + 8 * dark},${b * (1 - dark) + 25 * dark})`;
      ctx.fillRect(mid + x, mid + y, 2, 2);
    }
  }
  tex.refresh();
}

// A gravity well: two bright arms winding into a black middle. Drawn round, so it can spin.
export function makeWell(scene: Phaser.Scene): void {
  const core = 46; // px; just inside the distance that takes the pod
  const reach = WELL.range * TILE * 0.8;
  const size = Math.ceil(reach / 2) * 4;
  const mid = size / 2;
  const tex = scene.textures.createCanvas('well', size, size)!;
  const ctx = tex.getContext();
  for (let j = -mid; j < mid; j += 2) {
    for (let i = -mid; i < mid; i += 2) {
      const d = Math.hypot(i, j);
      if (d > reach) continue;
      if (d < core) ctx.fillStyle = '#000000';
      else if (d < core * 1.2) ctx.fillStyle = d < core * 1.09 ? '#fff3ff' : '#e6a4ff';
      else {
        const arms = 0.5 + 0.5 * Math.sin(Math.atan2(j, i) * 2 + Math.log(d / core) * 5.5);
        const f = (1 - d / reach) ** 1.5 * (arms * 0.9 + 0.1) + (hash(i, j, 4) - 0.5) * 0.1;
        if (f < 0.06) continue;
        ctx.fillStyle = `rgba(${f > 0.5 ? '240,150,255' : f > 0.28 ? '176,84,232' : '96,48,168'},${Math.min(0.95, f * 1.5)})`;
      }
      ctx.fillRect(mid + i, mid + j, 2, 2);
    }
  }
  tex.refresh();
}

// A small red-hot rock.
export function makeMeteoroid(scene: Phaser.Scene): void {
  const size = 32;
  const tex = scene.textures.createCanvas('meteoroid', size, size)!;
  const ctx = tex.getContext();
  for (let y = 0; y < size; y += 2) {
    for (let x = 0; x < size; x += 2) {
      const [dx, dy] = [x + 1 - size / 2, y + 1 - size / 2];
      const edge = 14 * (0.86 + 0.14 * Math.sin(Math.atan2(dy, dx) * 5 + 1));
      const d = Math.hypot(dx, dy) / edge;
      if (d > 1) continue;
      const n = noise(x, y, 7, 71) * 0.7 + hash(x, y, 72) * 0.3;
      ctx.fillStyle = d > 0.8 ? '#ffb45a' : n > 0.62 ? '#e0662a' : n > 0.4 ? '#8a4636' : '#573038';
      ctx.fillRect(x, y, 2, 2);
    }
  }
  tex.refresh();
}

const MAP_KEY = 'space-map';

// The map: explored rock, the belts' edges, the station and the pod (in tiles).
// Returns its texture key.
export function drawMap(scene: Phaser.Scene, field: Field, pod: { x: number; y: number }, grob: 'hidden' | 'unknown' | 'found'): string {
  const px = 2; // canvas px per tile
  const size = field.size * px;
  const tex = scene.textures.exists(MAP_KEY) ? (scene.textures.get(MAP_KEY) as Phaser.Textures.CanvasTexture) : scene.textures.createCanvas(MAP_KEY, size, size)!;
  const ctx = tex.getContext();
  const rect = (color: string, x: number, y: number, w: number, h = w) => {
    ctx.fillStyle = color;
    ctx.fillRect(x * px, y * px, w * px, h * px);
  };
  rect('#060812', 0, 0, field.size);
  const css = (c: number) => `#${c.toString(16).padStart(6, '0')}`;
  for (let row = 0; row < field.size; row++) {
    for (let col = 0; col < field.size; col++) {
      if (!field.seen(col, row)) continue;
      const cell = field.get(col, row);
      if (cell === Cell.Space || cell === Cell.Hull) rect('#1c2748', col, row, 1);
      else if (cell === Cell.Dug) rect('#141a30', col, row, 1);
      else if (cell === Cell.Ice) rect('#7fdcf7', col, row, 1);
      else if (cell === Cell.Plate || cell === Cell.Armour) rect('#8b999e', col, row, 1);
      else if (cell >= Cell.FirstOre) rect(css(SPACE_ORES[cell - Cell.FirstOre].color), col, row, 1);
      else rect(css(rockColor(field.rock(col, row))), col, row, 1);
    }
  }
  for (const well of field.wells) {
    if (!field.seen(well.x, well.y)) continue;
    for (const [color, r] of [['#b054e8', 5], ['#f096ff', 3.5], ['#000000', 2.5]] as const) {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(well.x * px, well.y * px, r * px, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  // Something big out there: a "?" until the player has met Grob.
  const site = field.grob;
  if (site && grob === 'unknown') {
    ctx.font = `34px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 6;
    ctx.strokeStyle = '#000000';
    ctx.strokeText('?', site.x * px, site.y * px);
    ctx.fillStyle = '#7dffb4';
    ctx.fillText('?', site.x * px, site.y * px);
  }
  const { x, y } = field.mid;
  ctx.strokeStyle = 'rgba(255,255,255,0.3)';
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 5]);
  for (const belt of BELTS) {
    ctx.beginPath();
    ctx.arc(x * px, y * px, belt.to * px, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  const { col, row } = field.station;
  rect('#c6cfde', col, row, STATION.cols, STATION.rows);
  rect('#2f62bd', col - 1, row + STATION.rows + 1, STATION.cols + 2, 3);
  rect('#d63a2b', x - 1.5, row - 4, 3, 4);
  rect('#000000', pod.x - 3.5, pod.y - 3.5, 7);
  rect('#ffd84d', pod.x - 2.5, pod.y - 2.5, 5);
  tex.refresh();
  return MAP_KEY;
}
