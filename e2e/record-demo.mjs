// Records the demo video: a real run of the app in Chromium (GPU), with a CC0 dance clip as the camera.
// The clip is labelled on screen and blurred with the app's shy mode. Also renders the app's own
// soundtrack offline so the video has the real music. Output: <out>/raw.webm, phone.webm, music.wav, times.json
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const url = arg('url', 'http://127.0.0.1:8741/');
const clip = path.resolve(arg('clip', '../media/testclip/synthetic.mjpeg'));
const realClip = path.resolve(arg('real', '../media/testclip/dancer.mjpeg'));
const out = path.resolve(arg('out', '../media/demo'));
fs.mkdirSync(out, { recursive: true });

const launch = (file = clip) => chromium.launch({
  channel: 'chromium',
  args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${file}`, '--autoplay-policy=no-user-gesture-required'],
});

const label = async (page, text) => page.evaluate((text) => {
  const d = document.createElement('div');
  d.textContent = text;
  d.id = 'testcam-label';
  d.style.cssText = 'position:absolute;left:14px;top:52px;z-index:9;font:700 13px system-ui;padding:6px 10px;border-radius:10px;background:rgba(0,0,0,.6);color:#fff';
  document.querySelector('.panel.you').appendChild(d);
}, text);

const only = arg('only', '');
const times = only ? JSON.parse(fs.readFileSync(`${out}/times.json`, 'utf8')) : {};
// ---------- main desktop run ----------
if (!only || only === 'main') {
  const browser = await launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1, permissions: ['camera'], recordVideo: { dir: out, size: { width: 1280, height: 720 } } });
  const page = await ctx.newPage();
  const T0 = Date.now();
  const mark = (k) => (times[k] = (Date.now() - T0) / 1000);
  await page.goto(url, { waitUntil: 'load' });
  // render the soundtrack in the page with the app's own composer
  const wavB64 = await page.evaluate(async () => {
    const { Music } = await import('./js/music.js');
    const { ROUTINES, buildTimeline } = await import('./js/routines.js');
    const r = ROUTINES[0];
    const tl = buildTimeline(r);
    const buf = await Music.renderOffline({ bpm: r.bpm, seed: r.seed, countIn: tl.countIn, totalBeats: tl.totalBeats });
    const ch = [buf.getChannelData(0), buf.getChannelData(1)];
    const n = buf.length, bytes = new DataView(new ArrayBuffer(44 + n * 4));
    const w = (o, s) => [...s].forEach((c, i) => bytes.setUint8(o + i, c.charCodeAt(0)));
    w(0, 'RIFF'); bytes.setUint32(4, 36 + n * 4, true); w(8, 'WAVEfmt '); bytes.setUint32(16, 16, true); bytes.setUint16(20, 1, true); bytes.setUint16(22, 2, true);
    bytes.setUint32(24, buf.sampleRate, true); bytes.setUint32(28, buf.sampleRate * 4, true); bytes.setUint16(32, 4, true); bytes.setUint16(34, 16, true); w(36, 'data'); bytes.setUint32(40, n * 4, true);
    for (let i = 0; i < n; i++) for (let c = 0; c < 2; c++) bytes.setInt16(44 + i * 4 + c * 2, Math.max(-1, Math.min(1, ch[c][i])) * 32767, true);
    let s = ''; const u8 = new Uint8Array(bytes.buffer);
    for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
    return btoa(s);
  });
  fs.writeFileSync(`${out}/music.wav`, Buffer.from(wavB64, 'base64'));
  mark('intro');
  await page.waitForTimeout(9000);
  await page.click('#btn-settings'); await page.uncheck('#s-voice'); await page.click('#btn-close-settings');
  mark('camera');
  await page.click('#start-camera');
  await page.waitForFunction(() => window.__fyd.stats.poseFrames > 3, null, { timeout: 60000 });
  await label(page, 'Test camera: a rendered stand-in performer (synthetic), not a real person');
  // the performer raises a hand, which starts the dance hands-free
  await page.waitForFunction(() => window.__fyd.mode === 'play', null, { timeout: 60000 });
  mark('ready');
  // when does beat 0 of the count-in sound, in video time?
  const lead = await page.evaluate(() => (window.__fyd.music.t0 - window.__fyd.music.ctx.currentTime) * 1000);
  times.music = (Date.now() - T0 + lead) / 1000 - 0.25; // music.wav has 0.25 s of lead-in before beat 0
  await page.waitForFunction(() => window.__fyd.mode === 'results', null, { timeout: 120000 });
  await page.evaluate(() => document.getElementById('testcam-label')?.remove()); // the camera is off now
  mark('results');
  await page.waitForTimeout(7000);
  mark('settings');
  await page.click('#btn-settings');
  await page.waitForTimeout(1500);
  await page.check('#s-seated');
  await page.waitForTimeout(800);
  await page.click('#btn-close-settings');
  mark('seated');
  await page.waitForTimeout(6000);
  mark('end');
  times.stats = await page.evaluate(() => ({ fps: window.__fyd.stats.fps, detectMs: Math.round(window.__fyd.stats.detectMs), delegate: window.__fyd.stats.delegate, mode: window.__fyd.stats.trackerMode, score: window.__fyd.keeper.score }));
  const vpath = await page.video().path();
  await ctx.close(); await browser.close();
  fs.renameSync(vpath, `${out}/raw.webm`);
}

// ---------- a real person (CC0 clip), blurred ----------
if (!only || only === 'real') {
  const browser = await launch(realClip);
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1, permissions: ['camera'], recordVideo: { dir: out, size: { width: 1280, height: 720 } } });
  const page = await ctx.newPage();
  const TP = Date.now();
  await page.goto(url, { waitUntil: 'load' });
  await page.click('#btn-settings'); await page.check('#s-shy'); await page.click('#btn-close-settings');
  await page.click('#start-camera');
  await page.waitForFunction(() => window.__fyd.stats.poseFrames > 3, null, { timeout: 60000 });
  await label(page, 'Test camera: public-domain (CC0) dance clip of a real dancer, blurred by shy mode');
  const T1 = Date.now();
  await page.waitForTimeout(9000);
  times.realStart = (T1 - TP) / 1000; times.realLen = (Date.now() - T1) / 1000;
  const vpath = await page.video().path();
  await ctx.close(); await browser.close();
  fs.renameSync(vpath, `${out}/real.webm`);
}

// ---------- phone layout, watch mode ----------
if (!only || only === 'phone') {
  const browser = await launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, recordVideo: { dir: out, size: { width: 390, height: 844 } } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.error('pageerror', String(e)));
  page.on('console', (m) => m.type() === 'error' && console.error('console', m.text()));
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(() => document.querySelectorAll('.routine').length === 3, null, { timeout: 30000 });
  await page.waitForTimeout(3500);
  await page.tap('#start-watch');
  await page.waitForTimeout(9000);
  const vpath = await page.video().path();
  await ctx.close(); await browser.close();
  fs.renameSync(vpath, `${out}/phone.webm`);
}
fs.writeFileSync(`${out}/times.json`, JSON.stringify(times, null, 2));
console.log(JSON.stringify(times));
