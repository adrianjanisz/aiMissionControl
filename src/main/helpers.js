// What works beside the conversation: subagents, and commands left running in the background.
import { clip, describeTool, resultText } from './describe.js';

const LINGER = 4_000; // how long a finished one stays on the map
const KEPT = 200; // steps and replies of one helper that are held. The oldest go first
const OUTPUT_LIMIT = 4_000; // characters of a step's output that are kept

const isHelper = (task) => ['local_agent', 'local_workflow'].includes(task.task_type) || Boolean(task.subagent_type);

/** `"Check links" is` or `"Check links" and 2 more are`, with the verb for one and for several. */
export function listed([first, ...rest], one = '', many = one) {
  return (rest.length ? `"${first}" and ${rest.length} more ${many}` : `"${first}" ${one}`).trim();
}

/** One for each agent. It reads the SDK's task messages and keeps the Helper[] of docs/CONTRACT.md. */
export class Helpers {
  #all = new Map(); // task id -> { view, run, toolUseId, background, stopping, timer, items }
  #front = new Map(); // commands the turn is waiting for. They only count once they are moved to the background
  #cwd;
  #onChange;
  #onItem;
  #onEnd;

  /**
   * cwd()         the agent's folder, to shorten paths
   * onChange()    `views` changed
   * onItem(id, item)  a helper did or said something, or a step of it is over
   * onEnd(ended)  one that ran in the background ended: { id, name, kind, toolUseId, how, summary }.
   *               how is 'completed', 'failed', 'stopped' or 'by you'
   */
  constructor({ cwd, onChange, onItem, onEnd }) {
    this.#cwd = cwd;
    this.#onChange = onChange;
    this.#onItem = onItem;
    this.#onEnd = onEnd;
  }

  get views() {
    return [...this.#all.values()].map((task) => task.view);
  }

  /** The names of what still runs. */
  get running() {
    return this.views.filter((view) => view.status === 'working').map((view) => view.name);
  }

  /** Their ids. */
  get runningIds() {
    return this.views.filter((view) => view.status === 'working').map((view) => view.id);
  }

  isRunning = (id) => this.#all.get(id)?.view.status === 'working';

  /** It works on its own, and goes on when the turn ends. */
  isBehind = (id) => this.isRunning(id) && this.#all.get(id).background;

  name = (id) => this.#all.get(id)?.view.name ?? '';

  /** { view, toolUseId, items }, or undefined when it is no longer kept. items is what a helper did, and empty for a command. */
  get = (id) => this.#all.get(id);

  /** The step of a helper with this id, or undefined. Helpers can leave commands running too. */
  step(toolUseId) {
    for (const { items } of this.#all.values()) {
      const step = items.findLast((item) => item.id === toolUseId);
      if (step) return step;
    }
    return undefined;
  }

  /** The user wants this one to stop, or changed their mind because it did not work. */
  setStopping(id, stopping) {
    const task = this.#all.get(id);
    if (task) task.stopping = stopping;
  }

  receive(message) {
    if (message.ambient || message.skip_transcript) return;
    const { task_id: id } = message;
    if (message.subtype === 'task_started') {
      // Most commands are over in a moment, and nobody has to hear of them.
      if (message.is_backgrounded === false && !isHelper(message)) this.#front.set(id, { ...message, startedAt: Date.now() });
      else this.#start(message, message.is_backgrounded !== false);
    } else if (message.subtype === 'task_updated' && message.patch?.is_backgrounded) {
      if (this.#front.has(id)) this.#start(this.#front.get(id), true);
      else if (this.#all.has(id)) this.#all.get(id).background = true;
    } else if (message.subtype === 'task_notification') {
      this.#front.delete(id);
      const task = this.#all.get(id);
      const late = message.run_id && task?.run && message.run_id < task.run; // about an earlier run of the same one
      if (task?.view.status === 'working' && !late) this.#end(task, message.status, message.summary);
    } else if (message.subtype === 'background_tasks_changed') {
      this.#compare(message.tasks.filter((entry) => !entry.ambient));
    }
  }

  /** Takes a message out of a helper's own conversation. */
  hear({ type, uuid, agent_id: id, parent_tool_use_id: toolUseId, message }) {
    const task = this.#all.get(id) ?? [...this.#all.values()].find((other) => other.toolUseId === toolUseId);
    if (!task || !Array.isArray(message.content)) return;
    message.content.forEach((block, n) => {
      if (type === 'assistant' && block.type === 'text' && block.text.trim()) {
        this.#put(task, { id: `${uuid}-${n}`, kind: 'assistant', text: block.text, streaming: false, at: Date.now() });
        this.#setActivity(task, 'Writing a reply');
      } else if (type === 'assistant' && block.type === 'tool_use') {
        const { doing, detail } = describeTool(block.name, block.input, this.#cwd());
        this.#put(task, { id: block.id, kind: 'tool', tool: block.name, title: doing, detail, status: 'running', output: '', at: Date.now() });
        this.#setActivity(task, doing);
      } else if (type === 'user' && block.type === 'tool_result') {
        const step = task.items.findLast((item) => item.id === block.tool_use_id);
        if (step) this.#put(task, { ...step, status: block.is_error ? 'error' : 'ok', output: resultText(block.content, OUTPUT_LIMIT) });
      }
    });
  }

  /** The turn is over, so nothing it was waiting for still runs. */
  turnOver() {
    this.#front.clear();
    for (const task of this.#all.values()) if (task.view.status === 'working' && !task.background) this.#end(task, 'stopped');
  }

  clear() {
    for (const task of this.#all.values()) clearTimeout(task.timer);
    this.#all.clear();
    this.#front.clear();
  }

  #setActivity(task, activity) {
    if (task.view.status !== 'working' || task.view.activity === activity) return;
    task.view = { ...task.view, activity };
    this.#onChange();
  }

  #put(task, item) {
    const at = task.items.findLastIndex((other) => other.id === item.id);
    if (at < 0) task.items.push(item);
    else task.items[at] = item;
    if (task.items.length > KEPT) task.items.shift();
    this.#onItem(task.view.id, item);
  }

  #start(entry, background) {
    const known = this.#all.get(entry.task_id);
    if (known?.view.status === 'working') {
      // The full list can come before the message that it started.
      known.toolUseId ??= entry.tool_use_id;
      this.#putPrompt(known, entry);
      return;
    }
    clearTimeout(known?.timer);
    this.#front.delete(entry.task_id);
    const kind = isHelper(entry) ? 'helper' : 'command';
    const task = {
      run: entry.run_id,
      toolUseId: entry.tool_use_id,
      background,
      stopping: false,
      timer: null,
      items: known?.items ?? [],
      view: {
        id: entry.task_id,
        name: clip(String(entry.description ?? '').replace(/\s+/g, ' ').trim(), 60) || (kind === 'helper' ? 'Helper' : 'Command'),
        kind,
        status: 'working',
        activity: '',
        startedAt: entry.startedAt ?? Date.now(),
      },
    };
    this.#all.set(entry.task_id, task);
    this.#onChange();
    this.#putPrompt(task, entry);
  }

  /** What Claude asked it to do comes first. */
  #putPrompt(task, { prompt, run_id: run = '' }) {
    if (task.view.kind === 'helper' && prompt) this.#put(task, { id: `ask-${task.view.id}-${run}`, kind: 'user', by: 'Claude', text: prompt, at: Date.now() });
  }

  /** `tasks` is everything that runs in the background now, so a message that got lost never leaves one running here for good. */
  #compare(tasks) {
    const now = new Map(tasks.map((entry) => [entry.task_id, entry]));
    for (const [id, entry] of now) {
      const known = this.#all.get(id);
      if (known?.view.status === 'working') known.background = true;
      else if (!known || known.run !== entry.run_id) this.#start({ ...this.#front.get(id), ...entry }, true);
    }
    for (const [id, task] of this.#all) {
      if (task.view.status !== 'working' || !task.background || now.has(id)) continue;
      this.#all.delete(id);
      this.#onChange();
    }
  }

  #end(task, result, summary = '') {
    const how = ['completed', 'stopped'].includes(result) ? result : 'failed';
    const [status, activity] = { completed: ['done', ''], stopped: ['error', 'Stopped'], failed: ['error', 'Failed'] }[how];
    task.view = { ...task.view, status, activity };
    const { id } = task.view;
    // Steps that were cut off never report back.
    for (const item of task.items) if (item.status === 'running') this.#put(task, { ...item, status: 'error' });
    task.timer = setTimeout(() => {
      this.#all.delete(id);
      this.#onChange();
    }, LINGER);
    task.timer.unref?.();
    this.#onChange();
    if (!task.background) return; // the turn was waiting for it, and shows how it went
    this.#onEnd({ id, name: task.view.name, kind: task.view.kind, toolUseId: task.toolUseId, how: task.stopping ? 'by you' : how, summary });
  }
}
