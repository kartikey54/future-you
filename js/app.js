// Future You: the app. Screens are driven by one state machine (flow.js); this file wires the
// camera, pose tracking, music, scoring and the stage together.
import { ROUTINES, MOVES, buildTimeline, timelineAt, coachSpecAt, seatedSpec, routineSeconds, movePose, resolveMoveId } from './routines.js';
import { dirsFromSpec, dirsFromLandmarks, enhanceDirs, DirSmoother, blendDirs, MP, BODY, v } from './skeleton.js';
import { ScoreKeeper, LagMatcher, moveWeights } from './score.js';
import * as progress from './progress.js';
import { Music } from './music.js';
import { createAvatar } from './avatar.js';
import { Flow } from './flow.js';
import * as cam from './camera.js';
import { Presence, PrimaryPicker, STATUS_TEXT } from './presence.js';
import { Strip, pictoURL } from './pictos.js';

const $ = (id) => document.getElementById(id);
const DEBUG = new URLSearchParams(location.search).has('debug');
const store = {
  get(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } },
};
const FLOOR_Y = -(BODY.thigh + BODY.shin) - 0.055;
const isPhone = () => matchMedia('(max-width: 600px) and (orientation: portrait)').matches;
const coarse = () => matchMedia('(pointer: coarse)').matches;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fmtLeft = (s) => { s = Math.max(0, Math.ceil(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} left`; };

// ---------------- settings and memory ----------------
const systemReduced = matchMedia('(prefers-reduced-motion: reduce)');
const DEFAULTS = { captions: true, voice: true, reducedChoice: null, volume: 0.8, shy: false, guide: true, build: 'classic', tint: null, routine: 'taster', comfort: 'standing', openOnLaunch: false, autoAsked: false, fixedPace: false };
function loadSettings() {
  let s = store.get('fy.settings', null);
  if (!s) {
    const old = store.get('futureyou.settings.v1', {}) || {};
    s = { ...old, comfort: old.seated ? 'seated' : old.lowImpact ? 'low' : 'standing', volume: old.music === false ? 0 : old.volume };
  }
  return { ...DEFAULTS, ...Object.fromEntries(Object.entries(s).filter(([k, v]) => k in DEFAULTS && v !== undefined)) };
}
const settings = loadSettings();
const S = {
  get seated() { return settings.comfort === 'seated'; },
  get low() { return settings.comfort === 'low'; },
  get reduced() { return settings.reducedChoice ?? systemReduced.matches; },
};
let prog = progress.load();
const tips = store.get('fy.tips', {});
const tip = (k) => { if (tips[k]) return false; tips[k] = Date.now(); store.set('fy.tips', tips); return true; };

// ---------------- app state ----------------
const app = {
  camera: false, stream: null, camInfo: null,
  tracker: null, trackerLoading: null,
  timeline: null, routine: null,
  keeper: new ScoreKeeper(), matcher: new LagMatcher(), smoother: new DirSmoother(1.2, 0.5),
  presenceState: new Presence(), picker: new PrimaryPicker(),
  userDirs: null, lastSeen: -1e9, presence: 0, lastRes: null,
  watch: false, practice: false,
  lastBeat: -99, lastSeg: -1, idleBeat: -1,
  countEnd: 0, countDigits: 4, scoreFrom: 0,
  stats: { poseFrames: 0, frames: 0, fps: 0, detectMs: 0, delegate: null, lastSim: null, numPoses: 2 },
  syncHist: [], phraseSims: [], segSims: [], segAvgs: [], fireRun: 0, goldCount: 0, gradedBeats: 0,
  easier: false, armsOnly: false, lowRun: 0, helpGhost: false,
  last: null,
};
const music = new Music();
music.volume = Number.isFinite(settings.volume) ? settings.volume : 0.8;
app.music = music;
const flow = new Flow(onScreen);
app.flow = flow;
Object.defineProperty(app, 'mode', { get: () => flow.screen });
window.__fyd = app; // read-only hooks for automated tests

let view; // Future You
let strip;
let introTl = buildTimeline(ROUTINES[0]);

// ---------------- small UI helpers ----------------
let toastTimer = 0;
function toast(msg, ms = 3000) {
  const t = $('toast');
  t.textContent = msg; t.hidden = false;
  t.style.animation = 'none'; void t.offsetWidth; t.style.animation = '';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), ms);
}
let liveAt = 0;
function announce(text, force = false) {
  const now = performance.now();
  if (!force && now - liveAt < 2000) return;
  liveAt = now;
  $('live').textContent = text;
}
function setSeg(el, value, attr) {
  let on = null;
  el.querySelectorAll('button[role=radio]').forEach((b) => {
    const sel = b.dataset[attr] === value;
    b.setAttribute('aria-checked', String(sel));
    b.tabIndex = sel ? 0 : -1;
    if (sel) on = b;
  });
  const th = el.querySelector('.thumb');
  if (th && on) {
    requestAnimationFrame(() => { th.style.width = `${on.offsetWidth}px`; th.style.transform = `translateX(${on.offsetLeft - 4}px)`; });
  }
}
function bindSeg(el, attr, onPick) {
  el.addEventListener('click', (e) => { const b = e.target.closest('button[role=radio]'); if (b) onPick(b.dataset[attr]); });
  el.addEventListener('keydown', (e) => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault();
    const bs = [...el.querySelectorAll('button[role=radio]')];
    const i = bs.findIndex((b) => b.getAttribute('aria-checked') === 'true');
    const n = bs[(i + (e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 1) + bs.length) % bs.length];
    onPick(n.dataset[attr]); n.focus();
  });
}

// sheets: one at a time, focus trapped, Esc closes, focus returns to the opener
let openSheet = null, sheetOpener = null;
function showSheet(id, { modal = true } = {}) {
  if (openSheet && openSheet !== id) hideSheet(openSheet, false);
  sheetOpener = document.activeElement;
  $(id).hidden = false;
  openSheet = id;
  $('scrim').hidden = !modal;
  const h = $(id).querySelector('h2');
  setTimeout(() => (h ? h.focus({ preventScroll: true }) : null), 30);
}
function hideSheet(id, restore = true) {
  if (!$(id) || $(id).hidden) return;
  $(id).hidden = true;
  if (openSheet === id) openSheet = null;
  $('scrim').hidden = true;
  if (restore && sheetOpener?.isConnected && sheetOpener.offsetParent !== null) sheetOpener.focus({ preventScroll: true });
}
function trapFocus(e) {
  if (!openSheet || e.key !== 'Tab') return;
  const box = $(openSheet);
  const f = [...box.querySelectorAll('button, input, a[href], [tabindex="0"]')].filter((x) => !x.disabled && x.offsetParent !== null);
  if (!f.length) return;
  const first = f[0], last = f[f.length - 1];
  if (!box.contains(document.activeElement)) { e.preventDefault(); first.focus(); return; }
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
}

// ---------------- voice and captions ----------------
let localVoice;
let lastSayAt = 0;
function pickVoice() {
  if (!('speechSynthesis' in window)) return null;
  const vs = speechSynthesis.getVoices().filter((x) => x.localService);
  const lang = (navigator.language || 'en').slice(0, 2);
  return vs.find((x) => x.lang.startsWith(lang) && x.default) || vs.find((x) => x.lang.startsWith(lang)) || vs.find((x) => x.lang.startsWith('en')) || null;
}
if ('speechSynthesis' in window) speechSynthesis.addEventListener?.('voiceschanged', () => { localVoice = pickVoice(); });
function primeSpeech() { try { if ('speechSynthesis' in window) { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; speechSynthesis.speak(u); } } catch { /* ignore */ } }
let capTimer = 0;
function say(text, { force = false, caption = true } = {}) {
  const now = performance.now();
  const spb = app.timeline ? 60000 / app.timeline.bpm : 1000;
  if (!force && now - lastSayAt < spb * 2) return;
  lastSayAt = now;
  announce(text, true);
  if (caption && settings.captions) {
    const c = $('caption'); c.textContent = text; c.classList.add('on');
    clearTimeout(capTimer); capTimer = setTimeout(() => c.classList.remove('on'), 1800);
  }
  if (!settings.voice || !('speechSynthesis' in window)) return;
  if (localVoice === undefined) localVoice = pickVoice();
  if (!localVoice) return; // on-device voices only
  try {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.voice = localVoice; u.rate = 1.08; u.pitch = 1.05; u.volume = 0.9;
    if (music.playing) { music.duck(0.7, 0.15); u.onend = () => { if (flow.is('play', 'countin')) music.duck(1, 0.3); }; }
    speechSynthesis.speak(u);
  } catch { /* captions still show */ }
}

// ---------------- settings ----------------
function applySettings() {
  document.body.classList.toggle('no-captions', !settings.captions);
  document.body.classList.toggle('reduced', S.reduced);
  document.body.classList.toggle('shy', settings.shy);
  view.setReducedMotion(S.reduced);
  view.setSeated(S.seated);
  view.setBuild(settings.build);
  view.setRimTint(settings.tint);
  music.setVolume(settings.volume);
  $('s-volume').value = settings.volume; $('p-volume').value = settings.volume;
  $('s-voice').checked = settings.voice; $('p-voice').setAttribute('aria-pressed', String(settings.voice));
  $('s-captions').checked = settings.captions; $('p-captions').setAttribute('aria-pressed', String(settings.captions));
  $('s-shy').checked = settings.shy;
  $('s-guide').checked = settings.guide;
  $('comfort-now').textContent = { standing: 'Standing moves', low: 'Low impact moves', seated: 'Seated moves' }[settings.comfort] || 'Standing moves';
  $('s-launch').checked = settings.openOnLaunch;
  $('s-fixed').checked = settings.fixedPace;
  setSeg($('s-reduced'), settings.reducedChoice == null ? 'system' : settings.reducedChoice ? 'on' : 'off', 'rm');
  setSeg($('comfort'), settings.comfort, 'comfort');
  setSeg($('build'), settings.build, 'build');
  document.querySelectorAll('#tiles .tile').forEach((t) => { const on = t.dataset.id === settings.routine; t.setAttribute('aria-checked', String(on)); t.tabIndex = on ? 0 : -1; });
  store.set('fy.settings', settings);
  updateLevelChip();
}
systemReduced.addEventListener?.('change', () => applySettings());

function levelNow() { return progress.levelFor(prog.days.length); }
function updateLevelChip() {
  const days = prog.days.length;
  const L = levelNow(), nx = progress.nextLevel(days);
  $('lvl-chip').hidden = prog.sessions === 0;
  $('lvl-day').textContent = `Day ${Math.max(1, days)}`;
  const today = prog.days.includes(progress.dayKey(new Date()));
  const share = nx ? (days - L.days) / (nx.days - L.days) : 1;
  $('lvl-arc').style.strokeDashoffset = String(100 - Math.round((today ? 1 : Math.max(0.04, share)) * 100));
  $('lvl-chip').setAttribute('aria-label', `Progress. ${L.title}, ${days} day${days === 1 ? '' : 's'} danced`);
}

// ---------------- stage framing ----------------
function frameStage() {
  const phone = isPhone();
  const sc = flow.screen;
  let f;
  if (sc === 'home') {
    if (phone) {
      // Future You fills the space between the top bar and the content
      const box = !$('home-back').hidden ? $('home-back') : $('home-first');
      const top = box.getBoundingClientRect().top || innerHeight * 0.45;
      // 24 px of air between Future You's feet (and floor ring) and the headline
      const a0 = 60, a1 = Math.max(a0 + 120, top - 30);
      f = { x: 0.5, y: (a0 + a1) / 2 / innerHeight, h: Math.max(0.2, ((a1 - a0) / innerHeight) * 0.94), top: 1.42 };
    } else f = { x: 0.68, y: 0.54, h: 0.76, top: 1.42 };
  } else if (sc === 'results' || sc === 'progress') {
    const sheetW = Math.min(sc === 'results' ? $('results').offsetWidth || 420 : 420, innerWidth);
    if (phone) {
      // fit Future You between the top bar (or the level up title) and the sheet
      const box = $(sc);
      const r = !box.hidden ? box.getBoundingClientRect() : null;
      const bottom = r && r.top > innerHeight * 0.3 ? r.top - 8 : innerHeight * 0.58;
      const a0 = 56 + ($('levelup').classList.contains('on') ? 130 : 8);
      f = { x: 0.5, y: (a0 + bottom) / 2 / innerHeight, h: Math.max(0.16, ((bottom - a0) / innerHeight) * 0.92), top: 1.42 };
    } else f = { x: (innerWidth - sheetW) / 2 / innerWidth, y: 0.6, h: 0.6, top: 1.42 };
  } else {
    // keep the dancer under the move title band and above the move strip
    const r = $('future').getBoundingClientRect();
    const css = getComputedStyle(document.documentElement);
    const top = parseFloat(css.getPropertyValue('--top')) || 64;
    const hud = parseFloat(css.getPropertyValue('--hud')) || 136;
    const stripH = sc === 'setup' ? 0 : parseFloat(css.getPropertyValue('--strip')) || 132;
    const base = Math.max(r.top, top);
    // setup: the instruction sits at the top of this half, Future You stands under it
    const sh = $('setup-hud').getBoundingClientRect();
    const setupHud = sh.height ? Math.max(16, sh.bottom - base + 8) : 16;
    const a0 = base + (sc === 'setup' ? setupHud : r.top >= top ? hud - 8 : hud);
    const a1 = innerHeight - stripH - 10;
    const y = ((a0 + a1) / 2 - r.top) / Math.max(1, r.height);
    const h = Math.max(0.2, ((a1 - a0) / Math.max(1, r.height)) * 0.96);
    // while dancing, frame from the floor to just over the head, so Future You fills its pane
    // (raised hands may brush the title band); setup keeps room for the raised hand it shows
    // on wide screens Future You stands a little right of centre, clear of the title and sync row
    f = { x: phone || sc === 'setup' ? 0.5 : 0.6, y, h, top: sc === 'setup' ? 1.42 : 0.98 };
  }
  view.setFocus(f);
}

// ---------------- screens ----------------
function onScreen(to, from) {
  document.body.dataset.cam = app.camera ? 'on' : 'off';
  // sheets belong to screens
  for (const [id, screens] of [['primer', ['primer']], ['pause', ['paused', 'away', 'camlost']], ['results', ['results']], ['progress', ['progress']], ['camerr', ['camera-error']]]) {
    const want = screens.includes(to) && !(id === 'results' && app.revealing);
    if (want && $(id).hidden) showSheet(id, { modal: id !== 'results' && id !== 'progress' });
    else if (!want && !$(id).hidden) hideSheet(id, false);
  }
  if (to !== 'setup' && to !== 'camlost') closeCamPop();
  $('home').hidden = false;
  view.setSpotWide(to === 'results' || to === 'progress');
  if (to !== 'results') { view.setToday(0, false); $('levelup').classList.remove('on'); }
  if (to === 'home') enterHome();
  if (to === 'progress') renderProgress();
  if (to === 'setup') enterSetup();
  if (['home', 'progress', 'results'].includes(to)) $('btn-pause').setAttribute('aria-label', 'Pause');
  view.setGhost('off'); // exactly one body to follow: Future You
  if (to !== 'results') { $('floor-label').classList.remove('on'); $('floor-label').style.opacity = ''; app.todayLabel = false; }
  frameStage();
}

// ---------------- home ----------------
const TILE = {
  taster: { name: 'Taster', word: 'Easy', move: 'stepTouch', energy: 1 },
  sunrise: { name: 'Sunrise Walk', word: 'Steady', move: 'reachUp', energy: 2 },
  neon: { name: 'Neon Groove', word: 'Higher energy', move: 'skyPunch', energy: 3 },
};
function buildTiles() {
  const box = $('tiles');
  const order = [...ROUTINES].sort((a, b) => routineSeconds(a) - routineSeconds(b));
  for (const r of order) {
    const mins = Math.max(1, Math.round(routineSeconds(r) / 60));
    const t = TILE[r.id] || { name: r.name, word: '', move: 'march', energy: 1 };
    const b = document.createElement('button');
    b.className = 'tile'; b.setAttribute('role', 'radio'); b.dataset.id = r.id;
    b.setAttribute('aria-label', `${t.name}, ${mins} minute${mins === 1 ? '' : 's'}, ${t.word}`);
    const bars = [1, 2, 3].map((i) => `<i class="${i <= t.energy ? 'on' : ''}"></i>`).join('');
    b.innerHTML = `<span class="tile-top"><img class="tile-pic" alt="" src="${pictoURL(t.move, { size: 96, color: '#F6F5FA' })}" /><span class="energy" title="Energy">${bars}</span></span><span class="big">${mins} min</span><span class="name">${t.name}</span><span class="word">${t.word}</span>`;
    b.addEventListener('click', () => pickRoutine(r.id, true));
    box.appendChild(b);
  }
  box.addEventListener('keydown', (e) => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault();
    const i = order.findIndex((r) => r.id === settings.routine);
    const n = order[(i + (e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 1) + order.length) % order.length];
    pickRoutine(n.id, true);
    box.querySelector(`[data-id="${n.id}"]`).focus();
  });
}
let previewTimer = 0;
function pickRoutine(id, preview) {
  settings.routine = id;
  introTl = buildTimeline(ROUTINES.find((r) => r.id === id) || ROUTINES[0], { lowImpact: S.low });
  applySettings();
  if (preview && flow.is('home')) {
    // a short taste of the music at 40%, Future You idles to it
    music.unlock().then(() => {
      if (!flow.is('home')) return;
      const r = ROUTINES.find((x) => x.id === id);
      music.start({ bpm: r.bpm, seed: r.seed, countIn: 0, totalBeats: 16 });
      music.duck(0.4, 0.1);
      app.previewing = { tl: { ...introTl, countIn: 0 } };
      clearTimeout(previewTimer);
      previewTimer = setTimeout(() => { app.previewing = null; }, (16 * 60000) / r.bpm);
    }).catch(() => {});
  }
}

function enterHome() {
  stopTimers();
  const returning = prog.sessions > 0;
  $('home-first').hidden = returning;
  $('home-back').hidden = !returning;
  introTl = buildTimeline(ROUTINES.find((r) => r.id === settings.routine) || ROUTINES[0], { lowImpact: S.low });
  view.setLevel(levelNow().level);
  if (returning) {
    const last = store.get('fy.last', null);
    const r = ROUTINES.find((x) => x.id === (last?.routine || settings.routine)) || ROUTINES[0];
    if (last?.comfort) settings.comfort = last.comfort;
    settings.routine = r.id;
    const today = prog.days.includes(progress.dayKey(new Date()));
    if (today) $('back-title').innerHTML = `Day ${prog.days.length} done.<span class="bt-sub">See you tomorrow.</span>`;
    else $('back-title').textContent = 'Welcome back.';
    renderLevelCard();
    const mins = Math.max(1, Math.round(routineSeconds(r) / 60));
    $('cont-1').textContent = today ? 'Go again' : 'Start';
    $('cont-2').textContent = `${(TILE[r.id] || r).name} · ${mins} min`;
    $('btn-continue').setAttribute('aria-label', `${$('cont-1').textContent}: ${$('cont-2').textContent}`);
    $('back-hint').textContent = app.camera ? 'Step back into view to start' : suggestion(r.id);
    $('auto-ask').hidden = settings.autoAsked || !cam.loadSaved()?.used;
    applySettings();
    maybeZeroClick();
  }
}

const shortTitle = (t) => t.replace(/ You$/, '');
function levelLine() {
  const days = prog.days.length, L = levelNow(), nx = progress.nextLevel(days);
  const share = nx ? (days - L.days) / (nx.days - L.days) : 1;
  const next = nx ? `Dance ${nx.days - days} more day${nx.days - days === 1 ? '' : 's'} to unlock ${shortTitle(nx.title)}` : 'Fully lit. Keep it going.';
  return { L, nx, share, next, days };
}
function renderLevelCard() {
  const { L, share, next } = levelLine();
  const st = progress.streak(prog.days);
  $('back-lvl').textContent = `Level ${L.level} · ${shortTitle(L.title)}`;
  $('back-streak').textContent = st > 1 ? `${st} day streak` : `${prog.days.length} day${prog.days.length === 1 ? '' : 's'} danced`;
  $('back-sub').textContent = next;
  requestAnimationFrame(() => ($('back-bar').style.width = `${Math.max(4, Math.round(share * 100))}%`));
}

function suggestion(id) {
  if (settings.fixedPace) return '';
  const b = store.get('fy.bestByDance', {})[id];
  if (!b) return '';
  if (b.highStreak >= 2 && id !== 'neon') return 'Ready for Neon Groove?';
  if (b.lowStreak >= 2 && !S.low && !S.seated) return 'Easier steps today';
  return '';
}

// zero click: a returning dancer with camera permission just steps back
async function maybeZeroClick() {
  const saved = cam.loadSaved();
  if (!saved?.used || !settings.autoAsked || !settings.openOnLaunch || app.camOffThisVisit || app.camera || app.zeroTried) return;
  if ((await cam.permissionState()) !== 'granted') return;
  app.zeroTried = true;
  try {
    await openCamera({ quiet: true });
  } catch { return; }
  if (!flow.is('home')) return;
  $('btn-camoff').hidden = false;
  $('back-hint').textContent = 'Step back into view to start';
}

// ---------------- camera ----------------
function camStatus(text) { app.camMsg = text; }
async function openCamera({ quiet = false, preferId = null } = {}) {
  if (app.camera && !preferId) return;
  const res = await cam.openBestCamera({ onStatus: camStatus, preferId });
  attachStream(res.stream, res);
  // a skipped camera is explained right on the camera chip, where the picker lives
  if (res.skipped.length) camNote(`Using ${cam.niceLabel(res.label)}. ${res.skipped.join(', ')} showed no picture.`);
  ensureTracker();
}

let camNoteTimer = 0;
function camNote(text, ms = 7000) {
  const n = $('cam-note');
  n.textContent = text; n.hidden = false;
  clearTimeout(camNoteTimer);
  camNoteTimer = setTimeout(() => (n.hidden = true), ms);
}
function attachStream(stream, info) {
  if (app.stream && app.stream !== stream) cam.stopStream(app.stream);
  app.stream = stream;
  app.camInfo = { deviceId: info.deviceId, label: info.label };
  const video = $('video');
  video.srcObject = stream;
  video.play().catch(() => {});
  app.camera = true;
  document.body.dataset.cam = 'on';
  $('cam-name').textContent = cam.niceLabel(info.label).slice(0, 22);
  app.camMsg = null; app.camDead = false;
  app.stopHealth?.();
  app.stopHealth = cam.watchHealth(video, { onDead: onCameraDead, onAlive: () => {} });
  app.presenceState.reset();
  app.picker.reset();
  frameStage();
}

function stopCamera() {
  app.stopHealth?.(); app.stopHealth = null;
  cam.stopStream(app.stream);
  app.stream = null;
  app.camera = false;
  document.body.dataset.cam = 'off';
  $('video').srcObject = null;
  const o = $('overlay'); o.getContext('2d').clearRect(0, 0, o.width, o.height);
  app.userDirs = null; app.lastRes = null;
  $('btn-camoff').hidden = true;
  frameStage();
}

async function ensureTracker({ silent = false } = {}) {
  if (app.tracker || app.trackerLoading) return app.trackerLoading;
  app.trackerLoading = (async () => {
    const { PoseTracker } = await import('./pose.js');
    const t = new PoseTracker();
    await t.init(() => {});
    app.tracker = t;
    app.stats.delegate = t.delegate; app.stats.trackerMode = t.mode;
    if (DEBUG) console.info('pose tracker', t.mode, t.delegate);
  })();
  try { await app.trackerLoading; } catch (e) {
    console.error('pose tracker failed', e);
    app.trackerLoading = null;
    if (!silent || flow.is('setup')) showCamError({ name: 'TrackingError' });
  }
  return app.trackerLoading;
}

function onCameraDead() {
  if (flow.is('play', 'countin', 'away')) {
    music.pause();
    flow.go('camlost');
    renderPause();
  } else if (flow.is('setup')) {
    app.camDead = true;
    openCamPop();
  }
}
const STATUS_TEXT_DEAD = 'This camera shows nothing';

// camera picker: popover on the chip, list in settings and in error sheets
async function renderCamList(box, { onPicked } = {}) {
  box.innerHTML = '';
  const list = await cam.listCameras();
  const cur = app.camInfo?.deviceId;
  if (!list.length) { box.innerHTML = '<p class="note">No camera found</p>'; return; }
  for (const d of list) {
    const b = document.createElement('button');
    b.className = 'cam-opt'; b.setAttribute('role', 'option');
    b.setAttribute('aria-selected', String(d.deviceId === cur));
    b.dataset.id = d.deviceId;
    b.innerHTML = `<span class="thumb"></span><span class="nm">${escapeHTML(d.name.slice(0, 40))}${d.dead ? '<small>No picture</small>' : ''}</span><svg class="ck" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>`;
    b.addEventListener('click', async () => { await switchCamera(d.deviceId); onPicked?.(); });
    box.appendChild(b);
  }
  // thumbnails one at a time, so only one extra camera is ever open
  if ((await cam.permissionState()) !== 'granted' && !app.camera) return;
  for (const b of box.querySelectorAll('.cam-opt')) {
    if (!box.isConnected || box.offsetParent === null) break;
    const id = b.dataset.id;
    const th = await cam.thumbnail(id, id === app.camInfo?.deviceId && app.camera ? $('video') : null);
    if (th.url) b.querySelector('.thumb').style.backgroundImage = `url(${th.url})`;
    if (!th.alive && !b.querySelector('small')) b.querySelector('.nm').insertAdjacentHTML('beforeend', '<small>No picture</small>');
  }
}
function escapeHTML(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

async function switchCamera(deviceId) {
  const video = $('video');
  video.classList.add('switching');
  await sleep(220);
  try {
    const stream = await cam.openDevice(deviceId);
    const t = stream.getVideoTracks()[0];
    const info = { deviceId: t.getSettings?.().deviceId || deviceId, label: t.label };
    cam.saveCam(info);
    attachStream(stream, info);
    ensureTracker();
    if (flow.is('camlost')) { closeCamPop(); resumeFromPause(); }
    else if (flow.is('camera-error')) { flow.go('setup'); }
  } catch (e) {
    console.warn('switch camera failed', e);
    toast('That camera is busy');
  } finally {
    setTimeout(() => video.classList.remove('switching'), 60);
  }
}
function openCamPop() {
  const pop = $('cam-pop');
  pop.hidden = false;
  $('cam-chip').setAttribute('aria-expanded', 'true');
  renderCamList(pop, { onPicked: closeCamPop }).then(() => pop.querySelector('[aria-selected=true], .cam-opt')?.focus());
}
function closeCamPop() { $('cam-pop').hidden = true; $('cam-chip').setAttribute('aria-expanded', 'false'); }

// errors: every state has a way out
function blockedSteps() {
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (ios) return ['Tap aA in the address bar.', 'Website Settings, Camera, Allow.', 'Press Try again.'];
  if (/Firefox\//.test(ua)) return ['Click the camera icon left of the address.', 'Remove the block.', 'Press Try again.'];
  if (/Safari\//.test(ua) && !/Chrome|Chromium|Edg\//.test(ua)) return ['Safari menu, Settings for This Website.', 'Camera: Allow.', 'Press Try again.'];
  return ['Click the camera icon in the address bar.', 'Choose Allow.', 'Press Try again.'];
}
function showCamError(e) {
  const name = e?.name || 'Error';
  console.warn('camera error', name, e?.message || '');
  const mac = /Mac/.test(navigator.platform || navigator.userAgent);
  let title = 'Camera is busy', line = '', steps = [], alt = 'Dance without camera', cams = false;
  if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'NotSupportedError') { title = 'Camera is blocked'; steps = blockedSteps(); }
  else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') { title = 'No camera found'; if (mac) line = 'Check System Settings, Privacy, Camera.'; }
  else if (name === 'NotReadableError' || name === 'TrackStartError') { title = 'Camera is busy'; line = 'Close other apps using it.' + (mac ? ' Check System Settings, Privacy, Camera.' : ''); alt = 'Pick another camera'; }
  else if (name === 'DeadCameraError') { title = 'This camera shows nothing'; cams = true; }
  else if (name === 'TrackingError') { title = "Tracking didn't start"; }
  else { title = 'Camera is busy'; line = 'Close other apps using it.'; }
  $('camerr-title').textContent = title;
  $('camerr-line').textContent = line;
  $('camerr-steps').innerHTML = steps.map((s) => `<li>${escapeHTML(s)}</li>`).join('');
  $('btn-camerr-alt').textContent = alt;
  $('btn-camerr-alt').dataset.alt = alt === 'Pick another camera' ? 'pick' : 'watch';
  $('camerr-cams').innerHTML = '';
  $('allow-hint').hidden = true;
  flow.go('camera-error');
  if (cams) renderCamList($('camerr-cams'));
}
cam.onPermissionChange((state) => {
  if (state === 'granted' && flow.is('camera-error') && /blocked/.test($('camerr-title').textContent)) startSetup();
});
cam.onDeviceChange(async () => {
  if (!app.camera) return;
  const list = await cam.listCameras();
  const cur = app.stream?.getVideoTracks()[0];
  if (cur && cur.readyState === 'ended' && flow.is('play', 'countin')) onCameraDead();
  else if (flow.is('setup') && list.length > 1) {
    const known = app.knownCams || new Set(list.map((d) => d.deviceId));
    const fresh = list.find((d) => !known.has(d.deviceId) && !d.dead);
    app.knownCams = new Set(list.map((d) => d.deviceId));
    if (fresh) newCameraChip(fresh);
  }
});
function newCameraChip(d) {
  const box = $('stage-chips');
  const b = document.createElement('button');
  b.className = 'chip'; b.textContent = 'New camera found · Use it';
  b.style.pointerEvents = 'auto';
  b.addEventListener('click', () => { switchCamera(d.deviceId); b.remove(); });
  box.appendChild(b);
  setTimeout(() => b.remove(), 8000);
}

// ---------------- start paths ----------------
async function startSetup() {
  primeSpeech();
  music.unlock().catch(() => {});
  if (app.camera) { flow.go('setup'); return; }
  const perm = await cam.permissionState();
  if ((perm === 'prompt' || perm === 'unknown') && !cam.loadSaved()) { flow.go('primer'); return; }
  await openCameraAndSetup(perm);
}
async function openCameraAndSetup(perm) {
  flow.go('setup');
  setStatus('Getting ready');
  if (perm === 'prompt') showAllowHint();
  try {
    await openCamera();
    $('allow-hint').hidden = true;
  } catch (e) {
    $('allow-hint').hidden = true;
    if (flow.is('setup', 'primer')) showCamError(e);
  }
}
function showAllowHint() {
  const h = $('allow-hint');
  const ua = navigator.userAgent;
  h.className = 'allow-hint';
  if (/iPhone|iPad|iPod/.test(ua)) h.classList.add('ios');
  else if (/Safari\//.test(ua) && !/Chrome|Chromium|Edg\//.test(ua)) h.classList.add('safari');
  h.hidden = false;
  setTimeout(() => (h.hidden = true), 12000);
}

function startWatch(reason) {
  primeSpeech();
  stopCamera();
  app.watch = true;
  if (reason) toast(reason);
  beginDance();
}

// ---------------- setup ----------------
function enterSetup() {
  app.setupAt = performance.now();
  app.watch = false;
  app.presenceState.reset();
  view.setLevel(levelNow().level);
  cam.listCameras().then((l) => { app.knownCams = new Set(l.map((d) => d.deviceId)); });
}
let statusText = '';
function setStatus(text, bad = false) {
  if (statusText === text) return;
  statusText = text;
  $('status-line').textContent = text;
  $('status').classList.toggle('bad', bad);
  announce(text);
}
let lightAt = 0, light = null;
const MARKS = ['head', 'lhand', 'rhand', 'hips', 'feet'];
const DIR_OF = { left: 'left', right: 'right', back: 'back', closer: 'closer' };
const DIR_PATH = {
  left: 'M5 12h14M13 6l6 6-6 6', right: 'M5 12h14M13 6l6 6-6 6',
  back: 'M9 4H4v5M15 20h5v-5M4 4l6 6M20 20l-6-6', closer: 'M4 9V4h5M20 15v5h-5M4 4l6 6M20 20l-6-6',
};
function setupTick(now) {
  const P = app.presenceState;
  const loading = !app.tracker || !app.camera;
  if (app.camera && now - lightAt > 500) { lightAt = now; light = cam.lightCheck($('video'), P.box ? { x0: 1 - P.box.x1, x1: 1 - P.box.x0, y0: P.box.y0, y1: P.box.y1 } : null); }
  if (loading) P.update(null, now, { seated: S.seated, loading: true });
  const st = P.status;
  const req = P.requiredMarkers(S.seated);
  let found = 0;
  for (const k of MARKS) {
    const on = !!P.markers[k]?.on && !loading;
    $(`m-${k}`).classList.toggle('on', on);
    if (on && req.includes(k)) found++;
  }
  $('found-n').textContent = loading ? (app.camera ? 'Loading tracking' : 'Waking camera') : `${found} of ${req.length} found`;
  const hud = $('setup-hud');
  const dir = !loading && !app.camDead ? DIR_OF[st] : null;
  if (hud.dataset.dir !== (dir || '')) {
    if (dir) { hud.dataset.dir = dir; hud.querySelector('.setup-arrow path').setAttribute('d', DIR_PATH[dir]); } else delete hud.dataset.dir;
  }
  if (app.camDead) setStatus(STATUS_TEXT_DEAD, true);
  else if (!app.camera && app.camMsg) setStatus(app.camMsg, true);
  else {
    const waitLong = loading && now - app.setupAt > 6000;
    setStatus(loading ? 'Getting ready' : (STATUS_TEXT[st] || STATUS_TEXT.loading), st === 'dark' || st === 'backlit');
    $('status-sub').textContent = waitLong ? 'First visit takes a few seconds' : st === 'ready' ? 'or hold still 3 s' : '';
    // the way out only shows when you are not found yet, so there is one choice at a time
    const wantOut = st !== 'ready' && now - app.setupAt > 8000;
    if ($('start-anyway').hidden === wantOut) $('start-anyway').hidden = !wantOut;
  }
  // once you are found, the headline asks for the gesture and the ring tracks it
  const raise = P.raiseSince != null ? Math.min(1, (now - P.raiseSince) / 500) : 0;
  const isReady = !loading && st === 'ready';
  if (hud.classList.contains('is-ready') !== isReady) { hud.classList.toggle('is-ready', isReady); requestAnimationFrame(frameStage); }
  $('ready-arc').style.strokeDashoffset = String(100 - (loading ? 0 : Math.max(P.ready, raise)) * 100);
  // never start while the camera picker or a sheet is open
  if (!loading && !app.camDead && !openSheet && $('cam-pop').hidden && (P.ready >= 1 || P.raised)) beginDance();
}

// ---------------- dance ----------------
function currentRoutine() { return ROUTINES.find((r) => r.id === settings.routine) || ROUTINES[0]; }

async function beginDance(routine = null) {
  if (app.starting || flow.is('countin', 'play')) return;
  app.starting = true;
  try {
    // the setup screen can start a practice routine instead of the chosen dance
    const r = routine || app.nextRoutine || currentRoutine();
    app.nextRoutine = null;
    app.routine = r;
    app.practice = r.id === 'practice';
    app.timeline = buildTimeline(r, { lowImpact: S.low });
    app.keeper.reset(); app.matcher.reset();
    Object.assign(app, { lastBeat: -99, lastSeg: -1, announced: -1, syncHist: [], phraseSims: [], phraseOff: [], fix: null, limbErr: null, segSims: [], segAvgs: [], fireRun: 0, goldCount: 0, gradedBeats: 0, easier: false, armsOnly: false, lowRun: 0, helpGhost: false, phraseGrades: [], awayAt: 0, said: {} });
    app.countEnd = (app.timeline.countIn * 60) / app.timeline.bpm;
    app.countDigits = 4;
    app.scoreFrom = app.countEnd;
    app.startedAt = performance.now();
    await music.unlock();
    music.start({ bpm: r.bpm, seed: r.seed, countIn: app.timeline.countIn, totalBeats: app.timeline.totalBeats });
    music.duck(1, 0.05);
    app.previewing = null;
    $('pi-dance').textContent = r.name;
    setFirstUp('First up', app.timeline.segs[0]);
    $('digit').textContent = '';
    $('move-name').textContent = ''; $('move-cap').textContent = '';
    $('sync').classList.add('warm');
    clearGrade();
    $('sync').classList.toggle('watch', app.watch || !app.camera);
    document.documentElement.style.setProperty('--sync', '0%');
    const best = store.get('fy.bestByDance', {})[r.id]?.bestSync;
    $('sync-best').hidden = !best || app.watch;
    if (best) $('sync-best').style.left = `${best}%`;
    view.setLevel(levelNow().level);
    flow.go('countin');
    announce(`First up, ${app.timeline.segs[0].move.name}`, true);
  } finally { app.starting = false; }
}

function setFirstUp(label, seg) {
  $('firstup-label').textContent = label;
  $('firstup').textContent = seg ? seg.move.name : '';
  if (seg) $('firstup-img').src = pictoURL(seg.moveId, { size: 64, seated: S.seated, color: seg.gold ? '#FFC24A' : '#F6F5FA' });
  else $('firstup-img').removeAttribute('src');
}

function stopTimers() { clearTimeout(app.revealTimer); clearTimeout(app.idleTimer); (app.revealTimers || []).forEach(clearTimeout); app.revealTimers = []; }

function tickClock(t, tl) {
  // the clock counts dance time only, so it holds still through the count-in
  const spb = 60 / tl.bpm;
  const dance = tl.totalBeats * spb;
  const into = Math.max(0, t - tl.countIn * spb);
  $('topline').style.width = `${Math.min(100, (into / dance) * 100)}%`;
  const left = fmtLeft(dance - into);
  if ($('pi-left').textContent !== left) $('pi-left').textContent = left;
}

function countinTick(t) {
  const tl = app.timeline, spb = 60 / tl.bpm;
  tickClock(t, tl);
  const left = Math.ceil((app.countEnd - t) / spb - 1e-6);
  if (left !== app.countLeft) {
    app.countLeft = left;
    const shown = left >= 1 && left <= app.countDigits ? String(left) : '';
    const d = $('digit');
    d.textContent = shown || (left > app.countDigits ? 'Ready' : '');
    d.classList.toggle('word', !shown);
    if (shown) {
      d.classList.remove('tick'); void d.offsetWidth; if (!S.reduced) d.classList.add('tick');
      const words = ['', 'One', 'Two', 'Three', 'Four'];
      if (localVoice === undefined) localVoice = pickVoice();
      if (settings.voice && localVoice) say(words[left], { force: true, caption: false });
      else music.blip(left === 1);
      if (left === 1 && !S.reduced) { const vg = document.querySelector('.vignette'); vg.classList.remove('flash'); void vg.offsetWidth; vg.classList.add('flash'); }
    }
    view.beat(left % 4 === 0 ? 1 : 0.6);
  }
  if (t >= app.countEnd - 0.02) {
    $('digit').textContent = '';
    flow.go('play');
    app.lastSeg = -1;
  }
}

function setMove(seg, next) {
  const name = $('move-name');
  name.textContent = seg.move.name;
  name.classList.toggle('gold', !!seg.gold);
  name.classList.remove('in'); void name.offsetWidth; if (!S.reduced) name.classList.add('in');
  $('move-cap').textContent = app.armsOnly ? 'Arms only, for now' : seg.move.cue;
  view.setGold(!!seg.gold);
  view.dolly();
  announce(seg.move.name, true);
}
const GRADE = [
  { min: 0.85, word: 'Perfect', tone: 'perfect' },
  { min: 0.7, word: 'Great', tone: 'great' },
  { min: 0.5, word: 'Good', tone: 'good' },
];
const KEEP = { min: 0, word: 'Keep going', tone: 'keep' };
const gradeOf = (sim) => GRADE.find((g) => sim >= g.min) || null;
const UP_ARROW = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V6M6 11l6-6 6 6"/></svg>';

/** The grade word sits inside the sync row, in its colour, and stays until the next phrase.
 * It pulses when it changes, with an up arrow only when it got better. */
function showGrade(g, gold) {
  const slot = $('grade-slot');
  let el = slot.firstElementChild;
  if (!el) { el = document.createElement('span'); slot.appendChild(el); }
  const prev = app.lastGrade;
  const rank = (x) => (x ? x.min : -1);
  const better = prev && rank(g) > rank(prev);
  const changed = !prev || prev.word !== g.word || !!app.lastGold !== !!gold;
  app.lastGrade = g; app.lastGold = gold;
  el.className = `grade ${g.tone}${gold ? ' gold' : ''}`;
  el.innerHTML = `${better ? UP_ARROW : ''}<span>${g.word}${gold ? ' · Gold' : ''}</span>`;
  if (changed && !S.reduced) { el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop'); }
  if (g.tone === 'perfect') view.pulseRim(0.4);
  const now = performance.now();
  if ((g.tone === 'perfect' || g.tone === 'great') && now - (app.gradeSaidAt || 0) > 4000) { app.gradeSaidAt = now; announce(g.word); }
}
function clearGrade() { $('grade-slot').innerHTML = ''; app.lastGrade = null; app.lastGold = false; }
function stageChip(text, ms = 3000, cls = '') {
  const c = document.createElement('div');
  c.className = `chip ${cls}`; c.textContent = text;
  $('stage-chips').appendChild(c);
  setTimeout(() => c.remove(), ms);
}

function playTick(t, now) {
  const tl = app.timeline, spb = 60 / tl.bpm;
  const at = timelineAt(tl, t);
  tickClock(t, tl);

  const beatAbs = Math.floor(t / spb);
  if (beatAbs !== app.lastBeat && at.phase === 'move') {
    app.lastBeat = beatAbs;
    view.beat(beatAbs % 4 === 0 ? 1 : 0.6);
    const inSeg = Math.floor(at.beatInSeg);
    const n = inSeg % 8;
    // voice: next move one beat before, halfway, last one
    const totalBeats = tl.totalBeats;
    if (at.next && Math.ceil(at.beatsLeft) === 1 && app.said.next !== at.segIndex) { app.said.next = at.segIndex; say(`Next, ${at.next.move.name}`); }
    if (!app.said.half && at.beat >= totalBeats / 2) { app.said.half = true; if (!at.next || at.beatsLeft > 2) say('Halfway'); }
    if (!app.said.last && at.segIndex === tl.segs.length - 1) { app.said.last = true; say('Last one'); }
    // phrase grade every 8 beats
    if (n === 0 && inSeg > 0) closePhrase(at);
  }

  if (at.phase === 'move' && at.segIndex !== app.lastSeg) {
    if (app.lastSeg >= 0) closeSegment(app.lastSeg);
    app.lastSeg = at.segIndex;
    app.armsOnly = false;
    setMove(at.seg, at.next);
  }

  // scoring
  let sim = null;
  if (at.phase === 'move' && !app.watch && t >= app.scoreFrom) {
    const seen = app.camera && now - app.lastSeen < 400 && app.userDirs;
    if (seen) {
      const w = { ...moveWeights(at.seg.move, S.seated) };
      if (app.armsOnly) for (const k of ['lThigh', 'lShin', 'rThigh', 'rShin']) w[k] = 0.1;
      sim = app.matcher.match(app.userDirs, (tt) => dirsFromSpec(coachSpecAt(tl, tt, { seated: S.seated })), t, { seated: S.seated, weights: w });
      app.stats.lastSim = sim;
      app.phraseSims.push(sim); app.segSims.push(sim);
      const coach = dirsFromSpec(coachSpecAt(tl, t - app.matcher.lag, { seated: S.seated }));
      app.limbErr = limbErrors(app.userDirs, coach, w);
      app.phraseOff.push(app.limbErr && app.limbErr.ang > OFF_ANG ? 1 : 0);
      app.syncHist.push([t, sim]);
    }
    const closed = app.keeper.push(at.beat, sim, at.seg.move.name);
    if (closed) app.gradedBeats++;
    while (app.syncHist.length && app.syncHist[0][0] < t - 4) app.syncHist.shift();
    updateSync();
    view.lock(sim == null ? null : rollingSync() / 100, { help: app.helpGhost });
    lostBeatCheck(t, spb);
  }
  drawOverlay(at, t);
  if (at.phase === 'done') {
    if (!app.endingAt) { app.endingAt = now; }
    if (now - app.endingAt > 1200) endSession({ finished: true });
  } else app.endingAt = 0;
}

function rollingSync() {
  if (!app.syncHist.length) return 50;
  return Math.round((app.syncHist.reduce((a, x) => a + x[1], 0) / app.syncHist.length) * 100);
}
let syncAriaAt = 0;
function updateSync() {
  const warm = app.gradedBeats < 8;
  $('sync').classList.toggle('warm', warm);
  if (warm) return;
  const v = rollingSync();
  document.documentElement.style.setProperty('--sync', `${v}%`);
  // the grade word appears as soon as the bar means something, then follows each phrase
  if (!app.lastGrade && !app.watch) showGrade(gradeOf(v / 100) || KEEP, false);
  const now = performance.now();
  if (now - syncAriaAt > 2000) { syncAriaAt = now; $('sync').setAttribute('aria-valuenow', String(v)); }
}

function closePhrase(at) {
  const sims = app.phraseSims; app.phraseSims = [];
  if (app.watch || sims.length < 5) return;
  const avg = sims.reduce((a, b) => a + b, 0) / sims.length;
  const offs = app.phraseOff; app.phraseOff = [];
  const offShare = offs.length ? offs.reduce((a, b) => a + b, 0) / offs.length : 0;
  let g = gradeOf(avg);
  // Great and Perfect only when the body actually made the shape, not only kept time
  if (g && g.min >= 0.7 && offShare > 0.3) g = GRADE[2];
  const gold = at.seg.gold && g && g.min >= 0.7;
  showGrade(g || KEEP, gold);
  if (gold) { app.goldCount++; music.chime(0.06); goldFlash(); }
  if (g && g.min >= 0.7) { app.fireRun++; if (app.fireRun === 3 && !app.saidFire) { app.saidFire = true; stageChip('On fire', 2000); view.pulseRim(0.3); } }
  else app.fireRun = 0;
}
let goldAt = 0;
function goldFlash() {
  const now = performance.now();
  if (S.reduced || now - goldAt < 2000) return;
  goldAt = now;
  const vg = document.querySelector('.vignette');
  vg.style.boxShadow = 'inset 0 0 120px rgba(255,194,74,.12)';
  setTimeout(() => (vg.style.boxShadow = ''), 300);
}

function closeSegment(idx) {
  if (app.watch) return;
  const sims = app.segSims; app.segSims = [];
  if (sims.length < 10) return;
  const avg = (sims.reduce((a, b) => a + b, 0) / sims.length) * 100;
  app.segAvgs.push({ idx, avg, moveId: app.timeline.segs[idx].moveId });
  // two moves in a row under 40: a tip, and the guide shows more
  const lastTwo = app.segAvgs.slice(-2);
  app.helpGhost = lastTwo.length === 2 && lastTwo.every((s) => s.avg < 40);
  if (app.helpGhost && !app.saidTip) { app.saidTip = true; say('Watch the arms'); }
  if (settings.fixedPace || app.practice) return;
  const last3 = app.segAvgs.slice(-3), last4 = app.segAvgs.slice(-4);
  if (!app.easier && !S.low && last3.length === 3 && last3.reduce((a, s) => a + s.avg, 0) / 3 < 45) setEasier(true, idx);
  else if (app.easier && last4.length === 4 && last4.every((s) => s.avg > 70)) setEasier(false, idx);
}
function setEasier(on, fromIdx) {
  app.easier = on;
  const tl = app.timeline;
  for (let i = fromIdx + 2; i < tl.segs.length; i++) {
    const s = tl.segs[i];
    s.moveId = resolveMoveId(s.baseId, { lowImpact: on || S.low });
    s.move = MOVES[s.moveId];
  }
  if (on) stageChip('Easier steps', 3000);
}
function lostBeatCheck(t, spb) {
  if (app.armsOnly || settings.fixedPace || S.seated) return;
  const win = app.syncHist.filter((x) => x[0] > t - 16 * spb);
  if (win.length > 60 && t - app.scoreFrom > 16 * spb) {
    const avg = win.reduce((a, x) => a + x[1], 0) / win.length;
    if (avg < 0.35) { app.armsOnly = true; $('move-cap').textContent = 'Arms only, for now'; }
  }
}

// On the camera picture: nothing but you, until one limb needs help. Then that limb lights up warm
// with a small arrow and a two-word cue. In setup, a dot on each body part that has been found.
// Same mirror and cover crop as the video.
const LIMBS = [['lUpper', MP.lSh, MP.lEl], ['lFore', MP.lEl, MP.lWr], ['rUpper', MP.rSh, MP.rEl], ['rFore', MP.rEl, MP.rWr], ['lThigh', MP.lHip, MP.lKn], ['lShin', MP.lKn, MP.lAn], ['rThigh', MP.rHip, MP.rKn], ['rShin', MP.rKn, MP.rAn]];
const LIMB_LM = Object.fromEntries(LIMBS.map(([k, a, b]) => [k, [a, b]]));
const MARK_LM = { head: [0], lhand: [MP.lWr], rhand: [MP.rWr], hips: [MP.lHip, MP.rHip], feet: [MP.lAn, MP.rAn] };
const WARM = '#FF9A4D';
const OFF_ANG = (40 * Math.PI) / 180;
const PART = { Upper: 'elbow', Fore: 'hand', Thigh: 'knee', Shin: 'foot' };
/** The limb furthest from the move, among the limbs that count for it. */
function limbErrors(user, coach, weights = {}) {
  if (!user || !coach) return null;
  let worst = null;
  for (const [k] of LIMBS) {
    if ((weights[k] ?? 1) < 0.3) continue;
    if (S.seated && /Thigh|Shin/.test(k)) continue;
    if (/Thigh|Shin/.test(k) && !user.legsKnown) continue;
    const ang = Math.acos(Math.max(-1, Math.min(1, v.dot(user[k], coach[k]))));
    if (!worst || ang > worst.ang) worst = { key: k, ang, user: user[k], coach: coach[k] };
  }
  return worst;
}
/** Maps a normalised video landmark to overlay pixels, matching object-fit: cover and the mirrored video. */
function videoMapper(c, video) {
  const w = c.width, h = c.height;
  const vw = video.videoWidth || 4, vh = video.videoHeight || 3;
  const s = Math.max(w / vw, h / vh);
  const dw = vw * s, dh = vh * s, ox = (w - dw) / 2, oy = (h - dh) / 2;
  return (p) => [w - (ox + p.x * dw), oy + p.y * dh, p.visibility ?? 1];
}
function drawOverlay(at, t) {
  const c = $('overlay'), video = $('video');
  const w = c.clientWidth, h = c.clientHeight;
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  const g = c.getContext('2d');
  g.clearRect(0, 0, w, h);
  const res = app.lastRes;
  if (!app.camera || !res || performance.now() - app.lastSeen > 500) return;
  const M = videoMapper(c, video);
  const P = (i) => M(res.image[i]);
  const sc = flow.screen;
  g.lineCap = 'round'; g.lineJoin = 'round';
  if (sc === 'setup') {
    for (const k of MARKS) {
      const on = !!app.presenceState.markers[k]?.on;
      for (const i of MARK_LM[k]) {
        const p = P(i);
        if (p[2] < 0.4) continue;
        if (on) { g.beginPath(); g.arc(p[0], p[1], 16, 0, Math.PI * 2); g.fillStyle = 'rgba(79,240,255,0.18)'; g.fill(); }
        g.beginPath(); g.arc(p[0], p[1], on ? 8 : 6, 0, Math.PI * 2);
        g.fillStyle = on ? '#4FF0FF' : 'rgba(5,5,10,0.55)'; g.fill();
        g.lineWidth = 2; g.strokeStyle = on ? '#4FF0FF' : 'rgba(255,255,255,0.85)'; g.stroke();
      }
    }
    return;
  }
  if (!settings.guide || !at || at.phase !== 'move' || app.watch || app.teaching || !app.limbErr) { app.fix = null; return; }
  const err = app.limbErr;
  const now = performance.now();
  // one limb at a time. Once shown, a hint holds for at least 600 ms before it can change or fade.
  let f = app.fix;
  const held = f && f.shownAt && now - f.shownAt < 600;
  if (!f || (!held && f.key !== err.key && (err.ang > f.ang + 0.18 || f.alpha < 0.05))) f = app.fix = { key: err.key, ang: err.ang, alpha: f && f.key === err.key ? f.alpha : 0, last: null, speed: 0, shownAt: 0 };
  if (f.key === err.key) { f.ang = err.ang; f.err = err; }
  const [ia, ib] = LIMB_LM[f.key];
  const p = P(ia), q = P(ib);
  // fast moves blur the outline away from the body, so a new hint waits while the limb flies
  if (f.last) { const d = Math.hypot(q[0] - f.last[0], q[1] - f.last[1]) / Math.max(1, now - f.lastAt) * 1000; f.speed = f.speed * 0.7 + d * 0.3; }
  f.last = [q[0], q[1]]; f.lastAt = now;
  const seenLimb = Math.min(p[2], q[2]) > 0.5;
  const off = f.ang > OFF_ANG && seenLimb;
  // a hint starts only while the limb is calm, then stays solid for at least 900 ms (longer while
  // the limb is still off), so it never flickers half-visible
  if (!f.shownAt && off && f.speed < Math.max(360, h * 0.5)) f.shownAt = now;
  const want = f.shownAt && seenLimb && (now - f.shownAt < 900 || off) ? 1 : 0;
  f.alpha += (want - f.alpha) * (want ? 0.5 : 0.3);
  if (!want && f.alpha < 0.05) f.shownAt = 0;
  if (f.alpha < 0.02 || !f.err) return;
  const s = Math.max(1, h / 700);
  const e = f.err;
  // where the end of the limb should be: from the same start joint, along Future You's direction
  const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
  let cx = e.coach[0], cy = -e.coach[1];
  const cl = Math.hypot(cx, cy) || 1; cx /= cl; cy /= cl;
  const T = [p[0] + cx * len, p[1] + cy * len];
  let ax = T[0] - q[0], ay = T[1] - q[1];
  const dist = Math.hypot(ax, ay) || 1; ax /= dist; ay /= dist;
  g.globalAlpha = f.alpha;
  // the limb: one solid warm stroke, the same colour as the arrow and the pill border
  g.strokeStyle = WARM; g.shadowColor = 'rgba(0,0,0,0.5)'; g.shadowBlur = 6 * s;
  g.lineWidth = 8 * s;
  g.beginPath(); g.moveTo(p[0], p[1]); g.lineTo(q[0], q[1]); g.stroke();
  g.shadowBlur = 0;
  // the target: a hollow ring where the hand (or elbow, knee, foot) should go
  g.lineWidth = 3 * s; g.setLineDash([5 * s, 5 * s]);
  g.beginPath(); g.arc(T[0], T[1], 14 * s, 0, Math.PI * 2); g.stroke(); g.setLineDash([]);
  // the arrow: from the end of the limb toward the target
  const reach = Math.max(18 * s, Math.min(dist - 18 * s, 70 * s));
  const x0 = q[0] + ax * 12 * s, y0 = q[1] + ay * 12 * s, x1 = q[0] + ax * reach, y1 = q[1] + ay * reach;
  g.lineWidth = 5 * s;
  g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
  const hx = -ay, hy = ax;
  g.beginPath(); g.moveTo(x1 + ax * 6 * s, y1 + ay * 6 * s); g.lineTo(x1 - ax * 8 * s + hx * 9 * s, y1 - ay * 8 * s + hy * 9 * s); g.lineTo(x1 - ax * 8 * s - hx * 9 * s, y1 - ay * 8 * s - hy * 9 * s); g.closePath();
  g.fillStyle = WARM; g.fill();
  // the cue in a solid dark pill, kept 16 px inside the camera pane
  if (settings.captions) {
    const mid = (P(MP.lSh)[0] + P(MP.rSh)[0]) / 2;
    const text = cueOnScreen(e.key, q, T, mid);
    g.font = `700 ${Math.round(16 * s)}px Archivo, system-ui, sans-serif`;
    const tw = g.measureText(text).width, ph = 34 * s, dot = 8 * s, pw = tw + 30 * s + dot;
    const out = q[0] >= mid ? 1 : -1;
    const inset = 16;
    // beside the limb on the outside; if the pane edge pushes it back over the limb, put it below
    const xs = [p[0], q[0], T[0]], ys = [p[1], q[1], T[1]];
    const bx0 = Math.min(...xs) - 18 * s, bx1 = Math.max(...xs) + 18 * s, by0 = Math.min(...ys) - 18 * s, by1 = Math.max(...ys) + 18 * s;
    let tx = out > 0 ? bx1 + 6 * s : bx0 - 6 * s - pw;
    let ty = (q[1] + T[1]) / 2 - ph / 2;
    const clampX = (x) => Math.max(inset, Math.min(w - pw - inset, x));
    const clampY = (y) => Math.max(inset + 40, Math.min(h - ph - inset - 56, y));
    tx = clampX(tx); ty = clampY(ty);
    if (tx < bx1 && tx + pw > bx0 && ty < by1 && ty + ph > by0) { tx = clampX((q[0] + T[0]) / 2 - pw / 2); ty = clampY(by1 + 8 * s); }
    g.globalAlpha = f.alpha;
    g.fillStyle = 'rgba(10,10,14,0.85)';
    g.beginPath(); g.roundRect?.(tx, ty, pw, ph, ph / 2); g.fill();
    g.lineWidth = 1; g.strokeStyle = WARM; g.stroke();
    g.beginPath(); g.arc(tx + 14 * s + dot / 2, ty + ph / 2, dot / 2, 0, Math.PI * 2); g.fillStyle = WARM; g.fill();
    g.fillStyle = '#FFFFFF'; g.textBaseline = 'middle';
    g.fillText(text, tx + 22 * s + dot, ty + ph / 2 + 1);
  }
  g.globalAlpha = 1;
}
/** The cue from what is drawn: up or down if the move is mostly vertical, else in (toward the
 * body's middle) or out. Screen terms, so the words always match the arrow. */
function cueOnScreen(key, q, T, mid) {
  const side = key[0] === 'l' ? 'Left' : 'Right';
  const part = PART[key.slice(1)];
  const dx = T[0] - q[0], dy = T[1] - q[1];
  let dir;
  if (Math.abs(dy) >= Math.abs(dx)) dir = dy < 0 ? 'higher' : 'lower';
  else dir = Math.abs(T[0] - mid) < Math.abs(q[0] - mid) ? 'in' : 'out';
  return `${side} ${part} ${dir}`;
}

// ---------------- pause, away, camera lost ----------------
function togglePause() {
  if (flow.is('play', 'countin')) {
    app.pausedFrom = flow.screen;
    music.pause();
    try { speechSynthesis?.cancel?.(); } catch { /* ignore */ }
    flow.go('paused');
    renderPause();
    announce('Paused.', true);
  } else if (flow.is('paused')) resumeFromPause();
}
function renderPause() {
  const sc = flow.screen;
  const tl = app.timeline;
  const total = tl ? (tl.totalBeats + tl.countIn) * 60 / tl.bpm : 0;
  $('pause-cams').innerHTML = '';
  $('pause-row').hidden = sc !== 'paused';
  $('btn-restart').hidden = sc !== 'paused';
  if (sc === 'paused') {
    $('pause-title').textContent = 'Paused';
    $('pause-sub').textContent = `${fmtLeft(total - music.now())} · ${app.routine?.name || ''}`;
    $('btn-resume').textContent = 'Keep dancing';
  } else if (sc === 'away') {
    $('pause-title').textContent = 'Come back in frame';
    $('pause-sub').textContent = '';
    $('btn-resume').textContent = 'Keep dancing';
  } else if (sc === 'camlost') {
    $('pause-title').textContent = 'Camera lost';
    $('pause-sub').textContent = 'Check the cable or close other apps using it.';
    $('btn-resume').textContent = 'Try again';
    delete $('btn-resume').dataset.cam;
    cam.listCameras().then((l) => {
      const other = l.find((d) => d.deviceId !== app.camInfo?.deviceId && !d.dead);
      if (other && flow.is('camlost')) { $("btn-resume").textContent = `Use ${other.name}`; $('btn-resume').dataset.cam = other.deviceId; }
    });
    renderCamList($('pause-cams'));
    watchForCamera();
  }
  $('btn-nocam').hidden = sc !== 'camlost';
}
/** While the camera is lost, look again every few seconds and switch as soon as one sends a picture. */
function watchForCamera() {
  clearInterval(app.camWatch);
  app.camWatch = setInterval(async () => {
    if (!flow.is('camlost')) { clearInterval(app.camWatch); return; }
    if (app.camProbing) return;
    app.camProbing = true;
    try {
      const res = await cam.openBestCamera({ onStatus: () => {} });
      if (!flow.is('camlost')) { cam.stopStream(res.stream); return; }
      clearInterval(app.camWatch);
      attachStream(res.stream, res);
      ensureTracker();
      toast(`Camera back: ${cam.niceLabel(res.label)}`);
      resumeFromPause();
    } catch { /* still nothing; look again soon */ } finally { app.camProbing = false; }
  }, 3000);
}
function resumeFromPause({ fromMove = false } = {}) {
  const tl = app.timeline;
  if (!tl) return;
  const spb = 60 / tl.bpm;
  music.loopBar(false);
  music.resume();
  music.duck(1, 0.3);
  const t = flow.is('away') ? (music.frozenAt ?? music.now()) : music.now();
  const at = timelineAt(tl, t);
  let target;
  if (at.phase !== 'move') target = Math.max(0, t);
  else if (fromMove) target = (tl.countIn + at.seg.start) * spb;
  else target = (tl.countIn + Math.floor(at.beat / 4) * 4) * spb;
  const digits = fromMove ? 4 : 3;
  const from = Math.max(0, target - 4 * spb);
  music.seek(from);
  app.countEnd = target; app.countDigits = digits; app.countLeft = null;
  app.scoreFrom = target;
  app.lastBeat = -99;
  setFirstUp('Back to', at.seg || null);
  flow.go('countin');
  announce('Welcome back.', true);
}
function enterAway() {
  app.awayAt = performance.now();
  music.loopBar(true);
  music.duck(0.2, 0.4);
  flow.go('away');
  renderPause();
  say('Come back in frame', { force: true, caption: false });
}

// ---------------- results ----------------
function endSession({ finished = false } = {}) {
  if (!flow.is('play', 'paused', 'away', 'camlost', 'countin')) return;
  const tl = app.timeline;
  const t = flow.is('away') ? (music.frozenAt ?? music.now()) : music.now();
  music.loopBar(false);
  music.resume();
  if (!finished) { music.stop(); music.resolve(); }
  const spb = 60 / tl.bpm;
  const secs = Math.max(0, Math.min(t, (tl.countIn + tl.totalBeats) * spb) - tl.countIn * spb);
  if (app.lastSeg >= 0) closeSegment(app.lastSeg);
  const sum = app.keeper.summary();
  const usedCamera = app.camera && !app.watch;
  const tracked = app.keeper.trackedShare;
  app.last = { secs, sum, usedCamera, tracked, routine: tl.routine.id, recorded: false, watch: app.watch, practice: app.practice, lag: app.matcher.lag, spb, gold: app.goldCount, segAvgs: app.segAvgs.slice() };
  if (app.camera) cam.saveCam({ used: true });
  view.setGold(false);
  stopCamera(); // the camera goes off as soon as the dance ends
  let rec = null;
  if (usedCamera && tracked >= 0.5 && secs >= 45 && !app.practice) rec = recordLast();
  if (!app.practice) store.set('fy.last', { routine: tl.routine.id, comfort: settings.comfort });
  app.prevBest = store.get('fy.bestByDance', {})[tl.routine.id] || null;
  if (usedCamera && !app.practice && tracked >= 0.5) updateBest(tl.routine.id, sum.score);
  revealResults(rec);
}
function recordLast() {
  const L = app.last;
  if (L.recorded || L.practice) return null;
  L.recorded = true;
  const rec = progress.recordSession(prog, { minutes: L.secs / 60, score: L.usedCamera ? L.sum.score : 0, routine: L.routine });
  prog = rec.state;
  progress.save(prog);
  return rec;
}
function updateBest(id, score) {
  const all = store.get('fy.bestByDance', {});
  const b = all[id] || { lastSync: null, bestSync: 0, plays: 0, lowStreak: 0, highStreak: 0 };
  b.lastSync = score; b.bestSync = Math.max(b.bestSync || 0, score); b.plays++;
  b.highStreak = score > 80 ? b.highStreak + 1 : 0;
  b.lowStreak = score < 40 ? b.lowStreak + 1 : 0;
  all[id] = b;
  store.set('fy.bestByDance', all);
}

function outcome(L, rec) {
  const more = Math.max(1, Math.ceil(45 - L.secs));
  if (L.practice) return { head: 'Nice practice.', sub: '', ask: false };
  if (L.watch) return L.secs >= 45 ? { head: 'Did you dance along?', sub: '', ask: true } : { head: 'Nice start.', sub: `${more} s more counts today.`, ask: false };
  if (L.secs < 45) return { head: 'Nice start.', sub: `${more} s more counts today.`, ask: false };
  if (L.tracked < 0.5) return { head: 'Were you dancing?', sub: 'We lost sight of you.', ask: true };
  if (rec?.counted) return { head: `Day ${prog.days.length} done.`, sub: '', ask: false };
  return { head: 'Nice one.', sub: '', ask: false };
}

function revealResults(rec) {
  stopTimers();
  app.revealing = true;
  app.rec = rec;
  app.victoryAt = performance.now();
  flow.go('results', { keepFocus: true });
  const L = app.last;
  const counted = !!rec?.counted;
  const share = counted ? 1 : Math.min(0.95, L.secs / 45);
  const T = (ms, fn) => app.revealTimers.push(setTimeout(fn, S.reduced ? Math.min(ms, 400) : ms));
  view.setToday(0, false);
  T(1200, () => animateToday(share, counted));
  if (rec?.leveledUp) T(2000, () => showLevelUp(rec));
  T(rec?.leveledUp ? 3400 : 2600, finishReveal);
  renderResults(rec);
}
function animateToday(share, counted) {
  const t0 = performance.now();
  const step = () => {
    const k = Math.min(1, (performance.now() - t0) / 900);
    const e = 1 - Math.pow(1 - k, 3);
    view.setToday(share * e, true);
    if (k < 1 && flow.is('results')) requestAnimationFrame(step);
  };
  step();
  if (counted) music.chime(0.05);
  setTodayLabel(counted);
}
/** The label on the gold ring under Future You: is today counted yet? */
function setTodayLabel(counted) {
  const fl = $('floor-label');
  const L = app.last;
  const more = Math.max(1, Math.ceil(45 - (L?.secs || 0)));
  fl.textContent = counted ? 'Today counted' : L?.practice || (L?.secs >= 45) ? '' : `${more} sec more counts today`;
  fl.classList.toggle('on', !!fl.textContent); app.todayLabel = !!fl.textContent;
}
function showLevelUp(rec) {
  view.spin();
  view.setLevel(rec.after.level);
  $('lu-level').textContent = 'Level up';
  $('lu-name').textContent = `Level ${rec.after.level}: ${shortTitle(rec.after.title)}`;
  $('lu-new').textContent = `New: ${rec.after.unlock}`;
  $('levelup').classList.add('on');
  frameStage();
  music.chime(0.09);
  say(`Level up. Level ${rec.after.level}, ${shortTitle(rec.after.title)}.`, { force: true });
}
function finishReveal() {
  if (!app.revealing) return;
  app.revealing = false;
  (app.revealTimers || []).forEach(clearTimeout); app.revealTimers = [];
  if (app.rec?.leveledUp) showLevelUp(app.rec);
  view.setToday(app.rec?.counted ? 1 : Math.min(0.95, app.last.secs / 45), true);
  if (!flow.is('results')) return;
  showSheet('results', { modal: false });
  requestAnimationFrame(frameStage);
  announce(`${$('results-title').textContent} Sync ${$('hero-num').textContent}`.trim(), true);
  if (app.rec && !app.rec.leveledUp) say(app.rec.counted ? 'Nice. That counts.' : '', { force: true, caption: false });
  setTimeout(() => $('btn-again').focus({ preventScroll: true }), 40);
  armIdle();
}
function armIdle() {
  clearTimeout(app.idleTimer);
  app.idleTimer = setTimeout(() => { if (flow.is('results') && !app.revealing) flow.go('home'); }, 20000);
}

function renderResults(rec) {
  const L = app.last;
  const o = outcome(L, rec || app.rec);
  $('results-title').textContent = o.head;
  $('results-sub').textContent = o.sub;
  $('results-ask').hidden = !o.ask || !!rec;
  const scored = L.usedCamera && !L.watch && L.tracked >= 0.5 && L.secs >= 10;
  const segs = L.segAvgs.filter((x) => MOVES[x.moveId] && x.moveId !== 'victory');
  const weakest = segs.length ? segs.reduce((a, b) => (b.avg < a.avg ? b : a)) : null;
  const practice = weakest && weakest.avg < 60 && !L.practice ? weakest : null;
  // one stat row that leads with good news: Sync when it went up, else your best move.
  // Without a score, the time you danced is the number. Only facts we know.
  const sc = L.sum.score;
  const best = segs.length ? segs.reduce((a, b) => (b.avg > a.avg ? b : a)) : null;
  const pb = app.prevBest;
  const up = scored && pb?.lastSync != null && sc > pb.lastSync;
  const secs = Math.round(L.secs);
  const timeText = secs >= 60 ? `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}` : `${secs} s`;
  const main = $('hero').querySelector('.main');
  main.classList.remove('gold', 'dim');
  $('stat-2').hidden = !scored; $('stat-time').hidden = !scored;
  let note = '';
  if (scored && (up || !best)) {
    $('hero-word').textContent = 'Sync';
    $('hero-num').textContent = `${sc}%`;
    if (best) { $('stat-2-l').textContent = 'Best move'; $('stat-2-v').textContent = `${MOVES[best.moveId].name} ${Math.round(best.avg)}%`; } else $('stat-2').hidden = true;
    note = pb?.bestSync != null && sc > pb.bestSync ? `Your best yet, up ${sc - pb.lastSync} on last time.` : `Up ${sc - pb.lastSync} on last time.`;
    main.classList.toggle('gold', sc >= 85);
  } else if (scored) {
    $('hero-word').textContent = `Best move · ${MOVES[best.moveId].name}`;
    $('hero-num').textContent = `${Math.round(best.avg)}%`;
    $('stat-2-l').textContent = 'Sync'; $('stat-2-v').textContent = `${sc}%`;
    note = pb?.lastSync == null ? 'Your first score. Beat it tomorrow.' : '';
  } else {
    $('hero-word').textContent = 'Danced';
    $('hero-num').textContent = timeText;
    note = L.tracked < 0.5 && L.usedCamera && !L.watch ? 'Stand where the camera sees all of you for a score.' : 'Turn the camera on for a score.';
  }
  $('stat-time-v').textContent = timeText;
  $('hero-note').textContent = note;
  // quiet row: only known, non-zero facts
  const bits = [];
  const st = progress.streak(prog.days);
  if (st > 1) bits.push(`${st} day streak`);
  if (L.gold) bits.push(`${L.gold} gold`);
  $('quiet').textContent = bits.join(' · ');
  // each move, coloured by how in sync it was, so Practice has a visible reason
  const box = $('move-bars');
  box.innerHTML = '';
  $('res-moves').hidden = !scored || segs.length < 2;
  if (scored) {
    for (const m of segs) {
      const li = document.createElement('li');
      const a = Math.round(m.avg);
      li.className = a >= 70 ? 'hi' : a >= 50 ? 'mid' : 'lo';
      if (practice && m === practice) li.classList.add('pick');
      li.innerHTML = `<img alt="" src="${pictoURL(m.moveId, { size: 48, seated: S.seated })}" /><span class="mn">${escapeHTML(MOVES[m.moveId].name)}</span><i class="mb"><b style="width:${Math.max(4, a)}%"></b></i><span class="mv">${a}%</span>`;
      box.appendChild(li);
    }
  }
  // practice the weakest move: a second choice next to Again
  if (practice) {
    $('btn-practice').hidden = false;
    $('practice-img').src = pictoURL(practice.moveId, { size: 48, seated: S.seated });
    $('practice-text').textContent = `Practice ${MOVES[practice.moveId].name}`;
    $('btn-practice').dataset.move = practice.moveId;
  } else $('btn-practice').hidden = true;
  // the caring lag note, once ever
  $('lag-note').hidden = true;
  if (L.usedCamera && L.lag > L.spb / 4 && tip('lagNote')) $('lag-note').hidden = false;
  updateLevelChip();
}

// ---------------- progress ----------------
function renderProgress() {
  const { L, share, next } = levelLine();
  view.setLevel(L.level);
  $('progress-title').textContent = `Level ${L.level} of ${progress.LEVELS.length}`;
  $('progress-sub').textContent = `${shortTitle(L.title)}. ${next}.`.replace('..', '.');
  $('prog-bar').style.width = '0';
  requestAnimationFrame(() => ($('prog-bar').style.width = `${Math.max(4, Math.round(share * 100))}%`));
  const path = $('path');
  path.innerHTML = '';
  for (const lv of progress.LEVELS) {
    const li = document.createElement('li');
    li.className = lv.level < L.level ? 'done' : lv.level === L.level ? 'cur' : `later${lv.level >= 9 ? ' gold' : ''}`;
    const el = document.createElement(lv.level > L.level ? 'button' : 'div');
    const when = lv.level <= L.level ? (lv.level === L.level ? 'Now' : '') : `Day ${lv.days}`;
    el.innerHTML = `<span class="n">${lv.level <= L.level && lv.level !== L.level ? '<svg viewBox="0 0 24 24" width="14" height="14" style="stroke-width:3"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>' : lv.level}</span><span class="t"><b>${escapeHTML(shortTitle(lv.title))}</b><small>${escapeHTML(lv.unlock)}</small></span><span class="d">${when}</span>`;
    el.setAttribute('aria-label', `Level ${lv.level}, ${shortTitle(lv.title)}. ${lv.unlock}. ${when}`);
    if (lv.level > L.level) el.addEventListener('click', () => previewLevel(lv));
    li.appendChild(el); path.appendChild(li);
  }
  // last 14 days
  const box = $('dots');
  box.innerHTML = '';
  const set = new Set(prog.days);
  const d = new Date(); d.setDate(d.getDate() - 13);
  let n = 0;
  const wd = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
  for (let i = 0; i < 14; i++) {
    const k = progress.dayKey(d);
    const sp = document.createElement('span');
    const dot = document.createElement('i');
    if (set.has(k)) { dot.className = 'on'; n++; }
    if (i === 13) dot.classList.add('today');
    sp.append(dot, document.createTextNode(wd[d.getDay()]));
    box.appendChild(sp);
    d.setDate(d.getDate() + 1);
  }
  $('days-n').textContent = `${n} of 14`;
  box.setAttribute('aria-label', `Danced ${n} of the last 14 days`);
}
let previewT = 0;
function previewLevel(lv) {
  view.setLevel(lv.level);
  toast(`Preview: ${lv.unlock}`, 2500);
  clearTimeout(previewT);
  previewT = setTimeout(() => { if (flow.is('progress')) view.setLevel(levelNow().level); }, 3000);
}

async function matchOutfit() {
  const hadCam = app.camera;
  try {
    if (!hadCam) await openCamera({ quiet: true });
    await ensureTracker();
    const t0 = performance.now();
    while (performance.now() - t0 < 6000 && !(app.lastRes && app.presenceState.inFrame)) await sleep(150);
    if (!app.lastRes) { toast("Can't see you. Try again."); return; }
    const video = $('video');
    const c = document.createElement('canvas');
    c.width = 160; c.height = Math.round((160 * video.videoHeight) / video.videoWidth) || 120;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(video, 0, 0, c.width, c.height);
    const im = app.lastRes.image;
    const x = (im[11].x + im[12].x + im[23].x + im[24].x) / 4, y = im[11].y * 0.6 + im[23].y * 0.4;
    const d = g.getImageData(Math.max(0, Math.round(x * c.width) - 6), Math.max(0, Math.round(y * c.height) - 6), 12, 12).data;
    g.clearRect(0, 0, c.width, c.height); // forget the frame
    let R = 0, G = 0, B = 0, n = 0;
    for (let i = 0; i < d.length; i += 4) { R += d[i]; G += d[i + 1]; B += d[i + 2]; n++; }
    settings.tint = clampTint([R / n, G / n, B / n]);
    applySettings();
    toast('Future You wears your colours');
  } catch (e) { showCamError(e); }
  finally { if (!hadCam && !flow.is('setup', 'countin', 'play')) stopCamera(); }
}
/** Keep the rim tint bright enough to glow: luminance 0.55 to 0.8, full-ish saturation. */
function clampTint([r, g, b]) {
  const max = Math.max(r, g, b, 1), min = Math.min(r, g, b);
  let h = 0;
  if (max !== min) {
    const d = max - min;
    h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h *= 60; if (h < 0) h += 360;
  }
  const sat = max === min ? 0 : 0.85;
  const light = 0.62;
  const c = (1 - Math.abs(2 * light - 1)) * sat, xx = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = light - c / 2;
  const [rr, gg, bb] = h < 60 ? [c, xx, 0] : h < 120 ? [xx, c, 0] : h < 180 ? [0, c, xx] : h < 240 ? [0, xx, c] : h < 300 ? [xx, 0, c] : [c, 0, xx];
  const hex = (u) => Math.round((u + m) * 255).toString(16).padStart(2, '0');
  return `#${hex(rr)}${hex(gg)}${hex(bb)}`;
}

/** A daily reminder, made on this device as an .ics file. Phones share it, desktops download it. */
async function addReminder() {
  const [hh, mm] = ($('remind-time').value || '19:00').split(':').map(Number);
  const start = new Date(); start.setHours(hh, mm, 0, 0);
  if (start < new Date()) start.setDate(start.getDate() + 1);
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = (x) => `${x.getFullYear()}${pad(x.getMonth() + 1)}${pad(x.getDate())}T${pad(x.getHours())}${pad(x.getMinutes())}00`;
  const end = new Date(start.getTime() + 10 * 60000);
  const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Future You//EN', 'BEGIN:VEVENT',
    `UID:futureyou-${Date.now()}@local`, `DTSTAMP:${stamp(new Date())}`, `DTSTART:${stamp(start)}`, `DTEND:${stamp(end)}`,
    'RRULE:FREQ=DAILY', 'SUMMARY:Dance with Future You', 'DESCRIPTION:A few minutes is enough. https://kartikey54.github.io/future-you/',
    'BEGIN:VALARM', 'TRIGGER:-PT0M', 'ACTION:DISPLAY', 'DESCRIPTION:Time to dance', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  const file = new File([ics], 'future-you-daily.ics', { type: 'text/calendar' });
  if (coarse() && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: 'Dance with Future You' }); return; } catch { /* fall back to download */ }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  toast('Reminder saved. Open it to add it.');
}

// ---------------- main loop ----------------
let lastFrame = performance.now();
let fpsAcc = 0, fpsN = 0, slowSince = 0;
function waveSpec(t) {
  return { L: { sh: 20, el: 20 }, R: { sh: 150, el: 35 + 25 * Math.sin(t * 7) }, lL: {}, lR: {}, lean: -0.04 };
}
/** Setup: Future You shows the start gesture. Right hand rises above the head, holds, comes down. */
function raiseSpec(t) {
  const p = (t % 3) / 3; // a 3 s loop
  const k = p < 0.3 ? p / 0.3 : p < 0.7 ? 1 : 1 - (p - 0.7) / 0.3;
  const e = k * k * (3 - 2 * k);
  return { L: { sh: 14, el: 15 }, R: { sh: 14 + 156 * e, el: 15 - 5 * e }, lL: { out: 5 }, lR: { out: 5 }, lean: -2 * e };
}
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, (now - lastFrame) / 1000);
  lastFrame = now;
  fpsAcc += dt; fpsN++;
  if (fpsAcc > 1) {
    app.stats.fps = Math.round(fpsN / fpsAcc); fpsAcc = 0; fpsN = 0;
    if (DEBUG && app.tracker) console.info(`fps ${app.stats.fps}, pose ${Math.round(app.tracker.ms)} ms`);
    // a slow device tracks one person only
    if (app.camera && app.tracker && app.stats.fps < 18) { slowSince ||= now; if (now - slowSince > 3000 && app.stats.numPoses !== 1) { app.tracker.setNumPoses(1); app.stats.numPoses = 1; } }
    else slowSince = 0;
  }
  app.stats.frames++;
  track(now);

  const sc = flow.screen;
  const dancing = ['countin', 'play', 'paused', 'away', 'camlost'].includes(sc);
  let t, tl;
  if (dancing) { tl = app.timeline; t = music.now(); }
  else if (app.previewing && music.playing) { tl = app.previewing.tl; t = music.now(); }
  else {
    tl = introTl;
    const loopLen = (tl.totalBeats * 60) / tl.bpm;
    t = (tl.countIn * 60) / tl.bpm + ((now / 1000) % loopLen);
  }
  if (!dancing) {
    const b = Math.floor((t * tl.bpm) / 60);
    if (b !== app.idleBeat) { app.idleBeat = b; view.beat(b % 4 === 0 ? 0.8 : 0.4); }
  }
  const spb = 60 / tl.bpm;
  let coachSpec = coachSpecAt(tl, t, { seated: S.seated });
  if (sc === 'results' && performance.now() - (app.victoryAt || 0) > 400 && performance.now() - (app.victoryAt || 0) < 4200) coachSpec = S.seated ? seatedSpec(movePose(MOVES.victory, 0)) : movePose(MOVES.victory, 0);
  if (sc === 'away') coachSpec = waveSpec(now / 1000);
  if (sc === 'setup') coachSpec = S.seated ? seatedSpec(raiseSpec(now / 1000)) : raiseSpec(now / 1000);
  if (app.test?.pose) coachSpec = movePose(MOVES[app.test.pose], app.test.beat ?? MOVES[app.test.pose].key ?? 0); // automated tests: hold one move's key pose
  const coachDirs = dirsFromSpec(coachSpec);
  // the guide runs half a beat ahead in the count-in and before a move change
  let ghostDirs = coachDirs;
  if (dancing) {
    const at = timelineAt(tl, t);
    if (at.phase === 'countin' || (at.phase === 'move' && at.beatsLeft <= 2) || sc === 'countin') ghostDirs = dirsFromSpec(coachSpecAt(tl, t + spb / 2, { seated: S.seated }));
  }
  // how much Future You follows the camera (eases, never snaps). It teaches first: each new move
  // starts with two beats of the move itself, then Future You mirrors you with better form.
  const seen = app.camera && app.userDirs && now - app.lastSeen < 600 && !app.watch;
  let follow = 0;
  if (seen && (sc === 'play' || sc === 'paused')) {
    const at = timelineAt(tl, t);
    follow = at.phase === 'move' && at.beatInSeg >= 2 && at.beatsLeft > 0.5 ? 0.5 : 0;
  }
  app.teaching = dancing && follow === 0;
  app.presence += (follow - app.presence) * Math.min(1, dt * 4);
  const src = app.presence > 0.01 && app.userDirs ? followDirs(coachDirs, app.userDirs, app.presence) : coachDirs;
  view.render(enhanceDirs(src, view.level, (t * tl.bpm) / 60, S.reduced), dt, { ghostDirs });
  if (app.todayLabel) placeFloorLabel();

  if (sc === 'setup') setupTick(now);
  else if (sc === 'countin') countinTick(t);
  else if (sc === 'play') {
    playTick(t, now);
    const ended = app.stream?.getVideoTracks()[0]?.readyState === 'ended';
    if (ended) onCameraDead();
    else if (app.camera && !app.watch && app.tracker && !app.presenceState.inFrame && now - app.startedAt > 3000) enterAway();
  } else if (sc === 'away') {
    if (app.presenceState.inFrame && app.presenceState.inSince != null && now - app.presenceState.inSince > 1000) resumeFromPause({ fromMove: true });
    else if (now - app.awayAt > 60000) endSession();
  } else if (sc === 'home' && app.camera && app.presenceState.inFrame && app.presenceState.inSince != null && now - app.presenceState.inSince > 1200) {
    flow.go('setup');
  }
  if ((dancing && sc !== 'play') || sc === 'setup') drawOverlay(null, t);
  if (dancing) strip.render(app.timeline || introTl, timelineAt(app.timeline || introTl, t).beat, { seated: S.seated, cx: view.focus.x });
}

/** Future You mirrors you only where you are already close to the move. A limb that is off keeps
 * the move's good form, so Future You never copies a mistake back at you. */
const FOLLOW_LIMBS = ['lUpper', 'lFore', 'rUpper', 'rFore', 'lThigh', 'lShin', 'rThigh', 'rShin'];
function followDirs(coach, user, amt) {
  const out = blendDirs(coach, user, amt * 0.6);
  for (const k of FOLLOW_LIMBS) {
    if (/Thigh|Shin/.test(k) && !user.legsKnown) { out[k] = coach[k]; continue; }
    const ang = Math.acos(Math.max(-1, Math.min(1, v.dot(coach[k], user[k]))));
    const close = Math.max(0, Math.min(1, (0.75 - ang) / 0.4)); // full under 20 degrees, none past 43
    out[k] = v.norm(v.lerp(coach[k], user[k], amt * close));
  }
  out.legsKnown = true;
  return out;
}

function placeFloorLabel() {
  const fl = $('floor-label');
  const sc = flow.screen;
  let p = null;
  if (sc === 'home') { fl.textContent = 'You in 30 days'; p = view.projectPoint(0.55, FLOOR_Y, -0.9); }
  else if (sc === 'results' && app.todayLabel) p = view.projectPoint(0, FLOOR_Y, 0.85);
  if (!p) { fl.classList.remove('on'); return; }
  const r = $('future').getBoundingClientRect();
  fl.style.left = `${r.left + p.x}px`;
  fl.style.top = `${r.top + p.y + 8}px`;
  if (sc === 'results') { fl.classList.add('on'); fl.style.opacity = '0.9'; } else fl.style.opacity = '';
}

function track(now) {
  if (!app.camera || !app.tracker) return;
  const res = app.tracker.detect($('video'), now);
  if (res === undefined) return;
  app.stats.poseFrames++;
  app.stats.detectMs = app.tracker.ms;
  let poses = res?.poses || [];
  if (app.test?.hidePerson) poses = []; // automated tests: pretend the dancer stepped away
  if (poses.length > 1) {
    const i = app.picker.pick(poses);
    if (i > 0) poses = [poses[i], ...poses.filter((_, k) => k !== i)];
  }
  const primary = poses[0] || null;
  app.lastRes = primary;
  app.presenceState.update(poses, now, { seated: S.seated, light: flow.is('setup') ? light : null });
  if (primary) {
    const fallbackSpec = S.seated ? seatedSpec(movePose(MOVES.sway, 0)) : { L: { sh: 12, el: 15 }, R: { sh: 12, el: 15 }, lL: { out: 5, lift: 0, kn: 0 }, lR: { out: 5, lift: 0, kn: 0 } };
    const raw = dirsFromLandmarks(primary.world, primary.image, dirsFromSpec(fallbackSpec));
    if (raw) { app.userDirs = app.smoother.push(raw, now / 1000); app.lastSeen = now; }
  }
}

// ---------------- wiring ----------------
function wire() {
  $('btn-start').addEventListener('click', startSetup);
  $('btn-continue').addEventListener('click', startSetup);
  $('btn-watch').addEventListener('click', () => startWatch());
  $('btn-watch2').addEventListener('click', () => startWatch());
  $('btn-change').addEventListener('click', () => { showPicker(); $('tiles').querySelector('[aria-checked=true]')?.focus(); });
  $('btn-camoff').addEventListener('click', () => { app.camOffThisVisit = true; stopCamera(); $('back-hint').textContent = suggestion(settings.routine); });
  $('lvl-chip').addEventListener('click', () => { if (flow.is('home', 'results')) { stopCamera(); flow.go('progress'); } });
  $('btn-close-progress').addEventListener('click', () => flow.go('home'));
  $('btn-cam-on').addEventListener('click', () => openCameraAndSetup('prompt'));
  $('btn-cam-notnow').addEventListener('click', () => startWatch());
  $('start-anyway').addEventListener('click', () => {
    if (app.presenceState.inFrame) beginDance();
    else startWatch("Can't see you. Dancing in watch mode.");
  });
  $('cam-chip').addEventListener('click', () => ($('cam-pop').hidden ? openCamPop() : closeCamPop()));
  $('cam-pop').addEventListener('keydown', (e) => {
    const opts = [...$('cam-pop').querySelectorAll('.cam-opt')];
    const i = opts.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); opts[(i + 1) % opts.length]?.focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); opts[(i - 1 + opts.length) % opts.length]?.focus(); }
    else if (e.key === 'Escape') { e.stopPropagation(); closeCamPop(); $('cam-chip').focus(); }
  });
  $('btn-comfort').addEventListener('click', () => { showSheet('settings'); applySettings(); renderCamList($('s-cams')); setTimeout(() => { $('g-comfort').scrollIntoView({ block: 'center' }); $('comfort').querySelector('[aria-checked=true]')?.focus(); }, 60); });
  $('btn-pause').addEventListener('click', togglePause);
  $('btn-resume').addEventListener('click', async () => {
    if (flow.is('camlost') && $('btn-resume').dataset.cam) switchCamera($('btn-resume').dataset.cam);
    else if (flow.is('camlost')) {
      // try again: look for any camera that sends a picture
      $('btn-resume').textContent = 'Looking';
      try {
        const res = await cam.openBestCamera({ onStatus: () => {} });
        attachStream(res.stream, res); ensureTracker(); resumeFromPause();
      } catch { $('btn-resume').textContent = 'Try again'; renderCamList($('pause-cams')); toast('Still no picture'); }
    }
    else if (flow.is('away')) { app.startedAt = performance.now() + 4000; resumeFromPause({ fromMove: true }); }
    else resumeFromPause();
  });
  $('btn-restart').addEventListener('click', () => { music.resume(); music.stop(); beginDance(app.routine?.id === 'practice' ? app.routine : null); });
  $('btn-end').addEventListener('click', () => { music.resume(); endSession(); });
  $('btn-nocam').addEventListener('click', () => { clearInterval(app.camWatch); stopCamera(); app.watch = true; $('sync').classList.add('watch'); resumeFromPause(); });
  $('btn-auto-yes').addEventListener('click', () => { settings.autoAsked = true; settings.openOnLaunch = true; applySettings(); $('auto-ask').hidden = true; toast('Camera will open when you visit'); maybeZeroClick(); });
  $('btn-auto-no').addEventListener('click', () => { settings.autoAsked = true; settings.openOnLaunch = false; applySettings(); $('auto-ask').hidden = true; });
  $('p-volume').addEventListener('input', (e) => { settings.volume = Number(e.target.value); applySettings(); });
  $('p-voice').addEventListener('click', () => { settings.voice = !settings.voice; applySettings(); });
  $('p-captions').addEventListener('click', () => { settings.captions = !settings.captions; applySettings(); });
  // results
  $('btn-again').addEventListener('click', () => { const L = app.last; if (L?.watch) startWatch(); else startSetup(); });
  $('btn-another').addEventListener('click', () => { flow.go('home'); showPicker(); });
  $('btn-see-progress').addEventListener('click', () => flow.go('progress'));
  $('btn-count').addEventListener('click', () => { const rec = recordLast(); if (rec) { app.rec = rec; renderResults(rec); $('results-ask').hidden = true; $('results-title').textContent = `Day ${prog.days.length} done.`; view.setToday(rec.counted ? 1 : 0.5, true); setTodayLabel(!!rec.counted); if (rec.leveledUp) showLevelUp(rec); updateLevelChip(); } });
  $('btn-nocount').addEventListener('click', () => { $('results-ask').hidden = true; });
  $('btn-practice').addEventListener('click', () => {
    const id = $('btn-practice').dataset.move;
    const base = ROUTINES.find((r) => r.id === app.last.routine) || ROUTINES[0];
    const r = { id: 'practice', name: `Practice ${MOVES[id].name}`, bpm: Math.round(base.bpm * 0.9), seed: base.seed, segments: [[id, 32]] };
    app.practiceRoutine = r;
    startSetupThen(r);
  });
  $('results').addEventListener('pointerdown', armIdle);
  $('stage').addEventListener('pointerdown', () => { if (flow.is('results') && app.revealing) finishReveal(); });
  $('results').addEventListener('keydown', armIdle);
  // progress
  bindSeg($('build'), 'build', (b) => { settings.build = b; applySettings(); });
  $('btn-match').addEventListener('click', matchOutfit);
  $('btn-remind').addEventListener('click', addReminder);
  // home comfort
  bindSeg($('comfort'), 'comfort', (c) => { settings.comfort = c; app.smoother.reset(); pickRoutine(settings.routine, false); });
  // errors
  $('btn-camerr-try').addEventListener('click', () => { stopCamera(); openCameraAndSetup('granted'); });
  $('btn-camerr-alt').addEventListener('click', () => { if ($('btn-camerr-alt').dataset.alt === 'pick') renderCamList($('camerr-cams')); else startWatch(); });
  // settings
  $('btn-settings').addEventListener('click', () => { showSheet('settings'); applySettings(); renderCamList($('s-cams')); });
  $('btn-close-settings').addEventListener('click', () => hideSheet('settings'));
  $('scrim').addEventListener('click', () => { if (openSheet === 'settings') hideSheet('settings'); });
  $('s-volume').addEventListener('input', (e) => { settings.volume = Number(e.target.value); applySettings(); });
  const sw = (id, key, after) => $(id).addEventListener('change', (e) => { settings[key] = e.target.checked; after?.(); applySettings(); });
  sw('s-voice', 'voice', () => { if (!settings.voice) try { speechSynthesis.cancel(); } catch { /* ignore */ } });
  sw('s-captions', 'captions');
  sw('s-shy', 'shy');
  sw('s-guide', 'guide');
  sw('s-launch', 'openOnLaunch', () => { settings.autoAsked = true; });
  sw('s-fixed', 'fixedPace');
  bindSeg($('s-reduced'), 'rm', (v) => { settings.reducedChoice = v === 'system' ? null : v === 'on'; applySettings(); });
  $('btn-reset').addEventListener('click', () => { $('reset-confirm').hidden = false; $('btn-reset').hidden = true; $('btn-reset-no').focus(); });
  $('btn-reset-no').addEventListener('click', () => { $('reset-confirm').hidden = true; $('btn-reset').hidden = false; $('btn-reset').focus(); });
  $('btn-reset-yes').addEventListener('click', () => {
    prog = progress.emptyState(); progress.save(prog); settings.tint = null;
    for (const k of ['fy.last', 'fy.bestByDance', 'fy.tips']) localStorage.removeItem(k);
    $('reset-confirm').hidden = true; $('btn-reset').hidden = false;
    applySettings(); view.setLevel(1); toast('Progress reset');
    if (flow.is('home')) enterHome();
  });

  window.addEventListener('keydown', onKey);
  window.addEventListener('resize', () => frameStage());
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (flow.is('play', 'countin')) togglePause();
      app.hiddenAt = performance.now();
      app.hideTimer = setTimeout(() => { if (document.hidden && app.camera) { stopCamera(); app.camOffThisVisit = true; } }, 60000);
    } else clearTimeout(app.hideTimer);
  });
}

/** The dance picker for someone who has danced before: their level stays in view. */
function showPicker() {
  $('home-back').hidden = true; $('home-first').hidden = false;
  if (prog.sessions > 0) {
    const { L, next } = levelLine();
    $('home-title').textContent = 'Pick a dance.';
    $('home-sub').textContent = `Level ${L.level} · ${shortTitle(L.title)}. ${next}.`;
  }
  applySettings();
}

function startSetupThen(routine) {
  app.nextRoutine = routine;
  startSetup();
}

function onKey(e) {
  trapFocus(e);
  if (e.key === 'Escape') {
    if (!$('cam-pop').hidden) { closeCamPop(); return; }
    if (openSheet === 'settings') { hideSheet('settings'); return; }
    if (flow.is('play', 'countin')) { togglePause(); return; }
    if (flow.is('paused')) { resumeFromPause(); return; }
    if (flow.is('progress')) { flow.go('home'); return; }
    if (flow.is('results') && app.revealing) { finishReveal(); return; }
    return;
  }
  if (flow.is('results') && app.revealing) { e.preventDefault(); finishReveal(); return; }
  if (e.target.closest?.('input, textarea, select')) return;
  const k = e.key.toLowerCase();
  if ((e.code === 'Space' || k === 'k') && flow.is('play', 'countin', 'paused')) { e.preventDefault(); togglePause(); }
  else if (k === 'm' && !e.metaKey && !e.ctrlKey) { if (settings.volume > 0) { app.lastVol = settings.volume; settings.volume = 0; } else settings.volume = app.lastVol || 0.8; applySettings(); toast(settings.volume ? 'Sound on' : 'Sound off', 1500); }
  else if (k === 'c' && app.camera && flow.is('setup', 'camlost')) { e.preventDefault(); openCamPop(); }
  else if (k === 'g') { settings.guide = !settings.guide; applySettings(); toast(settings.guide ? 'Hints on' : 'Hints off', 1500); }
  else if (e.key === '?') toast('Space pause · M mute · C camera · G hints', 4000);
}


export async function start() {
  try { view = createAvatar($('future'), { bloom: true }); } catch (e) { console.error(e); throw e; }
  strip = new Strip($('strip-canvas'));
  buildTiles();
  wire();
  applySettings();
  introTl = buildTimeline(currentRoutine(), { lowImpact: S.low });
  requestAnimationFrame(frame);
  flow.go('home');
  // load the pose model in the background once home is up, so Start is ready when tapped
  setTimeout(() => ensureTracker({ silent: true }), 1200);
}
