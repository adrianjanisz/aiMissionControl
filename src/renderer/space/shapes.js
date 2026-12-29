// The side of a ball that faces the camera, and nothing else. The shader puts the points in place (see
// PLANET_VERTEX) and works out the exact spot on the ball for every pixel, so only the outline needs many points.
// Large triangles are cheap: a graphics card shades every pixel along the edge of a triangle twice or more.
import { BufferAttribute, BufferGeometry, SphereGeometry } from 'three';

const RINGS = [1, 0.93, 0.8, 0.55, 0.28]; // from the edge inwards, each with half the points of the one before

/** x and y are the way out from the middle on a circle, z how far out: 1 is the edge. */
export function createCap(points) {
  const at = [];
  const triangles = [];
  let outer = 0;
  RINGS.forEach((out, n) => {
    const count = points >> n, first = at.length / 3;
    for (let k = 0; k < count; k++) {
      const angle = (k / count) * Math.PI * 2;
      at.push(Math.cos(angle), Math.sin(angle), out);
    }
    for (let k = 0; k < count && n > 0; k++) {
      const next = (k + 1) % count, wide = count * 2;
      const a = outer + k * 2, b = a + 1, c = outer + ((k * 2 + 2) % wide);
      triangles.push(a, b, first + k, b, first + next, first + k, b, c, first + next);
    }
    outer = first;
  });
  const middle = at.length / 3, last = points >> (RINGS.length - 1);
  at.push(0, 0, 0);
  for (let k = 0; k < last; k++) triangles.push(outer + k, outer + ((k + 1) % last), middle);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(at), 3));
  geometry.setIndex(triangles);
  return geometry;
}

/** Balls of different fineness: a cap when nothing bends the view, a whole ball behind the hole. */
export class Balls {
  constructor() {
    this.sizes = [
      { upTo: 28, cap: createCap(48), whole: new SphereGeometry(1, 48, 30) },
      { upTo: 110, cap: createCap(96), whole: new SphereGeometry(1, 80, 50) },
      { upTo: Infinity, cap: createCap(192), whole: new SphereGeometry(1, 128, 80) },
    ];
  }

  /** radius: on screen, in pixels. The outline is never off by more than a fifteenth of a pixel. */
  pick(radius, whole) {
    const size = this.sizes.find(({ upTo }) => radius <= upTo) ?? this.sizes.at(-1);
    return whole ? size.whole : size.cap;
  }

  dispose() {
    for (const { cap, whole } of this.sizes) for (const geometry of [cap, whole]) geometry.dispose();
  }
}
