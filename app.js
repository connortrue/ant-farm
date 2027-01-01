// Belfry town sim: a small living town drawn on a 2D canvas.
// The town simulation comes from town.mjs (citizens, jobs, needs, mood, day cycle).
import {
  createTown, stepTown, townSummary, clockOf, dayOf, hoursOf, seasonOf, moodBand,
  isLotOpen, voiceReadout, resetCaution, setTownCautionToZero,
  oddJobberSlots, sendHelpAsk, answerHelpAsk, helpReadout, helpAskBlockReason, helpHelpersFor,
  sendCaravan, updateCaravans, travelLog, roadTravelTicks, roadBetweenTowns, stampTick,
  saveTown, loadTown, TICK_HZ, DAY_TICKS,
} from './town.mjs';

const canvas = document.getElementById('view');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
const logEl = document.getElementById('log');
const chipsEl = document.getElementById('citizens');
const pauseBtn = document.getElementById('pause');
const speedBtns = [...document.querySelectorAll('.speed')];
const detailEl = document.getElementById('detail');
const dName = document.getElementById('d-name');
const dLine = document.getElementById('d-line');
const dMood = document.getElementById('d-mood');
const dNeeds = document.getElementById('d-needs');
const dClose = document.getElementById('d-close');
const dAccent = document.getElementById('d-accent');
const dYips = document.getElementById('d-yips');
const dCaution = document.getElementById('d-caution');
const dCautionLast = document.getElementById('d-caution-last');
const dCautionLog = document.getElementById('d-caution-log');
const voicesAccents = document.getElementById('voice-accents');
const voicesTable = document.getElementById('voice-table');
const voicesReset = document.getElementById('voice-resets');
const zeroBtn = document.getElementById('zero-caution');
const bellOdd = document.getElementById('bell-odd');
const helpEligibility = document.getElementById('help-eligibility');
const helpTask = document.getElementById('help-task');
const helpHelper = document.getElementById('help-helper');
const helpSend = document.getElementById('help-send');
const helpFeedback = document.getElementById('help-feedback');
const helpAsksEl = document.getElementById('help-asks');
const helpHelpersEl = document.getElementById('help-helpers');
const askDetail = document.getElementById('ask-detail');
const askTitle = document.getElementById('ask-title');
const askBody = document.getElementById('ask-body');
const askClose = document.getElementById('ask-close');
const saveTownBtn = document.getElementById('save-town');
const loadTownBtn = document.getElementById('load-town');
const saveNote = document.getElementById('save-note');
const caravanTownsEl = document.getElementById('caravan-towns');
const caravanToggle = document.getElementById('caravan-toggle');
const caravanForm = document.getElementById('caravan-form');
const caravanFrom = document.getElementById('caravan-from');
const caravanDest = document.getElementById('caravan-dest');
const caravanMembersEl = document.getElementById('caravan-members');
const caravanFood = document.getElementById('caravan-food');
const caravanWater = document.getElementById('caravan-water');
const caravanGoods = document.getElementById('caravan-goods');
const caravanRouteNote = document.getElementById('caravan-route-note');
const caravanSend = document.getElementById('caravan-send');
const caravanCancel = document.getElementById('caravan-cancel');
const caravanFeedback = document.getElementById('caravan-feedback');
const caravanListEl = document.getElementById('caravan-list');
const travelLogEl = document.getElementById('travel-log');

// Accent recipes, caution values, drift limits, help rules and wages live in
// rules/accents.json.
let rules;
try {
  const res = await fetch('./rules/accents.json', { cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  rules = await res.json();
} catch (err) {
  statusEl.textContent = 'Could not load rules/accents.json';
  throw err;
}
const SAVE_KEY = 'belfry-town-save-v1';
let state = createTown({ seed: 7, citizens: 6, rules });
try {
  const saved = localStorage.getItem(SAVE_KEY);
  if (saved) state = loadTown(saved, rules);
} catch (err) {
  console.warn('Could not load the saved town; starting a new one.', err);
}

// ---- speed and pause -------------------------------------------------------
let speed = 1;
let paused = false;
let selectedId = null;
let openAskId = null;
let helpControlSig = '';
let caravanFormOpen = false;
let caravanTownSig = '';
let caravanDestSig = '';
let caravanMemberSig = '';
let caravanMemberIds = new Set();
let caravanLogSig = '';

pauseBtn.addEventListener('click', () => {
  paused = !paused;
  pauseBtn.setAttribute('aria-pressed', String(paused));
  pauseBtn.textContent = paused ? 'Resume' : 'Pause';
});
for (const btn of speedBtns) {
  btn.addEventListener('click', () => {
    speed = Number(btn.dataset.speed) || 1;
    for (const b of speedBtns) b.classList.toggle('active', b === btn);
  });
}
dClose.addEventListener('click', () => select(null));

// ---- yip playback ----------------------------------------------------------
let audioCtx = null;
function playYip(sample) {
  const AudioCtor = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtor || !sample) return false;
  if (!audioCtx) audioCtx = new AudioCtor();
  if (audioCtx.state === 'suspended') audioCtx.resume();
  const now = audioCtx.currentTime;
  const osc = audioCtx.createOscillator();
  const filter = audioCtx.createBiquadFilter();
  const gain = audioCtx.createGain();
  osc.type = sample.yipShape > 0.6 ? 'sawtooth' : sample.yipShape < 0.3 ? 'sine' : 'triangle';
  osc.frequency.setValueAtTime(sample.baseFrequency, now);
  osc.frequency.exponentialRampToValueAtTime(Math.max(60, sample.endFrequency), now + sample.duration);
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(sample.formant, now);
  filter.Q.setValueAtTime(3 + sample.yipShape * 5, now);
  const attack = 0.01 + (1 - sample.yipShape) * 0.04;
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(0.16, now + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + sample.duration);
  osc.connect(filter).connect(gain).connect(audioCtx.destination);
  osc.start(now);
  osc.stop(now + sample.duration + 0.02);
  return true;
}
dYips.addEventListener('click', (ev) => {
  const btn = ev.target.closest('button[data-yip]');
  if (!btn || !selectedId) return;
  const c = citizenById(selectedId);
  if (!c) return;
  const r = voiceReadout(state, c);
  const sample = r.yips.find((y) => String(y.index) === btn.dataset.yip);
  if (sample) playYip(sample);
});

askClose.addEventListener('click', () => { openAskId = null; askDetail.hidden = true; });
helpSend.addEventListener('click', () => {
  if (!selectedId) return;
  const taskVal = helpTask.value;
  const helperId = helpHelper.value;
  const spec = taskVal.startsWith('odd:') ? { oddJobId: taskVal.slice(4) } : null;
  const res = sendHelpAsk(state, selectedId, helperId, spec);
  if (!res.ok) {
    helpFeedback.textContent = res.reason;
  } else {
    helpFeedback.textContent = `Asked ${helperName(res.ask.helperId)} for help with ${res.ask.task.name}. Waiting for an answer.`;
  }
  renderHelp();
  renderBellBoard();
  renderLog();
  renderDetail();
});
saveTownBtn.addEventListener('click', () => {
  try {
    localStorage.setItem(SAVE_KEY, saveTown(state));
    saveNote.textContent = `Saved Day ${dayOf(state)}.`;
  } catch (err) {
    saveNote.textContent = 'Save failed.';
  }
});
loadTownBtn.addEventListener('click', () => {
  try {
    const text = localStorage.getItem(SAVE_KEY);
    if (!text) { saveNote.textContent = 'No saved town yet.'; return; }
    state = loadTown(text, rules);
    selectedId = null;
    openAskId = null;
    helpControlSig = '';
    caravanTownSig = '';
    caravanDestSig = '';
    caravanMemberSig = '';
    caravanMemberIds = new Set();
    caravanLogSig = '';
    updateBounds();
    resize();
    yipSig = '';
    cautionLogSig = '';
    logSig = '';
    askDetail.hidden = true;
    helpFeedback.textContent = '';
    renderChips();
    renderStatus();
    renderLog();
    renderDetail();
    renderVoices();
    renderBellBoard();
    renderHelp();
    renderCaravans();
    saveNote.textContent = `Loaded Day ${dayOf(state)}.`;
  } catch (err) {
    saveNote.textContent = 'Load failed.';
  }
});

// ---- helpers ---------------------------------------------------------------
const MOOD_COLORS = {
  Joyful: '#58c47a', Content: '#4fb3a5', Uneasy: '#e6c04c', Low: '#e2953c', Miserable: '#e0604f',
};
const LOT_STYLE = {
  town_hall: ['#c8b98a', '#8a6f4d'], market: ['#e0a35c', '#9c5a2b'], farm: ['#a9c46c', '#5f7a3a'],
  smithy: ['#9aa2ab', '#5b6470'], workshop: ['#c49a6c', '#7d5a39'], bakery: ['#e8c79a', '#a97b4c'],
  garden: ['#8fc48a', '#4f7a4d'], tavern: ['#c98a6c', '#7a4a36'], therapist_house: ['#b8a6d6', '#6a5a8c'],
  house: ['#d8ccb5', '#8a7a62'],
};
function timeAtTick(tick) {
  const day = Math.floor(tick / DAY_TICKS) + 1;
  const tod = (tick % DAY_TICKS) / DAY_TICKS * 24;
  const h = Math.floor(tod);
  const m = Math.floor((tod - h) * 60);
  return `Day ${day} ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}
function moodColor(mood) { return MOOD_COLORS[moodBand(mood)] || '#4fb3a5'; }
function citizenById(id) { return state.citizens.find((c) => c.id === id) || null; }
function withAlpha(hex, alpha) {
  const m = /^#([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return `rgba(242, 193, 78, ${alpha})`;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

// ---- world to canvas -------------------------------------------------------
let X_MIN = -17, X_MAX = 21, Z_MIN = -18, Z_MAX = 22;
let view = { w: 360, h: 360, scale: 10, ox: 0, oy: 0 };
function updateBounds() {
  let minX = -17, maxX = 21, minZ = -18, maxZ = 22;
  for (const t of state.towns || []) {
    minX = Math.min(minX, t.x - 11); maxX = Math.max(maxX, t.x + 11);
    minZ = Math.min(minZ, t.z - 11); maxZ = Math.max(maxZ, t.z + 11);
  }
  for (const l of state.lots || []) {
    minX = Math.min(minX, l.x - 4); maxX = Math.max(maxX, l.x + 4);
    minZ = Math.min(minZ, l.z - 4); maxZ = Math.max(maxZ, l.z + 4);
  }
  X_MIN = minX; X_MAX = maxX; Z_MIN = minZ; Z_MAX = maxZ;
}
updateBounds();
function resize() {
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.max(240, Math.round(rect.width));
  const h = Math.max(220, Math.round(rect.height));
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const scale = Math.min(w / (X_MAX - X_MIN), h / (Z_MAX - Z_MIN));
  view = { w, h, scale, ox: (w - (X_MAX - X_MIN) * scale) / 2 - X_MIN * scale, oy: (h - (Z_MAX - Z_MIN) * scale) / 2 - Z_MIN * scale };
}
new ResizeObserver(resize).observe(canvas);
resize();
function sx(x) { return view.ox + x * view.scale; }
function sy(z) { return view.oy + z * view.scale; }

// ---- input -----------------------------------------------------------------
canvas.addEventListener('pointerdown', (ev) => {
  const r = canvas.getBoundingClientRect();
  const px = ev.clientX - r.left;
  const py = ev.clientY - r.top;
  let best = null;
  let bestD = 2.4 * view.scale;
  for (const c of state.citizens) {
    const dx = sx(c.x) - px;
    const dy = sy(c.z) - py;
    const d = Math.hypot(dx, dy);
    if (d < bestD) { bestD = d; best = c; }
  }
  select(best ? best.id : null);
});

function select(id) {
  selectedId = id;
  renderChips();
  renderDetail();
  renderVoices();
  if (typeof renderHelp === 'function') renderHelp();
}

// ---- drawing ---------------------------------------------------------------
function draw(now) {
  const { w, h, scale } = view;
  const hour = hoursOf(state);

  // ground
  ctx.fillStyle = state.season === 3 ? '#26362f' : state.season === 2 ? '#2c3a2a' : '#2a3d2c';
  ctx.fillRect(0, 0, w, h);

  // town areas, each in its own colour from rules data
  const towns = state.towns || [];
  for (const town of towns) {
    const cx = sx(town.x), cy = sy(town.z);
    const r = Math.max(26, 11.5 * scale);
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = withAlpha(town.color, 0.13);
    ctx.fill();
    ctx.lineWidth = Math.max(1.6, scale * 0.22);
    ctx.strokeStyle = withAlpha(town.color, 0.8);
    ctx.stroke();
  }

  // roads between towns, drawn as visible lines
  const roadRules = (rules.caravans && rules.caravans.roads) || [];
  for (const road of roadRules) {
    const a = towns.find((t) => t.id === road.from);
    const b = towns.find((t) => t.id === road.to);
    if (!a || !b) continue;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(sx(a.x), sy(a.z));
    ctx.lineTo(sx(b.x), sy(b.z));
    ctx.strokeStyle = 'rgba(20, 16, 10, .55)';
    ctx.lineWidth = Math.max(6, scale * 1.15);
    ctx.stroke();
    ctx.strokeStyle = '#c9b78a';
    ctx.lineWidth = Math.max(3.5, scale * 0.72);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(250, 240, 210, .55)';
    ctx.lineWidth = Math.max(1, scale * 0.16);
    ctx.setLineDash([scale * 0.42, scale * 0.52]);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // paths between lots and their own town centre
  ctx.strokeStyle = 'rgba(210, 200, 170, .09)';
  ctx.lineWidth = Math.max(3, scale * 0.9);
  ctx.lineCap = 'round';
  const hubFallback = towns[0] || { x: 0, z: 2 };
  for (const lot of state.lots) {
    const hub = towns.find((t) => t.id === lot.townId) || hubFallback;
    ctx.beginPath();
    ctx.moveTo(sx(hub.x), sy(hub.z));
    ctx.lineTo(sx(lot.x), sy(lot.z));
    ctx.stroke();
  }

  const tod = hour;
  // lots
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const lot of state.lots) {
    const [wall, roof] = LOT_STYLE[lot.type] || ['#c8b98a', '#8a6f4d'];
    const open = isLotOpen(lot, tod);
    const bw = 3.3 * scale, bh = 2.5 * scale;
    const cx = sx(lot.x), cy = sy(lot.z);
    const x = cx - bw / 2, y = cy - bh / 2;
    drawRoundRect(x, y, bw, bh, Math.min(7, scale * 0.5));
    ctx.fillStyle = open ? wall : shade(wall, -0.45);
    ctx.fill();
    ctx.fillStyle = open ? roof : shade(roof, -0.45);
    ctx.fillRect(x + bw * 0.12, y + bh * 0.12, bw * 0.76, bh * 0.26);
    const lotTown = towns.find((t) => t.id === lot.townId);
    if (lotTown) {
      ctx.fillStyle = withAlpha(lotTown.color, 0.95);
      ctx.fillRect(x + bw * 0.08, y + bh * 0.44, bw * 0.84, Math.max(1.5, bh * 0.08));
    }
    // label (two lines for names with a space)
    const fs = Math.max(8.5, scale * 0.82);
    ctx.font = `600 ${fs}px system-ui, sans-serif`;
    ctx.fillStyle = open ? '#1a1a12' : 'rgba(20, 20, 16, .6)';
    const words = lot.name.split(' ');
    const lines = words.length > 1 ? [words[0], words.slice(1).join(' ')] : [lot.name];
    const startY = y + bh * (lines.length > 1 ? 0.56 : 0.66);
    lines.forEach((line, li) => ctx.fillText(line, cx, startY + li * fs * 1.05));
    if (!open) {
      ctx.fillStyle = 'rgba(10, 14, 18, .62)';
      ctx.font = `600 ${Math.max(8, scale * 0.72)}px system-ui, sans-serif`;
      ctx.fillText('closed', cx, y + bh + scale * 0.66);
    }
  }

  // town name labels in each town's colour
  for (const town of towns) {
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = `800 ${Math.max(9, scale * 0.95)}px system-ui, sans-serif`;
    ctx.lineWidth = Math.max(2, scale * 0.34);
    ctx.strokeStyle = 'rgba(10, 14, 18, .85)';
    const lx = sx(town.x - 10.5), ly = sy(town.z - 9.5);
    ctx.strokeText(town.name.toUpperCase(), lx, ly);
    ctx.fillStyle = town.color;
    ctx.fillText(town.name.toUpperCase(), lx, ly);
  }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  // caravan route lines and moving markers
  for (const car of (state.caravans && state.caravans.list) || []) {
    if (car.status !== 'travelling' && car.status !== 'returning') continue;
    const a = towns.find((t) => t.id === car.originTownId);
    const b = towns.find((t) => t.id === car.destTownId);
    if (!a || !b) continue;
    ctx.beginPath();
    ctx.moveTo(sx(a.x), sy(a.z));
    ctx.lineTo(sx(b.x), sy(b.z));
    ctx.strokeStyle = withAlpha(a.color, 0.95);
    ctx.lineWidth = Math.max(2, scale * 0.28);
    ctx.setLineDash([scale * 0.55, scale * 0.42]);
    ctx.stroke();
    ctx.setLineDash([]);
    const p = Math.max(0, Math.min(1, car.progress || 0));
    const cx = sx(a.x + (b.x - a.x) * p);
    const cy = sy(a.z + (b.z - a.z) * p);
    const r = Math.max(5, scale * 0.9);
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = a.color;
    ctx.fill();
    ctx.lineWidth = Math.max(1.5, scale * 0.2);
    ctx.strokeStyle = '#f6f3e6';
    ctx.stroke();
    ctx.fillStyle = '#101820';
    ctx.font = `800 ${Math.max(8, r * 1.05)}px system-ui, sans-serif`;
    ctx.fillText(String(car.memberIds.length), cx, cy + 0.5);
    const label = `Caravan ${String(car.id).replace('caravan_', '')}`;
    ctx.font = `700 ${Math.max(8, scale * 0.78)}px system-ui, sans-serif`;
    ctx.lineWidth = Math.max(2, scale * 0.28);
    ctx.strokeStyle = 'rgba(10, 14, 18, .85)';
    ctx.strokeText(label, cx, cy - r - scale * 0.8);
    ctx.fillStyle = '#f4f8f2';
    ctx.fillText(label, cx, cy - r - scale * 0.8);
  }

  // selected citizen's path
  const sel = selectedId ? citizenById(selectedId) : null;
  if (sel && !sel.onRoad) {
    const target = state.lots.find((l) => l.id === sel.targetLot);
    if (target) {
      ctx.strokeStyle = 'rgba(242, 193, 78, .55)';
      ctx.lineWidth = Math.max(1.5, scale * 0.16);
      ctx.setLineDash([scale * 0.5, scale * 0.45]);
      ctx.beginPath();
      ctx.moveTo(sx(sel.x), sy(sel.z));
      ctx.lineTo(sx(target.x), sy(target.z));
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  // citizens (members on a road are drawn as the caravan marker instead)
  for (const c of state.citizens) {
    if (c.onRoad) continue;
    const cx = sx(c.x), cy = sy(c.z);
    const r = Math.max(4.5, scale * 0.85);
    if (c.id === selectedId) {
      ctx.beginPath();
      ctx.arc(cx, cy, r + Math.max(3, scale * 0.45), 0, Math.PI * 2);
      ctx.strokeStyle = '#f2c14e';
      ctx.lineWidth = Math.max(2, scale * 0.22);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = moodColor(c.mood);
    ctx.fill();
    ctx.lineWidth = Math.max(1.2, scale * 0.14);
    ctx.strokeStyle = c.state === 'working' ? '#0e151d' : c.state === 'resting' ? '#9fb0c0' : 'rgba(14,21,29,.45)';
    ctx.stroke();
    // state mark
    if (c.state === 'resting') {
      ctx.fillStyle = '#0e151d';
      ctx.font = `700 ${Math.max(7, r * 0.95)}px system-ui, sans-serif`;
      ctx.fillText('z', cx, cy + 0.5);
    }
    // small ? above the asker until the help ask is answered
    if (c.help && c.help.pendingAskId) {
      const pending = state.help.asks.find((a) => a.id === c.help.pendingAskId && a.status === 'pending');
      if (pending) {
        ctx.fillStyle = '#f2c14e';
        ctx.font = `800 ${Math.max(11, scale * 1.05)}px system-ui, sans-serif`;
        ctx.fillText('?', cx, cy - r - scale * 0.75);
      }
    }
    ctx.font = `700 ${Math.max(8.5, scale * 0.8)}px system-ui, sans-serif`;
    ctx.lineWidth = Math.max(2, scale * 0.24);
    ctx.strokeStyle = 'rgba(12, 18, 14, .85)';
    ctx.strokeText(c.name, cx, cy + r + scale * 0.66);
    ctx.fillStyle = '#f4f8f2';
    ctx.fillText(c.name, cx, cy + r + scale * 0.66);
  }

  // day / night tint
  let tint = null;
  if (hour >= 22 || hour < 5) tint = `rgba(8, 14, 30, ${hour >= 22 ? Math.min(0.58, 0.3 + (hour - 22) * 0.14) : Math.max(0.2, 0.58 - (hour - 4) * 0.1)})`;
  else if (hour >= 5 && hour < 7) tint = `rgba(240, 140, 70, ${0.16 - Math.abs(6 - hour) * 0.05})`;
  else if (hour >= 18 && hour < 21) tint = `rgba(240, 130, 70, ${Math.max(0.04, 0.18 - Math.abs(19.5 - hour) * 0.05)})`;
  if (tint) { ctx.fillStyle = tint; ctx.fillRect(0, 0, w, h); }

  // weather marks
  if (state.weather === 'rain' || state.weather === 'storm') {
    ctx.strokeStyle = 'rgba(170, 210, 245, .35)';
    ctx.lineWidth = 1;
    const count = state.weather === 'storm' ? 46 : 28;
    for (let i = 0; i < count; i++) {
      const px = ((i * 97 + (now * 0.12 + i * 13)) % w);
      const py = ((i * 53 + (now * (state.weather === 'storm' ? 0.32 : 0.22) + i * 29)) % h);
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(px - 3, py + 9);
      ctx.stroke();
    }
  } else if (state.weather === 'heat') {
    ctx.fillStyle = 'rgba(255, 190, 90, .07)';
    ctx.fillRect(0, 0, w, h);
  }
}

function drawRoundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  let r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  const t = f < 0 ? 0 : 255;
  const p = Math.abs(f);
  r = Math.round((r + (t - r) * p)); g = Math.round((g + (t - g) * p)); b = Math.round((b + (t - b) * p));
  return `rgb(${r},${g},${b})`;
}

// ---- panels ----------------------------------------------------------------
let lastUi = 0;
function renderStatus() {
  const s = townSummary(state);
  const band = moodBand(s.avgMood);
  const onRoad = (state.caravans && state.caravans.list ? state.caravans.list.filter((c) => c.status === 'travelling' || c.status === 'returning').length : 0);
  statusEl.innerHTML =
    `<b>Day ${s.day}</b> · ${s.clock} · ${s.season} · ${s.weather} — ` +
    `mood ${s.avgMood} (${band}) · ${s.working} working · ${s.resting} resting` +
    (onRoad ? ` · ${onRoad} caravan${onRoad === 1 ? '' : 's'} on the road` : '');
}
function renderChips() {
  chipsEl.textContent = '';
  for (const c of state.citizens) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip' + (c.id === selectedId ? ' selected' : '');
    const dot = document.createElement('span');
    dot.className = 'dot';
    dot.style.background = moodColor(c.mood);
    b.append(dot, document.createTextNode(`${c.name} · ${c.jobLabel || c.jobId}`));
    b.addEventListener('click', () => select(c.id === selectedId ? null : c.id));
    chipsEl.append(b);
  }
}
function renderDetail() {
  const c = selectedId ? citizenById(selectedId) : null;
  if (!c) { detailEl.hidden = true; return; }
  detailEl.hidden = false;
  const lot = state.lots.find((l) => l.id === c.workplaceLot);
  const homeTown = (state.towns || []).find((t) => t.id === c.townId);
  dName.textContent = `${c.name}, age ${c.age}`;
  dLine.textContent = c.onRoad
    ? `${c.jobLabel || c.jobId} · travelling on a caravan · from ${homeTown ? homeTown.name : '?'} · ${c.coins} coins`
    : `${c.jobLabel || c.jobId} at ${lot ? lot.name : '?'} · ${c.state} · ${c.townId && homeTown ? homeTown.name + ' · ' : ''}${c.coins} coins`;
  dMood.textContent = `Mood ${c.mood} (${c.moodBand})${c.moodReasons.length ? ' · ' + c.moodReasons.join(', ') : ''}`;
  dNeeds.textContent = '';
  const rows = [['Hunger', c.needs.hunger, 'hunger'], ['Rest', c.needs.rest, 'rest'], ['Social', c.needs.social, 'social'], ['Fun', c.needs.fun, 'fun']];
  for (const [label, val, cls] of rows) {
    const row = document.createElement('div');
    row.className = 'need';
    const name = document.createElement('span');
    name.textContent = label;
    const bar = document.createElement('div');
    bar.className = `bar ${cls}`;
    const fill = document.createElement('i');
    fill.style.width = `${Math.max(0, Math.min(100, val))}%`;
    bar.append(fill);
    const num = document.createElement('span');
    num.textContent = String(Math.round(val));
    row.append(name, bar, num);
    dNeeds.append(row);
  }
  renderVoice(c);
}

// ---- voices and caution readout --------------------------------------------
let yipSig = '';
let cautionLogSig = '';
function renderVoice(c) {
  const r = voiceReadout(state, c);
  dAccent.textContent = r.accentName;
  const sig = `${c.id}|${r.accentId}|${r.driftAccentId || ''}|${r.driftAmount}`;
  if (sig !== yipSig) {
    yipSig = sig;
    dYips.textContent = '';
    for (const y of r.yips) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pill small yip-btn';
      b.dataset.yip = String(y.index);
      b.textContent = `▶ ${y.index}`;
      b.title = `${y.accentName} yip ${y.index}`;
      b.setAttribute('aria-label', `Play ${y.accentName} yip ${y.index}`);
      dYips.append(b);
    }
  }
  dCaution.textContent = `Caution: ${r.caution.number} toward ${r.caution.accentName} · own accent ${r.ownCaution}`;
  dCautionLast.textContent = r.lastChange
    ? `Last change: Day ${r.lastChange.day} — ${r.lastChange.reason}`
    : 'Last change: none yet';
  const last = r.changes.length ? r.changes[r.changes.length - 1] : null;
  const lSig = `${c.id}|${r.changes.length}|${last ? `${last.day}:${last.accentId}:${last.after}` : ''}`;
  if (lSig !== cautionLogSig) {
    cautionLogSig = lSig;
    dCautionLog.textContent = '';
    for (const ch of r.changes.slice().reverse()) {
      const li = document.createElement('li');
      li.textContent = ch.before == null
        ? `Day ${ch.day}: ${ch.reason} (now ${ch.after})`
        : `Day ${ch.day}: ${ch.accentName} ${ch.before} → ${ch.after} — ${ch.reason}`;
      dCautionLog.append(li);
    }
  }
}

function renderVoices() {
  const present = [];
  for (const h of rules.homelands) {
    const count = state.citizens.filter((c) => c.homeland === h.id).length;
    if (count) present.push({ ...h, count });
  }
  voicesAccents.textContent = '';
  for (const h of present) {
    const row = document.createElement('div');
    row.className = 'accent-row';
    const name = document.createElement('strong');
    name.textContent = h.accent;
    const meta = document.createElement('span');
    meta.className = 'muted';
    meta.textContent = `${h.name} · ${h.count} ${h.count === 1 ? 'speaker' : 'speakers'}`;
    row.append(name, meta);
    voicesAccents.append(row);
  }

  const c = selectedId ? citizenById(selectedId) : null;
  voicesTable.textContent = '';
  if (!c) {
    const p = document.createElement('p');
    p.className = 'muted voice-empty';
    p.textContent = 'Select a citizen to see their accent, contact hours and caution.';
    voicesTable.append(p);
  } else {
    const cap = document.createElement('div');
    cap.className = 'muted voice-caption';
    cap.textContent = `${c.name} — contact and caution by accent`;
    const table = document.createElement('table');
    table.className = 'voice-table';
    const thead = document.createElement('thead');
    const headRow = document.createElement('tr');
    for (const label of ['Accent', 'Hours', 'Caution', 'Trend']) {
      const th = document.createElement('th');
      th.scope = 'col';
      th.textContent = label;
      headRow.append(th);
    }
    thead.append(headRow);
    const tbody = document.createElement('tbody');
    for (const h of present) {
      const tr = document.createElement('tr');
      if (h.id === c.homeland) tr.className = 'own';
      const tdAccent = document.createElement('td');
      tdAccent.textContent = h.accent;
      const tdHours = document.createElement('td');
      tdHours.textContent = `${(c.contactHours[h.id] || 0).toFixed(1)} h`;
      const tdCaution = document.createElement('td');
      tdCaution.textContent = String(Math.round((c.caution[h.id] || 0) * 10) / 10);
      const tdTrend = document.createElement('td');
      const trend = c.cautionTrend[h.id] || 'steady';
      tdTrend.className = `trend ${trend}`;
      tdTrend.textContent = trend === 'falling' ? '↓ falling' : trend === 'rising' ? '↑ rising' : '→ steady';
      tr.append(tdAccent, tdHours, tdCaution, tdTrend);
      tbody.append(tr);
    }
    table.append(thead, tbody);
    voicesTable.append(cap, table);
  }
  zeroBtn.setAttribute('aria-pressed', String(!!state.zeroCaution));
  zeroBtn.textContent = state.zeroCaution ? 'Town caution is zero' : 'Set town caution to zero';
}

function buildVoiceResets() {
  voicesReset.textContent = '';
  for (const c of state.citizens) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'pill small reset-caution';
    b.dataset.citizen = c.id;
    b.textContent = `Reset ${c.name}`;
    b.setAttribute('aria-label', `Reset ${c.name}'s caution to zero`);
    b.addEventListener('click', () => {
      resetCaution(state, c.id);
      renderVoices();
      renderLog();
      renderDetail();
    });
    voicesReset.append(b);
  }
  zeroBtn.addEventListener('click', () => {
    const on = !state.zeroCaution;
    setTownCautionToZero(state, on);
    renderVoices();
    renderLog();
    renderDetail();
  });
}

function helperName(id) {
  const c = state.citizens.find((x) => x.id === id);
  return c ? c.name : id;
}

function renderBellBoard() {
  bellOdd.textContent = '';
  const head = document.createElement('div');
  head.className = 'board-head';
  head.textContent = 'Odd jobber slots — jobs nobody is assigned to';
  bellOdd.append(head);
  for (const slot of oddJobberSlots(state)) {
    const row = document.createElement('div');
    row.className = 'board-row';
    const left = document.createElement('div');
    const name = document.createElement('strong');
    name.textContent = slot.task;
    const meta = document.createElement('span');
    meta.className = 'muted';
    meta.textContent = `${slot.tierLabel} · ${slot.wage} coins flat · ${slot.hours} h`;
    left.append(name, document.createElement('br'), meta);
    const right = document.createElement('span');
    right.className = 'board-status';
    if (slot.status === 'open') right.textContent = 'no one assigned';
    else if (slot.status === 'taken') right.textContent = `${helperName(slot.assignedTo)} is on it`;
    else { right.textContent = 'done today'; right.classList.add('muted'); }
    row.append(left, right);
    bellOdd.append(row);
  }
}

function renderHelpControls(force = false) {
  const asker = selectedId ? citizenById(selectedId) : null;
  const block = asker ? helpAskBlockReason(state, asker) : 'Select a citizen to send a help ask.';
  const helpers = asker && !block ? helpHelpersFor(state, asker) : [];
  const slots = oddJobberSlots(state).filter((s) => s.status === 'open' && !s.assignedTo);
  const sig = `${selectedId || ''}|${block || ''}|${helpers.map((h) => h.id).join(',')}|${slots.map((s) => s.id).join(',')}|${asker ? asker.ownTask.label : ''}`;
  if (!force && sig === helpControlSig) {
    const disabled = !(asker && !block && helpers.length);
    helpTask.disabled = disabled;
    helpHelper.disabled = disabled;
    helpSend.disabled = disabled;
    return;
  }
  helpControlSig = sig;
  helpEligibility.textContent = block || `${asker.name} can ask one citizen for help.`;
  if (asker && !block && !helpers.length) {
    helpEligibility.textContent = `${asker.name} is ready, but no other citizen is free to help right now.`;
  }
  if (!asker) helpEligibility.textContent = block;
  const prevTask = helpTask.value;
  const prevHelper = helpHelper.value;
  helpTask.textContent = '';
  helpHelper.textContent = '';
  if (asker) {
    const ownTier = rules.help.tiers[rules.help.ownTaskTier];
    const ownOpt = document.createElement('option');
    ownOpt.value = 'own';
    ownOpt.textContent = `Own task: ${asker.ownTask.label} (${ownTier.label}, ${ownTier.wage} coins flat)`;
    helpTask.append(ownOpt);
    for (const slot of slots) {
      const opt = document.createElement('option');
      opt.value = `odd:${slot.id}`;
      opt.textContent = `${slot.task} (${slot.tierLabel}, ${slot.wage} coins flat)`;
      helpTask.append(opt);
    }
  }
  for (const h of helpers) {
    const opt = document.createElement('option');
    opt.value = h.id;
    opt.textContent = `${h.name} (${h.help.freeHoursLeft.toFixed(2)} h free)`;
    helpHelper.append(opt);
  }
  if ([...helpTask.options].some((o) => o.value === prevTask)) helpTask.value = prevTask;
  if ([...helpHelper.options].some((o) => o.value === prevHelper)) helpHelper.value = prevHelper;
  const disabled = !(asker && !block && helpers.length);
  helpTask.disabled = disabled;
  helpHelper.disabled = disabled;
  helpSend.disabled = disabled;
}

function renderAskDetail() {
  if (!openAskId) { askDetail.hidden = true; return; }
  const ask = state.help.asks.find((a) => a.id === openAskId);
  if (!ask) { askDetail.hidden = true; openAskId = null; return; }
  askDetail.hidden = false;
  askTitle.textContent = `Help ask: ${helperName(ask.askerId)} → ${helperName(ask.helperId)}`;
  const lines = [
    `Task: ${ask.task.name} (${ask.task.tierLabel}, ${ask.task.wage} coins flat, ${ask.task.hours} h)`,
    `Day: ${ask.day}`,
    `Status: ${ask.status}`,
    `Reason: ${ask.reason}`,
  ];
  lines.push(ask.answeredAt != null ? `Answered at: ${timeAtTick(ask.answeredAt)}` : 'Waiting for an answer');
  if (ask.outcome) lines.push(`Outcome: ${ask.outcome}`);
  if (ask.yesChance != null) lines.push(`Yes chance: ${Math.round(ask.yesChance * 100)}%`);
  askBody.textContent = lines.join('\n');
}

function openAskDetail(askId) {
  openAskId = askId;
  renderAskDetail();
  askDetail.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

function renderHelp() {
  const r = helpReadout(state);
  helpAsksEl.textContent = '';
  const askHead = document.createElement('div');
  askHead.className = 'help-subhead';
  askHead.textContent = `Day ${r.day} asks`;
  helpAsksEl.append(askHead);
  if (!r.asks.length) {
    const p = document.createElement('p');
    p.className = 'muted voice-empty';
    p.textContent = 'No help asks yet today.';
    helpAsksEl.append(p);
  }
  for (const ask of r.asks.slice().reverse()) {
    const row = document.createElement('div');
    row.className = `help-row ask-${ask.status}`;
    const title = document.createElement('strong');
    const status = ask.status === 'accepted' ? 'YES' : ask.status === 'refused' ? 'NO' : ask.status === 'dropped' ? 'DROPPED' : ask.status === 'done' ? 'DONE' : 'WAITING';
    title.textContent = `${ask.askerName} → ${ask.helperName} · ${status}`;
    const body = document.createElement('div');
    body.className = 'muted';
    body.textContent = `${ask.task.name} (${ask.task.tierLabel}, ${ask.task.wage} coins flat) — ${ask.reason}`;
    row.append(title, body);
    helpAsksEl.append(row);
  }
  helpHelpersEl.textContent = '';
  const hhead = document.createElement('div');
  hhead.className = 'help-subhead';
  hhead.textContent = 'Helpers — free hours left';
  helpHelpersEl.append(hhead);
  const list = document.createElement('div');
  list.className = 'helper-list';
  for (const h of r.helpers) {
    const row = document.createElement('div');
    row.className = 'helper-row';
    const name = document.createElement('strong');
    name.textContent = h.name;
    const meta = document.createElement('span');
    meta.className = 'muted';
    const helpState = h.helpedToday >= rules.help.helpsPerDay ? 'helped today' : 'free to help';
    meta.textContent = `${h.freeHoursLeft.toFixed(2)} h free · ${helpState}${h.busy ? ' · busy' : ''}`;
    row.append(name, meta);
    list.append(row);
  }
  helpHelpersEl.append(list);
  renderHelpControls();
  renderAskDetail();
}

// ---- caravans --------------------------------------------------------------
function townName(id) {
  const t = (state.towns || []).find((x) => x.id === id);
  return t ? t.name : id;
}

function hasOpenHelpAsk(c) {
  if (c.help && (c.help.pendingAskId || c.help.activeAskId)) return true;
  return state.help.asks.some((a) => (a.status === 'pending' || a.status === 'accepted') && (a.askerId === c.id || a.helperId === c.id));
}

function caravanStatusLabel(status) {
  if (status === 'travelling') return 'on the road';
  if (status === 'returning') return 'turning back';
  if (status === 'arrived') return 'arrived';
  if (status === 'returned') return 'returned home';
  return status;
}

function renderCaravanForm() {
  const towns = state.towns || [];
  if (!towns.length) return;
  const townSig = towns.map((t) => `${t.id}:${t.name}:${t.color}`).join(',');
  if (townSig !== caravanTownSig) {
    caravanTownSig = townSig;
    const prevFrom = caravanFrom.value;
    caravanFrom.textContent = '';
    for (const t of towns) {
      const opt = document.createElement('option');
      opt.value = t.id;
      opt.textContent = t.name;
      caravanFrom.append(opt);
    }
    if ([...caravanFrom.options].some((o) => o.value === prevFrom)) caravanFrom.value = prevFrom;
    else caravanFrom.value = towns[0].id;
    caravanDestSig = '';
  }
  const fromId = caravanFrom.value || towns[0].id;
  const destSig = `${fromId}|${townSig}`;
  const destOptions = towns.filter((t) => t.id !== fromId && roadBetweenTowns(rules, fromId, t.id));
  if (destSig !== caravanDestSig) {
    caravanDestSig = destSig;
    const prevDest = caravanDest.value;
    caravanDest.textContent = '';
    for (const t of destOptions) {
      const opt = document.createElement('option');
      opt.value = t.id;
      opt.textContent = t.name;
      caravanDest.append(opt);
    }
    if ([...caravanDest.options].some((o) => o.value === prevDest)) caravanDest.value = prevDest;
    else if (destOptions.length) caravanDest.value = destOptions[0].id;
  }
  const destId = caravanDest.value;
  const members = state.citizens.filter((c) => c.townId === fromId);
  const memberSig = `${fromId}|${members.map((c) => `${c.id}:${c.onRoad ? 1 : 0}:${hasOpenHelpAsk(c) ? 1 : 0}`).join(',')}`;
  if (memberSig !== caravanMemberSig) {
    caravanMemberSig = memberSig;
    clearInvalidCaravanMembers();
    caravanMembersEl.textContent = '';
    if (!members.length) {
      const p = document.createElement('p');
      p.className = 'muted voice-empty';
      p.textContent = `No citizens in ${townName(fromId)}.`;
      caravanMembersEl.append(p);
    }
    for (const c of members) {
      const open = hasOpenHelpAsk(c);
      const blocked = c.onRoad || open;
      const label = document.createElement('label');
      label.className = `member-pick${blocked ? ' disabled' : ''}`;
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.value = c.id;
      box.disabled = blocked;
      box.checked = !blocked && caravanMemberIds.has(c.id);
      box.addEventListener('change', () => {
        if (box.checked) caravanMemberIds.add(c.id);
        else caravanMemberIds.delete(c.id);
      });
      const span = document.createElement('span');
      span.textContent = `${c.name}${c.onRoad ? ' (on road)' : open ? ' (open help ask)' : ''}`;
      label.append(box, span);
      caravanMembersEl.append(label);
    }
  }
  const road = destId ? roadBetweenTowns(rules, fromId, destId) : null;
  if (!road) {
    caravanRouteNote.textContent = destOptions.length ? 'Pick a destination with a road.' : `No road from ${townName(fromId)}.`;
  } else {
    const ticks = roadTravelTicks(road, rules);
    caravanRouteNote.textContent = `Road length ${road.length} units · travel time ${(ticks / 600).toFixed(2)} h · expected arrival ${stampTick(state.tick + ticks)}`;
  }
}

function clearInvalidCaravanMembers() {
  for (const id of [...caravanMemberIds]) {
    const c = citizenById(id);
    if (!c || c.townId !== caravanFrom.value || c.onRoad || hasOpenHelpAsk(c)) caravanMemberIds.delete(id);
  }
}

function renderCaravans() {
  const towns = state.towns || [];
  caravanTownsEl.textContent = '';
  const townHead = document.createElement('div');
  townHead.className = 'help-subhead';
  townHead.textContent = 'Town stock';
  caravanTownsEl.append(townHead);
  for (const town of towns) {
    const row = document.createElement('div');
    row.className = 'town-stock-row';
    const dot = document.createElement('span');
    dot.className = 'town-dot';
    dot.style.background = town.color;
    const name = document.createElement('strong');
    name.textContent = town.name;
    const stock = document.createElement('span');
    stock.className = 'muted';
    stock.textContent = `food ${town.stock.food} · water ${town.stock.water} · goods ${town.stock.goods}`;
    row.append(dot, name, stock);
    caravanTownsEl.append(row);
  }
  if (caravanFormOpen) renderCaravanForm();

  const lines = travelLog(state);
  caravanListEl.textContent = '';
  const carHead = document.createElement('div');
  carHead.className = 'help-subhead';
  carHead.textContent = `Caravans (${lines.length})`;
  caravanListEl.append(carHead);
  if (!lines.length) {
    const p = document.createElement('p');
    p.className = 'muted voice-empty';
    p.textContent = 'No caravans sent yet. Use Send caravan to pick members, supplies and a destination.';
    caravanListEl.append(p);
  } else {
    const list = document.createElement('div');
    list.className = 'caravan-list';
    for (const line of lines.slice().reverse()) {
      const row = document.createElement('div');
      row.className = `caravan-row status-${line.status}`;
      const head = document.createElement('div');
      head.className = 'caravan-head';
      const title = document.createElement('strong');
      title.textContent = `${line.label} · ${caravanStatusLabel(line.status)}`;
      const route = document.createElement('span');
      route.className = 'caravan-route';
      route.textContent = `${line.origin} → ${line.destination}`;
      head.append(title, route);
      const membersEl = document.createElement('div');
      membersEl.className = 'muted';
      membersEl.textContent = `Members: ${line.members}`;
      const cargoEl = document.createElement('div');
      cargoEl.className = 'muted';
      cargoEl.textContent = `Carries: food ${line.supplies.food}, water ${line.supplies.water}, goods ${line.supplies.goods}`;
      const timesEl = document.createElement('div');
      timesEl.className = 'muted';
      timesEl.textContent = `Left ${line.departText} · Expected ${line.expectedText} · Real ${line.realText}`;
      const eventEl = document.createElement('div');
      eventEl.className = 'caravan-event';
      eventEl.textContent = line.lastEvent || 'on the way';
      row.append(head, membersEl, cargoEl, timesEl, eventEl);
      list.append(row);
    }
    caravanListEl.append(list);
  }

  const logSigNow = lines.map((l) => `${l.id}|${l.status}|${l.realText}|${l.supplies.food}|${l.supplies.water}|${l.supplies.goods}|${l.eventText}`).join('~');
  if (logSigNow !== caravanLogSig) {
    caravanLogSig = logSigNow;
    travelLogEl.textContent = '';
    if (!lines.length) {
      const li = document.createElement('li');
      li.className = 'muted travel-log-empty';
      li.textContent = 'No caravan journeys yet.';
      travelLogEl.append(li);
    } else {
      for (const line of lines) {
        const li = document.createElement('li');
        li.className = line.status === 'travelling' ? 'on-road' : line.status === 'arrived' ? 'arrived' : line.status === 'returned' || line.status === 'returning' ? 'turned' : '';
        li.textContent = line.line;
        travelLogEl.append(li);
      }
    }
  }
}

function closeCaravanForm() {
  caravanFormOpen = false;
  caravanForm.hidden = true;
  caravanToggle.setAttribute('aria-expanded', 'false');
  caravanToggle.textContent = 'Send caravan';
}
caravanToggle.addEventListener('click', () => {
  if (caravanFormOpen) { closeCaravanForm(); return; }
  caravanFormOpen = true;
  caravanForm.hidden = false;
  caravanToggle.setAttribute('aria-expanded', 'true');
  caravanToggle.textContent = 'Close send form';
  caravanTownSig = '';
  caravanDestSig = '';
  caravanMemberSig = '';
  renderCaravans();
});
caravanCancel.addEventListener('click', closeCaravanForm);
caravanFrom.addEventListener('change', () => {
  caravanMemberIds = new Set();
  caravanMemberSig = '';
  caravanDestSig = '';
  renderCaravans();
});
caravanDest.addEventListener('change', () => { renderCaravans(); });
caravanForm.addEventListener('submit', (ev) => {
  ev.preventDefault();
  const fromId = caravanFrom.value;
  const memberIds = [...caravanMemberIds].filter((id) => {
    const c = citizenById(id);
    return c && c.townId === fromId && !c.onRoad;
  });
  const res = sendCaravan(state, {
    originTownId: fromId,
    destTownId: caravanDest.value,
    memberIds,
    food: Number(caravanFood.value),
    water: Number(caravanWater.value),
    goods: Number(caravanGoods.value),
  });
  if (!res.ok) {
    caravanFeedback.textContent = res.reason;
  } else {
    const label = `Caravan ${String(res.caravan.id).replace('caravan_', '')}`;
    caravanFeedback.textContent = `${label} left ${townName(res.caravan.originTownId)} for ${townName(res.caravan.destTownId)}. Expected arrival ${stampTick(res.caravan.expectedArrivalTick)}.`;
    caravanMemberIds = new Set();
    caravanMemberSig = '';
  }
  renderCaravans();
  renderLog();
  renderDetail();
  renderStatus();
});

let logSig = '';
function renderLog() {
  const events = state.events;
  const slice = events.slice(-40).reverse();
  const sig = slice.map((e) => `${e.tick}|${e.type || ''}|${e.askId || ''}|${e.text || ''}`).join('~');
  if (sig === logSig) return;
  logSig = sig;
  logEl.textContent = '';
  for (const ev of slice) {
    const li = document.createElement('li');
    li.className = ev.type || '';
    if (ev.askId) {
      li.classList.add('log-ask');
      li.tabIndex = 0;
      li.setAttribute('role', 'button');
      li.setAttribute('aria-label', `Open help ask: ${ev.text}`);
      li.addEventListener('click', () => openAskDetail(ev.askId));
      li.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openAskDetail(ev.askId); }
      });
    }
    const time = document.createElement('time');
    time.textContent = timeAtTick(ev.tick);
    const text = document.createElement('span');
    text.textContent = ev.text;
    li.append(time, text);
    logEl.append(li);
  }
}
function trimEvents() {
  if (state.events.length > 400) state.events.splice(0, state.events.length - 200);
}

// ---- main loop -------------------------------------------------------------
let last = performance.now();
let acc = 0;
function frame(now) {
  const dt = Math.min(0.25, Math.max(0, (now - last) / 1000));
  last = now;
  if (!paused) {
    acc += dt * TICK_HZ * speed;
    const whole = Math.floor(acc);
    acc -= whole;
    if (whole > 0) {
      stepTown(state, whole);
      trimEvents();
    }
  }
  draw(now);
  if (now - lastUi > 120) {
    lastUi = now;
    renderStatus();
    renderLog();
    renderDetail();
    renderVoices();
    renderBellBoard();
    renderHelp();
    renderCaravans();
    // keep chip labels fresh without rebuilding each frame
    if (chipsEl.children.length !== state.citizens.length) renderChips();
    else {
      let i = 0;
      for (const c of state.citizens) {
        const chip = chipsEl.children[i++];
        const dot = chip.firstChild;
        if (dot) dot.style.background = moodColor(c.mood);
        if (chip.classList.contains('selected') !== (c.id === selectedId)) {
          renderChips();
          break;
        }
      }
    }
  }
  requestAnimationFrame(frame);
}

renderChips();
renderStatus();
renderLog();
renderDetail();
buildVoiceResets();
renderVoices();
renderBellBoard();
renderHelp();
renderCaravans();
requestAnimationFrame(frame);

// expose a tiny hook so the page can be checked by a test harness
window.__belfry = {
  get state() { return state; }, rules, get speed() { return speed; }, get paused() { return paused; },
  dayOf, clockOf, seasonOf, voiceReadout, resetCaution, setTownCautionToZero, playYip,
  oddJobberSlots, sendHelpAsk, answerHelpAsk, helpReadout, helpAskBlockReason, helpHelpersFor,
  sendCaravan, updateCaravans, travelLog, roadTravelTicks, roadBetweenTowns, stampTick,
  saveTown, loadTown,
};
