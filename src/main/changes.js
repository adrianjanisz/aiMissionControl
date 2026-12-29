// What an edit did to a file, line by line, as the page shows it: { added, removed, lines }.

const CONTEXT = 3; // lines around a change that did not change
const MAX_LINES = 400;
const MAX_CHARS = 20_000; // of all lines together
const MAX_LINE = 500; // characters of one line
const MAX_WORK = 1_000_000; // comparisons. Two very different long texts are shown as all old, then all new

const split = (text) => {
  const lines = String(text ?? '').split(/\r?\n/);
  if (lines.at(-1) === '') lines.pop(); // the end of the last line, not one more
  return lines;
};
const all = (kind, text) => split(text).map((line) => ({ kind, text: line }));

/** Every line of both texts, in order: kept (' '), taken out ('-') or put in ('+'). */
export function compare(before, after) {
  const old = split(before);
  const now = split(after);
  let start = 0;
  while (start < old.length && start < now.length && old[start] === now[start]) start++;
  let end = 0;
  while (end < old.length - start && end < now.length - start && old.at(-1 - end) === now.at(-1 - end)) end++;
  const a = old.slice(start, old.length - end);
  const b = now.slice(start, now.length - end);

  const middle = [];
  let i = 0;
  let j = 0;
  if (a.length * b.length <= MAX_WORK) {
    // common[i][j]: how many lines a[i..] and b[j..] have in common, at most.
    const width = b.length + 1;
    const common = new Uint16Array((a.length + 1) * width);
    for (let x = a.length - 1; x >= 0; x--) {
      for (let y = b.length - 1; y >= 0; y--) {
        common[x * width + y] = a[x] === b[y] ? common[(x + 1) * width + y + 1] + 1 : Math.max(common[(x + 1) * width + y], common[x * width + y + 1]);
      }
    }
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) {
        middle.push({ kind: ' ', text: a[i++] });
        j++;
      } else if (common[(i + 1) * width + j] >= common[i * width + j + 1]) middle.push({ kind: '-', text: a[i++] });
      else middle.push({ kind: '+', text: b[j++] });
    }
  }
  while (i < a.length) middle.push({ kind: '-', text: a[i++] });
  while (j < b.length) middle.push({ kind: '+', text: b[j++] });
  const same = (lines) => lines.map((text) => ({ kind: ' ', text }));
  return [...same(old.slice(0, start)), ...middle, ...same(old.slice(old.length - end))];
}

/** Leaves out what is far from any change. */
function nearChanges(lines) {
  const near = new Set();
  lines.forEach((line, n) => {
    if (line.kind !== ' ') for (let k = n - CONTEXT; k <= n + CONTEXT; k++) near.add(k);
  });
  const kept = [];
  lines.forEach((line, n) => {
    if (near.has(n)) kept.push(line);
    else if (near.has(n - 1)) kept.push({ kind: '…', text: '' });
  });
  if (kept.at(-1)?.kind === '…') kept.pop();
  return kept;
}

const together = (parts) => parts.flatMap((lines, n) => (n ? [{ kind: '…', text: '' }, ...lines] : lines));

/** Claude Code's own list of what changed. Its lines are whole, and it knows where in the file they are. */
const fromPatch = (patch) =>
  together(
    patch.map(({ lines }) =>
      // "\ No newline at end of file" is not a line of the file.
      lines.filter((line) => line[0] !== '\\').map((line) => ({ kind: line[0] === '+' || line[0] === '-' ? line[0] : ' ', text: line.slice(1).replace(/\r$/, '') })),
    ),
  );

function sum(every) {
  const count = (kind) => every.reduce((total, line) => total + (line.kind === kind), 0);
  const added = count('+');
  const removed = count('-');
  if (added + removed === 0) return undefined;

  const lines = [];
  let chars = 0;
  for (const { kind, text } of every) {
    const short = text.length > MAX_LINE ? `${text.slice(0, MAX_LINE)}…` : text;
    chars += short.length;
    if (lines.length >= MAX_LINES || chars > MAX_CHARS) break;
    lines.push({ kind, text: short });
  }
  const left = every.length - lines.length;
  if (left > 0) lines.push({ kind: '…', text: `${left.toLocaleString('en')} more ${left === 1 ? 'line' : 'lines'}, not shown here` });
  return { added, removed, lines };
}

/** What Claude asked for. undefined: no edit, or it takes the result to know (Write can replace what was there). */
export function changeAsked(tool, input) {
  if (tool === 'Edit') return sum(nearChanges(compare(input?.old_string, input?.new_string)));
  if (tool === 'MultiEdit') return sum(together((input?.edits ?? []).map((edit) => nearChanges(compare(edit.old_string, edit.new_string)))));
  if (tool === 'NotebookEdit' && input?.edit_mode === 'insert') return sum(all('+', input.new_source));
  return undefined;
}

/** What was really done, from the result of the step (tool_use_result). undefined: it does not say. */
export function changeMade(result) {
  if (!result) return undefined;
  if (result.structuredPatch?.length) return sum(fromPatch(result.structuredPatch));
  if (result.type === 'create' && typeof result.content === 'string') return sum(all('+', result.content));
  if (typeof result.old_source === 'string') return sum(nearChanges(compare(result.old_source, result.edit_mode === 'delete' ? '' : result.new_source)));
  return undefined;
}

// Both of these are spread into a step, so one that does not change a file is left as it is.

export function asked(tool, input) {
  const change = changeAsked(tool, input);
  return change ? { change } : {};
}

/** Once a step is over. made: the change its result tells of. Without one, what was asked for stands, unless it failed. */
export function settled(step, failed, made) {
  if (failed) return step.change ? { change: undefined } : {};
  return made ? { change: made } : {};
}
