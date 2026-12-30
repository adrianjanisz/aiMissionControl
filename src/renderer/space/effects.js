// Light around the worlds: status marks, energy streams, orbit lines and drifting dust.
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  Line,
  Mesh,
  PlaneGeometry,
  Points,
  ShaderMaterial,
  Vector2,
  Vector3,
} from 'three';
import { HASH, LENS, NOISE, VEIL } from './glsl.js';
import { DISK, ICE, STATUS_COLORS, seededRandom } from './palette.js';

const light = (name, vertexShader, fragmentShader, uniforms) =>
  new ShaderMaterial({ name, vertexShader, fragmentShader, uniforms, transparent: true, depthWrite: false, blending: AdditiveBlending, premultipliedAlpha: true });

/* ---------- Status mark: a quad that always faces the camera, measured in planet radii ---------- */

/** How far each kind of mark can be seen. Drawing any further is work for nothing. */
export const AURA_REACH = { wide: 5.2, near: 4, hover: 2.1 };

const AURA_VERTEX = /* glsl */ `
varying vec2 vMark;
uniform float uScale;
uniform float uReach;
${LENS}
void main() {
  vMark = position.xy * uReach;
  vec4 view = viewMatrix * vec4(lens(modelMatrix[3].xyz), 1.0);
  view.xy += vMark * uScale;
  gl_Position = projectionMatrix * view;
}
`;

const AURA_FRAGMENT = /* glsl */ `
varying vec2 vMark;
uniform vec4 uStatus;     // working, needs, done, error: how much of each is showing
uniform vec3 uWorking;
uniform vec3 uNeeds;
uniform vec3 uDone;
uniform vec3 uError;
uniform float uPulse;     // 0 to 1, repeating
uniform float uSpin;      // radians
uniform float uBreath;    // 0 to 1, slow swell
uniform float uFlicker;
uniform float uLine;      // width of a pixel in planet radii
uniform float uClose;     // 1 when the world fills the view: the marks step back to thin lines
uniform float uHover;
uniform float uStill;     // 1 when motion should stay calm
uniform float uMarks;
${VEIL}
${HASH}
float stroke(float d, float w) {
  float half_ = clamp(w, uLine * 0.75, uLine * 2.4);
  return exp(-sq(d / half_)) * min(1.0, w / half_ + 0.35);
}
void main() {
  float r = length(vMark);
  if (r > ${AURA_REACH.wide.toFixed(1)}) discard;
  float a = atan(vMark.y, vMark.x);
  vec3 color = vec3(0.0);
  float out_ = max(r - 1.0, 0.0);
  float edge = 1.0 - smoothstep(3.6, 5.2, r);
  float haze = mix(1.0, 0.22, uClose), lines = mix(1.0, 0.42, uClose);

  if (uStatus.x > 0.001) {
    // Working: two bright arcs chasing each other around the world.
    float turn = fract((a - uSpin) / 3.14159265);
    float arc = pow(turn, 3.0);
    float ring = stroke(r - 1.42, 0.016) * (arc * 2.6 + 0.10);
    float glow = exp(-out_ * 2.6) * (0.10 + 0.14 * uBreath);
    color += uWorking * (ring * lines + glow * haze) * uStatus.x;
  }
  if (uStatus.y > 0.001) {
    // Needs you: rings running outwards, over and over, around a steady one.
    float sum = 0.0;
    for (int n = 0; n < 3; n++) {
      float t = mix(fract(uPulse + float(n) / 3.0), (float(n) + 0.5) / 3.0, uStill);
      float at = 1.38 + mix(2.7, 0.62, uClose) * t;
      float fade = pow(1.0 - t, 1.5) * smoothstep(0.0, 0.10, t);
      sum += (stroke(r - at, 0.024) * 2.0 + smoothstep(at - 0.5, at, r) * step(r, at) * 0.035) * fade;
    }
    sum += stroke(r - 1.38, 0.040) * 2.2;
    sum *= lines;
    sum += haze * exp(-out_ * 2.1) * (0.20 + 0.12 * uBreath);
    color += uNeeds * sum * uStatus.y;
  }
  if (uStatus.z > 0.001) {
    // Done: one whole, quiet ring in a soft halo.
    float ring = stroke(r - 1.42, 0.022) * 1.15;
    float halo = exp(-out_ * 1.5) * 0.17 + exp(-sq((r - 1.42) / 0.30)) * 0.10;
    color += uDone * (ring * lines + halo * haze) * uStatus.z;
  }
  if (uStatus.w > 0.001) {
    // Error: the same ring, broken, its pieces out of line.
    float k = (a / 6.2831853 + 0.5) * 7.0;
    vec3 h = hash3(ivec3(int(floor(k)), 11, 5));
    float f = fract(k);
    float piece = smoothstep(0.0, 0.03, f - 0.10 - 0.26 * h.x) * smoothstep(0.0, 0.03, 0.94 - f);
    float at = 1.42 + (h.y - 0.5) * 0.24 + (f - 0.5) * (h.z - 0.5) * 0.34;
    float ring = stroke(r - at, 0.024) * piece * (0.30 + 1.0 * step(h.z, 0.35 + uFlicker * 0.65) * uFlicker);
    color += uError * (ring * lines + haze * exp(-out_ * 2.4) * (0.05 + 0.13 * uFlicker)) * uStatus.w;
  }
  if (uHover > 0.001) {
    // Pointer over it: four short brackets.
    float q = abs(fract(a / 1.5707963 + 0.5) - 0.5);
    float bracket = smoothstep(0.17, 0.155, q);
    color += vec3(0.86, 0.93, 1.0) * stroke(r - 1.72 - 0.16 * (1.0 - uHover), 0.018) * bracket * 1.3 * uHover;
  }
  gl_FragColor = vec4(color * edge * uMarks * veil(), 0.0);
}
`;

/* ---------- Beacon: a tall shaft of light, upright on screen ---------- */

const BEACON_VERTEX = /* glsl */ `
varying vec2 vShaft;
uniform float uScale;
uniform float uTall;
uniform float uClose;
${LENS}
void main() {
  vShaft = vec2(position.x * 2.0, position.y * 2.0);
  vec3 middle = lens(modelMatrix[3].xyz);
  vec3 up = vec3(0.0, 1.0, 0.0);
  vec3 side = normalize(cross(up, cameraPosition - middle));
  float reach = vShaft.y > 0.0 ? uTall : uTall * 0.30;
  vec3 world = middle + up * vShaft.y * reach + side * vShaft.x * uScale * mix(1.15, 0.34, uClose);
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}
`;

const BEACON_FRAGMENT = /* glsl */ `
varying vec2 vShaft;
uniform vec3 uColor;
uniform float uAmount;
uniform float uPulse;
uniform float uStill;
uniform float uMarks;
uniform float uClose;
${VEIL}
${HASH}
void main() {
  float x = min(abs(vShaft.x), 1.0), y = min(abs(vShaft.y), 1.0);
  float narrow = mix(1.0, 1.9, y);
  float core = exp(-sq(x * narrow * 13.0));
  float shaft = exp(-x * narrow * 7.0);
  float haze = exp(-x * narrow * 2.6) * smoothstep(1.0, 0.4, x);
  float fade = pow(1.0 - y, 1.35) * smoothstep(1.0, 0.75, x);
  float wave = fract(y * 0.9 - uPulse * 2.0);
  float pulse = mix(0.72 + 2.2 * pow(wave, 6.0) * smoothstep(1.0, 0.78, wave), 1.0, uStill); // soft at the front too, or it shows a seam
  vec3 color = mix(uColor, vec3(1.0, 0.86, 0.74), core * 0.75) * core * 2.6 + uColor * (shaft * 0.95 + haze * 0.12);
  gl_FragColor = vec4(color * fade * pulse * uAmount * uMarks * mix(1.0, 0.4, uClose) * veil(), 0.0);
}
`;

/* ---------- Stream: a braided current between the hole and a world, along a cubic curve ---------- */

const CURVE = /* glsl */ `
uniform vec3 uPath[4];
vec3 curve(float t) {
  float s = 1.0 - t;
  return uPath[0] * s * s * s + uPath[1] * 3.0 * s * s * t + uPath[2] * 3.0 * s * t * t + uPath[3] * t * t * t;
}
vec3 heading(float t) {
  float s = 1.0 - t;
  return normalize((uPath[1] - uPath[0]) * s * s + (uPath[2] - uPath[1]) * 2.0 * s * t + (uPath[3] - uPath[2]) * t * t);
}
`;

const MOTE_COUNT = 260;

const STREAM_VERTEX = /* glsl */ `
attribute vec4 aSeed; // place along the way, strand, width, brightness
varying vec4 vLight;
uniform float uFlow;
uniform float uTwist;
uniform float uPixels;   // pixels covered by one unit at distance 1
uniform vec3 uFrom;
uniform vec3 uTo;
${CURVE}
${LENS}
void main() {
  float t = fract(aSeed.x + uFlow * (0.75 + 0.5 * aSeed.w));
  vec3 at = curve(t);
  vec3 dir = heading(t);
  vec3 a = normalize(cross(dir, vec3(0.13, 1.0, 0.07)));
  vec3 b = cross(dir, a);
  float turn = aSeed.y * 6.2831853 + t * 11.0 + uTwist;
  float wide = (0.05 + 0.62 * aSeed.z * aSeed.z) * pow(max(sin(3.14159265 * min(t * 1.02, 1.0)), 0.0), 0.7);
  at += (a * cos(turn) + b * sin(turn)) * wide;
  vec3 seen = lens(at);
  vec4 view = viewMatrix * vec4(seen, 1.0);
  gl_Position = projectionMatrix * view;
  float size = mix(0.055, 0.17, aSeed.w * aSeed.w * aSeed.w) * uPixels / max(-view.z, 0.1);
  gl_PointSize = clamp(size, 1.6, 26.0);
  float fade = smoothstep(0.0, 0.10, t) * smoothstep(1.0, 0.95, t);
  // Too small to draw: keep it at a pixel and make it fainter instead.
  fade *= min(1.0, pow(size / 1.6, 1.3)) * smoothstep(0.6, 2.4, -view.z);
  vLight = vec4(mix(uFrom, uTo, smoothstep(0.18, 0.80, t)), fade * (0.5 + 1.9 * aSeed.w));
}
`;

const STREAM_FRAGMENT = /* glsl */ `
varying vec4 vLight;
uniform float uAmount;
${VEIL}
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float glow = max(exp(-d * d * 5.0) - 0.007, 0.0);
  vec3 color = mix(vLight.rgb, vec3(1.0), glow * 0.45);
  gl_FragColor = vec4(color * glow * vLight.a * 2.1 * uAmount * veil(), 0.0);
}
`;

const RIBBON_VERTEX = /* glsl */ `
varying vec2 vAlong;
uniform float uWide;
${CURVE}
${LENS}
void main() {
  float t = position.x + 0.5;
  vec3 at = curve(t);
  vec3 side = normalize(cross(heading(t), cameraPosition - at));
  vAlong = vec2(t, position.y * 2.0);
  gl_Position = projectionMatrix * viewMatrix * vec4(lens(at + side * position.y * uWide), 1.0);
}
`;

const RIBBON_FRAGMENT = /* glsl */ `
varying vec2 vAlong;
uniform vec3 uFrom;
uniform vec3 uTo;
uniform float uAmount;
uniform float uDrift;
uniform float uHead;    // the comet at the front of a birth or a fall
uniform float uComet;
uniform float uSense;   // 1 flying out, -1 falling in
${VEIL}
float sq(float x) { return x * x; }
${NOISE}
void main() {
  float t = clamp(vAlong.x, 0.0, 1.0), y = vAlong.y;
  float ends = smoothstep(0.0, 0.16, t) * smoothstep(1.0, 0.93, t);
  float wave = noise(vec3(t * 5.0 - uDrift, 0.0, 3.0)) * 0.55;
  float strand = 0.0;
  for (int n = 0; n < 3; n++) {
    float f = float(n);
    float at = sin(t * 9.0 + f * 2.1 - uDrift * 0.7) * 0.30 * sin(3.14159 * t) + wave * 0.4;
    strand += exp(-sq((y - at) * 13.0)) * (0.5 + noise(vec3(t * 14.0 - uDrift * 3.0, f * 5.0, 1.0)));
  }
  float body = exp(-y * y * 9.0) * 0.17;
  vec3 color = mix(uFrom, uTo, smoothstep(0.18, 0.80, t)) * (strand * 0.26 + body * 0.7) * ends * uAmount;
  if (uComet > 0.001) {
    float back = max((uHead - t) * uSense, 0.0);
    float tail = smoothstep(0.0, 0.03, back) * exp(-back * 6.0) * smoothstep(0.0, 0.05, t) * smoothstep(1.0, 0.94, t);
    float slim = exp(-sq(y * mix(3.0, 11.0, clamp(back * 2.5, 0.0, 1.0))));
    color += mix(vec3(1.0, 0.78, 0.52), uFrom, clamp(back * 4.0, 0.0, 1.0)) * tail * slim * 3.2 * uComet;
  }
  color *= smoothstep(1.0, 0.8, abs(y));
  gl_FragColor = vec4(color * veil(), 0.0);
}
`;

/* ---------- Orbit: a thin line trailing behind each world and moon ---------- */

const ORBIT_VERTEX = /* glsl */ `
attribute float aBack;
varying float vBack;
uniform vec3 uMiddle;
uniform vec3 uOut;
uniform vec3 uAhead;
uniform float uSpan;
${LENS}
void main() {
  float a = -aBack * uSpan;
  vBack = aBack;
  gl_Position = projectionMatrix * viewMatrix * vec4(lens(uMiddle + uOut * cos(a) + uAhead * sin(a)), 1.0);
}
`;

const ORBIT_FRAGMENT = /* glsl */ `
varying float vBack;
uniform vec3 uColor;
uniform float uAmount;
uniform float uDashes;    // 0 for a whole line
${VEIL}
void main() {
  float fade = pow(max(1.0 - vBack, 0.0), 1.6) * smoothstep(0.0, 0.03, vBack);
  if (uDashes > 0.0) fade *= 1.6 * smoothstep(0.2, 0.3, abs(fract(vBack * uDashes) - 0.5));
  gl_FragColor = vec4(uColor * fade * uAmount * veil(), 0.0);
}
`;

/* ---------- Dust: tiny grains near the camera's path, so moving through space can be felt ---------- */

const DUST_VERTEX = /* glsl */ `
attribute vec4 aGrain;
varying vec3 vLight;
uniform float uPixels;
uniform float uTime;
${LENS}
void main() {
  // The cloud wraps around the camera, so there is always some near by.
  const float BOX = 64.0;
  vec3 at = position + vec3(sin(uTime * 0.021 + aGrain.y * 6.3), sin(uTime * 0.017 + aGrain.z * 6.3), cos(uTime * 0.019 + aGrain.w * 6.3)) * 1.4;
  at = mod(at - cameraPosition + BOX * 0.5, BOX) - BOX * 0.5 + cameraPosition;
  vec4 view = viewMatrix * vec4(lens(at), 1.0);
  gl_Position = projectionMatrix * view;
  float size = mix(0.012, 0.040, aGrain.x * aGrain.x) * uPixels / max(-view.z, 0.1);
  gl_PointSize = clamp(size, 1.5, 9.0);
  float fade = min(1.0, size * size / 2.25) * smoothstep(0.8, 4.0, -view.z) * smoothstep(32.0, 20.0, length(at - cameraPosition));
  float r = length(at);
  float warm = 26.0 / (r * r + 26.0);
  vLight = (vec3(1.0, 0.56, 0.25) * warm * 2.4 + vec3(0.42, 0.55, 0.68) * 0.13) * fade * smoothstep(9.0, 13.0, r);
}
`;

const DUST_FRAGMENT = /* glsl */ `
varying vec3 vLight;
${VEIL}
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  gl_FragColor = vec4(vLight * smoothstep(1.0, 0.0, d) * veil(), 0.0);
}
`;

/** Shapes and values every world shares. */
export function createShared(hole, textures) {
  const quad = new PlaneGeometry(2, 2);
  const shaft = new PlaneGeometry(1, 1, 1, 2);
  const strip = new PlaneGeometry(1, 1, 72, 1);

  const random = seededRandom(71);
  const motes = new BufferGeometry();
  const seeds = new Float32Array(MOTE_COUNT * 4);
  for (let n = 0; n < seeds.length; n++) seeds[n] = random();
  // Most ride one of three strands; the rest are spray.
  for (let n = 0; n < MOTE_COUNT; n++) if (n % 5) seeds[n * 4 + 1] = (n % 3) / 3 + random() * 0.05;
  motes.setAttribute('position', new BufferAttribute(new Float32Array(MOTE_COUNT * 3), 3));
  motes.setAttribute('aSeed', new BufferAttribute(seeds, 4));

  const orbit = new BufferGeometry();
  const back = new Float32Array(128);
  for (let n = 0; n < back.length; n++) back[n] = n / (back.length - 1);
  orbit.setAttribute('position', new BufferAttribute(new Float32Array(back.length * 3), 3));
  orbit.setAttribute('aBack', new BufferAttribute(back, 1));

  const geometries = { quad, shaft, strip, motes, orbit };
  return {
    ...geometries,
    // The same objects are used by every material, so one write per frame reaches them all.
    common: {
      ...textures.uniforms,
      uHole: { value: hole },
      uResolution: { value: new Vector2(1, 1) },
      uTime: { value: 0 },
      uPixels: { value: 1000 },
      uStill: { value: 0 },
      uFlicker: { value: 1 },
      uOctaves: { value: 6 },
    },
    dispose() {
      for (const geometry of Object.values(geometries)) geometry.dispose();
    },
  };
}

/** Meshes are placed by shader or by their parent, so three must not cull them by their raw bounds. */
function place(object, order) {
  object.frustumCulled = false;
  object.renderOrder = order;
  object.visible = false;
  return object;
}

const pick = (common, ...names) => Object.fromEntries(names.map((name) => [name, common[name]]));
const veil = (common) => pick(common, 'uHole', 'uResolution');

export function createAura(shared, own) {
  const { common } = shared;
  return place(new Mesh(shared.quad, light('aura', AURA_VERTEX, AURA_FRAGMENT, {
    ...veil(common),
    ...pick(common, 'uStill', 'uFlicker'),
    ...pick(own, 'uScale', 'uStatus', 'uPulse', 'uSpin', 'uBreath', 'uLine', 'uClose', 'uHover', 'uMarks'),
    uReach: { value: AURA_REACH.wide },
    uWorking: { value: STATUS_COLORS.working },
    uNeeds: { value: STATUS_COLORS.needs },
    uDone: { value: STATUS_COLORS.done },
    uError: { value: STATUS_COLORS.error },
  })), 3);
}

export function createBeacon(shared, own) {
  const { common } = shared;
  return place(new Mesh(shared.shaft, light('beacon', BEACON_VERTEX, BEACON_FRAGMENT, {
    ...veil(common),
    ...pick(common, 'uStill'),
    ...pick(own, 'uScale', 'uPulse', 'uMarks', 'uClose'),
    uTall: { value: 9 },
    uAmount: { value: 0 },
    uColor: { value: STATUS_COLORS.needs },
  })), 2);
}

export function createStream(shared, path) {
  const { common } = shared;
  const ends = { uPath: { value: path }, uFrom: { value: DISK }, uTo: { value: STATUS_COLORS.working }, uAmount: { value: 0 } };
  const motes = place(new Points(shared.motes, light('stream', STREAM_VERTEX, STREAM_FRAGMENT, {
    ...veil(common),
    ...pick(common, 'uPixels'),
    ...ends,
    uFlow: { value: 0 },
    uTwist: { value: 0 },
  })), 4);
  const ribbon = place(new Mesh(shared.strip, light('ribbon', RIBBON_VERTEX, RIBBON_FRAGMENT, {
    ...veil(common),
    ...pick(common, 'uNoise', 'uGrain', 'uSpeck', 'uDice'),
    ...ends,
    uWide: { value: 1.3 },
    uDrift: { value: 0 },
    uHead: { value: 0 },
    uComet: { value: 0 },
    uSense: { value: 1 },
  })), 2);
  ribbon.material.side = 2;
  return { motes, ribbon };
}

export function createOrbit(shared, { span, amount, dashes = 0 }) {
  return place(new Line(shared.orbit, light('orbit', ORBIT_VERTEX, ORBIT_FRAGMENT, {
    ...veil(shared.common),
    uMiddle: { value: new Vector3() },
    uOut: { value: new Vector3() },
    uAhead: { value: new Vector3() },
    uSpan: { value: span },
    uAmount: { value: amount },
    uDashes: { value: dashes },
    uColor: { value: new Color().copy(ICE) },
  })), 1);
}

export function createDust(shared, count = 1500) {
  const random = seededRandom(9);
  const geometry = new BufferGeometry();
  const at = new Float32Array(count * 3);
  const grain = new Float32Array(count * 4);
  for (let n = 0; n < at.length; n++) at[n] = (random() - 0.5) * 64;
  for (let n = 0; n < grain.length; n++) grain[n] = random();
  geometry.setAttribute('position', new BufferAttribute(at, 3));
  geometry.setAttribute('aGrain', new BufferAttribute(grain, 4));
  const dust = place(new Points(geometry, light('dust', DUST_VERTEX, DUST_FRAGMENT, {
    ...veil(shared.common),
    ...pick(shared.common, 'uPixels', 'uTime'),
  })), 1);
  dust.visible = true;
  return dust;
}
