// T-803 tests: bell-board odd jobber slots, help asks, own tasks first,
// free windows, leisure-only free hours, capped gains, caution and save/load.
// Run: node --test tests/help.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  createTown, runTick, stepTown, dayOf,
  oddJobberSlots, sendHelpAsk, answerHelpAsk, helpYesChance, helpReadout,
  hoursUntilNeedDue, isOwnTasksDone, isOnRoad, isAsleep,
  saveTown, loadTown,
  DAY_TICKS,
} from '../town.mjs';

const rules = JSON.parse(readFileSync(new URL('../rules/accents.json', import.meta.url), 'utf8'));
const H = rules.help;
const lotByType = (state, type) => state.lots.find((l) => l.type === type);

function setHour(state, day, hour) {
  state.tick = (day - 1) * DAY_TICKS + Math.floor((hour * DAY_TICKS) / 24);
}

// Put a citizen at a lot, awake, with today's own tasks done and healthy needs.
function ready(state, c, lotType = 'workshop', hour = 9) {
  const lot = lotByType(state, lotType);
  c.workplaceLot = lot.id;
  c.targetLot = lot.id;
  c.x = lot.x;
  c.z = lot.z;
  c.state = 'working';
  c.jobId = 'woodcutting';
  c.jobLabel = 'Woodcutting';
  c.ownTask = {
    day: dayOf(state),
    label: 'Woodcutting at Workshop',
    tierId: H.ownTaskTier,
    hoursNeeded: H.ownTaskHours,
    hoursDone: H.ownTaskHours,
    done: true,
  };
  c.needs.hunger = 10;
  c.needs.rest = 90;
  c.needs.social = 50;
  c.needs.fun = 50;
  c.mood = 60;
  c.help.asksToday = 0;
  c.help.helpedToday = 0;
  c.help.helpsFinishedToday = 0;
  c.help.freeHoursLeft = H.freeHoursPerDay;
  c.help.freeHoursUsedToday = 0;
  c.help.pendingAskId = null;
  c.help.activeAskId = null;
  c.help.lastOutcome = null;
  return lot;
}

function readyTown(n = 2, seed = 7) {
  const state = createTown({ seed, citizens: n, rules });
  setHour(state, 1, 9);
  for (const c of state.citizens) ready(state, c);
  return state;
}

// ---- bell board --------------------------------------------------------------

test('bell board: odd jobber slots are unassigned and each has a tier and a flat wage', () => {
  const state = createTown({ seed: 7, citizens: 6, rules });
  const slots = oddJobberSlots(state);
  assert.equal(slots.length, H.oddJobberSlots.length);
  assert.ok(slots.length >= 2);
  for (const s of slots) {
    assert.equal(s.assignedTo, null, `${s.task} starts unassigned`);
    assert.equal(s.status, 'open');
    const tier = H.tiers[s.tier];
    assert.ok(tier, `${s.tier} tier exists`);
    assert.equal(s.wage, tier.wage, 'flat wage comes from the tier');
    assert.ok(Number.isFinite(s.hours) && s.hours > 0);
    assert.ok(typeof s.task === 'string' && s.task.length > 0);
  }
  const seen = new Map();
  for (const s of slots) {
    if (seen.has(s.tier)) assert.equal(s.wage, seen.get(s.tier), 'same tier means same flat wage');
    seen.set(s.tier, s.wage);
  }
  assert.ok(state.citizens.every((c) => !slots.some((s) => s.assignedTo === c.id)));
});

test('own tasks: working at the lot finishes today\'s own tasks and the new day resets them', () => {
  const state = createTown({ seed: 7, citizens: 2, rules });
  setHour(state, 1, 9);
  const c = state.citizens[0];
  const lot = lotByType(state, 'workshop');
  c.workplaceLot = lot.id;
  c.targetLot = lot.id;
  c.x = lot.x;
  c.z = lot.z;
  c.ownTask = { day: 1, label: 'Woodcutting at Workshop', tierId: H.ownTaskTier, hoursNeeded: H.ownTaskHours, hoursDone: 0, done: false };
  c.needs.rest = 100;
  c.needs.hunger = 0;
  runTick(state);
  stepTown(state, 50);
  assert.equal(c.ownTask.done, false, 'not done right away');
  stepTown(state, Math.ceil(H.ownTaskHours * 600) + 5);
  assert.equal(c.ownTask.done, true, 'done after enough work at the lot');
  assert.ok(c.ownTask.hoursDone >= H.ownTaskHours);

  state.tick = DAY_TICKS - 1;
  runTick(state);
  assert.equal(c.ownTask.done, false, 'new day resets own tasks');
  assert.equal(c.ownTask.day, dayOf(state));
  assert.equal(c.ownTask.hoursDone, 0);
});

// ---- who may ask or accept ---------------------------------------------------

test('asks: only a citizen with own tasks done may ask or accept', () => {
  const state = readyTown(3);
  const [a, b, extra] = state.citizens;
  a.ownTask.done = false;
  const notDoneAsker = sendHelpAsk(state, a.id, b.id);
  assert.equal(notDoneAsker.ok, false);
  assert.match(notDoneAsker.reason, /own tasks/);
  assert.equal(state.help.asks.length, 0, 'no ask is created');

  ready(state, a);
  b.ownTask.done = false;
  const notDoneHelper = sendHelpAsk(state, a.id, b.id);
  assert.equal(notDoneHelper.ok, false);
  assert.match(notDoneHelper.reason, /own tasks/);
  assert.equal(state.help.asks.length, 0);

  ready(state, b);
  const sent = sendHelpAsk(state, a.id, b.id, null, { answerNow: true, roll: 0 });
  assert.equal(sent.ok, true);
  assert.equal(sent.ask.status, 'accepted');

  // If the helper's own tasks stop being done before they answer, they cannot accept.
  ready(state, extra);
  const pending = sendHelpAsk(state, extra.id, a.id);
  assert.equal(pending.ok, true);
  assert.equal(pending.ask.status, 'pending');
  a.ownTask.done = false;
  const answer = answerHelpAsk(state, pending.ask.id, { roll: 0 });
  assert.notEqual(answer.ask.status, 'accepted');
  assert.equal(answer.ask.status, 'dropped');
  assert.match(answer.ask.reason, /own tasks|shift/i);
});

test('asks: no asks on a road or asleep, and a pending ask drops if night comes', () => {
  const state = readyTown(2);
  const [a, b] = state.citizens;
  a.x = 999;
  a.z = 999;
  assert.equal(isOnRoad(state, a), true);
  const roadAsker = sendHelpAsk(state, a.id, b.id);
  assert.equal(roadAsker.ok, false);
  assert.match(roadAsker.reason, /road/i);

  ready(state, a);
  b.x = 999;
  b.z = 999;
  const roadHelper = sendHelpAsk(state, a.id, b.id);
  assert.equal(roadHelper.ok, false);
  assert.match(roadHelper.reason, /road/i);

  ready(state, b);
  setHour(state, 1, 23);
  assert.equal(isAsleep(state, a), true);
  const nightAsk = sendHelpAsk(state, a.id, b.id);
  assert.equal(nightAsk.ok, false);
  assert.match(nightAsk.reason, /asleep/i);

  // Pending by day, then night falls before the answer.
  setHour(state, 1, 9);
  const pending = sendHelpAsk(state, a.id, b.id);
  assert.equal(pending.ok, true);
  setHour(state, 1, 23);
  runTick(state);
  assert.equal(pending.ask.status, 'dropped');
  assert.match(pending.ask.reason, /asleep|night/i);
  assert.equal(a.help.pendingAskId, null, 'the question mark clears');
});

test('asks: one open ask per asker, and a second ask is refused with a clear reason', () => {
  const state = readyTown(3);
  const [a, b, c] = state.citizens;
  const first = sendHelpAsk(state, a.id, b.id);
  assert.equal(first.ok, true);
  assert.equal(first.ask.status, 'pending');
  const second = sendHelpAsk(state, a.id, c.id);
  assert.equal(second.ok, false);
  assert.match(second.reason, /already has an open help ask/i);
  assert.equal(state.help.asks.length, 1, 'no second ask is created');
  assert.equal(a.help.pendingAskId, first.ask.id);
  const accepted = answerHelpAsk(state, first.ask.id, { roll: 0 });
  assert.equal(accepted.ok, true);
  assert.equal(first.ask.status, 'accepted');
  const third = sendHelpAsk(state, a.id, c.id);
  assert.equal(third.ok, false);
  assert.match(third.reason, /already has an open help ask/i);
  assert.equal(state.help.asks.filter((x) => x.askerId === a.id && (x.status === 'pending' || x.status === 'accepted')).length, 1);
});

test('asks: one help task a day per helper', () => {
  const state = readyTown(3);
  const [a, b, c] = state.citizens;
  const first = sendHelpAsk(state, a.id, b.id, null, { answerNow: true, roll: 0 });
  assert.equal(first.ask.status, 'accepted');
  assert.equal(b.help.helpedToday, 1);

  const second = sendHelpAsk(state, c.id, b.id, null, { answerNow: true, roll: 0 });
  assert.equal(second.ok, false);
  assert.match(second.reason, /already helped/i);
  assert.equal(state.help.asks.filter((x) => x.helperId === b.id && x.status === 'accepted').length, 1);
});

// ---- own needs first, free window, leisure-only hours ------------------------

test('own need: the helper drops an accepted ask at once with a stated reason and tells the asker', () => {
  const state = readyTown(2);
  const [a, b] = state.citizens;
  const sent = sendHelpAsk(state, a.id, b.id, null, { answerNow: true, roll: 0 });
  assert.equal(sent.ask.status, 'accepted');
  assert.equal(b.help.freeHoursLeft, H.freeHoursPerDay - sent.ask.task.hours);

  b.needs.rest = H.restLow - 2;
  runTick(state);
  assert.equal(sent.ask.status, 'dropped');
  assert.match(sent.ask.reason, /own need came first/i);
  assert.match(sent.ask.reason, /tired/i);
  assert.equal(b.help.activeAskId, null);
  assert.equal(b.help.freeHoursLeft, H.freeHoursPerDay, 'unused free hours are given back');
  assert.equal(a.help.pendingAskId, null);
  const drop = state.events.find((e) => e.type === 'help-drop' && e.askId === sent.ask.id);
  assert.ok(drop, 'log has a dropped line');
  assert.match(drop.text, /dropped/i);
  assert.match(drop.text, /own need came first/i);
  assert.ok(drop.text.includes(a.name), 'the asker is told');
});

test('free window: a task that does not fit before the next need is due is refused with a reason', () => {
  const state = readyTown(2);
  const [a, b] = state.citizens;
  b.needs.rest = 30; // rest due after about (30-10)/(1.3*60) = 0.256 h, less than a steady 0.5 h task
  b.state = 'working';
  assert.ok(hoursUntilNeedDue(state, b) < H.tiers.steady.hours, 'window is too short for the test');
  const sent = sendHelpAsk(state, a.id, b.id, null, { answerNow: true, roll: 0 });
  assert.equal(sent.ok, true);
  assert.equal(sent.ask.status, 'refused');
  assert.match(sent.ask.reason, /free window/i);
  assert.equal(b.help.freeHoursLeft, H.freeHoursPerDay, 'no free hours are spent');
  assert.equal(b.help.activeAskId, null);
  assert.equal(a.help.pendingAskId, null);
  const no = state.events.find((e) => e.type === 'help-no' && e.askId === sent.ask.id);
  assert.ok(no, 'log has a no line');
  assert.match(no.text, /said no/i);
  assert.match(no.text, /free window/i);
  assert.ok(no.text.includes(a.name), 'the asker is told');

  // Also refuse when free capacity is too small.
  ready(state, b);
  b.help.freeHoursLeft = 0.1;
  const noRoom = sendHelpAsk(state, a.id, b.id, null, { answerNow: true, roll: 0 });
  assert.equal(noRoom.ask.status, 'refused');
  assert.match(noRoom.ask.reason, /free hours/i);
});

test('free hours: only leisure capacity is used, sleep and idle time do not take free hours', () => {
  const state = readyTown(2);
  const [a, b] = state.citizens;
  const start = b.help.freeHoursLeft;
  assert.equal(start, H.freeHoursPerDay);
  setHour(state, 1, 9);
  stepTown(state, 120);
  assert.equal(b.help.freeHoursLeft, start, 'awake idle/work time does not spend free hours');
  b.needs.rest = 0;
  b.needs.hunger = 0;
  setHour(state, 1, 23);
  stepTown(state, 120);
  assert.equal(b.help.freeHoursLeft, start, 'sleep never takes free hours');

  // One light odd jobber task uses only its 0.25 h from the 2 h leisure budget.
  setHour(state, 2, 9);
  ready(state, a);
  ready(state, b);
  const slot = oddJobberSlots(state).find((s) => s.tier === 'light');
  const sent = sendHelpAsk(state, a.id, b.id, slot.id, { answerNow: true, roll: 0 });
  assert.equal(sent.ask.status, 'accepted');
  assert.equal(sent.ask.task.wage, H.tiers.light.wage);
  assert.equal(sent.ask.task.hours, H.tiers.light.hours);
  assert.ok(Math.abs(b.help.freeHoursLeft - (H.freeHoursPerDay - H.tiers.light.hours)) < 0.001);
  assert.equal(slot.assignedTo, b.id, 'accepted odd jobber slot is assigned to the helper');
  sent.ask.progressHours = sent.ask.task.hours;
  runTick(state);
  assert.equal(sent.ask.status, 'done');
  assert.ok(Math.abs(b.help.freeHoursLeft - (H.freeHoursPerDay - H.tiers.light.hours)) < 0.001, 'finishing keeps the used hours');
  assert.ok(b.help.freeHoursLeft >= 0);
  assert.equal(slot.status, 'done');
});

// ---- gains, caution, refusal ------------------------------------------------

test('gain: a finished help adds a small capped social and mood gain to helper and asker', () => {
  const state = readyTown(2);
  const [a, b] = state.citizens;
  a.needs.social = H.socialCap - 1;
  a.mood = H.moodCap - 1;
  b.needs.social = H.socialCap - 1;
  b.mood = H.moodCap - 1;
  const sent = sendHelpAsk(state, a.id, b.id, null, { answerNow: true, roll: 0 });
  assert.equal(sent.ask.status, 'accepted');
  sent.ask.progressHours = sent.ask.task.hours;
  runTick(state);
  assert.equal(sent.ask.status, 'done');
  for (const c of [a, b]) {
    assert.ok(c.needs.social <= H.socialCap, `${c.name} social stays capped`);
    assert.ok(c.mood <= H.moodCap, `${c.name} mood stays capped`);
    assert.equal(c.needs.social, H.socialCap, `${c.name} got the small social gain, capped`);
    assert.equal(c.mood, H.moodCap, `${c.name} got the small mood gain, capped`);
  }
  assert.equal(b.help.helpsFinishedToday, 1);
  assert.equal(b.help.activeAskId, null);
  const doneEvent = state.events.find((e) => e.type === 'help-done' && e.askId === sent.ask.id);
  assert.ok(doneEvent);
  assert.match(doneEvent.text, /finished helping/i);
  assert.ok(H.socialGain > 0 && H.socialGain <= 5, 'gain is small');
  assert.ok(H.moodGain > 0 && H.moodGain <= 5, 'gain is small');
});

test('caution: high caution lowers the yes chance and can turn a yes into a no', () => {
  const state = readyTown(2);
  const [a, b] = state.citizens;
  const task = { name: 'Woodcutting at Workshop', tier: 'steady', hours: H.tiers.steady.hours, wage: H.tiers.steady.wage };
  b.caution[a.homeland] = 0;
  const lowChance = helpYesChance(state, a, b, task);
  b.caution[a.homeland] = rules.caution.max;
  const highChance = helpYesChance(state, a, b, task);
  assert.ok(highChance < lowChance, `high ${highChance} should be lower than low ${lowChance}`);
  assert.ok(lowChance <= 1 && highChance >= 0);

  // Roll between the two chances: low caution says yes, high caution says no.
  const roll = (lowChance + highChance) / 2;
  ready(state, b);
  b.caution[a.homeland] = 0;
  const yes = sendHelpAsk(state, a.id, b.id, null, { answerNow: true, roll });
  assert.equal(yes.ask.status, 'accepted');

  readyTown; // keep helper ready in a fresh town for the high-caution case
  const state2 = readyTown(2);
  const [a2, b2] = state2.citizens;
  b2.caution[a2.homeland] = rules.caution.max;
  const no = sendHelpAsk(state2, a2.id, b2.id, null, { answerNow: true, roll });
  assert.equal(no.ask.status, 'refused');
  assert.match(no.ask.reason, /said no/i);
});

test('refused ask: the asker does the task alone and stays in a sane state', () => {
  const state = readyTown(2);
  const [a, b] = state.citizens;
  const before = { x: a.x, z: a.z, hunger: a.needs.hunger, rest: a.needs.rest, mood: a.mood };
  const sent = sendHelpAsk(state, a.id, b.id, null, { answerNow: true, roll: 0.999 });
  assert.equal(sent.ok, true);
  assert.equal(sent.ask.status, 'refused');
  assert.ok(sent.ask.reason.length > 0);
  assert.equal(a.help.pendingAskId, null, 'question mark is cleared');
  assert.equal(a.help.activeAskId, null);
  assert.equal(a.help.lastOutcome, 'alone');
  assert.equal(a.help.asksToday, 1);
  assert.equal(isOwnTasksDone(state, a), true, 'own tasks stay done');
  assert.equal(a.x, before.x);
  assert.equal(a.z, before.z);
  for (const k of ['hunger', 'rest', 'social', 'fun']) {
    assert.ok(Number.isFinite(a.needs[k]) && a.needs[k] >= 0 && a.needs[k] <= 100, `${k} stays sane`);
  }
  assert.ok(Number.isFinite(a.mood) && a.mood >= 0 && a.mood <= 100);
  assert.equal(b.help.activeAskId, null);
  assert.equal(b.help.freeHoursLeft, H.freeHoursPerDay);
  // The town keeps running with no stuck ask.
  stepTown(state, 10);
  assert.equal(sent.ask.status, 'refused');
  assert.equal(a.help.pendingAskId, null);
});

// ---- readout and save/load ---------------------------------------------------

test('readout: help readout shows the day\'s asks, yes/no reasons and each helper\'s free hours', () => {
  const state = readyTown(3);
  const [a, b, c] = state.citizens;
  const yes = sendHelpAsk(state, a.id, b.id, null, { answerNow: true, roll: 0 });
  assert.equal(yes.ask.status, 'accepted');
  const no = sendHelpAsk(state, c.id, b.id, null, { answerNow: true, roll: 0.999 });
  assert.equal(no.ok, false, 'b already helped today, so c cannot even ask b');
  const no2 = sendHelpAsk(state, c.id, a.id, null, { answerNow: true, roll: 0.999 });
  assert.equal(no2.ask.status, 'refused');
  const r = helpReadout(state);
  assert.equal(r.day, dayOf(state));
  assert.equal(r.asks.length, 2);
  const yesRow = r.asks.find((x) => x.id === yes.ask.id);
  assert.equal(yesRow.helperName, b.name);
  assert.equal(yesRow.status, 'accepted');
  assert.ok(yesRow.reason.length > 0);
  const noRow = r.asks.find((x) => x.id === no2.ask.id);
  assert.equal(noRow.helperName, a.name);
  assert.equal(noRow.status, 'refused');
  assert.match(noRow.reason, /said no/i);
  assert.equal(r.helpers.length, 3);
  for (const h of r.helpers) {
    assert.ok(h.freeHoursLeft >= 0 && h.freeHoursLeft <= H.freeHoursPerDay);
    assert.equal(typeof h.name, 'string');
  }
  const bRow = r.helpers.find((x) => x.id === b.id);
  assert.ok(bRow.freeHoursLeft < H.freeHoursPerDay, 'helper free hours reflect accepted task');
  assert.equal(bRow.helpedToday, 1);
});

test('save/load: help asks, odd jobber slots and free hours survive a save and load', () => {
  const state = readyTown(3);
  const [a, b, c] = state.citizens;
  const slot = oddJobberSlots(state).find((s) => s.tier === 'light');
  const pending = sendHelpAsk(state, a.id, b.id, slot.id);
  sendHelpAsk(state, c.id, a.id, null, { answerNow: true, roll: 0 });
  const text = saveTown(state);
  assert.equal(typeof text, 'string');
  const loaded = loadTown(text);
  assert.equal(loaded.help.asks.length, state.help.asks.length);
  assert.deepEqual(loaded.help.asks, state.help.asks);
  assert.deepEqual(loaded.oddJobs, state.oddJobs);
  assert.deepEqual(loaded.citizens.map((x) => x.help), state.citizens.map((x) => x.help));
  const pendingLoaded = loaded.help.asks.find((x) => x.id === pending.ask.id);
  assert.equal(pendingLoaded.status, 'pending');
  answerHelpAsk(loaded, pending.ask.id, { roll: 0 });
  assert.equal(pendingLoaded.status, 'accepted');
  runTick(loaded);
  assert.ok(loaded.tick > state.tick);
});
