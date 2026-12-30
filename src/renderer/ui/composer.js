// The message box. Each agent keeps its own unsent draft, with its pictures and files.
import { createAttachments } from './attachments.js';
import { createCommands } from './commands.js';
import { createDictation } from './dictation.js';
import { button, explain, h, icon } from './dom.js';
import { createDrafts } from './drafts.js';

const FRESH = 4 * 60_000; // ms. Claude stays ready a little longer than this

/** onWrite(id): a message for this agent is being written. Called once, and again after a while */
export function createComposer({ bridge, viewer, onSend, onStop, onWrite, blocked }) {
  const input = h('textarea', { class: 'compose-input', rows: 1, 'aria-label': 'Message', 'aria-describedby': 'compose-hint compose-error' });
  const hint = h('span', { class: 'compose-hint', id: 'compose-hint' });
  const stop = button({ class: 'btn compose-stop', hidden: true }, icon('stop'), 'Stop');
  const send = h('button', { type: 'submit', class: 'btn primary compose-send', 'aria-label': 'Send', title: 'Send (Enter)' }, icon('send'));
  const error = h('p', { class: 'problem', id: 'compose-error', role: 'alert', hidden: true });
  const commands = createCommands({ bridge, input, owner: () => id }); // first, so its keys come before Enter sends
  const dictation = createDictation({
    bridge,
    input,
    owner: () => id,
    deliver: (agentId, change) => setDraft(agentId, { text: change(drafts.get(agentId).text) }),
    onChange() {
      if (dictation.active) writing();
      draw();
    },
  });
  const drafts = createDrafts({ bridge, onLoad: (agentId) => agentId === id && show() });
  const attachments = createAttachments({ bridge, drafts, viewer, onChange: () => draw() });
  const el = h(
    'form',
    { class: 'compose' },
    error,
    h('div', { class: 'compose-box' }, commands.el, attachments.el, input, h('div', { class: 'compose-row' }, hint, stop, commands.opener, attachments.button, dictation.el, send)),
    attachments.problem,
  );

  const problems = new Map(); // agent id -> text
  let id = null;
  let locked = false; // the Claude app is working on this chat
  let typedAt = 0;
  const written = new Map(); // agent id -> when onWrite was last called for it
  const onceReady = new Set(); // agents whose message goes as soon as its pictures and files are ready

  function draw() {
    const problem = problems.get(id) ?? '';
    error.hidden = problem === '';
    error.textContent = problem;
    // Not while speaking: the message would go without what is being said.
    send.disabled = locked || dictation.active || (input.value.trim() === '' && attachments.count() === 0);
  }

  /** Puts the draft of the agent on screen into the box. */
  function show() {
    const { text } = drafts.get(id);
    if (input.value !== text) input.value = text;
    attachments.draw();
    draw();
  }

  function writing() {
    if (locked || Date.now() - (written.get(id) ?? 0) < FRESH) return;
    written.set(id, Date.now());
    onWrite(id);
  }

  function setDraft(agentId, changes) {
    drafts.set(agentId, changes);
    if (agentId === id) show();
  }

  /** Puts a message that comes back above what was written since. */
  function putInFront(agentId, { text, pictures, files }) {
    const since = drafts.get(agentId);
    setDraft(agentId, { text: [text, since.text].filter(Boolean).join('\n\n'), pictures: [...pictures, ...since.pictures], files: [...files, ...since.files] });
  }

  async function submit() {
    if (id === null || locked || dictation.active) return;
    const to = id;
    if (attachments.isWaiting(to)) {
      if (onceReady.has(to)) return;
      onceReady.add(to);
      await attachments.ready(to);
      onceReady.delete(to);
      if (attachments.hasProblem(to)) return; // it would go without one of them
    }
    const { pictures, files } = drafts.get(to);
    const text = drafts.get(to).text.trim();
    if (!text && !pictures.length && !files.length) return;
    if (blocked()) {
      problems.set(to, 'Sign in to Claude first. Your message stays here.');
      draw();
      return;
    }
    problems.delete(to);
    attachments.clearProblem(to);
    written.set(to, Date.now());
    await drafts.whileSending(to, async () => {
      setDraft(to, { text: '', pictures: [], files: [] });
      try {
        await onSend(to, text, pictures.map((picture) => picture.id), files.map((file) => file.id));
      } catch (reason) {
        problems.set(to, `Not sent: ${explain(reason, 'something went wrong. Try again.')}`);
        putInFront(to, { text, pictures, files });
      }
    });
  }

  input.addEventListener('input', () => {
    typedAt = performance.now();
    drafts.set(id, { text: input.value });
    if (input.value.trim()) writing();
    problems.delete(id);
    attachments.clearProblem(id);
    draw();
  });
  input.addEventListener('keydown', (event) => {
    typedAt = performance.now();
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    if (!event.repeat) submit();
  });
  el.addEventListener('submit', (event) => {
    event.preventDefault();
    submit();
    input.focus();
  });
  stop.addEventListener('click', async () => {
    const at = id;
    stop.disabled = true;
    input.focus();
    try {
      await onStop(at);
    } catch (reason) {
      problems.set(at, `Could not stop it: ${explain(reason, 'something went wrong.')}`);
      draw();
    } finally {
      stop.disabled = false;
    }
  });

  return {
    el,
    input,
    /** A message you went back to, to be changed and sent again. */
    takeBack(agentId, message) {
      putInFront(agentId, message);
      if (agentId !== id) return;
      input.focus({ preventScroll: true });
      input.setSelectionRange(message.text.length, message.text.length);
    },
    /** Files can be dropped anywhere on this element. */
    takeDrops: (place) => attachments.listen(place, input),
    /** True while someone is in the middle of writing, so nothing should take the focus away. */
    isBusy: () => dictation.active || (document.activeElement === input && (!send.disabled || input.value !== '' || performance.now() - typedAt < 1500)),
    forget(agentId) {
      dictation.cancel(agentId);
      attachments.forget(agentId);
      drafts.forget(agentId);
      problems.delete(agentId);
      written.delete(agentId);
    },
    setAgent(agentId) {
      dictation.leave();
      commands.leave();
      id = agentId;
      attachments.setAgent(agentId);
      show();
      drafts.load(agentId);
    },
    /** elsewhere: the Claude app is busy with this chat, so nothing can be sent or stopped from here. */
    setStatus(status, elsewhere) {
      const running = status === 'working' || status === 'needs';
      locked = running && Boolean(elsewhere);
      stop.hidden = !running || locked;
      hint.textContent = locked ? 'In use in the Claude app' : running ? 'Will be read next' : '';
      input.placeholder = locked ? 'You can send this when Claude is done there' : running ? 'Add something' : 'Write a message';
      draw();
    },
  };
}
