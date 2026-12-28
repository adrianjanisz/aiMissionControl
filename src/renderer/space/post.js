// Glow, film response, vignette and grain. The scene renders in linear HDR; this turns it into a picture.
import {
  HalfFloatType,
  LinearFilter,
  NoBlending,
  NormalBlending,
  ShaderMaterial,
  Vector2,
  WebGLRenderTarget,
} from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { FULLSCREEN, HASH } from './glsl.js';

const LEVELS = 7;

// 13-tap downsample: wide enough that small bright things do not flicker as they move.
const DOWN = /* glsl */ `
varying vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uTexel;
uniform bool uFirst;
vec3 tap(float x, float y) { return texture2D(uSource, vUv + vec2(x, y) * uTexel).rgb; }
vec3 group(vec3 a, vec3 b, vec3 c, vec3 d) {
  vec3 mean = (a + b + c + d) * 0.25;
  return uFirst ? mean / (1.0 + max(mean.r, max(mean.g, mean.b)) * 0.25) : mean;
}
void main() {
  vec3 a = tap(-2.0, 2.0), b = tap(0.0, 2.0), c = tap(2.0, 2.0);
  vec3 d = tap(-2.0, 0.0), e = tap(0.0, 0.0), f = tap(2.0, 0.0);
  vec3 g = tap(-2.0, -2.0), h = tap(0.0, -2.0), i = tap(2.0, -2.0);
  vec3 j = tap(-1.0, 1.0), k = tap(1.0, 1.0), l = tap(-1.0, -1.0), m = tap(1.0, -1.0);
  vec3 sum = group(j, k, l, m) * 0.5;
  sum += (group(a, b, d, e) + group(b, c, e, f) + group(d, e, g, h) + group(e, f, h, i)) * 0.125;
  if (!(sum.r + sum.g + sum.b < 1e6)) sum = vec3(0.0);
  gl_FragColor = vec4(max(sum, 0.0), 1.0);
}
`;

const UP = /* glsl */ `
varying vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uTexel;
uniform float uMix;
vec3 tap(float x, float y) { return texture2D(uSource, vUv + vec2(x, y) * uTexel).rgb; }
void main() {
  vec3 sum = tap(0.0, 0.0) * 4.0;
  sum += (tap(-1.0, 0.0) + tap(1.0, 0.0) + tap(0.0, -1.0) + tap(0.0, 1.0)) * 2.0;
  sum += tap(-1.0, -1.0) + tap(1.0, -1.0) + tap(-1.0, 1.0) + tap(1.0, 1.0);
  gl_FragColor = vec4(sum / 16.0, uMix);
}
`;

const FINISH = /* glsl */ `
varying vec2 vUv;
uniform sampler2D uSource;
uniform sampler2D uGlow;
uniform vec2 uTexel;
uniform float uFrame;
uniform float uFade;
uniform float uAspect;
${HASH}
/* ACES fit by Stephen Hill. */
vec3 film(vec3 c) {
  c = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777) * c;
  c = (c * (c + 0.0245786) - 0.000090537) / (c * (0.983729 * c + 0.4329510) + 0.238081);
  c = mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602) * c;
  return clamp(c, 0.0, 1.0);
}
void main() {
  vec4 scene = texture2D(uSource, vUv);
  // Alpha is 0 inside the shadow: no glow may leak in there.
  float open = clamp(scene.a, 0.0, 1.0);
  vec3 color = scene.rgb + texture2D(uGlow, vUv).rgb * 0.19 * open;
  vec2 q = (vUv - 0.5) * vec2(min(uAspect, 1.9), 1.0);
  color *= 1.0 - 0.52 * smoothstep(0.32, 1.12, length(q));
  color = film(color * 1.05) * uFade;
  color = mix(color * 12.92, 1.055 * pow(max(color, 0.0), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, color));
  vec3 r = hash3(ivec3(gl_FragCoord.xy, int(uFrame)));
  float level = dot(color, vec3(0.3, 0.59, 0.11));
  float grain = (r.x + r.y - 1.0) * (0.0055 + 0.022 * sqrt(level) * (1.0 - level));
  color += (grain + (r.y + r.z - 1.0) / 255.0) * open;
  gl_FragColor = vec4(color, 1.0);
}
`;

export class Post {
  constructor(renderer) {
    this.renderer = renderer;
    this.scene = null;
    this.samples = 4;
    this.frame = 0;
    this.chain = Array.from({ length: LEVELS }, () => new WebGLRenderTarget(2, 2, {
      type: HalfFloatType,
      depthBuffer: false,
      minFilter: LinearFilter,
      magFilter: LinearFilter,
    }));
    const pass = (name, fragmentShader, uniforms, extra) =>
      new ShaderMaterial({ name, vertexShader: FULLSCREEN, fragmentShader, uniforms, depthTest: false, depthWrite: false, blending: NoBlending, ...extra });
    this.down = pass('glow-down', DOWN, { uSource: { value: null }, uTexel: { value: new Vector2() }, uFirst: { value: false } });
    this.up = pass('glow-up', UP, { uSource: { value: null }, uTexel: { value: new Vector2() }, uMix: { value: 0.62 } }, { blending: NormalBlending, transparent: true });
    this.finish = pass('finish', FINISH, {
      uSource: { value: null },
      uGlow: { value: this.chain[0].texture },
      uTexel: { value: new Vector2() },
      uFrame: { value: 0 },
      uFade: { value: 1 },
      uAspect: { value: 1 },
    });
    this.quad = new FullScreenQuad(this.down);
  }

  setSize(width, height, samples) {
    if (!this.scene || this.samples !== samples) {
      this.scene?.dispose();
      this.samples = samples;
      this.scene = new WebGLRenderTarget(width, height, { type: HalfFloatType, samples });
      this.finish.uniforms.uSource.value = this.scene.texture;
    }
    this.scene.setSize(width, height);
    this.finish.uniforms.uAspect.value = width / height;
    // The glow has a fixed size on screen whatever the pixel count, so start from a similar height every time.
    let scale = 2;
    while (height / scale > 760) scale *= 2;
    for (const target of this.chain) {
      target.setSize(Math.max(2, Math.round(width / scale)), Math.max(2, Math.round(height / scale)));
      scale *= 2;
    }
  }

  render(fade) {
    const { renderer, quad, chain, down, up, finish } = this;
    quad.material = down;
    let source = this.scene;
    for (let n = 0; n < LEVELS; n++) {
      down.uniforms.uSource.value = source.texture;
      down.uniforms.uTexel.value.set(1 / source.width, 1 / source.height);
      down.uniforms.uFirst.value = n === 0;
      renderer.setRenderTarget(chain[n]);
      quad.render(renderer);
      source = chain[n];
    }
    quad.material = up;
    for (let n = LEVELS - 1; n > 0; n--) {
      up.uniforms.uSource.value = chain[n].texture;
      up.uniforms.uTexel.value.set(1 / chain[n].width, 1 / chain[n].height);
      renderer.setRenderTarget(chain[n - 1]);
      quad.render(renderer);
    }
    this.frame = (this.frame + 1) % 1024;
    finish.uniforms.uFrame.value = this.frame;
    finish.uniforms.uFade.value = fade;
    quad.material = finish;
    renderer.setRenderTarget(null);
    quad.render(renderer);
  }

  dispose() {
    this.scene?.dispose();
    for (const target of this.chain) target.dispose();
    for (const material of [this.down, this.up, this.finish]) material.dispose();
    this.quad.dispose();
  }
}
