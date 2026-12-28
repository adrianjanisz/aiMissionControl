// The chats that were taken off the map, and the way back. Only there when there are any.
import { button, explain, h, setText } from './dom.js';
import { baseName } from './words.js';

export function createHidden({ bridge }) {
  const opener = button({ class: 'count', 'aria-expanded': 'false', title: 'Chats you took off the map' });
  const list = h('ul', { class: 'hidden-list' });
  const problem = h('p', { class: 'problem', role: 'alert', hidden: true });
  const pop = h('div', { class: 'hidden-pop', role: 'group', 'aria-label': 'Hidden chats', hidden: true }, list, problem);
  const el = h('div', { class: 'hidden', hidden: true }, opener, pop);

  function say(text) {
    setText(problem, text);
    problem.hidden = text === '';
  }

  function row(chat) {
    const show = button({ class: 'btn', 'aria-label': `Show ${chat.name}`, onclick: () => bring(chat, show) }, 'Show');
    const about = h('span', { class: 'hidden-about' }, h('span', null, chat.name), h('span', { class: 'hidden-folder' }, baseName(chat.cwd)));
    about.title = chat.cwd;
    return h('li', null, about, show);
  }

  async function bring(chat, show) {
    say('');
    show.disabled = true;
    try {
      await bridge.unhide(chat.id);
    } catch (reason) {
      show.disabled = false;
      say(`Could not show it: ${explain(reason, 'something went wrong. Try again.')}`);
    }
  }

  async function draw() {
    const chats = await bridge.hidden();
    const hadFocus = pop.contains(document.activeElement) || (!pop.hidden && document.activeElement === document.body);
    el.hidden = chats.length === 0;
    if (el.hidden) close(false);
    setText(opener, `${chats.length} hidden`);
    list.replaceChildren(...chats.map(row));
    if (hadFocus && !pop.hidden) list.querySelector('button').focus();
  }

  function close(refocus = true) {
    if (pop.hidden) return false;
    pop.hidden = true;
    say('');
    opener.setAttribute('aria-expanded', 'false');
    if (refocus) opener.focus();
    return true;
  }

  opener.addEventListener('click', () => {
    if (close()) return;
    pop.hidden = false;
    opener.setAttribute('aria-expanded', 'true');
    list.querySelector('button')?.focus();
  });
  document.addEventListener('pointerdown', (event) => !el.contains(event.target) && close(false));

  const redraw = () => draw().catch(() => {}); // the next change draws it again
  bridge.onEvent((event) => event.type === 'hidden' && redraw());
  redraw();

  return {
    el,
    /** Closes the list. False when it was not open. */
    back: () => close(),
  };
}
