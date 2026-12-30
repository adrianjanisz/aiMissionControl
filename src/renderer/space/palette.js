// Colours and the per-agent recipe for a world. Everything here follows from agent.id, so a world looks the
// same after a restart.
import { Color, Vector3 } from 'three';

/** Same values as the --status tokens in theme.css. */
export const STATUS_COLORS = {
  idle: new Color('#93a0b8'),
  working: new Color('#6fd0ff'),
  needs: new Color('#ff6a3d'),
  done: new Color('#8fe6b8'),
  error: new Color('#ff5277'),
};

export const STATUS_WORDS = {
  idle: 'idle',
  working: 'working',
  needs: 'needs you',
  done: 'finished',
  error: 'stopped with an error',
};

/** What a helper or background command is doing, or how it went. */
export function helperWords({ kind, status, activity }) {
  if (status === 'done') return 'Done';
  if (status === 'error') return activity || 'Failed';
  return activity || (kind === 'command' ? 'Command running' : 'Working');
}

export const DISK = new Color('#ffb46a');
export const ICE = new Color('#b9d8ee');

const KINDS = [
  {
    kind: 'GAS',
    radius: [1.5, 1.85],
    air: 0.5,
    palettes: [
      ['#5a3a28', '#b48660', '#ead9bf', '#9a5236', '#e8c49a'],
      ['#1d3c50', '#4f86a3', '#c7dde2', '#2f6480', '#8fc7e0'],
      ['#3c4334', '#8a9072', '#ded7b6', '#6a5f3c', '#cfd3a8'],
      ['#4b2b2a', '#a5695a', '#eccfbb', '#7d4038', '#e6b49c'],
    ],
  },
  {
    kind: 'OCEAN',
    radius: [1.2, 1.5],
    air: 1,
    palettes: [
      ['#04162b', '#17637c', '#46562f', '#9b8862', '#7fbce8'],
      ['#03222b', '#2b8a83', '#6d5a3a', '#b7a27a', '#8fd6dc'],
      ['#07122a', '#2c5e90', '#7b4730', '#bd8d68', '#8ab4ec'],
    ],
  },
  {
    kind: 'ICE',
    radius: [1, 1.25],
    air: 0.35,
    palettes: [
      ['#e2ebef', '#8db4c8', '#8b4f34', '#43677e', '#bfe2f4'],
      ['#e8eeee', '#79bfca', '#1c5563', '#3a7b8a', '#a9ecf2'],
      ['#dedfda', '#a5b6be', '#33486a', '#667a90', '#c8dcf0'],
    ],
  },
  {
    kind: 'LAVA',
    radius: [0.98, 1.2],
    air: 0.45,
    palettes: [
      ['#16110f', '#40302a', '#ff5418', '#ffc67a', '#ff7a3c'],
      ['#111316', '#30343b', '#ff8426', '#ffdf9c', '#ff9a50'],
      ['#1b0f0d', '#48271f', '#ff3614', '#ffa650', '#ff5a34'],
    ],
  },
  {
    kind: 'DESERT',
    radius: [1.02, 1.32],
    air: 0.55,
    palettes: [
      ['#57281a', '#a6552e', '#dc9b62', '#ecc79d', '#e8a878'],
      ['#67503a', '#ae8a5a', '#dfc392', '#f1e3c4', '#e6cfa2'],
      ['#49463f', '#94877a', '#cdbfa9', '#ebe2d4', '#d8d2c6'],
      ['#393a2b', '#7b7246', '#b7a36c', '#dacda4', '#cfc896'],
    ],
  },
  {
    kind: 'RINGED',
    radius: [1.12, 1.35],
    air: 0.5,
    palettes: [
      ['#8b7450', '#c9b083', '#f0e3c4', '#a38a5e', '#ecd6a8'],
      ['#53798a', '#96bac5', '#dfeced', '#6d95a4', '#b4dcea'],
      ['#8d6858', '#c89e86', '#f1dac8', '#a87d68', '#eec4ac'],
    ],
  },
  {
    kind: 'STORM',
    radius: [1.2, 1.5],
    air: 0.8,
    palettes: [
      ['#0a1a23', '#2f5967', '#b4cdd0', '#c8ecff', '#7fb9cc'],
      ['#1a1410', '#5f4a3a', '#cdb99e', '#ffe4ba', '#d6a878'],
      ['#0a1e1a', '#2f6456', '#b8d5c6', '#dcffee', '#86cdb4'],
    ],
  },
];

export const KIND_NAMES = KINDS.map((recipe) => recipe.kind);

/** 32-bit string hash with good avalanche. */
export function hashString(text) {
  let h = 0x811c9dc5;
  for (let n = 0; n < text.length; n++) h = Math.imul(h ^ text.charCodeAt(n), 0x01000193);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/** Small seeded generator: random() in [0, 1). */
export function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Everything about a world that comes from its id. */
export function describeWorld(id) {
  const random = seededRandom(hashString(id));
  const recipe = KINDS[Math.floor(random() * KINDS.length)];
  const colors = recipe.palettes[Math.floor(random() * recipe.palettes.length)].map((hex) => new Color(hex));
  // A touch of hue and lightness drift, so two worlds of one kind and palette still differ.
  const hue = (random() - 0.5) * 0.035;
  const light = (random() - 0.5) * 0.06;
  for (const color of colors) color.offsetHSL(hue, 0, light * color.getHSL({}).l);
  const [low, high] = recipe.radius;
  return {
    kind: recipe.kind,
    colors: colors.slice(0, 4),
    airColor: colors[4],
    air: recipe.air,
    radius: low + (high - low) * random(),
    seed: new Vector3(random() * 60 - 30, random() * 60 - 30, random() * 60 - 30),
    variant: random(),
    tilt: (random() - 0.5) * 0.9,
    lean: (random() - 0.3) * 0.5,
    spin: (0.035 + random() * 0.05) * (recipe.kind === 'GAS' || recipe.kind === 'STORM' ? 1.5 : 1),
    phase: random() * Math.PI * 2,
    drift: 0.75 + random() * 0.5,
  };
}
