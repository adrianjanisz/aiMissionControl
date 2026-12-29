// Turns raw tool calls into words a person can follow.
import path from 'node:path';

const MAX_TITLE = 60;

export function clip(text, max) {
  const value = String(text ?? '');
  return value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value;
}

const oneLine = (text) => String(text ?? '').replace(/\s+/g, ' ').trim();

function fileName(file) {
  return clip(path.win32.basename(String(file ?? '')) || 'a file', 40);
}

/** Shows a path from the agent's own folder when it is inside it, and in full when it is not. */
export function nearPath(file, cwd) {
  const full = String(file ?? '');
  if (!full || !cwd || !path.win32.isAbsolute(full)) return full;
  const near = path.win32.relative(cwd, full);
  return near && !near.startsWith('..') && !path.win32.isAbsolute(near) ? near : full;
}

function host(url) {
  try {
    return new URL(url).host;
  } catch {
    return 'a page';
  }
}

/**
 * doing:  what the map shows while it runs   ("Editing essay.md")
 * ask:    what the approval card asks to do  ("Edit essay.md")
 * detail: the command, path or search behind it
 */
export function describeTool(tool, input = {}, cwd = '') {
  const file = input.file_path ?? input.notebook_path;
  switch (tool) {
    case 'Read':
      return { doing: `Reading ${fileName(file)}`, ask: `Read ${fileName(file)}`, detail: nearPath(file, cwd) };
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return { doing: `Editing ${fileName(file)}`, ask: `Edit ${fileName(file)}`, detail: nearPath(file, cwd) };
    case 'Write':
      return { doing: `Writing ${fileName(file)}`, ask: `Write ${fileName(file)}`, detail: nearPath(file, cwd) };
    case 'Bash':
    case 'PowerShell':
      return {
        doing: clip(oneLine(input.description), MAX_TITLE) || 'Running a command',
        ask: 'Run a command',
        detail: String(input.command ?? ''),
      };
    case 'Grep':
      return { doing: 'Searching files', ask: 'Search files', detail: String(input.pattern ?? '') };
    case 'Glob':
      return { doing: 'Looking for files', ask: 'Look for files', detail: String(input.pattern ?? '') };
    case 'WebSearch':
      return { doing: 'Searching the web', ask: 'Search the web', detail: String(input.query ?? '') };
    case 'WebFetch':
      return { doing: `Reading ${host(input.url)}`, ask: `Open ${host(input.url)}`, detail: String(input.url ?? '') };
    case 'Agent':
    case 'Task':
      return { doing: 'Working with a helper', ask: 'Start a helper', detail: oneLine(input.description) };
    case 'TodoWrite':
    case 'TaskCreate':
    case 'TaskUpdate':
    case 'TaskList':
    case 'TaskGet':
      return { doing: 'Updating its plan', ask: 'Update its plan', detail: oneLine(input.subject) };
    case 'ExitPlanMode':
      return { doing: 'Finishing its plan', ask: 'Start on this plan', detail: String(input.plan ?? '') };
    case 'AskUserQuestion':
      return { doing: 'Asking you something', ask: 'Ask you something', detail: '' };
    case 'Skill':
      return { doing: 'Using a skill', ask: 'Use a skill', detail: oneLine(input.skill) };
    default: {
      const [, server, action] = /^mcp__(.+?)__(.+)$/.exec(tool) ?? [];
      const label = server ? `${server}: ${action}` : tool;
      return { doing: clip(`Using ${label}`, MAX_TITLE), ask: clip(`Use ${label}`, MAX_TITLE), detail: '' };
    }
  }
}

/** Everything an approval would let happen, in full. Nothing here is shortened: the user is deciding on it. */
export function requestDetail(tool, input = {}, cwd = '') {
  const { detail } = describeTool(tool, input, cwd);
  if (tool === 'Write') return `${detail}\n\n${input.content ?? ''}`;
  if (tool === 'Edit') {
    const mark = (text, sign) => String(text ?? '').split('\n').map((line) => `${sign} ${line}`).join('\n');
    const every = input.replace_all ? ' (every match)' : '';
    return `${detail}${every}\n\n${mark(input.old_string, '-')}\n${mark(input.new_string, '+')}`;
  }
  if (['Bash', 'PowerShell', 'ExitPlanMode', 'Read'].includes(tool)) return detail;
  return JSON.stringify(input, null, 2);
}

// What Claude is told when something goes on in the background. It is full of ids and notes to Claude itself.
const BEHIND = /^(Async agent launched|Command (running in background|was moved to the background|was manually backgrounded))/;

/** Tool results arrive as text, or as a list of blocks. */
export function resultText(content, max) {
  const text = Array.isArray(content)
    ? content.map((block) => (block.type === 'text' ? block.text : `[${block.type}]`)).join('\n')
    : String(content ?? '');
  if (BEHIND.test(text)) return 'It runs in the background.';
  return text.length > max ? `${text.slice(0, max)}\n… ${text.length - max} more characters` : text;
}

/** What a program printed, without its colours, and with only the last state of a line it kept rewriting. */
export function plainText(text) {
  return text
    .replace(/\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g, '')
    .replace(/\u001b(?:\[[0-9;?]*[ -/]*[@-~]|[@-Z\\-_])/g, '')
    .replace(/\r+\n/g, '\n')
    .replace(/[^\n]*\r(?=[^\n])/g, '');
}
