// Renders the synthetic performer to an mjpeg file for Chromium's fake camera.
import { chromium } from 'playwright';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const out = arg('out', '../media/testclip/synthetic.mjpeg');
const qs = arg('qs', '');
const dir = fs.mkdtempSync('/tmp/synth-');
const b = await chromium.launch({ channel: 'chromium', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const p = await b.newPage({ viewport: { width: 640, height: 480 } });
await p.goto(`http://127.0.0.1:8741/e2e/synth.html?${qs}`);
await p.waitForFunction(() => window.ready);
const total = Number(arg('seconds', 0)) || await p.evaluate(() => window.total());
const n = Math.ceil(total * 30);
for (let i = 0; i < n; i++) {
  await p.evaluate((t) => window.renderAt(t), i / 30);
  await p.screenshot({ path: `${dir}/f${String(i).padStart(5, '0')}.jpg`, type: 'jpeg', quality: 85 });
}
await b.close();
execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-framerate', '30', '-i', `${dir}/f%05d.jpg`, '-c:v', 'mjpeg', '-q:v', '4', '-f', 'mjpeg', out]);
fs.rmSync(dir, { recursive: true });
console.log(JSON.stringify({ out, seconds: total, frames: n }));
