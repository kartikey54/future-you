import test from 'node:test';
import assert from 'node:assert/strict';
import { classify, statsFromRGBA, rankDevices, niceLabel } from '../js/camera.js';
import { Presence, statusFor, FRAMING } from '../js/presence.js';

// a 32x18 frame filled by fn(x, y) -> [r, g, b]
function frame(fn) {
  const d = new Uint8ClampedArray(32 * 18 * 4);
  for (let y = 0; y < 18; y++) for (let x = 0; x < 32; x++) {
    const [r, g, b] = fn(x, y);
    const i = (y * 32 + x) * 4;
    d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = 255;
  }
  return statsFromRGBA(d);
}
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

test('probe: a black camera is dead', () => {
  const s = Array.from({ length: 12 }, () => frame(() => [0, 0, 0]));
  assert.equal(classify(s).alive, false);
  assert.equal(classify(s).reason, 'black');
});

test('probe: a flat grey camera is dead', () => {
  const s = Array.from({ length: 12 }, () => frame(() => [128, 128, 128]));
  assert.equal(classify(s).alive, false);
});

test('probe: a frozen picture whose clock does not move is dead', () => {
  const still = frame((x, y) => [(x * 3) % 6, (y * 3) % 6, 2]); // tiny spread, same every time
  const s = Array.from({ length: 12 }, () => still);
  assert.equal(classify(s, { advanced: 0 }).alive, false);
});

test('probe: a dim but noisy room is alive (and says dim)', () => {
  const s = Array.from({ length: 12 }, () => frame(() => { const v = 20 + rnd() * 30; return [v, v, v]; }));
  const r = classify(s, { advanced: 1.8 });
  assert.equal(r.alive, true);
  assert.equal(r.reason, 'dim');
});

test('probe: a normal picture is alive', () => {
  const s = Array.from({ length: 12 }, (_, k) => frame((x, y) => [(x * 8 + k) % 255, (y * 14) % 255, 120]));
  assert.equal(classify(s, { advanced: 1.8 }).alive, true);
});

test('probe: an ended or muted track is dead', () => {
  assert.equal(classify([], { ended: true }).alive, false);
  const ok = Array.from({ length: 12 }, () => frame((x) => [x * 8, x * 8, x * 8]));
  assert.equal(classify(ok, { muted: true }).alive, false);
});

test('cameras: USB first, built-in after, known-dead last, saved label wins', () => {
  const devs = [
    { deviceId: 'a', label: 'FaceTime HD Camera' },
    { deviceId: 'b', label: 'OBS Virtual Camera' },
    { deviceId: 'c', label: 'EMEET SmartCam S600 (328f:00c0)' },
    { deviceId: 'd', label: 'Some Camera' },
  ];
  assert.deepEqual(rankDevices(devs).map((d) => d.deviceId), ['c', 'd', 'a', 'b']);
  assert.deepEqual(rankDevices(devs, { dead: [{ deviceId: 'c', label: devs[2].label }] }).map((d) => d.deviceId), ['d', 'a', 'b', 'c']);
  assert.equal(rankDevices(devs, { savedLabel: 'Some Camera' })[0].deviceId, 'd');
  assert.equal(niceLabel('EMEET SmartCam S600 (328f:00c0)'), 'EMEET SmartCam S600');
  assert.equal(niceLabel(''), 'Camera 1');
});

// a standing body, image coords, all visible
function body({ dx = 0, scale = 1, cutFeet = false } = {}) {
  const lm = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, visibility: 0.95 }));
  const at = (i, x, y) => { lm[i] = { x: 0.5 + (x - 0.5) * scale + dx, y: 0.5 + (y - 0.5) * scale, visibility: 0.95 }; };
  at(0, 0.5, 0.15); at(11, 0.42, 0.3); at(12, 0.58, 0.3); at(13, 0.38, 0.42); at(14, 0.62, 0.42);
  at(15, 0.36, 0.55); at(16, 0.64, 0.55); at(23, 0.45, 0.55); at(24, 0.55, 0.55);
  at(25, 0.45, 0.72); at(26, 0.55, 0.72); at(27, 0.45, cutFeet ? 1.2 : 0.88); at(28, 0.55, cutFeet ? 1.2 : 0.88);
  return lm;
}

test('presence: in frame only after 400 ms, out only after 1.5 s', () => {
  const p = new Presence();
  const pose = [{ image: body() }];
  p.update(pose, 0); assert.equal(p.inFrame, false);
  p.update(pose, 300); assert.equal(p.inFrame, false);
  p.update(pose, 450); assert.equal(p.inFrame, true);
  p.update([], 1000); assert.equal(p.inFrame, true);
  p.update([], 2000); assert.equal(p.inFrame, true);
  p.update([], 2600); assert.equal(p.inFrame, false);
});

test('presence: the status line picks the first problem', () => {
  const markersOn = Object.fromEntries(['head', 'lhand', 'rhand', 'hips', 'feet'].map((k) => [k, { on: true }]));
  const base = { hasPose: true, noPoseFor: 0, markers: markersOn };
  const b = (o) => { const lm = body(o); return { ...base, lm, box: { y0: 0.1, h: 0.8 * (o?.scale || 1), cx: 0.5 + (o?.dx || 0) } }; };
  assert.equal(statusFor({ ...b(), dark: true }), 'dark');
  assert.equal(statusFor({ hasPose: false, noPoseFor: 2500 }), 'absent');
  assert.equal(statusFor({ hasPose: false, noPoseFor: 500 }), 'loading');
  assert.equal(statusFor({ ...b(), crowd: true }), 'crowd');
  assert.equal(statusFor(b({ cutFeet: true })), 'back');
  assert.equal(statusFor({ ...b({ cutFeet: true }), seated: true }), 'ready');
  assert.equal(statusFor({ ...b(), box: { y0: 0.3, h: 0.3, cx: 0.5 } }), 'closer');
  assert.equal(statusFor({ ...b(), box: { y0: 0.1, h: 0.8, cx: 0.2 } }), 'left'); // mirrored: shown on the right
  assert.equal(statusFor(b()), 'ready');
});

test('presence: the ready ring fills over 1.5 s and drains, never snaps', () => {
  const p = new Presence();
  const pose = [{ image: body() }];
  let t = 0;
  for (; t <= 2500; t += 100) p.update(pose, t);
  assert.equal(p.ready, 1);
  p.update([], t); p.update([], t + 200);
  assert.ok(p.ready < 1 && p.ready > 0.5, `drains gently (${p.ready})`);
  assert.ok(FRAMING.readyMs === 1500);
});
