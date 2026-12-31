// Town kit: the real ant-farm loop from the 2D town system, ported as pure ESM.
// Citizens, jobs, needs, mood and the day cycle. No DOM, deterministic by seed.
//
// Day cycle: 14400 ticks per day at 10 Hz (24 minutes). Dawn tick 3600 = 06:00,
// when chooseJobs() gives every citizen a job slot scored by fit, needs and mood.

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
    c.skills[best.jobId] = round1(Math.min(1, (c.skills[best.jobId] || 0) + 0.05));
    if (changed) {
      state.events.push({ tick: state.tick, type: 'job', text: `${c.name} takes ${c.jobLabel} at ${best.lot.name}` });
    }
    assigned.push({ id: c.id, jobId: c.jobId, lotId: best.lot.id });
  }
  state.lastJobs = assigned;
  return assigned;
}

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
    nextId: 1,
  };
  const homes = state.lots.find((l) => l.type === 'house');
  for (let i = 0; i < citizens; i++) {
    const job = JOBS[Math.floor(rand() * JOBS.length)];
    const work = state.lots.filter((l) => l.jobs > 0)[Math.floor(rand() * state.lots.filter((l) => l.jobs > 0).length)];
    const age = 20 + Math.floor(rand() * 40);
    const c = {
      id: `c${state.nextId++}`,
      name: FIRST_NAMES[i % FIRST_NAMES.length],
      age,
      adult: age >= 20,
      jobId: job.id,
      jobLabel: job.label,
      workplaceLot: work.id,
      homeLot: homes.id,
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

function updateCitizen(state, c, tod, dt, season) {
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
  };
}
