// Copy rules: no em-dash or en-dash anywhere a person could read it (UI, voice, aria, toasts).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(new URL('..', import.meta.url).pathname);
const files = ['index.html', 'manifest.webmanifest', ...fs.readdirSync(path.join(root, 'js')).filter((f) => f.endsWith('.js')).map((f) => `js/${f}`), 'css/app.css'];

test('no em-dash or en-dash in any shipped file', () => {
  const bad = [];
  for (const f of files) {
    const text = fs.readFileSync(path.join(root, f), 'utf8');
    text.split('\n').forEach((line, i) => { if (/[\u2013\u2014]/.test(line)) bad.push(`${f}:${i + 1}`); });
  }
  assert.deepEqual(bad, []);
});

test('no dash placeholders for missing values', () => {
  const app = fs.readFileSync(path.join(root, 'js/app.js'), 'utf8');
  assert.ok(!/'-'|"-"|'\u2013'/.test(app));
});
