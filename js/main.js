// Thin loader: a determinate bar with one word per stage, load the app with retries,
// never render a half-built page. The pose model loads later, in the background.
const line = document.getElementById('bootline');
const word = document.getElementById('bootword');
const started = performance.now();
let pct = 6, cap = 70, stage = 'Loading moves';
const paint = () => { if (line) line.style.width = `${pct}%`; if (word) word.textContent = `${stage} ${Math.round(pct)}%`; };
const tick = setInterval(() => { pct = Math.min(cap, pct + (cap - pct) * 0.1); paint(); }, 120);
paint();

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
  stage = 'Waking Future You'; pct = Math.max(pct, 75); cap = 96; paint();
  const wait = Math.max(0, 250 - (performance.now() - started));
  await new Promise((r) => setTimeout(r, wait));
  await mod.start();
  clearInterval(tick);
  pct = 100; stage = 'Ready'; paint();
} catch (e) {
  clearInterval(tick);
  console.error('Future You failed to load', e);
  document.getElementById('boot-error').hidden = false;
  document.getElementById('btn-reload').addEventListener('click', () => location.reload());
  document.getElementById('btn-reload').focus();
}
