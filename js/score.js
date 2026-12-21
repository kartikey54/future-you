// Match score: how closely you follow the coach. Kind by design:
// you get the best match within a short reaction window, and feedback words are always encouraging.
import { similarity, dirsFromSpec, v } from './skeleton.js';
import { movePose, seatedSpec } from './routines.js';

const DIR_KEYS = ['up', 'lUpper', 'lFore', 'rUpper', 'rFore', 'lThigh', 'lShin', 'rThigh', 'rShin'];
const BASE = { up: 0.5, lUpper: 0.8, lFore: 0.6, rUpper: 0.8, rFore: 0.6, lThigh: 0.4, lShin: 0.3, rThigh: 0.4, rShin: 0.3 };
const weightCache = new Map();

/**
 * Bones that move in a move matter more than bones that stay still,
 * so standing still never scores well on a move that swings the arms.
 */
export function moveWeights(move, seated = false) {
  const key = move.name + (seated ? ':s' : '');
  if (weightCache.has(key)) return weightCache.get(key);
  const N = 16;
  const samples = [];
  for (let i = 0; i < N; i++) {
    let spec = movePose(move, (i / N) * move.beats);
    if (seated) spec = seatedSpec(spec);
    samples.push(dirsFromSpec(spec));
  }
  const w = {};
  for (const k of DIR_KEYS) {
    const mean = v.norm(samples.reduce((acc, d) => v.add(acc, d[k]), [0, 0, 0]));
    const spread = samples.reduce((acc, d) => acc + (1 - v.dot(d[k], mean)), 0) / N;
    w[k] = BASE[k] + Math.min(2.5, spread * 12);
  }
  weightCache.set(key, w);
  return w;
}

export const LAGS = [0, 0.12, 0.24, 0.36, 0.5, 0.75, 1.0]; // seconds people trail a coach by (beginners trail more)

export const GRADES = [
  { min: 0.82, word: 'Perfect', tone: 'perfect' },
  { min: 0.66, word: 'Great', tone: 'great' },
  { min: 0.48, word: 'Good', tone: 'good' },
  { min: 0, word: 'Keep going', tone: 'keep' },
];

export function gradeFor(sim) {
  return GRADES.find((g) => sim >= g.min);
}

/** Best similarity over the reaction window, for one frame. Used by tests and as a fallback. */
export function bestMatch(userDirs, coachAt, t, opts = {}) {
  let best = 0;
  for (const lag of LAGS) {
    if (t - lag < 0) continue;
    const s = similarity(userDirs, coachAt(t - lag), opts);
    if (s > best) best = s;
  }
  return best;
}

/**
 * Learns how far behind the coach you dance (your reaction lag) and scores you at that lag.
 * Picking the best lag per frame would let a still body "match" any fast move at some lag,
 * so the lag is chosen from a running average over the last couple of seconds instead.
 */
const MOTION_KEYS = ['lUpper', 'lFore', 'rUpper', 'rFore', 'lThigh', 'lShin', 'rThigh', 'rShin', 'up'];
/** Sum of bone angle changes between two poses (radians). */
export function poseChange(a, b) {
  let s = 0;
  for (const k of MOTION_KEYS) s += Math.acos(Math.max(-1, Math.min(1, v.dot(a[k], b[k]))));
  return s;
}

export class LagMatcher {
  constructor(tau = 2.0) { this.tau = tau; this.reset(); }
  reset() {
    this.ema = LAGS.map(() => null); this.lastT = null; this.lag = LAGS[2];
    this.prevUser = null; this.prevUserT = null; this.userMotion = null;
  }
  match(userDirs, coachAt, t, opts = {}) {
    const dt = this.lastT == null ? 0.05 : Math.max(0.001, Math.min(0.5, t - this.lastT));
    this.lastT = t;
    const a = 1 - Math.exp(-dt / this.tau);
    const sims = LAGS.map((lag) => (t - lag < 0 ? 0 : similarity(userDirs, coachAt(t - lag), opts)));
    let bi = 0;
    sims.forEach((s, i) => {
      this.ema[i] = this.ema[i] == null ? s : this.ema[i] + a * (s - this.ema[i]);
      if (this.ema[i] > this.ema[bi]) bi = i;
    });
    this.lag = LAGS[bi];
    // how much you are moving (only measured on new camera frames)
    if (userDirs !== this.prevUser) {
      if (this.prevUser && this.prevUserT != null && t > this.prevUserT) {
        const rate = poseChange(userDirs, this.prevUser) / (t - this.prevUserT);
        const k = 1 - Math.exp(-(t - this.prevUserT) / 0.8);
        this.userMotion = this.userMotion == null ? rate : this.userMotion + k * (rate - this.userMotion);
      }
      this.prevUser = userDirs; this.prevUserT = t;
    }
    // a still body cannot match a moving coach, even when the shapes line up for a moment
    const tc = t - this.lag;
    const coachMotion = tc > 0.2 ? poseChange(coachAt(tc), coachAt(tc - 0.2)) / 0.2 : 0;
    let factor = 1;
    if (coachMotion > 0.8 && this.userMotion != null) factor = Math.max(0.3, Math.min(1, this.userMotion / (0.4 * coachMotion)));
    this.factor = factor;
    return sims[bi] * factor;
  }
}

export class ScoreKeeper {
  constructor() { this.reset(); }
  reset() {
    this.beats = new Map(); // beat index -> mean sim in that beat
    this.acc = new Map(); // beat index -> [sum, n]
    this.frames = 0;
    this.trackedFrames = 0;
    this.combo = 0;
    this.bestCombo = 0;
    this.lastClosedBeat = -1;
    this.perMove = {};
  }

  /** Record one frame. beat: current beat (float, >= 0 during moves). sim: null if no body was seen. */
  push(beat, sim, moveName) {
    this.frames++;
    if (beat < 0) return null;
    const b = Math.floor(beat);
    if (sim != null) {
      this.trackedFrames++;
      const a = this.acc.get(b) || [0, 0];
      a[0] += sim; a[1]++;
      this.acc.set(b, a);
      this.beats.set(b, a[0] / a[1]);
      if (moveName) {
        const m = (this.perMove[moveName] ||= { sum: 0, n: 0 });
        m.sum += sim; m.n++;
      }
    } else if (!this.beats.has(b)) {
      this.beats.set(b, 0);
    }
    // close finished beats and return the grade of the last one
    let closed = null;
    for (let k = this.lastClosedBeat + 1; k < b; k++) {
      const s = this.beats.get(k) ?? 0;
      const g = gradeFor(s);
      if (g.tone === 'perfect' || g.tone === 'great') { this.combo++; this.bestCombo = Math.max(this.bestCombo, this.combo); }
      else if (g.tone === 'keep') this.combo = 0;
      closed = { beat: k, sim: s, grade: g };
      this.lastClosedBeat = k;
    }
    return closed;
  }

  /** 0..100 */
  get score() {
    if (!this.beats.size) return 0;
    let sum = 0, n = 0;
    for (const [k, s] of this.beats) { if (k <= this.lastClosedBeat) { sum += s; n++; } }
    return n ? Math.round((sum / n) * 100) : 0;
  }

  get trackedShare() { return this.frames ? this.trackedFrames / this.frames : 0; }

  summary() {
    const moves = Object.entries(this.perMove)
      .map(([name, m]) => ({ name, avg: Math.round((m.sum / m.n) * 100) }))
      .sort((a, b) => b.avg - a.avg);
    return { score: this.score, bestCombo: this.bestCombo, beats: this.lastClosedBeat + 1, best: moves[0] || null, practice: moves[moves.length - 1] || null };
  }
}

/** Stars for the end card: generous, because showing up is the point. */
export function starsFor(score) {
  if (score >= 75) return 3;
  if (score >= 50) return 2;
  return 1;
}
