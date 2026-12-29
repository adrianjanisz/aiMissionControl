// The line above the oldest message on the page: older ones are on their way, or this is where the chat starts.
import { button, h, icon } from './dom.js';

export function createTop({ retry }) {
  const el = h('div', { class: 'talk-top', role: 'status', hidden: true });
  let state = 'none';

  const lines = {
    '': () => [], // it keeps its place, so nothing below it moves when there is something to say
    loading: () => [icon('working'), 'Loading older messages'],
    failed: () => ['Older messages could not be loaded.', button({ class: 'btn', onclick: retry }, 'Try again')],
    start: (at) => [at ? `This chat started on ${new Date(at).toLocaleDateString([], { dateStyle: 'long' })}` : 'This chat starts here'],
  };

  return {
    el,
    get failed() {
      return state === 'failed';
    },
    /** 'none' (there is no conversation), '', 'loading', 'failed' or 'start', with when that was. */
    set(next, at) {
      state = next;
      el.hidden = next === 'none';
      if (!el.hidden) el.replaceChildren(...lines[next](at));
    },
  };
}
