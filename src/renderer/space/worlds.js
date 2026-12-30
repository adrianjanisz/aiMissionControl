// One world per agent: its planet, moons and status light, and how it is born and swallowed.
import {
  AdditiveBlending,
  Color,
  DoubleSide,
  Euler,
  Group,
  Matrix4,
  Mesh,
  RingGeometry,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
  Vector4,
} from 'three';
import { DISK_NORMAL } from './blackhole.js';
import { CameraRig } from './camera.js';
import { AURA_REACH, createAura, createBeacon, createOrbit, createShared, createStream } from './effects.js';
import { VIEW_PITCH } from './layout.js';
import { KIND_NAMES, STATUS_COLORS, describeWorld, hashString, seededRandom } from './palette.js';
import { AIR_FRAGMENT, AIR_VERTEX, PLANET_VERTEX, RING_FRAGMENT, RING_VERTEX, planetFragment, spotsFor } from './planet-shader.js';
import { Balls } from './shapes.js';

const BIRTH = 2.9;  // seconds
const FALL = 2.6;
const MOVE = 2.2;  // to another seat
const MOONS = 8;
const SHOW = 0.34; // least cosine between the light and the camera, seen from a world
const RING_INNER = 1.42;
const RING_OUTER = 2.45;

const clamp01 = (value) => Math.min(1, Math.max(0, value));
const smooth = (value) => { const t = clamp01(value); return t * t * (3 - 2 * t); };
const STATUSES = ['working', 'needs', 'done', 'error'];

// Scratch, so nothing is allocated while rendering.
const a = new Vector3();
const b = new Vector3();
const c = new Vector3();
const d = new Vector3();
const stretch = new Matrix4();
const scratch = new Euler();

const planetMaterial = (kind, uniforms) => new ShaderMaterial({
  name: `planet-${kind.toLowerCase()}`,
  vertexShader: PLANET_VERTEX,
  fragmentShader: planetFragment(kind),
  uniforms,
});

const airMaterial = (uniforms) => new ShaderMaterial({
  name: 'air',
  vertexShader: AIR_VERTEX,
  fragmentShader: AIR_FRAGMENT,
  transparent: true,
  depthWrite: false,
  blending: AdditiveBlending,
  premultipliedAlpha: true,
  uniforms,
});

const ringMaterial = (uniforms) => new ShaderMaterial({
  name: 'ring',
  vertexShader: RING_VERTEX,
  fragmentShader: RING_FRAGMENT,
  side: DoubleSide,
  transparent: true,
  depthWrite: false,
  premultipliedAlpha: true,
  uniforms,
});

/** Geometry, uniforms and materials shared by every world. */
export class WorldKit {
  constructor(hole, textures) {
    this.shared = createShared(hole, textures);
    this.textures = textures;
    this.balls = new Balls();
    this.shell = new SphereGeometry(1.32, 64, 40);
    this.ring = new RingGeometry(RING_INNER, RING_OUTER, 160, 1).rotateX(-Math.PI / 2);
    this.ready = new Set();
    this.samples = null;
    this.run = 0;
  }

  get common() {
    return this.shared.common;
  }

  /** True once everything a world of this kind is made of can be drawn without a hitch. */
  isReady(kind) {
    return this.ready.has(kind) && this.ready.has('MARKS');
  }

  /**
   * Compiles every shader in the background. A world waits in the hole until its own is done, so neither the first
   * picture nor a flight ever stalls. The materials are kept: without them three would throw the programs away with
   * the last world of a kind.
   */
  warm(renderer, camera, target) {
    this.ready.clear();
    const run = ++this.run;
    if (!this.samples) {
      this.samples = new Map();
      for (const kind of [...KIND_NAMES, 'ROCK']) this.samples.set(kind, new Group().add(new Mesh(this.shell, planetMaterial(kind, {}))));
      const { motes, ribbon } = createStream(this.shared, []);
      this.samples.set('MARKS', new Group().add(
        new Mesh(this.shell, airMaterial({})),
        new Mesh(this.ring, ringMaterial({})),
        createAura(this.shared, {}),
        createBeacon(this.shared, {}),
        createOrbit(this.shared, { span: 1, amount: 0 }),
        motes,
        ribbon,
      ));
    }
    const before = renderer.getRenderTarget();
    renderer.setRenderTarget(target);
    for (const [key, group] of this.samples) {
      renderer.compileAsync(group, camera).then(() => { if (run === this.run) this.ready.add(key); });
    }
    renderer.setRenderTarget(before);
  }

  dispose() {
    this.run++;
    for (const group of this.samples?.values() ?? []) for (const sample of group.children) sample.material.dispose();
    for (const shape of [this.balls, this.shell, this.ring]) shape.dispose();
    this.shared.dispose();
  }
}

/** One of an agent's helpers, or a command it left running. */
class Moon {
  constructor(world, helper, index) {
    const { kit } = world;
    const random = seededRandom(hashString(`${world.id}/${helper.id}`));
    this.id = helper.id;
    this.helper = helper;
    this.world = world;
    this.leaving = false;
    this.size = 0;
    this.radius = 0; // as it is drawn
    this.hover = 0;
    this.hoverGoal = 0;
    this.mark = null; // brackets around it, from the first time it is pointed at
    this.full = world.radius * (0.125 + 0.07 * random());
    // Each takes the next lane out, clear of a ring if there is one.
    const start = world.recipe.kind === 'RINGED' ? 2.75 : 1.95;
    this.lane = world.radius * (start + (index % 4) * 0.42 + random() * 0.08);
    this.angle = random() * Math.PI * 2 + index * 2.4;
    this.pace = 0.34 / Math.sqrt(this.lane / world.radius / 2);
    const lean = 0.42 + (random() - 0.5) * 0.35, twist = random() * 0.9 - 0.45;
    this.normal = new Vector3(Math.sin(twist) * lean, 1, Math.cos(twist) * lean * 0.8).normalize();
    this.out = new Vector3(1, 0, 0).addScaledVector(this.normal, -this.normal.x).normalize();
    this.ahead = new Vector3().crossVectors(this.normal, this.out);
    const grey = random();
    this.mesh = new Mesh(kit.balls.pick(0), world.surface('ROCK', {
      uColors: { value: [new Color('#4d4a48').lerp(new Color('#5b4636'), grey), new Color('#a7a29a').lerp(new Color('#b08e6c'), grey), new Color('#e9e6df'), new Color('#777777')] },
      uSeed: { value: new Vector3(random() * 40, random() * 40, random() * 40) },
      uAirAmount: { value: 0 },
      uFine: { value: 0.05 },
      uPower: { value: 0 },
      uBroken: { value: 0 },
    }));
    this.mesh.frustumCulled = false;
    this.position = this.mesh.position;
    // A command's line is dashed, a helper's is whole.
    this.path = createOrbit(kit.shared, { span: 2.1, amount: 0, dashes: helper.kind === 'command' ? 26 : 0 });
    this.path.visible = true;
    world.root.add(this.mesh, this.path);
  }

  /** The same brackets a planet gets. */
  addMark() {
    this.own = {};
    for (const name of ['uScale', 'uPulse', 'uSpin', 'uBreath', 'uLine', 'uClose', 'uHover']) this.own[name] = { value: 0 };
    this.own.uStatus = { value: new Vector4(0, 0, 0, 0) };
    this.own.uMarks = { value: 1 };
    this.mark = createAura(this.world.kit.shared, this.own);
    this.mark.material.uniforms.uReach.value = AURA_REACH.hover;
    this.world.root.add(this.mark);
  }

  /** unit: world units in a pixel at this distance. */
  showMark(unit) {
    if (!this.mark && this.hover > 0.01) this.addMark();
    if (!this.mark) return;
    const { mark, own } = this;
    mark.visible = this.hover > 0.01 && this.mesh.visible;
    mark.position.copy(this.position);
    own.uScale.value = Math.max(this.radius, unit * 6);
    own.uLine.value = unit / own.uScale.value;
    own.uHover.value = this.hover;
  }

  update(dt, world, shown) {
    const goal = this.leaving ? 0 : 1;
    this.size += (goal - this.size) * (1 - Math.exp(-dt * 2.4));
    this.hover += ((this.leaving ? 0 : this.hoverGoal) - this.hover) * (1 - Math.exp(-dt * 12));
    this.angle += this.pace * dt * world.calmPace * (1 - this.hover); // it waits to be clicked
    const size = this.size * shown;
    // Spirals out from the planet when it appears, and back when it leaves.
    const lane = this.lane * (0.5 + 0.5 * this.size) * shown;
    const { mesh, path } = this;
    c.copy(this.out).multiplyScalar(Math.cos(this.angle) * lane).addScaledVector(this.ahead, Math.sin(this.angle) * lane);
    mesh.position.copy(world.position).add(c);
    this.radius = Math.max(this.full * size * (1 + 0.2 * this.hover), 1e-4);
    mesh.scale.setScalar(this.radius);
    mesh.rotation.y = this.angle;
    mesh.visible = size > 0.02 && world.kit.ready.has('ROCK');
    const fine = world.fine / Math.max(this.full / world.radius, 0.05);
    mesh.material.uniforms.uFine.value = fine;
    world.shape(mesh, 1 / fine, world.bent);
    const { uniforms } = path.material;
    uniforms.uMiddle.value.copy(world.position);
    uniforms.uOut.value.copy(c);
    uniforms.uAhead.value.crossVectors(this.normal, c);
    uniforms.uAmount.value = (0.34 * world.dim + 0.5 * this.hover) * size;
    this.showMark(world.fine * world.radius);
    return this.leaving && this.size < 0.02;
  }

  dispose() {
    for (const object of [this.mesh, this.path, this.mark]) {
      if (!object) continue;
      this.world.root.remove(object);
      object.material.dispose();
    }
  }
}

export class World {
  /** born: fling it out of the hole instead of simply being there. */
  constructor(kit, root, agent, system, seat, born) {
    this.kit = kit;
    this.root = root;
    this.id = agent.id;
    this.system = system;
    this.seat = seat;
    this.recipe = describeWorld(agent.id);
    this.radius = this.size;
    this.ringed = this.recipe.kind === 'RINGED';
    this.home = system.reach(seat, 0, new Vector3()).add(system.home); // where the map leaves room for it
    this.position = this.home.clone();
    this.rest = this.home.clone(); // where it is, or will be once it has arrived: what the camera aims at
    this.shift = new Vector3(); // what is left of the way here from its last seat
    this.moved = MOVE;
    this.leaving = false;
    this.age = born ? 0 : BIRTH;
    this.fade = born ? 1 : 0; // worlds present at the start fade in
    this.fallen = 0;
    this.dim = 1;
    this.dimGoal = 1;
    this.hover = 0;
    this.hoverGoal = 0;
    this.fine = 0.02;
    this.bent = false; // the hole bends the light from it
    this.calmPace = 1;
    this.time = this.recipe.phase * 40;
    this.status = 'idle';
    this.mix = new Vector4();
    this.moons = [];

    this.heading = new Vector3();
    this.light = new Vector3(0, 1, 0);
    this.path = [new Vector3(), new Vector3(), new Vector3(), new Vector3()];

    const { recipe } = this;
    this.own = {
      uColors: { value: recipe.colors },
      uAir: { value: recipe.airColor },
      uAirAmount: { value: recipe.air },
      uSeed: { value: recipe.seed },
      uVariant: { value: recipe.variant },
      uLight: { value: this.light },
      uFine: { value: 0.02 },
      uBroken: { value: 0 },
      uHeat: { value: 0 },
      uPower: { value: 0 },
      uDim: { value: 0 },
      uScale: { value: this.radius },
      uStatus: { value: this.mix },
      uPulse: { value: 0 },
      uSpin: { value: recipe.phase },
      uBreath: { value: 0 },
      uLine: { value: 0.02 },
      uHover: { value: 0 },
      uClose: { value: 0 },
      uMarks: { value: 0 },
    };

    // body carries the stretch; tilt and spin sit inside it.
    this.body = new Group();
    this.body.matrixAutoUpdate = false;
    this.axis = new Group();
    this.axis.rotation.set(recipe.lean, 0, recipe.tilt);
    if (this.ringed) this.openRing();
    this.planet = new Mesh(kit.balls.pick(0), this.surface(recipe.kind, {}));
    this.axis.add(this.planet);
    this.air = new Mesh(kit.shell, airMaterial({
      ...this.holeUniforms(),
      uAir: this.own.uAir,
      uAirAmount: this.own.uAirAmount,
      uLight: this.own.uLight,
      uPower: this.own.uPower,
      uPowerColor: { value: STATUS_COLORS.working },
      uDim: this.own.uDim,
    }));
    this.air.renderOrder = 2;
    this.body.add(this.axis, this.air);
    if (this.ringed) this.addRing();
    for (const mesh of [this.planet, this.air]) mesh.frustumCulled = false;

    this.aura = createAura(kit.shared, this.own);
    this.beacon = createBeacon(kit.shared, this.own);
    this.anchor = new Group(); // follows the world without its stretch
    this.anchor.add(this.aura, this.beacon);
    this.orbit = createOrbit(kit.shared, { span: 1.15, amount: 0.16 });
    this.orbit.visible = true;
    const { motes, ribbon } = createStream(kit.shared, this.path);
    this.motes = motes;
    this.ribbon = ribbon;
    root.add(this.body, this.anchor, this.orbit, motes, ribbon);
  }

  /** Its radius when it has settled. Those that circle another are smaller. */
  get size() {
    return this.seat === 0 ? this.recipe.radius : Math.max(this.recipe.radius * 0.72, 0.85);
  }

  /** Goes to another seat, or another system. */
  sit(system, seat) {
    this.system = system;
    this.seat = seat;
    system.reach(seat, 0, this.home).add(system.home);
    this.shift.copy(this.rest).sub(this.home);
    this.moved = 0;
  }

  /** Room it needs on screen, in world units. */
  get extent() {
    return this.radius * (this.ringed ? 2.2 : 1.5);
  }

  /** Its size for framing: a ring counts, but not all of it. */
  get frameRadius() {
    return this.radius * (this.ringed ? 1.5 : 1);
  }

  /** Where the label may start, in planet radii. */
  get labelReach() {
    if (this.ringed) return 1.75;
    return this.status === 'idle' ? 1.2 : 1.56;
  }

  /** 0 inside the hole, 1 once it has arrived. */
  get arrived() {
    return this.leaving ? 1 - clamp01(this.fallen / FALL) : clamp01(this.age / BIRTH);
  }

  get gone() {
    return this.leaving && this.fallen >= FALL;
  }

  /** A whole ball between the camera and the hole: nothing shows through it, and nothing bends it. */
  get solid() {
    return this.body.visible && !this.bent && !this.leaving && this.age >= BIRTH;
  }

  holeUniforms() {
    const { uHole, uResolution } = this.kit.common;
    return { uHole, uResolution };
  }

  surface(kind, extra) {
    const { common, textures } = this.kit;
    const { own } = this;
    return planetMaterial(kind, {
      uCap: { value: 1 },
      uSpots: { value: spotsFor(kind, own.uSeed.value, (...cell) => textures.roll(...cell)) },
      ...this.holeUniforms(),
      uNoise: common.uNoise,
      uGrain: common.uGrain,
      uSpeck: common.uSpeck,
      uDice: common.uDice,
      uTime: common.uTime,
      uOctaves: common.uOctaves,
      uFlicker: common.uFlicker,
      uColors: own.uColors,
      uAir: own.uAir,
      uAirAmount: own.uAirAmount,
      uLight: own.uLight,
      uSeed: own.uSeed,
      uVariant: own.uVariant,
      uFine: own.uFine,
      uBroken: own.uBroken,
      uBrokenColor: { value: STATUS_COLORS.error },
      uHeat: own.uHeat,
      uPower: own.uPower,
      uPowerColor: { value: STATUS_COLORS.working },
      uDim: own.uDim,
      ...(this.ringUniforms ?? (kind === 'RINGED' ? this.makeRingUniforms() : {})),
      ...extra,
    });
  }

  makeRingUniforms() {
    const normal = new Vector3(0, 1, 0).applyEuler(this.axis.rotation);
    this.ringUniforms = {
      uRing: { value: new Vector4(RING_INNER, RING_OUTER, this.recipe.variant * 50, 0.92) },
      uRingNormal: { value: normal },
      uCenter: { value: this.position },
      uScale: this.own.uScale,
    };
    return this.ringUniforms;
  }

  /** Tilts the axis so the ring shows its face both on the map and up close. */
  openRing() {
    const random = seededRandom(hashString(this.id) ^ 0x5bd1);
    a.set(0, Math.sin(VIEW_PITCH), Math.cos(VIEW_PITCH)).multiplyScalar(68).sub(this.home).normalize();
    CameraRig.outward(this.home, b);
    let best = Infinity;
    for (let n = 0; n < 60; n++) {
      const lean = (random() - 0.5) * 1.5, tilt = (random() - 0.5) * 1.1;
      c.set(0, 1, 0).applyEuler(scratch.set(lean, 0, tilt));
      const miss = Math.max(Math.abs(Math.abs(c.dot(a)) - 0.36), Math.abs(Math.abs(c.dot(b)) - 0.36));
      if (miss < best) { best = miss; this.axis.rotation.copy(scratch); }
    }
  }

  addRing() {
    const { own } = this;
    this.ring = new Mesh(this.kit.ring, ringMaterial({
      ...this.holeUniforms(),
      ...this.ringUniforms,
      uNoise: this.kit.common.uNoise,
      uGrain: this.kit.common.uGrain,
      uSpeck: this.kit.common.uSpeck,
      uDice: this.kit.common.uDice,
      uColors: own.uColors,
      uLight: own.uLight,
      uFine: own.uFine,
      uDim: own.uDim,
      uHeat: own.uHeat,
    }));
    this.ring.renderOrder = 1;
    this.ring.frustumCulled = false;
    this.axis.add(this.ring);
  }

  setAgent(agent) {
    this.status = agent.status;
    this.setHelpers(agent.helpers);
  }

  setHelpers(helpers = []) {
    for (const moon of this.moons) moon.leaving = true;
    for (let n = 0; n < helpers.length && n < MOONS; n++) {
      let moon = null;
      for (const other of this.moons) if (other.id === helpers[n].id) moon = other;
      if (moon) {
        moon.leaving = false;
        moon.helper = helpers[n];
      } else if (this.moons.length < MOONS * 2) this.moons.push(new Moon(this, helpers[n], n));
    }
  }

  leave() {
    if (this.leaving) return;
    this.leaving = true;
    // Taken back before it had fully arrived: fall from where it is.
    this.fallen = (1 - clamp01(this.age / BIRTH)) * FALL * 0.8;
    for (const moon of this.moons) moon.leaving = true;
  }

  /** time: seconds. pixel: radians per pixel. calm: prefers-reduced-motion. */
  update(dt, time, eye, pixel, calm) {
    const { own, recipe } = this;
    const ready = this.kit.isReady(recipe.kind);
    this.body.visible = this.anchor.visible = ready;
    if (!ready && !this.leaving) dt = 0; // its clock starts when it can be drawn
    this.time += dt;
    this.calmPace = calm ? 0.25 : 1;
    if (this.leaving) this.fallen += dt;
    else if (this.age < BIRTH) this.age += dt;
    if (calm && this.leaving) this.fallen += dt * 4;
    if (calm && this.age < BIRTH) this.age = BIRTH;
    this.fade = Math.min(1, this.fade + dt / 1.1);

    // One that circles another swings to and fro on its way, so it stays where you know it.
    const { system, seat } = this;
    system.reach(seat, calm ? 0 : Math.sin(time * 0.06 * recipe.drift + recipe.phase) * 0.09, a, this.heading).add(system.rest);
    if (this.moved < MOVE) {
      this.moved += dt;
      a.addScaledVector(this.shift, 1 - smooth(this.moved / MOVE));
    }
    this.radius += (this.size - this.radius) * (1 - Math.exp(-dt * 2.4));
    this.rest.copy(a);
    this.buildPath(a);

    let long = 1, size = 1, heat = 0;
    if (this.leaving) {
      // Slow to let go, then pulled in ever faster and drawn out thin.
      const t = clamp01(this.fallen / FALL);
      const back = 1 - t * t * t;
      this.pointOn(back, this.position);
      this.headingOn(back, b);
      long = 1 + 5.5 * smooth((t - 0.45) / 0.5);
      size = 1 - 0.72 * smooth((t - 0.55) / 0.45);
      heat = smooth((t - 0.55) / 0.4);
      if (calm) { size = 1 - smooth(t); long = 1; heat = 0; this.position.copy(a); }
    } else if (this.age < BIRTH) {
      const t = this.age / BIRTH;
      const along = 1 - Math.pow(1 - t, 3.2);
      this.pointOn(along, this.position);
      this.headingOn(along, b);
      long = 1 + 4.2 * Math.pow(1 - t, 2.4);
      size = 0.45 + 0.55 * smooth(t * 1.3);
      heat = 1 - smooth((t - 0.12) / 0.78);
    } else {
      this.position.copy(a);
      b.set(1, 0, 0);
    }

    // Stretch along b, thinner across it.
    const scale = this.radius * size;
    const thin = scale / Math.sqrt(long);
    const more = scale * long - thin;
    stretch.set(
      thin + more * b.x * b.x, more * b.x * b.y, more * b.x * b.z, this.position.x,
      more * b.y * b.x, thin + more * b.y * b.y, more * b.y * b.z, this.position.y,
      more * b.z * b.x, more * b.z * b.y, thin + more * b.z * b.z, this.position.z,
      0, 0, 0, 1,
    );
    this.body.matrix.copy(stretch);
    this.body.matrixWorldNeedsUpdate = true;
    this.anchor.position.copy(this.position);
    this.planet.rotation.y = recipe.phase + this.time * recipe.spin * this.calmPace;

    // Lit from the hole, but never less than two thirds of the face we see: where the hole is behind a world the
    // light is brought round towards the camera, as a film crew would.
    a.copy(this.position).negate().normalize();
    b.copy(eye).sub(this.position);
    const distance = b.length();
    b.multiplyScalar(1 / Math.max(distance, 1e-4));
    const facing = a.dot(b);
    const over = facing - SHOW;
    const shown = SHOW + 0.5 * (over + Math.sqrt(over * over + 0.06));
    a.y += 0.45;
    a.addScaledVector(b, -a.dot(b)).normalize();
    this.light.copy(b).multiplyScalar(shown).addScaledVector(a, Math.sqrt(Math.max(1 - shown * shown, 0))).normalize();

    this.fine = (pixel * distance) / this.radius;
    own.uFine.value = this.fine;
    own.uLine.value = this.fine;
    own.uHeat.value = heat;
    own.uScale.value = Math.max(scale, 1e-3);
    this.dim += (this.dimGoal - this.dim) * (1 - Math.exp(-dt * 3));
    this.hover += (this.hoverGoal - this.hover) * (1 - Math.exp(-dt * 12));
    own.uHover.value = this.hover;
    own.uDim.value = this.fade;
    const close = smooth((1 / this.fine - 80) / 130);
    own.uClose.value = close;
    own.uMarks.value = this.fade * (0.25 + 0.75 * this.dim);

    // Beyond the hole the view is bent, moons and all.
    this.bent = -this.position.dot(eye) / eye.length() > -this.radius * (long + 3.5);
    this.shape(this.planet, long / this.fine, this.bent);

    this.updateStatus(dt, calm);
    for (let n = this.moons.length - 1; n >= 0; n--) {
      if (this.moons[n].update(dt, this, this.leaving ? 1 - smooth(this.fallen * 1.5) : smooth(this.arrived * 2 - 1) * this.fade)) {
        this.moons[n].dispose();
        this.moons.splice(n, 1);
      }
    }
  }

  /** Gives a ball as many points as it needs at this size on screen, in pixels. */
  shape(mesh, radius, bent) {
    mesh.geometry = this.kit.balls.pick(radius, bent);
    mesh.material.uniforms.uCap.value = bent ? 0 : 1;
  }

  updateStatus(dt, calm) {
    const { own, mix } = this;
    const ease = 1 - Math.exp(-dt * 3.2);
    const settled = this.leaving ? 0 : smooth((this.arrived - 0.72) / 0.28);
    for (let n = 0; n < 4; n++) {
      const goal = this.status === STATUSES[n] ? settled : 0;
      const value = mix.getComponent(n);
      mix.setComponent(n, Math.abs(goal - value) < 0.002 ? goal : value + (goal - value) * ease);
    }
    const { x: working, y: needs, w: error } = mix;
    const breath = calm ? 0.5 : 0.5 + 0.5 * Math.sin(this.time * 2.1);
    own.uBreath.value = breath;
    own.uPulse.value = (this.time * 0.34) % 1;
    own.uSpin.value = (this.time * (calm ? 0.12 : 1.15)) % (Math.PI * 2);
    own.uPower.value = working * (0.34 + 0.42 * breath) * this.fade * (1 - 0.72 * own.uClose.value);
    own.uBroken.value = error;
    this.aura.visible = mix.x + mix.y + mix.z + mix.w + this.hover > 0.002;
    this.aura.material.uniforms.uReach.value = needs + mix.z > 0 ? AURA_REACH.wide : working + error > 0 ? AURA_REACH.near : AURA_REACH.hover;
    this.beacon.visible = needs > 0.002;
    this.beacon.material.uniforms.uAmount.value = needs * this.fade;

    const flowing = working * this.fade * (0.45 + 0.55 * this.dim);
    this.motes.visible = flowing > 0.004;
    const stream = this.motes.material.uniforms;
    stream.uAmount.value = flowing;
    stream.uFlow.value = (stream.uFlow.value + dt * (calm ? 0.012 : 0.105)) % 4;
    stream.uTwist.value = (stream.uTwist.value - dt * (calm ? 0.05 : 0.5)) % (Math.PI * 2);

    const comet = calm ? 0 : this.leaving ? smooth((this.fallen / FALL) * 2 - 0.7) * 0.8 : this.age < BIRTH ? 1 - smooth((this.age / BIRTH - 0.45) / 0.5) : 0;
    this.ribbon.visible = flowing > 0.004 || comet > 0.004;
    const ribbon = this.ribbon.material.uniforms;
    ribbon.uAmount.value = flowing;
    ribbon.uDrift.value = (ribbon.uDrift.value + dt * (calm ? 0.1 : 1.1)) % 1000;
    ribbon.uComet.value = comet;
    ribbon.uSense.value = this.leaving ? -1 : 1;
    ribbon.uHead.value = this.leaving ? 1 - Math.pow(clamp01(this.fallen / FALL), 3) : 1 - Math.pow(1 - clamp01(this.age / BIRTH), 3.2);

    const orbit = this.orbit.material.uniforms;
    a.copy(this.position);
    // The middle one trails a line around the hole, the others one around the middle.
    const inner = this.seat === 0;
    if (inner) d.crossVectors(this.system.normal, a);
    else { a.sub(this.system.rest); d.copy(this.heading); }
    orbit.uMiddle.value.copy(this.position).sub(a);
    orbit.uOut.value.copy(a);
    orbit.uAhead.value.copy(d);
    orbit.uSpan.value = inner ? 1.15 : 5.6;
    orbit.uAmount.value = (inner ? 0.17 : 0.42) * this.fade * (1 - 0.85 * own.uClose.value) * (0.4 + 0.6 * this.dim)
      * smooth(this.arrived * 3 - 2) * smooth((this.moved / MOVE) * 3 - 2);
  }

  /** A curve from the inner disk, swept along by its turning, out to a world at end. */
  buildPath(end) {
    const [p0, p1, p2, p3] = this.path;
    const far = end.length();
    // The point of the disk plane nearest the world's direction, then back against the turn.
    c.copy(end).addScaledVector(DISK_NORMAL, -end.dot(DISK_NORMAL)).normalize();
    const turn = this.system.slot + this.seat;
    const start = turn % 2 ? 1.15 : 1.4;
    p0.copy(c).applyAxisAngle(DISK_NORMAL, start).multiplyScalar(3.4);
    p1.copy(c).applyAxisAngle(DISK_NORMAL, start * 0.55).multiplyScalar(far * 0.55).addScaledVector(DISK_NORMAL, 0.6);
    p2.copy(end).multiplyScalar(0.74).addScaledVector(DISK_NORMAL, turn % 3 ? 1.6 : -1.4);
    p3.copy(end);
  }

  pointOn(t, out) {
    const [p0, p1, p2, p3] = this.path;
    const s = 1 - t;
    return out.set(0, 0, 0)
      .addScaledVector(p0, s * s * s)
      .addScaledVector(p1, 3 * s * s * t)
      .addScaledVector(p2, 3 * s * t * t)
      .addScaledVector(p3, t * t * t);
  }

  headingOn(t, out) {
    const [p0, p1, p2, p3] = this.path;
    const s = 1 - t;
    return out.set(0, 0, 0)
      .addScaledVector(p0, -s * s)
      .addScaledVector(p1, s * s - 2 * s * t)
      .addScaledVector(p2, 2 * s * t - t * t)
      .addScaledVector(p3, t * t)
      .normalize();
  }

  dispose() {
    for (const moon of this.moons) moon.dispose();
    this.moons.length = 0;
    this.root.remove(this.body, this.anchor, this.orbit, this.motes, this.ribbon);
    for (const object of [this.planet, this.air, this.ring, this.aura, this.beacon, this.orbit, this.motes, this.ribbon]) object?.material.dispose();
  }
}
