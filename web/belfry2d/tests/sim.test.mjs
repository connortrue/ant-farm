// Tests for the Belfry 2D town sim: travel time, work time, skill checks,
// supplies waiting on the clock and the citizen readout.
// Run: node --test tests/sim.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createTown, stepTown, runTick, townSummary, citizenReadout,
  workTicksFor, failChanceFor, WALK_SPEED, TICK_HZ, DAY_TICKS,
} from '../town.mjs';

const DT = 1 / TICK_HZ;
const MAX_STEP = WALK_SPEED * DT + 0.051;

const lotByType = (state, type) => state.lots.find((l) => l.type === type);
const byJob = (state, jobId) => state.citizens.find((c) => c.jobId === jobId);

// Set the clock so the next runTick lands on hour `hour` of day `day`.
function setHour(state, day, hour) {
  state.tick = (day - 1) * DAY_TICKS + Math.floor((hour * DAY_TICKS) / 24) - 1;
}

function makeSolo(seed = 7) {
  const state = createTown({ seed, citizens: 1 });
  return { state, c: state.citizens[0] };
}

// ---- travel -----------------------------------------------------------------

test('travel: a citizen walks to work at walk speed and only works on arrival', () => {
  const state = createTown({ seed: 7, citizens: 6 });
  const c = state.citizens[0];
  const home = lotByType(state, 'house');
  const work = lotByType(state, 'workshop');
  c.jobId = 'woodcutting';
  c.jobLabel = 'Woodcutting';
  c.workplaceLot = work.id;
  c.x = home.x;
  c.z = home.z;
  c.state = 'resting';
  const dist = Math.hypot(work.x - home.x, work.z - home.z);
  let prevX = c.x;
  let prevZ = c.z;
  let ticks = 0;
  let maxStep = 0;
  let workedBeforeArrival = false;
  let arrivedAt = -1;
  while (ticks < 600) {
    runTick(state);
    ticks++;
    const step = Math.hypot(c.x - prevX, c.z - prevZ);
    maxStep = Math.max(maxStep, step);
    prevX = c.x;
    prevZ = c.z;
    const near = Math.hypot(c.x - work.x, c.z - work.z) <= 0.3;
    if (!near && (c.work || c.state === 'working')) workedBeforeArrival = true;
    if (near && arrivedAt < 0) arrivedAt = ticks;
    if (near && c.work) break;
  }
  assert.equal(workedBeforeArrival, false, 'no work before arriving');
  const expected = dist / (WALK_SPEED * DT);
  assert.ok(Math.abs(arrivedAt - expected) <= 3, `arrived in ${arrivedAt} ticks, expected about ${expected.toFixed(1)}`);
  assert.ok(maxStep <= MAX_STEP, `step per tick ${maxStep} should not exceed walk speed * dt`);
  assert.ok(c.work, 'batch starts after arrival');
});

test('travel: a shift ending at 18:00 interrupts work and the walk home takes time', () => {
  const state = createTown({ seed: 7, citizens: 6 });
  const c = byJob(state, 'carpentry');
  const ws = state.lots.find((l) => l.id === c.workplaceLot);
  const home = lotByType(state, 'house');
  c.x = ws.x;
  c.z = ws.z;
  c.skills.carpentry = 0.2;
  state.stock.wood = 2;
  setHour(state, 1, 17.9);
  runTick(state);
  assert.ok(c.work, 'carpentry batch in progress before 18:00');
  let guard = 0;
  while (c.work && guard++ < 400) runTick(state);
  // the batch was cut short by the shift end
  const cut = state.events.find((e) => e.type === 'interrupted' && e.text.includes(c.name));
  assert.ok(cut, 'log says the batch was interrupted');
  assert.equal(c.work, null);
  // now the walk home
  assert.equal(c.state, 'walking');
  const dist = Math.hypot(c.x - home.x, c.z - home.z);
  const expected = dist / (WALK_SPEED * DT);
  let prevX = c.x;
  let prevZ = c.z;
  let ticks = 0;
  let maxStep = 0;
  while (ticks < 600 && Math.hypot(c.x - home.x, c.z - home.z) > 0.3) {
    runTick(state);
    ticks++;
    maxStep = Math.max(maxStep, Math.hypot(c.x - prevX, c.z - prevZ));
    prevX = c.x;
    prevZ = c.z;
  }
  assert.ok(Math.abs(ticks - expected) <= 4, `walked home in ${ticks} ticks, expected about ${expected.toFixed(1)}`);
  assert.ok(maxStep <= MAX_STEP, `step per tick ${maxStep}`);
  runTick(state);
  assert.equal(c.state, 'resting');
});

test('travel: a job change at dawn takes walking time to the new lot', () => {
  const state = createTown({ seed: 7, citizens: 6 });
  const c = state.citizens[0];
  const home = lotByType(state, 'house');
  setHour(state, 1, 6.05);
  // move the citizen to the therapy house and give a new job at the farm
  const therapy = lotByType(state, 'therapist_house');
  c.x = therapy.x;
  c.z = therapy.z;
  c.jobId = 'farming';
  c.jobLabel = 'Farming';
  c.workplaceLot = lotByType(state, 'farm').id;
  runTick(state);
  assert.equal(c.state, 'walking', 'walks from where they stand, not from home');
  const farm = lotByType(state, 'farm');
  const dist = Math.hypot(c.x - farm.x, c.z - farm.z);
  let ticks = 1;
  while (ticks < 600 && Math.hypot(c.x - farm.x, c.z - farm.z) > 0.3) {
    runTick(state);
    ticks++;
  }
  const expected = dist / (WALK_SPEED * DT);
  assert.ok(Math.abs(ticks - expected) <= 4, `walked to the farm in ${ticks} ticks, expected about ${expected.toFixed(1)}`);
  assert.notEqual(Math.hypot(c.x - home.x, c.z - home.z), 0);
});

test('travel: 20x speed means 20 ticks per step of real time, not a teleport', () => {
  const { state, c } = makeSolo(7);
  const ws = lotByType(state, 'workshop');
  const home = lotByType(state, 'house');
  c.x = home.x;
  c.z = home.z;
  c.workplaceLot = ws.id;
  c.jobId = 'woodcutting';
  c.skills.woodcutting = 1;
  runTick(state);
  const x0 = c.x;
  const z0 = c.z;
  stepTown(state, 20); // what one frame at 20x does
  const moved = Math.hypot(c.x - x0, c.z - z0);
  assert.ok(moved > 0.5, 'citizen moved');
  assert.ok(moved <= 20 * (WALK_SPEED * DT) + 0.1, `moved ${moved} in 20 ticks`);
  assert.notEqual(c.state, 'working');
});

// ---- work time --------------------------------------------------------------

test('work: a batch takes its work time and the goods appear only at the end', () => {
  const { state, c } = makeSolo(7);
  const ws = lotByType(state, 'workshop');
  c.x = ws.x;
  c.z = ws.z;
  c.workplaceLot = ws.id;
  c.jobId = 'woodcutting';
  c.jobLabel = 'Woodcutting';
  c.skills.woodcutting = 1; // no fail
  state.stock.wood = 0;
  setHour(state, 1, 9);
  runTick(state);
  assert.ok(c.work, 'batch started');
  const total = workTicksFor('woodcutting', 1);
  assert.equal(c.work.ticksTotal, total);
  assert.ok(total > 20, 'a batch takes real time');
  for (let i = 1; i < total; i++) {
    runTick(state);
    assert.equal(state.stock.wood, 0, `no wood before the batch ends (tick ${i} of ${total})`);
    assert.ok(c.work, 'still working');
  }
  runTick(state);
  assert.equal(c.work, null);
  assert.equal(state.stock.wood, 3);
  const ev = state.events.find((e) => e.type === 'built' && e.text.includes(c.name));
  assert.ok(ev, 'job log has the finished batch');
});

test('work: an interrupted batch loses progress and the supplies already spent', () => {
  const { state, c } = makeSolo(7);
  const ws = lotByType(state, 'workshop');
  c.x = ws.x;
  c.z = ws.z;
  c.workplaceLot = ws.id;
  c.jobId = 'carpentry';
  c.jobLabel = 'Carpentry';
  c.skills.carpentry = 1;
  state.stock.wood = 2;
  state.stock.planks = 0;
  setHour(state, 1, 17.95);
  runTick(state);
  assert.ok(c.work, 'batch started');
  assert.equal(state.stock.wood, 0, 'wood is spent when the batch starts');
  // the workshop closes at 18:00, long before the batch ends
  stepTown(state, 200);
  assert.equal(c.work, null);
  assert.equal(state.stock.planks, 0, 'no planks from an interrupted batch');
  assert.ok(state.events.some((e) => e.type === 'interrupted' && e.text.includes(c.name)));
});

// ---- skill check ------------------------------------------------------------

test('skill: higher skill means a faster batch and a lower fail chance', () => {
  for (const job of ['farming', 'carpentry', 'baking', 'construction']) {
    const fast = workTicksFor(job, 0.9);
    const slow = workTicksFor(job, 0.2);
    assert.ok(fast < slow, `${job}: skilled worker is faster`);
    const goodFail = failChanceFor(job, 0.9);
    const badFail = failChanceFor(job, 0.2);
    assert.ok(goodFail < badFail, `${job}: skilled worker fails less`);
    assert.ok(badFail > 0.05 && badFail < 0.5, `${job}: fail chance at low skill is real`);
    assert.ok(goodFail >= 0 && goodFail < badFail);
  }
  assert.equal(failChanceFor('carpentry', 1), 0);
});

test('skill check: a failed batch wastes the supplies spent and logs who failed', () => {
  let caught = null;
  for (let seed = 1; seed < 200 && !caught; seed++) {
    const { state, c } = makeSolo(seed);
    const ws = lotByType(state, 'smithy');
    c.x = ws.x;
    c.z = ws.z;
    c.workplaceLot = ws.id;
    c.jobId = 'carpentry';
    c.jobLabel = 'Carpentry';
    c.skills.carpentry = 0.05;
    state.stock.wood = 2;
    state.stock.planks = 0;
    setHour(state, 1, 9);
    runTick(state);
    if (!c.work || !c.work.willFail) continue;
    assert.equal(state.stock.wood, 0, 'wood spent at batch start');
    let guard = 0;
    while (c.work && guard++ < 600) runTick(state);
    assert.equal(c.work, null);
    assert.equal(state.stock.planks, 0, 'a failed batch makes nothing');
    const ev = state.events.find((e) => e.type === 'failed');
    assert.ok(ev, 'failure is logged');
    assert.ok(ev.text.includes(c.name), 'log names the citizen who failed');
    assert.ok(ev.text.includes('planks'), 'log names what was not made');
    assert.ok(ev.text.includes('wood'), 'log says what was wasted');
    caught = true;
  }
  assert.ok(caught, 'some seed produces a failed batch at low skill');
});

test('skill check: success raises the citizen skill for that job', () => {
  const { state, c } = makeSolo(7);
  const ws = lotByType(state, 'workshop');
  c.x = ws.x;
  c.z = ws.z;
  c.workplaceLot = ws.id;
  c.jobId = 'woodcutting';
  c.jobLabel = 'Woodcutting';
  c.skills.woodcutting = 0.5;
  state.stock.wood = 0;
  setHour(state, 1, 9);
  runTick(state);
  const before = c.skills.woodcutting;
  runTick(state);
  c.work.willFail = false;
  let guard = 0;
  while (c.work && guard++ < 600) runTick(state);
  assert.ok(c.skills.woodcutting > before, 'skill grows after a finished batch');
  assert.equal(state.stock.wood, 3);
});

// ---- supplies wait on the clock ---------------------------------------------

test('supplies: a builder waits idle for planks and builds only after they arrive', () => {
  const { state, c } = makeSolo(7);
  const hall = lotByType(state, 'town_hall');
  c.x = hall.x;
  c.z = hall.z;
  c.workplaceLot = hall.id;
  c.jobId = 'construction';
  c.jobLabel = 'Construction';
  c.skills.construction = 1;
  state.stock.planks = 0;
  state.stock.wood = 0;
  setHour(state, 1, 9);
  runTick(state);
  assert.equal(c.state, 'waiting');
  assert.equal(c.work, null);
  assert.equal(c.waitingFor.good, 'planks');
  assert.equal(c.waitingFor.need, 2);
  assert.equal(c.waitingFor.have, 0);
  stepTown(state, 80);
  assert.equal(c.state, 'waiting', 'still waiting with no planks');
  assert.equal(state.buildings.length, 0);
  assert.equal(c.work, null);
  // planks arrive from the carpenter
  state.stock.planks = 2;
  runTick(state);
  assert.ok(c.work, 'builder starts when the planks are in stock');
  assert.equal(state.stock.planks, 0, 'planks are spent at the start of the build');
  const total = workTicksFor('construction', 1);
  stepTown(state, total - 1);
  assert.equal(state.buildings.length, 0, 'nothing is built before the work ends');
  runTick(state);
  assert.equal(c.work, null);
  assert.equal(state.buildings.length, 1, 'the new building appears when the work ends');
  const ev = state.events.find((e) => e.type === 'built' && e.text.includes('built'));
  assert.ok(ev && ev.text.includes(c.name), 'job log says who built it');
});

test('supplies: a carpenter waits for wood, then turns it into planks', () => {
  const { state, c } = makeSolo(7);
  const ws = lotByType(state, 'smithy');
  c.x = ws.x;
  c.z = ws.z;
  c.workplaceLot = ws.id;
  c.jobId = 'carpentry';
  c.jobLabel = 'Carpentry';
  c.skills.carpentry = 1;
  state.stock.wood = 0;
  state.stock.planks = 0;
  setHour(state, 1, 9);
  runTick(state);
  assert.equal(c.state, 'waiting');
  assert.equal(c.waitingFor.good, 'wood');
  state.stock.wood = 2;
  runTick(state);
  assert.ok(c.work);
  assert.equal(state.stock.wood, 0);
  stepTown(state, workTicksFor('carpentry', 1));
  assert.equal(state.stock.planks, 2);
  assert.equal(c.work, null);
});

// ---- readout ----------------------------------------------------------------

test('readout: a walking citizen shows the destination, travel time left and job skill', () => {
  const { state, c } = makeSolo(7);
  const home = lotByType(state, 'house');
  const ws = lotByType(state, 'workshop');
  c.x = home.x;
  c.z = home.z;
  c.workplaceLot = ws.id;
  c.jobId = 'carpentry';
  c.jobLabel = 'Carpentry';
  c.skills.carpentry = 0.5;
  setHour(state, 1, 9);
  runTick(state);
  assert.equal(c.state, 'walking');
  const r = citizenReadout(state, c);
  assert.match(r.where, /Walking to Workshop/);
  assert.ok(r.etaSeconds > 0);
  assert.equal(r.jobLabel, 'Carpentry');
  assert.equal(r.skill, 0.5);
  assert.equal(r.state, 'walking');
});

test('readout: a working citizen shows what they are making and the time left', () => {
  const { state, c } = makeSolo(7);
  const ws = lotByType(state, 'workshop');
  c.x = ws.x;
  c.z = ws.z;
  c.workplaceLot = ws.id;
  c.jobId = 'carpentry';
  c.jobLabel = 'Carpentry';
  c.skills.carpentry = 0.5;
  state.stock.wood = 2;
  setHour(state, 1, 9);
  runTick(state);
  assert.ok(c.work);
  const r = citizenReadout(state, c);
  assert.match(r.doing, /Making 2 planks/);
  assert.ok(r.leftSeconds > 0);
  assert.ok(r.leftSeconds <= r.workSeconds + 0.01);
  assert.equal(r.state, 'working');
  assert.equal(r.skill, 0.5);
  assert.ok(r.failPct > 0 && r.failPct < 50);
  const left0 = r.leftSeconds;
  stepTown(state, 10);
  const r2 = citizenReadout(state, c);
  assert.ok(r2.leftSeconds < left0, 'time left counts down');
});

test('readout: a builder with no planks shows that they are waiting', () => {
  const { state, c } = makeSolo(7);
  const hall = lotByType(state, 'town_hall');
  c.x = hall.x;
  c.z = hall.z;
  c.workplaceLot = hall.id;
  c.jobId = 'construction';
  c.jobLabel = 'Construction';
  state.stock.planks = 0;
  setHour(state, 1, 9);
  runTick(state);
  const r = citizenReadout(state, c);
  assert.equal(r.state, 'waiting');
  assert.equal(r.waiting, true);
  assert.match(r.doing, /waiting for planks/i);
  assert.match(r.doing, /0 of 2/);
});

// ---- town loop stays green --------------------------------------------------

test('town loop: days, dawn, weather, needs and mood still run and stay in range', () => {
  const state = createTown({ seed: 7, citizens: 6 });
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
  }
  // production happened over three days
  assert.ok(state.stock.wood + state.stock.planks + state.stock.grain + state.stock.bread > 0);
});

test('town loop: the same seed gives the same town', () => {
  const a = createTown({ seed: 11, citizens: 6 });
  const b = createTown({ seed: 11, citizens: 6 });
  stepTown(a, 5000);
  stepTown(b, 5000);
  assert.equal(a.tick, b.tick);
  assert.deepEqual(a.stock, b.stock);
  assert.deepEqual(a.citizens.map((c) => [c.x, c.z, c.state, c.mood]), b.citizens.map((c) => [c.x, c.z, c.state, c.mood]));
  assert.equal(a.events.length, b.events.length);
});
