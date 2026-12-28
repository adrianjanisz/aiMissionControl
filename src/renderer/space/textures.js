// Random numbers and smooth noise as textures. Shaders that look noise up instead of working it out are far
// smaller, which on Windows is the difference between compiling in a blink and in seconds.
import {
  ClampToEdgeWrapping,
  Data3DTexture,
  HalfFloatType,
  LinearFilter,
  NearestFilter,
  NoBlending,
  RepeatWrapping,
  ShaderMaterial,
  WebGL3DRenderTarget,
} from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { FULLSCREEN, HASH, NOISE_CELLS } from './glsl.js';
import { seededRandom } from './palette.js';

const SIZE = 128;
const DICE = 32;

// Gradient noise that repeats every NOISE_CELLS units, four unrelated ones per texel.
const BAKE = /* glsl */ `
varying vec2 vUv;
uniform float uLayer;
${HASH}
void main() {
  vec3 p = vec3(vUv, uLayer) * ${NOISE_CELLS.toFixed(1)};
  vec3 i = floor(p), f = p - i;
  vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  vec4 sum = vec4(0.0);
  for (int n = 0; n < 8; n++) {
    ivec3 o = ivec3(n & 1, (n >> 1) & 1, n >> 2);
    ivec3 c = (ivec3(i) + o) % ${NOISE_CELLS};
    vec3 g = f - vec3(o);
    vec3 w = mix(1.0 - u, u, vec3(o));
    for (int k = 0; k < 4; k++) sum[k] += w.x * w.y * w.z * dot(hash3(c + ivec3(0, 0, 64 * k)) * 2.0 - 1.0, g);
  }
  gl_FragColor = sum;
}
`;

export class Textures {
  constructor(renderer) {
    this.renderer = renderer;
    this.noise = new WebGL3DRenderTarget(SIZE, SIZE, SIZE, { type: HalfFloatType, depthBuffer: false });
    const { texture } = this.noise;
    texture.wrapS = texture.wrapT = texture.wrapR = RepeatWrapping;
    texture.minFilter = texture.magFilter = LinearFilter;

    const random = seededRandom(4242);
    const bytes = new Uint8Array(DICE ** 3 * 4);
    for (let n = 0; n < bytes.length; n++) bytes[n] = random() * 256;
    this.dice = new Data3DTexture(bytes, DICE, DICE, DICE);
    this.dice.minFilter = this.dice.magFilter = NearestFilter;
    this.dice.wrapS = this.dice.wrapT = this.dice.wrapR = ClampToEdgeWrapping;
    this.dice.needsUpdate = true;

    this.uniforms = { uNoise: { value: texture }, uDice: { value: this.dice } };
    this.bake();
  }

  /** Runs again when the graphics context comes back. */
  bake() {
    const material = new ShaderMaterial({
      name: 'noise-bake',
      vertexShader: FULLSCREEN,
      fragmentShader: BAKE,
      uniforms: { uLayer: { value: 0 } },
      depthTest: false,
      depthWrite: false,
      blending: NoBlending,
    });
    const quad = new FullScreenQuad(material);
    for (let layer = 0; layer < SIZE; layer++) {
      material.uniforms.uLayer.value = (layer + 0.5) / SIZE;
      this.renderer.setRenderTarget(this.noise, layer);
      quad.render(this.renderer);
    }
    this.renderer.setRenderTarget(null);
    material.dispose(); // the quad's geometry is three's own, shared by every pass
  }

  dispose() {
    this.noise.dispose();
    this.dice.dispose();
  }
}
