# Future You

**Dance with the you of a month from now.**

Live demo: https://kartikey54.github.io/future-you/

![Future You: the intro screen, with Month One You dancing on its own](docs/intro.jpg)

## The idea

Follow-along workout videos are great until you look away from the screen. You cannot see yourself, so you do not know if you are keeping up, and after a week it is easy to stop.

Future You puts two things side by side. On the left is you, live from your camera. On the right is Future You, a glowing figure that copies every move you make, frame by frame. It stands a little taller and moves with a little more spring, the way you will after a few weeks of showing up.

A coach at the bottom shows the next move, counts the beat and calls out each move by name. You get a match score that tells you how closely you are following. And every day you dance, Future You levels up: light trails from the hands, glowing sneakers, an aura, a halo, and more.

It is a game about showing up. Future You levels up from the days you dance, not from your score.

![Playing Neon Groove in shy mode, with Future You mirroring the dancer](docs/play.jpg)

## Try it in 30 seconds

1. Open https://kartikey54.github.io/future-you/ on a laptop or phone.
2. Pick the One-Minute Taster and press **Start with my camera**.
3. Step back until your hands and hips are in view. Future You starts copying you right away. Wave at it.
4. Raise a hand above your head to start, and follow the coach.

No camera, or not in the mood? Press **Just watch first** and Future You dances along with the coach.

## What is in it

- **Future You, live.** Pose tracking turns your camera into a 3D skeleton many times a second. Future You is rebuilt from the direction of each of your bones, so it keeps your moves but uses its own body. It is smoothed with a One Euro filter, so it feels calm and not jittery.
- **A coach with original moves.** Eleven moves (March, Step Touch, Reach Up, Open Wide, Rainbow, Sky Punch, Knee Lift, Star Jack, Step Jack, Sway, Victory), written for this app as keyframes. Three routines: a one-minute taster, a 4-minute walking groove and a 3-minute dance.
- **Music made on the spot.** Each routine has its own song, composed in your browser from a seed (drums, bass, chords and a hook) and locked to the moves. No recordings, no licences.
- **A fair match score.** The score compares the angle of each limb with the coach's. Limbs that move in a move count more, so standing still does not score well. The app learns your reaction lag, so following half a beat behind is not punished. Feedback words are kind: Perfect, Great, Good, Keep going.
- **Levels and streaks.** Ten levels, from Day One You to Month One You. Each one unlocks something you can see. Your streak and level are stored only in your browser.
- **Make it yours.** Choose a build (Classic, Strong or Soft). Press **Match my colours** to dress Future You in your outfit colours, taken from one camera frame on your device and then forgotten.

## Comfort and access

- **Seated mode:** arms and upper body only, and Future You sits on a stool.
- **Low impact:** jumps and high knees are swapped for steps and marches.
- **Captions** for every move and tip, plus **voice cues** (both can be turned off).
- **Reduced motion:** no trails, sparkles or pulses. It follows your system setting.
- **Shy mode** blurs your camera picture, for when you do not want to look at yourself.
- Keyboard: Space pauses, M mutes the music, Esc closes settings.
- Works on phones: the layout stacks, and the camera uses the front lens.

This is for fun and motivation. It is not medical advice and it makes no claims about weight or health. Move within what feels good.

## Privacy

Your camera never leaves your device.

- Pose tracking runs in your browser (MediaPipe Pose Landmarker, in a Web Worker). The model and its runtime are served from this site, so nothing is fetched from anyone else.
- The page sets a Content Security Policy with `connect-src 'self'`, so it cannot send data to other servers.
- Nothing is recorded or uploaded. Only your streak, level and settings are saved, in your browser's local storage. You can reset them in Settings.

## How it works

```mermaid
flowchart LR
  cam[Camera] --> worker[Pose worker<br/>MediaPipe, on device]
  worker -->|33 landmarks in metres| dirs[Bone directions<br/>mirror + One Euro smoothing]
  dirs --> fy[Future You<br/>Three.js, own body + posture + spring]
  routine[Routine keyframes] --> coach[Coach pose]
  clock[Music clock<br/>Web Audio] --> coach
  clock --> cues[Beat cues, captions, voice]
  coach --> score[Match score<br/>weighted limb angles + learned lag]
  dirs --> score
  score --> hud[Score, combo, feedback]
  hud --> prog[Days, streak, level<br/>localStorage]
  prog --> fy
```

- `js/routines.js`: moves as keyframes, routines, the timeline and the coach pose.
- `js/skeleton.js`: maths for bones, mirroring, posture, smoothing and similarity.
- `js/score.js`: the match score, limb weights and the reaction lag matcher.
- `js/music.js`: the song composer and Web Audio sequencer.
- `js/avatar.js`: the Future You and coach figures, trails, aura and bloom.
- `js/pose.js`, `js/pose-worker.js`: pose tracking off the main thread.
- `js/progress.js`: days, streaks and levels.

There is no build step and no server. It is static files.

## Run it yourself

```bash
git clone https://github.com/kartikey54/future-you && cd future-you
python3 -m http.server 8741     # then open http://localhost:8741
npm install                     # only for the tests
npm test                        # 15 unit tests: routines, scoring, smoothing, progress, music
```

### Playtest with a recorded clip

`e2e/playtest.mjs` runs the whole app in Chromium with a video file as the webcam, and reports what it saw: pose frames, match score, frame rate, console errors and any request that left the site.

```bash
node e2e/playtest.mjs --clip path/to/clip.mjpeg --seconds 20 --finish 1
```

We test with a public-domain (CC0) dance clip from Wikimedia Commons ("Dance of Muralis"), cropped to one dancer. The clip is not in this repo. It is only used for automated tests, never as a stand-in for real results.

## Credits

- Pose tracking: [MediaPipe Tasks Vision](https://github.com/google-ai-edge/mediapipe) and the Pose Landmarker Lite model, Apache 2.0. Bundled in `vendor/mediapipe` and `models/`.
- 3D: [three.js](https://threejs.org), MIT. Bundled in `vendor/three`.
- Music: composed by the app at run time (`js/music.js`). No samples or recordings.
- Moves and routines: original, written for this app.
- Test clip: "Dance of Muralis", Wikimedia Commons, CC0.

## License

MIT
