// T-833: offline level check for playYip in app.js.
// Run: node --test tests/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createTown, generateYips, voiceReadout } from '../town.mjs';

const rules = JSON.parse(readFileSync(new URL('../rules/accents.json', import.meta.url), 'utf8'));
const appSrc = readFileSync(new URL('../app.js', import.meta.url), 'utf8');

function matchOne(re, label) {
  const m = appSrc.match(re);
  assert.ok(m, `app.js playYip should set ${label}`);
  return m;
}

// Read the playback recipe from app.js so the test fails if the level slips back.
const filterType = matchOne(/filter\.type\s*=\s*'([^']+)'/, 'the filter type')[1];
const qExpr = matchOne(/filter\.Q\.setValueAtTime\(([^,]+),\s*now\)/, 'the filter Q')[1];
const peakGain = Number(matchOne(/gain\.gain\.exponentialRampToValueAtTime\(([0-9.]+),\s*now \+ attack\)/, 'the gain peak')[1]);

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
  return 2 * (phase / (2 * Math.PI) - Math.floor(phase / (2 * Math.PI) + 0.5));
}

// Same graph as playYip: oscillator -> biquad filter -> gain -> destination.
function renderYip(sample) {
  const q = Function('sample', `return ${qExpr};`)(sample);
  const { b0, b1, b2, a1, a2 } = biquadCoeffs(filterType, sample.formant, q);
  const oscType = sample.yipShape > 0.6 ? 'sawtooth' : sample.yipShape < 0.3 ? 'sine' : 'triangle';
  const attack = 0.01 + (1 - sample.yipShape) * 0.04;
  const dur = sample.duration;
  const f0 = sample.baseFrequency;
  const f1 = Math.max(60, sample.endFrequency);
  const total = Math.ceil((dur + 0.02) * SR);
  const phaseAt = (t) => {
    if (Math.abs(f1 - f0) < 1e-9) return 2 * Math.PI * f0 * t;
    return 2 * Math.PI * f0 * dur / Math.log(f1 / f0) * (Math.pow(f1 / f0, Math.min(t, dur) / dur) - 1);
  };
  const gainAt = (t) => {
    if (t < attack) return 0.0001 * Math.pow(peakGain / 0.0001, t / attack);
    if (t < dur) return peakGain * Math.pow(0.0001 / peakGain, (t - attack) / (dur - attack));
    return 0;
  };
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  let peak = 0;
  let sum = 0;
  for (let i = 0; i < total; i++) {
    const t = i / SR;
    const x = oscSample(oscType, phaseAt(t)) * gainAt(t);
    const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x;
    y2 = y1; y1 = y;
    if (Math.abs(y) > peak) peak = Math.abs(y);
    sum += y * y;
  }
  return { peak, rms: Math.sqrt(sum / total) };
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
