// Move pictures: a white stick figure at the move's biggest moment, with a thin arrow
// for the path of the hand that travels most. Drawn once per move and cached.
import { MOVES, movePose, seatedSpec } from './routines.js';
import { dirsFromSpec, jointsFromDirs, BODY } from './skeleton.js';

const cache = new Map();
const REST = dirsFromSpec({ L: {}, R: {}, lL: {}, lR: {} });

function angle(a, b) { return Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))); }

/** The beat inside a move where the body is furthest from standing. */
export function peakBeat(move, seated = false) {
  let best = 0, bestD = -1;
  for (let i = 0; i < 16; i++) {
    const b = (i / 16) * move.beats;
    let spec = movePose(move, b);
    if (seated) spec = seatedSpec(spec);
    const d = dirsFromSpec(spec);
    let s = 0;
    for (const k of ['lUpper', 'lFore', 'rUpper', 'rFore', 'lThigh', 'rThigh']) s += angle(d[k], REST[k]);
    if (s > bestD) { bestD = s; best = b; }
  }
  return best;
}

function jointsAt(move, beat, seated) {
  let spec = movePose(move, beat);
  if (seated) spec = seatedSpec(spec);
  return jointsFromDirs(dirsFromSpec(spec), BODY, { seated, seatY: -(BODY.shin) + 0.02 });
}

/**
 * Draw a move picture into ctx, fitted into a box.
 * opts: { x, y, size, color, seated, arrow }
 */
export function drawPicto(g, move, { x = 0, y = 0, size = 96, color = '#F6F5FA', seated = false, arrow = true, lw } = {}) {
  const peak = peakBeat(move, seated);
  const j = jointsAt(move, peak, seated);
  // fit a 2.3 m tall box
  const k = size / 2.3;
  const cx = x + size / 2, floor = y + size * 0.94;
  const floorY = -(BODY.thigh + BODY.shin);
  const P = (p) => [cx + p[0] * k, floor - (p[1] - floorY) * k];
  const w = lw ?? Math.max(2, size / 16);
  g.save();
  g.lineCap = 'round'; g.lineJoin = 'round';
  g.strokeStyle = color; g.fillStyle = color; g.lineWidth = w;
  const line = (...pts) => { g.beginPath(); pts.forEach((p, i) => { const q = P(p); i ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1]); }); g.stroke(); };
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, 0];
  const hipC = mid(j.lHip, j.rHip);
  line(hipC, j.neck);
  line(j.lSh, j.rSh);
  line(j.lSh, j.lEl, j.lWr);
  line(j.rSh, j.rEl, j.rWr);
  line(j.lHip, j.rHip);
  line(j.lHip, j.lKn, j.lAn);
  line(j.rHip, j.rKn, j.rAn);
  const h = P(j.head);
  g.beginPath(); g.arc(h[0], h[1] - size * 0.02, size * 0.075, 0, Math.PI * 2); g.fill();
  if (seated) { g.globalAlpha = 0.4; line([-0.25, floorY + BODY.shin, 0], [0.25, floorY + BODY.shin, 0]); g.globalAlpha = 1; }

  if (arrow) {
    // the hand that travels furthest over one cycle
    const N = 24;
    const paths = { lWr: [], rWr: [] };
    for (let i = 0; i <= N; i++) {
      const jj = jointsAt(move, peak - move.beats / 2 + (i / N) * move.beats * 0.5, seated);
      paths.lWr.push(jj.lWr); paths.rWr.push(jj.rWr);
    }
    const len = (pts) => pts.reduce((a, p, i) => (i ? a + Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) : 0), 0);
    const key = len(paths.lWr) >= len(paths.rWr) ? 'lWr' : 'rWr';
    const pts = paths[key];
    if (len(pts) > 0.15) {
      g.globalAlpha = 0.75;
      g.lineWidth = Math.max(1.25, w * 0.32);
      g.setLineDash([w * 0.6, w * 0.6]);
      // offset the path a little outward so it does not sit on the arm
      const off = key === 'lWr' ? -0.08 : 0.08;
      const pp = pts.map((p) => [p[0] + off, p[1], 0]);
      line(...pp);
      g.setLineDash([]);
      const a = P(pp[pp.length - 2]), b = P(pp[pp.length - 1]);
      const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
      const ah = Math.max(4, size * 0.07);
      g.beginPath();
      g.moveTo(b[0], b[1]);
      g.lineTo(b[0] - ah * Math.cos(ang - 0.5), b[1] - ah * Math.sin(ang - 0.5));
      g.lineTo(b[0] - ah * Math.cos(ang + 0.5), b[1] - ah * Math.sin(ang + 0.5));
      g.closePath(); g.fill();
    }
  }
  g.restore();
}

/** Cached offscreen picture for a move id. */
export function pictoImage(moveId, { size = 96, color = '#F6F5FA', seated = false, dpr = 1 } = {}) {
  const key = `${moveId}|${size}|${color}|${seated}|${dpr}`;
  if (cache.has(key)) return cache.get(key);
  const c = document.createElement('canvas');
  c.width = c.height = Math.round(size * dpr);
  const g = c.getContext('2d');
  g.scale(dpr, dpr);
  drawPicto(g, MOVES[moveId], { size, color, seated });
  cache.set(key, c);
  return c;
}

/** Inline SVG-free data URL picture, for DOM use (results practice chip, tiles). */
export function pictoURL(moveId, opts = {}) {
  return pictoImage(moveId, { ...opts, dpr: 2 }).toDataURL();
}

const SIGNAL = '#4FF0FF', GOLD = '#FFC24A', INK = '#F6F5FA';

function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}

/** The move strip along the bottom: compact tiles, the current move centred and lit,
 * the next ones dimmed. Tiles slide over on the last beat of each move. */
export class Strip {
  constructor(canvas) {
    this.canvas = canvas;
    this.g = canvas.getContext('2d');
  }
  size() {
    const c = this.canvas, dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = c.clientWidth, h = c.clientHeight;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    return { w, h, dpr };
  }
  /** tl: timeline, beat: current move beat (negative in the count-in). */
  render(tl, beat, { seated = false } = {}) {
    const { w, h, dpr } = this.size();
    const g = this.g;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    if (!tl || !w || !tl.segs.length) return;
    const segs = tl.segs;
    let idx = segs.findIndex((s) => beat < s.end);
    if (idx < 0) idx = segs.length - 1;
    const cur = segs[idx];
    const segLen = cur.end - cur.start;
    const into = beat - cur.start;
    const k = Math.max(0, Math.min(1, into - (segLen - 1)));
    const slide = idx < segs.length - 1 ? k * k * (3 - 2 * k) : 0;
    const pos = idx + slide;
    const phone = w < 600;
    const font = (px, wt) => `${wt} ${px}px Archivo, system-ui, sans-serif`;
    const beatsToNext = Math.max(0, Math.ceil(cur.end - Math.max(beat, cur.start) - 1e-6));
    if (phone) { this.pair(g, w, h, segs, idx, into, segLen, beatsToNext, seated, dpr, font); return; }
    const tile = Math.max(36, Math.floor((h - 46) / 1.2));
    const pitch = tile + 76;
    const cx = w * 0.5;
    const labelY = h - 12;
    for (let i = Math.max(0, idx - 1); i < segs.length; i++) {
      const d = i - pos;
      const x = cx + d * pitch;
      if (x < -pitch || x > w + pitch) continue;
      const seg = segs[i];
      const near = Math.max(0, 1 - Math.abs(d));
      const s = tile * (1 + 0.2 * near);
      const active = i === idx;
      const gold = !!seg.gold;
      const past = i < idx;
      const alpha = past ? 0.25 * (1 - slide) + 0.1 : active ? 1 : 0.5 + 0.5 * near;
      const bottom = h - 34;
      const x0 = x - s / 2, y0 = bottom - s;
      g.globalAlpha = alpha;
      roundRect(g, x0, y0, s, s, 14);
      g.fillStyle = active ? (gold ? 'rgba(255,194,74,0.14)' : 'rgba(79,240,255,0.12)') : 'rgba(246,245,250,0.05)';
      g.fill();
      g.lineWidth = active ? 2 : 1;
      g.strokeStyle = gold ? GOLD : active ? SIGNAL : 'rgba(246,245,250,0.16)';
      if (active) { g.shadowColor = gold ? GOLD : SIGNAL; g.shadowBlur = 16; }
      g.stroke();
      g.shadowBlur = 0;
      const ps = s * 0.82;
      const img = pictoImage(seg.moveId, { size: Math.round(tile), color: gold ? GOLD : active ? INK : INK, seated, dpr });
      g.drawImage(img, x - ps / 2, y0 + (s - ps) / 2, ps, ps);
      // beats left in the current move, as a thin bar inside the tile
      if (active && into >= 0) {
        const f = Math.max(0, Math.min(1, into / segLen));
        g.fillStyle = gold ? GOLD : SIGNAL;
        roundRect(g, x0 + 10, bottom - 8, Math.max(2, (s - 20) * f), 3, 1.5); g.fill();
      }
      g.font = font(active ? (phone ? 13 : 14) : 12, active ? 750 : 600);
      g.textAlign = 'center'; g.textBaseline = 'alphabetic';
      g.fillStyle = gold ? GOLD : INK;
      let label = seg.move.name;
      const maxW = pitch - 8;
      while (g.measureText(label).width > maxW && label.length > 3) label = label.slice(0, -2) + '\u2026';
      g.fillText(label, x, labelY);
      if (i === idx + 1 && beat >= 0 && slide < 0.05) {
        g.font = font(11, 700); g.fillStyle = 'rgba(246,245,250,0.7)';
        g.fillText(`NEXT IN ${beatsToNext}`, x, y0 - 8);
      }
    }
    g.globalAlpha = 1;
    g.textAlign = 'start';
  }
  /** Phone: the current move and the next one, side by side and centred. Nothing slides off the edge. */
  pair(g, w, h, segs, idx, into, segLen, beatsToNext, seated, dpr, font) {
    const s = Math.max(36, Math.min(64, h - 50));
    const gap = 28;
    const cx = w / 2;
    const bottom = h - 30;
    const items = [[segs[idx], cx - gap / 2 - s / 2, true], [segs[idx + 1], cx + gap / 2 + s / 2, false]];
    for (const [seg, x, active] of items) {
      if (!seg) continue;
      const gold = !!seg.gold;
      const x0 = x - s / 2, y0 = bottom - s;
      g.globalAlpha = active ? 1 : 0.7;
      roundRect(g, x0, y0, s, s, 12);
      g.fillStyle = active ? (gold ? 'rgba(255,194,74,0.14)' : 'rgba(79,240,255,0.12)') : 'rgba(246,245,250,0.05)';
      g.fill();
      g.lineWidth = active ? 2 : 1;
      g.strokeStyle = gold ? GOLD : active ? SIGNAL : 'rgba(246,245,250,0.18)';
      if (active) { g.shadowColor = gold ? GOLD : SIGNAL; g.shadowBlur = 12; }
      g.stroke(); g.shadowBlur = 0;
      const ps = s * 0.82;
      g.drawImage(pictoImage(seg.moveId, { size: Math.round(s), color: gold ? GOLD : INK, seated, dpr }), x - ps / 2, y0 + (s - ps) / 2, ps, ps);
      if (active && into >= 0) {
        g.fillStyle = gold ? GOLD : SIGNAL;
        roundRect(g, x0 + 8, bottom - 7, Math.max(2, (s - 16) * Math.max(0, Math.min(1, into / segLen))), 3, 1.5); g.fill();
      }
      g.textAlign = 'center'; g.textBaseline = 'alphabetic';
      g.font = font(active ? 13 : 12, active ? 750 : 600);
      g.fillStyle = gold ? GOLD : INK;
      let label = seg.move.name;
      while (g.measureText(label).width > w / 2 - 20 && label.length > 3) label = label.slice(0, -2) + '\u2026';
      g.fillText(label, x, h - 10);
      g.font = font(10, 700); g.fillStyle = 'rgba(246,245,250,0.7)';
      g.fillText(active ? 'NOW' : into >= 0 ? `NEXT IN ${beatsToNext}` : 'NEXT', x, y0 - 6);
    }
    g.globalAlpha = 1;
    g.textAlign = 'start';
  }
}
