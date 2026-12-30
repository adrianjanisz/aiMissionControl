// Brings the page back when it crashes. The agents run outside of it, so they never notice.
const OFTEN = 3; // crashes within SPELL ms. Then loading it again does not help
const SPELL = 60_000;

/**
 * reload()   loads the page again
 * giveUp()   it keeps crashing. Resolves with whether to try once more
 */
export function recoverFrom(contents, { reload, giveUp, now = Date.now }) {
  let crashes = [];
  contents.on('render-process-gone', async (_event, { reason }) => {
    if (reason === 'clean-exit') return;
    console.error(`The page has gone: ${reason}`);
    crashes = [...crashes.filter((at) => now() - at < SPELL), now()];
    if (crashes.length > OFTEN) {
      if (!(await giveUp())) return;
      crashes = [];
    }
    reload();
  });
}
