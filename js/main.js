import { ROUTINES, buildTimeline, timelineAt, coachSpecAt, seatedSpec, routineSeconds, MOVES, movePose } from './routines.js';
import { dirsFromSpec, dirsFromLandmarks, enhanceDirs, DirSmoother, blendDirs, MP } from './skeleton.js';
import { ScoreKeeper, LagMatcher, starsFor, moveWeights } from './score.js';
import * as progress from './progress.js';
import { Music } from './music.js';
import { AvatarView } from './avatar.js';

const $ = (id) => document.getElementById(id);
const SETTINGS_KEY = 'futureyou.settings.v1';

// ---------------- state ----------------
const systemReduced = matchMedia('(prefers-reduced-motion: reduce)');
const defaults = { seated: false, lowImpact: false, captions: true, voice: true, reducedChoice: null, music: true, volume: 0.8, shy: false, skeleton: true, build: 'classic', palette: null, routine: 'taster' };
let settings = { ...defaults, ...safeJSON(localStorage.getItem(SETTINGS_KEY)) };
delete settings.reduced;
Object.defineProperty(settings, 'reduced', { get() { return this.reducedChoice ?? systemReduced.matches; }, set(v) { this.reducedChoice = v; }, enumerable: false });
systemReduced.addEventListener?.('change', () => applySettings());
let prog = progress.load();

const app = {
  mode: 'intro', // intro | setup | play | paused | results
  camera: false,
  stream: null,
  tracker: null,
  trackerLoading: null,
  timeline: null,
  keeper: new ScoreKeeper(),
  matcher: new LagMatcher(),
  smoother: new DirSmoother(1.2, 0.5),
  userDirs: null,
  lastSeen: -1e9,
  presence: 0,
  lastBeat: -99,
  lastSeg: -1,
  peek: false,
  raiseSince: 0,
  playStartedAt: 0,
  stats: { poseFrames: 0, frames: 0, fps: 0, detectMs: 0, delegate: null, lastSim: null },
};
window.__fyd = app; // read-only hooks for automated tests

const music = new Music();
music.volume = settings.volume;
app.music = music;

// ---------------- views ----------------
const futureView = new AvatarView($('future'), { kind: 'future' });
let coachView = null; // created when the cue bar first shows (needs layout)

function levelNow() {
  return app.peek ? 10 : progress.levelFor(prog.days.length).level;
}

function applySettings() {
  document.body.classList.toggle('no-captions', !settings.captions);
  document.body.classList.toggle('reduced', settings.reduced);
  document.querySelector('.panel.you').classList.toggle('shy', settings.shy);
  futureView.setReducedMotion(settings.reduced);
  futureView.setSeated(settings.seated);
  futureView.setBuild(settings.build);
  if (settings.palette) futureView.setPalette(settings.palette);
  futureView.setLevel(app.mode === 'intro' ? 10 : levelNow());
  coachView?.setSeated(settings.seated);
  coachView?.setReducedMotion(settings.reduced);
  music.setVolume(settings.volume);
  if (music.ctx) music.setMusicOn(settings.music);
  const map = { 's-seated': 'seated', 's-low': 'lowImpact', 's-captions': 'captions', 's-voice': 'voice', 's-reduced': 'reduced', 's-music': 'music', 's-shy': 'shy', 's-skeleton': 'skeleton' };
  for (const [id, k] of Object.entries(map)) $(id).checked = !!settings[k];
  $('opt-seated').checked = settings.seated;
  $('opt-low').checked = settings.lowImpact;
  $('s-volume').value = settings.volume;
  document.querySelectorAll('input[name=build]').forEach((r) => (r.checked = r.value === settings.build));
  updateLevelChip();
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

function updateLevelChip() {
  const L = progress.levelFor(prog.days.length);
  $('level-chip').textContent = `Lv ${L.level} · ${L.title}`;
  const s = progress.streak(prog.days);
  $('progress-note').textContent = `${prog.days.length} day${prog.days.length === 1 ? '' : 's'} danced, ${prog.sessions} session${prog.sessions === 1 ? '' : 's'}, ${s}-day streak. Stored only in this browser.`;
}

// ---------------- intro ----------------
function buildRoutineList() {
  const box = $('routine-list');
  for (const r of ROUTINES) {
    const secs = routineSeconds(r);
    const label = document.createElement('label');
    label.className = 'routine';
    label.innerHTML = `<input type="radio" name="routine" value="${r.id}"><b>${r.name}</b><span class="len">${secs < 90 ? '1 min' : Math.round(secs / 60) + ' min'} · ${r.bpm} bpm</span><small>${r.blurb}</small>`;
    label.querySelector('input').checked = r.id === settings.routine;
    label.querySelector('input').addEventListener('change', () => { settings.routine = r.id; applySettings(); });
    box.appendChild(label);
  }
}

function setMode(mode) {
  app.mode = mode;
  document.body.dataset.mode = mode;
  document.body.dataset.camera = app.camera ? 'on' : 'off';
  $('intro').hidden = mode !== 'intro';
  $('setup').hidden = mode !== 'setup';
  $('results').hidden = mode !== 'results';
  $('paused').hidden = mode !== 'paused';
  const playing = mode === 'play' || mode === 'paused';
  $('cuebar').hidden = !playing;
  $('hud-routine').hidden = !playing;
  $('btn-pause').hidden = !playing;
  if (playing && !coachView) {
    coachView = new AvatarView($('coach'), { kind: 'coach', bloom: false });
    coachView.setSeated(settings.seated);
    coachView.setReducedMotion(settings.reduced);
  }
  futureView.setLevel(mode === 'intro' ? 10 : levelNow());
  $('future-title').textContent = mode === 'intro' ? 'Month One You' : (app.peek ? 'Month One You' : progress.levelFor(prog.days.length).title);
  updateFutureState();
}

function updateFutureState() {
  let s = '';
  if (app.mode === 'intro') s = 'preview, dancing on its own';
  else if (app.mode === 'results') s = 'where you are now';
  else if (app.mode === 'setup' && !app.camera) s = 'waiting for your camera';
  else if (!app.camera) s = 'following the coach (camera off)';
  else if (app.presence < 0.5) s = 'looking for you…';
  else s = 'mirroring you live';
  if ($('future-state').textContent !== s) $('future-state').textContent = s;
}

// ---------------- camera + tracking ----------------
async function startCamera() {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser cannot open a camera. You can still dance in watch mode.');
  if (app.stream) stopCamera();
  const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }, audio: false });
  app.stream = stream;
  const video = $('video');
  video.srcObject = stream;
  await video.play();
  app.camera = true;
  document.body.dataset.camera = 'on';
  $('cam-off').hidden = true;
  $('chip-ondevice').hidden = false;
  if (!app.tracker) {
    const { PoseTracker } = await import('./pose.js');
    const t = new PoseTracker();
    await t.init((msg) => ($('ondevice-text').textContent = msg));
    app.tracker = t;
    app.stats.delegate = t.delegate;
    app.stats.trackerMode = t.mode;
  }
}

function stopCamera() {
  app.stream?.getTracks().forEach((t) => t.stop());
  app.stream = null;
  app.camera = false;
  document.body.dataset.camera = 'off';
  $('video').srcObject = null;
  $('cam-off').hidden = false;
  $('chip-ondevice').hidden = true;
  const o = $('overlay');
  o.getContext('2d').clearRect(0, 0, o.width, o.height);
  app.userDirs = null;
  lastRes = null;
}

let lastRes = null;
function track(nowMs) {
  if (!app.camera || !app.tracker) return;
  const video = $('video');
  const res = app.tracker.detect(video, nowMs);
  if (res === undefined) return; // no new frame
  app.stats.poseFrames++;
  app.stats.detectMs = app.tracker.ms;
  lastRes = res;
  if (res) {
    const fallbackSpec = settings.seated ? seatedSpec(movePose(MOVES.sway, 0)) : { L: { sh: 12, el: 15 }, R: { sh: 12, el: 15 }, lL: { out: 5, lift: 0, kn: 0 }, lR: { out: 5, lift: 0, kn: 0 } };
    const raw = dirsFromLandmarks(res.world, res.image, dirsFromSpec(fallbackSpec));
    if (raw) {
      app.userDirs = app.smoother.push(raw, nowMs / 1000);
      app.lastSeen = nowMs;
    }
  }
  drawOverlay(res);
}

function drawOverlay(res) {
  const c = $('overlay');
  const video = $('video');
  const w = c.clientWidth, h = c.clientHeight;
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  const g = c.getContext('2d');
  g.clearRect(0, 0, w, h);
  if (!res || !settings.skeleton) return;
  // map normalised image coords to the cover-fitted, mirrored video
  const vw = video.videoWidth || 4, vh = video.videoHeight || 3;
  const s = Math.max(w / vw, h / vh);
  const dw = vw * s, dh = vh * s, ox = (w - dw) / 2, oy = (h - dh) / 2;
  const P = (i) => [w - (ox + res.image[i].x * dw), oy + res.image[i].y * dh, res.image[i].visibility ?? 1];
  const lines = [[MP.lSh, MP.rSh], [MP.lSh, MP.lEl], [MP.lEl, MP.lWr], [MP.rSh, MP.rEl], [MP.rEl, MP.rWr], [MP.lSh, MP.lHip], [MP.rSh, MP.rHip], [MP.lHip, MP.rHip], [MP.lHip, MP.lKn], [MP.lKn, MP.lAn], [MP.rHip, MP.rKn], [MP.rKn, MP.rAn]];
  g.lineWidth = 3; g.lineCap = 'round';
  g.strokeStyle = 'rgba(62,242,208,0.75)';
  for (const [a, b] of lines) {
    const p = P(a), q = P(b);
    if (p[2] < 0.5 || q[2] < 0.5) continue;
    g.beginPath(); g.moveTo(p[0], p[1]); g.lineTo(q[0], q[1]); g.stroke();
  }
  g.fillStyle = '#fff';
  for (const i of [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28]) {
    const p = P(i);
    if (p[2] < 0.5) continue;
    g.beginPath(); g.arc(p[0], p[1], 4, 0, Math.PI * 2); g.fill();
  }
}

/** Body-in-frame check for the setup sheet. */
function frameCheck() {
  const res = lastRes;
  const seen = (ids) => !!res && ids.every((i) => (res.image[i]?.visibility ?? 0) > 0.6 && res.image[i].y > 0.01 && res.image[i].y < 0.99);
  const ok = { head: seen([0]), hands: seen([15, 16]), hips: seen([23, 24]), feet: seen([27, 28]) };
  document.querySelectorAll('#checks li').forEach((li) => li.classList.toggle('ok', ok[li.dataset.k]));
  let hint = 'Future You copies you already. Try waving.';
  if (!res) hint = 'Looking for you. Make sure there is light on you and you are in the picture.';
  else if (!ok.hands) hint = 'Step back a little so both hands are in view.';
  else if (!ok.hips && !settings.seated) hint = 'A little further back, so your hips are in view too.';
  else if (!ok.feet && !settings.seated) hint = 'Looking good. Feet are optional: tap Seated if you prefer to sit.';
  $('setup-hint').textContent = hint;
  // raise a hand above the head to start, hands-free
  if (res && ok.head && ok.hands) {
    const up = res.image[15].y < res.image[0].y - 0.04 || res.image[16].y < res.image[0].y - 0.04;
    if (up) { if (!app.raiseSince) app.raiseSince = performance.now(); if (performance.now() - app.raiseSince > 700) startPlay(); }
    else app.raiseSince = 0;
  }
}

// ---------------- play ----------------
async function startPlay() {
  if (app.mode === 'play' || app.starting) return;
  app.starting = true;
  try { await beginPlay(); } finally { app.starting = false; }
}

async function beginPlay() {
  const routine = ROUTINES.find((r) => r.id === settings.routine) || ROUTINES[0];
  const opts = { lowImpact: settings.lowImpact };
  app.timeline = buildTimeline(routine, opts);
  app.keeper.reset();
  app.matcher.reset();
  app.lastBeat = -99; app.lastSeg = -1; app.raiseSince = 0; app.announced = -1;
  await music.unlock();
  music.setMusicOn(settings.music);
  music.start({ bpm: routine.bpm, seed: routine.seed, countIn: app.timeline.countIn, totalBeats: app.timeline.totalBeats });
  $('hud-routine-name').textContent = routine.name;
  $('score').textContent = app.camera ? '0' : '–';
  document.querySelector('.score').hidden = !app.camera;
  $('score-ring').style.strokeDashoffset = '169.6';
  setMode('play');
  say(settings.seated ? 'Find a steady chair. Here we go.' : 'Here we go.');
  setCue('Get ready', 'Count in: 5, 6, 7, 8', `First: <b>${app.timeline.segs[0].move.name}</b>`);
}

function setCue(now, caption, next) {
  $('cue-now').textContent = now;
  $('cue-caption').textContent = caption;
  $('cue-next').innerHTML = next || '';
}

let lastSpoken = '';
let localVoice;
function pickVoice() {
  if (!('speechSynthesis' in window)) return null;
  const vs = speechSynthesis.getVoices().filter((v) => v.localService);
  const lang = (navigator.language || 'en').slice(0, 2);
  return vs.find((v) => v.lang.startsWith(lang) && v.default) || vs.find((v) => v.lang.startsWith(lang)) || vs.find((v) => v.lang.startsWith('en')) || null;
}
if ('speechSynthesis' in window) speechSynthesis.addEventListener?.('voiceschanged', () => { localVoice = pickVoice(); });
/** iOS only allows speech that starts from a tap: speak a silent word inside the tap. */
function primeSpeech() {
  try { if ('speechSynthesis' in window) { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; speechSynthesis.speak(u); } } catch { /* ignore */ }
}
function say(text) {
  $('live').textContent = text; // screen readers always get it
  if (!settings.voice || !('speechSynthesis' in window)) return;
  if (localVoice === undefined) localVoice = pickVoice();
  if (!localVoice) return; // only on-device voices: nothing leaves this device
  if (text === lastSpoken && speechSynthesis.speaking) return;
  lastSpoken = text;
  try {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.voice = localVoice;
    u.rate = 1.08; u.pitch = 1.05; u.volume = 0.9;
    speechSynthesis.speak(u);
  } catch { /* some browsers block speech; captions still show */ }
}

function playTick(t) {
  const tl = app.timeline;
  const at = timelineAt(tl, t);
  // progress bar
  const total = (tl.totalBeats + tl.countIn) * 60 / tl.bpm;
  $('hud-progress').style.width = `${Math.min(100, (t / total) * 100)}%`;

  // per beat
  const beatAbs = Math.floor((t * tl.bpm) / 60);
  if (beatAbs !== app.lastBeat && t >= 0) {
    app.lastBeat = beatAbs;
    const strong = beatAbs % 4 === 0 ? 1 : 0.6;
    futureView.beat(strong); coachView?.beat(strong);
    const n = (beatAbs % 8);
    document.querySelectorAll('#counts i').forEach((el, i) => { el.classList.toggle('on', i <= n); el.classList.toggle('one', i === 0 && n === 0); });
    if (at.phase === 'countin') {
      const left = tl.countIn - beatAbs;
      if (left <= 4 && left >= 1) $('cue-caption').textContent = `Starting in ${left}`;
    }
  }

  // new move: announce it two beats early, show it on time
  if (at.phase === 'move' || at.phase === 'countin') {
    let upcoming = -1;
    if (at.phase === 'countin' && at.beat > -2.5) upcoming = 0;
    else if (at.phase === 'move' && at.next && at.beatsLeft <= 2) upcoming = at.segIndex + 1;
    if (upcoming >= 0 && upcoming !== app.announced) {
      app.announced = upcoming;
      say(tl.segs[upcoming].move.name);
    }
    if (at.phase === 'move' && at.segIndex !== app.lastSeg) {
      app.lastSeg = at.segIndex;
      const m = at.seg.move;
      const nxt = at.next ? `Next: <b>${at.next.move.name}</b>` : 'Last move!';
      setCue(m.name, m.cue, nxt);
    }
  }

  // scoring
  if (at.phase === 'move') {
    const seenRecently = app.camera && performance.now() - app.lastSeen < 400 && app.userDirs;
    let sim = null;
    if (seenRecently) {
      const opts = { seated: settings.seated, weights: moveWeights(at.seg.move, settings.seated) };
      sim = app.matcher.match(app.userDirs, (tt) => dirsFromSpec(coachSpecAt(tl, tt, { seated: settings.seated })), t, opts);
      app.stats.lastSim = sim;
    }
    const closed = app.camera ? app.keeper.push(at.beat, sim, at.seg.move.name) : null;
    if (closed && closed.beat % 2 === 1) showFeedback(closed.grade);
    const score = app.keeper.score;
    $('score').textContent = app.camera ? score : '–';
    $('score-ring').style.strokeDashoffset = String(169.6 * (1 - (app.camera ? score : 0) / 100));
    const combo = app.keeper.combo;
    $('combo').textContent = combo >= 4 ? `${combo}× combo` : '';
    $('combo').classList.toggle('on', combo >= 4);
  }

  if (at.phase === 'done' && at.beat > tl.totalBeats + 2) finishSession();
}

let fbTimer = 0;
function showFeedback(grade) {
  const el = $('feedback');
  el.className = 'feedback';
  void el.offsetWidth;
  el.textContent = grade.word;
  el.classList.add('show', grade.tone);
  clearTimeout(fbTimer);
  fbTimer = setTimeout(() => el.classList.remove('show'), 800);
  if (grade.tone === 'perfect' && app.keeper.combo > 0 && app.keeper.combo % 8 === 0) music.chime(0.05);
}

function finishSession() { endSession(); }
function endEarly() { endSession(); }

function endSession() {
  if (app.mode !== 'play' && app.mode !== 'paused') return;
  const t = music.now();
  music.stop();
  music.resume();
  const tl = app.timeline;
  const secs = Math.max(0, t - (tl.countIn * 60) / tl.bpm);
  const sum = app.keeper.summary();
  const usedCamera = app.camera;
  const tracked = app.keeper.trackedShare;
  app.last = { secs, sum, usedCamera, tracked, routine: tl.routine.id, recorded: false };
  stopCamera(); // the camera goes off as soon as the dance ends
  let rec = null;
  // a day counts when we actually saw you dance for most of it
  if (usedCamera && tracked >= 0.5) rec = recordLast();
  showResults(app.last, rec);
}

function recordLast() {
  const L = app.last;
  if (L.recorded) return null;
  L.recorded = true;
  const rec = progress.recordSession(prog, { minutes: L.secs / 60, score: L.usedCamera ? L.sum.score : 0, routine: L.routine });
  prog = rec.state;
  progress.save(prog);
  return rec;
}

function showResults(L, rec) {
  setMode('results');
  $('combo').classList.remove('on');
  $('feedback').className = 'feedback';
  const { sum, secs, usedCamera } = L;
  const stars = usedCamera ? starsFor(sum.score) : 0;
  $('stars').innerHTML = usedCamera ? '★'.repeat(stars) + `<span class="dim">${'★'.repeat(3 - stars)}</span>` : '';
  $('stars').setAttribute('aria-label', usedCamera ? `${stars} of 3 stars` : '');
  $('stars').setAttribute('role', 'img');
  $('r-score').textContent = usedCamera ? `${sum.score}` : '–';
  $('r-combo').textContent = usedCamera ? `${sum.bestCombo}` : '–';
  $('r-min').textContent = secs < 60 ? `${Math.round(secs)} s` : `${(secs / 60).toFixed(1)} min`;
  const longEnough = secs >= 45;
  $('btn-count').hidden = !longEnough || !!rec;
  if (usedCamera && !rec && longEnough) {
    $('r-moves').textContent = `We could see you for ${Math.round(L.tracked * 100)}% of the dance, so today is not counted yet. If you were dancing out of view, say so and it counts.`;
  } else if (usedCamera) {
    $('r-moves').textContent = sum.best
      ? `Your strongest move: ${sum.best.name}.${sum.practice && sum.practice.name !== sum.best.name ? ` Next time, play with ${sum.practice.name}.` : ''} Camera is off now.`
      : 'Camera is off now.';
  } else if (!rec) {
    $('r-moves').textContent = longEnough
      ? 'Camera was off, so there is no match score. Did you dance along? Tell us and today counts.'
      : 'Dance for 45 seconds or more to count a day.';
  } else {
    $('r-moves').textContent = 'Counted. Thanks for being honest.';
  }
  const counted = rec ? rec.counted : false;
  $('results-title').textContent = counted ? 'You showed up.' : usedCamera ? 'Nice warm-up.' : 'Nice one.';
  if (usedCamera && !longEnough) $('r-moves').textContent += ' Dance for 45 seconds or more to count a day.';
  renderWeek();
  const st = progress.streak(prog.days);
  $('r-streak').textContent = `${st} day${st === 1 ? '' : 's'}`;
  if (rec && rec.leveledUp) {
    $('levelup').hidden = false;
    $('levelup-text').textContent = `Future You is now ${rec.after.title}: ${rec.after.unlock.toLowerCase()}.`;
    music.chime(0.09);
    say(`Level up. ${rec.after.unlock}.`);
  } else {
    $('levelup').hidden = true;
    if (rec) say(counted ? 'You showed up. Nice work.' : 'Nice warm-up.');
  }
  const nl = progress.nextLevel(prog.days.length);
  const cur = progress.levelFor(prog.days.length);
  if (nl) {
    const need = nl.days - prog.days.length;
    $('next-level-text').textContent = `Next: ${nl.title}, ${nl.unlock.toLowerCase()}. Dance on ${need} more day${need === 1 ? '' : 's'}.`;
    $('next-level-bar').style.width = `${Math.round(((prog.days.length - cur.days) / (nl.days - cur.days)) * 100)}%`;
  } else {
    $('next-level-text').textContent = 'Future You is fully lit. Keep the streak going.';
    $('next-level-bar').style.width = '100%';
  }
  futureView.setLevel(levelNow());
  $('future-title').textContent = app.peek ? 'Month One You' : progress.levelFor(prog.days.length).title;
  updateLevelChip();
}

/** The last 14 days as dots, so a streak is something you can see. */
function renderWeek() {
  const box = $('week');
  box.innerHTML = '';
  const set = new Set(prog.days);
  const d = new Date();
  d.setDate(d.getDate() - 13);
  for (let i = 0; i < 14; i++) {
    const k = progress.dayKey(d);
    const el = document.createElement('i');
    if (set.has(k)) el.className = 'on';
    if (i === 13) el.classList.add('today');
    el.title = k + (set.has(k) ? ': danced' : '');
    box.appendChild(el);
    d.setDate(d.getDate() + 1);
  }
  box.setAttribute('aria-label', `Danced on ${prog.days.filter((k) => k >= progress.dayKey(new Date(Date.now() - 13 * 864e5))).length} of the last 14 days`);
}

/** A daily calendar reminder, made on this device as an .ics file. Nothing is sent anywhere. */
function downloadReminder() {
  const now = new Date();
  now.setDate(now.getDate() + 1);
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = (x) => `${x.getFullYear()}${pad(x.getMonth() + 1)}${pad(x.getDate())}T${pad(x.getHours())}${pad(x.getMinutes())}00`;
  const end = new Date(now.getTime() + 10 * 60000);
  const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Future You//EN', 'BEGIN:VEVENT',
    `UID:futureyou-${Date.now()}@local`, `DTSTAMP:${stamp(new Date())}`, `DTSTART:${stamp(now)}`, `DTEND:${stamp(end)}`,
    'RRULE:FREQ=DAILY', 'SUMMARY:Dance with Future You', 'DESCRIPTION:A few minutes is enough. https://kartikey54.github.io/future-you/',
    'BEGIN:VALARM', 'TRIGGER:-PT0M', 'ACTION:DISPLAY', 'DESCRIPTION:Time to dance with Future You', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([ics], { type: 'text/calendar' }));
  a.download = 'future-you-daily.ics';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  toast('Saved a daily reminder for this time. Open it to add it to your calendar.');
}

function togglePause() {
  if (app.mode === 'play') { music.pause(); setMode('paused'); speechSynthesis?.cancel?.(); }
  else if (app.mode === 'paused') { music.resume(); setMode('play'); }
}

// ---------------- colours from camera (opt-in) ----------------
function matchMyColours() {
  if (!app.camera || !lastRes) { toast('Turn on your camera and stand in view first.'); return; }
  const video = $('video');
  const c = document.createElement('canvas');
  c.width = 160; c.height = Math.round((160 * video.videoHeight) / video.videoWidth) || 120;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(video, 0, 0, c.width, c.height);
  const im = lastRes.image;
  const avg = (x, y, r) => {
    const px = Math.round(x * c.width), py = Math.round(y * c.height);
    const d = g.getImageData(Math.max(0, px - r), Math.max(0, py - r), r * 2, r * 2).data;
    let R = 0, G = 0, B = 0, n = 0;
    for (let i = 0; i < d.length; i += 4) { R += d[i]; G += d[i + 1]; B += d[i + 2]; n++; }
    return [R / n, G / n, B / n];
  };
  const torso = avg((im[11].x + im[12].x + im[23].x + im[24].x) / 4, (im[11].y * 0.6 + im[23].y * 0.4), 6);
  const face = avg(im[0].x, im[0].y + 0.01, 2);
  const shoulderW = Math.abs(im[11].x - im[12].x);
  const hair = avg(im[0].x, Math.max(0.01, im[0].y - shoulderW * 0.55), 2);
  g.clearRect(0, 0, c.width, c.height); // forget the frame
  const hex = (rgb, minL = 0) => {
    let [r, gg, b] = rgb;
    const l = 0.2126 * r + 0.7152 * gg + 0.0722 * b;
    if (l < minL) { const k = minL / Math.max(1, l); r = Math.min(255, r * k); gg = Math.min(255, gg * k); b = Math.min(255, b * k); }
    return '#' + [r, gg, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
  };
  settings.palette = { outfit: hex(torso, 70), body: hex(face, 60), hair: hex(hair, 25) };
  applySettings();
  toast('Future You now wears your colours. Nothing was saved except three colour codes.');
}

let toastTimer = 0;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 3200);
}

// ---------------- main loop ----------------
let lastFrame = performance.now();
let fpsAcc = 0, fpsN = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, (now - lastFrame) / 1000);
  lastFrame = now;
  fpsAcc += dt; fpsN++;
  if (fpsAcc > 1) { app.stats.fps = Math.round(fpsN / fpsAcc); fpsAcc = 0; fpsN = 0; if (app.camera && app.tracker) $('ondevice-text').textContent = `On this device · ${app.stats.delegate}${app.tracker.mode === 'worker' ? ' worker' : ''} · ${Math.round(app.stats.detectMs)} ms`; }
  app.stats.frames++;

  track(now);

  // the coach clock: music during play, a free-running loop otherwise
  let t, tl = app.timeline;
  const playing = app.mode === 'play' || app.mode === 'paused';
  if (playing) t = music.now();
  else {
    tl = introTimeline;
    const loopLen = (tl.totalBeats * 60) / tl.bpm;
    t = (tl.countIn * 60) / tl.bpm + ((now / 1000) % loopLen);
    const b = Math.floor((t * tl.bpm) / 60);
    if (b !== app.idleBeat) { app.idleBeat = b; futureView.beat(b % 4 === 0 ? 1 : 0.5); }
  }
  const coachDirs = dirsFromSpec(coachSpecAt(tl, t, { seated: settings.seated }));
  const beatPhase = (t * tl.bpm) / 60;

  // how much Future You follows the camera (eases in and out, never snaps)
  const seen = app.camera && app.userDirs && now - app.lastSeen < 600;
  const target = seen && app.mode !== 'intro' ? 1 : 0;
  app.presence += (target - app.presence) * Math.min(1, dt * 4);
  const src = app.presence > 0.01 && app.userDirs ? blendDirs(coachDirs, app.userDirs, app.presence) : coachDirs;
  const lvl = app.mode === 'intro' ? 10 : levelNow();
  futureView.render(enhanceDirs(src, lvl, beatPhase, settings.reduced), dt);
  if (playing && coachView) coachView.render(coachDirs, dt);
  updateFutureState();

  if (app.mode === 'setup') frameCheck();
  if (app.mode === 'play') playTick(t);
}
const introTimeline = buildTimeline(ROUTINES[0]);

// ---------------- wiring ----------------
function safeJSON(s) { try { return JSON.parse(s) || {}; } catch { return {}; } }

async function openCameraFlow() {
  $('setup-error').textContent = '';
  primeSpeech();
  setMode('setup');
  music.unlock().catch(() => {});
  try {
    $('setup-hint').textContent = 'Opening your camera…';
    await startCamera();
  } catch (e) {
    const denied = e && (e.name === 'NotAllowedError' || e.name === 'SecurityError');
    $('setup-error').textContent = denied
      ? 'Camera permission was not given. You can allow it in the address bar, or dance in watch mode.'
      : `Could not start the camera (${e?.message || e}). You can still dance in watch mode.`;
    $('btn-ready').textContent = 'Dance without camera';
  }
}
$('start-camera').addEventListener('click', openCameraFlow);
$('start-watch').addEventListener('click', () => { primeSpeech(); stopCamera(); startPlay(); });
$('btn-ready').addEventListener('click', () => { primeSpeech(); startPlay(); });
$('btn-again').addEventListener('click', () => { if (app.last?.usedCamera) openCameraFlow(); else { primeSpeech(); startPlay(); } });
$('btn-remind').addEventListener('click', downloadReminder);
$('btn-count').addEventListener('click', () => { const rec = recordLast(); if (rec) showResults(app.last, rec); });
$('btn-menu').addEventListener('click', () => { setMode('intro'); });
$('btn-pause').addEventListener('click', togglePause);
$('btn-resume').addEventListener('click', togglePause);
$('btn-quit').addEventListener('click', () => endEarly());

const openSettings = (open) => {
  $('settings').hidden = !open;
  $('btn-settings').setAttribute('aria-expanded', String(open));
  if (open) $('btn-close-settings').focus(); else $('btn-settings').focus();
};
$('btn-settings').addEventListener('click', () => openSettings($('settings').hidden));
$('btn-close-settings').addEventListener('click', () => openSettings(false));

const bind = (id, key, after) => $(id).addEventListener('change', (e) => { settings[key] = e.target.type === 'checkbox' ? e.target.checked : e.target.value; after?.(); applySettings(); });
bind('s-seated', 'seated', () => { app.smoother.reset(); });
bind('opt-seated', 'seated', () => { app.smoother.reset(); });
const relayout = () => { if (app.timeline && (app.mode === 'play' || app.mode === 'paused')) { const r = app.timeline.routine; app.timeline = buildTimeline(r, { lowImpact: settings.lowImpact }); app.lastSeg = -1; app.announced = -1; } };
bind('s-low', 'lowImpact', relayout);
bind('opt-low', 'lowImpact', relayout);
bind('s-captions', 'captions');
bind('s-voice', 'voice', () => { if (!settings.voice) speechSynthesis?.cancel?.(); });
bind('s-reduced', 'reduced');
bind('s-music', 'music');
bind('s-shy', 'shy');
bind('s-skeleton', 'skeleton');
$('s-volume').addEventListener('input', (e) => { settings.volume = Number(e.target.value); applySettings(); });
document.querySelectorAll('input[name=build]').forEach((r) => r.addEventListener('change', () => { settings.build = r.value; applySettings(); }));
$('btn-match-me').addEventListener('click', matchMyColours);
$('btn-match-setup').addEventListener('click', matchMyColours);
$('s-peek').addEventListener('change', (e) => { app.peek = e.target.checked; setMode(app.mode); });
$('btn-reset').addEventListener('click', () => {
  if (!confirm('Reset your days, streak and level? This cannot be undone.')) return;
  prog = progress.emptyState(); progress.save(prog); settings.palette = null;
  futureView.setPalette({ body: '#f2c9a8', outfit: '#5b3cff', hair: '#2a1d3a' });
  applySettings(); setMode(app.mode); toast('Progress reset.');
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('settings').hidden) { openSettings(false); return; }
  if (e.key === 'Tab' && !$('settings').hidden) {
    // keep focus inside the settings panel while it is open
    const f = [...$('settings').querySelectorAll('button, input, a')].filter((x) => !x.disabled && x.offsetParent);
    if (f.length && e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
    else if (f.length && !e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
    return;
  }
  if (e.target.closest?.('input, textarea, select')) return;
  if (e.code === 'Space' && (app.mode === 'play' || app.mode === 'paused')) { e.preventDefault(); togglePause(); }
  else if (e.key === 'Escape') { if (!$('settings').hidden) openSettings(false); else if (app.mode === 'play') togglePause(); }
  else if (e.key === 'm' || e.key === 'M') { settings.music = !settings.music; applySettings(); toast(settings.music ? 'Music on' : 'Music off'); }
});
document.addEventListener('visibilitychange', () => { if (document.hidden && app.mode === 'play') togglePause(); });

buildRoutineList();
applySettings();
setMode('intro');
requestAnimationFrame(frame);
