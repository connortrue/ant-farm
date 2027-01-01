// Town kit: the real ant-farm loop from the 2D town system, ported as pure ESM.
// Citizens, jobs, needs, mood and the day cycle. No DOM, deterministic by seed.
//
// Day cycle: 14400 ticks per day at 10 Hz (24 minutes). Dawn tick 3600 = 06:00,
// when chooseJobs() gives every citizen a job slot scored by fit, needs and mood.

// T-803 help logic lives in help.mjs; these hooks wire it into the day loop.
import {
  makeOddJobs, makeCitizenHelp, makeOwnTask, resetHelpDay, updateHelp,
} from './help.mjs';
import { makeCaravanState, updateCaravans } from './caravans.mjs';
export {
  SAVE_VERSION, saveTown, loadTown,
  oddJobberSlots, isAsleep, isOnRoad, isOwnTasksDone, hoursUntilNeedDue,
  helpYesChance, helpAskBlockReason, helpHelpersFor, sendHelpAsk, answerHelpAsk, helpReadout,
} from './help.mjs';
export {
  makeCaravanState, sendCaravan, updateCaravans, travelLog,
  roadTravelTicks, roadBetweenTowns, stampTick, townById,
} from './caravans.mjs';

export const TICK_HZ = 10;
export const DAY_TICKS = 14400;
export const DAWN_TICK = 3600;
export const MOOD_DECISION_TICKS = 1800; // 3 minutes of town time
export const DAYS_PER_SEASON = 2;

export const SEASONS = [
  { id: 'spring', name: 'Spring', cropYield: 1.2, hungerRate: 1.0, restRate: 1.0, mood: 2 },
  { id: 'summer', name: 'Summer', cropYield: 1.4, hungerRate: 1.1, restRate: 1.05, mood: 1 },
  { id: 'autumn', name: 'Autumn', cropYield: 1.0, hungerRate: 1.0, restRate: 1.0, mood: 0 },
  { id: 'winter', name: 'Winter', cropYield: 0.5, hungerRate: 1.25, restRate: 1.1, mood: -2 },
];

export const WEATHER = ['clear', 'rain', 'heat', 'cold', 'storm'];
export const WEATHER_BY_SEASON = [
  [{ id: 'clear', weight: 50 }, { id: 'rain', weight: 38 }, { id: 'storm', weight: 12 }],
  [{ id: 'clear', weight: 50 }, { id: 'heat', weight: 40 }, { id: 'storm', weight: 10 }],
  [{ id: 'clear', weight: 42 }, { id: 'rain', weight: 30 }, { id: 'cold', weight: 20 }, { id: 'storm', weight: 8 }],
  [{ id: 'clear', weight: 32 }, { id: 'cold', weight: 56 }, { id: 'storm', weight: 12 }],
];

export const JOBS = [
  { id: 'farming', label: 'Farming', category: 'Food', good: 'grain' },
  { id: 'foraging', label: 'Foraging', category: 'Food', good: 'berries' },
  { id: 'water', label: 'Water carrying', category: 'Food', good: 'water' },
  { id: 'baking', label: 'Baking', category: 'Crafting', good: 'bread' },
  { id: 'blacksmithing', label: 'Blacksmithing', category: 'Crafting', good: 'tools' },
  { id: 'carpentry', label: 'Carpentry', category: 'Crafting', good: 'planks' },
  { id: 'tanning', label: 'Tanning', category: 'Crafting', good: 'leather' },
  { id: 'guarding', label: 'Guarding', category: 'Civic', good: 'coin' },
  { id: 'hauling', label: 'Hauling', category: 'Civic', good: 'coin' },
  { id: 'construction', label: 'Construction', category: 'Civic', good: 'wood' },
  { id: 'medical', label: 'Medical triage', category: 'Civic', good: 'coin' },
  { id: 'sanitation', label: 'Sanitation', category: 'Civic', good: 'coin' },
  { id: 'woodcutting', label: 'Woodcutting', category: 'Civic', good: 'wood' },
  { id: 'expedition', label: 'Expedition', category: 'Civic', good: 'stone' },
];
const JOB_BY_ID = Object.fromEntries(JOBS.map((j) => [j.id, j]));

// Each lot type offers a short list of jobs that make sense there.
export const LOT_JOBS = {
  town_hall: ['guarding', 'hauling', 'construction', 'medical'],
  well: ['water', 'sanitation'],
  market: ['hauling', 'baking', 'foraging', 'expedition'],
  farm: ['farming', 'foraging', 'water'],
  chapel: ['medical', 'guarding'],
  therapist_house: ['medical', 'baking'],
  tavern: ['baking', 'hauling'],
  garden: ['farming', 'foraging'],
  bathhouse: ['sanitation', 'medical'],
  smithy: ['blacksmithing', 'carpentry', 'tanning'],
  workshop: ['carpentry', 'construction', 'woodcutting', 'tanning'],
  warehouse: ['hauling', 'expedition', 'guarding', 'construction'],
  bakery: ['baking', 'hauling'],
};

// Lot layout for the small town: type, name, open hours, position on the pad.
export const LOT_DEFS = [
  { type: 'town_hall', name: 'Town Hall', open: [8, 17], x: 0, z: -12, jobs: 3 },
  { type: 'market', name: 'Market', open: [7, 19], x: -11, z: -5, jobs: 3 },
  { type: 'farm', name: 'Farm', open: [6, 18], x: 11, z: -6, jobs: 3 },
  { type: 'smithy', name: 'Smithy', open: [6, 18], x: -12, z: 7, jobs: 2 },
  { type: 'workshop', name: 'Workshop', open: [6, 18], x: 12, z: 6, jobs: 2 },
  { type: 'bakery', name: 'Bakery', open: [6, 18], x: 0, z: -3, jobs: 2 },
  { type: 'garden', name: 'Garden', open: [0, 24], x: 5, z: 11, jobs: 1 },
  { type: 'tavern', name: 'Tavern', open: [16, 24], x: -6, z: 11, jobs: 2 },
  { type: 'therapist_house', name: 'Therapy House', open: [8, 18], x: 16, z: -13, jobs: 1 },
  { type: 'house', name: 'Houses', open: [0, 24], x: 0, z: 16, jobs: 0 },
];

// Smaller lot layout for each town after the first. Positions are offsets from
// the town centre, which comes from rules.caravans.towns.
const EXTRA_TOWN_LOTS = [
  { type: 'town_hall', label: 'Hall', open: [8, 17], dx: 0, dz: -8, jobs: 2 },
  { type: 'market', label: 'Market', open: [7, 19], dx: -7, dz: -2, jobs: 2 },
  { type: 'farm', label: 'Farm', open: [6, 18], dx: 8, dz: -3, jobs: 2 },
  { type: 'workshop', label: 'Workshop', open: [6, 18], dx: 7, dz: 6, jobs: 2 },
  { type: 'garden', label: 'Garden', open: [0, 24], dx: -6, dz: 7, jobs: 1 },
  { type: 'house', label: 'Houses', open: [0, 24], dx: 0, dz: 11, jobs: 0 },
];

export const FIRST_NAMES = ['Ada', 'Bram', 'Cora', 'Dell', 'Elin', 'Fenn', 'Gale', 'Hana', 'Ivor', 'Juno', 'Kell', 'Lark'];

export function mulberry32(a) {
  let t = a >>> 0;
  return function rand() {
    t = (t + 0x6d2b79f5) >>> 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const round1 = (v) => Math.round(v * 10) / 10;
const round2 = (v) => Math.round(v * 100) / 100;
const round3 = (v) => Math.round(v * 1000) / 1000;
const round4 = (v) => Math.round(v * 10000) / 10000;

export function seasonIndexForDay(day) {
  return Math.floor((Math.max(1, day) - 1) / DAYS_PER_SEASON) % SEASONS.length;
}
export function yearForDay(day) {
  return Math.floor((Math.max(1, day) - 1) / (DAYS_PER_SEASON * SEASONS.length)) + 1;
}
export function seasonRow(i) {
  return SEASONS[(((i | 0) % SEASONS.length) + SEASONS.length) % SEASONS.length];
}
export function weatherFor(seasonIndex, roll) {
  const rows = WEATHER_BY_SEASON[(((seasonIndex | 0) % 4) + 4) % 4];
  const total = rows.reduce((n, x) => n + x.weight, 0);
  let pick = clamp(roll, 0, 0.999999) * total;
  for (const row of rows) {
    pick -= row.weight;
    if (pick < 0) return row.id;
  }
  return rows[rows.length - 1].id;
}
export function isLotOpen(lot, tod) {
  if (!lot || !lot.open) return true;
  const [o, c] = lot.open;
  if (c === 24) return tod >= o;
  return tod >= o && tod < c;
}
export function moodBand(mood) {
  if (mood >= 80) return 'Joyful';
  if (mood >= 60) return 'Content';
  if (mood >= 40) return 'Uneasy';
  if (mood >= 20) return 'Low';
  return 'Miserable';
}

export function dayOf(state) { return Math.floor(state.tick / DAY_TICKS) + 1; }
export function tickOfDay(state) { return state.tick % DAY_TICKS; }
export function hoursOf(state) { return (tickOfDay(state) / DAY_TICKS) * 24; }
export function clockOf(state) {
  const tod = hoursOf(state);
  const h = Math.floor(tod);
  const m = Math.floor((tod - h) * 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}
export function seasonOf(state) { return seasonRow(state.season); }

// ---- accents, yips, caution and drift ---------------------------------------
// Recipes, caution values and drift limits live in rules/accents.json.
// This code only reads them. Every homeland has one invented accent; no real
// people, culture or language is named anywhere.

const CONTACT_RADIUS = 5;
const ARRIVE_DIST = 0.25;
const ACCENT_HOURS_PER_TICK = 24 / DAY_TICKS;

export function homelandRow(rules, accentId) {
  const row = (rules && rules.homelands ? rules.homelands : []).find((h) => h.id === accentId);
  if (!row) throw new Error(`unknown accent: ${accentId}`);
  return row;
}

// The base sound recipe for one homeland (pitch, rhythm, vowel shift, yip shape).
export function accentRecipe(rules, accentId) {
  const h = homelandRow(rules, accentId);
  return {
    accentId: h.id,
    name: h.name,
    accent: h.accent,
    seed: h.seed,
    pitchOffset: h.recipe.pitchOffset,
    rhythm: h.recipe.rhythm,
    vowelShift: h.recipe.vowelShift,
    yipShape: h.recipe.yipShape,
  };
}

// Blend a small drift of a second accent into the base recipe. The drift is
// capped by rules.drift.maxAmount, so it can never replace the base accent.
export function blendAccentRecipe(rules, accentId, drift = null) {
  const base = accentRecipe(rules, accentId);
  if (!drift || !drift.accentId || drift.accentId === accentId || !(drift.amount > 0)) {
    return { ...base, driftAccentId: null, driftAccentName: null, driftAmount: 0 };
  }
  const target = accentRecipe(rules, drift.accentId);
  const k = clamp(Number(drift.amount) || 0, 0, rules.drift.maxAmount);
  return {
    ...base,
    pitchOffset: round2(base.pitchOffset + (target.pitchOffset - base.pitchOffset) * k),
    rhythm: round3(base.rhythm + (target.rhythm - base.rhythm) * k),
    vowelShift: round3(base.vowelShift + (target.vowelShift - base.vowelShift) * k),
    yipShape: round3(base.yipShape + (target.yipShape - base.yipShape) * k),
    driftAccentId: target.accentId,
    driftAccentName: target.accent,
    driftAmount: round3(k),
  };
}

export function effectiveRecipe(rules, c) {
  return blendAccentRecipe(rules, c.homeland, c.voice ? c.voice.drift : null);
}

// 3 to 5 playable yip samples, seeded from the homeland so two citizens from
// the same homeland sound alike and two homelands sound clearly different.
export function generateYips(rules, accentId, drift = null) {
  const recipe = blendAccentRecipe(rules, accentId, drift);
  const h = homelandRow(rules, accentId);
  const count = Math.round(clamp(rules.voice.yipsPerCitizen ?? 4, 3, 5));
  const rand = mulberry32(h.seed);
  const base = rules.voice.baseFrequency ?? 210;
  const seconds = rules.voice.yipSeconds ?? 0.22;
  const samples = [];
  for (let i = 0; i < count; i++) {
    const jitter = rand() - 0.5;
    const rhythmJ = 0.9 + rand() * 0.2;
    const vowelJ = 0.94 + rand() * 0.12;
    const shapeJ = clamp(recipe.yipShape + jitter * 0.12, 0, 1);
    const durJ = 0.85 + rand() * 0.3;
    const semis = recipe.pitchOffset + jitter * 0.6;
    const freq = base * Math.pow(2, semis / 12);
    const vowel = recipe.vowelShift * vowelJ;
    samples.push({
      index: i + 1,
      label: `Yip ${i + 1}`,
      accentId,
      accentName: h.accent,
      baseFrequency: round1(freq),
      endFrequency: round1(freq * (0.62 + shapeJ * 0.35)),
      rhythm: round3(recipe.rhythm * rhythmJ),
      vowelShift: round3(vowel),
      yipShape: round3(shapeJ),
      duration: round3(seconds * (0.8 + shapeJ * 0.6) * durJ),
      formant: round1(650 * vowel),
    });
  }
  return samples;
}

function pushCautionChange(c, accentId, before, after, day, reason) {
  const delta = round2(after - (before == null ? 0 : before));
  const change = { day, accentId, before, after, delta, reason };
  c.cautionLog.push(change);
  c.lastChange[accentId] = { ...change };
  if (c.cautionLog.length > 400) c.cautionLog.splice(0, c.cautionLog.length - 400);
  return change;
}

function contactKindForLot(lot) {
  if (!lot) return 'talked';
  if (lot.type === 'tavern' || lot.type === 'bakery') return 'shared a meal';
  if (lot.type === 'market') return 'traded';
  return 'worked beside or talked';
}

function addContactHours(c, accentId, hours, kind) {
  if (!(hours > 0)) return;
  c.contactHours[accentId] = round4((c.contactHours[accentId] || 0) + hours);
  c.contactToday[accentId] = round4((c.contactToday[accentId] || 0) + hours);
  if (!c.contactKindToday[accentId] && kind) c.contactKindToday[accentId] = kind;
}

// How many town hours of contact each citizen has near the accents of others.
// Time counts when two citizens stand together at the same lot and are awake,
// by talking, working beside, trading or sharing a meal.
function updateAccentContact(state) {
  const cs = state.citizens;
  for (let i = 0; i < cs.length; i++) {
    const a = cs[i];
    if (a.onRoad) continue;
    for (let j = i + 1; j < cs.length; j++) {
      const b = cs[j];
      if (b.onRoad) continue;
      if (a.targetLot !== b.targetLot) continue;
      if (a.state === 'resting' && b.state === 'resting') continue;
      if (Math.hypot(a.x - b.x, a.z - b.z) > CONTACT_RADIUS) continue;
      const lot = state.lots.find((l) => l.id === a.targetLot);
      const kind = contactKindForLot(lot);
      addContactHours(a, b.homeland, ACCENT_HOURS_PER_TICK, kind);
      addContactHours(b, a.homeland, ACCENT_HOURS_PER_TICK, kind);
    }
  }
}

function settleCitizenDrift(c, rules) {
  const d = c.voice.drift;
  const dr = rules.drift;
  let bestId = null;
  let bestHours = 0;
  for (const h of rules.homelands) {
    if (h.id === c.homeland) continue;
    const hrs = c.contactToday[h.id] || 0;
    if (hrs > bestHours) { bestHours = hrs; bestId = h.id; }
  }
  if (bestId) {
    if (!d.accentId) {
      d.accentId = bestId;
      d.amount = round3(Math.min(dr.maxAmount, bestHours * dr.gainPerContactHour));
    } else if (d.accentId === bestId) {
      d.amount = round3(Math.min(dr.maxAmount, d.amount + bestHours * dr.gainPerContactHour));
    } else {
      d.amount = round3(Math.max(0, d.amount - dr.decayPerDay));
      if (d.amount < dr.minAmount) {
        d.accentId = bestId;
        d.amount = round3(Math.min(dr.maxAmount, bestHours * dr.gainPerContactHour));
      }
    }
  } else {
    d.amount = round3(Math.max(0, d.amount - dr.decayPerDay));
    if (d.amount < dr.minAmount) { d.accentId = null; d.amount = 0; }
  }
}

// Once a day: caution falls with today's contact hours, rises slightly after a
// long time with no contact, and drift follows who the citizen was near.
function settleAccentDay(state) {
  const rules = state.rules;
  const cr = rules.caution;
  const reportDay = Math.max(1, dayOf(state) - 1);
  for (const c of state.citizens) {
    settleCitizenDrift(c, rules);
    for (const h of rules.homelands) {
      const aid = h.id;
      const hours = c.contactToday[aid] || 0;
      if (state.zeroCaution) {
        c.caution[aid] = 0;
        c.cautionTrend[aid] = 'steady';
        if (hours > 0) c.noContactDays[aid] = 0;
        else c.noContactDays[aid] = (c.noContactDays[aid] || 0) + 1;
        continue;
      }
      const before = c.caution[aid];
      let after = before;
      let reason = null;
      if (hours > 0) {
        c.noContactDays[aid] = 0;
        const drop = Math.min(before, hours * cr.fallPerHour);
        after = round2(before - drop);
        if (drop > 0.0001) {
          const kind = c.contactKindToday[aid] || 'near';
          reason = `spent ${hours.toFixed(1)} h near the ${h.accent} (${kind})`;
        }
      } else {
        const days = (c.noContactDays[aid] || 0) + 1;
        c.noContactDays[aid] = days;
        if (aid !== c.homeland && days > cr.noContactDays) {
          after = round2(Math.min(cr.max, before + cr.risePerDay));
          if (after > before) reason = `no contact with the ${h.accent} for ${days} days`;
        }
      }
      if (after !== before) {
        c.caution[aid] = after;
        const delta = round2(after - before);
        c.cautionTrend[aid] = delta < 0 ? 'falling' : delta > 0 ? 'rising' : 'steady';
        pushCautionChange(c, aid, before, after, reportDay, reason);
      } else {
        c.caution[aid] = after;
        c.cautionTrend[aid] = 'steady';
      }
    }
    for (const h of rules.homelands) {
      c.contactToday[h.id] = 0;
      c.contactKindToday[h.id] = null;
    }
  }
}

// Caution lowers the weight of another citizen as a shared-job partner, a trade
// partner or a helper. It never touches food, rest or housing.
export function partnerWeight(state, c, other, kind) {
  const rules = state.rules;
  const caution = c.caution && Number.isFinite(c.caution[other.homeland])
    ? c.caution[other.homeland]
    : rules.caution.outsideStart;
  const base = (rules.caution.kindWeights && rules.caution.kindWeights[kind]) ?? 1;
  return round3(Math.max(0.05, base * (1 - clamp(caution, 0, rules.caution.max) / 125)));
}

export function abstainChance(state, c, candidates) {
  const rules = state.rules;
  if (!candidates || !candidates.length) return 1;
  let worst = 0;
  for (const o of candidates) {
    const value = c.caution[o.homeland];
    worst = Math.max(worst, Number.isFinite(value) ? value : rules.caution.outsideStart);
  }
  const high = rules.caution.highThreshold;
  const span = Math.max(1, rules.caution.max - high);
  return round3(clamp(((worst - high) / span) * rules.caution.maxAbstainChance, 0, rules.caution.maxAbstainChance));
}

// Deterministic pick with one roll. A high caution can make the citizen keep to
// their own tasks instead, and lowers each uneasy partner's weight.
export function pickPartner(state, c, candidates, kind, roll = 0.5) {
  if (!candidates || !candidates.length) return null;
  const r = clamp(Number.isFinite(roll) ? roll : 0.5, 0, 0.999999);
  const abstain = abstainChance(state, c, candidates);
  if (r < abstain) return null;
  const span = 1 - abstain;
  const pickRoll = span > 0 ? (r - abstain) / span : 0;
  const weights = candidates.map((o) => partnerWeight(state, c, o, kind));
  const total = weights.reduce((a, b) => a + b, 0);
  if (total <= 0) return null;
  let x = pickRoll * total;
  for (let i = 0; i < candidates.length; i++) {
    x -= weights[i];
    if (x < 0) return candidates[i];
  }
  return candidates[candidates.length - 1];
}

function mostUneasy(rules, c, candidates) {
  let worst = null;
  let value = -1;
  for (const o of candidates) {
    const v = c.caution[o.homeland];
    const val = Number.isFinite(v) ? v : rules.caution.outsideStart;
    if (val > value) { value = val; worst = o; }
  }
  if (!worst) return null;
  return { candidate: worst, accentId: worst.homeland, accentName: homelandRow(rules, worst.homeland).accent, caution: value };
}

function socialRoll(state, c, salt) {
  const seed = (Math.imul(state.seed + 1, 7919) + Math.imul(state.tick + 1, 131) + Math.imul((c.index ?? 0) + 1, 17) + Math.imul(salt + 1, 53)) >>> 0;
  return mulberry32(seed)();
}

// One social round each day: each citizen chooses who to work beside, trade
// with and ask for help. High caution lowers those chances and the log says so
// in plain words. Nothing here changes food, rest or housing.
export function runSocialRound(state, options = {}) {
  const rules = state.rules;
  let salt = 0;
  for (const c of state.citizens) {
    if (c.onRoad) continue;
    const others = state.citizens.filter((o) => o !== c && !o.onRoad);
    const coworkers = others.filter((o) => o.workplaceLot === c.workplaceLot);
    const entries = [
      { kind: 'job', pool: coworkers, picked: (p) => `chose to work beside ${p.name}`, refused: 'kept to own tasks', hours: 0.5, contact: 'worked beside' },
      { kind: 'trade', pool: others, picked: (p) => `traded with ${p.name}`, refused: 'skipped trading today', hours: 0.25, contact: 'traded' },
      { kind: 'help', pool: others, picked: (p) => `asked ${p.name} for help`, refused: 'did not ask for help', hours: 0.25, contact: 'asked for help' },
    ];
    for (const entry of entries) {
      if (!entry.pool.length) { salt++; continue; }
      const roll = typeof options.rollFn === 'function' ? options.rollFn(entry.kind, c, salt) : socialRoll(state, c, salt);
      salt++;
      const picked = pickPartner(state, c, entry.pool, entry.kind, roll);
      if (picked) {
        state.events.push({ tick: state.tick, type: 'social', text: `${c.name} ${entry.picked(picked)}` });
        addContactHours(c, picked.homeland, entry.hours, entry.contact);
        addContactHours(picked, c.homeland, entry.hours, entry.contact);
      } else {
        const target = mostUneasy(rules, c, entry.pool);
        if (target) {
          state.events.push({
            tick: state.tick,
            type: 'social',
            text: `${c.name} ${entry.refused}, uneasy about the ${target.accentName}`,
          });
        }
      }
    }
  }
}

// Reset one citizen's caution to zero. The change is recorded with its day.
export function resetCaution(state, citizenId, reason = 'caution reset by hand') {
  const c = state.citizens.find((x) => x.id === citizenId);
  if (!c) throw new Error(`unknown citizen: ${citizenId}`);
  const day = dayOf(state);
  for (const h of state.rules.homelands) {
    const before = c.caution[h.id];
    if (before > 0) {
      c.caution[h.id] = 0;
      c.cautionTrend[h.id] = 'steady';
      pushCautionChange(c, h.id, before, 0, day, reason);
    }
  }
  state.events.push({ tick: state.tick, type: 'caution', text: `${c.name}'s caution was reset to zero` });
  return c;
}

// Town-wide toggle: set every citizen's caution to zero and hold it there while on.
export function setTownCautionToZero(state, on = true) {
  state.zeroCaution = !!on;
  const day = dayOf(state);
  if (state.zeroCaution) {
    for (const c of state.citizens) {
      for (const h of state.rules.homelands) {
        const before = c.caution[h.id];
        if (before > 0) {
          c.caution[h.id] = 0;
          c.cautionTrend[h.id] = 'steady';
          pushCautionChange(c, h.id, before, 0, day, 'town caution set to zero');
        }
      }
    }
    state.events.push({ tick: state.tick, type: 'caution', text: 'Town caution was set to zero' });
  } else {
    state.events.push({ tick: state.tick, type: 'caution', text: 'Town caution reset is off' });
  }
  return state.zeroCaution;
}

// Plain data for the citizen voice line and the Voices panel.
export function voiceReadout(state, c, rules = state.rules) {
  const h = homelandRow(rules, c.homeland);
  const drift = c.voice.drift;
  const driftName = drift.accentId ? homelandRow(rules, drift.accentId).accent : null;
  const drifted = !!(drift.accentId && drift.amount >= rules.drift.minAmount);
  const accentName = drifted ? `${h.accent} (slight ${driftName} drift ${Math.round(drift.amount * 100)}%)` : h.accent;
  let topId = rules.homelands[0].id;
  let topVal = -1;
  for (const row of rules.homelands) {
    const v = c.caution[row.id] ?? 0;
    if (v > topVal) { topVal = v; topId = row.id; }
  }
  const resolve = (ch) => ({ ...ch, accentName: homelandRow(rules, ch.accentId).accent });
  const changes = c.cautionLog.map(resolve);
  const lastChange = changes.length ? changes[changes.length - 1] : null;
  return {
    accentId: c.homeland,
    accentName,
    baseAccentName: h.accent,
    driftAccentId: drift.accentId,
    driftAccentName: driftName,
    driftAmount: drift.amount,
    recipe: effectiveRecipe(rules, c),
    yips: generateYips(rules, c.homeland, drift),
    caution: { accentId: topId, accentName: homelandRow(rules, topId).accent, number: round1(c.caution[topId]) },
    ownCaution: round1(c.caution[c.homeland]),
    lastChange,
    changes,
  };
}

// Job choice score: job fit, skill, walk cost (needs and mood), home penalty.
export function scoreChoice(c, lot, jobId, distanceMeters, options = {}) {
  const fitJob = JOB_BY_ID[jobId] ? jobId : 'hauling';
  const fit = c.jobId === fitJob ? 35 : 0;
  const skill = ((c.skills && c.skills[fitJob]) || 0) * 20;
  const hunger = options.hunger ?? c.needs.hunger;
  const rest = options.rest ?? c.needs.rest;
  const mood = options.mood ?? c.mood;
  const homePenalty = lot.id === c.homeLot ? -1000 : 0;
  const distanceWeight = 0.15 + (rest / 100) * 0.8 + (hunger / 100) * 0.6 + (mood < 40 ? 0.3 : 0);
  const moodBonus = (mood - 50) * 0.15 + (mood >= 80 ? 4 : 0);
  const open = isLotOpen(lot, options.tod ?? 12) ? 10 : -40;
  const jobsAt = LOT_JOBS[lot.type] || [];
  const jobFit = jobsAt.includes(fitJob) ? 12 : -20;
  return round1(fit + skill + moodBonus + open + jobFit + homePenalty - distanceMeters * distanceWeight);
}

// One open job slot per lot. Each citizen picks the best scoring open slot.
export function chooseJobs(state) {
  const tod = hoursOf(state);
  const slots = [];
  for (const lot of state.lots) {
    for (let i = 0; i < (lot.jobs || 0); i++) slots.push(lot);
  }
  const taken = new Set();
  const assigned = [];
  const firstTownId = state.towns && state.towns[0] ? state.towns[0].id : null;
  for (const c of state.citizens) {
    const townId = c.townId || firstTownId;
    for (const lot of state.lots) {
      if (townId && lot.townId && lot.townId !== townId) continue;
      const row = LOT_JOBS[lot.type] || [];
      c.skills = c.skills || {};
      for (const jobId of row) c.skills[jobId] = Math.max(c.skills[jobId] || 0, 0.2);
    }
  }
  for (const c of state.citizens) {
    if (c.onRoad) continue;
    const townId = c.townId || firstTownId;
    let best = null;
    for (let si = 0; si < slots.length; si++) {
      if (taken.has(si)) continue;
      const lot = slots[si];
      if (townId && lot.townId && lot.townId !== townId) continue;
      for (const jobId of LOT_JOBS[lot.type] || []) {
        const dist = Math.hypot(lot.x - c.x, lot.z - c.z);
        const score = scoreChoice(c, lot, jobId, dist, { tod });
        if (!best || score > best.score) best = { si, lot, jobId, score };
      }
    }
    if (!best) continue;
    taken.add(best.si);
    const changed = c.jobId !== best.jobId || c.workplaceLot !== best.lot.id;
    c.jobId = best.jobId;
    c.jobLabel = JOB_BY_ID[best.jobId].label;
    c.workplaceLot = best.lot.id;
    if (c.ownTask) c.ownTask.label = `${c.jobLabel} at ${best.lot.name}`;
    c.skills[best.jobId] = round1(Math.min(1, (c.skills[best.jobId] || 0) + 0.05));
    if (changed) {
      state.events.push({ tick: state.tick, type: 'job', text: `${c.name} takes ${c.jobLabel} at ${best.lot.name}` });
    }
    assigned.push({ id: c.id, jobId: c.jobId, lotId: best.lot.id });
  }
  state.lastJobs = assigned;
  return assigned;
}

export function createTown({ seed = 7, citizens = 6, startTick = 6 * 600, rules } = {}) {
  if (!rules || !Array.isArray(rules.homelands) || !rules.homelands.length) {
    throw new Error('createTown needs rules data with homelands (rules/accents.json)');
  }
  if (!rules.help || !rules.help.tiers) {
    throw new Error('rules.help is missing (rules/accents.json)');
  }
  const rand = mulberry32(seed);
  const caravanRules = rules.caravans && Array.isArray(rules.caravans.towns) && rules.caravans.towns.length
    ? rules.caravans
    : { towns: [{ id: 'belfry', name: 'Belfry', color: '#f2c14e', x: 0, z: 2, stock: { food: 80, water: 80, goods: 10 } }] };
  const towns = caravanRules.towns.map((t) => ({
    id: t.id,
    name: t.name,
    color: t.color,
    x: t.x,
    z: t.z,
    stock: { food: 0, water: 0, goods: 0, ...(t.stock || {}) },
  }));
  const firstTown = towns[0];
  const lots = LOT_DEFS.map((l, i) => ({ ...l, id: `lot_${i + 1}`, townId: firstTown.id, active: true, index: i }));
  for (let ti = 1; ti < towns.length; ti++) {
    const town = towns[ti];
    for (const def of EXTRA_TOWN_LOTS) {
      const index = lots.length;
      lots.push({
        type: def.type,
        name: `${town.name} ${def.label}`,
        open: [...def.open],
        x: round1(town.x + def.dx),
        z: round1(town.z + def.dz),
        jobs: def.jobs,
        id: `lot_${index + 1}`,
        townId: town.id,
        active: true,
        index,
      });
    }
  }
  const state = {
    seed,
    tick: startTick, // start at 06:00 on day 1
    season: 0,
    weather: 'clear',
    weatherUntil: startTick + 3000,
    towns,
    lots,
    citizens: [],
    events: [],
    lastJobs: [],
    nextId: 1,
    rules,
    zeroCaution: false,
    help: { nextAskId: 1, asks: [] },
    oddJobs: makeOddJobs(rules),
    caravans: makeCaravanState(),
  };
  const homes = lots.find((l) => l.townId === firstTown.id && l.type === 'house') || lots.find((l) => l.type === 'house');
  const workLots = lots.filter((l) => l.townId === firstTown.id && l.jobs > 0);
  for (let i = 0; i < citizens; i++) {
    const job = JOBS[Math.floor(rand() * JOBS.length)];
    const work = workLots[Math.floor(rand() * workLots.length)];
    const age = 20 + Math.floor(rand() * 40);
    const home = rules.homelands[i % rules.homelands.length];
    const caution = {};
    const contactHours = {};
    const contactToday = {};
    const contactKindToday = {};
    const noContactDays = {};
    const cautionTrend = {};
    const cautionLog = [];
    const lastChange = {};
    for (const h of rules.homelands) {
      const own = h.id === home.id;
      const start = own ? rules.caution.ownStart : rules.caution.outsideStart;
      caution[h.id] = start;
      contactHours[h.id] = 0;
      contactToday[h.id] = 0;
      contactKindToday[h.id] = null;
      noContactDays[h.id] = 0;
      cautionTrend[h.id] = 'steady';
      const change = {
        day: 1,
        accentId: h.id,
        before: null,
        after: start,
        delta: start,
        reason: own ? `started at ${start} (own accent)` : `started at ${start} (outside accent)`,
      };
      cautionLog.push(change);
      lastChange[h.id] = { ...change };
    }
    const c = {
      id: `c${state.nextId++}`,
      index: i,
      name: FIRST_NAMES[i % FIRST_NAMES.length],
      age,
      adult: age >= 20,
      jobId: job.id,
      jobLabel: job.label,
      workplaceLot: work.id,
      homeLot: homes.id,
      townId: firstTown.id,
      onRoad: false,
      caravanId: null,
      homeland: home.id,
      accentId: home.id,
      voice: { baseAccentId: home.id, drift: { accentId: null, amount: 0 } },
      caution,
      contactHours,
      contactToday,
      contactKindToday,
      noContactDays,
      cautionTrend,
      cautionLog,
      lastChange,
      needs: {
        hunger: round1(15 + rand() * 20),
        rest: round1(10 + rand() * 20),
        social: round1(20 + rand() * 20),
        fun: 0,
      },
      mood: 55 + Math.floor(rand() * 20),
      moodReasons: [],
      coins: 5 + Math.floor(rand() * 20),
      skills: { [job.id]: round1(0.2 + rand() * 0.3) },
      x: round1(homes.x + (rand() - 0.5) * 10),
      z: round1(homes.z + (rand() - 0.5) * 6),
      state: 'resting',
      targetLot: homes.id,
      therapyCooldownUntil: 0,
      tavernCooldownUntil: 0,
      workTimer: 0,
      chirpCount: 0,
    };
    c.needs.fun = round1(clamp(10 + c.needs.social * 0.5, 0, 100));
    c.moodBand = moodBand(c.mood);
    c.moodReasons = [];
    c.ownTask = makeOwnTask(state, c, dayOf(state));
    c.help = makeCitizenHelp(rules);
    state.citizens.push(c);
  }
  state.weather = weatherFor(0, rand());
  chooseJobs(state);
  return state;
}

// One 0.1 s town tick: clock, day rollover, weather, dawn jobs, needs and mood.
export function runTick(state) {
  state.tick += 1;
  const day = dayOf(state);
  const tod = hoursOf(state);
  const season = seasonRow(seasonIndexForDay(day));
  state.season = seasonIndexForDay(day);
  const dt = 1 / TICK_HZ;
  if (state.tick % DAY_TICKS === 0) {
    state.events.push({ tick: state.tick, type: 'day', text: `Day ${day} begins` });
    settleAccentDay(state);
    resetHelpDay(state);
  }
  if (state.tick >= state.weatherUntil) {
    const rand = mulberry32(state.seed + state.tick);
    const next = weatherFor(state.season, rand());
    if (next !== state.weather) state.events.push({ tick: state.tick, type: 'weather', text: `Weather turns ${next}` });
    state.weather = next;
    state.weatherUntil = state.tick + 1800 + Math.floor(rand() * 2400);
  }
  if (state.tick % DAY_TICKS === DAWN_TICK) {
    chooseJobs(state);
    state.events.push({ tick: state.tick, type: 'dawn', text: 'Dawn: citizens choose their jobs' });
  }
  for (const c of state.citizens) {
    updateCitizen(state, c, tod, dt, season);
  }
  updateAccentContact(state);
  updateHelp(state);
  updateCaravans(state);
  if (state.tick % MOOD_DECISION_TICKS === 0) decideMoodCare(state, tod);
  if (state.tick % DAY_TICKS === Math.floor((12 * DAY_TICKS) / 24)) runSocialRound(state);
}

export function stepTown(state, ticks = 1) {
  for (let i = 0; i < ticks; i++) runTick(state);
  return state;
}

function updateCitizen(state, c, tod, dt, season) {
  if (c.onRoad) { c.state = 'travelling'; return; }
  const night = tod < 6 || tod >= 22;
  const workLot = state.lots.find((l) => l.id === c.workplaceLot);
  const home = state.lots.find((l) => l.id === c.homeLot);
  const atWork = !night && workLot && isLotOpen(workLot, tod);
  c.state = night ? 'resting' : atWork ? 'working' : 'idle';
  c.targetLot = night ? c.homeLot : atWork ? c.workplaceLot : c.homeLot;
  const lot = state.lots.find((l) => l.id === c.targetLot);
  if (lot) {
    const dx = lot.x - c.x;
    const dz = lot.z - c.z;
    const d = Math.hypot(dx, dz);
    if (d > 0.2) {
      const speed = 4.2 * dt * (c.needs.rest < 20 ? 0.6 : 1);
      c.x = round1(c.x + (dx / d) * Math.min(d, speed));
      c.z = round1(c.z + (dz / d) * Math.min(d, speed));
    }
  }
  const weatherPenalty = state.weather === 'storm' ? 0.04 : state.weather === 'cold' ? 0.02 : 0;
  c.needs.hunger = round1(clamp(c.needs.hunger + dt * 0.28 * season.hungerRate, 0, 100));
  c.needs.social = round1(clamp(c.needs.social + dt * 0.16, 0, 100));
  c.needs.fun = round1(clamp(c.needs.fun + dt * 0.12, 0, 100));
  if (c.state === 'resting') {
    c.needs.rest = round1(clamp(c.needs.rest + dt * 5.5 * season.restRate, 0, 100));
  } else {
    c.needs.rest = round1(clamp(c.needs.rest - dt * (c.state === 'working' ? 1.3 : 0.8), 0, 100));
  }
  if (atWork) c.workTimer += dt;

  // Mood: baseline from needs, season, weather and work; drifts toward it.
  const reasons = [];
  let target = 50 + season.mood;
  if (c.needs.hunger > 70) { target -= (c.needs.hunger - 70) * 0.5; reasons.push('Hungry'); }
  if (c.needs.rest < 25) { target -= (25 - c.needs.rest) * 0.5; reasons.push('Tired'); }
  if (c.needs.social < 25) { target -= (25 - c.needs.social) * 0.4; reasons.push('Lonely'); }
  if (c.state === 'working') target += 4;
  target -= weatherPenalty * 100;
  target = clamp(target, 0, 100);
  c.mood = round1(clamp(c.mood + (target - c.mood) * Math.min(1, dt * 0.05), 0, 100));
  c.moodReasons = reasons;
  c.moodBand = moodBand(c.mood);
}

// Mood care: low-mood citizens visit the therapy house (opens 8-18), and in
// the evening anyone with coins can visit the tavern for +3 mood for 2 coins.
export function decideMoodCare(state, tod) {
  const therapy = state.lots.find((l) => l.type === 'therapist_house');
  const tavern = state.lots.find((l) => l.type === 'tavern');
  for (const c of state.citizens) {
    if (c.onRoad) continue;
    if (c.mood < 40 && c.needs.fun < 45 && therapy && isLotOpen(therapy, tod) && state.tick >= c.therapyCooldownUntil) {
      c.mood = round1(clamp(c.mood + 12, 0, 100));
      c.needs.fun = round1(clamp(c.needs.fun + 20, 0, 100));
      c.therapyCooldownUntil = state.tick + DAY_TICKS;
      state.events.push({ tick: state.tick, type: 'therapy', text: `${c.name} visits the therapy house` });
    } else if (c.mood < 60 && c.coins >= 2 && tavern && isLotOpen(tavern, tod) && state.tick >= c.tavernCooldownUntil) {
      c.coins -= 2;
      c.mood = round1(clamp(c.mood + 3, 0, 100));
      c.needs.social = round1(clamp(c.needs.social + 15, 0, 100));
      c.tavernCooldownUntil = state.tick + DAY_TICKS;
      state.events.push({ tick: state.tick, type: 'tavern', text: `${c.name} spends the evening at the tavern` });
    }
  }
}

export function townSummary(state) {
  const moods = state.citizens.map((c) => c.mood);
  const avg = moods.length ? round1(moods.reduce((a, b) => a + b, 0) / moods.length) : 0;
  const bands = {};
  for (const c of state.citizens) bands[c.moodBand] = (bands[c.moodBand] || 0) + 1;
  return {
    day: dayOf(state),
    clock: clockOf(state),
    season: seasonRow(state.season).name,
    weather: state.weather,
    citizens: state.citizens.length,
    working: state.citizens.filter((c) => c.state === 'working').length,
    resting: state.citizens.filter((c) => c.state === 'resting').length,
    avgMood: avg,
    bands,
    zeroCaution: !!state.zeroCaution,
  };
}
