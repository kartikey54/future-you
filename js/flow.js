// One explicit state machine for the screens. body[data-screen] drives all CSS.
//
// boot -> boot-error
// boot -> home -> primer? -> setup -> countin -> play <-> paused -> results -> home | progress
// home -> countin (watch) -> play (watch) -> results
// play -> away (soft pause) -> countin -> play
// any camera step -> camera-error -> setup | watch
// home -> progress ; any -> settings (a sheet, not a screen)

export const SCREENS = ['boot', 'boot-error', 'home', 'primer', 'setup', 'countin', 'play', 'paused', 'away', 'camlost', 'results', 'progress', 'camera-error'];

const NEXT = {
  boot: ['home', 'boot-error'],
  'boot-error': [],
  home: ['primer', 'setup', 'countin', 'progress', 'camera-error', 'home'],
  primer: ['setup', 'countin', 'home', 'camera-error'],
  setup: ['countin', 'home', 'camera-error', 'setup', 'camlost'],
  countin: ['play', 'paused', 'results', 'away', 'home', 'camlost'],
  play: ['paused', 'away', 'results', 'camlost', 'countin'],
  paused: ['play', 'countin', 'results', 'home'],
  away: ['countin', 'results', 'play', 'paused'],
  camlost: ['countin', 'results', 'play', 'setup', 'home', 'camera-error'],
  results: ['home', 'progress', 'setup', 'countin', 'primer', 'results', 'camera-error'],
  progress: ['home', 'setup', 'countin', 'primer', 'camera-error'],
  'camera-error': ['setup', 'countin', 'home', 'primer', 'camera-error'],
};

export class Flow {
  constructor(onChange) {
    this.screen = 'boot';
    this.onChange = onChange;
    this.history = [];
  }
  can(to) { return (NEXT[this.screen] || []).includes(to); }
  go(to, info = {}) {
    if (!SCREENS.includes(to)) throw new Error(`unknown screen ${to}`);
    const from = this.screen;
    if (from !== to && !this.can(to)) console.info(`flow: unusual move ${from} -> ${to}`);
    this.screen = to;
    this.history.push(to);
    if (this.history.length > 40) this.history.shift();
    document.body.dataset.screen = to;
    this.onChange?.(to, from, info);
    // move focus to the new screen's headline
    if (!info.keepFocus && from !== to) {
      const h = document.querySelector(`[data-headline~="${to}"]`);
      if (h && h.offsetParent !== null) h.focus({ preventScroll: true });
    }
    return to;
  }
  is(...names) { return names.includes(this.screen); }
}
