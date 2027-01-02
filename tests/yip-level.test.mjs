// T-833: offline level check for playYip in app.js.
// The test runs the real playYip() source from app.js against a fake
// AudioContext, records the graph it builds, and renders that exact graph.
// Run: node --test tests/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createTown, generateYips, voiceReadout } from '../town.mjs';

const rules = JSON.parse(readFileSync(new URL('../rules/accents.json', import.meta.url), 'utf8'));
const appSrc = readFileSync(new URL('../app.js', import.meta.url), 'utf8');

// Take the playYip function out of app.js so the test uses the shipped code.
function extractFunction(src, name) {
  const start = src.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `app.js should define ${name}`);
  let depth = 0;
  for (let i = src.indexOf('{', start); i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') {
      depth--;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error(`could not find the end of ${name}`);
}
const playYipSrc = extractFunction(appSrc, 'playYip');

function makeParam() {
  const events = [];
  return {
    events,
    setValueAtTime(value, time) { events.push({ kind: 'set', value, time }); },
    exponentialRampToValueAtTime(value, time) { events.push({ kind: 'exp', value, time }); },
  };
}

// Run the real playYip() with a fake AudioContext that records each node,
// its parameters and its connections.
function recordGraph(sample) {
  const nodes = [];
  const ctx = {
    state: 'running',
    currentTime: 0,
    destination: { kind: 'destination' },
    resume() {},
    createOscillator() {
      const n = {
        kind: 'oscillator', type: 'sine', frequency: makeParam(),
        connections: [], startedAt: null, stoppedAt: null,
        connect(dest) { this.connections.push(dest); return dest; },
        start(t) { this.startedAt = t; },
        stop(t) { this.stoppedAt = t; },
      };
      nodes.push(n);
      return n;
    },
    createBiquadFilter() {
      const n = {
        kind: 'biquad', type: 'lowpass', frequency: makeParam(), Q: makeParam(),
        connections: [],
        connect(dest) { this.connections.push(dest); return dest; },
      };
      nodes.push(n);
      return n;
    },
    createGain() {
      const n = {
        kind: 'gain', gain: makeParam(),
        connections: [],
        connect(dest) { this.connections.push(dest); return dest; },
      };
      nodes.push(n);
      return n;
    },
  };
  const AudioCtor = function FakeAudioContext() { return ctx; };
  const playYip = new Function('window', 'audioCtx', `${playYipSrc}\nreturn playYip;`)(
    { AudioContext: AudioCtor },
    null,
  );
  assert.equal(playYip(sample), true, 'playYip should start playback');
  return { ctx, nodes };
}

// Read the graph playYip built and check the node order: osc -> filter -> gain -> destination.
function graphFor(sample) {
  const { ctx, nodes } = recordGraph(sample);
  const oscs = nodes.filter((n) => n.kind === 'oscillator');
  const filters = nodes.filter((n) => n.kind === 'biquad');
  const gains = nodes.filter((n) => n.kind === 'gain');
  assert.equal(oscs.length, 1, 'playYip should create one oscillator');
  assert.equal(filters.length, 1, 'playYip should create one biquad filter');
  assert.equal(gains.length, 1, 'playYip should create one gain');
  assert.equal(nodes.length, 3, 'playYip should build exactly three nodes');
  const osc = oscs[0];
  const filter = filters[0];
  const gain = gains[0];
  assert.equal(osc.connections.length, 1, 'oscillator connects to one node');
  assert.equal(osc.connections[0], filter, 'oscillator connects to the filter');
  assert.equal(filter.connections.length, 1, 'filter connects to one node');
  assert.equal(filter.connections[0], gain, 'filter connects to the gain');
  assert.equal(gain.connections.length, 1, 'gain connects to one node');
  assert.equal(gain.connections[0], ctx.destination, 'gain connects to the destination');
  assert.ok(osc.startedAt !== null && osc.stoppedAt !== null, 'oscillator starts and stops');
  assert.ok(osc.stoppedAt > osc.startedAt, 'oscillator stop time is after start time');
  return { osc, filter, gain };
}

// Value of a Web Audio AudioParam at time t: step sets and exponential ramps.
function paramAt(events, t, initial = 0) {
  let value = initial;
  let prevTime = 0;
  for (const ev of events) {
    if (ev.kind === 'set') {
      if (t < ev.time) return value;
      value = ev.value;
      prevTime = ev.time;
    } else {
      if (t < ev.time) {
        if (ev.time <= prevTime) return ev.value;
        const k = Math.max(0, (t - prevTime) / (ev.time - prevTime));
        return value * Math.pow(ev.value / value, k);
      }
      value = ev.value;
      prevTime = ev.time;
    }
  }
  return value;
}

const SR = 44100;

function biquadCoeffs(type, f0, q) {
  const w0 = (2 * Math.PI * f0) / SR;
  const alpha = Math.sin(w0) / (2 * q);
  const cosw = Math.cos(w0);
  let b0;
  let b1;
  let b2;
  let a0;
  let a1;
  let a2;
  if (type === 'lowpass') {
    b0 = (1 - cosw) / 2; b1 = 1 - cosw; b2 = b0;
    a0 = 1 + alpha; a1 = -2 * cosw; a2 = 1 - alpha;
  } else if (type === 'highpass') {
    b0 = (1 + cosw) / 2; b1 = -(1 + cosw); b2 = b0;
    a0 = 1 + alpha; a1 = -2 * cosw; a2 = 1 - alpha;
  } else if (type === 'bandpass') {
    b0 = alpha; b1 = 0; b2 = -alpha;
    a0 = 1 + alpha; a1 = -2 * cosw; a2 = 1 - alpha;
  } else {
    throw new Error(`unsupported filter type: ${type}`);
  }
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
}

function oscSample(type, phase) {
  if (type === 'sine') return Math.sin(phase);
  if (type === 'triangle') return (2 / Math.PI) * Math.asin(Math.sin(phase));
  if (type === 'sawtooth') return 2 * (phase / (2 * Math.PI) - Math.floor(phase / (2 * Math.PI) + 0.5));
  throw new Error(`unsupported oscillator type: ${type}`);
}

// Render the recorded playYip graph: oscillator -> biquad filter -> gain.
export function renderYip(sample) {
  const { osc, filter, gain } = graphFor(sample);
  const startAt = osc.startedAt;
  const stopAt = osc.stoppedAt;
  const filterFreq = paramAt(filter.frequency.events, startAt);
  const filterQ = paramAt(filter.Q.events, startAt);
  const { b0, b1, b2, a1, a2 } = biquadCoeffs(filter.type, filterFreq, filterQ);
  const total = Math.ceil((stopAt - startAt) * SR);
  let phase = 0;
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  let peak = 0;
  let sum = 0;
  for (let i = 0; i < total; i++) {
    const t = startAt + i / SR;
    const freq = paramAt(osc.frequency.events, t);
    phase += (2 * Math.PI * freq) / SR;
    const oscOut = oscSample(osc.type, phase);
    const filtered = b0 * oscOut + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = oscOut;
    y2 = y1;
    y1 = filtered;
    const y = filtered * paramAt(gain.gain.events, t, 1);
    if (Math.abs(y) > peak) peak = Math.abs(y);
    sum += y * y;
  }
  return { peak, rms: Math.sqrt(sum / total) };
}

// Recorded filter and gain values, straight from the graph playYip builds.
export function recordedRecipe(sample) {
  const { filter, gain } = graphFor(sample);
  return {
    filterType: filter.type,
    q: paramAt(filter.Q.events, 0),
    gainPeak: Math.max(...gain.gain.events.filter((e) => e.kind === 'exp').map((e) => e.value)),
  };
}

test('yip level: offline render of the playYip graph peaks at 0.05 or more and does not clip', () => {
  for (const h of rules.homelands) {
    for (const y of generateYips(rules, h.id)) {
      const { peak } = renderYip(y);
      assert.ok(peak >= 0.05, `${h.id} yip ${y.index} peak ${peak.toFixed(3)} is too quiet`);
      assert.ok(peak < 1, `${h.id} yip ${y.index} peak ${peak.toFixed(3)} clips`);
    }
  }
});

test('yip choices: all four yips for a citizen keep distinct pitch and peaks', () => {
  const state = createTown({ seed: 7, citizens: 6, rules });
  for (const c of state.citizens) {
    const yips = voiceReadout(state, c).yips;
    assert.equal(yips.length, 4);
    const pitches = new Set(yips.map((y) => y.baseFrequency));
    assert.ok(pitches.size >= 3, `${c.name} yips keep distinct base pitches`);
    const peaks = yips.map((y) => renderYip(y).peak);
    assert.ok(peaks.every((p) => p >= 0.05 && p < 1));
    assert.ok(Math.max(...peaks) - Math.min(...peaks) > 0.005, `${c.name} yips keep distinct levels`);
  }
});

test('yip recipe guard: Q is not back in the old 3-8 range and gain peak is not back at 0.16', () => {
  for (const h of rules.homelands) {
    for (const y of generateYips(rules, h.id)) {
      const r = recordedRecipe(y);
      assert.equal(r.filterType, 'bandpass', `${h.id} yip ${y.index} should use a bandpass filter`);
      assert.ok(r.q > 0 && r.q < 2, `${h.id} yip ${y.index} Q ${r.q} is back in the old high range`);
      assert.ok(r.gainPeak >= 0.5, `${h.id} yip ${y.index} gain peak ${r.gainPeak} is back at the old quiet level`);
    }
  }
});
