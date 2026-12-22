// Thin loader: show the breathing glyph, load the app with retries, never render a half-built page.
const line = document.getElementById('bootline');
const started = performance.now();
let pct = 8;
const tick = setInterval(() => { pct = Math.min(90, pct + (90 - pct) * 0.12); if (line) line.style.width = `${pct}%`; }, 120);

async function importWithRetry(path, tries = 3) {
  const waits = [250, 750, 1500];
  let last;
  for (let i = 0; i <= tries; i++) {
    try { return await import(i ? `${path}?r=${i}` : path); } catch (e) {
      last = e;
      if (i < tries) await new Promise((r) => setTimeout(r, waits[i]));
    }
  }
  throw last;
}

try {
  const mod = await importWithRetry('./app.js');
  const wait = Math.max(0, 300 - (performance.now() - started));
  await new Promise((r) => setTimeout(r, wait));
  clearInterval(tick);
  if (line) line.style.width = '100%';
  await mod.start();
} catch (e) {
  clearInterval(tick);
  console.error('Future You failed to load', e);
  document.getElementById('boot-error').hidden = false;
  document.getElementById('btn-reload').addEventListener('click', () => location.reload());
  document.getElementById('btn-reload').focus();
}
