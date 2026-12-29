// The message box. Each agent keeps its own unsent draft.
import { createCommands } from './commands.js';
import { createDictation } from './dictation.js';
import { button, explain, h, icon } from './dom.js';
import { createDrafts } from './drafts.js';

export function createComposer({ bridge, onSend, onStop, blocked }) {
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
    deliver: (agentId, change) => setDraft(agentId, change(drafts.get(agentId).text)),
    onChange: () => draw(),
  });
  const el = h(
    'form',
    { class: 'compose' },
    error,
    h('div', { class: 'compose-box' }, commands.el, input, h('div', { class: 'compose-row' }, hint, stop, commands.opener, dictation.el, send)),
  );

  const drafts = createDrafts({ bridge, onLoad: (agentId) => agentId === id && show() });
  const problems = new Map(); // agent id -> text
  let id = null;
  let locked = false; // the Claude app is working on this chat
  let typedAt = 0;

  function draw() {
    const problem = problems.get(id) ?? '';
    error.hidden = problem === '';
    error.textContent = problem;
    // Not while speaking: the message would go without what is being said.
    send.disabled = locked || dictation.active || input.value.trim() === '';
  }

  /** Puts the draft of the agent on screen into the box. */
  function show() {
    const { text } = drafts.get(id);
    if (input.value !== text) input.value = text;
    draw();
  }

  function setDraft(agentId, text) {
    drafts.set(agentId, { text });
    if (agentId === id) show();
  }

  async function submit() {
    const text = input.value.trim();
    if (!text || id === null || locked || dictation.active) return;
    const to = id;
    if (blocked()) {
      problems.set(to, 'Sign in to Claude first. Your message stays here.');
      draw();
      return;
    }
    problems.delete(to);
    await drafts.whileSending(to, async () => {
      setDraft(to, '');
      try {
        await onSend(to, text);
      } catch (reason) {
        const since = drafts.get(to).text;
        problems.set(to, `Not sent: ${explain(reason, 'something went wrong. Try again.')}`);
        setDraft(to, since ? `${text}\n\n${since}` : text);
      }
    });
  }

  input.addEventListener('input', () => {
    typedAt = performance.now();
    drafts.set(id, { text: input.value });
    problems.delete(id);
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
    /** True while someone is in the middle of writing, so nothing should take the focus away. */
    isBusy: () => dictation.active || (document.activeElement === input && (input.value !== '' || performance.now() - typedAt < 1500)),
    forget(agentId) {
      dictation.cancel(agentId);
      drafts.forget(agentId);
      problems.delete(agentId);
    },
    setAgent(agentId) {
      dictation.leave();
      commands.leave();
      id = agentId;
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
