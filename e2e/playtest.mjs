// End-to-end playtest with a fake camera. Chromium plays a recorded clip as the webcam.
// Runs every screen, checks the rules (no dashes, no tech words, no other origins, no console errors)
// and saves a screenshot of each screen.
//
// Usage: node e2e/playtest.mjs [--url http://127.0.0.1:8741/] [--clip ../media/testclip/synthetic.mjpeg]
//        [--out ../design/round-1] [--only first,deadcam,phone,denied,landscape]
// Without --url the files are served straight from this folder inside the browser (no server, no sockets).
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const fromDisk = !process.argv.includes('--url');
const url = arg('url', 'http://localhost:8741/');
const root = path.resolve(new URL('..', import.meta.url).pathname);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.task': 'application/octet-stream', '.woff2': 'font/woff2' };
async function serveFromDisk(ctx) {
  const host = new URL(url).host;
  await ctx.route((u) => u.host === host, async (route) => {
    let p = decodeURIComponent(new URL(route.request().url()).pathname);
    if (p.endsWith('/')) p += 'index.html';
    const f = path.join(root, p);
    if (!f.startsWith(root) || !fs.existsSync(f) || !fs.statSync(f).isFile()) return route.fulfill({ status: 404, body: 'not found' });
    return route.fulfill({ status: 200, contentType: TYPES[path.extname(f)] || 'application/octet-stream', body: fs.readFileSync(f), headers: { 'cache-control': 'no-cache' } });
  });
}
const clip = path.resolve(arg('clip', '../media/testclip/synthetic.mjpeg'));
const out = path.resolve(arg('out', '../design/round-1'));
const only = (arg('only', 'first,deadcam,phone,denied,landscape')).split(',');
fs.mkdirSync(out, { recursive: true });

// real GPU on macOS (Metal) by default; --soft uses software rendering (much slower, timings are not meaningful)
const gpu = process.argv.includes('--soft') ? ['--enable-unsafe-swiftshader'] : process.platform === 'darwin' ? ['--use-angle=metal', '--enable-gpu'] : ['--enable-unsafe-swiftshader'];
const baseArgs = ['--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${clip}`, '--autoplay-policy=no-user-gesture-required', '--ignore-gpu-blocklist', ...gpu];
const failures = [];
const report = {};
const check = (ok, msg) => { if (!ok) { failures.push(msg); console.log(`FAIL ${msg}`); } else console.log(`ok   ${msg}`); };

async function open({ viewport = [1440, 900], fakeUi = true, grant = true, mobile = false, init = null, storage = null } = {}) {
  const browser = await chromium.launch({ headless: true, args: [...baseArgs, ...(fakeUi ? ['--use-fake-ui-for-media-stream'] : [])] });
  const ctx = await browser.newContext({ viewport: { width: viewport[0], height: viewport[1] }, ...(grant ? { permissions: ['camera'] } : {}), deviceScaleFactor: mobile ? 2 : 1, isMobile: mobile, hasTouch: mobile, storageState: storage || undefined });
  if (fromDisk) await serveFromDisk(ctx);
  if (init) await ctx.addInitScript(init);
  const page = await ctx.newPage();
  const errors = [], requests = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); if (process.env.FY_DEBUG) console.log('console', m.type(), m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('request', (r) => requests.push(r.url()));
  return { browser, ctx, page, errors, requests };
}
const shotNames = [];
async function shot(page, name) {
  const f = `${out}/${name}.png`;
  await page.screenshot({ path: f });
  shotNames.push(f);
  await copyRules(page, name);
}
async function copyRules(page, name) {
  const text = await page.evaluate(() => document.body.innerText);
  check(!/[\u2013\u2014]/.test(text), `${name}: no em or en dash on screen`);
  check(!/\bbpm\b|\b\d+\s?ms\b|\bGPU\b|\bworker\b|landmark/i.test(text), `${name}: no tech words on screen`);
}
const screen = (page) => page.evaluate(() => document.body.dataset.screen);
const waitScreen = (page, s, timeout = 60000) => page.waitForFunction((x) => x.split('|').includes(document.body.dataset.screen), s, { timeout });
function closeOut(name, o) {
  const external = o.requests.filter((u) => !u.startsWith(url) && !u.startsWith('data:') && !u.startsWith('blob:'));
  check(external.length === 0, `${name}: no requests to other origins (${external.slice(0, 3).join(', ')})`);
  const errs = o.errors.filter((e) => !/GL Driver|GPU stall/.test(e));
  check(errs.length === 0, `${name}: no console errors (${errs.slice(0, 3).join(' | ')})`);
}

// ---------------- 1. first run on a laptop, then a second visit ----------------
async function firstRun() {
  const o = await open();
  const { page } = o;
  const t0 = Date.now();
  await page.goto(url, { waitUntil: 'load' });
  await waitScreen(page, 'home');
  await page.waitForTimeout(1200);
  report.firstPaintMs = Date.now() - t0;
  await shot(page, 'desk-01-home');
  check(await page.isVisible('#home-first'), 'first run shows the dance picker');
  await page.click('#btn-settings');
  await page.waitForTimeout(600);
  await shot(page, 'desk-02-settings');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  check(await page.isHidden('#settings'), 'Esc closes settings');

  await page.click('#btn-start');
  await waitScreen(page, 'setup');
  await page.waitForTimeout(700);
  await shot(page, 'desk-03-setup-opening');
  await page.waitForFunction(() => window.__fyd.stats.poseFrames > 15, null, { timeout: 60000 });
  await page.waitForTimeout(600);
  await shot(page, 'desk-04-setup');
  const setup = await page.evaluate(() => ({ status: document.getElementById('status-line').textContent, markers: [...document.querySelectorAll('.found-dots i.on')].map((c) => c.id), cam: window.__fyd.camInfo }));
  report.setup = setup;
  // auto start: the ready ring fills when the dancer is in frame (or a raised hand)
  await waitScreen(page, 'countin|play', 45000);
  check(true, 'dance starts with no button once the dancer is in frame');
  await page.waitForTimeout(400);
  await shot(page, 'desk-05-countin');
  await waitScreen(page, 'play', 20000);
  await page.waitForTimeout(9000);
  await shot(page, 'desk-06-play');
  await page.waitForTimeout(8000);
  await shot(page, 'desk-07-play-later');
  // pause and resume
  await page.keyboard.press('Space');
  await waitScreen(page, 'paused');
  await page.waitForTimeout(500);
  await shot(page, 'desk-08-paused');
  await page.click('#btn-resume');
  await waitScreen(page, 'countin|play');
  await waitScreen(page, 'play', 15000);
  // away: the dancer steps out, the music loops a bar, and comes back on its own
  await page.evaluate(() => { window.__fyd.test = { hidePerson: true }; });
  await waitScreen(page, 'away', 8000);
  await page.waitForTimeout(500);
  await shot(page, 'desk-09-away');
  const frozen = await page.evaluate(async () => { const a = window.__fyd.music.now(); await new Promise((r) => setTimeout(r, 800)); return Math.abs(window.__fyd.music.now() - a) < 0.01; });
  check(frozen, 'the dance clock stands still while you are away');
  await page.evaluate(() => { window.__fyd.test = {}; });
  await waitScreen(page, 'countin|play', 10000);
  check(true, 'stepping back in resumes with a count-in');
  await waitScreen(page, 'play', 15000);
  // finish the dance
  await waitScreen(page, 'results', 120000);
  await page.waitForTimeout(1600);
  await shot(page, 'desk-10-results-reveal');
  await page.waitForFunction(() => !document.getElementById('results').hidden, null, { timeout: 8000 });
  await page.waitForTimeout(700);
  await shot(page, 'desk-11-results');
  const res = await page.evaluate(() => ({
    title: document.getElementById('results-title').textContent, hero: document.getElementById('hero-word').textContent + ' ' + document.getElementById('hero-num').textContent,
    quiet: document.getElementById('quiet').textContent, focus: document.activeElement?.id, camera: window.__fyd.camera, tracked: window.__fyd.keeper.trackedShare, days: JSON.parse(localStorage.getItem('futureyou.v1') || '{}').days,
  }));
  report.results = res;
  check(!res.camera, 'camera is off on results');
  check(res.focus === 'btn-again', 'focus lands on Again after the reveal');
  check(res.tracked > 0.5 && (res.days || []).length === 1, 'a tracked dance counts the day');
  await page.click('#btn-see-progress');
  await waitScreen(page, 'progress');
  await page.waitForTimeout(800);
  await shot(page, 'desk-12-progress');
  await page.click('#btn-close-progress');
  await waitScreen(page, 'home');
  // after the first dance, the camera only opens on its own if you say yes
  await page.waitForTimeout(500);
  check(await page.isVisible('#auto-ask'), 'returning home asks before opening the camera on visits');
  await page.click('#btn-auto-yes');
  await page.waitForTimeout(300);
  const storage = await o.ctx.storageState();
  closeOut('first run', o);
  await o.browser.close();

  // second visit: zero clicks. Camera opens quietly, stepping in starts the dance.
  const o2 = await open({ storage });
  await o2.page.goto(url, { waitUntil: 'load' });
  await waitScreen(o2.page, 'home');
  await o2.page.waitForTimeout(1500);
  await shot(o2.page, 'desk-13-home-returning');
  check(await o2.page.isVisible('#home-back'), 'returning home shows Continue');
  await waitScreen(o2.page, 'setup|countin', 60000);
  check(true, 'returning dancer starts with zero clicks');
  await waitScreen(o2.page, 'countin|play', 45000);
  await o2.page.waitForTimeout(300);
  await shot(o2.page, 'desk-14-zero-click-countin');
  closeOut('second visit', o2);
  await o2.browser.close();
}

// ---------------- 2. a dead built-in camera listed first is skipped ----------------
const DEAD_CAM_MOCK = () => {
  const md = navigator.mediaDevices;
  const realGUM = md.getUserMedia.bind(md);
  const realEnum = md.enumerateDevices.bind(md);
  const devs = [
    { deviceId: 'facetime', kind: 'videoinput', label: 'FaceTime HD Camera', groupId: 'a' },
    { deviceId: 'emeet', kind: 'videoinput', label: 'EMEET SmartCam S600 (328f:00c0)', groupId: 'b' },
  ];
  window.__camMock = { killEmeet: false };
  md.enumerateDevices = async () => [...(await realEnum()).filter((d) => d.kind !== 'videoinput'), ...devs.map((d) => ({ ...d, toJSON() { return d; } }))];
  const tag = (stream, dev) => {
    const t = stream.getVideoTracks()[0];
    Object.defineProperty(t, 'label', { value: dev.label });
    const gs = t.getSettings.bind(t);
    t.getSettings = () => ({ ...gs(), deviceId: dev.deviceId });
    return stream;
  };
  md.getUserMedia = async (c) => {
    const want = c?.video?.deviceId?.exact;
    if (!want || want === 'facetime') {
      const cv = document.createElement('canvas'); cv.width = 640; cv.height = 480;
      const g = cv.getContext('2d');
      const draw = () => { g.fillStyle = '#000'; g.fillRect(0, 0, 640, 480); };
      draw(); setInterval(draw, 100);
      return tag(cv.captureStream(15), devs[0]);
    }
    return tag(await realGUM({ video: true }), devs[1]);
  };
};
async function deadCam() {
  const o = await open({ init: DEAD_CAM_MOCK });
  const { page } = o;
  await page.goto(url, { waitUntil: 'load' });
  await waitScreen(page, 'home');
  await page.click('#btn-start');
  await waitScreen(page, 'setup');
  const t0 = Date.now();
  await page.waitForFunction(() => window.__fyd.camera, null, { timeout: 40000 });
  report.deadCamSkipMs = Date.now() - t0;
  await page.waitForTimeout(400);
  const toast = await page.textContent('#cam-note');
  const label = await page.evaluate(() => window.__fyd.camInfo.label);
  await shot(page, 'desk-15-dead-camera-skipped');
  check(/EMEET/.test(label), `dead built-in skipped, EMEET opened (${label})`);
  check(/Using EMEET SmartCam S600\. FaceTime HD Camera showed no picture\./.test(toast || ''), `skip note on the camera chip says so (${toast})`);
  check(report.deadCamSkipMs < (gpu.includes('--enable-gpu') ? 4000 : 30000), `dead camera skipped in ${report.deadCamSkipMs} ms`);
  await page.click('#cam-chip');
  await page.waitForTimeout(2500);
  await shot(page, 'desk-16-camera-picker');
  const opts = await page.$$eval('#cam-pop .cam-opt', (els) => els.map((e) => e.textContent.trim()));
  check(opts.some((x) => /No picture/.test(x)), 'picker marks the dead camera "No picture"');
  await page.keyboard.press('Escape');
  // camera lost mid dance
  await waitScreen(page, 'countin|play', 90000);
  await waitScreen(page, 'play', 20000);
  await page.waitForTimeout(2000);
  await page.evaluate(() => window.__fyd.stream.getVideoTracks()[0].stop());
  await waitScreen(page, 'camlost', 8000);
  await page.waitForTimeout(800);
  await shot(page, 'desk-17-camera-lost');
  const storage = await o.ctx.storageState();
  closeOut('dead camera', o);
  await o.browser.close();
  // next visit opens the saved EMEET directly, no probing of the dead one
  const o2 = await open({ init: DEAD_CAM_MOCK, storage });
  await o2.page.goto(url, { waitUntil: 'load' });
  await waitScreen(o2.page, 'home');
  await o2.page.click('#btn-start');
  await o2.page.waitForFunction(() => window.__fyd.camera, null, { timeout: 40000 });
  const label2 = await o2.page.evaluate(() => window.__fyd.camInfo.label);
  const toast2 = await o2.page.evaluate(() => ['toast', 'cam-note'].map((id) => document.getElementById(id)).filter((e) => !e.hidden).map((e) => e.textContent).join(' '));
  check(/EMEET/.test(label2) && !/showed no picture/.test(toast2), 'second visit opens the EMEET with no step');
  closeOut('dead camera, second visit', o2);
  await o2.browser.close();
}

// ---------------- 3. phone, watch mode ----------------
async function phone() {
  const o = await open({ viewport: [390, 844], mobile: true });
  const { page } = o;
  await page.goto(url, { waitUntil: 'load' });
  await waitScreen(page, 'home');
  await page.waitForTimeout(1200);
  await shot(page, 'phone-01-home');
  const scrolls = await page.evaluate(() => document.querySelector('.home').scrollHeight > document.querySelector('.home').clientHeight + 2 || document.documentElement.scrollHeight > innerHeight + 2);
  check(!scrolls, 'phone home needs no scroll at 390x844');
  await page.click('#btn-settings');
  await page.waitForTimeout(500);
  await shot(page, 'phone-02-settings');
  await page.click('#btn-close-settings');
  await page.click('#btn-watch');
  await waitScreen(page, 'countin');
  await page.waitForTimeout(2200);
  await shot(page, 'phone-03-watch-countin');
  await waitScreen(page, 'play', 20000);
  await page.waitForTimeout(6000);
  await shot(page, 'phone-04-watch-play');
  await page.waitForTimeout(40000);
  await page.click('#btn-pause');
  await waitScreen(page, 'paused');
  await page.waitForTimeout(400);
  await shot(page, 'phone-05-paused');
  await page.click('#btn-end');
  await waitScreen(page, 'results');
  await page.waitForFunction(() => !document.getElementById('results').hidden, null, { timeout: 8000 });
  await page.waitForTimeout(600);
  await shot(page, 'phone-06-results-watch');
  check(/Did you dance along\?/.test(await page.textContent('#results-title')), 'watch mode asks "Did you dance along?"');
  await page.click('#btn-count');
  await page.waitForTimeout(2500);
  await shot(page, 'phone-07-results-counted');
  // phone, camera on
  await page.click('#btn-another');
  await waitScreen(page, 'home');
  await page.click('#btn-start');
  await waitScreen(page, 'setup');
  await page.waitForFunction(() => window.__fyd.stats.poseFrames > 15, null, { timeout: 60000 });
  await page.waitForTimeout(500);
  await shot(page, 'phone-08-setup');
  await waitScreen(page, 'play', 60000);
  await page.waitForTimeout(8000);
  await shot(page, 'phone-09-play');
  closeOut('phone', o);
  await o.browser.close();
}

// ---------------- 4. primer and a blocked camera ----------------
async function denied() {
  const o = await open({ fakeUi: false, grant: false });
  const { page } = o;
  await page.goto(url, { waitUntil: 'load' });
  await waitScreen(page, 'home');
  await page.click('#btn-start');
  await waitScreen(page, 'primer|camera-error|setup');
  await page.waitForTimeout(500);
  await shot(page, 'desk-18-primer');
  if (await screen(page) === 'primer') await page.click('#btn-cam-on');
  await waitScreen(page, 'camera-error', 20000);
  await page.waitForTimeout(500);
  await shot(page, 'desk-19-camera-blocked');
  check(/Camera is blocked|No camera found|Camera is busy/.test(await page.textContent('#camerr-title')), 'blocked camera explains the fix');
  await page.click('#btn-camerr-alt');
  await waitScreen(page, 'countin|play');
  check(true, 'blocked camera can still dance without camera');
  closeOut('denied', o);
  await o.browser.close();
}

// ---------------- 5. phone landscape and a small laptop ----------------
async function landscape() {
  for (const [w, h, tag] of [[844, 390, 'phoneland'], [1280, 800, 'laptop']]) {
    const o = await open({ viewport: [w, h], mobile: w < 900 });
    const { page } = o;
    await page.goto(url, { waitUntil: 'load' });
    await waitScreen(page, 'home');
    await page.waitForTimeout(1000);
    await shot(page, `${tag}-01-home`);
    await page.click('#btn-start');
    await waitScreen(page, 'play', 120000);
    await page.waitForTimeout(8000);
    await shot(page, `${tag}-02-play`);
    closeOut(tag, o);
    await o.browser.close();
  }
}

const runs = { first: firstRun, deadcam: deadCam, phone, denied, landscape };
for (const k of only) {
  console.log(`\n== ${k}`);
  try { await runs[k](); } catch (e) { failures.push(`${k}: ${e.message.split('\n')[0]}`); console.log(`FAIL ${k}: ${e.stack}`); }
}
console.log(JSON.stringify({ report, screenshots: shotNames.length, failures }, null, 2));
process.exit(failures.length ? 1 : 0);
