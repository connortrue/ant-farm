// T-800 caravans: party travel between towns, supplies, roads and travel log.
// Rules live in rules/accents.json under `caravans`. No DOM, deterministic ticks.

const TICK_HZ = 10;
const DAY_TICKS = 14400;
const TICKS_PER_HOUR = 60 * TICK_HZ;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const round2 = (v) => Math.round(v * 100) / 100;
const round3 = (v) => Math.round(v * 1000) / 1000;
const round4 = (v) => Math.round(v * 10000) / 10000;

function moodBand(mood) {
  if (mood >= 80) return 'Joyful';
  if (mood >= 60) return 'Content';
  if (mood >= 40) return 'Uneasy';
  if (mood >= 20) return 'Low';
  return 'Miserable';
}

function dayOfTick(tick) {
  return Math.floor(tick / DAY_TICKS) + 1;
}

function hoursOfTick(tick) {
  return ((tick % DAY_TICKS) / DAY_TICKS) * 24;
}

// Plain stamped time used by the panel, travel log and arrival events.
export function stampTick(tick) {
  if (tick == null || !Number.isFinite(tick)) return '—';
  const hour = hoursOfTick(tick);
  const h = Math.floor(hour);
  const m = Math.floor((hour - h) * 60);
  return `Day ${dayOfTick(tick)} ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function makeCaravanState() {
  return { nextId: 1, list: [] };
}

// Smaller lot layout for each town after the first. Positions are offsets from
// the town centre, which comes from rules.caravans.towns.
export const EXTRA_TOWN_LOTS = [
  { type: 'town_hall', label: 'Hall', open: [8, 17], dx: 0, dz: -8, jobs: 2 },
  { type: 'market', label: 'Market', open: [7, 19], dx: -7, dz: -2, jobs: 2 },
  { type: 'farm', label: 'Farm', open: [6, 18], dx: 8, dz: -3, jobs: 2 },
  { type: 'workshop', label: 'Workshop', open: [6, 18], dx: 7, dz: 6, jobs: 2 },
  { type: 'garden', label: 'Garden', open: [0, 24], dx: -6, dz: 7, jobs: 1 },
  { type: 'house', label: 'Houses', open: [0, 24], dx: 0, dz: 11, jobs: 0 },
];

export function addExtraTownLots(state) {
  const lots = state.lots || (state.lots = []);
  const towns = state.towns || [];
  for (let ti = 1; ti < towns.length; ti++) {
    const town = towns[ti];
    if (lots.some((l) => l.townId === town.id)) continue;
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
  return lots;
}

function caravanRules(state) {
  const r = state.rules && state.rules.caravans;
  if (!r) throw new Error('rules.caravans is missing (rules/accents.json)');
  return r;
}

export function townById(state, townId) {
  return (state.towns || []).find((t) => t.id === townId) || null;
}

export function roadBetweenTowns(rules, fromId, toId) {
  const roads = (rules.caravans && rules.caravans.roads) || [];
  return roads.find((r) => (r.from === fromId && r.to === toId) || (r.from === toId && r.to === fromId)) || null;
}

// Road travel time in ticks: set road time from its length, plus the walk time
// Belfry already uses (world units per real second at 10 Hz, 60 s per town hour).
export function roadTravelTicks(road, rules) {
  if (!road) return 0;
  const cr = rules.caravans || {};
  const walkSpeed = cr.walkSpeed ?? 4.2;
  const hoursPerUnit = cr.roadTravelHoursPerUnit ?? 0.15;
  const length = Math.max(0, Number(road.length) || 0);
  const hours = length * hoursPerUnit + length / (walkSpeed * 60);
  return Math.max(1, Math.round(hours * 60 * TICK_HZ));
}

function hasOpenHelpAsk(state, c) {
  if (c.help && (c.help.pendingAskId || c.help.activeAskId)) return true;
  const asks = state.help && Array.isArray(state.help.asks) ? state.help.asks : [];
  return asks.some((a) => (a.status === 'pending' || a.status === 'accepted')
    && (a.askerId === c.id || a.helperId === c.id));
}

function pushCaravanEvent(state, car, type, text) {
  car.events.push({ tick: state.tick, type, text });
  state.events.push({ tick: state.tick, type: 'caravan', text, caravanId: car.id });
}

function pickWorkLot(state, townId, jobId) {
  const lots = state.lots.filter((l) => l.townId === townId && (l.jobs || 0) > 0);
  const fit = lots.find((l) => (l.type === 'workshop' && ['carpentry', 'construction', 'woodcutting', 'tanning'].includes(jobId))
    || (l.type === 'market' && ['hauling', 'baking', 'foraging', 'expedition'].includes(jobId))
    || (l.type === 'farm' && ['farming', 'foraging', 'water'].includes(jobId))
    || (l.type === 'town_hall' && ['guarding', 'hauling', 'construction', 'medical'].includes(jobId)));
  return fit || lots[0] || state.lots.find((l) => l.townId === townId) || null;
}

function placeMembersInTown(state, car, townId) {
  const town = townById(state, townId);
  const lots = state.lots.filter((l) => l.townId === townId);
  const house = lots.find((l) => l.type === 'house') || lots[0] || null;
  const members = car.memberIds.map((id) => state.citizens.find((c) => c.id === id)).filter(Boolean);
  members.forEach((c, i) => {
    c.onRoad = false;
    c.caravanId = null;
    c.townId = townId;
    if (house) {
      c.homeLot = house.id;
      const spread = (i - (members.length - 1) / 2) * 0.15;
      c.x = round1(house.x + spread);
      c.z = round1(house.z + (i % 2 ? 0.1 : -0.1));
      c.targetLot = house.id;
    }
    const work = pickWorkLot(state, townId, c.jobId);
    if (work) {
      c.workplaceLot = work.id;
      if (c.ownTask) c.ownTask.label = `${c.jobLabel} at ${work.name}`;
    }
    c.state = 'idle';
  });
  return town;
}

function round1(v) {
  return Math.round(v * 10) / 10;
}

// Send a party from one town to another. Supplies are drawn from origin stock
// at once. The party starts on the road and arrives after the road travel time.
export function sendCaravan(state, options = {}) {
  const cr = caravanRules(state);
  if (!state.caravans) state.caravans = makeCaravanState();
  const memberIds = Array.isArray(options.memberIds) ? [...new Set(options.memberIds)] : [];
  const members = memberIds.map((id) => state.citizens.find((c) => c.id === id));
  if (!memberIds.length) return { ok: false, reason: 'pick at least one member' };
  if (members.some((c) => !c)) return { ok: false, reason: 'unknown member selected' };
  const origin = townById(state, options.originTownId || members[0].townId);
  const dest = townById(state, options.destTownId);
  if (!origin || !dest) return { ok: false, reason: 'pick an origin and a destination town' };
  if (origin.id === dest.id) return { ok: false, reason: 'origin and destination must be different towns' };
  const road = roadBetweenTowns(state.rules, origin.id, dest.id);
  if (!road) return { ok: false, reason: `no road from ${origin.name} to ${dest.name}` };
  for (const c of members) {
    if (c.onRoad) return { ok: false, reason: `${c.name} is already on a road` };
    if (c.townId !== origin.id) return { ok: false, reason: `${c.name} is not in ${origin.name}` };
    if (hasOpenHelpAsk(state, c)) return { ok: false, reason: `${c.name} has an open help ask` };
  }
  const rawFood = options.food ?? (options.supplies && options.supplies.food) ?? 0;
  const rawWater = options.water ?? (options.supplies && options.supplies.water) ?? 0;
  const rawGoods = options.goods ?? (options.supplies && options.supplies.goods) ?? 0;
  const food = round2(Number(rawFood));
  const water = round2(Number(rawWater));
  const goods = round2(Number(rawGoods));
  if (![food, water, goods].every((n) => Number.isFinite(n) && n >= 0)) {
    return { ok: false, reason: 'supplies must be zero or more' };
  }
  const stock = origin.stock;
  if (food > stock.food + 1e-9) return { ok: false, reason: `not enough food in ${origin.name} stock (${stock.food} left)` };
  if (water > stock.water + 1e-9) return { ok: false, reason: `not enough water in ${origin.name} stock (${stock.water} left)` };
  if (goods > stock.goods + 1e-9) return { ok: false, reason: `not enough goods in ${origin.name} stock (${stock.goods} left)` };

  stock.food = round2(stock.food - food);
  stock.water = round2(stock.water - water);
  stock.goods = round2(stock.goods - goods);

  const departTick = state.tick;
  const travelTicks = roadTravelTicks(road, state.rules);
  const id = `caravan_${state.caravans.nextId++}`;
  const names = members.map((c) => c.name);
  const car = {
    id,
    originTownId: origin.id,
    destTownId: dest.id,
    roadId: road.id,
    roadLength: road.length,
    memberIds,
    supplies: { food, water, goods },
    suppliesStart: { food, water, goods },
    status: 'travelling',
    departTick,
    expectedArrivalTick: departTick + travelTicks,
    realArrivalTick: null,
    returnStartTick: null,
    returnTicks: 0,
    turnProgress: 0,
    turnBackReason: null,
    progress: 0,
    needs: {
      hunger: cr.shortageNeedStart ?? 100,
      thirst: cr.shortageNeedStart ?? 100,
    },
    hungry: false,
    thirsty: false,
    shortageLogged: { food: false, water: false },
    events: [],
  };
  for (const c of members) {
    c.onRoad = true;
    c.caravanId = id;
    c.state = 'travelling';
  }
  pushCaravanEvent(state, car, 'depart', `left ${origin.name} with ${names.join(', ')}`);
  state.caravans.list.push(car);
  return { ok: true, caravan: car };
}

function drainStep(state, car, cr, dt) {
  const hoursStep = 1 / TICKS_PER_HOUR;
  const members = car.memberIds.map((id) => state.citizens.find((c) => c.id === id)).filter(Boolean);
  const count = car.memberIds.length;
  if (car.supplies.food > 0) {
    car.supplies.food = round4(Math.max(0, car.supplies.food - Math.min(car.supplies.food, count * cr.foodPerMemberPerHour * hoursStep)));
  }
  if (car.supplies.water > 0) {
    car.supplies.water = round4(Math.max(0, car.supplies.water - Math.min(car.supplies.water, count * cr.waterPerMemberPerHour * hoursStep)));
  }
  if (car.supplies.food <= 1e-7) {
    car.supplies.food = 0;
    if (!car.hungry) {
      car.hungry = true;
      if (!car.shortageLogged.food) {
        car.shortageLogged.food = true;
        pushCaravanEvent(state, car, 'shortage', 'Food ran out — party is hungry');
      }
    }
    car.needs.hunger = round3(clamp(car.needs.hunger - cr.shortageNeedDrainPerHour * hoursStep, 0, cr.shortageNeedStart ?? 100));
  }
  if (car.supplies.water <= 1e-7) {
    car.supplies.water = 0;
    if (!car.thirsty) {
      car.thirsty = true;
      if (!car.shortageLogged.water) {
        car.shortageLogged.water = true;
        pushCaravanEvent(state, car, 'shortage', 'Water ran out — party is thirsty');
      }
    }
    car.needs.thirst = round3(clamp(car.needs.thirst - cr.shortageNeedDrainPerHour * hoursStep, 0, cr.shortageNeedStart ?? 100));
  }
  const shortages = (car.hungry ? 1 : 0) + (car.thirsty ? 1 : 0);
  const seasonRate = [1, 1.1, 1, 1.25][((state.season | 0) % 4 + 4) % 4];
  for (const c of members) {
    // Normal needs keep running on the road too.
    c.needs.hunger = round3(clamp(c.needs.hunger + dt * 0.28 * seasonRate, 0, 100));
    c.needs.rest = round3(clamp(c.needs.rest - dt * 0.8, 0, 100));
    c.needs.social = round3(clamp(c.needs.social + dt * 0.16, 0, 100));
    c.needs.fun = round3(clamp(c.needs.fun + dt * 0.12, 0, 100));
    if (shortages > 0) {
      const drop = cr.shortageMoodDropPerHour * hoursStep * shortages;
      c.mood = round2(clamp(c.mood - drop, 0, 100));
      c.moodBand = moodBand(c.mood);
    }
  }
}

// Runs every tick: movement along the route, supply drain, shortages, turning
// back, return to origin and arrival into the destination town.
export function updateCaravans(state) {
  if (!state.caravans || !Array.isArray(state.caravans.list)) return false;
  const cr = caravanRules(state);
  const dt = 1 / TICK_HZ;
  for (const car of state.caravans.list) {
    if (car.status === 'travelling') {
      const travelTicks = Math.max(1, car.expectedArrivalTick - car.departTick);
      const elapsed = state.tick - car.departTick;
      car.progress = clamp(elapsed / travelTicks, 0, 1);
      drainStep(state, car, cr, dt);
      if (car.needs.hunger <= 0 || car.needs.thirst <= 0) {
        const reason = car.needs.hunger <= 0
          ? `hunger hit zero (${car.supplies.food <= 0 ? 'food ran out' : 'no food'})`
          : `thirst hit zero (${car.supplies.water <= 0 ? 'water ran out' : 'no water'})`;
        car.status = 'returning';
        car.turnBackReason = reason;
        car.turnProgress = car.progress;
        car.returnStartTick = state.tick;
        car.returnTicks = Math.max(1, Math.round(travelTicks * car.progress));
        pushCaravanEvent(state, car, 'turnback', `turned back: ${reason}`);
        continue;
      }
      if (elapsed >= travelTicks) {
        const dest = townById(state, car.destTownId);
        car.status = 'arrived';
        car.progress = 1;
        car.realArrivalTick = state.tick;
        if (dest) {
          dest.stock.food = round2(dest.stock.food + car.supplies.food);
          dest.stock.water = round2(dest.stock.water + car.supplies.water);
          dest.stock.goods = round2(dest.stock.goods + car.supplies.goods);
        }
        placeMembersInTown(state, car, car.destTownId);
        pushCaravanEvent(
          state, car, 'arrive',
          `arrived at ${dest ? dest.name : car.destTownId} (expected ${stampTick(car.expectedArrivalTick)}, real ${stampTick(car.realArrivalTick)})`,
        );
      }
    } else if (car.status === 'returning') {
      drainStep(state, car, cr, dt);
      const elapsed = state.tick - car.returnStartTick;
      const back = clamp(elapsed / Math.max(1, car.returnTicks), 0, 1);
      car.progress = clamp(car.turnProgress * (1 - back), 0, 1);
      if (elapsed >= car.returnTicks) {
        const origin = townById(state, car.originTownId);
        car.status = 'returned';
        car.progress = 0;
        car.realArrivalTick = state.tick;
        if (origin) {
          origin.stock.food = round2(origin.stock.food + car.supplies.food);
          origin.stock.water = round2(origin.stock.water + car.supplies.water);
          origin.stock.goods = round2(origin.stock.goods + car.supplies.goods);
        }
        placeMembersInTown(state, car, car.originTownId);
        pushCaravanEvent(
          state, car, 'return',
          `returned to ${origin ? origin.name : car.originTownId} (expected ${stampTick(car.expectedArrivalTick)}, real ${stampTick(car.realArrivalTick)})`,
        );
      }
    }
  }
  return true;
}

function fmtSupply(n) {
  return String(round2(n));
}

// One line per caravan with members, cargo, origin, destination, expected and
// real arrival times and every event on the way.
export function travelLog(state) {
  const list = (state.caravans && Array.isArray(state.caravans.list)) ? state.caravans.list : [];
  return list.map((car) => {
    const origin = townById(state, car.originTownId);
    const dest = townById(state, car.destTownId);
    const originName = origin ? origin.name : car.originTownId;
    const destName = dest ? dest.name : car.destTownId;
    const memberNames = car.memberIds.map((id) => {
      const c = state.citizens.find((x) => x.id === id);
      return c ? c.name : id;
    });
    const members = memberNames.join(', ');
    const supplies = { food: round2(car.supplies.food), water: round2(car.supplies.water), goods: round2(car.supplies.goods) };
    const departText = stampTick(car.departTick);
    const expectedText = stampTick(car.expectedArrivalTick);
    const realText = car.realArrivalTick != null ? stampTick(car.realArrivalTick) : '—';
    const events = car.events.map((e) => e.text);
    const eventText = events.join('; ');
    const label = `Caravan ${String(car.id).replace('caravan_', '')}`;
    const line = `${label} (${members}): ${originName} → ${destName} · carries food ${fmtSupply(supplies.food)}, water ${fmtSupply(supplies.water)}, goods ${fmtSupply(supplies.goods)} · left ${departText} · expected ${expectedText} · real ${realText} · ${car.status} · ${eventText}`;
    return {
      id: car.id,
      label,
      status: car.status,
      origin: originName,
      destination: destName,
      originColor: origin ? origin.color : '#f2c14e',
      destColor: dest ? dest.color : '#6aa7ee',
      memberIds: [...car.memberIds],
      memberNames,
      members,
      supplies,
      departTick: car.departTick,
      expectedArrivalTick: car.expectedArrivalTick,
      realArrivalTick: car.realArrivalTick,
      departText,
      expectedText,
      realText,
      events,
      eventText,
      lastEvent: events.length ? events[events.length - 1] : '',
      line,
      progress: car.progress,
      turnBackReason: car.turnBackReason,
    };
  });
}
