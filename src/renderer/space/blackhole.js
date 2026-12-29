// The black hole and everything behind it. A fragment shader follows each pixel's light ray backwards through the
// curved space around the hole, so the far side of the disk and the stars bend around the shadow by themselves.
// Lengths are in Schwarzschild radii.
import {
  HalfFloatType,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix3,
  Matrix4,
  NoBlending,
  Quaternion,
  RepeatWrapping,
  ShaderMaterial,
  Vector3,
  Vector4,
  WebGLCubeRenderTarget,
  WebGLRenderTarget,
} from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { FULLSCREEN, HASH, NOISE } from './glsl.js';

export const DISK_OUTER = 11.5;
const STILL = 0.25; // pixels the picture may be behind when it is drawn a part at a time
/** The disk leans a little to one side: more alive than a level line. */
export const DISK_NORMAL = new Vector3(0.19, 1, 0.03).normalize();

// Pole of the dust band. It crosses the default view on a slant, behind the hole.
const BAND = 'vec3(0.52, 0.80, 0.10)';

// Tiling turbulence for the disk. u runs around the hole, v outwards.
const DISK_NOISE = /* glsl */ `
varying vec2 vUv;
${HASH}
float tile(vec2 p, ivec2 period, int seed) {
  vec2 i = floor(p), f = p - i;
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  ivec2 c = ivec2(i);
  float r[4];
  for (int n = 0; n < 4; n++) {
    ivec2 o = ivec2(n & 1, n >> 1);
    vec2 g = hash3(ivec3((c + o + period) % period, seed)).xy * 2.0 - 1.0;
    r[n] = dot(g, f - vec2(o));
  }
  return mix(mix(r[0], r[1], u.x), mix(r[2], r[3], u.x), u.y);
}
float turbulence(vec2 uv, ivec2 freq, int octaves, int seed) {
  float a = 0.5, s = 0.0;
  for (int n = 0; n < octaves; n++) {
    s += a * tile(uv * vec2(freq), freq, seed + n);
    freq *= 2;
    a *= 0.55;
  }
  return s;
}
void main() {
  vec2 bend = vec2(turbulence(vUv, ivec2(4, 6), 3, 31), turbulence(vUv, ivec2(5, 7), 3, 47));
  vec2 uv = vUv + bend * vec2(0.05, 0.014);
  gl_FragColor = vec4(
    turbulence(uv, ivec2(3, 11), 6, 1),
    turbulence(uv, ivec2(5, 52), 4, 11),
    turbulence(uv + bend * 0.06, ivec2(9, 14), 5, 21),
    turbulence(vUv, ivec2(2, 3), 4, 61)
  ) * 1.15 + 0.5;
}
`;

// The dust band and the faint glow between the stars, drawn once into a cube map.
const SKY = /* glsl */ `
varying vec2 vUv;
uniform int uFace;
float sq(float x) { return x * x; }
${NOISE}
vec3 faceDirection(vec2 st, int face) {
  if (face == 0) return vec3(1.0, -st.y, -st.x);
  if (face == 1) return vec3(-1.0, -st.y, st.x);
  if (face == 2) return vec3(st.x, 1.0, st.y);
  if (face == 3) return vec3(st.x, -1.0, -st.y);
  if (face == 4) return vec3(st.x, -st.y, 1.0);
  return vec3(-st.x, -st.y, -1.0);
}
void main() {
  vec3 d = normalize(faceDirection(vUv * 2.0 - 1.0, uFace));
  vec3 pole = normalize(${BAND});
  float lat = dot(d, pole);
  float warp = fbm(d * 1.7 + 3.0, 0.0, 5);
  float offset = lat + warp * 0.22;
  float band = exp(-offset * offset * 26.0);
  float wide = exp(-offset * offset * 5.0);
  float clouds = 0.5 + fbm(d * 3.1 + 11.0, 0.0, 7);
  float fine = 0.5 + fbm(d * 9.0 + warp * 2.0, 0.0, 6);
  float dust = smoothstep(0.02, 0.5, ridged(d * 2.3 + warp * 1.4 + 5.0, 0.0, 7) - 0.16) * exp(-offset * offset * 60.0);
  float glow = band * clouds * (0.45 + 0.9 * fine * fine);
  glow *= 1.0 - 0.88 * dust;
  // Warm towards the middle of the band, cool at its edges.
  vec3 tint = mix(vec3(0.36, 0.52, 0.72), vec3(1.0, 0.74, 0.5), smoothstep(0.1, 0.75, glow));
  vec3 color = vec3(0.00052, 0.00078, 0.0013);
  color += tint * glow * 0.092;
  color += vec3(0.3, 0.46, 0.62) * wide * clouds * 0.0095;
  // Two far-off patches, one cold and one ember.
  float cold = smoothstep(0.72, 1.0, dot(d, normalize(vec3(-0.72, 0.34, -0.6)))) * smoothstep(0.42, 0.95, clouds);
  float ember = smoothstep(0.8, 1.0, dot(d, normalize(vec3(0.66, -0.3, -0.69)))) * smoothstep(0.4, 0.95, fine);
  color += vec3(0.1, 0.34, 0.44) * cold * 0.014 + vec3(0.7, 0.26, 0.1) * ember * 0.011;
  gl_FragColor = vec4(color, 1.0);
}
`;

const RAYS = /* glsl */ `
varying vec2 vUv;
uniform mat4 uInverseProjection;
uniform mat4 uCameraWorld;
uniform vec3 uCamera;
uniform mat3 uToDisk;
uniform float uPixel;      // radians per pixel
uniform float uShear;      // seconds within one shear cycle, as a fraction
uniform float uShearSpan;  // how far the inner edge turns in one cycle
uniform float uTurn;       // slow turn of the whole pattern
uniform float uFlare;
uniform float uHover;
uniform float uStars;
uniform vec4 uCover;       // a ball in front of all this: where it is, and its radius squared
uniform int uFrame;
uniform int uSteps;
uniform float uStride;
uniform sampler2D uTurbulence;
uniform samplerCube uSky;
${HASH}

const float TAU = 6.2831853;
const vec3 BAND = normalize(${BAND});
const float EDGE = 2.598076;   // impact parameter where light is captured
const float REACH = 17.0;      // bending outside this radius is ignored, and fades out towards it
const float INNER = 2.75;
const float OUTER = ${DISK_OUTER.toFixed(2)};

/* 0 ember, 0.4 the brand amber, 0.75 the hot tone, 1 blue-white */
vec3 heat(float t) {
  vec3 c = mix(vec3(0.30, 0.050, 0.010), vec3(1.0, 0.40, 0.115), smoothstep(0.0, 0.42, t));
  c = mix(c, vec3(1.0, 0.73, 0.44), smoothstep(0.38, 0.74, t));
  return mix(c, vec3(0.93, 0.95, 1.0), smoothstep(0.74, 1.12, t));
}

/* Light and optical depth of the gas at a point of the disk plane, seen from eye. v is the ray's direction. */
vec4 gas(vec3 q, vec3 v, vec3 eye) {
  float rho = length(q.xz);
  float x = (rho - INNER) / (OUTER - INNER);
  if (x < -0.06 || x > 1.0) return vec4(0.0);
  vec2 out2 = q.xz / rho;

  // Inner gas laps the outer gas. Two copies of the pattern, each wound up for one cycle and then swapped while
  // the other is showing, keep the shear going forever without smearing it out.
  // Layers at different heights are out of step, which keeps the streaks alive when the disk is seen from its edge.
  float around = atan(q.z, q.x) / TAU + 0.16 * log(rho) - uTurn + q.y * 0.10;
  float out3 = rho * 0.092 + q.y * 0.085;
  float wind = pow(INNER / rho, 1.5) * uShearSpan;
  float a = uShear, b = fract(uShear + 0.5);
  float wb = abs(a * 2.0 - 1.0), wa = 1.0 - wb;
  float grazing = mix(1.0, 1.0 / max(abs(v.y), 0.14), abs(dot(normalize(v.xz + 1e-5), out2)));
  float level = log2(max(1.0, uPixel * length(q - eye) * grazing * 0.092 * 1024.0 * 0.6));
  vec4 na = textureLod(uTurbulence, vec2(around - wind * a, out3), level);
  vec4 nb = textureLod(uTurbulence, vec2(around - wind * b + 0.37, out3 + 0.53), level);
  vec4 n = (na * wa + nb * wb - 0.5) / sqrt(wa * wa + wb * wb) + 0.5;

  float streaks = n.r * 0.52 + n.g * 0.48;
  float body = smoothstep(0.24, 0.74, streaks);
  float lanes = smoothstep(0.62, 0.36, n.b) * smoothstep(0.05, 0.5, x);
  float rim = smoothstep(-0.06, 0.05, x);
  float fray = 1.0 - smoothstep(0.34, 0.98, x + (n.a - 0.5) * 0.5 + (n.r - 0.5) * 0.35);
  float depth = rim * fray * (0.10 + 1.5 * body * body) * (1.0 - 0.72 * lanes) * mix(1.5, 0.42, clamp(x, 0.0, 1.0));

  // Orbital speed of a circular orbit, and what it does to the light we receive. A gentler power than the true
  // one: the receding side stays readable.
  float speed = sqrt(0.5 / max(rho - 1.0, 0.6));
  float towards = dot(vec3(out2.y, 0.0, -out2.x), v);
  float shift = sqrt(max(1.0 - 1.5 / rho, 0.05)) / (1.0 + speed * towards);
  float beam = pow(shift, 2.4);
  float t = pow(INNER / rho, 0.9) * (0.26 + 0.56 * shift) + (n.g - 0.5) * 0.34 + (n.r - 0.5) * 0.20;
  float power = pow(INNER / rho, 2.0) * 5.4 + 0.24;
  return vec4(heat(clamp(t, 0.0, 1.2)) * power * beam * (0.16 + 1.5 * body * body), depth);
}

vec3 starColor(float t) {
  if (t < 0.30) return mix(vec3(1.0, 0.56, 0.30), vec3(1.0, 0.79, 0.58), t / 0.30);
  if (t < 0.65) return mix(vec3(1.0, 0.86, 0.72), vec3(1.0, 0.98, 0.95), (t - 0.30) / 0.35);
  return mix(vec3(0.90, 0.95, 1.0), vec3(0.58, 0.75, 1.0), (t - 0.65) / 0.35);
}

/* How the ray's direction changes from pixel to pixel. */
struct Lens { vec3 dx; vec3 dy; float xx; float xy; float yy; float det; float foot; float smear; float keep; };

/* One layer of stars: at most one in each cell of a grid on a cube around the camera. */
vec3 stars(vec3 d, float cells, float chance, float power, float spread, Lens l, int seed) {
  vec3 m = abs(d);
  int face; vec2 uv;
  if (m.x >= m.y && m.x >= m.z) { face = d.x > 0.0 ? 0 : 1; uv = d.yz / m.x; }
  else if (m.y >= m.z) { face = d.y > 0.0 ? 2 : 3; uv = d.xz / m.y; }
  else { face = d.z > 0.0 ? 4 : 5; uv = d.xy / m.z; }
  vec2 grid = (atan(uv) * 1.2732395 * 0.5 + 0.5) * cells;
  ivec2 cell = ivec2(floor(grid));
  vec3 one = hash3(ivec3(cell, face + seed * 8));
  if (one.z > chance) return vec3(0.0);
  vec3 two = hash3(ivec3(cell.yx, face + seed * 8 + 4096));
  vec2 at = tan((((vec2(cell) + 0.2 + 0.6 * one.xy) / cells) * 2.0 - 1.0) * 0.7853982);
  float side = (face & 1) == 0 ? 1.0 : -1.0;
  vec3 s = face < 2 ? vec3(side, at) : face < 4 ? vec3(at.x, side, at.y) : vec3(at, side);
  vec3 gap = d - normalize(s);
  // Distance in pixels. Stars are points, so bending moves them but keeps them round; only close to the hole are
  // they allowed to smear into arcs.
  vec2 rhs = vec2(dot(l.dx, gap), dot(l.dy, gap));
  vec2 px = vec2(l.yy * rhs.x - l.xy * rhs.y, l.xx * rhs.y - l.xy * rhs.x) / l.det;
  float d2 = mix(dot(px, px), dot(gap, gap) / (l.foot * l.foot), l.smear);
  float size = mix(0.66, 0.66 + spread, two.x * two.x);
  float bright = pow(two.x, 7.0) * power + power * 0.018;
  float shape = exp(-d2 / (size * size)) + 0.012 * two.x * exp(-sqrt(d2) / (size * 3.2));
  return starColor(two.y) * bright * shape;
}

vec3 background(vec3 d, Lens l, float gain) {
  vec3 color = textureLod(uSky, d, 0.0).rgb;
  float lat = dot(d, BAND);
  float crowd = 0.45 + 0.75 * exp(-lat * lat * 14.0);
  vec3 s = stars(d, 26.0, 0.36, 5.6, 0.95, l, 1);
  s += stars(d, 74.0, 0.55 * crowd, 1.5, 0.35, l, 2);
  s += stars(d, 200.0, 0.80 * crowd, 0.46, 0.0, l, 3);
  return color + s * gain * uStars;
}

Lens turned(Lens l) { l.dx = l.dx * uToDisk; l.dy = l.dy * uToDisk; return l; }

/* Half of what the hole does to a ray's direction at this distance. */
float bend(float r, float h2) {
  float r2 = r * r;
  return -0.75 * h2 * (1.0 - smoothstep(REACH * 0.55, REACH, r)) / (r2 * r2 * r);
}

void main() {
  vec4 far = uInverseProjection * vec4(vUv * 2.0 - 1.0, 1.0, 1.0);
  vec3 look = normalize((uCameraWorld * vec4(far.xyz, 0.0)).xyz);
  vec3 v = uToDisk * look;
  vec3 eye = uToDisk * uCamera;
  vec3 p = eye;
  float from = length(p);
  float ahead = -dot(p, v);
  vec3 h = cross(p, v);
  float h2 = dot(h, h);
  float b = sqrt(h2);
  float pixel = uPixel * from;

  vec3 light = vec3(0.0);
  float through = 1.0;
  bool caught = false;
  // Past the hole, the images of the disk pile up at the edge of the shadow. Ease them in over a pixel.
  float gate = smoothstep(EDGE, EDGE + pixel * 1.6, b);

  // Behind a world in the foreground there is nothing to work out.
  vec3 over = cross(uCover.xyz, look);
  bool hidden = dot(over, over) < uCover.w && dot(uCover.xyz, look) > 0.0;

  if (!hidden && b < REACH && (ahead > 0.0 || from < REACH)) {
    float half_ = sqrt(REACH * REACH - h2);
    p += v * max(ahead - half_, 0.0);
    // A different start for every pixel turns step edges into fine grain. Steps of the golden ratio spread the starts
    // of one pixel evenly over time, so a few pictures in a row already average out.
    float jitter = fract(hash3(ivec3(gl_FragCoord.xy, 0)).x + float(uFrame) * 0.618034);
    float r = length(p);
    vec3 pull = p * bend(r, h2);
    for (int n = 0; n < uSteps; n++) {
      float dt = uStride * r;
      float thick = 0.045 + 0.0135 * r;
      float height = abs(p.y);
      if (height < 1.6 && r < OUTER + 2.0) dt = min(dt, max(2.0 * uStride, height * 0.7));
      if (n == 0) dt *= 0.65 + 0.35 * jitter;

      vec3 p0 = p;
      // The pull at the end of a step is the pull at the start of the next one.
      v += pull * dt;
      p += v * dt;
      r = length(p);
      pull = p * bend(r, h2);
      v += pull * dt;

      float y0 = p0.y, y1 = p.y;
      if (min(abs(y0), abs(y1)) < thick * 2.6 || y0 * y1 < 0.0) {
        float t = y0 * y1 < 0.0 ? y0 / (y0 - y1) : (abs(y0) < abs(y1) ? 0.0 : 1.0);
        vec3 q = mix(p0, p, t);
        vec4 g = gas(q, normalize(v), eye);
        if (g.a > 0.0) {
          // Gas thins out as a Gaussian away from the plane; this is its exact amount along the step.
          float dy = y1 - y0;
          float len = length(p - p0);
          float column = abs(dy) < 1e-3 * thick
            ? len * exp(-(y0 * y0) / (thick * thick))
            : len / abs(dy) * thick * 0.8862 * abs(tanh(clamp(1.2 * y1 / thick, -8.0, 8.0)) - tanh(clamp(1.2 * y0 / thick, -8.0, 8.0)));
          float solid = (1.0 - exp(-column * g.a * 5.2)) * (dot(p, v) > 0.0 ? gate : 1.0);
          light += through * solid * g.rgb;
          through *= 1.0 - solid;
        }
      }
      if (r < 1.03) { caught = true; break; }
      if (through < 0.004) break;
      if (r > REACH && dot(p, v) > 0.0) break;
      if (n == uSteps - 1 && r < 5.0) caught = true;
    }
  }

  vec3 d = normalize(v);
  vec3 dx = dFdx(d), dy = dFdy(d);
  // Where bending squeezes the sky, widen and dim the stars so they do not sparkle.
  Lens l;
  l.dx = dx; l.dy = dy;
  l.xx = dot(dx, dx); l.xy = dot(dx, dy); l.yy = dot(dy, dy);
  l.det = max(l.xx * l.yy - l.xy * l.xy, uPixel * uPixel * uPixel * uPixel * 0.002);
  // One circle around the hole shows a single point of the sky all the way round. No star can be drawn there.
  l.keep = smoothstep(0.001, 0.012, 4.0 * l.det / max(sq(l.xx + l.yy), 1e-30));
  l.foot = clamp(sqrt(max(l.xx, l.yy)), uPixel, uPixel * 5.0);
  l.smear = smoothstep(9.0, 4.0, b) * 0.8;
  float shadow = ahead > 0.0 ? 1.0 - smoothstep(EDGE - pixel * 0.7, EDGE + pixel * 0.7, b) : 0.0;
  if (caught) shadow = 1.0;
  vec3 sky = !hidden && shadow < 1.0 && through > 0.002 ? background(d * uToDisk, turned(l), l.keep * uPixel / l.foot) : vec3(0.0);

  float out_ = max(b - EDGE, 0.0);
  float side = clamp(h.y / max(b, 1e-3), -1.0, 1.0);
  vec3 rim = vec3(0.0);
  if (ahead > 0.0) {
    // Light that circled the hole before leaving: a thin line hugging the shadow.
    float w = max(0.020, pixel * 0.75);
    float line = exp(-sq((b - EDGE - w) / w)) * min(1.0, 0.045 / w);
    float power = mix(0.55, 1.5, 0.5 + 0.5 * side) * (1.0 + uHover * 0.9 + uFlare * 1.6);
    rim = vec3(1.0, 0.80, 0.56) * (line * 5.5 + 0.22 * exp(-out_ * 7.0)) * power;
  }

  rim *= smoothstep(EDGE - pixel, EDGE + pixel * 0.6, b);
  vec3 color = light * (1.0 + uFlare * 0.8 + uHover * 0.12) + through * ((1.0 - shadow) * sky + rim);
  // Alpha: how much shows through the gas, negative inside the shadow.
  gl_FragColor = vec4(color, through * (shadow > 0.5 ? -1.0 : 1.0));
}
`;

const seen = new Vector3();

export class BlackHole {
  constructor(renderer, textures) {
    this.renderer = renderer;
    this.textures = textures;
    this.target = new WebGLRenderTarget(4, 4, { type: HalfFloatType, depthBuffer: false });
    this.target.texture.name = 'hole';
    this.turbulence = new WebGLRenderTarget(1024, 1024, {
      depthBuffer: false,
      wrapS: RepeatWrapping,
      wrapT: RepeatWrapping,
      minFilter: LinearMipmapLinearFilter,
      magFilter: LinearFilter,
      generateMipmaps: true,
    });
    this.sky = new WebGLCubeRenderTarget(768, { type: HalfFloatType, depthBuffer: false });
    this.pattern = 0;
    this.shear = 0;
    this.part = 0;
    this.stale = true; // the target holds nothing yet
    this.wasFacing = new Quaternion();
    // Four points on the rim of the disk, and where they were on screen in the last frame.
    const fromDisk = diskRotation().transpose();
    this.rim = [[1, 0], [0, 1], [-1, 0], [0, -1]].map(([x, z]) => ({ at: new Vector3(x, 0, z).multiplyScalar(DISK_OUTER).applyMatrix3(fromDisk), x: 0, y: 0 }));
    this.material = new ShaderMaterial({
      name: 'hole',
      vertexShader: FULLSCREEN,
      fragmentShader: RAYS,
      depthTest: false,
      depthWrite: false,
      blending: NoBlending,
      uniforms: {
        uInverseProjection: { value: new Matrix4() },
        uCameraWorld: { value: new Matrix4() },
        uCamera: { value: new Vector3() },
        uToDisk: { value: diskRotation() },
        uPixel: { value: 0.001 },
        uShear: { value: 0 },
        uShearSpan: { value: 1.5 },
        uTurn: { value: 0 },
        uFlare: { value: 0 },
        uHover: { value: 0 },
        uStars: { value: 1 },
        uCover: { value: new Vector4() },
        uFrame: { value: 0 },
        uSteps: { value: 150 },
        uStride: { value: 0.1 },
        uTurbulence: { value: this.turbulence.texture },
        uSky: { value: this.sky.texture },
      },
    });
    this.quad = new FullScreenQuad(this.material);
    this.bake();
  }

  /** Draws the textures that never change. Runs again when the graphics context comes back. */
  bake() {
    const { renderer } = this;
    const plain = { vertexShader: FULLSCREEN, depthTest: false, depthWrite: false, blending: NoBlending };
    const disk = new ShaderMaterial({ ...plain, name: 'disk-noise', fragmentShader: DISK_NOISE });
    const sky = new ShaderMaterial({ ...plain, name: 'sky', fragmentShader: SKY, uniforms: { uFace: { value: 0 }, ...this.textures.uniforms } });
    const quad = new FullScreenQuad(disk);
    renderer.setRenderTarget(this.turbulence);
    quad.render(renderer);
    quad.material = sky;
    for (let face = 0; face < 6; face++) {
      sky.uniforms.uFace.value = face;
      renderer.setRenderTarget(this.sky, face);
      quad.render(renderer);
    }
    renderer.setRenderTarget(null);
    disk.dispose();
    sky.dispose(); // the quad's geometry is three's own, shared by every pass
  }

  setSize(width, height) {
    this.target.setSize(Math.max(2, Math.round(width)), Math.max(2, Math.round(height)));
    this.stale = true;
  }

  /** speed is 1 normally and lower for people who ask for less motion. */
  update(dt, speed) {
    this.shear = (this.shear + (dt * speed) / 46) % 1;
    this.pattern = (this.pattern + (dt * speed) / 95) % 1;
    const { uniforms } = this.material;
    uniforms.uShear.value = this.shear;
    uniforms.uTurn.value = this.pattern;
  }

  /** How many pixels anything in here has moved on screen since the last frame, because the camera did. */
  drift(camera, pixel) {
    const same = Math.min(Math.abs(camera.quaternion.dot(this.wasFacing)), 1);
    let most = (2 * Math.acos(same)) / pixel; // the stars
    this.wasFacing.copy(camera.quaternion);
    for (const point of this.rim) {
      seen.copy(point.at).applyMatrix4(camera.matrixWorldInverse);
      const scale = 1 / (Math.max(-seen.z, 1) * pixel);
      most = Math.max(most, Math.hypot(seen.x * scale - point.x, seen.y * scale - point.y));
      point.x = seen.x * scale;
      point.y = seen.y * scale;
    }
    return most;
  }

  /**
   * parts: with 2, every frame draws only half of the picture, the top or the bottom, as long as the view hardly
   * moves. Everything in here is slow, so on a fast monitor that cannot be seen.
   * cover: a world in the foreground that hides what is behind it. still: hold the sampling grain in place.
   */
  render(camera, tanHalf, { parts = 1, cover = null, still = false } = {}) {
    const { target, renderer } = this;
    const { uniforms } = this.material;
    const pixel = (2 * tanHalf) / target.height;
    const whole = this.drift(camera, pixel) * parts > STILL || this.stale || parts < 2;
    this.part = whole ? 0 : (this.part + 1) % parts;
    this.stale = false;
    if (this.part === 0) uniforms.uFrame.value = still ? 7 : (uniforms.uFrame.value + 1) % 64;
    uniforms.uInverseProjection.value.copy(camera.projectionMatrixInverse);
    uniforms.uCameraWorld.value.copy(camera.matrixWorld);
    uniforms.uCamera.value.copy(camera.position);
    uniforms.uPixel.value = pixel;
    if (cover) {
      seen.copy(cover.position).sub(camera.position);
      uniforms.uCover.value.set(seen.x, seen.y, seen.z, (cover.radius * 0.97) ** 2);
    } else {
      uniforms.uCover.value.set(0, 0, 0, 0);
    }
    const from = Math.floor((target.height * this.part) / parts / 2) * 2; // even, for the shader's derivatives
    const to = this.part === parts - 1 ? target.height : Math.floor((target.height * (this.part + 1)) / parts / 2) * 2;
    target.scissorTest = !whole;
    target.scissor.set(0, from, target.width, to - from);
    renderer.setRenderTarget(target);
    this.quad.render(renderer);
  }

  dispose() {
    this.target.dispose();
    this.turbulence.dispose();
    this.sky.dispose();
    this.material.dispose();
    this.quad.dispose();
  }
}

/** Rotates the world so the disk's normal points up. */
function diskRotation() {
  const y = DISK_NORMAL;
  const x = new Vector3(1, 0, 0).addScaledVector(y, -y.x).normalize();
  const z = new Vector3().crossVectors(x, y);
  return new Matrix3().set(x.x, x.y, x.z, y.x, y.y, y.z, z.x, z.y, z.z);
}
