// Camera picking that copes with dead cameras.
// Some laptops list a built-in camera that opens fine but only ever sends black (or frozen) frames.
// We open the best camera, look at a few tiny frames, and move on to the next one if it shows nothing.
// Nothing here leaves the device: frames are 32x18 pixels, read and thrown away.

const SAVE_KEY = 'fy.cam';
const DEAD_KEY = 'fy.deadCams';
const DEAD_TTL = 7 * 864e5;

const EXTERNAL = /usb|external|emeet|logi|c9\d\d|brio|webcam|elgato|obsbot|insta360|camo/i;
const BUILTIN = /facetime|built-in|builtin|integrated/i;
const VIRTUAL = /virtual|\bobs\b|snap camera|droidcam|manycam/i;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const store = globalThis.localStorage;
const readJSON = (k, d) => { try { return JSON.parse(store?.getItem(k)) ?? d; } catch { return d; } };
const writeJSON = (k, v) => { try { store?.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };

export function loadSaved() { return readJSON(SAVE_KEY, null); }
export function saveCam(patch) {
  const cur = loadSaved() || {};
  const next = { ...cur, ...patch };
  writeJSON(SAVE_KEY, next);
  return next;
}
export function loadDead(now = Date.now()) {
  return readJSON(DEAD_KEY, []).filter((d) => now - (d.at || 0) < DEAD_TTL);
}
function markDead(dev) {
  if (!dev) return;
  const list = loadDead().filter((d) => d.deviceId !== dev.deviceId && (!dev.label || d.label !== dev.label));
  list.push({ deviceId: dev.deviceId, label: dev.label || '', at: Date.now() });
  writeJSON(DEAD_KEY, list);
}
function clearDead(dev) {
  writeJSON(DEAD_KEY, loadDead().filter((d) => d.deviceId !== dev.deviceId && (!dev.label || d.label !== dev.label)));
}
export function isKnownDead(dev, dead = loadDead()) {
  return dead.some((d) => d.deviceId === dev.deviceId || (dev.label && d.label === dev.label));
}

/** Short, human label for a camera ("EMEET SmartCam S600 (328f:00c0)" becomes "EMEET SmartCam S600"). */
export function niceLabel(label, i = 0) {
  const s = String(label || '').split(/[\\/]/).pop().replace(/\.[a-z0-9]{2,5}$/i, '')
    .replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)\s*$/i, '').replace(/\s*\((built-in|usb|front|back)\)\s*$/i, '').trim();
  // raw ids and test devices read as noise: show a plain number instead
  if (!s || /^(fake_device_\d+|synthetic|dancer|default|camera\s*\d*|video\d*|[0-9a-f]{12,})$/i.test(s) || /^[\w-]{24,}$/.test(s)) return `Camera ${i + 1}`;
  return s;
}

/** Order cameras: saved one first, then USB-style cameras, others, built-in, virtual, known-dead last. Pure. */
export function rankDevices(devices, { savedLabel = '', dead = [] } = {}) {
  const rank = (d) => {
    if (isKnownDead(d, dead)) return 9;
    if (savedLabel && d.label === savedLabel) return 0;
    if (VIRTUAL.test(d.label)) return 5;
    if (EXTERNAL.test(d.label)) return 1;
    if (BUILTIN.test(d.label)) return 4;
    return 2;
  };
  return devices.map((d, i) => ({ d, i, r: rank(d) })).sort((a, b) => a.r - b.r || a.i - b.i).map((x) => x.d);
}

// ---------- frame sampling ----------
let sampleCanvas = null;
/** Mean luma, its spread and a coarse hash of a 32x18 copy of the current frame. */
export function sampleFrame(video) {
  if (!video || video.readyState < 2 || !video.videoWidth) return null;
  if (!sampleCanvas) {
    sampleCanvas = document.createElement('canvas');
    sampleCanvas.width = 32; sampleCanvas.height = 18;
  }
  const g = sampleCanvas.getContext('2d', { willReadFrequently: true });
  try { g.drawImage(video, 0, 0, 32, 18); } catch { return null; }
  const d = g.getImageData(0, 0, 32, 18).data;
  return statsFromRGBA(d);
}

/** Stats for an RGBA pixel array. Exported for tests. */
export function statsFromRGBA(d) {
  const n = d.length / 4;
  let sum = 0, sum2 = 0, hash = 2166136261;
  const lum = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const y = 0.2126 * d[i * 4] + 0.7152 * d[i * 4 + 1] + 0.0722 * d[i * 4 + 2];
    lum[i] = y; sum += y; sum2 += y * y;
    hash = Math.imul(hash ^ (y >> 4), 16777619) >>> 0;
  }
  const mean = sum / n;
  const sd = Math.sqrt(Math.max(0, sum2 / n - mean * mean));
  return { mean, sd, hash, lum };
}

const isBlack = (s) => s.mean < 8 && s.sd < 3;
const isFlat = (s) => s.sd < 2;

/**
 * Decide from a run of samples whether a camera is alive. Pure.
 * samples: [{mean, sd, hash}], advanced: seconds the video clock moved, muted: track muted the whole time.
 */
export function classify(samples, { advanced = 1, muted = false, ended = false } = {}) {
  if (ended) return { alive: false, reason: 'ended' };
  if (!samples.length) return { alive: false, reason: 'nodata' };
  if (muted) return { alive: false, reason: 'muted' };
  const n = samples.length;
  const need = Math.max(1, Math.ceil(n * (10 / 12)));
  const black = samples.filter(isBlack).length;
  if (black >= need) return { alive: false, reason: 'black' };
  const flat = samples.filter(isFlat).length;
  if (flat >= need) return { alive: false, reason: 'flat' };
  const same = samples.every((s) => s.hash === samples[0].hash);
  const maxSd = Math.max(...samples.map((s) => s.sd));
  if (n >= 4 && same && maxSd < 4 && advanced < 0.2) return { alive: false, reason: 'frozen' };
  const mean = samples.reduce((a, s) => a + s.mean, 0) / n;
  return { alive: true, reason: mean < 45 ? 'dim' : 'ok', mean };
}

/** Watch a stream for up to 1.8 s (plus an optional grace) and say whether it shows a picture. */
export async function probe(stream, { grace = false, onStatus = () => {} } = {}) {
  const track = stream.getVideoTracks()[0];
  if (!track || track.readyState === 'ended') return { alive: false, reason: 'ended' };
  const v = document.createElement('video');
  v.muted = true; v.playsInline = true; v.autoplay = true;
  v.srcObject = stream;
  try {
    const loaded = new Promise((r) => { v.onloadeddata = () => r(true); });
    v.play().catch(() => {});
    const ok = await Promise.race([loaded, sleep(2500).then(() => false)]);
    if (!ok || !v.videoWidth) return { alive: false, reason: 'nodata' };
    const run = async (count) => {
      const samples = [];
      const t0 = v.currentTime;
      let mutedSince = track.muted ? performance.now() : 0;
      let mutedLong = false;
      for (let i = 0; i < count; i++) {
        await sleep(150);
        if (track.readyState === 'ended') return { alive: false, reason: 'ended' };
        if (track.muted) { mutedSince ||= performance.now(); if (performance.now() - mutedSince > 1500) mutedLong = true; } else mutedSince = 0;
        const s = sampleFrame(v);
        if (s) samples.push(s);
        // early yes: three good frames that differ cannot add up to a dead camera
        const good = samples.filter((x) => !isBlack(x) && !isFlat(x));
        if (good.length >= 3 && new Set(samples.map((x) => x.hash)).size > 1) return classify(samples, { advanced: v.currentTime - t0 });
        // early no: enough black or flat frames already
        if (samples.length - good.length >= Math.ceil(count * (10 / 12))) break;
      }
      return classify(samples, { advanced: v.currentTime - t0, muted: mutedLong });
    };
    let res = await run(12);
    if (!res.alive && grace && res.reason !== 'ended') {
      onStatus('Is the lens covered?');
      const again = await run(10);
      if (again.alive) res = again;
    }
    return res;
  } finally {
    v.pause(); v.srcObject = null;
  }
}

// ---------- opening ----------
const coarse = () => globalThis.matchMedia?.('(pointer: coarse)').matches;
const baseVideo = () => ({ width: { ideal: 640 }, height: { ideal: 480 }, ...(coarse() ? { facingMode: 'user' } : {}) });

async function gum(video) {
  return navigator.mediaDevices.getUserMedia({ video, audio: false });
}

/** Open one device. An impossible constraint retries once with no constraints. */
export async function openDevice(deviceId) {
  try {
    return await gum(deviceId ? { ...baseVideo(), deviceId: { exact: deviceId } } : baseVideo());
  } catch (e) {
    if (e?.name === 'OverconstrainedError') return gum(deviceId ? { deviceId: { exact: deviceId } } : true);
    throw e;
  }
}

function describe(stream, devices = []) {
  const track = stream.getVideoTracks()[0];
  const settings = track?.getSettings?.() || {};
  const dev = devices.find((d) => d.deviceId === settings.deviceId);
  return { deviceId: settings.deviceId || dev?.deviceId || '', label: track?.label || dev?.label || '' };
}

export async function listCameras() {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  const all = await navigator.mediaDevices.enumerateDevices();
  const dead = loadDead();
  const vids = all.filter((d) => d.kind === 'videoinput');
  const saved = loadSaved();
  return vids.map((d, i) => {
    // no label yet (before permission) or a test device: use the name we saved, else a plain one
    let name = niceLabel(d.label, i);
    if (/^Camera \d+$/.test(name) && saved?.label && (saved.deviceId === d.deviceId || !d.label)) name = niceLabel(saved.label, i);
    if (/^Camera \d+$/.test(name) && vids.length === 1) name = 'This device\u2019s camera';
    return { deviceId: d.deviceId, label: d.label, name, dead: isKnownDead(d, dead) };
  });
}

const stop = (s) => s?.getTracks().forEach((t) => t.stop());

/**
 * Open the camera most likely to work.
 * Returns { stream, deviceId, label, skipped: [labels of cameras that showed nothing] }.
 * Throws the browser error (NotAllowedError and so on), or { name: 'DeadCameraError' } when no camera shows a picture.
 */
export async function openBestCamera({ onStatus = () => {}, preferId = null } = {}) {
  if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error('no camera api'), { name: 'NotFoundError' });
  const saved = loadSaved();
  const tried = new Set();
  const skipped = [];
  let first = true;

  const tryStream = async (stream, devices) => {
    const info = describe(stream, devices);
    tried.add(info.deviceId);
    // a covered lens gets a moment of grace, unless another camera is waiting
    const res = await probe(stream, { grace: first && devices.length <= 1, onStatus });
    first = false;
    if (res.alive) {
      clearDead(info);
      saveCam({ deviceId: info.deviceId, label: info.label });
      return { stream, ...info, reason: res.reason };
    }
    stop(stream);
    markDead(info);
    skipped.push(niceLabel(info.label));
    onStatus('This camera shows nothing');
    return null;
  };

  // 1-2: the camera asked for, the saved camera, or the browser's default
  let stream;
  const wanted = preferId || saved?.deviceId;
  try {
    stream = await openDevice(wanted || null);
  } catch (e) {
    if (wanted && (e?.name === 'NotFoundError' || e?.name === 'OverconstrainedError')) stream = await openDevice(null);
    else throw e;
  }
  let devices = [];
  try { devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput'); } catch { /* ignore */ }

  // the saved id changed (Safari rotates ids): match it by label instead
  const opened = describe(stream, devices);
  if (!preferId && saved?.label && opened.label !== saved.label) {
    const same = devices.find((d) => d.label === saved.label);
    if (same) { stop(stream); try { stream = await openDevice(same.deviceId); } catch { stream = await openDevice(null); } }
  }
  // the default camera is one we already know shows nothing: skip straight to a better one
  const now = describe(stream, devices);
  const dead = loadDead();
  const better = rankDevices(devices, { savedLabel: saved?.label, dead }).find((d) => d.deviceId !== now.deviceId && !isKnownDead(d, dead));
  if (!preferId && isKnownDead(now, dead) && better) {
    skipped.push(niceLabel(now.label));
    tried.add(now.deviceId);
    stop(stream);
    try { stream = await openDevice(better.deviceId); } catch { stream = null; }
  }

  if (stream) {
    const ok = await tryStream(stream, devices);
    if (ok) return { ...ok, skipped };
  }
  // 4: walk the rest, best first
  try { devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput'); } catch { /* ignore */ }
  for (const d of rankDevices(devices, { savedLabel: saved?.label, dead: loadDead() })) {
    if (tried.has(d.deviceId)) continue;
    tried.add(d.deviceId);
    let s;
    try { s = await openDevice(d.deviceId); } catch { continue; }
    const ok = await tryStream(s, devices);
    if (ok) return { ...ok, skipped };
  }
  throw Object.assign(new Error('no camera shows a picture'), { name: 'DeadCameraError', skipped });
}

/** A tiny still from a camera for the picker. Uses the live video for the current camera. */
export async function thumbnail(deviceId, liveVideo = null) {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 72;
  const g = c.getContext('2d');
  const grab = (v) => {
    const s = sampleFrame(v);
    try {
      g.save(); g.translate(128, 0); g.scale(-1, 1);
      const vw = v.videoWidth, vh = v.videoHeight, k = Math.max(128 / vw, 72 / vh);
      g.drawImage(v, (128 - vw * k) / 2, (72 - vh * k) / 2, vw * k, vh * k);
      g.restore();
    } catch { /* ignore */ }
    return { url: c.toDataURL('image/jpeg', 0.7), alive: !!s && !isBlack(s) && !isFlat(s) };
  };
  if (liveVideo) return grab(liveVideo);
  let s;
  try { s = await openDevice(deviceId); } catch { return { url: '', alive: false }; }
  const v = document.createElement('video');
  v.muted = true; v.playsInline = true; v.srcObject = s;
  try {
    v.play().catch(() => {});
    await Promise.race([new Promise((r) => { v.onloadeddata = r; }), sleep(2000)]);
    await sleep(350);
    return grab(v);
  } finally { stop(s); v.srcObject = null; }
}

/** Watch the live video once a second. Black or frozen for 2 s calls onDead. Returns a stop function. */
export function watchHealth(video, { onDead = () => {}, onAlive = () => {} } = {}) {
  let bad = 0, prev = null, prevT = -1, dead = false;
  const track = video.srcObject?.getVideoTracks?.()[0];
  const ended = () => { if (!dead) { dead = true; onDead('ended'); } };
  track?.addEventListener('ended', ended);
  const id = setInterval(() => {
    if (document.hidden) return;
    if (track?.readyState === 'ended') { ended(); return; } // a stopped camera is gone at once, no second look needed
    const s = sampleFrame(video);
    const t = video.currentTime;
    let isBad = false;
    if (track?.readyState === 'ended') isBad = true;
    else if (!s) isBad = video.readyState < 2;
    else if (isBlack(s)) isBad = true;
    else if (prev && s.hash === prev.hash && t === prevT) isBad = true; // the picture and its clock both stopped
    prev = s; prevT = t;
    bad = isBad ? bad + 1 : 0;
    if (bad >= 2 && !dead) { dead = true; onDead('black'); }
    else if (!isBad && dead && track?.readyState !== 'ended') { dead = false; onAlive(); }
  }, 1000);
  return () => { clearInterval(id); track?.removeEventListener('ended', ended); };
}

/** Light checks for setup, from the same tiny sample. box: body box in image coords {x0,y0,x1,y1} or null. */
export function lightCheck(video, box) {
  const s = sampleFrame(video);
  if (!s) return null;
  let backlit = false;
  if (box) {
    let inS = 0, inN = 0, edS = 0, edN = 0;
    for (let y = 0; y < 18; y++) for (let x = 0; x < 32; x++) {
      const u = (x + 0.5) / 32, w = (y + 0.5) / 18, l = s.lum[y * 32 + x];
      if (u > box.x0 && u < box.x1 && w > box.y0 && w < box.y1) { inS += l; inN++; }
      else if (x < 3 || x > 28 || y < 2) { edS += l; edN++; }
    }
    if (inN > 6 && edN > 6) backlit = inS / inN < 0.5 * (edS / edN) && edS / edN > 120;
  }
  return { mean: s.mean, sd: s.sd, dark: s.mean < 45, backlit };
}

export async function permissionState() {
  try { const p = await navigator.permissions.query({ name: 'camera' }); return p.state; } catch { return 'unknown'; }
}
export async function onPermissionChange(cb) {
  try { const p = await navigator.permissions.query({ name: 'camera' }); p.onchange = () => cb(p.state); } catch { /* unsupported */ }
}
export function onDeviceChange(cb) {
  navigator.mediaDevices?.addEventListener?.('devicechange', cb);
}
export { stop as stopStream };
