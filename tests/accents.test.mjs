// T-801 tests: accent recipes, yips, caution, contact, drift and resets.
// Run: node --test tests/accents.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  createTown, stepTown, runTick, townSummary, dayOf,
  accentRecipe, effectiveRecipe, generateYips, voiceReadout,
  partnerWeight, abstainChance, pickPartner, runSocialRound,
  resetCaution, setTownCautionToZero,
  DAY_TICKS,
} from '../town.mjs';

const rules = JSON.parse(readFileSync(new URL('../rules/accents.json', import.meta.url), 'utf8'));
const townSrc = readFileSync(new URL('../town.mjs', import.meta.url), 'utf8');
const appSrc = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const lotByType = (state, type) => state.lots.find((l) => l.type === type);

// Jump to the last tick of the current day, then run one tick to roll the day.
function rollDay(state) {
  state.tick = Math.floor(state.tick / DAY_TICKS) * DAY_TICKS + DAY_TICKS - 1;
  runTick(state);
}

function setHour(state, day, hour) {
  state.tick = (day - 1) * DAY_TICKS + Math.floor((hour * DAY_TICKS) / 24) - 1;
}

function putAtWork(state, a, b, lotType = 'workshop') {
  const lot = lotByType(state, lotType);
  for (const c of [a, b]) {
    c.workplaceLot = lot.id;
    c.jobId = 'woodcutting';
    c.jobLabel = 'Woodcutting';
    c.skills.woodcutting = 1;
    c.x = lot.x;
    c.z = lot.z;
  }
  return lot;
}

// ---- rules data --------------------------------------------------------------

test('rules: recipes live in rules data, one per homeland, with invented names only', () => {
  assert.ok(Array.isArray(rules.homelands));
  assert.equal(rules.homelands.length, 6);
  const ids = new Set(rules.homelands.map((h) => h.id));
  assert.equal(ids.size, 6, 'one homeland id each');
  for (const h of rules.homelands) {
    assert.match(h.accent, /^(north|east|south|west|hill|river) accent$/);
    for (const key of ['pitchOffset', 'rhythm', 'vowelShift', 'yipShape']) {
      assert.ok(Number.isFinite(h.recipe[key]), `${h.id} recipe.${key}`);
    }
    assert.equal(townSrc.includes(h.accent), false, `${h.accent} is not hard-coded in town.mjs`);
    assert.equal(appSrc.includes(h.accent), false, `${h.accent} is not hard-coded in app.js`);
  }
  assert.ok(rules.caution && rules.caution.fallPerHour > 0);
  assert.ok(rules.drift && rules.drift.maxAmount > 0 && rules.drift.maxAmount < 0.5);
});

// ---- accents -----------------------------------------------------------------

test('accent: the same homeland gives the same recipe and the same yips', () => {
  const a = accentRecipe(rules, 'north');
  const b = accentRecipe(rules, 'north');
  assert.deepEqual(a, b);
  assert.deepEqual(generateYips(rules, 'north'), generateYips(rules, 'north'));

  // With more citizens than homelands, two citizens share a homeland.
  const state = createTown({ seed: 7, citizens: 8, rules });
  const first = state.citizens[0];
  const second = state.citizens[6];
  assert.equal(first.homeland, second.homeland);
  assert.deepEqual(effectiveRecipe(rules, first), effectiveRecipe(rules, second));
  assert.deepEqual(voiceReadout(state, first).yips, voiceReadout(state, second).yips);
});

test('accent: two homelands give clearly different recipes', () => {
  const hs = rules.homelands;
  for (let i = 0; i < hs.length; i++) {
    for (let j = i + 1; j < hs.length; j++) {
      const a = hs[i].recipe;
      const b = hs[j].recipe;
      assert.ok(Math.abs(a.pitchOffset - b.pitchOffset) >= 1, `${hs[i].id}/${hs[j].id} pitch`);
      assert.ok(Math.abs(a.rhythm - b.rhythm) >= 0.05, `${hs[i].id}/${hs[j].id} rhythm`);
      assert.ok(Math.abs(a.vowelShift - b.vowelShift) >= 0.05, `${hs[i].id}/${hs[j].id} vowel`);
      assert.ok(Math.abs(a.yipShape - b.yipShape) >= 0.05, `${hs[i].id}/${hs[j].id} yip shape`);
    }
  }
  const yipsNorth = generateYips(rules, 'north');
  const yipsEast = generateYips(rules, 'east');
  assert.notDeepEqual(yipsNorth, yipsEast);
  assert.notEqual(yipsNorth[0].baseFrequency, yipsEast[0].baseFrequency);
});

test('voice: every citizen has 3 to 5 generated yip samples and a homeland accent', () => {
  const state = createTown({ seed: 7, citizens: 6, rules });
  const accents = new Set();
  for (const c of state.citizens) {
    const r = voiceReadout(state, c);
    assert.equal(r.accentId, c.homeland);
    assert.match(r.accentName, / accent$/);
    assert.ok(r.yips.length >= 3 && r.yips.length <= 5, '3 to 5 yip samples');
    for (const y of r.yips) {
      assert.ok(Number.isFinite(y.baseFrequency) && y.baseFrequency > 0);
      assert.ok(Number.isFinite(y.rhythm) && y.rhythm > 0);
      assert.ok(Number.isFinite(y.vowelShift) && y.vowelShift > 0);
      assert.ok(Number.isFinite(y.yipShape) && y.yipShape >= 0 && y.yipShape <= 1);
      assert.ok(Number.isFinite(y.duration) && y.duration > 0);
    }
    accents.add(c.homeland);
  }
  assert.equal(accents.size, 6, 'all six citizens sound different by homeland');
});

// ---- caution -----------------------------------------------------------------

test('caution: starts near 5 for the own accent and near 35 for outside accents', () => {
  const state = createTown({ seed: 7, citizens: 6, rules });
  for (const c of state.citizens) {
    for (const h of rules.homelands) {
      const value = c.caution[h.id];
      if (h.id === c.homeland) assert.equal(value, rules.caution.ownStart);
      else assert.equal(value, rules.caution.outsideStart);
    }
    assert.ok(c.cautionLog.length > 0, 'starting values have a plain reason');
    assert.ok(c.cautionLog.every((x) => x.reason && x.day === 1));
  }
});

test('contact: citizens at the same lot build contact hours with each other accent', () => {
  const state = createTown({ seed: 7, citizens: 2, rules });
  const [a, b] = state.citizens;
  putAtWork(state, a, b);
  setHour(state, 1, 9);
  runTick(state);
  stepTown(state, 600); // one town hour at 10 Hz (600 ticks = 1/24 day = 1 h)
  assert.ok(Math.abs(a.contactHours[b.homeland] - 1) < 0.05, `contact ${a.contactHours[b.homeland]}`);
  assert.ok(Math.abs(b.contactHours[a.homeland] - 1) < 0.05);
  assert.ok(Math.abs(a.contactToday[b.homeland] - 1) < 0.05);
});

test('caution: falls with contact hours and records the day and reason', () => {
  const state = createTown({ seed: 7, citizens: 6, rules });
  const [a, b] = state.citizens;
  const accent = b.homeland;
  a.caution[accent] = 40;
  a.contactToday[accent] = 4;
  a.contactKindToday[accent] = 'worked beside or talked';
  rollDay(state);
  const expected = 40 - 4 * rules.caution.fallPerHour;
  assert.ok(Math.abs(a.caution[accent] - expected) < 0.001, `${a.caution[accent]} vs ${expected}`);
  assert.equal(a.cautionTrend[accent], 'falling');
  const last = a.lastChange[accent];
  assert.equal(last.day, 1);
  assert.equal(last.delta, -4 * rules.caution.fallPerHour);
  assert.match(last.reason, /4\.0 h/);
  assert.match(last.reason, new RegExp(accent));
  assert.ok(a.cautionLog.some((x) => x.day === 1 && x.accentId === accent && /4\.0 h/.test(x.reason)));
});

test('caution: rises slightly only after a long time with no contact', () => {
  const state = createTown({ seed: 7, citizens: 6, rules });
  const [a, b] = state.citizens;
  const accent = b.homeland;
  a.caution[accent] = 20;
  a.contactToday[accent] = 0;
  const own = a.caution[a.homeland];
  rollDay(state);
  rollDay(state);
  assert.equal(a.caution[accent], 20, 'no rise during the first no-contact days');
  rollDay(state);
  rollDay(state);
  const expected = 20 + 2 * rules.caution.risePerDay;
  assert.ok(Math.abs(a.caution[accent] - expected) < 0.001, `${a.caution[accent]} vs ${expected}`);
  assert.equal(a.cautionTrend[accent], 'rising');
  assert.match(a.lastChange[accent].reason, /no contact/);
  assert.equal(a.caution[a.homeland], own, 'own accent does not rise from no contact');
});

test('choices: high caution lowers the chance of being picked for a job, a trade and help', () => {
  const state = createTown({ seed: 7, citizens: 2, rules });
  const [a, b] = state.citizens;
  for (const kind of ['job', 'trade', 'help']) {
    a.caution[b.homeland] = 0;
    const lowWeight = partnerWeight(state, a, b, kind);
    const lowAbstain = abstainChance(state, a, [b]);
    a.caution[b.homeland] = 100;
    const highWeight = partnerWeight(state, a, b, kind);
    const highAbstain = abstainChance(state, a, [b]);
    assert.ok(highWeight < lowWeight, `${kind}: caution lowers the weight`);
    assert.ok(highAbstain > lowAbstain, `${kind}: caution raises the chance to keep to self`);

    let lowPicks = 0;
    let highPicks = 0;
    for (let i = 1; i <= 200; i++) {
      const roll = i / 201;
      a.caution[b.homeland] = 0;
      if (pickPartner(state, a, [b], kind, roll) === b) lowPicks++;
      a.caution[b.homeland] = 100;
      if (pickPartner(state, a, [b], kind, roll) === b) highPicks++;
    }
    assert.ok(highPicks < lowPicks, `${kind}: low ${lowPicks} picks, high ${highPicks} picks`);
  }
});

test('log: high caution keeps to own tasks in plain words; low caution picks a partner', () => {
  const state = createTown({ seed: 7, citizens: 2, rules });
  const [a, b] = state.citizens;
  putAtWork(state, a, b);
  for (const c of state.citizens) for (const h of rules.homelands) c.caution[h.id] = 100;
  runSocialRound(state, { rollFn: () => 0.01 });
  const uneasy = state.events.find((e) => e.type === 'social' && e.text.includes(`${a.name} kept to own tasks, uneasy about the ${rules.homelands.find((h) => h.id === b.homeland).accent}`));
  assert.ok(uneasy, 'the log says kept to own tasks, uneasy about the accent');

  const friendly = createTown({ seed: 7, citizens: 2, rules });
  putAtWork(friendly, friendly.citizens[0], friendly.citizens[1]);
  for (const c of friendly.citizens) for (const h of rules.homelands) c.caution[h.id] = 0;
  runSocialRound(friendly, { rollFn: () => 0.99 });
  assert.ok(friendly.events.some((e) => e.type === 'social' && e.text.includes(`${friendly.citizens[0].name} chose to work beside ${friendly.citizens[1].name}`)));
});

// ---- drift -------------------------------------------------------------------

test('drift: contact over days changes the accent in a small measurable way, never replaces it', () => {
  const state = createTown({ seed: 7, citizens: 2, rules });
  const [a, b] = state.citizens;
  const base = effectiveRecipe(rules, a);
  const baseYips = generateYips(rules, a.homeland);
  assert.equal(a.voice.drift.accentId, null);
  assert.equal(a.voice.drift.amount, 0);

  a.contactToday[b.homeland] = 8;
  a.contactKindToday[b.homeland] = 'worked beside or talked';
  rollDay(state);
  assert.equal(a.voice.drift.accentId, b.homeland, 'picks up the contact accent as a drift');
  assert.ok(a.voice.drift.amount > 0, 'drift grows with contact');
  assert.ok(a.voice.drift.amount <= rules.drift.maxAmount);

  const drifted = effectiveRecipe(rules, a);
  assert.equal(drifted.accentId, a.homeland, 'base accent stays the homeland accent');
  assert.equal(drifted.driftAccentId, b.homeland);
  assert.ok(drifted.pitchOffset !== base.pitchOffset, 'pitch moved a measurable amount');
  const fullGap = accentRecipe(rules, b.homeland).pitchOffset - base.pitchOffset;
  const moved = drifted.pitchOffset - base.pitchOffset;
  assert.ok(Math.sign(moved) === Math.sign(fullGap), 'drifts toward the contact accent');
  assert.ok(Math.abs(moved) <= Math.abs(fullGap) * rules.drift.maxAmount + 0.001, 'only a small drift');
  const driftYips = voiceReadout(state, a).yips;
  assert.notEqual(driftYips[0].baseFrequency, baseYips[0].baseFrequency, 'the playable yips follow the drift');

  // Many more days of contact never replace the accent.
  for (let i = 0; i < 20; i++) {
    a.contactToday[b.homeland] = 8;
    rollDay(state);
  }
  assert.equal(a.voice.drift.amount, rules.drift.maxAmount);
  assert.equal(a.homeland, a.homeland);
  assert.equal(voiceReadout(state, a).accentId, a.homeland);
  assert.match(voiceReadout(state, a).accentName, /^north accent/);
});

// ---- resets ------------------------------------------------------------------

test('reset: one citizen reset puts all their caution at zero and marks the day', () => {
  const state = createTown({ seed: 7, citizens: 6, rules });
  const [a, b] = state.citizens;
  for (const h of rules.homelands) {
    a.caution[h.id] = 42;
    b.caution[h.id] = 37;
  }
  resetCaution(state, a.id);
  for (const h of rules.homelands) {
    assert.equal(a.caution[h.id], 0);
    assert.equal(b.caution[h.id], 37, 'other citizens are unchanged');
    assert.equal(a.lastChange[h.id].day, dayOf(state));
    assert.match(a.lastChange[h.id].reason, /reset/i);
  }
  assert.ok(state.events.some((e) => e.type === 'caution' && e.text.includes(a.name) && e.text.includes('reset')));
});

test('reset: the town toggle sets all caution to zero and keeps it there while on', () => {
  const state = createTown({ seed: 7, citizens: 6, rules });
  const [a, b] = state.citizens;
  assert.equal(setTownCautionToZero(state, true), true);
  assert.equal(state.zeroCaution, true);
  for (const c of state.citizens) for (const h of rules.homelands) assert.equal(c.caution[h.id], 0);

  a.contactToday[b.homeland] = 4;
  rollDay(state);
  for (const c of state.citizens) for (const h of rules.homelands) assert.equal(c.caution[h.id], 0);

  setTownCautionToZero(state, false);
  assert.equal(state.zeroCaution, false);
  a.contactToday[b.homeland] = 4;
  rollDay(state);
  assert.equal(a.caution[b.homeland], 0, 'contact cannot push caution below zero');
  for (let i = 0; i < rules.caution.noContactDays + 2; i++) rollDay(state);
  assert.ok(a.caution[b.homeland] > 0, 'normal caution changes resume after the toggle is off');
});

// ---- basic needs are never gated by caution ----------------------------------

test('basic needs: caution never takes away food, rest or housing from any citizen', () => {
  const calm = createTown({ seed: 11, citizens: 6, rules });
  const tense = createTown({ seed: 11, citizens: 6, rules });
  for (const c of calm.citizens) for (const h of rules.homelands) c.caution[h.id] = 0;
  for (const c of tense.citizens) for (const h of rules.homelands) c.caution[h.id] = 100;

  const home = lotByType(calm, 'house');
  const night = Math.floor((22 * DAY_TICKS) / 24) - 1;
  for (const state of [calm, tense]) {
    const before = state.citizens.map((c) => c.needs.rest);
    state.tick = night;
    runTick(state);
    stepTown(state, 100);
    state.citizens.forEach((c, i) => {
      assert.equal(c.homeLot, home.id, `${c.name} keeps their home at high caution`);
      assert.ok(c.needs.rest > before[i], `${c.name} still rests at home at high caution`);
      assert.ok(c.needs.hunger >= 0 && c.needs.hunger <= 100);
    });
  }

  // A full day of max caution changes no need and no home.
  stepTown(calm, DAY_TICKS);
  stepTown(tense, DAY_TICKS);
  assert.deepEqual(
    tense.citizens.map((c) => [c.id, c.homeLot, c.needs.hunger, c.needs.rest, c.needs.social, c.needs.fun]),
    calm.citizens.map((c) => [c.id, c.homeLot, c.needs.hunger, c.needs.rest, c.needs.social, c.needs.fun]),
  );
  const bad = /(no food|no rest|no housing|denied|evicted|banned from|refused food|refused rest|refused housing|lost their home)/i;
  assert.equal(tense.events.some((e) => bad.test(e.text)), false, 'no event denies food, rest or housing');
  for (const c of tense.citizens) assert.equal(c.homeLot, home.id);
});

// ---- readout and town loop ---------------------------------------------------

test('readout: voice readout shows the accent, caution number and last change with its day', () => {
  const state = createTown({ seed: 7, citizens: 6, rules });
  const [a, b] = state.citizens;
  a.contactToday[b.homeland] = 3;
  a.contactKindToday[b.homeland] = 'shared a meal';
  rollDay(state);
  const r = voiceReadout(state, a);
  assert.equal(r.accentId, a.homeland);
  assert.match(r.accentName, /^north accent/);
  assert.ok(r.caution.number >= 0 && r.caution.number <= 100);
  assert.ok(r.caution.accentName.endsWith('accent'));
  assert.equal(r.lastChange.day, 1);
  assert.ok(r.lastChange.reason.length > 0);
  assert.ok(r.changes.length >= rules.homelands.length);
  for (const ch of r.changes) {
    assert.ok(Number.isFinite(ch.day) && ch.day >= 1, 'change has a day');
    assert.ok(typeof ch.reason === 'string' && ch.reason.length > 0, 'change has a plain reason');
  }
});

test('readout: when all homelands tie at zero, the readout names the citizen own homeland', () => {
  const state = createTown({ seed: 7, citizens: 6, rules });
  setTownCautionToZero(state, true);
  for (const c of state.citizens) {
    const r = voiceReadout(state, c);
    assert.equal(r.caution.number, 0);
    assert.equal(r.caution.accentId, c.homeland);
    assert.equal(r.caution.accentName, accentRecipe(rules, c.homeland).accent);
  }
});

test('town loop: days, dawn, weather, needs, mood and determinism still work', () => {
  const state = createTown({ seed: 11, citizens: 6, rules });
  const start = state.tick;
  stepTown(state, 3 * DAY_TICKS);
  const s = townSummary(state);
  assert.equal(state.tick - start, 3 * DAY_TICKS);
  assert.ok(s.day >= 4);
  assert.ok(state.events.some((e) => e.type === 'dawn'));
  assert.ok(state.events.some((e) => e.type === 'day'));
  for (const c of state.citizens) {
    for (const k of ['hunger', 'rest', 'social', 'fun']) {
      assert.ok(c.needs[k] >= 0 && c.needs[k] <= 100, `${c.name} ${k} out of range`);
    }
    assert.ok(c.mood >= 0 && c.mood <= 100);
    for (const h of rules.homelands) assert.ok(c.caution[h.id] >= 0 && c.caution[h.id] <= 100);
  }
  const a = createTown({ seed: 11, citizens: 6, rules });
  const b = createTown({ seed: 11, citizens: 6, rules });
  stepTown(a, 5000);
  stepTown(b, 5000);
  assert.deepEqual(
    a.citizens.map((c) => [c.x, c.z, c.state, c.mood, c.needs, c.voice.drift, c.caution]),
    b.citizens.map((c) => [c.x, c.z, c.state, c.mood, c.needs, c.voice.drift, c.caution]),
  );
});
