import { DataTexture, LinearFilter } from "three";

/** A single neutral falloff per scene. Only the sprite's material supplies
 * colour, so scaling a region can never enlarge colour noise from a canvas. */
export function atlasGlow() {
  const size = 128;
  const radius = size / 2;
  const pixels = new Uint8Array(size * size * 4).fill(255);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const distance = Math.hypot(x + 0.5 - radius, y + 0.5 - radius) / radius;
      const t = Math.max(0, 1 - distance);
      pixels[(y * size + x) * 4 + 3] = Math.round(255 * t * t * (2 - t));
    }
  }
  const texture = new DataTexture(pixels, size, size);
  texture.magFilter = texture.minFilter = LinearFilter;
  texture.needsUpdate = true;
  return texture;
}
