// Town sim: citizens, jobs, needs, mood and the day cycle, with real travel
// time, work time, skill checks and supplies that wait on the clock.
// Pure ESM, no DOM, deterministic by seed.
//
// One tick is 0.1 s at 1x (10 Hz). Day cycle: 14400 ticks per day (24 minutes),
// dawn tick 3600 = 06:00, when chooseJobs() gives every citizen a job slot.
//
// Travel: every citizen has a position and a walk speed. A move takes
// distance / speed; nothing teleports. Work: a batch takes workTicksFor(job,
// skill) ticks and only then adds its goods. Supplies are spent when the batch
// starts, so a failed or interrupted batch wastes them.

export const TICK_HZ = 10;
export const DAY_TICKS = 14400;
export const DAWN_TICK = 3600;
export const MOOD_DECISION_TICKS = 1800; // 3 minutes of town time
export const DAYS_PER_SEASON = 2;
export const WALK_SPEED = 4.0; // world units per second at 1x
export const ARRIVE_DIST = 0.25;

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
  { id: 'construction', label: 'Construction', category: 'Civic', good: 'building' },
  { id: 'medical', label: 'Medical triage', category: 'Civic', good: 'coin' },
  { id: 'sanitation', label: 'Sanitation', category: 'Civic', good: 'coin' },
  { id: 'woodcutting', label: 'Woodcutting', category: 'Civic', good: 'wood' },
  { id: 'expedition', label: 'Expedition', category: 'Civic', good: 'stone' },
];
const JOB_BY_ID = Object.fromEntries(JOBS.map((j) => [j.id, j]));

// What each job turns into what: `in` is spent at the start of a batch,
// `out` is added when the batch ends. `baseTicks` is the time at skill 0.
export const RECIPES = {
  farming: { in: {}, out: { grain: 3 }, baseTicks: 100 },
  foraging: { in: {}, out: { berries: 3 }, baseTicks: 90 },
  water: { in: {}, out: { water: 3 }, baseTicks: 80 },
  woodcutting: { in: {}, out: { wood: 3 }, baseTicks: 110 },
  expedition: { in: {}, out: { stone: 2 }, baseTicks: 140 },
  baking: { in: { grain: 2 }, out: { bread: 2 }, baseTicks: 120 },
  carpentry: { in: { wood: 2 }, out: { planks: 2 }, baseTicks: 140 },
  blacksmithing: { in: { stone: 2 }, out: { tools: 1 }, baseTicks: 160 },
  tanning: { in: {}, out: { leather: 1 }, baseTicks: 110 },
  guarding: { in: {}, out: { coin: 2 }, baseTicks: 100 },
  hauling: { in: {}, out: { coin: 2 }, baseTicks: 100 },
  construction: { in: { planks: 2 }, out: { building: 1 }, baseTicks: 220, fail: 0.3 },
  medical: { in: {}, out: { coin: 2 }, baseTicks: 110 },
  sanitation: { in: {}, out: { coin: 1 }, baseTicks: 90 },
};

export const GOOD_LABEL = {
  grain: 'grain', berries: 'berries', water: 'water', wood: 'wood', stone: 'stone',
  bread: 'loaves of bread', planks: 'planks', tools: 'tools', leather: 'leather',
  coin: 'coins', building: 'a building',
};

export const BUILDINGS = ['a new house', 'a storehouse', 'a well', 'a watchtower', 'a barn', 'a bakery oven', 'a footbridge', 'a market stall'];

export const START_STOCK = { grain: 2, berries: 0, water: 0, wood: 2, planks: 0, stone: 0, bread: 0, tools: 0, leather: 0, coin: 0 };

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

// Starting roles so the town always has a supply chain: wood -> planks -> build.
export const INITIAL_ROLES = [
  { jobId: 'woodcutting', lotType: 'workshop' },
  { jobId: 'carpentry', lotType: 'workshop' },
  { jobId: 'construction', lotType: 'town_hall' },
  { jobId: 'farming', lotType: 'farm' },
  { jobId: 'baking', lotType: 'bakery' },
  { jobId: 'foraging', lotType: 'garden' },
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
const skillOf = (c, jobId) => clamp(Number(c.skills && c.skills[jobId]) || 0, 0, 1);
const lotById = (state, id) => state.lots.find((l) => l.id === id) || null;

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

// ---- skill -----------------------------------------------------------------

// Batch time in ticks: a master (skill 1) works in half the base time, a
// novice (skill 0) takes one and a half times the base time.
export function workTicksFor(jobId, skill) {
  const recipe = RECIPES[jobId] || RECIPES.hauling;
  const s = clamp(Number.isFinite(skill) ? skill : 0, 0, 1);
  return Math.max(10, Math.round(recipe.baseTicks * (1.5 - s)));
}

// Real chance to fail the batch: low at high skill, zero for a master.
export function failChanceFor(jobId, skill) {
  const recipe = RECIPES[jobId] || RECIPES.hauling;
  const s = clamp(Number.isFinite(skill) ? skill : 0, 0, 1);
  const base = recipe.fail ?? 0.35;
  return clamp(base * (1 - s), 0, 0.45);
}

// Deterministic roll for the batch a citizen starts on this tick.
export function batchRoll(state, c, salt = 0) {
  const seed = (Math.imul(state.seed + 1, 7919) + Math.imul(state.tick + 1, 131) + Math.imul((c.index ?? 0) + 1, 17) + Math.imul(salt + 1, 53)) >>> 0;
  return mulberry32(seed)();
}

export function nextBuildingName(state) {
  return BUILDINGS[state.buildings.length % BUILDINGS.length];
}

function amountText(goods) {
  return Object.entries(goods).map(([g, n]) => `${n} ${GOOD_LABEL[g] || g}`).join(' and ');
}

// ---- job choice ------------------------------------------------------------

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
  const tod = options.tod ?? 12;
  // A lot that is closed right now but opens later today is still a valid job.
  const [opens, closes] = lot.open || [0, 24];
  const opensToday = closes === 24 ? tod >= opens || opens === 0 : tod < closes;
  const open = isLotOpen(lot, tod) ? 10 : opensToday ? 0 : -40;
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
  for (const c of state.citizens) {
    for (const lot of state.lots) {
      const row = LOT_JOBS[lot.type] || [];
      c.skills = c.skills || {};
      for (const jobId of row) c.skills[jobId] = Math.max(c.skills[jobId] || 0, 0.2);
    }
  }
  for (const c of state.citizens) {
    let best = null;
    for (let si = 0; si < slots.length; si++) {
      if (taken.has(si)) continue;
      const lot = slots[si];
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
    if (changed) {
      c.work = null; // a new job means the old batch is dropped
      state.events.push({ tick: state.tick, type: 'job', text: `${c.name} takes ${c.jobLabel} at ${best.lot.name}` });
    }
    assigned.push({ id: c.id, jobId: c.jobId, lotId: best.lot.id });
  }
  state.lastJobs = assigned;
  return assigned;
}

// ---- town ------------------------------------------------------------------

export function createTown({ seed = 7, citizens = 6, startTick = 6 * 600 } = {}) {
  const rand = mulberry32(seed);
  const state = {
    seed,
    tick: startTick, // start at 06:00 on day 1
    season: 0,
    weather: 'clear',
    weatherUntil: startTick + 3000,
    lots: LOT_DEFS.map((l, i) => ({ ...l, id: `lot_${i + 1}`, active: true, index: i })),
    citizens: [],
    events: [],
    lastJobs: [],
    stock: { ...START_STOCK },
    buildings: [],
    nextId: 1,
  };
  const homes = state.lots.find((l) => l.type === 'house');
  for (let i = 0; i < citizens; i++) {
    const role = INITIAL_ROLES[i % INITIAL_ROLES.length];
    const work = state.lots.find((l) => l.type === role.lotType) || homes;
    const job = JOB_BY_ID[role.jobId] || JOBS[Math.floor(rand() * JOBS.length)];
    const age = 20 + Math.floor(rand() * 40);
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
      needs: {
        hunger: round1(15 + rand() * 20),
        rest: round1(40 + rand() * 20),
        social: round1(20 + rand() * 20),
        fun: 0,
      },
      mood: 55 + Math.floor(rand() * 20),
      moodReasons: [],
      coins: 5 + Math.floor(rand() * 20),
      skills: { [job.id]: round2(0.25 + rand() * 0.3) },
      x: round2(homes.x + (rand() - 0.5) * 10),
      z: round2(homes.z + (rand() - 0.5) * 6),
      state: 'resting',
      mode: 'home',
      targetLot: homes.id,
      errand: null,
      work: null,
      waitingFor: null,
      therapyCooldownUntil: 0,
      tavernCooldownUntil: 0,
      workTimer: 0,
      chirpCount: 0,
    };
    c.needs.fun = round1(clamp(10 + c.needs.social * 0.5, 0, 100));
    c.moodBand = moodBand(c.mood);
    c.moodReasons = [];
    state.citizens.push(c);
  }
  state.weather = weatherFor(0, rand());
  chooseJobs(state);
  return state;
}

// One 0.1 s town tick: clock, day rollover, weather, dawn jobs, citizens, care.
export function runTick(state) {
  state.tick += 1;
  const day = dayOf(state);
  const tod = hoursOf(state);
  const season = seasonRow(seasonIndexForDay(day));
  state.season = seasonIndexForDay(day);
  const dt = 1 / TICK_HZ;
  if (state.tick % DAY_TICKS === 0) {
    state.events.push({ tick: state.tick, type: 'day', text: `Day ${day} begins` });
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
  if (state.tick % MOOD_DECISION_TICKS === 0) decideMoodCare(state, tod);
}

export function stepTown(state, ticks = 1) {
  for (let i = 0; i < ticks; i++) runTick(state);
  return state;
}

// ---- one citizen, one tick -------------------------------------------------

function updateCitizen(state, c, tod, dt, season) {
  const night = tod < 6 || tod >= 22;
  const workLot = lotById(state, c.workplaceLot);
  const home = lotById(state, c.homeLot);
  const errandLot = c.errand ? lotById(state, c.errand.lotId) : null;
  const errandOk = !!(c.errand && errandLot && !night && isLotOpen(errandLot, tod));
  if (c.errand && !errandOk) c.errand = null;
  const canWork = !night && workLot && isLotOpen(workLot, tod);

  let mode;
  let target;
  if (errandOk) { mode = 'errand'; target = errandLot; }
  else if (canWork) { mode = 'work'; target = workLot; }
  else { mode = 'home'; target = home; }
  c.mode = mode;
  c.targetLot = target.id;

  const dx = target.x - c.x;
  const dz = target.z - c.z;
  const dist = Math.hypot(dx, dz);
  const arrived = dist <= ARRIVE_DIST;

  // A batch only runs while the worker stands at the work lot on the clock.
  // Anything else stops it, and the work and the supplies spent are lost.
  if (c.work && !(mode === 'work' && arrived)) {
    const reason = mode === 'errand' ? 'an errand' : night ? 'nightfall' : 'the end of the shift';
    interruptWork(state, c, reason);
  }

  if (!arrived) {
    c.state = 'walking';
    c.waitingFor = null;
    const restFactor = c.needs.rest < 20 ? 0.6 : 1;
    const step = WALK_SPEED * dt * restFactor;
    if (dist <= step) {
      c.x = target.x;
      c.z = target.z;
    } else {
      c.x = round3(c.x + (dx / dist) * step);
      c.z = round3(c.z + (dz / dist) * step);
    }
  } else if (mode === 'home') {
    c.state = 'resting';
    c.waitingFor = null;
  } else if (mode === 'errand') {
    c.state = 'idle';
    c.waitingFor = null;
    finishErrand(state, c, errandLot);
  } else {
    progressWork(state, c, workLot);
  }

  // Needs: rest recovers at home, drains while walking, working or waiting.
  const weatherPenalty = state.weather === 'storm' ? 0.04 : state.weather === 'cold' ? 0.02 : 0;
  c.needs.hunger = round1(clamp(c.needs.hunger + dt * 0.28 * season.hungerRate, 0, 100));
  c.needs.social = round1(clamp(c.needs.social + dt * 0.16, 0, 100));
  c.needs.fun = round1(clamp(c.needs.fun + dt * 0.12, 0, 100));
  if (c.state === 'resting') {
    c.needs.rest = round1(clamp(c.needs.rest + dt * 5.5 * season.restRate, 0, 100));
  } else {
    c.needs.rest = round1(clamp(c.needs.rest - dt * (c.state === 'working' ? 1.3 : 0.8), 0, 100));
  }
  if (c.state === 'working') c.workTimer += dt;

  // Mood: baseline from needs, season, weather and work; drifts toward it.
  const reasons = [];
  let targetMood = 50 + season.mood;
  if (c.needs.hunger > 70) { targetMood -= (c.needs.hunger - 70) * 0.5; reasons.push('Hungry'); }
  if (c.needs.rest < 25) { targetMood -= (25 - c.needs.rest) * 0.5; reasons.push('Tired'); }
  if (c.needs.social < 25) { targetMood -= (25 - c.needs.social) * 0.4; reasons.push('Lonely'); }
  if (c.state === 'working') targetMood += 4;
  else if (c.state === 'waiting') targetMood -= 2;
  targetMood -= weatherPenalty * 100;
  targetMood = clamp(targetMood, 0, 100);
  c.mood = round1(clamp(c.mood + (targetMood - c.mood) * Math.min(1, dt * 0.05), 0, 100));
  c.moodReasons = reasons;
  c.moodBand = moodBand(c.mood);
}

function progressWork(state, c, workLot) {
  if (!c.work) {
    const jobId = c.jobId;
    const recipe = RECIPES[jobId] || RECIPES.hauling;
    const missing = Object.keys(recipe.in).find((good) => (state.stock[good] || 0) < recipe.in[good]);
    if (missing) {
      c.state = 'waiting';
      c.waitingFor = { good: missing, need: recipe.in[missing], have: state.stock[missing] || 0, jobId };
      return;
    }
    for (const [good, n] of Object.entries(recipe.in)) {
      state.stock[good] = (state.stock[good] || 0) - n;
    }
    const skill = skillOf(c, jobId);
    const ticksTotal = workTicksFor(jobId, skill);
    c.work = {
      jobId,
      jobLabel: JOB_BY_ID[jobId] ? JOB_BY_ID[jobId].label : jobId,
      lotId: workLot.id,
      ticksTotal,
      ticksLeft: ticksTotal,
      inputs: { ...recipe.in },
      out: { ...recipe.out },
      willFail: batchRoll(state, c) < failChanceFor(jobId, skill),
    };
    c.waitingFor = null;
    c.state = 'working';
    return;
  }
  c.state = 'working';
  c.waitingFor = null;
  c.work.ticksLeft -= 1;
  if (c.work.ticksLeft <= 0) finishWork(state, c, workLot);
}

function finishWork(state, c, workLot) {
  const w = c.work;
  c.work = null;
  if (w.willFail) {
    state.events.push({
      tick: state.tick,
      type: 'failed',
      text: `${c.name} failed to make ${amountText(w.out)}${w.inputs && Object.keys(w.inputs).length ? ` — ${amountText(w.inputs)} wasted` : ''}`,
    });
    return;
  }
  const skill = skillOf(c, w.jobId);
  c.skills[w.jobId] = round2(Math.min(1, skill + 0.02));
  if (w.out.building) {
    const name = nextBuildingName(state);
    state.buildings.push(name);
    state.events.push({
      tick: state.tick,
      type: 'built',
      text: `${c.name} built ${name} at ${workLot.name}${w.inputs && Object.keys(w.inputs).length ? ` (${amountText(w.inputs)})` : ''}`,
    });
    return;
  }
  for (const [good, n] of Object.entries(w.out)) {
    state.stock[good] = (state.stock[good] || 0) + n;
  }
  state.events.push({
    tick: state.tick,
    type: 'built',
    text: `${c.name} made ${amountText(w.out)} at ${workLot.name}`,
  });
}

function interruptWork(state, c, reason) {
  const w = c.work;
  c.work = null;
  const spent = w.inputs && Object.keys(w.inputs).length ? `${amountText(w.inputs)} lost` : 'progress lost';
  state.events.push({
    tick: state.tick,
    type: 'interrupted',
    text: `${c.name} stopped making ${amountText(w.out)} (${reason}) — ${spent}`,
  });
}

// ---- mood care errands (walk to the lot, then get the effect) ---------------

function decideMoodCare(state, tod) {
  const therapy = state.lots.find((l) => l.type === 'therapist_house');
  const tavern = state.lots.find((l) => l.type === 'tavern');
  const night = tod < 6 || tod >= 22;
  for (const c of state.citizens) {
    if (c.errand) continue;
    if (c.mood < 40 && c.needs.fun < 45 && therapy && !night && isLotOpen(therapy, tod) && state.tick >= c.therapyCooldownUntil) {
      c.errand = { type: 'therapy', lotId: therapy.id };
      c.therapyCooldownUntil = state.tick + DAY_TICKS;
    } else if (c.mood < 60 && c.coins >= 2 && tavern && !night && isLotOpen(tavern, tod) && state.tick >= c.tavernCooldownUntil) {
      c.errand = { type: 'tavern', lotId: tavern.id };
      c.tavernCooldownUntil = state.tick + DAY_TICKS;
    }
  }
}

function finishErrand(state, c, lot) {
  const errand = c.errand;
  c.errand = null;
  if (!errand) return;
  if (errand.type === 'therapy') {
    c.mood = round1(clamp(c.mood + 12, 0, 100));
    c.needs.fun = round1(clamp(c.needs.fun + 20, 0, 100));
    c.moodBand = moodBand(c.mood);
    state.events.push({ tick: state.tick, type: 'therapy', text: `${c.name} visits the ${lot.name}` });
  } else {
    c.coins -= 2;
    c.mood = round1(clamp(c.mood + 3, 0, 100));
    c.needs.social = round1(clamp(c.needs.social + 15, 0, 100));
    c.moodBand = moodBand(c.mood);
    state.events.push({ tick: state.tick, type: 'tavern', text: `${c.name} spends the evening at the ${lot.name}` });
  }
}

// ---- readout ---------------------------------------------------------------

// Plain text for the tap panel: where the citizen is, where they are going,
// what they are making, how long is left and their skill for that job.
export function citizenReadout(state, c) {
  const jobId = c.jobId;
  const job = JOB_BY_ID[jobId];
  const skill = round2(skillOf(c, jobId));
  const lot = lotById(state, c.targetLot);
  const base = {
    name: c.name,
    state: c.state,
    mode: c.mode,
    jobId,
    jobLabel: job ? job.label : jobId,
    skill,
    skillPct: Math.round(skill * 100),
    failPct: Math.round(failChanceFor(jobId, skill) * 100),
    workSeconds: round1(workTicksFor(jobId, skill) / TICK_HZ),
    where: '',
    doing: '',
    etaSeconds: null,
    leftSeconds: null,
    progress: null,
    waiting: false,
  };
  const restFactor = c.needs.rest < 20 ? 0.6 : 1;
  if (c.state === 'walking' && lot) {
    const dist = Math.hypot(lot.x - c.x, lot.z - c.z);
    base.where = `Walking to ${lot.name}`;
    base.etaSeconds = round1(dist / (WALK_SPEED * restFactor));
    base.doing = c.mode === 'errand' ? (c.errand && c.errand.type === 'therapy' ? 'Going to therapy' : 'Going to the tavern') : '';
  } else if (c.mode === 'work') {
    const wl = lotById(state, c.workplaceLot);
    if (c.work) {
      const building = !!c.work.out.building;
      base.where = `${c.work.jobLabel} at ${wl ? wl.name : 'work'}`;
      base.doing = building ? `Building ${nextBuildingName(state)}` : `Making ${amountText(c.work.out)}`;
      base.leftSeconds = round1(c.work.ticksLeft / TICK_HZ);
      base.progress = round2(1 - c.work.ticksLeft / c.work.ticksTotal);
    } else if (c.waitingFor) {
      const wf = c.waitingFor;
      const builder = c.jobId === 'construction';
      base.where = `Waiting at ${wl ? wl.name : 'work'}`;
      base.doing = `${builder ? 'Idle — ' : ''}waiting for ${wf.good} (${wf.have} of ${wf.need} in stock)`;
      base.waiting = true;
    } else {
      base.where = `At ${wl ? wl.name : 'work'}`;
      base.doing = base.jobLabel;
    }
  } else {
    base.where = 'At home';
    base.doing = 'Resting';
  }
  return base;
}

// ---- summary ---------------------------------------------------------------

export function townSummary(state) {
  const moods = state.citizens.map((c) => c.mood);
  const avg = moods.length ? round1(moods.reduce((a, b) => a + b, 0) / moods.length) : 0;
  const bands = {};
  for (const c of state.citizens) bands[c.moodBand] = (bands[c.moodBand] || 0) + 1;
  const count = (s) => state.citizens.filter((c) => c.state === s).length;
  return {
    day: dayOf(state),
    clock: clockOf(state),
    season: seasonRow(state.season).name,
    weather: state.weather,
    citizens: state.citizens.length,
    working: count('working'),
    waiting: count('waiting'),
    walking: count('walking'),
    resting: count('resting'),
    built: state.buildings.length,
    avgMood: avg,
    bands,
    stock: { ...state.stock },
  };
}
