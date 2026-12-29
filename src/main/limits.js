// How much of the Claude plan is used: the 5-hour limit, the weekly one, and those for single models.
// The SDK calls this answer experimental, so anything in it that looks different counts as "not known".
import { within } from './quiet.js';

const REST = 60_000; // the least time between two questions. Claude Code itself repeats an answer for that long
const USUAL = 5 * 60_000; // how often it asks while nothing else gives a reason to
const TOO_OLD = 60 * 60_000; // after this long without an answer the old numbers are no longer worth showing

const NAMES = { five_hour: '5-hour', seven_day: 'Weekly', seven_day_opus: 'Weekly, Opus', seven_day_sonnet: 'Weekly, Sonnet' };

/** share: 0 to 1. Only a limit that is really reached reads 100. */
function toLimit(id, name, share, resetsAt, at) {
  if (!Number.isFinite(share) || share < 0) return [];
  return [{ id, name, percent: share >= 1 ? 100 : Math.min(99, Math.round(share * 100)), resetsAt: resetsAt > 0 ? resetsAt : 0, at }];
}

/** The answer of the SDK's usage call as the Limits in docs/CONTRACT.md. Empty when it says nothing about a plan. */
export function toLimits(usage, at) {
  const found = usage?.rate_limits;
  if (!usage?.rate_limits_available || !found) return [];
  const models = Array.isArray(found.model_scoped) ? found.model_scoped.filter((row) => row?.display_name) : [];
  const rows = [
    ...Object.entries(NAMES).map(([id, name]) => [id, name, found[id]]),
    ...models.map((row) => [`model ${row.display_name}`, `Weekly, ${row.display_name}`, row]),
  ];
  const limits = rows.flatMap(([id, name, row]) =>
    typeof row?.utilization === 'number' ? toLimit(id, name, row.utilization / 100, Date.parse(row.resets_at ?? ''), at) : [],
  );
  return limits.filter((limit, n) => limits.findIndex((other) => other.name === limit.name) === n);
}

/** What a running chat hears about the limits (SDKRateLimitInfo). It counts in shares and seconds. */
export function limitsHeard(info, at) {
  const windows = info?.unifiedWindows ?? { [info?.rateLimitType]: info };
  return Object.entries(NAMES).flatMap(([id, name]) => {
    const row = windows[id];
    if (!row) return [];
    const reached = row.status === 'rejected' || (info.status === 'rejected' && info.rateLimitType === id);
    return toLimit(id, name, reached ? 1 : row.utilization, row.resetsAt < 1e12 ? row.resetsAt * 1000 : row.resetsAt, at);
  });
}

const readUsage = async (chat) => chat.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true });

export class Limits {
  #quietly;
  #running;
  #visible;
  #onChange;
  #rest;
  #limits = [];
  #on = false;
  #askedAt = -Infinity;
  #asking = false;
  #again = false;
  #next = null; // the question that is waiting for its time
  #usual = null;
  #reset = null;

  /**
   * quietly   (what) => what(chat), with a chat that is only opened for this
   * running   () => a chat that is open anyway, or null
   * visible   () => can the user see the numbers?
   * onChange  (limits) => void
   */
  constructor({ quietly, running = () => null, visible = () => true, onChange, rest = REST }) {
    this.#quietly = quietly;
    this.#running = running;
    this.#visible = visible;
    this.#onChange = onChange;
    this.#rest = rest;
  }

  get current() {
    return this.#limits;
  }

  /** Signed in. `chat` is one that happens to be open, for the first question. */
  start(chat) {
    this.stop();
    this.#on = true;
    this.#usual = setInterval(() => this.look(), USUAL);
    this.#usual.unref?.();
    return this.#ask(chat);
  }

  /** Signed out, so nothing is known any more. */
  stop() {
    this.#on = false;
    clearInterval(this.#usual);
    clearTimeout(this.#next);
    this.#next = null;
    this.#askedAt = -Infinity;
    this.#take([]);
  }

  /** The numbers may have changed. Asks as soon as that is allowed again. */
  look() {
    if (!this.#on || this.#next || !this.#visible()) return;
    if (this.#asking) {
      this.#again = true;
      return;
    }
    this.#next = setTimeout(() => {
      this.#next = null;
      if (this.#visible()) this.#ask();
    }, Math.max(0, this.#askedAt + this.#rest - Date.now()));
    this.#next.unref?.();
  }

  /** News from a running chat. It is about the same limits, so the others stay as they are. */
  hear(info) {
    const news = this.#on ? limitsHeard(info, Date.now()) : [];
    if (!news.length) return;
    const fresh = new Map(news.map((limit) => [limit.id, limit]));
    const kept = this.#limits.map((limit) => {
      const next = fresh.get(limit.id);
      fresh.delete(limit.id);
      return next ? { ...next, resetsAt: next.resetsAt || limit.resetsAt } : limit;
    });
    this.#take([...kept, ...fresh.values()]);
  }

  async #ask(chat = this.#running()) {
    if (this.#asking) {
      this.#again = true;
      return;
    }
    this.#asking = true;
    this.#askedAt = Date.now();
    let found = [];
    try {
      // One that is open can belong to a folder with an account of its own, or be about to close.
      if (chat) found = toLimits(await within(readUsage(chat)).catch(() => null), Date.now());
      if (!found.length && this.#on) found = toLimits(await this.#quietly(readUsage), Date.now());
      if (this.#on) this.#take(found);
    } catch (error) {
      console.error(`Could not ask for the limits: ${error.message}`);
      const recent = this.#limits.filter((limit) => Date.now() - limit.at < TOO_OLD);
      if (recent.length < this.#limits.length) this.#take(recent);
    }
    this.#asking = false;
    if (this.#again) {
      this.#again = false;
      this.look();
    }
  }

  #take(limits) {
    if (!limits.length && !this.#limits.length) return;
    this.#limits = limits;
    this.#onChange(limits);
    // Right after a reset the old numbers are wrong.
    clearTimeout(this.#reset);
    const next = Math.min(...limits.map((limit) => limit.resetsAt).filter((time) => time > Date.now()));
    if (!Number.isFinite(next)) return;
    this.#reset = setTimeout(() => this.look(), next - Date.now() + 2_000);
    this.#reset.unref?.();
  }
}
