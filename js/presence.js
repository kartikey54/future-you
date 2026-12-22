// Who is dancing, are they in the picture, and what one thing should they fix.
// Pure logic, fed with pose results and a clock, so it can be unit tested.

export const FRAMING = {
  vis: 0.6, // a landmark counts as seen above this visibility
  inOnMs: 400, // in frame after this long
  inOffMs: 1500, // out of frame after this long
  markerOnMs: 300,
  markerOffMs: 600,
  noPoseMs: 2000,
  crowdMs: 1000,
  crowdRatio: 0.4, // a second person taller than this share of the dancer
  minHeight: 0.35, // body under this share of frame height: come closer
  offCentre: 0.2,
  darkLuma: 45,
  readyMs: 3000, // holding still also starts, a little slower than a raised hand
  raiseMs: 500,
  switchFrames: 30,
};

const KEY_STAND = [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28];
const KEY_SEAT = [0, 11, 12, 13, 14, 15, 16, 23, 24];

export const MARKERS = {
  head: [0],
  lhand: [15],
  rhand: [16],
  hips: [23, 24],
  feet: [27, 28],
};

const seen = (lm, i) => {
  const p = lm?.[i];
  return !!p && (p.visibility ?? 1) > FRAMING.vis && p.x > 0.005 && p.x < 0.995 && p.y > 0.005 && p.y < 0.995;
};

/** Bounding box of the visible landmarks, image coords. */
export function bodyBox(lm) {
  let x0 = 1, y0 = 1, x1 = 0, y1 = 0, n = 0;
  for (let i = 0; i < 33; i++) {
    const p = lm?.[i];
    if (!p || (p.visibility ?? 1) < 0.5) continue;
    x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); n++;
  }
  if (n < 4) return null;
  // the nose is not the top of the head
  const shoulder = lm[11] && lm[12] ? Math.abs(lm[11].x - lm[12].x) : 0.1;
  y0 = Math.max(0, y0 - shoulder * 0.45);
  return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
}

/** Pick the main dancer: big and central at first, then whoever stays nearest. */
export class PrimaryPicker {
  constructor() { this.reset(); }
  reset() { this.last = null; this.challenger = 0; }
  pick(poses) {
    if (!poses || !poses.length) return -1;
    if (poses.length === 1) { this.last = hip(poses[0].image); return 0; }
    const scores = poses.map((p) => {
      const b = bodyBox(p.image);
      if (!b) return -1;
      return 0.7 * (b.w * b.h) * 4 + 0.3 * (1 - Math.min(1, Math.abs(b.cx - 0.5) * 2));
    });
    let best = scores.indexOf(Math.max(...scores));
    if (this.last) {
      const d = poses.map((p) => { const h = hip(p.image); return h ? Math.hypot(h[0] - this.last[0], h[1] - this.last[1]) : 9; });
      const near = d.indexOf(Math.min(...d));
      if (near !== best) {
        this.challenger++;
        if (this.challenger < FRAMING.switchFrames) best = near;
        else this.challenger = 0;
      } else this.challenger = 0;
    }
    this.last = hip(poses[best].image);
    return best;
  }
}
function hip(lm) {
  if (!lm?.[23] || !lm?.[24]) return null;
  return [(lm[23].x + lm[24].x) / 2, (lm[23].y + lm[24].y) / 2];
}

/** Tracks presence with hysteresis, the five setup markers and the status line. */
export class Presence {
  constructor() { this.reset(); }
  reset() {
    this.inFrame = false;
    this.inSince = null; this.outSince = null;
    this.lastPose = -1e9;
    this.crowdSince = null;
    this.markers = Object.fromEntries(Object.keys(MARKERS).map((k) => [k, { on: false, since: null, lostAt: null }]));
    this.ready = 0; // 0..1 ready ring
    this.raiseSince = null;
    this.box = null;
    this.lm = null;
    this.status = 'loading';
    this.startedAt = -1;
  }

  /**
   * poses: [{image, world}] with the primary first, or [] / null when no one is seen.
   * now: ms. opts: { seated, light: {dark, backlit} | null, loading }
   */
  update(poses, now, opts = {}) {
    if (this.startedAt < 0) this.startedAt = now;
    const seated = !!opts.seated;
    const lm = poses?.[0]?.image || null;
    if (lm) this.lastPose = now;
    this.lm = lm;
    this.box = lm ? bodyBox(lm) : null;

    // in frame: most key landmarks seen, with hysteresis both ways
    const keys = seated ? KEY_SEAT : KEY_STAND;
    const need = seated ? 7 : 9;
    const rawIn = !!lm && keys.filter((i) => seen(lm, i)).length >= need;
    if (rawIn) { this.outSince = null; this.inSince ??= now; if (!this.inFrame && now - this.inSince >= FRAMING.inOnMs) this.inFrame = true; }
    else { this.inSince = null; this.outSince ??= now; if (this.inFrame && now - this.outSince >= FRAMING.inOffMs) this.inFrame = false; }

    // markers fill after 300 ms seen, empty after 600 ms missing
    for (const [k, ids] of Object.entries(MARKERS)) {
      const m = this.markers[k];
      const ok = !!lm && ids.every((i) => seen(lm, i));
      if (ok) { m.lostAt = null; m.since ??= now; if (!m.on && now - m.since >= FRAMING.markerOnMs) m.on = true; }
      else { m.since = null; m.lostAt ??= now; if (m.on && now - m.lostAt >= FRAMING.markerOffMs) m.on = false; }
    }

    // a second, large person in view
    const second = poses?.[1]?.image ? bodyBox(poses[1].image) : null;
    if (second && this.box && second.h > FRAMING.crowdRatio * this.box.h) this.crowdSince ??= now;
    else this.crowdSince = null;

    this.status = statusFor({
      loading: opts.loading,
      dark: opts.light?.dark, backlit: opts.light?.backlit,
      noPoseFor: now - Math.max(this.lastPose, this.startedAt),
      hasPose: !!lm,
      crowd: this.crowdSince != null && now - this.crowdSince >= FRAMING.crowdMs,
      lm, box: this.box, seated,
      markers: this.markers,
    });

    // ready ring fills while everything holds, drains (not snaps) otherwise
    const dt = Math.min(0.25, Math.max(0, (now - (this.lastNow ?? now)) / 1000));
    this.lastNow = now;
    const rate = 1000 / FRAMING.readyMs;
    this.ready = Math.max(0, Math.min(1, this.ready + (this.status === 'ready' ? dt * rate : -dt * rate)));

    // hands-free start: a hand above the head
    const up = lm && seen(lm, 0) && ((seen(lm, 15) && lm[15].y < lm[0].y - 0.04) || (seen(lm, 16) && lm[16].y < lm[0].y - 0.04));
    if (up) this.raiseSince ??= now; else this.raiseSince = null;
    this.raised = !!up && now - this.raiseSince >= FRAMING.raiseMs;
    return this;
  }

  requiredMarkers(seated) { return seated ? ['head', 'lhand', 'rhand', 'hips'] : Object.keys(MARKERS); }
}

export const STATUS_TEXT = {
  loading: 'Getting ready',
  dark: 'Add some light in front of you',
  backlit: 'Turn away from the window',
  absent: 'Step into the picture',
  crowd: 'One dancer at a time',
  back: 'Step back a little',
  closer: 'Come a bit closer',
  left: 'Move left',
  right: 'Move right',
  ready: 'Raise a hand to start',
  hold: 'Hold still',
};

/** The one thing to fix, first match wins. Pure. */
export function statusFor(s) {
  if (s.dark) return 'dark';
  if (s.backlit) return 'backlit';
  if (s.loading) return 'loading';
  if (!s.hasPose) return s.noPoseFor >= FRAMING.noPoseMs ? 'absent' : 'loading';
  if (s.crowd) return 'crowd';
  const lm = s.lm, b = s.box;
  const cut = (i) => !lm[i] || (lm[i].visibility ?? 1) < FRAMING.vis || lm[i].y < 0.01 || lm[i].y > 0.99 || lm[i].x < 0.01 || lm[i].x > 0.99;
  const headCut = cut(0) || (b && b.y0 <= 0.005);
  const hipsCut = cut(23) || cut(24);
  const handsCut = cut(15) || cut(16);
  const feetCut = !s.seated && (cut(27) || cut(28));
  if (headCut || hipsCut || handsCut || feetCut) return 'back';
  if (b && b.h < FRAMING.minHeight) return 'closer';
  if (b) {
    const shown = 1 - b.cx; // the picture is mirrored
    if (shown > 0.5 + FRAMING.offCentre) return 'left';
    if (shown < 0.5 - FRAMING.offCentre) return 'right';
  }
  const req = s.seated ? ['head', 'lhand', 'rhand', 'hips'] : ['head', 'lhand', 'rhand', 'hips', 'feet'];
  if (req.every((k) => s.markers?.[k]?.on)) return 'ready';
  return 'hold';
}
