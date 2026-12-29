// Every phrase that is worked out from data lives here, away from the DOM.

export const STATUS_WORDS = {
  idle: 'Ready',
  working: 'Working',
  needs: 'Needs you',
  done: 'Finished',
  error: 'Stopped with an error',
};

export const MODES = [
  {
    value: 'default',
    label: 'Ask before changes',
    about: 'It asks you before it changes files or runs commands.',
  },
  {
    value: 'acceptEdits',
    label: 'Edit files freely',
    about: 'It edits files in its folder without asking. It still asks before running commands.',
  },
  {
    value: 'auto',
    label: 'Auto',
    about: 'It edits files and runs commands by itself. Claude checks them for risks first, and asks you when it is not sure.',
  },
  {
    value: 'plan',
    label: 'Plan only',
    about: 'It reads and writes up a plan. It does not change anything.',
  },
];

const EFFORT_WORDS = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra', max: 'Max' };

export const effortWord = (effort) => EFFORT_WORDS[effort] ?? effort;

/** A model's name for a small button: "Default (Opus 5.6)" becomes "Opus 5.6" when that is a model on the list. */
export function modelWord(model, list) {
  if (model.name === 'Default') return 'Default model';
  const behind = /^Default \((.+)\)$/.exec(model.name)?.[1];
  return list.some((other) => other.name === behind) ? behind : model.name;
}

export function baseName(path) {
  return path.split(/[\\/]+/).filter(Boolean).at(-1) ?? path;
}

/** Counting stops at 1000, so that many means "at least". */
export function fileCount(files) {
  if (files === 0) return 'empty';
  if (files === 1) return '1 file';
  return files < 1000 ? `${files} files` : 'over 1,000 files';
}

const plural = (count, one, many) => (count === 1 ? one : many.replace('#', count));

// Checked in order; the last one catches everything else.
const TOOL_KINDS = [
  { match: /^(Edit|MultiEdit|NotebookEdit)$/, verb: 'edited', files: true },
  { match: /^Write$/, verb: 'wrote', files: true },
  { match: /^(Bash|PowerShell)$/, say: (n) => plural(n, 'ran a command', 'ran # commands') },
  { match: /^Read$/, verb: 'read', files: true },
  { match: /^(Glob|Grep|LS)$/, say: (n) => plural(n, 'searched the files', 'searched the files # times') },
  { match: /^Web(Search|Fetch)$/, say: (n) => plural(n, 'looked on the web', 'looked on the web # times') },
  { match: /^(Task|Agent)$/, say: (n) => plural(n, 'started a helper', 'started # helpers') },
  { match: /^(TodoWrite|TaskCreate|TaskUpdate)$/, say: () => 'updated its to-do list' },
  { match: /./, say: (n) => plural(n, 'used another tool', 'used # other tools') },
];

function sayFiles(verb, steps) {
  const files = new Set(steps.map((step) => step.detail || step.title));
  if (files.size > 1) return `${verb} ${files.size} files`;
  const [only] = files;
  const name = only.includes('\n') ? '' : baseName(only);
  return `${verb} ${name && name.length <= 40 ? name : '1 file'}`;
}

/** "Edited 3 files, ran 2 commands" */
export function summarizeSteps(steps) {
  const groups = TOOL_KINDS.map(() => []);
  for (const step of steps) groups[TOOL_KINDS.findIndex((kind) => kind.match.test(step.tool || '?'))].push(step);
  const parts = groups.flatMap((group, n) => {
    if (!group.length) return [];
    const kind = TOOL_KINDS[n];
    return [kind.files ? sayFiles(kind.verb, group) : kind.say(group.length)];
  });
  const text = parts.join(', ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}
