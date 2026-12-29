// Claude's "/" commands and skills: which ones to offer, in words a person can follow, and what to make of their answers.
import { clip } from './describe.js';

// Claude Code's own commands that are no use here. One with the same name from a project or a skill is still offered.
const LEFT_OUT = new Set([
  // They need Claude Code's own screen, or are about it.
  'advisor', 'auto-mode-setup', 'color', 'fast', 'focus', 'import', 'output-style', 'usage-credits',
  // They stop when the chat's process closes, which happens after a few quiet minutes.
  'loop',
  // This app would not notice what they change.
  'config', 'effort', 'model', 'rename',
  // Not something to start by accident: it costs extra, and here nothing asks first.
  'ultrareview',
  // For the people who make Claude Code.
  'heapdump', 'workflow-launch-exec',
]);
const GONE = /^\(removed\)|^renamed to /i;

/** Typed by hand they would work, but the panel would go on showing the old choice. */
const HAS_CONTROL = {
  model: 'Choose the model under the message box instead.',
  effort: 'Choose the effort under the message box instead.',
  rename: 'Press the name at the top of the chat to rename it.',
  name: 'Press the name at the top of the chat to rename it.',
};

// Claude Code explains these for programmers.
const PLAIN = {
  batch: 'Split a big change over many helpers that work at once',
  clear: 'Start over in this chat. Claude forgets what was said before',
  'code-review': 'Look for bugs in the latest changes',
  compact: 'Shorten what Claude remembers of this chat, to make room',
  context: 'Show what takes up room in this chat’s memory',
  doctor: 'Check your Claude setup and fix what is wrong with it',
  goal: 'Keep working until what you describe is done',
  init: 'Write a CLAUDE.md file that explains this project to Claude',
  insights: 'Make a report about how you use Claude Code',
  'list-agents': 'List the helpers and other Claude chats that are open',
  mcp: 'Show the outside tools Claude is connected to',
  recap: 'Sum up this chat in one line',
  'reload-skills': 'Load skills that were added or changed just now',
  schedule: 'Have Claude do something in the cloud at set times',
  'security-review': 'Look for security problems in the latest changes',
  simplify: 'Tidy up the latest changes without changing what they do',
  usage: 'Show how much of your plan you have used, and on what',
};

const LEAD_IN = /^use this skill (?:when|whenever|any time) (?:the user wants to|you are about to|you're about to) /i;

/** Skills are described at length, for Claude. The first sentence is the part for people. */
export function firstSentence(description) {
  const text = String(description ?? '').replace(/\s+/g, ' ').trim().replace(LEAD_IN, '');
  const end = text.search(/(?<!\b(?:e\.g|i\.e|etc|vs))[.!?](?=\s|$)/);
  const first = clip(end < 0 ? text : text.slice(0, end), 140);
  return first.charAt(0).toUpperCase() + first.slice(1);
}

/** The SDK's list in the shape docs/CONTRACT.md describes. */
export function toCommands(rows) {
  return (Array.isArray(rows) ? rows : [])
    .filter((row) => /^[^\s_]\S*$/.test(row?.name ?? '') && !(row.builtin && (LEFT_OUT.has(row.name) || GONE.test(row.description ?? ''))))
    .map((row) => ({
      name: row.name,
      description: (row.builtin && PLAIN[row.name]) || firstSentence(row.description),
      hint: String(row.argumentHint ?? ''),
      aliases: (row.aliases ?? []).filter((alias) => typeof alias === 'string'),
    }));
}

/** Why a message cannot be sent the way it is, or ''. */
export function whyNot(message) {
  const [, name] = /^\/([a-z]+)(?=\s|$)/i.exec(message) ?? [];
  return (Object.hasOwn(HAS_CONTROL, name?.toLowerCase() ?? '') && HAS_CONTROL[name.toLowerCase()]) || '';
}

/** What a command said by itself, without asking a model, as the part of an Item that differs. */
export function answerOf(text, outcome = '') {
  const said = text.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '').trim();
  if (outcome === 'unavailable_headless') {
    const [name] = /^\/\S+/.exec(said) ?? ['That command'];
    return { kind: 'notice', tone: 'info', text: `${name} does not work in this app. Type / to see what does.` };
  }
  if (outcome === 'failed') return { kind: 'notice', tone: 'error', text: said.replace(/^Error: /, '') };
  return { kind: 'assistant', text: keepLines(said), streaming: false };
}

/** Text made for a terminal, as markdown that keeps its lines: the ones that are set in become a list. */
function keepLines(text) {
  if (/^(#{1,6} |\||```|[-*] )/m.test(text)) return text;
  let inList = false;
  return text
    .split('\n')
    .map((line) => {
      const wasInList = inList;
      inList = /^\s{2,}\S/.test(line);
      if (inList) return `- ${line.trim()}`;
      return line.trim() ? `${wasInList ? '\n' : ''}${line.trim()}  ` : '';
    })
    .join('\n');
}

/** Remembers the commands of every folder, since a project can have its own. */
export class Commands {
  #ask;
  #known = new Map(); // folder -> a promise of its commands

  /** ask  (cwd, trusted) => the SDK's list, from a chat that is only opened for this */
  constructor(ask) {
    this.#ask = ask;
  }

  #key = (cwd, trusted) => `${trusted} ${cwd.toLowerCase()}`;

  learn(cwd, trusted, rows) {
    const list = toCommands(rows);
    this.#known.set(this.#key(cwd, trusted), Promise.resolve(list));
    return list;
  }

  /** trusted: the folder's own settings count. chat: one that is open there right now, or null. */
  async of(cwd, trusted, chat) {
    if (chat) {
      try {
        return this.learn(cwd, trusted, await chat.supportedCommands());
      } catch {
        // It closed just now.
      }
    }
    const key = this.#key(cwd, trusted);
    if (!this.#known.has(key)) {
      const asked = this.#ask(cwd, trusted).then(toCommands);
      this.#known.set(key, asked);
      asked.catch(() => this.#known.get(key) === asked && this.#known.delete(key));
    }
    return this.#known.get(key);
  }
}
