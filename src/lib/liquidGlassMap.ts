/**
 * Displacement map for the Liquid Glass refraction accents.
 *
 * The map describes a convex squircle bevel around a rounded rectangle. Each
 * pixel's red and green channels encode how far the backdrop is shifted in x
 * and y (128 = no shift). It is computed from geometry only: it never reads
 * the page, so nothing behind the glass is captured or copied.
 */

export type DisplacementMapSpec = {
  width: number;
  height: number;
  /** Corner radius in CSS px; clamped to half the shorter side. */
  radius: number;
  /** Width of the refracting bevel in CSS px. */
  bezel: number;
};

/** Height of a convex squircle surface at s ∈ [0, 1] from the rim inward. */
export function squircleHeight(s: number): number {
  const t = Math.min(Math.max(s, 0), 1);
  return (1 - (1 - t) ** 4) ** 0.25;
}

/**
 * How strongly the bevel bends light at s ∈ [0, 1] from the rim inward.
 * Uses the surface slope dh/ds and maps it through sin(atan(slope)) (a
 * Snell's-law style falloff), so it is ~1 at the rim, ~0.5 a quarter of the
 * way in, and 0 where the surface goes flat.
 */
export function refractionStrength(s: number): number {
  const t = Math.min(Math.max(s, 0.001), 1);
  const inner = 1 - (1 - t) ** 4;
  const slope = (1 - t) ** 3 * inner ** -0.75;
  return slope / Math.sqrt(1 + slope * slope);
}

export function buildDisplacementMap(spec: DisplacementMapSpec): Uint8ClampedArray {
  const width = Math.max(1, Math.round(spec.width));
  const height = Math.max(1, Math.round(spec.height));
  const radius = Math.min(Math.max(spec.radius, 0), width / 2, height / 2);
  const bezel = Math.max(1, Math.min(spec.bezel, Math.min(width, height) / 2));
  const data = new Uint8ClampedArray(width * height * 4);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const px = x + 0.5;
      const py = y + 0.5;
      // Nearest point on the rectangle shrunk by the corner radius.
      const cx = Math.min(Math.max(px, radius), width - radius);
      const cy = Math.min(Math.max(py, radius), height - radius);
      const vx = px - cx;
      const vy = py - cy;
      const length = Math.hypot(vx, vy);

      let distance: number;
      let nx = 0;
      let ny = 0;
      if (length > 0) {
        distance = radius - length;
        nx = vx / length;
        ny = vy / length;
      } else {
        const toLeft = px;
        const toRight = width - px;
        const toTop = py;
        const toBottom = height - py;
        distance = Math.min(toLeft, toRight, toTop, toBottom);
        if (distance === toLeft) nx = -1;
        else if (distance === toRight) nx = 1;
        else if (distance === toTop) ny = -1;
        else ny = 1;
      }

      let dx = 0;
      let dy = 0;
      if (distance >= 0 && distance < bezel) {
        const magnitude = refractionStrength(distance / bezel);
        // Sample inward from the rim, which magnifies the edge like a lens.
        dx = -nx * magnitude;
        dy = -ny * magnitude;
      }

      const offset = (y * width + x) * 4;
      data[offset] = Math.round(128 + dx * 127);
      data[offset + 1] = Math.round(128 + dy * 127);
      data[offset + 2] = 128;
      data[offset + 3] = 255;
    }
  }

  return data;
}

/** Stable filter id for one size, so the same map is reused across elements. */
export function displacementFilterId(spec: DisplacementMapSpec): string {
  return `cp-lg-${Math.round(spec.width)}x${Math.round(spec.height)}-r${Math.round(spec.radius)}-b${Math.round(spec.bezel)}`;
}
