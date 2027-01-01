// T-800 tests: caravans between towns, supplies, roads and arrival.
// Run: node --test tests/caravans.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  createTown, stepTown, runTick, dayOf, isOnRoad,
  sendHelpAsk, helpAskBlockReason, helpHelpersFor,
  sendCaravan, updateCaravans, travelLog, roadTravelTicks,
  saveTown, loadTown,
} from '../town.mjs';

const rules = JSON.parse(readFileSync(new URL('../rules/accents.json', import.meta.url), 'utf8'));
const townByIndex = (state, i) => state.towns[i];
const closeTo = (actual, expected, tol, label) => assert.ok(
  Math.abs(actual - expected) <= tol,
  `${label}: ${actual} vs ${expected} (tol ${tol})`,
);

function setHour(state, day, hour) {
  state.tick = (day - 1) * 14400 + Math.floor((hour * 14400) / 24) - 1;
}

function readyCitizenForHelp(state, c, hour = 9) {
  setHour(state, 1, hour);
  const work = state.lots.find((l) => l.type === 'workshop' && l.townId === c.townId);
  c.ownTask.done = true;
  c.ownTask.day = dayOf(state);
  c.needs.hunger = 20;
  c.needs.rest = 80;
  c.mood = 70;
  c.workplaceLot = work.id;
  c.targetLot = work.id;
  c.x = work.x;
  c.z = work.z;
  c.state = 'working';
  return work;
}

// ---- rules data --------------------------------------------------------------

test('rules: town placement, colour and road length drive the map and travel time', () => {
  const state = createTown({ seed: 7, citizens: 3, rules });
  assert.equal(state.towns.length, 2);
  assert.equal(state.towns[0].name, rules.caravans.towns[0].name);
  assert.equal(state.towns[1].color, rules.caravans.towns[1].color);
  assert.notEqual(state.towns[0].color, state.towns[1].color);
  assert.equal(state.towns[1].x, rules.caravans.towns[1].x);
  assert.equal(state.towns[1].z, rules.caravans.towns[1].z);
  const town2Id = state.towns[1].id;
  assert.ok(state.lots.some((l) => l.townId === state.towns[0].id));
  assert.ok(state.lots.filter((l) => l.townId === town2Id).length >= 4, 'second town has its own lots');
  assert.equal(state.citizens.every((c) => c.townId === state.towns[0].id), true);

  const mod = JSON.parse(JSON.stringify(rules));
  mod.caravans.towns[1].color = '#ff44aa';
  mod.caravans.towns[1].x = 50;
  mod.caravans.towns[1].z = 9;
  mod.caravans.roads[0].length = 48;
  const moved = createTown({ seed: 7, citizens: 2, rules: mod });
  assert.equal(moved.towns[1].color, '#ff44aa');
  assert.equal(moved.towns[1].x, 50);
  const oldHouse = state.lots.find((l) => l.townId === town2Id && l.type === 'house');
  const newHouse = moved.lots.find((l) => l.townId === town2Id && l.type === 'house');
  assert.equal(newHouse.x - oldHouse.x, 16, 'second town lots follow town x');
  assert.equal(newHouse.z - oldHouse.z, 13, 'second town lots follow town z');

  const road = rules.caravans.roads[0];
  const shortTicks = roadTravelTicks(road, rules);
  const longTicks = roadTravelTicks({ ...road, length: road.length * 2 }, rules);
  assert.ok(shortTicks > 0);
  assert.ok(longTicks > shortTicks, 'longer road takes longer');
  assert.ok(townByIndex(state, 1).stock.food > 0);
});

// ---- sending and supplies ----------------------------------------------------

test('send: supplies are drawn from town stock at once and the party does not arrive at once', () => {
  const state = createTown({ seed: 7, citizens: 3, rules });
  const [origin, dest] = state.towns;
  const [a, b] = state.citizens;
  const before = { ...origin.stock };
  const destBefore = { ...dest.stock };

  const res = sendCaravan(state, {
    originTownId: origin.id,
    destTownId: dest.id,
    memberIds: [a.id, b.id],
    food: 4,
    water: 6,
    goods: 2,
  });
  assert.equal(res.ok, true, res.reason);
  const car = res.caravan;
  assert.equal(car.status, 'travelling');
  assert.equal(origin.stock.food, before.food - 4);
  assert.equal(origin.stock.water, before.water - 6);
  assert.equal(origin.stock.goods, before.goods - 2);
  assert.equal(dest.stock.food, destBefore.food, 'destination stock is unchanged at once');
  assert.equal(dest.stock.goods, destBefore.goods);
  assert.equal(a.onRoad, true);
  assert.equal(b.onRoad, true);
  assert.equal(car.memberIds.includes(a.id), true);
  assert.deepEqual(car.supplies, { food: 4, water: 6, goods: 2 });

  runTick(state);
  assert.equal(car.status, 'travelling');
  assert.equal(dest.stock.food, destBefore.food, 'still not arrived after one tick');
  assert.equal(a.townId, origin.id, 'members stay in origin town while on the road');
  assert.equal(travelLog(state).length, 1, 'one travel log line per caravan');
});

test('send: bad requests do not draw stock or put anyone on the road', () => {
  const state = createTown({ seed: 7, citizens: 3, rules });
  const [origin, dest] = state.towns;
  const [a, b] = state.citizens;
  const before = { ...origin.stock };
  const tooMuch = sendCaravan(state, {
    originTownId: origin.id, destTownId: dest.id, memberIds: [a.id], food: 9999, water: 0, goods: 0,
  });
  assert.equal(tooMuch.ok, false);
  assert.match(tooMuch.reason, /not enough food/i);
  assert.deepEqual(origin.stock, before);
  assert.equal(a.onRoad, false);

  const sameTown = sendCaravan(state, {
    originTownId: origin.id, destTownId: origin.id, memberIds: [a.id], food: 1, water: 1, goods: 0,
  });
  assert.equal(sameTown.ok, false);
  assert.equal(a.onRoad, false);

  const crossTown = sendCaravan(state, {
    originTownId: origin.id, destTownId: dest.id, memberIds: [a.id, b.id], food: 1, water: 1, goods: 0,
  });
  assert.equal(crossTown.ok, true);
  const again = sendCaravan(state, {
    originTownId: origin.id, destTownId: dest.id, memberIds: [a.id], food: 1, water: 1, goods: 0,
  });
  assert.equal(again.ok, false);
  assert.match(again.reason, /already on a road|on a road/i);
});

// ---- travel time and arrival -------------------------------------------------

test('travel: road length sets expected arrival; arrival moves members and goods and writes both times', () => {
  const state = createTown({ seed: 7, citizens: 3, rules });
  const [origin, dest] = state.towns;
  const road = rules.caravans.roads[0];
  const [a, b] = state.citizens;
  const departTick = state.tick;
  const travelTicks = roadTravelTicks(road, rules);
  assert.ok(travelTicks > 600, 'road takes hours, not ticks');

  const destBefore = { ...dest.stock };
  const res = sendCaravan(state, {
    originTownId: origin.id, destTownId: dest.id, memberIds: [a.id, b.id], food: 6, water: 8, goods: 3,
  });
  assert.equal(res.ok, true, res.reason);
  const car = res.caravan;
  assert.equal(car.expectedArrivalTick, departTick + travelTicks);

  stepTown(state, travelTicks - 1);
  assert.equal(car.status, 'travelling', 'not arrived before the travel time');
  assert.equal(a.onRoad, true);
  assert.equal(dest.stock.goods, destBefore.goods);

  stepTown(state, 1);
  assert.equal(car.status, 'arrived');
  assert.equal(car.realArrivalTick, departTick + travelTicks);
  assert.equal(car.realArrivalTick >= car.expectedArrivalTick, true);
  assert.equal(a.townId, dest.id, 'member joins the destination town');
  assert.equal(b.townId, dest.id);
  assert.equal(a.onRoad, false);
  assert.equal(b.onRoad, false);
  assert.ok(state.lots.find((l) => l.id === a.homeLot && l.townId === dest.id), 'home is in destination');
  assert.ok(state.lots.find((l) => l.id === a.workplaceLot && l.townId === dest.id), 'work is in destination');

  // Leftover food and water plus cargo goods go into destination stock.
  const after = dest.stock;
  assert.ok(after.goods >= destBefore.goods + 3, 'cargo goods added to destination stock');
  assert.ok(after.food > destBefore.food, 'leftover food added to destination stock');
  assert.ok(after.water > destBefore.water, 'leftover water added to destination stock');

  const log = travelLog(state);
  assert.equal(log.length, 1);
  const line = log[0];
  assert.equal(line.status, 'arrived');
  assert.equal(line.origin, origin.name);
  assert.equal(line.destination, dest.name);
  assert.equal(line.members.includes(a.name), true);
  assert.equal(line.members.includes(b.name), true);
  assert.match(line.line, /expected/i);
  assert.match(line.line, /real/i);
  assert.match(line.line, /arrived/i);
  assert.notEqual(line.realText, '—');
  assert.equal(car.events.some((e) => /arrived/i.test(e.text)), true);
});

test('drain: food and water drain per hour per member on the road', () => {
  const state = createTown({ seed: 7, citizens: 3, rules });
  const [origin, dest] = state.towns;
  const [a, b] = state.citizens;
  const res = sendCaravan(state, {
    originTownId: origin.id, destTownId: dest.id, memberIds: [a.id, b.id], food: 6, water: 8, goods: 0,
  });
  assert.equal(res.ok, true, res.reason);
  const car = res.caravan;
  stepTown(state, 600); // one town hour
  const h = rules.caravans;
  closeTo(car.supplies.food, 6 - 2 * h.foodPerMemberPerHour, 0.03, 'food after one hour');
  closeTo(car.supplies.water, 8 - 2 * h.waterPerMemberPerHour, 0.03, 'water after one hour');
  assert.equal(car.status, 'travelling');
  // A second hour drains another hour's worth for both members.
  stepTown(state, 600);
  closeTo(car.supplies.food, 6 - 2 * 2 * h.foodPerMemberPerHour, 0.05, 'food after two hours');
  closeTo(car.supplies.water, 8 - 2 * 2 * h.waterPerMemberPerHour, 0.05, 'water after two hours');
});

// ---- shortage, turning back --------------------------------------------------

test('shortage: empty supplies make the party hungry and thirsty, drop mood, and an empty need turns them back', () => {
  const state = createTown({ seed: 7, citizens: 2, rules });
  const [origin, dest] = state.towns;
  const [a] = state.citizens;
  const moodBefore = a.mood;
  const res = sendCaravan(state, {
    originTownId: origin.id, destTownId: dest.id, memberIds: [a.id], food: 0, water: 0, goods: 0,
  });
  assert.equal(res.ok, true, res.reason);
  const car = res.caravan;

  stepTown(state, 600); // one hour with no supplies
  assert.equal(car.hungry, true);
  assert.equal(car.thirsty, true);
  assert.ok(car.needs.hunger < 100 && car.needs.thirst < 100, 'party hunger and thirst needs drop');
  closeTo(car.needs.hunger, 100 - rules.caravans.shortageNeedDrainPerHour, 0.2, 'hunger need after one hour');
  closeTo(car.needs.thirst, 100 - rules.caravans.shortageNeedDrainPerHour, 0.2, 'thirst need after one hour');
  assert.ok(a.mood < moodBefore, 'mood drops while supplies are missing');
  assert.equal(car.events.some((e) => /food ran out/i.test(e.text)), true);
  assert.equal(car.events.some((e) => /water ran out/i.test(e.text)), true);

  // 100 / 30 per hour = 3.333 h = 2000 ticks; travel takes 2217 ticks.
  stepTown(state, 1401); // now 2001 ticks in
  assert.equal(car.status, 'returning', 'party turns back before reaching destination');
  assert.match(car.turnBackReason, /hunger|thirst/i);
  assert.equal(car.events.some((e) => /turned back/i.test(e.text) && /hunger|thirst/i.test(e.text)), true);
  assert.equal(a.onRoad, true, 'members stay on the road while returning');

  stepTown(state, 2200);
  assert.equal(car.status, 'returned');
  assert.equal(a.onRoad, false);
  assert.equal(a.townId, origin.id, 'turned-back members come home to origin');
  assert.ok(car.realArrivalTick != null);
  const line = travelLog(state)[0];
  assert.match(line.line, /turned back/i);
  assert.match(line.line, /expected/i);
  assert.match(line.line, /real/i);
  assert.notEqual(line.realText, '—');
  assert.equal(car.events.some((e) => /returned/i.test(e.text)), true);
});

test('drain: a returning caravan keeps draining supplies and needs on the way home', () => {
  const state = createTown({ seed: 7, citizens: 2, rules });
  const [origin, dest] = state.towns;
  const [a] = state.citizens;
  const res = sendCaravan(state, {
    originTownId: origin.id, destTownId: dest.id, memberIds: [a.id], food: 5, water: 0, goods: 0,
  });
  assert.equal(res.ok, true, res.reason);
  const car = res.caravan;
  stepTown(state, 2000);
  assert.equal(car.status, 'returning');
  const turnedFood = car.supplies.food;
  const turnedHunger = a.needs.hunger;
  stepTown(state, 200);
  assert.equal(car.status, 'returning');
  closeTo(car.supplies.food, turnedFood - rules.caravans.foodPerMemberPerHour * (200 / 600), 0.02, 'food drains on return');
  assert.ok(car.supplies.food < turnedFood);
  assert.ok(a.needs.hunger > turnedHunger, 'member hunger keeps running on return');
});

// ---- no help on the road -----------------------------------------------------

test('road: members cannot ask for help, be asked, or take a bell-board task', () => {
  const state = createTown({ seed: 7, citizens: 3, rules });
  const [origin, dest] = state.towns;
  const [a, b, c] = state.citizens;
  readyCitizenForHelp(state, b, 9);
  const res = sendCaravan(state, {
    originTownId: origin.id, destTownId: dest.id, memberIds: [a.id], food: 4, water: 6, goods: 0,
  });
  assert.equal(res.ok, true, res.reason);
  assert.equal(isOnRoad(state, a), true);
  assert.match(helpAskBlockReason(state, a), /road/i);
  assert.equal(helpHelpersFor(state, b).some((h) => h.id === a.id), false, 'on-road member is not a helper');

  const askFromRoad = sendHelpAsk(state, a.id, b.id, { oddJobId: state.oddJobs[0].id });
  assert.equal(askFromRoad.ok, false);
  assert.match(askFromRoad.reason, /road/i);

  const askToRoad = sendHelpAsk(state, b.id, a.id, { oddJobId: state.oddJobs[0].id });
  assert.equal(askToRoad.ok, false);
  assert.match(askToRoad.reason, /road/i);

  // Another citizen can still use the bell board normally.
  readyCitizenForHelp(state, c, 9);
  assert.equal(helpHelpersFor(state, c).some((h) => h.id === b.id), true);
});

test('load: a pre-T-800 save gets Eastmere lots and arrivals get a home and work lot there', () => {
  const state = createTown({ seed: 7, citizens: 3, rules });
  const old = JSON.parse(saveTown(state));
  delete old.state.towns;
  delete old.state.caravans;
  for (const l of old.state.lots) delete l.townId;
  for (const c of old.state.citizens) {
    delete c.townId;
    delete c.onRoad;
    delete c.caravanId;
  }
  const loaded = loadTown(JSON.stringify(old), rules);
  assert.deepEqual(loaded.towns.map((t) => t.id), ['belfry', 'eastmere']);
  const eastmereLots = loaded.lots.filter((l) => l.townId === 'eastmere');
  assert.ok(eastmereLots.length >= 4, 'Eastmere gets its lots on load');
  assert.ok(eastmereLots.some((l) => l.type === 'house'));
  assert.ok(eastmereLots.some((l) => l.jobs > 0));
  const [a] = loaded.citizens;
  const res = sendCaravan(loaded, {
    originTownId: 'belfry', destTownId: 'eastmere', memberIds: [a.id], food: 3, water: 4, goods: 1,
  });
  assert.equal(res.ok, true, res.reason);
  stepTown(loaded, roadTravelTicks(rules.caravans.roads[0], rules));
  assert.equal(res.caravan.status, 'arrived');
  const home = loaded.lots.find((l) => l.id === a.homeLot);
  const work = loaded.lots.find((l) => l.id === a.workplaceLot);
  assert.equal(home && home.townId, 'eastmere', 'home lot is in Eastmere');
  assert.equal(work && work.townId, 'eastmere', 'workplace lot is in Eastmere');
  assert.equal(a.townId, 'eastmere');
});

// ---- travel log details ------------------------------------------------------

test('log: one line per caravan shows members, cargo, origin, destination and times', () => {
  const state = createTown({ seed: 7, citizens: 3, rules });
  const [origin, dest] = state.towns;
  const [a, b] = state.citizens;
  const res = sendCaravan(state, {
    originTownId: origin.id, destTownId: dest.id, memberIds: [a.id], food: 3, water: 5, goods: 1,
  });
  assert.equal(res.ok, true, res.reason);
  const car = res.caravan;
  let lines = travelLog(state);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].status, 'travelling');
  assert.equal(lines[0].origin, origin.name);
  assert.equal(lines[0].destination, dest.name);
  assert.equal(lines[0].members, a.name);
  assert.equal(lines[0].realText, '—');
  assert.match(lines[0].line, /food 3/);
  assert.match(lines[0].line, /water 5/);
  assert.match(lines[0].line, /goods 1/);
  assert.match(lines[0].line, /left/i);
  assert.match(lines[0].line, /expected/i);

  stepTown(state, roadTravelTicks(rules.caravans.roads[0], rules));
  lines = travelLog(state);
  assert.equal(lines.length, 1, 'still one line for that caravan');
  assert.equal(lines[0].status, 'arrived');
  assert.notEqual(lines[0].realText, '—');
  assert.equal(lines[0].expectedText, lines[0].realText);
  assert.equal(car.realArrivalTick, car.expectedArrivalTick);

  // Second caravan adds a second line.
  const res2 = sendCaravan(state, {
    originTownId: dest.id, destTownId: origin.id, memberIds: [a.id], food: 3, water: 5, goods: 0,
  });
  assert.equal(res2.ok, true, res2.reason);
  assert.equal(travelLog(state).length, 2);
  assert.equal(updateCaravans(state), true);
});
