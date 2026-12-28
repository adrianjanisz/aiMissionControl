// A small card for when no Claude account is connected. It never asks for a password: that happens on Claude's page.
import { button, explain, h, setText } from './dom.js';

export function createSignIn({ store, bridge }) {
  const title = h('h2', { id: 'signin-title' });
  const text = h('p', { class: 'signin-text' });
  const kept = h('p', { class: 'signin-text', hidden: true });
  const problem = h('p', { class: 'problem', role: 'alert', hidden: true });
  const act = button({ class: 'btn primary' });
  const el = h('section', { class: 'signin', 'aria-labelledby': 'signin-title', hidden: true }, title, text, kept, problem, act);
  let failure = '';

  function draw() {
    const { state, message } = store.auth;
    const waiting = state === 'signing-in';
    el.hidden = state !== 'out' && !waiting;
    if (el.hidden) {
      failure = '';
      kept.hidden = true;
      el.classList.remove('asked');
      return;
    }
    setText(title, waiting ? 'Finish signing in in your browser' : 'Sign in to start your agents');
    setText(
      text,
      waiting
        ? 'Claude’s sign-in page is open there. This card closes once you are done.'
        : 'Agents run on your Claude account. You sign in on Claude’s own page in your browser, so this app never sees your password.',
    );
    setText(act, waiting ? 'Open the page again' : 'Sign in to Claude');
    act.classList.toggle('primary', !waiting);
    const wrong = failure || message;
    problem.hidden = !wrong;
    setText(problem, wrong);
  }

  act.addEventListener('click', async () => {
    failure = '';
    act.disabled = true;
    try {
      await Promise.race([bridge.signIn(), new Promise((done) => setTimeout(done, 1500))]);
    } catch (reason) {
      failure = `Could not open the sign-in page: ${explain(reason, 'try again.')}`;
    } finally {
      act.disabled = false;
      draw();
    }
  });

  store.subscribe((change) => change.type === 'auth' && draw());
  draw();

  return {
    el,
    isNeeded: () => store.auth.state === 'out' || store.auth.state === 'signing-in',
    /** Brings the card forward because something could not be done without an account. */
    ask(reason) {
      setText(kept, reason);
      kept.hidden = false;
      el.classList.remove('asked');
      void el.offsetWidth; // lets the animation play again
      el.classList.add('asked');
      act.focus({ preventScroll: true });
    },
  };
}
