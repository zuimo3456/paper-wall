// Bake a continuous, matte mineral finish once. No filters or per-frame
// texture generation in the wall viewport. Run with node scripts/build-wall-finish.mjs.
import sharp from "sharp";
import { fileURLToPath } from "node:url";

const side = 960;
const field = new Float32Array(side * side);
let seed = 1218;
function noise() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 2147483648 - 1;
}
const smooth = t => t * t * (3 - 2 * t);
const mix = (a, b, t) => a + (b - a) * t;

// Wrap the lattice on both axes, including samples across the tile boundary.
function layer(count, weight) {
  const grid = Float32Array.from({ length: count * count }, noise);
  const sample = (x, y) => grid[(y % count) * count + x % count];
  for (let y = 0; y < side; y++) {
    const v = y * count / side, j = Math.floor(v), sy = smooth(v - j);
    for (let x = 0; x < side; x++) {
      const u = x * count / side, i = Math.floor(u), sx = smooth(u - i);
      const top = mix(sample(i, j), sample(i + 1, j), sx);
      const bottom = mix(sample(i, j + 1), sample(i + 1, j + 1), sx);
      field[y * side + x] += weight * mix(top, bottom, sy);
    }
  }
}

// Irregular soft patches, then pores and fine particles without directional ridges.
for (const [count, weight] of [[5, 17], [11, 14], [23, 10], [49, 8], [97, 7], [197, 8], [401, 16]]) {
  layer(count, weight);
}
const pixels = Buffer.alloc(field.length);
for (let i = 0; i < pixels.length; i++) {
  const grain = 31 * (noise() + noise()) - 42 * Math.max(0, noise()) ** 12;
  pixels[i] = Math.round(Math.min(255, Math.max(0, 150 + field[i] + grain)));
}
await sharp(pixels, { raw: { width: side, height: side, channels: 1 } })
  .webp({ quality: 72, effort: 6 })
  .toFile(fileURLToPath(new URL("../app/mineral.webp", import.meta.url)));
