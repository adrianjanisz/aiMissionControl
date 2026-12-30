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
      options, received: [], ids: [], undone: [], models: [], efforts: [], stopped: [], printed: {}, interrupted: 0, closed: false,
      say(message) { out.push({ session_id: 'session-1', ...message }); wake(); },
      die(error) { failure = error; ended = true; wake(); },
      ask: (tool, input, context = {}) => options.canUseTool(tool, input, { requestId: `r${Math.random()}`, ...context }),
    };
    runs.push(run);
    (async () => { for await (const message of prompt) { run.received.push(message.message.content); run.ids.push(message.uuid); } })();
    const generator = (async function* () {
      for (;;) {
        if (out.length) yield out.shift();
        else if (failure) throw failure;
        else if (ended) return;
        else await new Promise((done) => (wake = done));
      }
    })();
    return Object.assign((run.query = generator), {
      interrupt: async () => { run.interrupted++; },
      setPermissionMode: async (mode) => { if (run.refuse) throw new Error(run.refuse); return { mode }; },
      setModel: async (model) => void run.models.push(model),
      applyFlagSettings: async ({ effortLevel }) => void run.efforts.push(effortLevel),
      supportedCommands: async () => { if (run.closed) throw new Error('closed'); return run.commands ?? []; },
      // The test sets run.rewind, or claude.rewind for a chat that is only opened to ask.
      rewindFiles: async (id, { dryRun = false } = {}) => { if (!dryRun) run.undone.push(id); return (run.rewind ?? claude.rewind)(id, dryRun); },
      stopTask: async (id) => { if (run.stuck) throw new Error(run.stuck); run.stopped.push(id); },
      getTaskOutput: async (id) => ({ output: run.printed[id] ?? '', truncated: false }),
      close: () => { run.closed = true; ended = true; wake(); },
    });
  }
  const claude = { query, runs, rewind: () => ({ canRewind: false }) };
  return claude;
}

export const start = (id) => ({ type: 'stream_event', parent_tool_use_id: null, event: { type: 'message_start', message: { id } } });
export const open = { type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } } };
export const delta = (text) => ({ type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } } });
export const says = (id, ...content) => ({ type: 'assistant', parent_tool_use_id: null, message: { id, content } });
/** What the SDK says when a subagent starts, or a command that is left running in the background. */
export const started = (id, name, extra = {}) => ({ type: 'system', subtype: 'task_started', task_id: id, tool_use_id: `t-${id}`, description: name, is_backgrounded: true, task_type: 'local_agent', ...extra });
export const command = (id, name) => started(id, name, { task_type: 'local_bash' });
export const ended = (id, status = 'completed', summary = '') => ({ type: 'system', subtype: 'task_notification', task_id: id, tool_use_id: `t-${id}`, status, summary });
export const live = (...tasks) => ({ type: 'system', subtype: 'background_tasks_changed', tasks: tasks.map(({ task_id, task_type, description, run_id }) => ({ task_id, task_type, description, run_id })) });
export const ok = { type: 'result', subtype: 'success', is_error: false, result: '' };
