// Silence the app when an automated test browser drives it (navigator.webdriver),
// so headless test runs never play voice or music through the host speakers.
if (navigator.webdriver) {
  if (window.speechSynthesis) window.speechSynthesis.speak = () => {};
  const Base = window.AudioContext || window.webkitAudioContext;
  if (Base) {
    class MutedAudioContext extends Base {
      constructor(opts) {
        super(opts);
        const sink = Base.prototype.createGain.call(this);
        sink.gain.value = 0;
        sink.connect(Object.getOwnPropertyDescriptor(BaseAudioContext.prototype, 'destination').get.call(this));
        Object.defineProperty(this, 'destination', { get: () => sink });
      }
    }
    window.AudioContext = MutedAudioContext;
    window.webkitAudioContext = MutedAudioContext;
  }
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () { this.muted = true; return play.call(this); };
}
