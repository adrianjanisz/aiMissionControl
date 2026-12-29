// How much of the plan is used: reading Claude's answer, asking for it at the right moments, and saying it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Limits, limitsHeard, toLimits } from '../src/main/limits.js';
import { askQuietly, within } from '../src/main/quiet.js';
import { aboutLimit, dayAndTime, timeAgo, usedNow } from '../src/renderer/ui/words.js';
import { tick } from './fakes.js';

const HOUR = 3_600_000;
const soon = new Date(Date.now() + 2 * HOUR).toISOString();
const usage = (five, week, more = {}) => ({
  rate_limits_available: true,
  rate_limits: { five_hour: { utilization: five, resets_at: soon }, seven_day: { utilization: week, resets_at: soon }, seven_day_opus: null, ...more },
});

/** A chat that only answers how much is used. */
const chatWith = (answer) => ({ usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET: async () => answer() });

function setup({ answer = () => usage(13, 21), running, visible, rest = 0 } = {}) {
  const seen = [];
  const state = { asked: 0, answer };
  const limits = new Limits({
    quietly: (what) => {
      state.asked++;
      return what(chatWith(() => state.answer()));
    },
    running, visible, rest,
    onChange: (now) => seen.push(now.map(({ id, percent }) => `${id} ${percent}`).join()),
  });
  return { limits, seen, state };
}

test('the answer becomes limits with a name, whole percents and a time', () => {
  const [five, week, model] = toLimits(usage(12.6, 21, { model_scoped: [{ display_name: 'Fable', utilization: 4, resets_at: null }] }), 5);
  assert.deepEqual(five, { id: 'five_hour', name: '5-hour', percent: 13, resetsAt: Date.parse(soon), at: 5 });
  assert.deepEqual([week.name, week.percent], ['Weekly', 21]);
  assert.deepEqual([model.name, model.percent, model.resetsAt], ['Weekly, Fable', 4, 0]);
});

test('only a limit that is reached reads 100', () => {
  assert.deepEqual(toLimits(usage(99.8, 100), 0).map((limit) => limit.percent), [99, 100]);
  assert.deepEqual(toLimits(usage(104, 0), 0).map((limit) => limit.percent), [100, 0]);
});

test('an answer that looks different says nothing', () => {
  for (const odd of [undefined, null, {}, { rate_limits: {} }, { rate_limits_available: false, rate_limits: null }, usage(null, '21%'),
    usage(NaN, -3), { rate_limits_available: true, rate_limits: { five_hour: 13, seven_day: [], model_scoped: 'none' } }]) {
    assert.deepEqual(toLimits(odd, 0), [], JSON.stringify(odd));
  }
});

test('a running chat hears shares and seconds', () => {
  const at = 1_798_600_200;
  const windows = { five_hour: { utilization: 0.14, resetsAt: at, status: 'allowed' }, seven_day: { utilization: 0.995, resetsAt: at, status: 'allowed' } };
  assert.deepEqual(limitsHeard({ status: 'allowed', rateLimitType: 'five_hour', resetsAt: at, unifiedWindows: windows }, 1).map((limit) => [limit.id, limit.percent, limit.resetsAt]),
    [['five_hour', 14, at * 1000], ['seven_day', 99, at * 1000]]);
  assert.deepEqual(limitsHeard({ status: 'allowed_warning', rateLimitType: 'seven_day', utilization: 0.8, resetsAt: at }, 1).map((limit) => [limit.id, limit.percent]), [['seven_day', 80]]);
  assert.deepEqual(limitsHeard({ status: 'rejected', rateLimitType: 'five_hour' }, 1).map((limit) => limit.percent), [100]);
  for (const odd of [undefined, {}, { status: 'allowed', rateLimitType: 'five_hour' }, { status: 'rejected', rateLimitType: 'overage' }]) assert.deepEqual(limitsHeard(odd, 1), []);
});

test('news from a chat replaces only the limits it is about', async () => {
  const { limits, seen } = setup({ answer: () => usage(13, 21, { model_scoped: [{ display_name: 'Fable', utilization: 4 }] }) });
  await limits.start();
  limits.hear({ status: 'allowed_warning', rateLimitType: 'seven_day', utilization: 0.76 });
  assert.deepEqual(seen, ['five_hour 13,seven_day 21,model Fable 4', 'five_hour 13,seven_day 76,model Fable 4']);
  assert.equal(limits.current[1].resetsAt, Date.parse(soon)); // it did not say, so what was known stays
  limits.stop();
  limits.hear({ status: 'rejected', rateLimitType: 'five_hour' });
  assert.deepEqual(seen.slice(2), ['']); // signed out: nothing is known, and nothing is heard
});

test('it asks one at a time, not too often, and only while someone can see it', async () => {
  let visible = true;
  const { limits, state } = setup({ rest: 60, visible: () => visible });
  await limits.start();
  limits.look();
  limits.look();
  await tick(20);
  assert.equal(state.asked, 1);
  await tick(90);
  assert.equal(state.asked, 2);
  visible = false;
  limits.look();
  await tick(90);
  assert.equal(state.asked, 2);
  limits.stop();
});

test('a turn that ends while it is asking is not missed', async () => {
  const { limits, state } = setup();
  const first = limits.start();
  limits.look();
  await first;
  await tick(20);
  assert.equal(state.asked, 2);
  limits.stop();
});

test('a chat that is open anyway is asked first, but it does not have the last word', async () => {
  let open = chatWith(() => usage(50, 60));
  const { limits, seen, state } = setup({ running: () => open });
  await limits.start();
  assert.deepEqual([state.asked, seen.at(-1)], [0, 'five_hour 50,seven_day 60']);
  open = chatWith(() => ({ rate_limits_available: false, rate_limits: null })); // an account of its own
  limits.look();
  await tick(20);
  open = {}; // a version without this call
  limits.look();
  await tick(20);
  assert.deepEqual([state.asked, seen.at(-1)], [2, 'five_hour 13,seven_day 21']);
  limits.stop();
});

test('a failed question keeps recent numbers, and an odd answer clears them', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { limits, state } = setup();
  await limits.start();
  state.answer = () => { throw new Error('offline'); };
  limits.look();
  await tick(20);
  assert.equal(limits.current.length, 2);
  state.answer = () => ({ something: 'else' });
  limits.look();
  await tick(20);
  assert.deepEqual(limits.current, []);
  limits.stop();
});

test('a silent chat sends nothing and is always closed again', async () => {
  let closed = 0;
  let sent = 0;
  const query = ({ prompt }) => {
    (async () => { for await (const _ of prompt) sent++; })();
    return { close: () => closed++ };
  };
  assert.equal(await askQuietly(query, {}, async () => 7), 7);
  await assert.rejects(askQuietly(query, {}, async () => { throw new Error('no'); }), /no/);
  await assert.rejects(within(new Promise(() => {}), 10), /in time/);
  await tick();
  assert.deepEqual([sent, closed], [0, 2]);
});

test('a limit whose time is up starts over', () => {
  assert.equal(usedNow({ percent: 80, resetsAt: 100 }, 99), 80);
  assert.equal(usedNow({ percent: 80, resetsAt: 100 }, 100), 0);
  assert.equal(usedNow({ percent: 80, resetsAt: 0 }, 100), 80);
  assert.equal(aboutLimit({ percent: 80, resetsAt: 100 }, 100), 'Has just reset');
  assert.equal(aboutLimit({ percent: 0, resetsAt: 0 }, 100), 'Not used yet');
});

test('times read the way people say them', () => {
  const now = new Date(2026, 11, 29, 17, 0).getTime();
  const at = (...when) => dayAndTime(new Date(...when).getTime(), now);
  assert.match(at(2026, 11, 29, 17, 10), /^today at \d+[:.]10/);
  assert.match(at(2026, 11, 30, 0, 5), /^tomorrow at /);
  assert.match(at(2026, 11, 31, 5, 0), new RegExp(`^${new Date(2026, 11, 31).toLocaleDateString([], { weekday: 'long' })} at `));
  assert.match(at(2027, 0, 9, 5, 0), /9.* at /);
  const reset = new Date(2026, 11, 31, 5, 0).getTime();
  assert.match(aboutLimit({ percent: 40, resetsAt: reset }, now), /^Resets /);
  assert.match(aboutLimit({ percent: 95, resetsAt: reset }, now), /^Almost used up\. Resets /);
  assert.match(aboutLimit({ percent: 100, resetsAt: reset }, now), /^Used up\. Claude can go on /);
  assert.deepEqual([30_000, 60_000, 5 * 60_000, HOUR, 5 * HOUR].map((age) => timeAgo(now - age, now)), ['just now', '1 minute ago', '5 minutes ago', '1 hour ago', '5 hours ago']);
});
