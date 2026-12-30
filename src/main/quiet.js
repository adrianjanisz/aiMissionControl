// Asking Claude Code something without sending a message. That costs nothing, only the moment it takes to start.
const PATIENCE = 20_000;

/** Gives up on an answer that never comes. */
export function within(answer, ms = PATIENCE) {
  let timer;
  const late = new Promise((_done, fail) => {
    timer = setTimeout(() => fail(new Error('Claude did not answer in time.')), ms);
  });
  return Promise.race([answer, late]).finally(() => clearTimeout(timer));
}

/** Starts a chat that stays silent and is closed again as soon as `what` has its answer from it. */
export async function askQuietly(query, options, what, patience) {
  let letGo;
  const silence = (async function* () {
    await new Promise((done) => (letGo = done));
  })();
  const chat = query({ prompt: silence, options: { settingSources: ['user'], permissionMode: 'default', ...options } });
  try {
    return await within(what(chat), patience);
  } finally {
    letGo?.();
    chat.close();
  }
}
