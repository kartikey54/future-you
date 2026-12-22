// Original music, composed live in the browser from a seed. No samples, no recordings, no licences needed.
// A small step sequencer: kick, clap, hats, bass, pad chords and a plucked hook.

const PROGRESSIONS = [
  [0, 4, 5, 3], // I V vi IV
  [5, 3, 0, 4], // vi IV I V
  [0, 5, 3, 4], // I vi IV V
  [3, 4, 0, 0], // IV V I I
];
const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const KEYS = [57, 59, 60, 62, 64, 65]; // A3 .. F4 roots (MIDI)

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);

/** Pure: the notes of a song for a seed. Exported for tests. */
export function composeSong(seed) {
  const r = mulberry32(seed * 9973 + 7);
  const key = KEYS[Math.floor(r() * KEYS.length)];
  const prog = PROGRESSIONS[Math.floor(r() * PROGRESSIONS.length)];
  const deg = (d, oct = 0) => key + MAJOR[((d % 7) + 7) % 7] + 12 * (Math.floor(d / 7) + oct);
  const chords = prog.map((d) => [deg(d), deg(d + 2), deg(d + 4)]);
  // a 2-bar hook of 16 eighth notes, built from chord tones with a few passing notes
  const hook = [];
  for (let i = 0; i < 16; i++) {
    const rest = r() < (i % 2 ? 0.45 : 0.2);
    if (rest) { hook.push(null); continue; }
    const chord = prog[Math.floor(i / 8) % prog.length];
    const pick = [0, 2, 4, 7][Math.floor(r() * 4)];
    hook.push(deg(chord + pick, 1));
  }
  const bassPattern = [0, null, 0, 0, null, 0, 7, null].map((x) => (x === null ? null : x));
  return { key, prog, chords, hook, bassPattern };
}

export class Music {
  constructor() {
    this.ctx = null;
    this.playing = false;
    this.volume = 0.8;
    this.musicOn = true;
  }

  ensure(given) {
    if (this.ctx) return this.ctx;
    const AC = window.AudioContext || window.webkitAudioContext;
    this.ctx = given || new AC({ latencyHint: 'interactive' });
    const c = this.ctx;
    this.master = c.createGain();
    this.master.gain.value = this.volume;
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 4; comp.attack.value = 0.005; comp.release.value = 0.2;
    this.master.connect(comp).connect(c.destination);
    this.musicBus = c.createGain();
    this.musicBus.connect(this.master);
    this.fxBus = c.createGain();
    this.fxBus.connect(this.master);
    // shared noise buffer
    const len = c.sampleRate;
    this.noise = c.createBuffer(1, len, c.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    return c;
  }

  async unlock() {
    this.ensure();
    if (this.ctx.state !== 'running') await this.ctx.resume();
  }

  setVolume(v) { this.volume = v; if (this.master) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05); }
  setMusicOn(on) { this.musicOn = on; if (this.musicBus) this.musicBus.gain.setTargetAtTime(on ? (this.duckLevel ?? 1) : 0, this.ctx.currentTime, 0.05); }

  /** Start a song. countIn beats of clicks first. Returns the AudioContext time of beat 0 of the count-in. */
  start({ bpm, seed, countIn = 8, totalBeats = 256 }) {
    const c = this.ensure();
    this.stop();
    this.song = composeSong(seed);
    this.bpm = bpm;
    this.spb = 60 / bpm;
    this.countIn = countIn;
    this.totalBeats = totalBeats;
    this.t0 = c.currentTime + 0.25;
    this.nextStep = 0; // eighth notes
    this.playing = true;
    this.timer = setInterval(() => this.schedule(), 25);
    this.schedule();
    return this.t0;
  }

  /** Seconds since the count-in started (master clock for the whole app). */
  now() {
    if (!this.ctx || !this.playing) return 0;
    if (this.loop && this.frozenAt != null) return this.frozenAt;
    return this.ctx.currentTime - this.t0;
  }

  pause() { if (this.ctx && this.ctx.state === 'running') return this.ctx.suspend(); }
  resume() { if (this.ctx && this.ctx.state !== 'running') return this.ctx.resume(); }

  stop() {
    this.loop = null;
    this.frozenAt = null;
    this.playing = false;
    clearInterval(this.timer);
    this.timer = null;
  }

  schedule() {
    if (!this.playing) return;
    const c = this.ctx;
    const ahead = c.currentTime + 0.15;
    const step = this.spb / 2;
    if (this.loop) {
      // soft pause: replay one bar, quietly, while the clock stands still
      while (this.loop.at < ahead) {
        this.playStep(this.loop.step, this.loop.at);
        this.loop.at += step;
        this.loop.step++;
        if (this.loop.step >= this.loop.end) this.loop.step = this.loop.start;
      }
      return;
    }
    while (this.t0 + this.nextStep * step < ahead) {
      this.playStep(this.nextStep, this.t0 + this.nextStep * step);
      this.nextStep++;
    }
  }

  /** Loop the current bar (on) or stop looping (off). The song clock is frozen while looping. */
  loopBar(on) {
    if (!this.ctx || !this.playing) return;
    if (on && !this.loop) {
      const step = this.spb / 2;
      const cur = Math.max(0, Math.floor((this.ctx.currentTime - this.t0) / step));
      const start = Math.max(0, cur - (cur % 8));
      this.frozenAt = this.now();
      this.loop = { start, end: start + 8, step: Math.max(cur + 1, start), at: this.t0 + (cur + 1) * step };
      if (this.loop.step >= this.loop.end) this.loop.step = start;
    } else if (!on && this.loop) {
      this.loop = null;
    }
  }

  /** Jump the song clock so that now() reads `seconds`. */
  seek(seconds) {
    if (!this.ctx) return;
    const step = this.spb / 2;
    this.loop = null;
    this.frozenAt = null;
    this.t0 = this.ctx.currentTime + 0.08 - seconds;
    this.nextStep = Math.max(0, Math.ceil((this.ctx.currentTime + 0.08 - this.t0) / step));
    if (!this.playing) { this.playing = true; clearInterval(this.timer); this.timer = setInterval(() => this.schedule(), 25); }
  }

  /** Music level 0..1 on top of the volume (for ducking under voice or a soft pause). */
  duck(level = 1, time = 0.3) {
    if (!this.musicBus) return;
    const on = this.musicOn ? 1 : 0;
    this.musicBus.gain.setTargetAtTime(level * on, this.ctx.currentTime, time / 3);
    this.duckLevel = level;
  }

  playStep(n, t) {
    const beat = n / 2;
    const musicBeat = beat - this.countIn;
    const s = this.song;
    if (musicBeat < 0) {
      if (n % 2 === 0) this.click(t, beat % 4 === 0 ? 1400 : 1000);
      if (n === 0) this.pad(t, s.chords[0], this.spb * this.countIn, 0.05);
      return;
    }
    if (musicBeat >= this.totalBeats + 4) { this.stop(); return; }
    const ending = musicBeat >= this.totalBeats;
    const eighth = n % 2;
    const bar = Math.floor(musicBeat / 4);
    const chordIdx = Math.floor(bar / 2) % 4; // two bars per chord
    const chord = s.chords[chordIdx];
    const inBar = Math.floor(musicBeat) % 4;
    const section = Math.floor(bar / 8) % 4; // gentle arrangement changes every 8 bars
    if (ending) {
      if (musicBeat === this.totalBeats && !eighth) { this.pad(t, chord, this.spb * 4, 0.12); this.kick(t); }
      return;
    }
    if (!eighth) this.kick(t);
    if (!eighth && (inBar === 1 || inBar === 3)) this.clap(t);
    if (eighth || section >= 1) this.hat(t, eighth ? 0.07 : 0.035);
    const bp = s.bassPattern[(n % 8)];
    if (bp !== null) this.bass(t, chord[0] - 24 + bp, this.spb * 0.45);
    if (musicBeat % 8 === 0 && !eighth) this.pad(t, chord, this.spb * 8, section === 0 ? 0.06 : 0.08);
    if (section !== 0 || bar % 2 === 1) {
      const h = s.hook[(n % 16)];
      if (h) this.pluck(t, h, section === 2 ? 0.07 : 0.055);
    }
  }

  env(g, t, a, peak, d) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
  }

  kick(t) {
    const c = this.ctx, o = c.createOscillator(), g = c.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(130, t);
    o.frequency.exponentialRampToValueAtTime(45, t + 0.12);
    this.env(g, t, 0.003, 0.55, 0.22);
    o.connect(g).connect(this.musicBus);
    o.start(t); o.stop(t + 0.3);
  }

  clap(t) {
    const c = this.ctx, src = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    src.buffer = this.noise;
    f.type = 'bandpass'; f.frequency.value = 1600; f.Q.value = 0.8;
    this.env(g, t, 0.002, 0.22, 0.14);
    src.connect(f).connect(g).connect(this.musicBus);
    src.start(t, Math.random() * 0.5); src.stop(t + 0.2);
  }

  hat(t, level) {
    const c = this.ctx, src = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    src.buffer = this.noise;
    f.type = 'highpass'; f.frequency.value = 8000;
    this.env(g, t, 0.001, level, 0.04);
    src.connect(f).connect(g).connect(this.musicBus);
    src.start(t, Math.random() * 0.5); src.stop(t + 0.06);
  }

  bass(t, midi, dur) {
    const c = this.ctx, o = c.createOscillator(), f = c.createBiquadFilter(), g = c.createGain();
    o.type = 'sawtooth'; o.frequency.value = mtof(midi);
    f.type = 'lowpass'; f.frequency.setValueAtTime(900, t); f.frequency.exponentialRampToValueAtTime(220, t + dur);
    this.env(g, t, 0.005, 0.2, dur);
    o.connect(f).connect(g).connect(this.musicBus);
    o.start(t); o.stop(t + dur + 0.05);
  }

  pad(t, chord, dur, level) {
    const c = this.ctx, f = c.createBiquadFilter(), g = c.createGain();
    f.type = 'lowpass'; f.frequency.value = 1400; f.Q.value = 0.3;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(level, t + Math.min(0.6, dur / 3));
    g.gain.setValueAtTime(level, t + dur * 0.8);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    f.connect(g).connect(this.musicBus);
    for (const m of chord) for (const det of [-7, 7]) {
      const o = c.createOscillator();
      o.type = 'sawtooth'; o.frequency.value = mtof(m); o.detune.value = det;
      o.connect(f); o.start(t); o.stop(t + dur + 0.05);
    }
  }

  pluck(t, midi, level) {
    const c = this.ctx, o = c.createOscillator(), g = c.createGain(), f = c.createBiquadFilter();
    o.type = 'triangle'; o.frequency.value = mtof(midi);
    f.type = 'lowpass'; f.frequency.value = 3200;
    this.env(g, t, 0.004, level, 0.22);
    o.connect(f).connect(g).connect(this.musicBus);
    o.start(t); o.stop(t + 0.3);
  }

  click(t, freq) {
    const c = this.ctx, o = c.createOscillator(), g = c.createGain();
    o.type = 'square'; o.frequency.value = freq;
    this.env(g, t, 0.001, 0.08, 0.05);
    o.connect(g).connect(this.fxBus);
    o.start(t); o.stop(t + 0.08);
  }

  /** Render a whole song to an AudioBuffer (used to put the real soundtrack on the demo video). */
  static async renderOffline({ bpm, seed, countIn = 8, totalBeats = 96, sampleRate = 44100 }) {
    const secs = ((countIn + totalBeats + 6) * 60) / bpm + 0.5;
    const off = new OfflineAudioContext(2, Math.ceil(secs * sampleRate), sampleRate);
    const m = new Music();
    m.ensure(off);
    m.song = composeSong(seed);
    m.bpm = bpm; m.spb = 60 / bpm; m.countIn = countIn; m.totalBeats = totalBeats;
    m.t0 = 0.25; m.playing = true;
    for (let n = 0; m.playing && n < (countIn + totalBeats + 6) * 2; n++) m.playStep(n, m.t0 + n * (m.spb / 2));
    return off.startRendering();
  }

  /** A soft final chord, for a session that ends early. */
  resolve() {
    if (!this.ctx || !this.song) return;
    const t = this.ctx.currentTime + 0.02;
    this.pad(t, this.song.chords[0], 2.4, 0.09);
  }

  /** Four short notes, used for the count when no voice is available. */
  blip(high = false) {
    const c = this.ensure();
    this.click(c.currentTime + 0.01, high ? 1568 : 1046);
  }

  /** Little chime for level ups and perfects. */
  chime(level = 0.08) {
    const c = this.ensure();
    const t = c.currentTime + 0.01;
    [0, 4, 7, 12].forEach((s, i) => {
      const o = c.createOscillator(), g = c.createGain();
      o.type = 'sine'; o.frequency.value = mtof(76 + s);
      this.env(g, t + i * 0.07, 0.005, level, 0.5);
      o.connect(g).connect(this.fxBus);
      o.start(t + i * 0.07); o.stop(t + i * 0.07 + 0.6);
    });
  }
}
