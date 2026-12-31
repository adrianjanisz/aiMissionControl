// Every phrase that is worked out from data lives here, away from the DOM.

const STATUS_WORDS = {
  idle: 'Ready',
  working: 'Working',
  needs: 'Needs you',
  done: 'Finished',
  error: 'Stopped with an error',
};

const isOn = (helper) => helper.status === 'working';

/** Something still runs in the background, also when the turn is over. */
export const stillRuns = (agent) => agent.helpers.some(isOn);

/** Helpers are at work, and Claude goes on when they are done. A command can be a server that never ends, so it does not count. */
export const awaitsHelpers = (agent) => agent.helpers.some((helper) => isOn(helper) && helper.kind === 'helper');

export const statusWord = (agent) => (agent.status === 'done' && stillRuns(agent) ? 'Replied' : (STATUS_WORDS[agent.status] ?? agent.status));

/** What a helper or background command is doing, or how it went. */
export function helperWord({ kind, status, activity }) {
  if (status === 'done') return 'Done';
  if (status === 'error') return activity || 'Failed';
  return activity || (kind === 'command' ? 'Command running' : 'Working');
}

/** How long something has been going: "12s", "4m" or "1h 20m". */
export function spent(ms) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

/** A clock that runs: "0:09", "12:40" or "1:02:05". */
export function ticking(ms) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const two = (n) => String(n).padStart(2, '0');
  const [hours, minutes] = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60];
  return `${hours ? `${hours}:${two(minutes)}` : minutes}:${two(seconds % 60)}`;
}

/** How full Claude's memory of a chat is, 0 to 100. A chat can go a little over before Claude gets to it. */
export const memoryShare = ({ used, room }) => Math.min(100, Math.round((used / room) * 100));

export const memoryLevel = (share) => (share >= 90 ? 'high' : share >= 75 ? 'warm' : 'normal');

export function memoryWords(memory) {
  const share = memoryShare(memory);
  const then = memory.shortens
    ? 'When it is full, Claude shortens the older part to a summary. To do that now, send /compact'
    : 'When it is full, send /compact to go on';
  return `Claude’s memory of this chat is ${share}% full. ${then}`;
}

/** The same choices, words and order as in the Claude app. */
export const MODES = [
  { value: 'auto', label: 'Auto', about: 'Runs what it judges lower-risk, blocks the rest, rarely asks' },
  { value: 'default', label: 'Manual', about: 'Asks before edits and most commands' },
  { value: 'acceptEdits', label: 'Accept edits', about: 'Edits and deletes project files without asking' },
  { value: 'plan', label: 'Plan', about: 'Explores and presents a plan before editing' },
];

const EFFORT_WORDS = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra', max: 'Max' };

export const effortWord = (effort) => EFFORT_WORDS[effort] ?? effort;

/** A model's name for a small button: "Default (Opus 5.6)" becomes "Opus 5.6" when that is a model on the list. */
export function modelWord(model, list) {
  if (model.name === 'Default') return 'Default model';
  const behind = /^Default \((.+)\)$/.exec(model.name)?.[1];
  return list.some((other) => other.name === behind) ? behind : model.name;
}

/** How much of a limit is used now. Once its time is up it starts over, whatever was said before. */
export const usedNow = ({ percent, resetsAt }, now) => (resetsAt > 0 && resetsAt <= now ? 0 : percent);

/** How many midnights lie between two times. */
const daysBetween = (from, to) => Math.round((new Date(to).setHours(0, 0, 0, 0) - new Date(from).setHours(0, 0, 0, 0)) / 86_400_000);

const NIGHT = 6; // hours. That long after midnight, something from before it was still "3 h ago"

/** When a chat was last used, short: "Just now", "5 min ago", "2 h ago", "Yesterday", "3 days ago", "12 Dec". '' for never. */
export function usedWord(at, now) {
  if (!at) return '';
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  const days = daysBetween(at, now);
  if (days < 1 || hours < NIGHT) return `${hours} h ago`;
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days} days ago`;
  const sameYear = new Date(at).getFullYear() === new Date(now).getFullYear();
  return new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(!sameYear && { year: 'numeric' }) });
}

/** The same in a sentence: "Last used 5 min ago", "Last used yesterday". */
export function lastUsed(at, now) {
  const word = usedWord(at, now);
  return word && `Last used ${word.charAt(0).toLowerCase()}${word.slice(1)}`;
}

const clock = (at) => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/** "today at 5:10 PM", "Thursday at 5:00 AM", "January 9 at 5:00 AM" */
export function dayAndTime(at, now) {
  const days = daysBetween(now, at);
  if (days === 0) return `today at ${clock(at)}`;
  if (days === 1) return `tomorrow at ${clock(at)}`;
  const day = days > 1 && days < 7 ? { weekday: 'long' } : { month: 'long', day: 'numeric' };
  return `${new Date(at).toLocaleDateString([], day)} at ${clock(at)}`;
}

/** What to say under a limit. */
export function aboutLimit(limit, now) {
  const used = usedNow(limit, now);
  if (limit.resetsAt <= now) return limit.resetsAt > 0 ? 'Has just reset' : used === 0 ? 'Not used yet' : '';
  const when = dayAndTime(limit.resetsAt, now);
  if (used >= 100) return `Used up. Claude can go on ${when}`;
  return used >= 90 ? `Almost used up. Resets ${when}` : `Resets ${when}`;
}

/** "just now", "4 minutes ago", "2 hours ago" */
export function timeAgo(at, now) {
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return plural(minutes, '1 minute ago', '# minutes ago');
  return plural(Math.floor(minutes / 60), '1 hour ago', '# hours ago');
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
  { match: /^ExitPlanMode$/, say: (n) => plural(n, 'made a plan', 'made # plans') },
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

/** "1 file" or "12 files" */
export const several = (count, one, many) => (count === 1 ? `1 ${one}` : `${count.toLocaleString()} ${many}`);

/** What Claude no longer knows after going back to a message. */
export function forgotten({ messages, steps, first, shared, held }) {
  const more = [messages > 1 && several(messages - 1, 'more message', 'more messages'), steps > 0 && several(steps, 'step', 'steps')].filter(Boolean);
  const said = [`Claude forgets this message and everything after it${more.length ? `: ${more.join(' and ')}` : ''}. The message goes back into the message box.`];
  if (first) said.push('Nothing comes before it, so Claude starts over.');
  if (shared && first) said.push('The Claude app keeps the old chat.');
  else if (held) said.push('The Claude app has this chat open, so it keeps the old one and the two go separate ways. You can open this one there again afterwards.');
  else if (shared) said.push('The Claude app still shows it until you send a message here.');
  return said.join(' ');
}

/** Why going back leaves the files alone. */
export function noFiles({ edits, unsure, files }) {
  if (!edits) return 'Claude has not changed any files since then.';
  if (unsure) return 'The files could not be checked, so they stay as they are.';
  if (!files) return 'The files stay as they are, because Claude kept no copies from then.';
  return 'There is nothing to undo in the files Claude edited. What commands or helpers changed cannot be undone.';
}
