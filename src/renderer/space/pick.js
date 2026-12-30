// What the pointer is on. Works on the numbers the scene gives its labels every frame, in pixels.

const distance = (from, to) => Math.hypot(from.x - to.x, from.y - to.y);

/** Is a planet in front of this moon? */
export function isCovered(moon, planets) {
  for (const planet of planets) {
    if (planet.solid && planet.depth < moon.depth && distance(moon, planet) < planet.radius) return true;
  }
  return false;
}

/**
 * The planet, moon or hole at a point, or null. Moons are small, so they can be missed by a little, but not where the
 * pointer is on a planet: there the moon itself has to be hit.
 */
export function pickAt(point, planets, hole) {
  let best = null;
  for (const planet of planets) {
    if (planet.solid && distance(point, planet) < planet.grip && (!best || planet.depth < best.depth)) best = planet;
  }
  const under = best;
  let nearest = Infinity;
  for (const planet of planets) {
    if (!planet.solid) continue;
    for (const moon of planet.moons) {
      const away = distance(point, moon);
      const reach = under ? moon.radius + 3 : Math.max(moon.radius + 8, 14);
      if (away > reach || away > nearest || !moon.solid || (under && under.depth < moon.depth) || isCovered(moon, planets)) continue;
      best = moon;
      nearest = away;
    }
  }
  if ((!best || best.depth > hole.depth) && distance(point, hole) < hole.reach) return hole;
  return best;
}
