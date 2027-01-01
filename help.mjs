// T-803 help asks, odd jobbers, own tasks and save/load.
// Pure ESM helpers shared with town.mjs; no DOM.
import { addExtraTownLots } from './caravans.mjs';

const DAY_TICKS = 14400;
const ACCENT_HOURS_PER_TICK = 24 / DAY_TICKS;
const ARRIVE_DIST = 0.25;
const HUNGER_RATES = [1.0, 1.1, 1.0, 1.25];
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const round1 = (v) => Math.round(v * 10) / 10;
const round2 = (v) => Math.round(v * 100) / 100;
const round3 = (v) => Math.round(v * 1000) / 1000;
function dayOf(state) { return Math.floor(state.tick / DAY_TICKS) + 1; }
function hoursOf(state) { return ((state.tick % DAY_TICKS) / DAY_TICKS) * 24; }
function moodBand(mood) {
  if (mood >= 80) return 'Joyful';
  if (mood >= 60) return 'Content';
  if (mood >= 40) return 'Uneasy';
  if (mood >= 20) return 'Low';
  return 'Miserable';
}
function mulberry32(a) {
  let t = a >>> 0;
  return function rand() {
    t = (t + 0x6d2b79f5) >>> 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

// ---- help asks, odd jobbers and own tasks -----------------------------------
// Flat rules only: no value paths here (those belong to T-802). Every ask
// checks own tasks first, then own needs, then the free window and caution.

export function oddJobberSlots(state) { return state.oddJobs; }

function helpRules(state) {
  const h = state.rules && state.rules.help;
  if (!h || !h.tiers) throw new Error('rules.help is missing (rules/accents.json)');
  return h;
}

export function makeOddJobs(rules) {
  const h = rules.help;
  return (h.oddJobberSlots || []).map((slot) => {
    const tier = h.tiers[slot.tier];
    return {
      id: slot.id,
      task: slot.task,
      tier: slot.tier,
      tierLabel: tier.label,
      wage: tier.wage,
      hours: tier.hours,
      assignedTo: null,
      status: 'open',
    };
  });
}

export function makeOwnTask(state, c, day = dayOf(state)) {
  const h = helpRules(state);
  const lot = state.lots.find((l) => l.id === c.workplaceLot);
  return {
    day,
    label: `${c.jobLabel || c.jobId} at ${lot ? lot.name : 'work'}`,
    tierId: h.ownTaskTier,
    hoursNeeded: h.ownTaskHours,
    hoursDone: 0,
    done: false,
  };
}

export function makeCitizenHelp(rules) {
  const h = rules.help;
  return {
    asksToday: 0,
    helpedToday: 0,
    helpsFinishedToday: 0,
    freeHoursLeft: h.freeHoursPerDay,
    freeHoursUsedToday: 0,
    pendingAskId: null,
    activeAskId: null,
    lastOutcome: null,
  };
}

export function isAsleep(state, c) {
  const tod = hoursOf(state);
  return tod < 6 || tod >= 22;
}

function isAtLot(state, c, lot) {
  return !!lot && Math.hypot(c.x - lot.x, c.z - lot.z) <= ARRIVE_DIST;
}

export function isOnRoad(state, c) {
  if (c.onRoad) return true;
  const lot = state.lots.find((l) => l.id === c.targetLot);
  if (!lot) return false;
  return Math.hypot(c.x - lot.x, c.z - lot.z) > ARRIVE_DIST;
}

export function isOwnTasksDone(state, c) {
  return !!(c.ownTask && c.ownTask.done && c.ownTask.day === dayOf(state));
}

function isBusyHelping(state, c) {
  if (!c.help || !c.help.activeAskId) return false;
  const ask = state.help.asks.find((a) => a.id === c.help.activeAskId);
  return !!(ask && ask.status === 'accepted');
}

function selfCareReason(state, c) {
  const h = helpRules(state);
  if (c.needs.hunger >= h.hungerHigh) return 'hungry';
  if (c.needs.rest <= h.restLow) return 'tired';
  if (c.mood <= h.moodLow) return 'low mood';
  return null;
}

// Town hours until either hunger or rest is due. One town hour is 60 real
// seconds at 10 Hz, so the need rates are the same rates updateCitizen uses.
export function hoursUntilNeedDue(state, c) {
  const h = helpRules(state);
  const awake = !isAsleep(state, c);
  if (!awake) return 0;
  const rateIndex = (((state.season | 0) % HUNGER_RATES.length) + HUNGER_RATES.length) % HUNGER_RATES.length;
  const hungerRate = 0.28 * HUNGER_RATES[rateIndex];
  const restRate = c.state === 'working' ? 1.3 : 0.8;
  const hungerHours = Math.max(0, (h.hungerHigh - c.needs.hunger) / (hungerRate * 60));
  const restHours = Math.max(0, (c.needs.rest - h.restLow) / (restRate * 60));
  return round2(Math.min(hungerHours, restHours));
}

// Flat base rate first, then small mood and own-need terms and the T-801
// caution number toward the asker's accent. No value paths are used.
export function helpYesChance(state, asker, helper, task) {
  const h = helpRules(state);
  const mood = clamp(helper.mood, 0, 100);
  const hunger = clamp(helper.needs.hunger, 0, 100);
  const rest = clamp(helper.needs.rest, 0, 100);
  const needsScore = (100 - hunger) * 0.5 + rest * 0.5;
  const moodTerm = ((mood - 50) / 50) * (h.moodWeight / 2);
  const needsTerm = ((needsScore - 50) / 50) * (h.needsWeight / 2);
  const rawCaution = helper.caution ? helper.caution[asker.homeland] : null;
  const caution = Number.isFinite(rawCaution) ? rawCaution : state.rules.caution.outsideStart;
  const cautionTerm = (clamp(caution, 0, 100) / 100) * h.cautionPenalty;
  return round3(clamp(h.baseYesRate + moodTerm + needsTerm - cautionTerm, 0, 1));
}

function logHelp(state, type, text, askId) {
  state.events.push({ tick: state.tick, type, text, askId });
}

function makeTaskSpec(state, name, tierId) {
  const h = helpRules(state);
  const tier = h.tiers[tierId];
  if (!tier) return { ok: false, reason: `unknown task tier: ${tierId}` };
  return {
    ok: true,
    task: {
      name,
      tierId,
      tierLabel: tier.label,
      wage: tier.wage,
      hours: tier.hours,
      oddJobId: null,
    },
  };
}

function taskFromSlot(state, slot) {
  const base = makeTaskSpec(state, slot.task, slot.tier);
  if (!base.ok) return base;
  base.task.oddJobId = slot.id;
  base.task.wage = state.rules.help.tiers[slot.tier].wage;
  base.task.hours = state.rules.help.tiers[slot.tier].hours;
  return base;
}

function resolveHelpTask(state, asker, taskSpec) {
  const h = helpRules(state);
  if (!taskSpec) return makeTaskSpec(state, asker.ownTask.label, h.ownTaskTier);
  if (typeof taskSpec === 'string') {
    const slot = state.oddJobs.find((s) => s.id === taskSpec);
    if (slot) {
      if (slot.status !== 'open' || slot.assignedTo) return { ok: false, reason: `${slot.task} is already taken` };
      return taskFromSlot(state, slot);
    }
    return makeTaskSpec(state, taskSpec, h.ownTaskTier);
  }
  if (typeof taskSpec === 'object') {
    if (taskSpec.oddJobId) {
      const slot = state.oddJobs.find((s) => s.id === taskSpec.oddJobId);
      if (!slot) return { ok: false, reason: 'unknown odd jobber slot' };
      if (slot.status !== 'open' || slot.assignedTo) return { ok: false, reason: `${slot.task} is already taken` };
      return taskFromSlot(state, slot);
    }
    return makeTaskSpec(state, taskSpec.name || asker.ownTask.label, taskSpec.tier || h.ownTaskTier);
  }
  return { ok: false, reason: 'invalid task' };
}

// Plain reason the selected citizen cannot send a help ask right now (or null).
export function helpAskBlockReason(state, c) {
  const h = helpRules(state);
  if (isAsleep(state, c)) return `${c.name} is asleep`;
  if (isOnRoad(state, c)) return `${c.name} is on a road`;
  if (!isOwnTasksDone(state, c)) return `${c.name}'s own tasks are not done yet`;
  return null;
}

function helpAcceptBlockReason(state, c) {
  const h = helpRules(state);
  if (isAsleep(state, c)) return `${c.name} is asleep`;
  if (isOnRoad(state, c)) return `${c.name} is on a road`;
  if (!isOwnTasksDone(state, c)) return `${c.name}'s own tasks are not done yet`;
  if (c.help.helpedToday >= h.helpsPerDay) return `${c.name} already helped today`;
  if (isBusyHelping(state, c)) return `${c.name} is busy helping`;
  return null;
}

export function helpHelpersFor(state, asker) {
  return state.citizens.filter((c) => c !== asker && !helpAcceptBlockReason(state, c));
}

function checkFreeWindow(state, c, task) {
  const h = helpRules(state);
  if (task.hours > c.help.freeHoursLeft + 1e-9) {
    return { ok: false, reason: `not enough free hours (${c.help.freeHoursLeft.toFixed(2)} h left, ${task.hours} h task)` };
  }
  const windowHours = hoursUntilNeedDue(state, c);
  if (windowHours + 1e-9 < task.hours) {
    return { ok: false, reason: `free window too short (need due in ${windowHours} h, task needs ${task.hours} h)` };
  }
  return { ok: true, windowHours };
}

function helpRoll(state, ask) {
  const askNum = parseInt(String(ask.id).replace(/\D/g, ''), 10) || 0;
  const seed = (Math.imul(state.seed + 1, 7919) + Math.imul(state.tick + 1, 131) + Math.imul(askNum + 1, 29) + Math.imul(ask.askerId.length + 1, 17)) >>> 0;
  return mulberry32(seed)();
}

function releaseOddJob(state, oddJobId) {
  const slot = state.oddJobs.find((s) => s.id === oddJobId);
  if (slot && slot.status === 'taken') {
    slot.status = 'open';
    slot.assignedTo = null;
  }
}

function dropAsk(state, ask, reason) {
  if (ask.status !== 'pending' && ask.status !== 'accepted') {
    return { status: ask.status, reason: ask.reason, ask };
  }
  const h = helpRules(state);
  const asker = state.citizens.find((c) => c.id === ask.askerId);
  const helper = state.citizens.find((c) => c.id === ask.helperId);
  const wasAccepted = ask.status === 'accepted';
  ask.status = 'dropped';
  ask.reason = reason;
  ask.answeredAt = state.tick;
  ask.outcome = 'asker alone';
  if (asker && asker.help.pendingAskId === ask.id) asker.help.pendingAskId = null;
  if (helper && helper.help.activeAskId === ask.id) helper.help.activeAskId = null;
  if (wasAccepted && helper) {
    helper.help.freeHoursLeft = round2(Math.min(h.freeHoursPerDay, helper.help.freeHoursLeft + ask.task.hours));
  }
  if (ask.task.oddJobId) releaseOddJob(state, ask.task.oddJobId);
  if (asker) asker.help.lastOutcome = 'alone';
  if (asker && helper) {
    logHelp(state, 'help-drop', `${helper.name} dropped ${asker.name}'s ask: ${ask.task.name} — ${reason}. ${asker.name} does it alone.`, ask.id);
  }
  return { status: 'dropped', reason, ask };
}

function refuseAsk(state, ask, reason) {
  const asker = state.citizens.find((c) => c.id === ask.askerId);
  const helper = state.citizens.find((c) => c.id === ask.helperId);
  ask.status = 'refused';
  ask.reason = reason;
  ask.answeredAt = state.tick;
  ask.outcome = 'asker alone';
  if (asker && asker.help.pendingAskId === ask.id) asker.help.pendingAskId = null;
  if (asker) asker.help.lastOutcome = 'alone';
  if (asker && helper) {
    logHelp(state, 'help-no', `${helper.name} said no to ${asker.name}: ${ask.task.name} — ${reason}. ${asker.name} does it alone.`, ask.id);
  }
  return { status: 'refused', reason, ask };
}

function completeHelpAsk(state, ask) {
  const h = helpRules(state);
  const asker = state.citizens.find((c) => c.id === ask.askerId);
  const helper = state.citizens.find((c) => c.id === ask.helperId);
  ask.status = 'done';
  ask.reason = 'finished';
  ask.completedAt = state.tick;
  if (helper) {
    helper.help.activeAskId = null;
    helper.help.helpsFinishedToday += 1;
  }
  const slot = ask.task.oddJobId ? state.oddJobs.find((s) => s.id === ask.task.oddJobId) : null;
  if (slot) slot.status = 'done';
  for (const c of [helper, asker]) {
    if (!c) continue;
    c.needs.social = round1(clamp(c.needs.social + h.socialGain, 0, h.socialCap));
    c.mood = round1(clamp(c.mood + h.moodGain, 0, h.moodCap));
    c.moodBand = moodBand(c.mood);
  }
  if (helper && asker) {
    logHelp(state, 'help-done', `${helper.name} finished helping ${asker.name} with ${ask.task.name} (+${h.socialGain} social, +${h.moodGain} mood, capped)`, ask.id);
  }
  return ask;
}

// Send one named task to one other citizen as a help ask. The ask starts
// pending (so the asker shows a ?), then the day loop answers it.
export function sendHelpAsk(state, askerId, helperId, taskSpec = null, options = {}) {
  const h = helpRules(state);
  const asker = state.citizens.find((c) => c.id === askerId);
  const helper = state.citizens.find((c) => c.id === helperId);
  if (!asker || !helper || asker === helper) return { ok: false, reason: 'pick one other citizen' };
  const askerBlock = helpAskBlockReason(state, asker);
  if (askerBlock) return { ok: false, reason: askerBlock };
  const openAsk = state.help.asks.find((a) => a.askerId === asker.id && (a.status === 'pending' || a.status === 'accepted'));
  if (openAsk) return { ok: false, reason: `${asker.name} already has an open help ask` };
  const helperBlock = helpAcceptBlockReason(state, helper);
  if (helperBlock) return { ok: false, reason: helperBlock };
  const resolved = resolveHelpTask(state, asker, taskSpec);
  if (!resolved.ok) return resolved;
  const ask = {
    id: `ask_${state.help.nextAskId++}`,
    day: dayOf(state),
    askerId: asker.id,
    helperId: helper.id,
    task: resolved.task,
    status: 'pending',
    reason: 'waiting for an answer',
    askedAt: state.tick,
    answeredAt: null,
    progressHours: 0,
    yesChance: null,
    outcome: null,
  };
  state.help.asks.push(ask);
  asker.help.asksToday += 1;
  asker.help.pendingAskId = ask.id;
  logHelp(state, 'help-ask', `${asker.name} asked ${helper.name} for help with ${ask.task.name} (${ask.task.tierLabel}, ${ask.task.wage} coins flat)`, ask.id);
  if (options.answerNow) answerHelpAsk(state, ask.id, options);
  return { ok: true, ask };
}

// The helper answers: drop on own need, refuse when the free window does not
// fit, then say yes by the flat chance (mood, own needs and T-801 caution).
export function answerHelpAsk(state, askId, options = {}) {
  const h = helpRules(state);
  const ask = state.help.asks.find((a) => a.id === askId);
  if (!ask) return { ok: false, reason: 'unknown ask' };
  if (ask.status !== 'pending') return { ok: false, reason: `ask is ${ask.status}`, ask };
  const asker = state.citizens.find((c) => c.id === ask.askerId);
  const helper = state.citizens.find((c) => c.id === ask.helperId);
  if (!asker || !helper) return { ok: false, reason: 'missing citizen', ask };
  if (isAsleep(state, asker) || isAsleep(state, helper)) {
    const out = dropAsk(state, ask, 'fell asleep');
    return { ok: false, ...out };
  }
  if (isOnRoad(state, asker) || isOnRoad(state, helper)) {
    const out = dropAsk(state, ask, 'on a road');
    return { ok: false, ...out };
  }
  if (!isOwnTasksDone(state, asker) || !isOwnTasksDone(state, helper)) {
    const out = dropAsk(state, ask, 'shift called or own tasks not done');
    return { ok: false, ...out };
  }
  const self = selfCareReason(state, helper);
  if (self) {
    const out = dropAsk(state, ask, `own need came first (${self})`);
    return { ok: false, ...out };
  }
  if (helper.help.helpedToday >= h.helpsPerDay) {
    const out = refuseAsk(state, ask, 'already helped today');
    return { ok: false, ...out };
  }
  if (isBusyHelping(state, helper)) {
    const out = refuseAsk(state, ask, 'busy with another help task');
    return { ok: false, ...out };
  }
  const window = checkFreeWindow(state, helper, ask.task);
  if (!window.ok) {
    const out = refuseAsk(state, ask, window.reason);
    return { ok: false, ...out };
  }
  const slot = ask.task.oddJobId ? state.oddJobs.find((s) => s.id === ask.task.oddJobId) : null;
  if (slot && (slot.status !== 'open' || slot.assignedTo)) {
    const out = refuseAsk(state, ask, 'odd jobber slot is already taken');
    return { ok: false, ...out };
  }
  const chance = helpYesChance(state, asker, helper, ask.task);
  ask.yesChance = chance;
  const roll = Number.isFinite(options.roll) ? options.roll : helpRoll(state, ask);
  if (roll >= chance) {
    const out = refuseAsk(state, ask, `said no (yes chance ${Math.round(chance * 100)}%)`);
    return { ok: false, ...out };
  }
  ask.status = 'accepted';
  ask.reason = `own tasks done and task fits free window (${window.windowHours} h free, ${ask.task.hours} h task)`;
  ask.answeredAt = state.tick;
  asker.help.pendingAskId = null;
  asker.help.lastOutcome = 'helped';
  helper.help.helpedToday += 1;
  helper.help.activeAskId = ask.id;
  helper.help.freeHoursLeft = round2(Math.max(0, helper.help.freeHoursLeft - ask.task.hours));
  if (slot) {
    slot.status = 'taken';
    slot.assignedTo = helper.id;
  }
  logHelp(state, 'help-yes', `${helper.name} said yes to ${asker.name}: ${ask.task.name} — ${ask.reason}`, ask.id);
  return { ok: true, status: 'accepted', reason: ask.reason, ask };
}

function updateOwnTasks(state, tod) {
  const day = dayOf(state);
  for (const c of state.citizens) {
    if (!c.ownTask || c.ownTask.day !== day) c.ownTask = makeOwnTask(state, c, day);
    if (c.onRoad || c.ownTask.done || isAsleep(state, c)) continue;
    const workLot = state.lots.find((l) => l.id === c.workplaceLot);
    if (!workLot || !isAtLot(state, c, workLot)) continue;
    if (c.state !== 'working') continue;
    c.ownTask.hoursDone = round3(c.ownTask.hoursDone + ACCENT_HOURS_PER_TICK);
    if (c.ownTask.hoursDone + 1e-9 >= c.ownTask.hoursNeeded) {
      c.ownTask.done = true;
      state.events.push({ tick: state.tick, type: 'own', text: `${c.name} finished today's own tasks` });
    }
  }
}

export function resetHelpDay(state) {
  const day = dayOf(state);
  for (const ask of state.help.asks) {
    if (ask.status === 'pending' || ask.status === 'accepted') dropAsk(state, ask, 'shift called (new day)');
  }
  for (const c of state.citizens) {
    c.ownTask = makeOwnTask(state, c, day);
    c.help = makeCitizenHelp(state.rules);
  }
  for (const slot of state.oddJobs) {
    slot.status = 'open';
    slot.assignedTo = null;
  }
  if (state.help.asks.length > 200) state.help.asks.splice(0, state.help.asks.length - 200);
}

// Runs every tick: own task progress, pending answers, active help progress and
// own-need/shift drops. Help never touches food, rest or housing.
export function updateHelp(state) {
  const h = helpRules(state);
  const tod = hoursOf(state);
  updateOwnTasks(state, tod);
  for (const ask of state.help.asks) {
    if (ask.status !== 'pending') continue;
    const asker = state.citizens.find((c) => c.id === ask.askerId);
    const helper = state.citizens.find((c) => c.id === ask.helperId);
    if (!asker || !helper) continue;
    if (isAsleep(state, asker) || isAsleep(state, helper)) { dropAsk(state, ask, 'fell asleep'); continue; }
    if (isOnRoad(state, asker) || isOnRoad(state, helper)) { dropAsk(state, ask, 'on a road'); continue; }
    if (state.tick - ask.askedAt >= h.answerDelayTicks) answerHelpAsk(state, ask.id);
  }
  for (const ask of state.help.asks) {
    if (ask.status !== 'accepted') continue;
    const asker = state.citizens.find((c) => c.id === ask.askerId);
    const helper = state.citizens.find((c) => c.id === ask.helperId);
    if (!asker || !helper) continue;
    if (isAsleep(state, helper)) { dropAsk(state, ask, 'night came (asleep)'); continue; }
    if (isOnRoad(state, helper)) { dropAsk(state, ask, 'helper is on a road'); continue; }
    if (!isOwnTasksDone(state, helper)) { dropAsk(state, ask, 'shift called'); continue; }
    const self = selfCareReason(state, helper);
    if (self) { dropAsk(state, ask, `own need came first (${self})`); continue; }
    ask.progressHours = round3(ask.progressHours + ACCENT_HOURS_PER_TICK);
    if (ask.progressHours + 1e-9 >= ask.task.hours) completeHelpAsk(state, ask);
  }
}

// Plain data for the Help panel: the day's asks, who said yes or no and why,
// and every helper's free hours left.
export function helpReadout(state) {
  const day = dayOf(state);
  const byId = new Map(state.citizens.map((c) => [c.id, c]));
  const asks = state.help.asks
    .filter((a) => a.day === day)
    .map((a) => ({
      id: a.id,
      day: a.day,
      askerId: a.askerId,
      askerName: byId.get(a.askerId) ? byId.get(a.askerId).name : a.askerId,
      helperId: a.helperId,
      helperName: byId.get(a.helperId) ? byId.get(a.helperId).name : a.helperId,
      task: { ...a.task },
      status: a.status,
      reason: a.reason,
      yesChance: a.yesChance,
      progressHours: a.progressHours,
      askedAt: a.askedAt,
      answeredAt: a.answeredAt,
    }));
  const helpers = state.citizens.map((c) => ({
    id: c.id,
    name: c.name,
    freeHoursLeft: c.help.freeHoursLeft,
    freeHoursPerDay: state.rules.help.freeHoursPerDay,
    helpedToday: c.help.helpedToday,
    helpsFinishedToday: c.help.helpsFinishedToday,
    ownTasksDone: isOwnTasksDone(state, c),
    busy: isBusyHelping(state, c),
  }));
  return {
    day,
    asks,
    helpers,
    oddJobs: state.oddJobs.map((s) => ({ ...s })),
  };
}

// ---- save and load ----------------------------------------------------------

export const SAVE_VERSION = 1;

export function saveTown(state) {
  return JSON.stringify({ version: SAVE_VERSION, state });
}

export function loadTown(text, rules = null) {
  const data = JSON.parse(typeof text === 'string' ? text : JSON.stringify(text));
  const state = data.state || data;
  if (rules) state.rules = rules;
  if (!state.rules) throw new Error('loadTown needs rules');
  helpRules(state);
  if (!state.help) state.help = { nextAskId: 1, asks: [] };
  if (!Array.isArray(state.help.asks)) state.help.asks = [];
  if (!Number.isFinite(state.help.nextAskId)) state.help.nextAskId = state.help.asks.length + 1;
  if (!Array.isArray(state.oddJobs)) state.oddJobs = makeOddJobs(state.rules);
  for (const c of state.citizens) {
    if (!c.ownTask) c.ownTask = makeOwnTask(state, c);
    if (!c.help) c.help = makeCitizenHelp(state.rules);
  }
  if (typeof state.zeroCaution !== 'boolean') state.zeroCaution = false;
  if (!Array.isArray(state.towns) && state.rules.caravans && Array.isArray(state.rules.caravans.towns)) {
    state.towns = state.rules.caravans.towns.map((t) => ({ ...t, stock: { food: 0, water: 0, goods: 0, ...(t.stock || {}) } }));
  }
  if (!state.caravans) state.caravans = { nextId: 1, list: [] };
  if (Array.isArray(state.towns) && state.towns.length) {
    const firstTownId = state.towns[0].id;
    for (const l of state.lots) if (!l.townId) l.townId = firstTownId;
    addExtraTownLots(state);
    for (const c of state.citizens) {
      if (!c.townId) c.townId = firstTownId;
      if (typeof c.onRoad !== 'boolean') c.onRoad = false;
      if (!('caravanId' in c)) c.caravanId = null;
    }
  }
  return state;
}
