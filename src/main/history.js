// Turns a chat that Claude Code saved into the items the page shows (docs/CONTRACT.md).
import { splitFiles } from './attached.js';
import { asked, settled } from './changes.js';
import { describeTool, resultText } from './describe.js';
import { pictureName, splitPictures } from './pictures.js';

const OUTPUT_LIMIT = 8_000; // characters of a tool's output that are kept

// Notes that Claude's own programs put between your words.
const HIDDEN = /<(system-reminder|task-notification|local-command-[a-z]+|command-message|ide_[a-z_]+)\b[^>]*>[\s\S]*?<\/\1>/g;
const COMMAND = /<command-name>([\s\S]*?)<\/command-name>(?:\s*<command-args>([\s\S]*?)<\/command-args>)?/g;
const PASTED = /<\/?pasted_content\b[^>]*>\n?/g;

/** When a message was written, in ms. */
export const timeOf = (row) => Date.parse(row.timestamp ?? '') || 0;

/** When the newest message was written, in ms. */
export const lastTime = (rows) => rows.reduce((last, row) => Math.max(last, timeOf(row)), 0);

/** Claude Code writes messages of its own in Claude's name, some of them when a chat is only opened again. */
export const isMadeUp = ({ model } = {}) => model === '<synthetic>';

/** When you or Claude last said something in these items, in ms. 0: nobody has. Notices are ours. */
export const lastSaid = (items) => items.reduce((last, { kind, at }) => (kind === 'notice' ? last : Math.max(last, at || 0)), 0);

/** The same for one line of a saved chat. Most lines are something else: results of steps, titles, other bookkeeping. */
export function saidIn(line) {
  if (line?.isSidechain || (line?.type !== 'user' && line?.type !== 'assistant') || isMadeUp(line.message)) return 0;
  return lastSaid(itemsFromRows([{ ...line, is_meta: line.isMeta }]));
}

/**
 * Only what was written after `time`. A summary can be older than what was said right before it took effect, so that one
 * is new when it is not `summary`, the last one seen. null: not known, so none is.
 */
export const rowsAfter = (rows, time, summary = null) =>
  rows.filter((row) => (row.isCompactSummary ? summary !== null && row.uuid !== summary : timeOf(row) > time));

/** The id of the summary these messages begin with, when Claude Code shortened the chat before them. '' otherwise. */
export const summaryOf = (rows) => (rows[0]?.isCompactSummary ? rows[0].uuid : '');

/** Said where a chat was shortened. */
export const shortened = (id, at) => ({ id, kind: 'notice', tone: 'divider', text: 'Claude shortened the chat here and kept a summary', at });

function yourWords(row, content = row.message.content) {
  if (row.origin?.kind === 'task-notification') return '';
  if (row.origin?.kind === 'peer') return `From another chat: ${row.origin.body ?? ''}`.trim();
  const parts = typeof content === 'string' ? [{ type: 'text', text: content }] : content;
  return parts
    .map((part) => {
      if (part.type === 'image') return '[Picture]';
      if (part.type === 'document') return '[File]';
      if (part.type !== 'text') return '';
      return part.text
        .replace(HIDDEN, '')
        .replace(COMMAND, (_all, name, args) => `${name} ${args ?? ''}`.trim())
        .replace(PASTED, '')
        .trim();
    })
    .filter(Boolean)
    .join('\n\n');
}

/**
 * rows     messages from the SDK's getSessionMessages, oldest first. change: what the step a row is the result of did to a file
 * cwd      the agent's folder, to shorten paths
 * known    (id) => an item that is already shown, so a late result finds its step
 * running  the chat is being worked on, so steps without a result are still going
 * whole    these rows are everything there is, not just the newest part
 * keep     (block, name) => the Picture an image block was saved as, or null
 */
export function itemsFromRows(rows, { cwd = '', known = () => undefined, running = false, whole = true, keep = () => null } = {}) {
  const items = new Map();
  const put = (item) => items.set(item.id, item);

  for (const row of rows) {
    if (row.parent_tool_use_id || (row.is_meta && !row.isCompactSummary && row.origin?.kind !== 'peer')) continue;
    const at = timeOf(row);
    const { content } = row.message ?? {};
    if (!content) continue;

    if (row.type === 'assistant') {
      content.forEach?.((block, n) => {
        if (block.type === 'text' && block.text.trim()) {
          put({ id: `${row.uuid}-${n}`, kind: 'assistant', text: block.text, streaming: false, at });
        } else if (block.type === 'tool_use') {
          const { doing, detail } = describeTool(block.name, block.input, cwd);
          put({ id: block.id, kind: 'tool', tool: block.name, title: doing, detail, status: running ? 'running' : 'error', output: '', at, ...asked(block.name, block.input) });
        }
      });
      continue;
    }
    if (row.type !== 'user') continue;

    if (row.isCompactSummary) {
      put(shortened(row.uuid, at));
      continue;
    }
    if (Array.isArray(content)) {
      for (const block of content) {
        if (block.type !== 'tool_result') continue;
        const step = items.get(block.tool_use_id) ?? known(block.tool_use_id);
        if (!step) continue;
        const { rest, shown } = splitPictures(block.content, (image) => keep(image, pictureName(step)));
        put({ ...step, status: block.is_error ? 'error' : 'ok', output: resultText(rest, OUTPUT_LIMIT), ...shown, ...settled(step, block.is_error, row.change) });
      }
      if (content.some((block) => block.type === 'tool_result')) continue;
    }
    const { rest, shown } = splitPictures(content, keep);
    const said = yourWords(row, rest);
    // Another chat did not get these files from you.
    const { text, files } = row.origin?.kind === 'peer' ? { text: said, files: [] } : splitFiles(said);
    if (/^\[Request interrupted/.test(text)) {
      if (whole) put({ id: row.uuid, kind: 'notice', tone: 'info', text: 'You stopped this turn.', at });
    } else if (text || shown.pictures || files.length) {
      put({ id: row.uuid, kind: 'user', text, ...shown, ...(files.length && { files }), at });
    }
  }
  return [...items.values()].map((item) => (item.status === 'error' ? { ...item, ...settled(item, true) } : item));
}
