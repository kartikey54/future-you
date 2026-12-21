// End-to-end playtest with a fake camera.
// Chromium plays a recorded clip as the webcam (--use-file-for-fake-video-capture).
// Usage: node e2e/playtest.mjs --url http://127.0.0.1:8741/ --clip ../media/testclip/dancer.mjpeg [--out shots] [--seconds 20]
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const url = arg('url', 'http://127.0.0.1:8741/');
const clip = path.resolve(arg('clip', '../media/testclip/dancer.mjpeg'));
const out = path.resolve(arg('out', 'e2e/shots'));
const seconds = Number(arg('seconds', '20'));
const routine = arg('routine', 'taster');
const viewport = (arg('viewport', '1280x720')).split('x').map(Number);
const flags = (arg('flags', '')).split(',').filter(Boolean); // e.g. seated,low,reduced
fs.mkdirSync(out, { recursive: true });

const browser = await chromium.launch({
  headless: arg('headed', '') ? false : true,
  channel: arg('gpu', '') ? 'chromium' : undefined,
  args: [...(arg('gpu', '') ? ['--use-angle=metal', '--enable-gpu'] : []), '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${clip}`, '--autoplay-policy=no-user-gesture-required', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const ctx = await browser.newContext({ viewport: { width: viewport[0], height: viewport[1] }, permissions: ['camera'] });
const page = await ctx.newPage();
const errors = [];
const requests = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));
page.on('request', (r) => requests.push(r.url()));

const t0 = Date.now();
await page.goto(url, { waitUntil: 'load' });
await page.waitForTimeout(1500);
await page.screenshot({ path: `${out}/01-intro.png` });
const introMs = Date.now() - t0;

await page.check(`input[value=${routine}]`, { force: true });
if (flags.includes('seated')) await page.check('#opt-seated', { force: true });
if (flags.includes('low')) await page.check('#opt-low', { force: true });
if (flags.includes('shy') || flags.includes('peek')) {
  await page.click('#btn-settings');
  if (flags.includes('shy')) await page.check('#s-shy');
  if (flags.includes('peek')) await page.check('#s-peek');
  await page.click('#btn-close-settings');
}
if (flags.includes('reduced')) { await page.click('#btn-settings'); await page.check('#s-reduced'); await page.click('#btn-close-settings'); }

let setup = null;
if (flags.includes('watch')) {
  await page.click('#start-watch');
} else {
  await page.click('#start-camera');
  await page.waitForFunction(() => window.__fyd.stats.poseFrames > 20, null, { timeout: 60000 });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${out}/02-setup.png` });
  setup = await page.evaluate(() => ({ checks: [...document.querySelectorAll('#checks li.ok')].map((l) => l.dataset.k), hint: document.getElementById('setup-hint').textContent, presence: window.__fyd.presence }));
  if (flags.includes('handsfree')) await page.waitForFunction(() => window.__fyd.mode === 'play', null, { timeout: 30000 });
  else if (await page.isVisible('#btn-ready')) await page.click('#btn-ready');
}
const shots = [];
for (let s = 0; s < seconds; s += 5) {
  await page.waitForTimeout(5000);
  const f = `${out}/03-play-${String(s + 5).padStart(3, '0')}.png`;
  await page.screenshot({ path: f });
  shots.push(await page.evaluate(() => ({ mode: window.__fyd.mode, score: window.__fyd.keeper.score, presence: +window.__fyd.presence.toFixed(2), fps: window.__fyd.stats.fps, detectMs: Math.round(window.__fyd.stats.detectMs), cue: document.getElementById('cue-now').textContent, state: document.getElementById('future-state').textContent })));
}
if (arg('finish', '')) {
  await page.waitForFunction(() => window.__fyd.mode === 'results', null, { timeout: 120000 });
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${out}/04-results.png` });
}
const stats = await page.evaluate(() => ({ ...window.__fyd.stats, tracked: window.__fyd.keeper.trackedShare, score: window.__fyd.keeper.score, mode: window.__fyd.mode, lag: window.__fyd.matcher.lag, results: document.getElementById('r-score')?.textContent, combo: document.getElementById('r-combo')?.textContent }));
const external = requests.filter((u) => !u.startsWith(url) && !u.startsWith('data:') && !u.startsWith('blob:'));
console.log(JSON.stringify({ introMs, setup, shots, stats, errors, external }, null, 2));
await browser.close();
