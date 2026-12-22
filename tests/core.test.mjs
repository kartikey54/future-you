import test from 'node:test';
import assert from 'node:assert/strict';
import { MOVES, ROUTINES, buildTimeline, timelineAt, coachSpecAt, movePose, resolveMoveId, routineSeconds } from '../js/routines.js';
import { dirsFromSpec, jointsFromDirs, similarity, enhanceDirs, dirsFromLandmarks, OneEuro, v, BODY, MP } from '../js/skeleton.js';
import { ScoreKeeper, bestMatch, moveWeights, gradeFor, starsFor, LagMatcher } from '../js/score.js';
import * as progress from '../js/progress.js';
import { composeSong } from '../js/music.js';

const still = { L: { sh: 12, el: 15 }, R: { sh: 12, el: 15 }, lL: { out: 5, lift: 0, kn: 0 }, lR: { out: 5, lift: 0, kn: 0 }, lean: 0, shift: 0, bob: 0 };

test('every routine segment is a whole number of its move cycles', () => {
  for (const r of ROUTINES) for (const [id, beats] of r.segments) {
    assert.ok(MOVES[id], `${r.id} uses unknown move ${id}`);
    assert.equal(beats % MOVES[id].beats, 0, `${r.id}:${id} ${beats} beats`);
  }
});

test('routines stay within a sensible length', () => {
  const secs = Object.fromEntries(ROUTINES.map((r) => [r.id, routineSeconds(r)]));
  assert.ok(secs.taster > 45 && secs.taster < 75, `taster ${secs.taster}`);
  for (const r of ROUTINES) assert.ok(secs[r.id] < 8 * 60, `${r.id} too long`);
});

test('low impact swaps out every jump and high knee', () => {
  for (const r of ROUTINES) {
    const tl = buildTimeline(r, { lowImpact: true });
    for (const s of tl.segs) assert.notEqual(s.move.impact, 'high', `${r.id} still has ${s.moveId}`);
    for (const s of tl.segs) assert.equal(s.move.impact === 'mid' && MOVES[s.moveId].low ? 'mid' : 'ok', 'ok');
  }
  assert.equal(resolveMoveId('starJack', { lowImpact: true }), 'stepJack');
  assert.equal(resolveMoveId('starJack', {}), 'starJack');
});

test('timeline walks count-in, moves and done in order', () => {
  const tl = buildTimeline(ROUTINES[0]);
  const spb = 60 / tl.bpm;
  assert.equal(timelineAt(tl, 0).phase, 'countin');
  const first = timelineAt(tl, (tl.countIn + 0.1) * spb);
  assert.equal(first.phase, 'move');
  assert.equal(first.seg.moveId, ROUTINES[0].segments[0][0]);
  assert.equal(timelineAt(tl, (tl.countIn + tl.totalBeats + 1) * spb).phase, 'done');
});

test('coach pose is continuous (no snapping between frames)', () => {
  const tl = buildTimeline(ROUTINES[1]);
  const total = (tl.countIn + tl.totalBeats) * 60 / tl.bpm;
  let prev = jointsFromDirs(dirsFromSpec(coachSpecAt(tl, 0)));
  for (let t = 1 / 60; t < total; t += 1 / 60) {
    const j = jointsFromDirs(dirsFromSpec(coachSpecAt(tl, t)));
    for (const k of ['lWr', 'rWr', 'lAn', 'rAn', 'head']) {
      const d = v.len(v.sub(j[k], prev[k]));
      assert.ok(d < 0.12, `jump of ${d.toFixed(3)} m at ${k}, t=${t.toFixed(2)}`);
    }
    prev = j;
  }
});

test('a lag matcher does not let a still body match a fast move', () => {
  const tl = buildTimeline(ROUTINES[2]);
  const coachAt = (t) => dirsFromSpec(coachSpecAt(tl, t));
  const seg = tl.segs.find((s) => s.moveId === 'starJack');
  const m = new LagMatcher(), k = new ScoreKeeper();
  for (let b = seg.start; b < seg.end; b += 1 / 15) k.push(b, m.match(dirsFromSpec(still), coachAt, (b + tl.countIn) * 60 / tl.bpm, { weights: moveWeights(seg.move) }));
  assert.ok(k.score < 30, `still body on star jacks scored ${k.score}`);
});

test('the avatar keeps its own bone lengths and stands on the floor', () => {
  const spec = movePose(MOVES.reachUp, 0);
  const j = jointsFromDirs(dirsFromSpec(spec));
  assert.ok(Math.abs(v.len(v.sub(j.lEl, j.lSh)) - BODY.upperArm) < 1e-9);
  // lowest foot on the floor, plus the little hop of the bounce
  assert.ok(Math.abs(Math.min(j.lAn[1], j.rAn[1]) + BODY.thigh + BODY.shin - Math.max(0, spec.bob)) < 1e-9);
  // reach up raises the screen-left hand above the head
  assert.ok(j.lWr[1] > j.head[1]);
});

test('similarity: identical poses score 1, opposite arms score low', () => {
  const a = dirsFromSpec(movePose(MOVES.reachUp, 0));
  assert.ok(similarity(a, a) > 0.999);
  const b = dirsFromSpec(movePose(MOVES.reachUp, 2));
  assert.ok(similarity(a, b) < 0.75, `got ${similarity(a, b)}`);
});

test('standing still scores poorly on arm-heavy moves, following the coach scores well', () => {
  const tl = buildTimeline(ROUTINES[0]);
  const coachAt = (t) => dirsFromSpec(coachSpecAt(tl, t));
  const idle = dirsFromSpec(still);
  for (const moveId of ['stepTouch', 'reachUp', 'openClose', 'skyPunch']) {
    const seg = tl.segs.find((s) => s.moveId === moveId);
    const w = moveWeights(seg.move);
    const keep = new ScoreKeeper(), follow = new ScoreKeeper();
    const m1 = new LagMatcher(), m2 = new LagMatcher();
    for (let b = seg.start; b < seg.end; b += 1 / 15) {
      const t = (b + tl.countIn) * 60 / tl.bpm;
      keep.push(b - seg.start, m1.match({ ...idle }, coachAt, t, { weights: w }));
      // a follower lagging the coach by 0.2 s
      follow.push(b - seg.start, m2.match(coachAt(t - 0.2), coachAt, t, { weights: w }));
    }
    assert.ok(keep.score < 30, `${moveId}: standing still scored ${keep.score}`);
    assert.ok(follow.score > 85, `${moveId}: following scored ${follow.score}`);
  }
});

test('mirrored landmarks map the person\'s left side to screen left', () => {
  // a person facing the camera with the left hand (index 15) raised high
  const lm = Array.from({ length: 33 }, () => ({ x: 0, y: 0, z: 0, visibility: 0.99 }));
  const put = (i, x, y) => (lm[i] = { x, y, z: 0, visibility: 0.99 });
  // raw image: the person's left appears on the image right (+x); y points down
  put(MP.lSh, 0.18, -0.45); put(MP.rSh, -0.18, -0.45);
  put(MP.lEl, 0.2, -0.75); put(MP.rEl, -0.25, -0.2);
  put(MP.lWr, 0.2, -1.0); put(MP.rWr, -0.25, 0.0);
  put(MP.lHip, 0.1, 0); put(MP.rHip, -0.1, 0);
  put(MP.lKn, 0.1, 0.42); put(MP.rKn, -0.1, 0.42); put(MP.lAn, 0.1, 0.85); put(MP.rAn, -0.1, 0.85);
  const d = dirsFromLandmarks(lm, null);
  assert.ok(d.lUpper[1] > 0.9, 'screen-left upper arm points up');
  assert.ok(d.rUpper[1] < 0, 'screen-right arm hangs down');
  assert.ok(d.right[0] > 0.9, 'shoulder axis points screen right');
  assert.equal(d.legsKnown, true);
  lm[MP.lAn].visibility = 0.1;
  assert.equal(dirsFromLandmarks(lm, null).legsKnown, false);
});

test('Future You stands taller and reaches higher, but keeps the move', () => {
  const base = dirsFromSpec({ ...still, lean: 20, L: { sh: 90, el: 0 } });
  const e = enhanceDirs(base, 10, 0, true);
  assert.ok(e.up[1] > base.up[1], 'more upright');
  assert.ok(e.lUpper[1] > base.lUpper[1], 'arm a little higher');
  assert.ok(similarity(base, e) > 0.75, 'still the same move');
});

test('One Euro filter smooths noise and follows steps', () => {
  const f = new OneEuro(1.2, 0.5);
  let out;
  for (let i = 0; i < 120; i++) out = f.filter([1 + (i % 2 ? 0.02 : -0.02)], i / 60);
  assert.ok(Math.abs(out[0] - 1) < 0.015);
  for (let i = 120; i < 180; i++) out = f.filter([2], i / 60);
  assert.ok(Math.abs(out[0] - 2) < 0.02);
});

test('score keeper grades beats kindly and tracks combos', () => {
  const k = new ScoreKeeper();
  for (let b = 0; b < 8; b += 0.1) k.push(b, 0.95, 'Reach Up');
  k.push(8.05, 0.95, 'Reach Up');
  assert.ok(k.score >= 90);
  assert.ok(k.combo >= 7);
  for (let b = 8.1; b < 12; b += 0.1) k.push(b, null, 'Reach Up');
  k.push(12.05, null);
  assert.equal(k.combo, 0);
  assert.equal(gradeFor(0.1).word, 'Keep going');
  assert.equal(starsFor(10), 1);
});

test('progress: levels come from days, streaks count back from today', () => {
  let s = progress.emptyState();
  const day = (n) => new Date(2027, 0, n, 18);
  let r = progress.recordSession(s, { date: day(1), minutes: 1, score: 50 });
  assert.equal(r.leveledUp, false, 'the first day lands on level 1');
  assert.equal(r.after.level, 1);
  r = progress.recordSession(r.state, { date: day(1), minutes: 3, score: 70 });
  assert.equal(r.leveledUp, false, 'same day does not level twice');
  r = progress.recordSession(r.state, { date: day(2), minutes: 0.2 });
  assert.equal(r.counted, false, 'a few seconds does not count as a day');
  r = progress.recordSession(r.state, { date: day(2), minutes: 2 });
  assert.equal(r.leveledUp, true, 'the second day unlocks level 2');
  assert.equal(r.after.level, 2);
  r = progress.recordSession(r.state, { date: day(3), minutes: 2 });
  assert.equal(progress.streak(r.state.days, day(3)), 3);
  assert.equal(progress.streak(r.state.days, day(4)), 3, 'streak survives until the day is over');
  assert.equal(progress.streak(r.state.days, day(5)), 0);
  assert.equal(r.state.best, 70);
  const mem = new Map();
  const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v2) => mem.set(k, v2) };
  progress.save(r.state, storage);
  assert.deepEqual(progress.load(storage), r.state);
  assert.deepEqual(progress.load({ getItem: () => '{broken' }), progress.emptyState());
});

test('music is deterministic per seed and stays in key', () => {
  const a = composeSong(11), b = composeSong(11), c = composeSong(29);
  assert.deepEqual(a, b);
  assert.notDeepEqual(a.hook, c.hook);
  const scale = [0, 2, 4, 5, 7, 9, 11];
  for (const n of a.hook.filter(Boolean)) assert.ok(scale.includes(((n - a.key) % 12 + 12) % 12));
});
