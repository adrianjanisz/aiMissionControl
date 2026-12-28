// Surfaces. Each kind of world supplies height() and surface(); the lighting around them is shared.
// p is a point on the unit sphere, turning with the planet. uFine is the size of a pixel on that sphere.
import { LENS, NOISE, VEIL } from './glsl.js';

export const PLANET_VERTEX = /* glsl */ `
varying vec3 vPoint;
varying vec3 vNormal;
varying vec3 vWorld;
${LENS}
void main() {
  vPoint = position;
  vNormal = mat3(modelMatrix) * position;
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * vec4(lens(world.xyz), 1.0);
}
`;

const COMMON = /* glsl */ `
varying vec3 vPoint;
varying vec3 vNormal;
varying vec3 vWorld;
uniform mat4 modelMatrix;
uniform vec3 uColors[4];
uniform vec3 uAir;
uniform float uAirAmount;
uniform vec3 uLight;
uniform vec3 uSeed;
uniform float uVariant;
uniform float uFine;
uniform int uOctaves;
uniform float uTime;
uniform float uBroken;
uniform float uFlicker;
uniform vec3 uBrokenColor;
uniform float uHeat;
uniform float uPower;
uniform vec3 uPowerColor;
uniform float uDim;
${VEIL}
float sq(float x) { return x * x; }
${NOISE}

struct Surface { vec3 albedo; vec3 glow; float shine; float cloud; };

mat3 aroundY(float a) { float c = cos(a), s = sin(a); return mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c); }

/* Turns p around a point c on the sphere, strongest at the middle: a cyclone. */
vec3 cyclone(vec3 p, vec3 c, float size, float turns, float flat_) {
  vec3 gap = p - c;
  gap.y *= flat_;
  float d = length(gap) / size;
  float a = turns * exp(-d * d * 1.6);
  return p * cos(a) + cross(c, p) * sin(a) + c * dot(c, p) * (1.0 - cos(a));
}

vec3 somewhere(int n, float maxLat) {
  vec3 r = dice(ivec3(n, ivec2(uSeed.xy * 100.0) + 4000));
  float y = (r.x * 2.0 - 1.0) * maxLat, a = r.y * 6.2831853;
  float c = sqrt(1.0 - y * y);
  return vec3(cos(a) * c, y, sin(a) * c);
}

/* Distance to the nearest edge between cells, and the cell's own random numbers. */
float cells(vec3 p, out vec3 id) {
  ivec3 base = ivec3(floor(p));
  vec3 f = fract(p);
  float d1 = 9.0, d2 = 9.0;
  for (int z = -1; z <= 1; z++) for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    ivec3 o = ivec3(x, y, z);
    vec3 r = dice(base + o);
    vec3 g = vec3(o) + 0.15 + 0.7 * r - f;
    float d = dot(g, g);
    if (d < d1) { d2 = d1; d1 = d; id = r; } else if (d < d2) d2 = d;
  }
  return sqrt(d2) - sqrt(d1);
}

/* Craters: a bowl, a raised lip and faint rays. Returns height, and brightness of fresh ejecta in fresh. */
float craters(vec3 p, float px, out float fresh) {
  fresh = 0.0;
  if (px > 0.5) return 0.0;
  ivec3 base = ivec3(floor(p));
  vec3 f = fract(p);
  float h = 0.0;
  for (int z = -1; z <= 1; z++) for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    ivec3 o = ivec3(x, y, z);
    vec3 r = dice(base + o);
    vec3 g = vec3(o) + 0.2 + 0.6 * r - f;
    float size = mix(0.14, 0.48, r.x * r.x);
    float d = length(g) / size;
    if (d < 2.2) {
      float bowl = d < 1.0 ? d * d - 1.0 : 0.0;
      float lip = exp(-sq((d - 1.0) * 5.0)) * 0.42;
      h += (bowl * 0.7 + lip) * size;
      fresh += step(0.72, r.y) * smoothstep(2.2, 0.9, d);
    }
  }
  return h * (1.0 - smoothstep(0.2, 0.5, px));
}
`;

const KINDS = {
  GAS: /* glsl */ `
vec3 flow(vec3 p) {
  for (int n = 0; n < 5; n++) {
    vec3 c = somewhere(n, 0.62);
    p = cyclone(p, c, n == 0 ? 0.30 : 0.13, n == 0 ? 3.4 : 2.6, 1.9);
  }
  return p;
}
float bands(float y, float k) {
  return noise(vec3(y * 4.2 * k, uSeed.x, 0.5)) * 1.1 + noise(vec3(y * 10.5 * k, uSeed.y, 3.5)) * 0.62
    + noise(vec3(y * 27.0 * k, uSeed.z, 7.5)) * 0.3;
}
float relief(vec3 p) {
  vec3 q = flow(p);
  float big = fbm(q * vec3(2.2, 6.0, 2.2) + uSeed, uFine * 4.0, 3);
  return fbm(q * vec3(3.0, 17.0, 3.0) + uSeed + vec3(big * 2.4, big * 1.3, 0.0), uFine * 12.0, 4) * 0.012;
}
void surface(vec3 p, inout Surface s) {
  vec3 q = flow(p);
  float t = uTime * 0.006;
  float big = fbm(q * vec3(2.2, 6.0, 2.2) + uSeed + t, uFine * 4.0, 4);
  vec3 stretched = q * vec3(3.0, 17.0, 3.0) + uSeed + vec3(big * 2.4, big * 1.3, -t * 2.0);
  float fine = fbm(stretched, uFine * 12.0, uOctaves);
  float curls = fbm(q * vec3(9.0, 24.0, 9.0) + fine * 3.2 + uSeed.zxy, uFine * 18.0, uOctaves - 1);
  float y = q.y + big * 0.035 + fine * 0.03;
  float k = mix(0.75, 1.25, uVariant);
  float b = bands(y, k) + fine * 0.42 + curls * 0.34;
  vec3 c = mix(uColors[0], uColors[1], smoothstep(-0.62, -0.08, b));
  c = mix(c, uColors[2], smoothstep(-0.05, 0.42, b));
  c = mix(c, uColors[3], smoothstep(0.25, 0.7, bands(y + 7.3, k * 0.7)) * 0.75);
  c *= 0.9 + 0.55 * curls;
  // The big storm, with its bright collar.
  vec3 gap = p - somewhere(0, 0.62);
  gap.y *= 1.9;
  float d = length(gap) / 0.30;
  c = mix(c, mix(uColors[3], uColors[2], 0.25 + fine) * 1.08, smoothstep(0.86, 0.5, d) * 0.85);
  c = mix(c, uColors[2] * 1.05, smoothstep(0.24, 0.0, abs(d - 0.95)) * 0.5);
  float pole = smoothstep(0.72, 0.98, abs(p.y));
  s.albedo = mix(c, mix(uColors[0], uColors[1], 0.5 + curls), pole * 0.7);
}
`,
  RINGED: /* glsl */ `
float relief(vec3 p) { return 0.0; }
void surface(vec3 p, inout Surface s) {
  float soft = fbm(p * vec3(1.6, 7.0, 1.6) + uSeed, uFine * 5.0, 4);
  float fine = fbm(p * vec3(3.0, 30.0, 3.0) + uSeed.yzx + soft * 1.5, uFine * 20.0, uOctaves);
  float y = p.y + soft * 0.018;
  float b = noise(vec3(y * 6.0, uSeed.x, 1.5)) * 0.95 + noise(vec3(y * 16.0, uSeed.y, 2.5)) * 0.6
    + noise(vec3(y * 44.0, uSeed.z, 4.5)) * 0.32 + fine * 0.28;
  vec3 c = mix(uColors[3], uColors[1], smoothstep(-0.6, 0.0, b));
  c = mix(c, uColors[2], smoothstep(0.0, 0.62, b));
  c = mix(c, uColors[0], smoothstep(0.55, 0.98, abs(p.y)) * 0.65);
  s.albedo = c * (0.94 + 0.3 * fine);
}
`,
  OCEAN: /* glsl */ `
float land(vec3 p) {
  vec3 q = p * 1.45 + uSeed;
  q += 0.35 * noise4(q * 1.3).yzw;
  return fbm(q, uFine * 1.45, uOctaves + 1) + 0.05 * ridged(q * 3.2, uFine * 5.0, uOctaves - 2) - 0.07;
}
float relief(vec3 p) {
  float h = land(p) + mix(-0.05, 0.05, uVariant);
  return smoothstep(0.0, 0.02, h) * h * 0.16;
}
void surface(vec3 p, inout Surface s) {
  float h = land(p) + mix(-0.05, 0.05, uVariant);
  float shore = smoothstep(0.0, 0.008 + uFine, h);
  float wet = fbm(p * 5.0 + uSeed.yzx, uFine * 5.0, uOctaves - 1);
  vec3 sea = mix(uColors[0], uColors[1], smoothstep(-0.16, 0.0, h) * (0.55 + wet * 0.5));
  sea = mix(sea, uColors[1] * 1.5, smoothstep(-0.018, 0.0, h) * 0.5);
  vec3 ground = mix(uColors[2], uColors[3], smoothstep(-0.12, 0.3, wet + h * 1.3));
  ground = mix(ground, uColors[3] * 0.62, smoothstep(0.18, 0.36, h));
  float cold = smoothstep(0.76, 0.86, abs(p.y) + h * 0.35 + wet * 0.08);
  ground = mix(ground, vec3(0.80, 0.86, 0.90), max(cold, smoothstep(0.30, 0.42, h) * 0.8));
  sea = mix(sea, vec3(0.72, 0.80, 0.86), cold * 0.9);
  s.albedo = mix(sea, ground, shore);
  s.shine = (1.0 - shore) * (1.0 - cold);

  // Weather: fronts drawn out by the wind and curled by a few cyclones.
  vec3 q = aroundY(uTime * 0.010) * p;
  for (int n = 0; n < 5; n++) q = cyclone(q, somewhere(n + 20, 0.75), 0.40, 1.9, 1.0);
  vec3 w = q * vec3(2.4, 3.4, 2.4) + uSeed.zxy;
  float bend = fbm(w * 0.8, uFine * 2.0, 4);
  float veil_ = fbm(w + bend * 1.9, uFine * 2.8, uOctaves + 1);
  float wisps = fbm(w * 3.4 + bend * 3.0, uFine * 11.0, uOctaves);
  s.cloud = smoothstep(-0.06, 0.30, veil_ + wisps * 0.5);
  s.cloud *= 0.80 + 0.7 * wisps;

  // Lights of the night side.
  vec3 id;
  float town = noise(p * 6.0 + uSeed) * 0.5 + 0.5;
  float spark = smoothstep(0.36, 0.0, length(fract(p * 46.0) - 0.5)) * step(0.62, dice(ivec3(floor(p * 46.0))).x);
  s.glow = vec3(1.0, 0.62, 0.28) * spark * smoothstep(0.52, 0.8, town) * shore * (1.0 - cold) * 0.5 * step(uFine, 0.02);
}
`,
  ICE: /* glsl */ `
float line(float d, float w) { return 1.0 - smoothstep(w * 0.35, w + uFine * 1.3, abs(d)); }
float relief(vec3 p) {
  vec3 id;
  float plate = cells(p * 3.4 + uSeed, id);
  return fbm(p * 2.1 + uSeed, uFine * 2.1, uOctaves) * 0.035 + fbm(p * 11.0 + uSeed.zxy, uFine * 11.0, uOctaves - 1) * 0.010
    + smoothstep(0.0, 0.08, plate) * 0.006 + id.x * 0.004;
}
void surface(vec3 p, inout Surface s) {
  float soft = fbm(p * 2.1 + uSeed, uFine * 2.1, uOctaves);
  float fine = fbm(p * 11.0 + uSeed.zxy, uFine * 11.0, uOctaves - 1);
  vec3 bent = p + 0.055 * noise4(p * 3.1 + uSeed).yzw + 0.010 * noise4(p * 14.0).yzw;
  // Long faults that run most of the way around, each a dark seam between two bright ridges.
  float seams = 0.0, ridges = 0.0, stain = 0.0;
  for (int n = 0; n < 15; n++) {
    vec3 r = dice(ivec3(n, 77, int(uSeed.x * 50.0) + 9000));
    float d = dot(bent, somewhere(n + 40, 0.95)) - (r.x - 0.5) * 1.1;
    float w = mix(0.0035, 0.013, r.y * r.y);
    float fade = smoothstep(-0.25, 0.25, noise(p * 1.4 + float(n) * 3.7 + uSeed));
    seams = max(seams, line(d, w) * fade);
    ridges = max(ridges, (line(d - w * 2.1, w * 0.9) + line(d + w * 2.1, w * 0.9)) * fade);
    stain = max(stain, exp(-abs(d) / (w * 7.0)) * fade * r.z);
  }
  vec3 id, id2;
  float plate = cells(bent * 3.4 + uSeed, id);
  float shard = cells(bent * 10.0 + uSeed.yzx, id2);
  float crack = (1.0 - smoothstep(0.0, 0.035 + uFine * 4.0, plate)) * 0.8
    + (1.0 - smoothstep(0.0, 0.05 + uFine * 12.0, shard)) * 0.34 * smoothstep(0.0, 0.25, soft + 0.08);
  vec3 c = mix(uColors[0], uColors[1], smoothstep(-0.22, 0.34, soft + (id.x - 0.5) * 0.35));
  c *= 0.93 + 0.13 * id2.x + fine * 0.22;
  c = mix(c, uColors[2], stain * 0.42);
  c = mix(c, uColors[0] * 1.08, clamp(ridges, 0.0, 1.0) * 0.5);
  c = mix(c, uColors[2] * 0.72, clamp(seams, 0.0, 1.0) * 0.88);
  c = mix(c, uColors[3] * 0.8, clamp(crack, 0.0, 1.0) * 0.6);
  s.albedo = c;
  s.shine = 0.12 * (1.0 - clamp(seams + crack, 0.0, 1.0));
}
`,
  LAVA: /* glsl */ `
float relief(vec3 p) {
  return fbm(p * 5.0 + uSeed, uFine * 5.0, uOctaves + 1) * 0.055 + ridged(p * 3.0 + uSeed, uFine * 3.0, uOctaves - 1) * 0.022;
}
void surface(vec3 p, inout Surface s) {
  vec3 q = p + 0.10 * noise4(p * 2.6 + uSeed).yzw + 0.022 * noise4(p * 11.0).yzw;
  float rough = fbm(p * 5.0 + uSeed, uFine * 5.0, uOctaves + 1);
  float broad = fbm(p * 1.5 + uSeed.yzx, uFine * 1.5, 4);
  vec3 id, id2;
  float plate = cells(q * 2.7 + uSeed, id);
  float small = cells(q * 7.5 + uSeed.zxy, id2);
  float hot = smoothstep(-0.12, 0.34, broad);
  float w = 0.022 + 0.075 * hot;
  float seam = exp(-plate / w) * (0.35 + 0.9 * hot);
  float web = exp(-small / (w * 0.75)) * hot * 0.75;
  float lake = smoothstep(0.24, 0.40, broad + rough * 0.35);
  float crust = smoothstep(0.02, 0.22, plate) * smoothstep(0.0, 0.16, small + (1.0 - hot) * 0.2);
  float melt = clamp(seam + web + lake * (0.55 + rough), 0.0, 1.4);
  float breathe = 0.86 + 0.14 * sin(uTime * 0.5 + broad * 14.0);
  s.albedo = mix(uColors[0], uColors[1], clamp(0.35 + rough * 1.3 + (id.x - 0.5) * 0.5, 0.0, 1.0)) * (0.65 + 0.5 * crust);
  s.albedo *= 1.0 - 0.6 * clamp(melt, 0.0, 1.0);
  vec3 fire = mix(uColors[2] * vec3(0.55, 0.30, 0.25), uColors[2], smoothstep(0.12, 0.55, melt));
  fire = mix(fire, uColors[3], smoothstep(0.75, 1.25, melt));
  s.glow = fire * pow(melt, 1.7) * 2.6 * breathe;
}
`,
  DESERT: /* glsl */ `
float relief(vec3 p) {
  vec3 q = p * 1.5 + uSeed;
  q += 0.30 * noise4(q * 1.2).yzw;
  float fresh;
  return fbm(q, uFine * 1.5, uOctaves + 1) * 0.10 + ridged(q * 1.7 + 4.0, uFine * 2.6, uOctaves) * 0.040
    + craters(p * 3.6 + uSeed, uFine * 3.6, fresh) * 0.055 + craters(p * 9.0 + uSeed.zxy, uFine * 9.0, fresh) * 0.024;
}
void surface(vec3 p, inout Surface s) {
  vec3 q = p * 1.5 + uSeed;
  q += 0.30 * noise4(q * 1.2).yzw;
  float high = fbm(q, uFine * 1.5, uOctaves + 1);
  float ridge = ridged(q * 1.7 + 4.0, uFine * 2.6, uOctaves);
  float grit = fbm(p * 13.0 + uSeed.yzx, uFine * 13.0, uOctaves - 1);
  float fresh, fresh2;
  float pits = craters(p * 3.6 + uSeed, uFine * 3.6, fresh) + craters(p * 9.0 + uSeed.zxy, uFine * 9.0, fresh2) * 0.45;
  // One great canyon, and the country it drains.
  float rift = dot(q, normalize(vec3(0.25, 1.0, 0.2))) - dot(uSeed, normalize(vec3(0.25, 1.0, 0.2)));
  float canyon = smoothstep(0.10, 0.0, abs(rift + ridge * 0.24 - 0.1)) * smoothstep(-0.1, 0.2, high + 0.12);
  float strata = noise(vec3((high + ridge * 0.2) * 26.0, uSeed.x, 0.5));
  vec3 c = mix(uColors[0], uColors[1], smoothstep(-0.28, 0.06, high + grit * 0.3));
  c = mix(c, uColors[2], smoothstep(0.0, 0.36, high + strata * 0.10 + grit * 0.25));
  c = mix(c, uColors[3], smoothstep(0.32, 0.72, ridge) * 0.35);
  // Dune fields in the lowlands.
  float low = smoothstep(0.02, -0.2, high);
  float px = uFine * 46.0;
  float dunes = sin(dot(p, vec3(38.0, 21.0, 30.0)) + noise(p * 5.0 + uSeed) * 7.0) * low * (1.0 - smoothstep(0.5, 1.6, px));
  c *= 1.0 + dunes * 0.07;
  c = mix(c, uColors[0] * 0.55, canyon * 0.75);
  c = mix(c, uColors[3], clamp(fresh * 0.10 + fresh2 * 0.04, 0.0, 0.3));
  float cap = smoothstep(0.86, 0.90, abs(p.y) + high * 0.12 + grit * 0.05) * step(0.35, uVariant);
  c = mix(c, vec3(0.86, 0.87, 0.86), cap);
  // Thin dust hanging in the air.
  float haze = smoothstep(0.1, 0.5, fbm(p * vec3(1.6, 3.6, 1.6) + uSeed.zyx + uTime * 0.004, uFine * 3.0, 5) + 0.06);
  s.albedo = c * (0.92 + grit * 0.5);
  s.cloud = haze * 0.22;
}
`,
  STORM: /* glsl */ `
vec3 stir(vec3 p) {
  vec3 q = aroundY(uTime * 0.004) * p;
  for (int n = 0; n < 8; n++) {
    float big = n == 0 ? 0.62 : mix(0.2, 0.42, dice(ivec3(n, 5, 5)).x);
    q = cyclone(q, somewhere(n + 60, 0.7), big, n == 0 ? 4.6 : 3.0, 1.0);
  }
  return q * vec3(1.8, 3.0, 1.8) + uSeed;
}
float relief(vec3 p) {
  vec3 w = stir(p);
  return fbm(w * 1.6 + fbm(w, uFine * 2.5, 5) * 2.4, uFine * 5.0, uOctaves) * 0.075;
}
void surface(vec3 p, inout Surface s) {
  vec3 w = stir(p);
  float bend = fbm(w, uFine * 2.5, 5);
  float deck = fbm(w * 1.6 + bend * 2.4, uFine * 5.0, uOctaves + 1);
  float torn = ridged(w * 2.6 + bend * 2.0, uFine * 8.0, uOctaves);
  float level = deck + torn * 0.36 - 0.08;
  vec3 c = mix(uColors[0], uColors[1], smoothstep(-0.32, 0.08, level));
  c = mix(c, uColors[2], smoothstep(0.04, 0.44, level));
  // The eye of the largest storm.
  float eye = length(p - aroundY(-uTime * 0.004) * somewhere(60, 0.7));
  c = mix(c, uColors[0] * 0.5, smoothstep(0.075, 0.035, eye));
  s.albedo = c * (0.82 + torn * 0.4);
  // Lightning under the clouds.
  float beat = floor(uTime * 2.6);
  vec3 r = dice(ivec3(int(beat), 91, 3));
  float flash = step(0.45, r.z) * exp(-fract(uTime * 2.6) * 5.0);
  float where = exp(-sq(length(p - somewhere(int(beat) + 200, 0.8)) * 7.0));
  s.glow = uColors[3] * flash * where * smoothstep(0.30, -0.20, level) * 1.6;
}
`,
  ROCK: /* glsl */ `
float relief(vec3 p) {
  float fresh;
  return (craters(p * 2.4 + uSeed, uFine * 2.4, fresh) + craters(p * 6.0 + uSeed.zxy, uFine * 6.0, fresh) * 0.5) * 0.11
    + fbm(p * 2.0 + uSeed, uFine * 2.0, uOctaves) * 0.05;
}
void surface(vec3 p, inout Surface s) {
  float fresh, fresh2;
  float pits = craters(p * 2.4 + uSeed, uFine * 2.4, fresh) + craters(p * 6.0 + uSeed.zxy, uFine * 6.0, fresh2) * 0.5;
  float high = fbm(p * 2.0 + uSeed, uFine * 2.0, uOctaves);
  vec3 c = mix(uColors[0], uColors[1], smoothstep(-0.25, 0.3, high));
  s.albedo = mix(c, uColors[2], clamp(fresh * 0.2 + fresh2 * 0.1, 0.0, 0.5));
}
`,
};

const MAIN = /* glsl */ `
#ifdef RINGED
uniform vec4 uRing;  // the ring's plane (planet axes: y up) inner, outer, seed, opacity
uniform vec3 uRingNormal;
uniform vec3 uCenter;
uniform float uScale;
float ringBand(float r, float px) {
  float x = (r - uRing.x) / (uRing.y - uRing.x);
  if (x < 0.0 || x > 1.0) return 0.0;
  float n = 0.5 + noise(vec3(x * 7.0, uRing.z, 0.5)) * 0.9 + noise(vec3(x * 23.0, uRing.z, 1.5)) * 0.55;
  return clamp(n, 0.0, 1.0) * smoothstep(0.0, 0.05, x) * smoothstep(1.0, 0.94, x) * (1.0 - smoothstep(0.03, 0.012, abs(x - 0.62)) * 0.9);
}
#endif

void main() {
  vec3 p = normalize(vPoint);
  vec3 n = normalize(vNormal);
  vec3 toEye = normalize(cameraPosition - vWorld);
  Surface s;
  s.albedo = vec3(0.5); s.glow = vec3(0.0); s.shine = 0.0; s.cloud = 0.0;
  surface(p, s);

  // Slope of the ground, from three heights close together.
  vec3 t1 = normalize(cross(p, abs(p.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
  vec3 t2 = cross(p, t1);
  float e = max(uFine * 1.3, 0.0016);
  float h0 = relief(p);
  vec3 slope = (t1 * (relief(normalize(p + t1 * e)) - h0) + t2 * (relief(normalize(p + t2 * e)) - h0)) / e;
  slope /= max(1.0, length(slope) / 1.3);
  vec3 bumped = normalize(n - mat3(modelMatrix) * slope / max(length(vNormal), 1e-4));

  float facing = max(dot(n, toEye), 0.0);
  float sun = dot(n, uLight);
  // The disk is a wide light: the edge of night is soft.
  float day = smoothstep(-0.20, 0.42, sun);
  float lit = clamp((dot(bumped, uLight) + 0.10) / 1.10, 0.0, 1.0) * day;
  float litTop = clamp((mix(dot(bumped, uLight), sun, 0.5) + 0.16) / 1.16, 0.0, 1.0) * day;

  #ifdef RINGED
  {
    vec3 from = (vWorld - uCenter) / uScale;
    float down = dot(uLight, uRingNormal);
    float t = -dot(from, uRingNormal) / (abs(down) < 1e-3 ? 1e-3 : down);
    if (t > 0.0) lit *= 1.0 - ringBand(length(from + uLight * t), uFine) * 0.72;
    litTop = lit;
  }
  #endif

  vec3 warm = vec3(1.0, 0.89, 0.76) * 2.7;
  vec3 dusk = mix(vec3(1.0), vec3(1.0, 0.55, 0.30), uAirAmount * smoothstep(0.40, 0.0, sun) * smoothstep(-0.3, 0.05, sun));
  vec3 color = s.albedo * warm * dusk * lit;

  if (s.shine > 0.0) {
    vec3 half_ = normalize(uLight + toEye);
    float glint = pow(max(dot(bumped, half_), 0.0), 110.0) * 1.1 + pow(max(dot(bumped, half_), 0.0), 14.0) * 0.07;
    color += warm * dusk * glint * s.shine * day;
  }
  color = mix(color, vec3(0.88, 0.90, 0.93) * warm * dusk * litTop * 0.92, clamp(s.cloud, 0.0, 1.0) * 0.94);

  // Starlight on the night side, and the air seen edge-on.
  float edge = max(1.0 - facing, 0.0);
  color += s.albedo * vec3(0.55, 0.75, 1.0) * 0.012;
  color += uAir * uAirAmount * pow(edge, 3.2) * (day * 1.5 + 0.03);
  color += vec3(0.42, 0.62, 0.85) * pow(edge, 3.5) * 0.085;
  color += s.glow * mix(1.0, 0.45, day);

  // A working world glows at the edges with the energy it is fed.
  color += uPowerColor * uPower * (pow(edge, 2.4) * 1.5 + 0.03);

  if (uBroken > 0.001) {
    // Shattered: big uneven plates, some lit from beneath, most of the seams already cold.
    vec3 id, id2;
    vec3 q = p + 0.16 * noise4(p * 2.3 + uSeed).yzw + 0.035 * noise4(p * 9.0).yzw;
    float gap = cells(q * 1.25 + uSeed, id);
    float small = cells(q * 3.7 + uSeed.zxy, id2);
    float live = smoothstep(-0.12, 0.30, noise(p * 1.5 + uSeed.yzx + 3.0));
    float w = 0.012 + 0.05 * live + uFine * 1.2;
    float open = 1.0 - smoothstep(w * 0.4, w * 1.5, gap);
    float hair = (1.0 - smoothstep(0.0, 0.03 + uFine * 3.0, small)) * 0.5;
    float grey = dot(color, vec3(0.3, 0.55, 0.15));
    vec3 dead = mix(vec3(grey), color, 0.35) * (0.16 + 0.34 * id.y) * (1.0 - hair * 0.8);
    dead += uBrokenColor * vec3(1.0, 0.8, 0.8) * (open * (0.16 + 1.9 * live * uFlicker) + exp(-gap * 7.0) * live * (0.06 + 0.34 * uFlicker));
    color = mix(color, dead, uBroken);
  }

  // Newborn worlds, and those falling in, are molten: bright veins in a crust that closes as they cool.
  if (uHeat > 0.001) {
    float veins = fbm(p * 3.2 + uSeed, uFine * 3.2, 5) * 1.5;
    float t = clamp(uHeat * 1.25 + veins * 0.9 - 0.12, 0.0, 1.25) * (0.62 + 0.38 * facing);
    vec3 melt = mix(vec3(0.16, 0.018, 0.004), vec3(1.5, 0.34, 0.06), smoothstep(0.08, 0.55, t));
    melt = mix(melt, vec3(3.0, 1.55, 0.62), smoothstep(0.55, 1.15, t));
    color = mix(color, melt, smoothstep(0.0, 0.45, uHeat));
  }
  color *= uDim;

  if (vBehind > 0.0) {
    vec4 hole = holeHere();
    color = mix(hole.rgb, color, mix(1.0, clamp(hole.a, 0.0, 1.0), vBehind));
  }
  gl_FragColor = vec4(color, 1.0);
}
`;

export function planetFragment(kind) {
  return `#define ${kind}\n${COMMON}\n${KINDS[kind]}\n${MAIN}`;
}

/** The glow of air around a world. The shell is a sphere a bit larger than the planet, in planet radii. */
export const AIR_VERTEX = /* glsl */ `
varying vec3 vShell;
varying vec3 vEye;
${LENS}
void main() {
  vShell = position;
  vEye = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz;
  vec4 world = modelMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * viewMatrix * vec4(lens(world.xyz), 1.0);
}
`;

export const AIR_FRAGMENT = /* glsl */ `
varying vec3 vShell;
varying vec3 vEye;
uniform vec3 uAir;
uniform float uAirAmount;
uniform vec3 uLight;
uniform float uPower;
uniform vec3 uPowerColor;
uniform float uDim;
${VEIL}
const float SHELL = 1.32;
void main() {
  vec3 dir = normalize(vShell - vEye);
  float along = -dot(vEye, dir);
  vec3 near = vEye + dir * along;
  float b = length(near);
  // Brightest exactly at the edge of the planet, fading fast outwards and gently inwards.
  float outside = exp(-max(b - 1.0, 0.0) * 18.0) * 0.8 + exp(-max(b - 1.0, 0.0) * 7.0) * 0.2;
  float inside = pow(clamp(b, 0.0, 1.0), 9.0);
  float thick = (b > 1.0 ? outside : inside) * smoothstep(SHELL, SHELL - 0.16, b);
  vec3 n = b > 1.0 ? near / b : normalize(near - dir * sqrt(max(1.0 - b * b, 0.0)));
  float sun = dot(n, uLight);
  float day = smoothstep(-0.30, 0.55, sun);
  float through = pow(max(dot(dir, uLight), 0.0), 5.0) * 1.4;
  vec3 color = uAir * uAirAmount * thick * (day * (0.95 + through) + 0.012);
  color += vec3(1.0, 0.45, 0.2) * uAirAmount * thick * smoothstep(0.3, 0.0, abs(sun + 0.02)) * 0.16;
  color += uPowerColor * uPower * thick * 1.25;
  gl_FragColor = vec4(color * uDim * veil(), 0.0);
}
`;

export const RING_VERTEX = /* glsl */ `
varying vec3 vRing;
varying vec3 vWorld;
${LENS}
void main() {
  vRing = position;
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * vec4(lens(world.xyz), 1.0);
}
`;

export const RING_FRAGMENT = /* glsl */ `
varying vec3 vRing;
varying vec3 vWorld;
uniform vec4 uRing;
uniform vec3 uColors[4];
uniform vec3 uLight;
uniform vec3 uRingNormal;
uniform vec3 uCenter;
uniform float uScale;
uniform float uFine;
uniform float uDim;
uniform float uHeat;
${VEIL}
float sq(float x) { return x * x; }
${NOISE}
void main() {
  float r = length(vRing.xz);
  float x = (r - uRing.x) / (uRing.y - uRing.x);
  if (x < 0.0 || x > 1.0) discard;
  float px = uFine * 1.6;
  float n = 0.5 + noise(vec3(x * 7.0, uRing.z, 0.5)) * 0.9 + noise(vec3(x * 23.0, uRing.z, 1.5)) * 0.55;
  n += noise(vec3(x * 80.0, uRing.z, 2.5)) * 0.5 * (1.0 - smoothstep(0.3, 0.9, px * 80.0));
  n += noise(vec3(x * 240.0, uRing.z, 3.5)) * 0.35 * (1.0 - smoothstep(0.3, 0.9, px * 240.0));
  float gap = 1.0 - smoothstep(0.03, 0.012, abs(x - 0.62)) * 0.95;
  float dense = clamp(n, 0.0, 1.0) * smoothstep(0.0, 0.05, x) * smoothstep(1.0, 0.94, x) * gap;
  vec3 tone = mix(uColors[3], uColors[2], clamp(n * 0.8 + 0.1, 0.0, 1.0));
  // The planet's shadow falls across the ring.
  vec3 from = (vWorld - uCenter) / uScale;
  float along = dot(from, uLight);
  float miss = length(from - uLight * along);
  float shade = along < 0.0 ? smoothstep(0.93, 1.05, miss) : 1.0;
  vec3 toEye = normalize(cameraPosition - vWorld);
  // Lit from behind, thin parts shine and thick ones go dark.
  float same = dot(uRingNormal, uLight) * dot(uRingNormal, toEye) > 0.0 ? 1.0 : 0.0;
  float slant = 0.35 + 0.65 * sqrt(abs(dot(uRingNormal, uLight)));
  float bright = mix(0.55 * (1.0 - dense * 0.55), 1.0, same) * slant;
  bright += pow(max(dot(-toEye, uLight), 0.0), 6.0) * 1.2;
  vec3 color = tone * vec3(1.0, 0.89, 0.76) * 2.3 * bright * (shade + 0.015);
  color = mix(color, vec3(1.0, 0.34, 0.09) * 1.5, clamp(uHeat, 0.0, 1.0));
  float alpha = dense * uRing.w * veil();
  gl_FragColor = vec4(color * uDim * alpha, alpha);
}
`;
