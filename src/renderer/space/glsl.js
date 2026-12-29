// Shader pieces shared by the scene.

export const HASH = /* glsl */ `
float sq(float x) { return x * x; }
uvec3 pcg3(uvec3 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return v;
}
vec3 hash3(ivec3 c) { return vec3(pcg3(uvec3(c))) * (1.0 / 4294967295.0); }
`;

/** Baked noise repeats after this many units. See textures.js. */
export const NOISE_CELLS = 8;

/** Smooth noise and random numbers from the baked textures. */
export const NOISE = /* glsl */ `
uniform sampler3D uNoise;
uniform sampler3D uGrain;
uniform sampler3D uSpeck;
uniform sampler3D uDice;
/* Four unrelated smooth noises, each about -0.8 to 0.8. */
vec4 noise4(vec3 p) { return textureLod(uNoise, p * ${(1 / NOISE_CELLS).toFixed(4)}, 0.0); }
float noise(vec3 p) { return textureLod(uGrain, p * ${(1 / NOISE_CELLS).toFixed(4)}, 0.0).x; }
/* The same, but where a pixel is an eighth of a cell or more the coarse copy will do. */
float noise(vec3 p, float px) { return px > 0.125 ? textureLod(uSpeck, p * ${(1 / NOISE_CELLS).toFixed(4)}, 0.0).x : noise(p); }
/* Three random numbers for a cell. */
vec3 dice(ivec3 c) { return texelFetch(uDice, c & 31, 0).xyz; }
/* px is the size of a pixel in units of p: octaves finer than that fade out instead of shimmering. */
float fbm(vec3 p, float px, int octaves) {
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 8; i++) {
    if (i >= octaves || px > 0.9) break;
    s += a * noise(p, px) * (1.0 - smoothstep(0.35, 0.9, px));
    p = p * 2.03 + vec3(17.1, 3.7, 9.2);
    px *= 2.03;
    a *= 0.5;
  }
  return s;
}
float ridged(vec3 p, float px, int octaves) {
  float a = 0.5, s = 0.0, w = 1.0;
  for (int i = 0; i < 8; i++) {
    if (i >= octaves || px > 0.9) break;
    float n = 1.0 - abs(noise(p, px)) * 2.2;
    n = n * n * w;
    s += a * n * (1.0 - smoothstep(0.35, 0.9, px));
    w = clamp(n * 1.6, 0.0, 1.0);
    p = p * 2.07 + vec3(7.3, 19.1, 4.6);
    px *= 2.07;
    a *= 0.5;
  }
  return s;
}
`;

/**
 * Bends the apparent place of anything beyond the hole (point-lens equation at half strength, so far worlds stay
 * round), and tells how far behind it the point is. camera.js has the same maths for labels and picking.
 */
export const LENS = /* glsl */ `
varying float vBehind;
vec3 lens(vec3 w) {
  vec3 rel = w - cameraPosition;
  float dl = length(cameraPosition);
  vec3 axis = -cameraPosition / dl;
  float ds = dot(rel, axis);
  vBehind = smoothstep(0.0, 3.0, ds - dl);
  if (ds <= dl) return w;
  vec3 off = rel - axis * ds;
  float len = max(length(off), 1e-4);
  float beta = len / ds;
  float ring = (ds - dl) / (dl * ds);
  float theta = 0.5 * (beta + sqrt(beta * beta + 4.0 * ring));
  return cameraPosition + axis * ds + off * (theta * ds / len);
}
`;

/** Lets the disk and the shadow cover what is behind them. uHole is the black hole pass. */
export const VEIL = /* glsl */ `
varying float vBehind;
uniform sampler2D uHole;
uniform vec2 uResolution;
vec4 holeHere() { return texture2D(uHole, gl_FragCoord.xy / uResolution); }
/* For additive light. */
float veil() { return vBehind <= 0.0 ? 1.0 : mix(1.0, clamp(holeHere().a, 0.0, 1.0), vBehind); }
`;

export const FULLSCREEN = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;
