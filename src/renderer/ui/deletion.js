// The question before a chat is deleted: what goes, what stays, and whether its folder goes with it.
import { button, explain, h, setText } from './dom.js';
import { baseName, fileCount } from './words.js';

export function createDeletion({ bridge, id, onKeep, onStart, onFailed }) {
  const busy = h('p', { class: 'delete-line', hidden: true }, 'It has not finished, so it will be stopped.');
  const facts = h('div', { 'aria-live': 'polite' }, h('p', { class: 'soft' }, 'Checking its folder…'));
  const problem = h('p', { class: 'problem', role: 'alert', hidden: true });
  const remove = button({ class: 'btn danger', 'aria-disabled': 'true' }, 'Delete');
  const keep = button({ class: 'btn', onclick: onKeep }, 'Keep');
  const el = h(
    'div',
    { class: 'menu-confirm', role: 'group', 'aria-labelledby': 'delete-title' },
    h('p', { class: 'delete-title', id: 'delete-title' }, 'Delete this chat?'),
    busy,
    facts,
    problem,
    h('div', { class: 'ask-row' }, remove, keep),
  );

  let folder = null; // the checkbox, when the folder may go too
  let known = false; // what would happen is on the page
  let running = false;
  let failure = '';

  function draw() {
    setText(remove, running ? 'Deleting…' : 'Delete');
    // Not `disabled`: that would drop the focus out of the panel.
    remove.setAttribute('aria-disabled', String(running || !known));
    remove.setAttribute('aria-busy', String(running));
    keep.disabled = running;
    if (folder) folder.disabled = running;
    problem.hidden = failure === '';
    setText(problem, failure);
  }

  function show(it) {
    const named = () => h('span', { class: 'delete-folder', title: it.folder }, baseName(it.folder));
    const all = 'The chat and what Claude remembers of it are deleted.';
    const lines = [];
    if (it?.claude) lines.push(h('p', { class: 'delete-line' }, 'It is the same chat as in the Claude app. Its messages are gone there too, but the app may still list it. To only take it off the map, choose Hide from map instead.'));
    if (!it) lines.push(h('p', { class: 'delete-line' }, 'Its folder could not be checked, so the folder stays. Only the chat is deleted, with what Claude remembers of it.'));
    else if (!it.made) lines.push(h('p', { class: 'delete-line' }, 'Your folder ', named(), ' stays. Only the chat is deleted, with what Claude remembers of it.'));
    else if (it.shared) lines.push(h('p', { class: 'delete-line' }, all), h('p', { class: 'delete-line' }, 'The folder ', named(), ' stays because another agent uses it.'));
    else {
      folder = h('input', { type: 'checkbox', checked: true });
      const about = h('span', { class: 'pick-about' }, named(), h('span', { class: 'delete-count' }, fileCount(it.files)));
      lines.push(
        h('p', { class: 'delete-line' }, all),
        h('div', { class: 'picks' }, h('label', { class: 'pick' }, folder, h('span', { class: 'pick-text' }, h('span', { class: 'pick-label' }, 'Also delete its folder'), about))),
      );
    }
    lines.push(h('p', { class: 'soft' }, 'Everything deleted goes to the Recycle Bin.'));
    facts.replaceChildren(...lines);
    known = true;
    draw();
  }

  async function run() {
    if (running || !known) return;
    running = true;
    failure = '';
    draw();
    onStart();
    try {
      await bridge.remove(id, { folder: folder?.checked ?? false });
      // The panel closes when the agent is gone, so this stays as it is until then.
    } catch (reason) {
      running = false;
      failure = `Could not delete it: ${explain(reason, 'something went wrong. Try again.')}`;
      draw();
      onFailed(failure);
    }
  }

  remove.addEventListener('click', run);
  // Nothing can be deleted before this has answered. Without an answer the folder is left alone.
  Promise.resolve()
    .then(() => bridge.removal(id))
    .then(show, () => show(null));

  return {
    el,
    focus: () => (running ? remove : keep).focus(),
    setBusy: (isBusy) => (busy.hidden = !isBusy),
  };
}
