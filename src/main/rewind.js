// Going back to an earlier message: which ones Claude can go back to, and what happened to files since then.
import path from 'node:path';
import { clip } from './describe.js';
import { itemsFromRows, lastTime } from './history.js';

// Claude forgot what was before one of these, and going back does not bring that back.
const FORGETS = /^\/(clear|compact|new|reset)(\s|$)/i;
// Steps that leave files alone. Anything else may have changed one.
const LOOKS = new Set(['AskUserQuestion', 'ExitPlanMode', 'Glob', 'Grep', 'Read', 'TaskCreate', 'TaskGet', 'TaskList', 'TaskUpdate', 'TodoWrite', 'ToolSearch', 'WebFetch', 'WebSearch']);
const CLOCK = 1_000; // ms. A message is written down after it was sent, give or take

const blocksOf = (row) => (Array.isArray(row.message?.content) ? row.message.content : []);
const isResult = (row) => row.type === 'user' && blocksOf(row).some((block) => block.type === 'tool_result');
const mayChangeFiles = (row) => row.type === 'assistant' && blocksOf(row).some((block) => block.type === 'tool_use' && !LOOKS.has(block.name));
const words = (text) => text.replace(/\s+/g, ' ').trim();

/** Your words in this row, as the page shows them, or null when they are not from you. */
function saidIn(row) {
  if (row.type !== 'user' || row.origin?.kind === 'peer') return null;
  const [item] = itemsFromRows([row], { keep: () => ({}) });
  return item?.kind === 'user' ? { text: words(item.text), at: item.at } : null;
}

/**
 * The messages Claude can go back to, oldest first.
 * rows   what it knows of the chat, from getSessionMessages
 * items  what the page shows of it
 *
 * id: the item to go back to. ids: all of your messages that go with it, because Claude reads the ones that waited together
 * as one. row: that message in Claude's file. before: the last thing it still knows then, or '' when there is nothing before it.
 * keepers: rows that know what the files were like, in the order to ask. edits: Claude may have changed files since.
 */
export function placesIn(rows, items) {
  rows = rows.filter((row) => !row.parent_tool_use_id);
  const said = [];
  let late = false; // the last message was read in the middle of a turn. Claude has no copies of the files from then
  rows.forEach((row, n) => {
    const mine = saidIn(row);
    if (!mine) return void (late = false);
    const before = rows[n - 1];
    late &&= said.at(-1).n === n - 1;
    late ||= n > 0 && isResult(before);
    // What Claude kept word for word when it shortened the chat comes along with the summary, so that has to stay.
    const possible = !late && !before?.isCompactSummary && !FORGETS.test(mine.text);
    said.push({ n, row: row.uuid, before: before?.uuid ?? '', possible, ...mine });
  });

  const yours = items.filter((item) => item.kind === 'user' && !item.by);
  const places = [];
  let end = yours.length; // the ones from here on have been found already
  for (const { n, row, before, possible, text, at } of said.reverse()) {
    const ids = find(yours, end, { row, text, at });
    if (!ids) continue;
    end = yours.findIndex((item) => item.id === ids[0]);
    if (possible) places.unshift({ id: ids[0], ids, row, before, ...filesSince(rows, n) });
  }
  return places;
}

/** The items one message in Claude's file stands for. Messages from older versions of this app have another id than there. */
function find(yours, end, { row, text, at }) {
  const isTail = (tail) => text === tail || (tail !== '' && text.endsWith(` ${tail}`));
  let first = yours.findLastIndex((item, n) => n < end && item.id === row);
  const sure = first >= 0;
  if (!sure) first = yours.findLastIndex((item, n) => n < end && item.at <= at + CLOCK && isTail(words(item.text)));
  if (first < 0) return null;
  const last = first;
  let found = words(yours[last].text);
  if (sure && !isTail(found)) return [row]; // Claude Code wrote it down in other words
  while (found !== text) {
    const more = first > 0 && [words(yours[first - 1].text), found].filter(Boolean).join(' ');
    if (!more || !isTail(more)) return null;
    first -= 1;
    found = more;
  }
  return yours.slice(first, last + 1).map((item) => item.id);
}

/** Claude copies files when it starts to answer. It does not for a command it answers by itself, but then the next message knows. */
function filesSince(rows, from) {
  const keepers = [];
  let edits = false;
  for (const row of rows.slice(from)) {
    edits = mayChangeFiles(row);
    if (edits) break;
    if (saidIn(row)) keepers.push(row.uuid);
  }
  return { keepers, edits };
}

/**
 * What Claude still knows of a chat. Claude Code only leaves the old way when the next message is written, so until then its
 * file has everything, and the app has to remember that it went back.
 * back    { row, before, at }: the message it went back to, what came right before that, and when. null: it did not go back
 * rest    what was taken back
 * went    somebody else went on from there since, so Claude knows all of it again
 * landed  the file has left the old way, so there is nothing to remember any more
 */
export function leftOf(rows, back) {
  const from = back ? rows.findIndex((row) => row.uuid === back.row) : -1;
  if (from < 0) return { rows, rest: [], went: false, landed: rows.length > 0 };
  const rest = rows.slice(from);
  const went = !back.apart && lastTime(rest) > back.at; // once the two have parted, what happens there is no longer about this one
  return { rows: went ? rows : rows.slice(0, from), rest, went, landed: false };
}

/** Whether this is Claude Code saying that it does not have the message it was told to go back to. */
export const isRefused = (text) => /No message found with message\.uuid/i.test(text ?? '');

/**
 * What undoing the file changes would do, from a chat of the SDK. Nothing changes yet.
 * keepers  see placesIn
 * row      the one to undo them with, or '' when Claude has no copies from then
 * missed   how many files Claude could not copy, so those stay as they are
 */
export async function filesToUndo(chat, keepers) {
  for (const row of keepers) {
    const found = await chat.rewindFiles(row, { dryRun: true });
    if (!found.canRewind) continue;
    return { row, paths: found.filesChanged ?? [], added: found.insertions ?? 0, removed: found.deletions ?? 0, missed: found.skippedForFailedBackup ?? 0 };
  }
  return { row: '', paths: [], added: 0, removed: 0, missed: 0 };
}

/**
 * Has Claude Code change the files back, once there are copies of what is in them now. Either all of it happens or nothing.
 * Resolves with { copies, changed, left }: the id of the copies, the files that are different now, and the ones that could not
 * be changed. null when there was nothing to undo.
 */
export async function undoFiles(chat, keepers, copies, owner) {
  const { row, paths } = await filesToUndo(chat, keepers);
  if (!paths.length) return null;
  const id = await copies.keep(owner, paths);
  try {
    const done = await chat.rewindFiles(row);
    if (!done.canRewind) throw new Error(done.error);
  } catch (error) {
    // Claude Code says it changes all of them or none, but it may have been cut off on the way.
    await copies.drop(owner, await copies.put(owner, id));
    throw new Error('The files could not be changed back, so nothing has changed. Close anything that has one of them open and try again, or go back without the files.', { cause: error });
  }
  const { changed, left } = await copies.compare(owner, id);
  if (!changed.length) await copies.drop(owner, id);
  return { copies: id, changed, left };
}

/** "a.txt, b.txt, c.txt and 2 more" */
export function namesOf(files, most = 3) {
  const names = files.map((file) => path.win32.basename(file));
  const more = names.length - most;
  if (more > 1) return `${names.slice(0, most).join(', ')} and ${more} more`;
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : (names[0] ?? '');
}

/** What the chat says afterwards. undone: from undoFiles, or null when the files were left alone. */
export function wentBack({ undone, edits }) {
  let files = '';
  if (undone && !undone.changed.length) files = ` ${namesOf(undone.left)} could not be changed back.`;
  else if (!undone && edits) files = ' The files stay as they are now.';
  return `You went back to an earlier message. Claude no longer knows what came after it.${files}`;
}

/**
 * The notice about the files, with what it says once they are put back (`other`). message: what was in the one that was gone
 * back to, because this notice can stay when the chat goes back further.
 */
export function undoneNotice({ copies, changed, left }, message) {
  const names = namesOf(changed);
  const which = message ? `“${clip(words(message), 40)}”` : 'that message';
  const stuck = left.length ? ` ${namesOf(left)} could not be changed back.` : '';
  const text = `${names} ${changed.length === 1 ? 'is as it was' : 'are as they were'} before ${which}.${stuck}`;
  return { copies, back: false, text, other: `You put ${names} back.` };
}
