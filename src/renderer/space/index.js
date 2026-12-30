// The star map: every agent is a world around one black hole. See docs/CONTRACT.md for the API.
import {
  LinearSRGBColorSpace,
  Mesh,
  NoToneMapping,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import { BlackHole } from './blackhole.js';
import { CameraRig, TAN_HALF, lensPoint } from './camera.js';
import { createDust } from './effects.js';
import { FULLSCREEN } from './glsl.js';
import { Labels } from './labels.js';
import { isCovered, pickAt } from './pick.js';
import { Post } from './post.js';
import { Quality, fitPixels } from './quality.js';
import { System, folderKey } from './systems.js';
import { Textures } from './textures.js';
import { World, WorldKit } from './worlds.js';

const CLICK_SLOP = 6;      // pixels a press may wander and still be a click
const HOLE_REACH = 5.2;    // clickable radius of the hole, in world units
const NAP = 34;            // ms between two pictures while resting, besides the wait for the display: about 24 a second
const WRAP = 2400 * Math.PI; // shader clock restarts here, where the slow waves line up

const BACKDROP = /* glsl */ `
varying vec2 vUv;
uniform sampler2D uHole;
void main() {
  vec4 hole = texture2D(uHole, vUv);
  // Alpha 0 marks the bare shadow for post.js.
  gl_FragColor = vec4(hole.rgb, hole.a < 0.0 ? 1.0 + hole.a : 1.0);
}
`;

const byAge = (x, y) => x.createdAt - y.createdAt || (x.id < y.id ? -1 : 1);

export function createSpace({ container, onSelect, onCore }) {
  container.classList.add('space');
  const renderer = new WebGLRenderer({ antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance' });
  renderer.autoClear = false;
  renderer.toneMapping = NoToneMapping;
  renderer.outputColorSpace = LinearSRGBColorSpace; // post.js does the encoding
  renderer.setClearColor(0x000000, 0);
  const canvas = renderer.domElement;
  canvas.setAttribute('aria-hidden', 'true');
  container.append(canvas);

  const textures = new Textures(renderer);
  const hole = new BlackHole(renderer, textures);
  const post = new Post(renderer);
  const quality = new Quality();
  const rig = new CameraRig();
  const kit = new WorldKit(hole.target.texture, textures);
  const { common } = kit;
  const scene = new Scene();
  scene.matrixWorldAutoUpdate = true;
  const backdrop = new Mesh(new PlaneGeometry(2, 2), new ShaderMaterial({
    name: 'backdrop',
    vertexShader: FULLSCREEN,
    fragmentShader: BACKDROP,
    depthTest: false,
    depthWrite: false,
    uniforms: { uHole: common.uHole },
  }));
  backdrop.frustumCulled = false;
  backdrop.renderOrder = -1;
  const dust = createDust(kit.shared);
  scene.add(backdrop, dust);

  const systems = new Map(); // folder -> System
  const worlds = new Map(); // id -> { world, label }
  const list = [];          // the same entries, for the render loop
  let synced = false;
  let focused = null;       // id
  let hovered = null;       // what the pointer is on: a planet's or moon's label, core or null
  let hoveredLabel = null;  // the same, when it is on the words themselves
  let coreHover = 0;
  let flare = 0;
  let time = 0;
  let intro = 0;            // fades the first picture in
  let cut = 0;              // calm mode: seconds left of the fade that hides a change of view
  let cutPending = false;
  let frame = 0;
  let nap = 0;              // while resting: the timer until the next frame is asked for
  let resting = false;      // fewer pictures, because another app has the focus
  let woke = false;         // the picture before this one is from then
  let last = 0;
  let lost = false;
  let disposed = false;
  let blank = false;        // a new size has wiped the picture
  let width = 1, height = 1;
  let density = 1;

  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const readMotion = () => {
    rig.calm = motion.matches;
    common.uStill.value = motion.matches ? 1 : 0;
  };
  readMotion();
  motion.addEventListener('change', readMotion);

  const labels = new Labels(container, {
    onSelect: (id, helperId) => { if (!press.dragged) onSelect?.(id, helperId); },
    onCore: () => { if (!press.dragged) onCore?.(); },
    onHover: (label) => { hoveredLabel = label === 'core' ? core : label; },
  });

  /* ---------- Size ---------- */

  function resize() {
    width = Math.max(1, container.clientWidth);
    height = Math.max(1, container.clientHeight);
    const { pixels, rays, samples } = quality.settings;
    density = window.devicePixelRatio;
    // Counted in the monitor's own pixels, which zooming the text does not change. The bounds have fractions then.
    const bounds = container.getBoundingClientRect();
    const [w, h] = fitPixels(bounds.width * density, bounds.height * density, pixels);
    renderer.setSize(w, h, false);
    post.setSize(w, h, samples);
    hole.setSize(w * rays, h * rays);
    hole.material.uniforms.uStars.value = rays ** 1.5; // fewer pixels make each star larger, so dim it to match
    hole.material.uniforms.uSteps.value = quality.settings.steps;
    hole.material.uniforms.uStride.value = quality.settings.stride;
    common.uResolution.value.set(w, h);
    common.uPixels.value = h / (2 * TAN_HALF);
    common.uOctaves.value = quality.level > 3 ? 4 : 6;
    rig.resize(width, height);
    refit();
  }

  function refit() {
    fitList.length = 0;
    for (const entry of list) fitList.push(entry.world);
    rig.fit(fitList);
  }
  const fitList = [];

  const observer = new ResizeObserver(() => {
    if (lost) return;
    quality.forget();
    resize();
    blank = true;
    hurry();
  });

  /* ---------- Agents ---------- */

  /** The lowest number no world has, counting those still on their way into the hole. */
  function lowest(taken) {
    let n = 0;
    while (list.some((entry) => taken(entry.world) === n)) n++;
    return n;
  }

  /** The folder's system, and a free seat in it. */
  function seatFor(key) {
    let system = systems.get(key);
    if (!system) {
      system = new System(lowest((world) => world.system.slot));
      systems.set(key, system);
    }
    return [system, lowest((world) => (world.system === system ? world.seat : -1))];
  }

  const members = (system) => [...worlds.values()].filter((entry) => entry.world.system === system);

  /** An agent's folder can change once, when its first message names it. */
  function regroup(entry, key) {
    const { system } = entry.world;
    const alone = members(system).length === 1;
    if (alone) systems.delete(entry.key);
    entry.key = key;
    if (alone && !systems.has(key)) systems.set(key, system);
    else entry.world.sit(...seatFor(key));
  }

  /** The oldest sits in the middle, so a system looks the same after a restart. Empty ones give up their place. */
  function tidy() {
    for (const [key, system] of systems) {
      const left = members(system).sort(byAge);
      if (!left.length) systems.delete(key);
      else if (left[0].world.seat !== 0) {
        left.find((entry) => entry.world.seat === 0)?.world.sit(system, left[0].world.seat);
        left[0].world.sit(system, 0);
      }
    }
  }

  function sync(agents) {
    if (disposed) return;
    let changed = false;
    // Oldest first, so the same agents get the same places after a restart.
    const arrivals = [];
    for (const agent of agents) {
      const entry = worlds.get(agent.id);
      if (!entry) { arrivals.push(agent); continue; }
      entry.seen = true;
      entry.world.setAgent(agent);
      if (entry.createdAt !== agent.createdAt) {
        entry.createdAt = agent.createdAt;
        changed = true;
      }
      if (entry.key !== folderKey(agent)) {
        regroup(entry, folderKey(agent));
        changed = true;
      }
    }
    if (arrivals.length) {
      arrivals.sort(byAge);
      for (const agent of arrivals) {
        const key = folderKey(agent);
        const world = new World(kit, scene, agent, ...seatFor(key), synced && !rig.calm);
        world.setAgent(agent);
        const entry = { id: agent.id, createdAt: agent.createdAt, key, world, label: labels.add(agent), seen: true, subject: null };
        entry.subject = { position: world.rest, get radius() { return world.frameRadius; }, others: () => neighbours(world) };
        worlds.set(agent.id, entry);
        list.push(entry);
        if (synced) flare = Math.max(flare, 0.9);
        if (focused === agent.id) rig.setFocus(entry.subject);
      }
      changed = true;
    }
    for (const [id, entry] of worlds) {
      if (entry.seen) { entry.seen = false; continue; }
      worlds.delete(id);
      entry.world.leave();
      labels.writeMoons(entry.label, []);
      changed = true;
      if (focused === id) focus(null);
    }
    synced = true;
    if (changed) tidy();
    for (const agent of agents) {
      const { label, world } = worlds.get(agent.id);
      labels.write(label, agent, world.seat === 0);
      labels.writeMoons(label, world.moons);
    }
    if (changed) {
      stepBack();
      refit();
    }
  }

  const neighbours = (world) => list.filter((entry) => entry.world !== world).map((entry) => entry.world);

  function stepBack() {
    for (const entry of list) entry.world.dimGoal = focused && entry.id !== focused ? 0.15 : 1;
  }

  function focus(id) {
    const next = id ?? null;
    if (next === focused) return;
    focused = next;
    const subject = next ? worlds.get(next)?.subject ?? null : null;
    stepBack();
    if (rig.calm) {
      cut = 0.36;
      cutPending = true;
      pendingSubject = subject;
    } else {
      rig.setFocus(subject);
    }
  }
  let pendingSubject = null;

  function setInset(px) {
    const next = Math.max(0, Math.min(px || 0, width * 0.8));
    if (next === rig.inset.goal) return;
    rig.inset.goal = next;
    refit();
  }

  function setCorner(wide, high) {
    labelView.corner = { width: wide, height: high };
  }

  /* ---------- Pointer ---------- */

  const press = { id: null, x: 0, y: 0, lastX: 0, lastY: 0, dragged: false, onLabel: false };
  const pointer = { x: -1, y: -1, inside: false };

  function onDown(event) {
    if (event.button !== 0 && event.button !== 2) return;
    press.id = event.pointerId;
    press.x = press.lastX = event.clientX;
    press.y = press.lastY = event.clientY;
    press.dragged = false;
    press.onLabel = event.target !== canvas;
  }

  function onMove(event) {
    const bounds = container.getBoundingClientRect();
    pointer.x = event.clientX - bounds.left;
    pointer.y = event.clientY - bounds.top;
    pointer.inside = true;
    rig.pointerX = (pointer.x / width) * 2 - 1;
    rig.pointerY = (pointer.y / height) * 2 - 1;
    if (press.id !== event.pointerId) return;
    if (!press.dragged && Math.hypot(event.clientX - press.x, event.clientY - press.y) > CLICK_SLOP) {
      press.dragged = true;
      container.setPointerCapture(press.id);
      container.classList.add('is-dragging');
    }
    if (press.dragged) rig.drag(event.clientX - press.lastX, event.clientY - press.lastY);
    press.lastX = event.clientX;
    press.lastY = event.clientY;
  }

  function onUp(event) {
    if (press.id !== event.pointerId) return;
    press.id = null;
    container.classList.remove('is-dragging');
    if (press.dragged) {
      // The click that follows a drag belongs to the drag.
      setTimeout(() => { press.dragged = false; }, 0);
      return;
    }
    if (press.onLabel || event.type === 'pointercancel' || event.button !== 0) return;
    const hit = pickAt(pointer, labels.items, core);
    if (hit === core) onCore?.();
    else if (hit?.moon) onSelect?.(hit.moon.world.id, hit.id);
    else onSelect?.(hit?.id ?? null);
  }

  function onLeave() {
    pointer.inside = false;
    rig.pointerX = 0;
    rig.pointerY = 0;
  }

  function onWheel(event) {
    event.preventDefault();
    rig.wheel(event.deltaMode === 1 ? event.deltaY * 32 : event.deltaY);
  }

  function onDouble(event) {
    if (event.target === canvas && pickAt(pointer, labels.items, core) === null) rig.recenter();
  }

  const onMenu = (event) => event.preventDefault();

  container.addEventListener('pointerdown', onDown);
  container.addEventListener('pointermove', onMove);
  container.addEventListener('pointerup', onUp);
  container.addEventListener('pointercancel', onUp);
  container.addEventListener('pointerleave', onLeave);
  container.addEventListener('wheel', onWheel, { passive: false });
  container.addEventListener('dblclick', onDouble);
  container.addEventListener('contextmenu', onMenu);

  /* ---------- Every frame ---------- */

  const core = { x: 0, y: 0, reach: 0, depth: 0 };
  const at = new Vector3();
  const labelView = { width: 0, height: 0, inset: 0, corner: { width: 0, height: 0 }, coreX: 0, coreY: 0, coreOn: false, coreAlways: false };

  function project(point, out) {
    out.copy(point).applyMatrix4(rig.camera.matrixWorldInverse);
    const depth = -out.z;
    out.applyMatrix4(rig.camera.projectionMatrix);
    out.x = (out.x * 0.5 + 0.5) * width;
    out.y = (0.5 - out.y * 0.5) * height;
    return depth;
  }

  function placeLabels(dt) {
    const eye = rig.camera.position;
    const unit = height / (2 * TAN_HALF);
    const holeAt = project(at.set(0, 0, 0), at);
    core.x = at.x;
    core.y = at.y;
    core.depth = eye.length();
    core.reach = holeAt > 0.5 ? (HOLE_REACH / holeAt) * unit : 0;
    const shadow = holeAt > 0.5 ? (2.9 / holeAt) * unit : 0;
    const far = Math.max(rig.mapDistance, 40);
    const subject = focused ? worlds.get(focused)?.label ?? null : null; // from the last frame: close enough
    for (const entry of list) {
      const { world, label } = entry;
      const behind = lensPoint(world.position, eye, at);
      const depth = project(at, at);
      label.solid = depth >= 0.3 && !world.leaving;
      label.depth = depth;
      label.x = at.x;
      label.y = at.y;
      label.radius = (world.radius / Math.max(depth, 0.3)) * unit;
      label.reach = label.radius * world.labelReach + 9;
      label.grip = Math.max(label.radius * (world.ringed ? 1.5 : 1.15), 15);
      label.subject = entry.id === focused;
      label.aside = focused !== null && !label.subject;
      const covered = behind > 0 && Math.hypot(at.x - core.x, at.y - core.y) < shadow * 1.5;
      label.shown = label.solid && world.arrived > 0.86 && world.fade > 0.3
        && at.x > -40 && at.x < width + 40 && at.y > -40 && at.y < height + 40;
      // Nearer than the hole: full strength. Then fainter with distance, but always legible on the map.
      let strength = 1 - 0.42 * Math.min(1, Math.max(0, (depth - far) / 26));
      if (label.urgent) strength = 1;
      if (covered) strength *= 0.2;
      if (label.aside) {
        strength *= label.urgent ? 0.75 : 0.5;
        if (at.x > width - rig.inset.goal) strength = 0;
        if (subject && depth > subject.depth && Math.hypot(at.x - subject.x, at.y - subject.y) < subject.radius * 1.15) strength = 0;
      }
      const hot = hovered === label;
      label.hot = hot;
      if (hot) strength = 1;
      label.strength = strength;
      world.hoverGoal = hot && !label.subject ? 1 : 0;
      for (const tag of label.moons) placeMoon(tag, label, eye, unit);
    }
    labelView.width = width;
    labelView.height = height;
    labelView.inset = rig.inset.goal;
    labelView.coreX = core.x;
    labelView.coreY = core.y + shadow * 1.55;
    labelView.coreOn = hovered === core;
    labelView.coreAlways = synced && list.length === 0;
    labels.update(dt, labelView);
  }

  function placeMoon(tag, label, eye, unit) {
    const { moon } = tag;
    lensPoint(moon.position, eye, at);
    const depth = project(at, at);
    tag.x = at.x;
    tag.y = at.y;
    tag.depth = depth;
    tag.radius = (moon.radius / Math.max(depth, 0.3)) * unit;
    tag.reach = tag.radius + 7;
    tag.solid = label.solid && depth >= 0.3 && moon.size > 0.5;
    tag.hot = hovered === tag || tag.held;
    // One that the keyboard has reached behind its planet comes round before it stops.
    moon.hoverGoal = tag.hot && !isCovered(tag, labels.items) ? 1 : 0;
  }

  function updateHover() {
    let next = hoveredLabel;
    if (next === null && pointer.inside && press.id === null) next = pickAt(pointer, labels.items, core);
    if (press.dragged) next = null;
    if (next !== hovered) {
      hovered = next;
      container.classList.toggle('is-pointing', next !== null);
    }
  }

  function render(now) {
    frame = 0;
    if (disposed || lost || document.hidden) return;
    next();
    const real = last ? (now - last) / 1000 : 1 / 60;
    last = now;
    const steady = !resting && !woke; // only then the time since the last frame says something about the display and the card
    woke = false;
    if ((steady && quality.tick(real)) || window.devicePixelRatio !== density) resize();
    if (quality.looking && !blank && !resting) return; // the last picture stays up for a few frames
    blank = false;
    const dt = Math.min(real, steady ? 0.05 : 0.25); // a long gap was meant to be, so everything moves on by all of it
    time += dt;
    intro = Math.min(1, intro + dt / 1.2);

    let fade = intro * intro * (3 - 2 * intro);
    if (cut > 0) {
      // Calm mode: go dark, change the view, come back.
      cut = Math.max(0, cut - dt);
      if (cutPending && cut < 0.18) {
        cutPending = false;
        rig.setFocus(pendingSubject);
        rig.snap();
      }
      fade *= cutPending ? (cut - 0.18) / 0.18 : 1 - cut / 0.18;
    }

    rig.update(dt);
    const { camera } = rig;
    common.uTime.value = time % WRAP;
    // An uneven flicker for broken worlds, held still in calm mode.
    common.uFlicker.value = rig.calm ? 0.7 : flicker(time);
    const pixel = (2 * TAN_HALF) / canvas.height;
    for (const system of systems.values()) system.update(time, rig.calm);
    let fallen = false;
    for (let n = 0; n < list.length; n++) {
      const { world } = list[n];
      world.update(dt, time, camera.position, pixel, rig.calm);
      if (world.gone) fallen = true;
    }
    if (fallen) sweep();

    placeLabels(dt);
    updateHover();
    const inviting = hovered === core || (synced && list.length === 0) ? 1 : 0;
    coreHover += (inviting - coreHover) * (1 - Math.exp(-dt * 7));
    flare *= Math.exp(-dt * 1.5);
    hole.material.uniforms.uHover.value = coreHover;
    hole.material.uniforms.uFlare.value = rig.calm ? 0 : flare;
    hole.update(dt, rig.calm ? 0.2 : 1);

    const changing = flare > 0.02 || Math.abs(inviting - coreHover) > 0.02; // the parts would differ in brightness
    hole.render(camera, TAN_HALF, { parts: changing || resting ? 1 : quality.parts, cover: foreground(), still: rig.calm });
    renderer.setRenderTarget(post.scene);
    renderer.clear();
    renderer.render(scene, camera);
    post.render(fade);
  }

  /** The world that hides most of the hole and the stars, if one is near. */
  function foreground() {
    let best = null;
    for (let n = 0; n < list.length; n++) {
      const { world } = list[n];
      if (world.solid && (!best || world.fine < best.fine)) best = world;
    }
    return best;
  }

  /** Forgets worlds that have crossed the horizon; the hole brightens as each goes in. */
  function sweep() {
    for (let n = list.length - 1; n >= 0; n--) {
      const entry = list[n];
      if (!entry.world.gone) continue;
      entry.world.dispose();
      labels.remove(entry.label);
      list.splice(n, 1);
      flare = 1;
    }
    refit();
  }

  function next() {
    if (!resting) frame = requestAnimationFrame(render);
    else {
      nap = setTimeout(() => {
        nap = 0;
        frame = requestAnimationFrame(render);
      }, NAP);
    }
  }

  /** The next picture comes right away instead of after the nap. */
  function hurry() {
    if (!nap) return;
    clearTimeout(nap);
    nap = 0;
    frame = requestAnimationFrame(render);
  }

  function start() {
    if (frame || nap || disposed || lost || document.hidden) return;
    last = 0;
    frame = requestAnimationFrame(render);
  }

  function stop() {
    cancelAnimationFrame(frame);
    clearTimeout(nap);
    frame = nap = 0;
  }

  function setResting(on) {
    if (on === resting) return;
    resting = on;
    container.classList.toggle('is-resting', on);
    if (on) return;
    woke = true;
    quality.resume();
    hurry();
  }

  function onLost(event) {
    event.preventDefault();
    lost = true;
    stop();
  }

  function onRestored() {
    lost = false;
    textures.bake();
    hole.bake();
    resize();
    kit.warm(renderer, rig.camera, post.scene);
    start();
  }

  canvas.addEventListener('webglcontextlost', onLost);
  canvas.addEventListener('webglcontextrestored', onRestored);
  document.addEventListener('visibilitychange', start);
  resize();
  kit.warm(renderer, rig.camera, post.scene);
  observer.observe(container);
  start();

  return {
    sync,
    focus,
    setInset,
    setCorner,
    setResting,
    dispose() {
      if (disposed) return;
      disposed = true;
      stop();
      observer.disconnect();
      motion.removeEventListener('change', readMotion);
      document.removeEventListener('visibilitychange', start);
      canvas.removeEventListener('webglcontextlost', onLost);
      canvas.removeEventListener('webglcontextrestored', onRestored);
      container.removeEventListener('pointerdown', onDown);
      container.removeEventListener('pointermove', onMove);
      container.removeEventListener('pointerup', onUp);
      container.removeEventListener('pointercancel', onUp);
      container.removeEventListener('pointerleave', onLeave);
      container.removeEventListener('wheel', onWheel);
      container.removeEventListener('dblclick', onDouble);
      container.removeEventListener('contextmenu', onMenu);
      for (const entry of list) entry.world.dispose();
      list.length = 0;
      worlds.clear();
      labels.dispose();
      dust.geometry.dispose();
      dust.material.dispose();
      backdrop.geometry.dispose();
      backdrop.material.dispose();
      kit.dispose();
      hole.dispose();
      textures.dispose();
      post.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
      container.classList.remove('space', 'is-pointing', 'is-dragging', 'is-resting');
    },
    /** For the harness page only: numbers worth looking at. */
    get debug() {
      return { quality, renderer, rig, list, core, hole, setQuality(level) { quality.change(level); resize(); } };
    },
  };
}

function flicker(t) {
  const slow = 0.5 + 0.5 * Math.sin(t * 2.3) * Math.sin(t * 1.1 + 1);
  const quick = Math.sin(t * 31) * Math.sin(t * 17 + 2) > 0.35 ? 0.35 : 1;
  return (0.3 + 0.7 * slow) * quick;
}
