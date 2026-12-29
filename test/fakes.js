export const tick = (ms = 5) => new Promise((done) => setTimeout(done, ms));

/** Stands in for the SDK. The test decides what Claude says. */
export function fakeClaude() {
  const runs = [];
  function query({ prompt, options }) {
    const out = [];
    let wake = () => {};
    let ended = false;
    let failure = null;
    const run = {
      options, received: [], models: [], efforts: [], interrupted: 0, closed: false,
      say(message) { out.push({ session_id: 'session-1', ...message }); wake(); },
      die(error) { failure = error; ended = true; wake(); },
      ask: (tool, input, context = {}) => options.canUseTool(tool, input, { requestId: `r${Math.random()}`, ...context }),
    };
    runs.push(run);
    (async () => { for await (const message of prompt) run.received.push(message.message.content); })();
    const generator = (async function* () {
      for (;;) {
        if (out.length) yield out.shift();
        else if (failure) throw failure;
        else if (ended) return;
        else await new Promise((done) => (wake = done));
      }
    })();
    return Object.assign(generator, {
      interrupt: async () => { run.interrupted++; },
      setPermissionMode: async (mode) => { if (run.refuse) throw new Error(run.refuse); return { mode }; },
      setModel: async (model) => void run.models.push(model),
      applyFlagSettings: async ({ effortLevel }) => void run.efforts.push(effortLevel),
      supportedCommands: async () => { if (run.closed) throw new Error('closed'); return run.commands ?? []; },
      close: () => { run.closed = true; ended = true; wake(); },
    });
  }
  return { query, runs };
}

export const start = (id) => ({ type: 'stream_event', parent_tool_use_id: null, event: { type: 'message_start', message: { id } } });
export const open = { type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } } };
export const delta = (text) => ({ type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } } });
export const says = (id, ...content) => ({ type: 'assistant', parent_tool_use_id: null, message: { id, content } });
export const ok = { type: 'result', subtype: 'success', is_error: false, result: '' };
