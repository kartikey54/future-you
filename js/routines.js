// Original moves and routines. Every move here was written for this app.
// Poses are described in SCREEN space as the user sees them in the mirror:
//   "L" means the side of the screen on the left, "R" the right.
// Angles are in degrees.
//   arm: sh = shoulder angle from hanging down (0) through out to the side (90) to straight up (180)
//        el = elbow bend (0 = straight), fwd = how much the arm points toward the viewer (0..1)
//        inw = forearm folds across the body (0..1), so the hands meet in front (clap, hug)
//   leg: out = hip angle out to the side, lift = knee lift toward the viewer (0..90), kn = knee bend
//   lean = torso lean (+ toward screen right), shift = hips shift in metres (+ right), bob = vertical (m)
// key: the beat that shows the move best. The move picture, Future You's teaching beat and the cue
// all agree on it (Step Touch: the clap, not the arms-out step).

export const MOVES = {
  march: {
    key: 0,
    name: 'March',
    cue: 'Lift your knees, swing your arms',
    beats: 2,
    impact: 'low',
    keys: [
      { t: 0, L: { sh: 50, el: 85, fwd: 0.8 }, R: { sh: 25, el: 40, fwd: -0.5 }, lL: { lift: 55, kn: 75 }, lR: {}, bob: 0.0 },
      { t: 0.5, L: { sh: 30, el: 70 }, R: { sh: 30, el: 70 }, lL: { lift: 10, kn: 15 }, lR: { lift: 10, kn: 15 }, bob: -0.02 },
      { t: 1, L: { sh: 25, el: 40, fwd: -0.5 }, R: { sh: 50, el: 85, fwd: 0.8 }, lL: {}, lR: { lift: 55, kn: 75 }, bob: 0.0 },
      { t: 1.5, L: { sh: 30, el: 70 }, R: { sh: 30, el: 70 }, lL: { lift: 10, kn: 15 }, lR: { lift: 10, kn: 15 }, bob: -0.02 },
    ],
  },
  stepTouch: {
    key: 1,
    name: 'Step Touch',
    cue: 'Step side to side, then clap',
    beats: 4,
    impact: 'low',
    keys: [
      { t: 0, L: { sh: 100, el: 10 }, R: { sh: 100, el: 10 }, lL: { out: 16 }, lR: { out: 4 }, shift: -0.12, bob: -0.02 },
      { t: 1, L: { sh: 38, el: 92, fwd: 0.85, inw: 1 }, R: { sh: 38, el: 92, fwd: 0.85, inw: 1 }, lL: { out: 4 }, lR: { out: 4, kn: 25 }, shift: -0.14, bob: 0.0 },
      { t: 2, L: { sh: 100, el: 10 }, R: { sh: 100, el: 10 }, lL: { out: 4 }, lR: { out: 16 }, shift: 0.12, bob: -0.02 },
      { t: 3, L: { sh: 38, el: 92, fwd: 0.85, inw: 1 }, R: { sh: 38, el: 92, fwd: 0.85, inw: 1 }, lL: { out: 4, kn: 25 }, lR: { out: 4 }, shift: 0.14, bob: 0.0 },
    ],
  },
  reachUp: {
    key: 0,
    name: 'Reach Up',
    cue: 'Reach one hand to the sky',
    beats: 4,
    impact: 'low',
    keys: [
      { t: 0, L: { sh: 170, el: 5 }, R: { sh: 15, el: 40 }, lL: {}, lR: { out: 10, kn: 10 }, lean: 6, bob: 0.02 },
      { t: 1, L: { sh: 60, el: 80 }, R: { sh: 60, el: 80 }, lL: {}, lR: {}, lean: 0, bob: -0.03 },
      { t: 2, L: { sh: 15, el: 40 }, R: { sh: 170, el: 5 }, lL: { out: 10, kn: 10 }, lR: {}, lean: -6, bob: 0.02 },
      { t: 3, L: { sh: 60, el: 80 }, R: { sh: 60, el: 80 }, lL: {}, lR: {}, lean: 0, bob: -0.03 },
    ],
  },
  openClose: {
    key: 0,
    name: 'Open Wide',
    cue: 'Arms wide, then hug in',
    beats: 4,
    impact: 'low',
    keys: [
      { t: 0, L: { sh: 95, el: 5 }, R: { sh: 95, el: 5 }, lL: { out: 8 }, lR: { out: 8 }, bob: 0.01 },
      { t: 2, L: { sh: 62, el: 88, fwd: 0.8, inw: 0.9 }, R: { sh: 62, el: 88, fwd: 0.8, inw: 0.9 }, lL: { out: 4, kn: 15 }, lR: { out: 4, kn: 15 }, bob: -0.04 },
    ],
  },
  sideBend: {
    key: 0,
    name: 'Rainbow',
    cue: 'Sweep one arm over your head',
    beats: 8,
    impact: 'low',
    keys: [
      { t: 0, L: { sh: 160, el: 20 }, R: { sh: 20, el: 30 }, lL: { out: 12 }, lR: { out: 12 }, lean: 16 },
      { t: 2, L: { sh: 90, el: 10 }, R: { sh: 90, el: 10 }, lL: { out: 12 }, lR: { out: 12 }, lean: 0 },
      { t: 4, L: { sh: 20, el: 30 }, R: { sh: 160, el: 20 }, lL: { out: 12 }, lR: { out: 12 }, lean: -16 },
      { t: 6, L: { sh: 90, el: 10 }, R: { sh: 90, el: 10 }, lL: { out: 12 }, lR: { out: 12 }, lean: 0 },
    ],
  },
  skyPunch: {
    key: 0,
    name: 'Sky Punch',
    cue: 'Punch up on the diagonal',
    beats: 2,
    impact: 'mid',
    keys: [
      { t: 0, L: { sh: 140, el: 5 }, R: { sh: 40, el: 110 }, lL: { out: 10, kn: 15 }, lR: { out: 10, kn: 15 }, bob: 0.0, lean: 5 },
      { t: 1, L: { sh: 40, el: 110 }, R: { sh: 140, el: 5 }, lL: { out: 10, kn: 15 }, lR: { out: 10, kn: 15 }, bob: 0.0, lean: -5 },
    ],
    low: 'reachUp',
  },
  kneeLift: {
    key: 1,
    name: 'Knee Lift',
    cue: 'Knee up, elbows meet it',
    beats: 4,
    impact: 'mid',
    keys: [
      { t: 0, L: { sh: 150, el: 30 }, R: { sh: 150, el: 30 }, lL: {}, lR: { out: 6 }, bob: 0.0 },
      { t: 1, L: { sh: 45, el: 110, fwd: 0.5 }, R: { sh: 45, el: 110, fwd: 0.5 }, lL: { lift: 80, kn: 90 }, lR: {}, bob: 0.03 },
      { t: 2, L: { sh: 150, el: 30 }, R: { sh: 150, el: 30 }, lL: { out: 6 }, lR: {}, bob: 0.0 },
      { t: 3, L: { sh: 45, el: 110, fwd: 0.5 }, R: { sh: 45, el: 110, fwd: 0.5 }, lL: {}, lR: { lift: 80, kn: 90 }, bob: 0.03 },
    ],
    low: 'march',
  },
  starJack: {
    key: 0,
    name: 'Star Jack',
    cue: 'Jump out wide, then in',
    beats: 2,
    impact: 'high',
    keys: [
      { t: 0, L: { sh: 150, el: 5 }, R: { sh: 150, el: 5 }, lL: { out: 22 }, lR: { out: 22 }, bob: 0.06 },
      { t: 1, L: { sh: 15, el: 10 }, R: { sh: 15, el: 10 }, lL: { out: 3 }, lR: { out: 3 }, bob: -0.03 },
    ],
    low: 'stepJack',
  },
  stepJack: {
    key: 0,
    name: 'Step Jack',
    cue: 'Step out wide, arms up',
    beats: 4,
    impact: 'low',
    keys: [
      { t: 0, L: { sh: 150, el: 5 }, R: { sh: 150, el: 5 }, lL: { out: 20 }, lR: { out: 4 }, shift: -0.06, bob: 0.0 },
      { t: 1, L: { sh: 15, el: 10 }, R: { sh: 15, el: 10 }, lL: { out: 4 }, lR: { out: 4 }, shift: 0, bob: -0.02 },
      { t: 2, L: { sh: 150, el: 5 }, R: { sh: 150, el: 5 }, lL: { out: 4 }, lR: { out: 20 }, shift: 0.06, bob: 0.0 },
      { t: 3, L: { sh: 15, el: 10 }, R: { sh: 15, el: 10 }, lL: { out: 4 }, lR: { out: 4 }, shift: 0, bob: -0.02 },
    ],
  },
  sway: {
    key: 0,
    name: 'Sway',
    cue: 'Sway your hips, hands float',
    beats: 4,
    impact: 'low',
    keys: [
      { t: 0, L: { sh: 70, el: 60 }, R: { sh: 40, el: 70 }, lL: { out: 8, kn: 15 }, lR: { out: 8 }, shift: -0.08, lean: 6, bob: -0.02 },
      { t: 2, L: { sh: 40, el: 70 }, R: { sh: 70, el: 60 }, lL: { out: 8 }, lR: { out: 8, kn: 15 }, shift: 0.08, lean: -6, bob: -0.02 },
    ],
  },
  victory: {
    key: 0,
    name: 'Victory',
    cue: 'Arms up in a V',
    beats: 8,
    impact: 'low',
    keys: [
      { t: 0, L: { sh: 150, el: 0 }, R: { sh: 150, el: 0 }, lL: { out: 10 }, lR: { out: 10 }, bob: 0.02 },
      { t: 4, L: { sh: 155, el: 0 }, R: { sh: 155, el: 0 }, lL: { out: 10 }, lR: { out: 10 }, bob: 0.0 },
    ],
  },
};

// Routines: segments of [moveId, beats]. Beats are multiples of the move length.
export const ROUTINES = [
  {
    id: 'taster',
    name: 'One-Minute Taster',
    blurb: 'A quick first dance. Easy moves, big smile.',
    bpm: 112,
    seed: 3,
    segments: [['march', 8], ['stepTouch', 16], ['reachUp', 16], ['openClose', 16], ['sway', 16], ['skyPunch', 16, { gold: true }], ['victory', 8]],
  },
  {
    id: 'sunrise',
    name: 'Sunrise Walk',
    blurb: 'A steady walking groove to wake up your body.',
    bpm: 104,
    seed: 11,
    segments: [
      ['march', 16], ['stepTouch', 32], ['reachUp', 32], ['march', 16], ['openClose', 32], ['sideBend', 32],
      ['stepTouch', 32], ['kneeLift', 32], ['march', 16], ['sway', 32], ['stepJack', 32], ['reachUp', 32, { gold: true }],
      ['sideBend', 32], ['march', 16], ['victory', 8],
    ],
  },
  {
    id: 'neon',
    name: 'Neon Groove',
    blurb: 'A brighter dance with punches and jacks.',
    bpm: 122,
    seed: 29,
    segments: [
      ['march', 16], ['stepTouch', 32], ['skyPunch', 32], ['sway', 32], ['starJack', 32], ['kneeLift', 32],
      ['openClose', 32], ['skyPunch', 32], ['stepTouch', 32], ['starJack', 32, { gold: true }], ['sideBend', 32], ['victory', 8, { gold: true }],
    ],
  },
];

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
// smooth in-out so the coach never snaps
const ease = (t) => t * t * (3 - 2 * t);

const ARM0 = { sh: 12, el: 15, fwd: 0, inw: 0 };
const LEG0 = { out: 5, lift: 0, kn: 0 };

function blendPart(a = {}, b = {}, t, base) {
  const out = {};
  for (const k of Object.keys(base)) out[k] = lerp(a[k] ?? base[k], b[k] ?? base[k], t);
  return out;
}

/** Pose spec for a move at a phase measured in beats (any real number). */
export function movePose(move, beatInMove) {
  const keys = move.keys;
  const len = move.beats;
  const p = ((beatInMove % len) + len) % len;
  let i = keys.length - 1;
  for (let k = 0; k < keys.length; k++) if (keys[k].t <= p) i = k;
  const a = keys[i];
  const b = keys[(i + 1) % keys.length];
  const tb = b.t > a.t ? b.t : b.t + len;
  const t = ease(clamp((p - a.t) / (tb - a.t), 0, 1));
  return {
    L: blendPart(a.L, b.L, t, ARM0),
    R: blendPart(a.R, b.R, t, ARM0),
    lL: blendPart(a.lL, b.lL, t, LEG0),
    lR: blendPart(a.lR, b.lR, t, LEG0),
    lean: lerp(a.lean ?? 0, b.lean ?? 0, t),
    shift: lerp(a.shift ?? 0, b.shift ?? 0, t),
    bob: lerp(a.bob ?? 0, b.bob ?? 0, t),
  };
}

/** Apply accessibility options to a move id. */
export function resolveMoveId(id, opts = {}) {
  const m = MOVES[id];
  if (opts.lowImpact && m.impact !== 'low' && m.low) return resolveMoveId(m.low, opts);
  return id;
}

/** Flatten a routine into a timeline of segments with start/end beats. */
export function buildTimeline(routine, opts = {}) {
  let beat = 0;
  const segs = [];
  for (const [id, beats, extra] of routine.segments) {
    const moveId = resolveMoveId(id, opts);
    segs.push({ baseId: id, moveId, move: MOVES[moveId], start: beat, end: beat + beats, gold: !!extra?.gold });
    beat += beats;
  }
  const countIn = 8; // one bar of 8 counts before the first move
  return { segs, countIn, totalBeats: beat, bpm: routine.bpm, routine };
}

/** Where are we in the timeline at a time in seconds since the music started. */
export function timelineAt(tl, seconds) {
  const beat = (seconds * tl.bpm) / 60 - tl.countIn;
  if (beat < 0) return { phase: 'countin', beat, count: Math.floor(beat + tl.countIn) + 1, seg: tl.segs[0], segIndex: 0 };
  if (beat >= tl.totalBeats) return { phase: 'done', beat, seg: null, segIndex: tl.segs.length };
  let idx = 0;
  while (idx < tl.segs.length - 1 && tl.segs[idx].end <= beat) idx++;
  const seg = tl.segs[idx];
  const next = tl.segs[idx + 1] || null;
  const inSeg = beat - seg.start;
  return {
    phase: 'move', beat, seg, segIndex: idx, next,
    beatInSeg: inSeg,
    count: (Math.floor(beat) % 8) + 1,
    beatsLeft: seg.end - beat,
  };
}

/** Coach pose spec at a time. Blends into the next move over the last beat. */
export function coachSpecAt(tl, seconds, opts = {}) {
  const at = timelineAt(tl, seconds);
  let spec;
  if (at.phase === 'countin') {
    // Future You previews the first move through the count-in, landing on its first beat at "go"
    spec = movePose(tl.segs[0].move, at.beat);
  }
  else if (at.phase === 'done') spec = movePose(MOVES.victory, 0);
  else {
    spec = movePose(at.seg.move, at.beatInSeg);
    if (at.next && at.beatsLeft < 1) {
      const nxt = movePose(at.next.move, 0);
      spec = blendSpec(spec, nxt, ease(1 - at.beatsLeft));
    }
  }
  if (opts.seated) spec = seatedSpec(spec);
  return spec;
}

export function blendSpec(a, b, t) {
  return {
    L: blendPart(a.L, b.L, t, ARM0), R: blendPart(a.R, b.R, t, ARM0),
    lL: blendPart(a.lL, b.lL, t, LEG0), lR: blendPart(a.lR, b.lR, t, LEG0),
    lean: lerp(a.lean, b.lean, t), shift: lerp(a.shift, b.shift, t), bob: lerp(a.bob, b.bob, t),
  };
}

/** Seated: keep the arms and the lean, sit the legs down. */
export function seatedSpec(s) {
  const seatedLeg = { out: 8, lift: 85, kn: 85 };
  return { ...s, lL: seatedLeg, lR: seatedLeg, shift: s.shift * 0.2, bob: 0, lean: s.lean * 0.7 };
}

export function routineSeconds(routine, opts = {}) {
  const tl = buildTimeline(routine, opts);
  return ((tl.totalBeats + tl.countIn) * 60) / tl.bpm;
}
