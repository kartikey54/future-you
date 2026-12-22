// Skeleton maths shared by the coach, the scoring and the Future You avatar.
// Coordinates: metres, screen space as seen in a mirror. x right, y up, z toward the viewer.
// Joint names use screen sides: l* = screen left (the user's own left in the mirror).

export const BODY = {
  shoulderHalf: 0.2,
  hipHalf: 0.11,
  torso: 0.52, // pelvis to neck
  neckToHead: 0.21,
  upperArm: 0.29,
  forearm: 0.27,
  thigh: 0.44,
  shin: 0.43,
};

export const JOINTS = ['pelvis', 'neck', 'head', 'lSh', 'rSh', 'lEl', 'rEl', 'lWr', 'rWr', 'lHip', 'rHip', 'lKn', 'rKn', 'lAn', 'rAn'];

// MediaPipe Pose landmark index per joint (screen-left = the person's left in a mirror view).
export const MP = { nose: 0, lSh: 11, rSh: 12, lEl: 13, rEl: 14, lWr: 15, rWr: 16, lHip: 23, rHip: 24, lKn: 25, rKn: 26, lAn: 27, rAn: 28 };

// Bones used to compare two poses. [from, to, weight, group]
export const BONES = [
  ['pelvis', 'neck', 1.0, 'torso'],
  ['lSh', 'lEl', 1.2, 'arm'],
  ['lEl', 'lWr', 0.9, 'arm'],
  ['rSh', 'rEl', 1.2, 'arm'],
  ['rEl', 'rWr', 0.9, 'arm'],
  ['lHip', 'lKn', 0.6, 'leg'],
  ['lKn', 'lAn', 0.5, 'leg'],
  ['rHip', 'rKn', 0.6, 'leg'],
  ['rKn', 'rAn', 0.5, 'leg'],
];

// ---------- tiny vector helpers (plain arrays, no allocations worth worrying about) ----------
export const v = {
  add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  mul: (a, s) => [a[0] * s, a[1] * s, a[2] * s],
  dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  len: (a) => Math.hypot(a[0], a[1], a[2]),
  norm: (a) => {
    const l = Math.hypot(a[0], a[1], a[2]);
    return l > 1e-9 ? [a[0] / l, a[1] / l, a[2] / l] : [0, -1, 0];
  },
  lerp: (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t],
  mid: (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2],
};

const rad = (d) => (d * Math.PI) / 180;

/** Rotate unit vector a toward unit vector b by angle (radians), staying on the great circle. */
export function rotateToward(a, b, angle) {
  const d = Math.max(-1, Math.min(1, v.dot(a, b)));
  const full = Math.acos(d);
  if (full < 1e-6) return a;
  const t = Math.min(1, angle / full);
  // slerp
  const s = Math.sin(full);
  const w1 = Math.sin((1 - t) * full) / s;
  const w2 = Math.sin(t * full) / s;
  return v.norm([a[0] * w1 + b[0] * w2, a[1] * w1 + b[1] * w2, a[2] * w1 + b[2] * w2]);
}

function armDirs(side, a) {
  const s = side; // -1 screen left, +1 screen right
  const sh = rad(a.sh);
  const f = a.fwd || 0;
  const upper = v.norm([s * Math.sin(sh) * (1 - 0.75 * Math.abs(f)), -Math.cos(sh), f * 0.95]);
  // elbows fold forward when the arm is low, and up/inward when it is high
  // squared, so a half-raised bent arm reaches forward rather than folding up into a cactus
  const k = Math.min(1, a.sh / 120) ** 2;
  let target = v.norm(v.lerp([0, 0.15, 1], [-s * 0.35, 1, 0.25], k));
  // inw: the forearm folds across the body instead (hands meet in front for a clap or a hug)
  if (a.inw) target = v.norm(v.lerp(target, [-s * 0.6, 0.38, 0.7], Math.min(1, a.inw)));
  const fore = rotateToward(upper, target, rad(a.el));
  return [upper, fore];
}

function legDirs(side, l) {
  const s = side;
  const out = rad(l.out);
  const lift = rad(l.lift);
  const shinA = rad(l.lift - l.kn);
  const thigh = v.norm([s * Math.sin(out) * Math.cos(lift), -Math.cos(out) * Math.cos(lift), Math.sin(lift)]);
  const shin = v.norm([s * Math.sin(out) * Math.cos(shinA), -Math.cos(out) * Math.cos(shinA), Math.sin(shinA)]);
  return [thigh, shin];
}

/**
 * Directions describe a pose independent of body size. Both the coach (from angles) and the
 * user (from landmarks) are turned into directions, then rebuilt with the avatar's own bones.
 */
export function dirsFromSpec(spec) {
  const lean = rad(spec.lean || 0);
  const up = [Math.sin(lean), Math.cos(lean), 0];
  const right = [Math.cos(lean), -Math.sin(lean), 0];
  const [lUp, lFore] = armDirs(-1, spec.L);
  const [rUp, rFore] = armDirs(1, spec.R);
  const [lTh, lSh] = legDirs(-1, spec.lL);
  const [rTh, rSh] = legDirs(1, spec.lR);
  return {
    up, right, hipRight: [1, 0, 0],
    lUpper: lUp, lFore, rUpper: rUp, rFore,
    lThigh: lTh, lShin: lSh, rThigh: rTh, rShin: rSh,
    root: [spec.shift || 0, spec.bob || 0, 0],
    legsKnown: true,
  };
}

/** Rebuild joint positions from directions with the given body proportions. */
export function jointsFromDirs(d, body = BODY, opts = {}) {
  const pelvis = [d.root[0], 0, d.root[2] || 0];
  const neck = v.add(pelvis, v.mul(d.up, body.torso));
  const head = v.add(neck, v.mul(d.up, body.neckToHead));
  const lSh = v.add(neck, v.mul(d.right, -body.shoulderHalf));
  const rSh = v.add(neck, v.mul(d.right, body.shoulderHalf));
  const lEl = v.add(lSh, v.mul(d.lUpper, body.upperArm));
  const rEl = v.add(rSh, v.mul(d.rUpper, body.upperArm));
  const lWr = v.add(lEl, v.mul(d.lFore, body.forearm));
  const rWr = v.add(rEl, v.mul(d.rFore, body.forearm));
  const lHip = v.add(pelvis, v.mul(d.hipRight, -body.hipHalf));
  const rHip = v.add(pelvis, v.mul(d.hipRight, body.hipHalf));
  const lKn = v.add(lHip, v.mul(d.lThigh, body.thigh));
  const rKn = v.add(rHip, v.mul(d.rThigh, body.thigh));
  const lAn = v.add(lKn, v.mul(d.lShin, body.shin));
  const rAn = v.add(rKn, v.mul(d.rShin, body.shin));
  const j = { pelvis, neck, head, lSh, rSh, lEl, rEl, lWr, rWr, lHip, rHip, lKn, rKn, lAn, rAn };
  // stand on the floor: the lowest ankle touches floorY, then add the bounce
  const floorY = opts.floorY ?? -(body.thigh + body.shin);
  const lowest = Math.min(lAn[1], rAn[1]);
  const dy = opts.seated ? opts.seatY ?? 0 : floorY - lowest + Math.max(0, d.root[1]) + Math.min(0, d.root[1]) * 0.5;
  for (const k of JOINTS) j[k] = [j[k][0], j[k][1] + dy, j[k][2]];
  return j;
}

/** MediaPipe world landmarks (metres, x right in the raw image, y down) to mirrored screen space. */
export function mirrorLandmark(p) {
  return [-p.x, -p.y, -p.z];
}

const VIS = 0.5;

/**
 * Directions from a MediaPipe result. Returns null if the upper body is not visible.
 * world: worldLandmarks[0], image: landmarks[0] (normalised 0..1, used for left/right travel).
 */
export function dirsFromLandmarks(world, image, fallback) {
  if (!world || world.length < 29) return null;
  const vis = (i) => (world[i].visibility ?? image?.[i]?.visibility ?? 1);
  const need = [MP.lSh, MP.rSh, MP.lEl, MP.rEl, MP.lWr, MP.rWr];
  if (need.some((i) => vis(i) < 0.3)) return null;
  const P = (i) => mirrorLandmark(world[i]);
  const lSh = P(MP.lSh), rSh = P(MP.rSh);
  const hipsSeen = vis(MP.lHip) > VIS && vis(MP.rHip) > VIS;
  const lHip = hipsSeen ? P(MP.lHip) : v.add(lSh, [0.05, -0.5, 0]);
  const rHip = hipsSeen ? P(MP.rHip) : v.add(rSh, [-0.05, -0.5, 0]);
  const midSh = v.mid(lSh, rSh), midHip = v.mid(lHip, rHip);
  const up = v.norm(v.sub(midSh, midHip));
  let right = v.sub(rSh, lSh);
  right = v.norm(v.sub(right, v.mul(up, v.dot(right, up))));
  let hipRight = v.sub(rHip, lHip);
  hipRight = v.norm(v.sub(hipRight, v.mul(up, v.dot(hipRight, up))));
  const bone = (a, b) => v.norm(v.sub(P(b), P(a)));
  const legsSeen = hipsSeen && [MP.lKn, MP.rKn, MP.lAn, MP.rAn].every((i) => vis(i) > VIS);
  const fb = fallback || dirsFromSpec({ L: { sh: 12, el: 15 }, R: { sh: 12, el: 15 }, lL: { out: 5, lift: 0, kn: 0 }, lR: { out: 5, lift: 0, kn: 0 } });
  // travel left/right in the frame; mirrored so moving to your left moves the avatar left
  let rootX = 0;
  if (image && image[MP.lHip] && image[MP.rHip] && hipsSeen) {
    const cx = (image[MP.lHip].x + image[MP.rHip].x) / 2;
    rootX = Math.max(-0.45, Math.min(0.45, (0.5 - cx) * 1.4));
  }
  return {
    up, right, hipRight,
    lUpper: bone(MP.lSh, MP.lEl), lFore: bone(MP.lEl, MP.lWr),
    rUpper: bone(MP.rSh, MP.rEl), rFore: bone(MP.rEl, MP.rWr),
    lThigh: legsSeen ? bone(MP.lHip, MP.lKn) : fb.lThigh,
    lShin: legsSeen ? bone(MP.lKn, MP.lAn) : fb.lShin,
    rThigh: legsSeen ? bone(MP.rHip, MP.rKn) : fb.rThigh,
    rShin: legsSeen ? bone(MP.rKn, MP.rAn) : fb.rShin,
    root: [rootX, 0, 0],
    legsKnown: legsSeen,
  };
}

/**
 * Future You: same moves, with the posture and spring that practice brings.
 * level 1..10. Never changes what you did, only how it is carried.
 */
export function enhanceDirs(d, level = 1, beatPhase = 0, reducedMotion = false) {
  const L = Math.max(1, Math.min(10, level));
  const posture = 0.3 + 0.035 * L; // pull the spine toward upright
  const energy = 0.1 + 0.02 * L; // lift the arms higher
  const upright = [0, 1, 0];
  const up = v.norm(v.lerp(d.up, upright, posture));
  const right = v.norm(v.sub(d.right, v.mul(up, v.dot(d.right, up))));
  const lift = (dir) => {
    // angle from straight down, scaled up a little, capped before straight up
    const down = [0, -1, 0];
    const ang = Math.acos(Math.max(-1, Math.min(1, v.dot(dir, down))));
    const target = Math.min(Math.PI * 0.97, ang * (1 + energy));
    if (ang < 0.05) return dir;
    return rotateToward(dir, [0, 1, 0], target - ang);
  };
  const bounce = reducedMotion ? 0 : (0.012 + 0.003 * L) * Math.abs(Math.sin(beatPhase * Math.PI));
  return {
    ...d,
    up, right,
    lUpper: lift(d.lUpper), rUpper: lift(d.rUpper),
    root: [d.root[0], d.root[1] + bounce, d.root[2]],
  };
}

/** Pose similarity 0..1 between two direction sets. */
export function similarity(a, b, opts = {}) {
  const pairs = [
    ['up', 1.0, 'torso'],
    ['lUpper', 1.2, 'arm'], ['lFore', 0.9, 'arm'],
    ['rUpper', 1.2, 'arm'], ['rFore', 0.9, 'arm'],
    ['lThigh', 0.6, 'leg'], ['lShin', 0.5, 'leg'],
    ['rThigh', 0.6, 'leg'], ['rShin', 0.5, 'leg'],
  ];
  let sum = 0, wsum = 0;
  for (let [k, w, g] of pairs) {
    if (g === 'leg' && (opts.seated || !a.legsKnown || !b.legsKnown)) continue;
    if (opts.weights) w = opts.weights[k] ?? w;
    // depth from a single camera is noisy, so it counts for half
    const p = v.norm([a[k][0], a[k][1], a[k][2] * 0.5]);
    const q = v.norm([b[k][0], b[k][1], b[k][2] * 0.5]);
    const c = v.dot(p, q);
    const s = Math.max(0, Math.min(1, (c - 0.6) / (0.96 - 0.6)));
    sum += s * w;
    wsum += w;
  }
  return wsum ? sum / wsum : 0;
}

/** One Euro filter for jittery landmarks (Casiez et al. 2012). */
export class OneEuro {
  constructor(minCutoff = 1.4, beta = 0.6, dCutoff = 1.0) {
    this.minCutoff = minCutoff; this.beta = beta; this.dCutoff = dCutoff;
    this.x = null; this.dx = null; this.t = null;
  }
  static alpha(cutoff, dt) {
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / dt);
  }
  filter(value, t) {
    if (this.x === null) { this.x = value.slice(); this.dx = value.map(() => 0); this.t = t; return value.slice(); }
    const dt = Math.max(1e-3, t - this.t);
    this.t = t;
    const out = [];
    for (let i = 0; i < value.length; i++) {
      const d = (value[i] - this.x[i]) / dt;
      const ad = OneEuro.alpha(this.dCutoff, dt);
      this.dx[i] = this.dx[i] + ad * (d - this.dx[i]);
      const cutoff = this.minCutoff + this.beta * Math.abs(this.dx[i]);
      const a = OneEuro.alpha(cutoff, dt);
      this.x[i] = this.x[i] + a * (value[i] - this.x[i]);
      out.push(this.x[i]);
    }
    return out;
  }
}

const DIR_KEYS = ['up', 'right', 'hipRight', 'lUpper', 'lFore', 'rUpper', 'rFore', 'lThigh', 'lShin', 'rThigh', 'rShin', 'root'];

/** Smooths a whole direction set over time. */
export class DirSmoother {
  constructor(minCutoff, beta) { this.f = new OneEuro(minCutoff, beta); }
  push(d, t) {
    const flat = [];
    for (const k of DIR_KEYS) flat.push(...d[k]);
    const s = this.f.filter(flat, t);
    const out = { legsKnown: d.legsKnown };
    DIR_KEYS.forEach((k, i) => {
      const val = s.slice(i * 3, i * 3 + 3);
      out[k] = k === 'root' ? val : v.norm(val);
    });
    return out;
  }
  reset() { this.f = new OneEuro(this.f.minCutoff, this.f.beta); }
}

/** Blend two direction sets (used to ease the avatar in and out of camera control). */
export function blendDirs(a, b, t) {
  const out = { legsKnown: t < 0.5 ? a.legsKnown : b.legsKnown };
  for (const k of DIR_KEYS) out[k] = k === 'root' ? v.lerp(a[k], b[k], t) : v.norm(v.lerp(a[k], b[k], t));
  return out;
}
