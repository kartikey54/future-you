# Future You

**Dance with the you of a month from now.**

Live app: https://kartikey54.github.io/future-you/ · Demo video (2 min): https://github.com/kartikey54/future-you/releases/download/v1.0.0/future-you-demo.mp4

![Future You: the intro screen, with Month One You dancing on its own](docs/intro.jpg)

## The idea

Follow-along workout videos are great until you look away from the screen. You cannot see yourself, so you do not know if you are keeping up, and after a week it is easy to stop.

Future You puts two things side by side. On the left is you, live from your camera. On the right is Future You, a glowing figure that copies every move you make, frame by frame. It stands a little taller and moves with a little more spring, the way you will after a few weeks of showing up.

A coach at the bottom shows the next move, counts the beat and calls out each move by name. You get a match score that tells you how closely you are following. And every day you dance, Future You levels up: light trails from the hands, glowing sneakers, an aura, a halo, and more.

It is a game about showing up. Future You levels up from the days you dance, not from your score.

![Following the One-Minute Taster. Left: the test camera (a rendered stand-in performer, labelled). Right: Future You copying it live.](docs/play.jpg)

*Left: the test camera, a rendered stand-in performer (see "How we tested"). Right: Future You, copying it live. Bottom: the coach, the move and the match score.*

![After the dance: Future You levels up and lights up](docs/levelup.jpg)

## Try it in 30 seconds

1. Open https://kartikey54.github.io/future-you/ on a laptop or phone.
2. Pick the One-Minute Taster and press **Start**.
3. Step back until the five dots on your body light up. Future You shows the start gesture: raise a hand.
4. Raise a hand (or hold still for a few seconds) and the dance starts. Each new move starts with two beats of Future You showing it, then Future You mirrors you with better form. If one limb is off, it lights up orange on your camera with an arrow and a short cue such as "Left hand higher".

No camera, or not in the mood? Press **Just watch** and Future You dances on its own.

Next time, if you allowed the camera, just open the page and step back. The dance starts with no clicks.

## What is in it

- **Future You, live.** Pose tracking turns your camera into a 3D skeleton many times a second. Future You is rebuilt from the direction of each of your bones, so it keeps your moves but uses its own body. It is smoothed with a One Euro filter, so it feels calm and not jittery.
- **A coach with original moves.** Eleven moves (March, Step Touch, Reach Up, Open Wide, Rainbow, Sky Punch, Knee Lift, Star Jack, Step Jack, Sway, Victory), written for this app as keyframes. Three routines: a one-minute taster, a 4-minute walking groove and a 3-minute dance.
- **Music made on the spot.** Each routine has its own song, composed in your browser from a seed (drums, bass, chords and a hook) and locked to the moves. No recordings, no licences.
- **A fair match score.** The score compares the angle of each limb with the coach's. Limbs that move in a move count more, and a body that stays still while the coach moves gets little credit. The app learns your reaction lag (up to three quarters of a second), so following a little behind is not punished. Feedback words are kind: Perfect, Great, Good, Keep going.
- **Levels and streaks.** Ten levels, from Spark to Full Shine, each named after what it adds. Your first day lands on Level 1; light trails arrive on day 2. A day counts after 45 seconds of dancing. With the camera on, that is automatic. With it off, the app asks if you danced along, and trusts you. Your streak and level are stored only in your browser.
- **Habit helpers.** The results card shows your last 14 days as dots, and **Remind me daily** saves a calendar reminder (an .ics file made on your device).
- **Hands-free.** The dance starts when you are in the picture (or raise a hand). Step out and the music loops quietly until you come back, then counts you back in.
- **Picks a working camera.** Some laptops list a built-in camera that only sends black frames. Future You looks at a few tiny frames from each camera, skips one that shows nothing, says so ("Using EMEET SmartCam. FaceTime HD Camera showed no picture."), and remembers the one that works. Pick another camera any time from the chip on the camera picture or in Settings.
- **Make it yours.** Choose a build (Classic, Strong or Soft). Press **Match my colours** to dress Future You in your outfit colours, taken from one camera frame on your device and then forgotten.

![On a phone: the intro, a dance in watch mode, and the results card](docs/phone.jpg)

## Comfort and access

- **Seated mode:** arms and upper body only, and Future You sits on a stool.
- **Low impact:** jumps and high knees are swapped for steps and marches.
- **Captions** for every move and tip, plus **voice cues** (both can be turned off).
- **Motion (Less):** no trails, sparkles or pulses. It follows your system setting until you change it in Settings.
- **Shy mode** blurs your camera picture, for when you do not want to look at yourself.
- Keyboard: Space or K pauses, M mutes, C opens the camera picker, G shows or hides the fix hints, Esc closes a sheet, ? lists the keys. Sheets keep focus inside while open.
- Screen readers hear every move name through a live region, even with captions off.
- Works on phones: the layout stacks, and the camera uses the front lens.

This is for fun and motivation. It is not medical advice and it makes no claims about weight or health. Move within what feels good.

## Privacy

Your camera never leaves your device.

- Pose tracking runs in your browser (MediaPipe Pose Landmarker, in a Web Worker). The model and its runtime are served from this site, so nothing is fetched from anyone else.
- MediaPipe ships with a usage logger that posts stats to Google every minute. It is switched off in our copy (see `vendor/mediapipe/PATCHES.md`). The page's Content Security Policy (`connect-src 'self'`) blocks other servers on the main thread, and the worker blocks off-site requests itself, because workers do not inherit the page's policy. Our playtests record every request the page makes: none leave the site.
- Voice cues only use voices that run on your device. If there is none, you still get captions.
- The camera turns off as soon as a dance ends.
- Nothing is recorded or uploaded. Only your streak, level, settings and any colours you pick are saved, in your browser's local storage. You can reset them in Settings.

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
node e2e/serve.mjs 8741         # or any static server, then open http://localhost:8741
npm install                     # only for the tests
npm test                        # unit tests, including camera checks and a no-dash copy test
```

## How we tested

Everything below is from automated runs on a 2020 MacBook Air (M1), Chromium with the GPU. We have not yet measured it on a phone with the camera on; the phone layout was checked in WebKit and Chromium at 390x844.

| Test | Result |
|---|---|
| Unit tests (`npm test`) | 15 pass: routines, pose maths, mirroring, scoring, smoothing, levels, music |
| Rendered performer that copies the coach exactly, as the camera (a best case, not a person) | match score **80 to 87**, best combo 55 to 66, hands-free start worked |
| Same performer standing still | match score **15**, combo 0 |
| Public-domain clip of a real dancer (not following our routine) | tracked in 99 to 100% of frames, score about 25 to 35 |
| Frame rate while tracking | 60 fps, pose detection 11 to 14 ms per frame in the worker |
| Requests to other sites during a full session | 0 |
| Console errors (Chromium, Firefox, WebKit) | 0 |

**Not tested yet:** real people over several days, and phones with the camera on. Those are next.

The rendered performer (`e2e/synth.html`) is our own 3D figure dancing the routine on a plain background, recorded to video and fed to Chromium as a webcam. It lets us test the whole loop, from camera to score, with a known right answer. It is always labelled on screen. It stands in for a person in tests and in the demo video; it is not a claim about how real people score.

![Tracking a real person: a public-domain dance clip, blurred by shy mode](docs/real-person.jpg)

### Playtest with a recorded clip

`e2e/playtest.mjs` runs the whole app in Chromium with a video file as the webcam, and reports what it saw: pose frames, match score, frame rate, console errors and any request that left the site.

```bash
node e2e/make-synth.mjs --out synthetic.mjpeg                 # render the stand-in performer
node e2e/make-synth.mjs --qs follow=0 --out still.mjpeg       # the same, standing still
node e2e/serve.mjs 8741 &
node e2e/playtest.mjs --clip synthetic.mjpeg --out shots      # every screen, desktop and phone
```

It walks every screen (home, settings, setup, count-in, play, pause, away, results, progress, the zero-click second visit, a dead built-in camera listed first, a blocked camera, phone and landscape), saves a screenshot of each, and fails on any em-dash or en-dash on screen, any technical word, any console error or any request to another site. `--only first,deadcam,phone,denied,landscape` runs a part.

We also test with a public-domain (CC0) clip of a real dancer from Wikimedia Commons ("Dance of Muralis"), cropped to one dancer and blurred by shy mode in anything we show. The clips are not in this repo.

`e2e/record-demo.mjs` records the demo video from real runs of the app, and renders the soundtrack with the app's own composer.

## Credits

- Pose tracking: [MediaPipe Tasks Vision](https://github.com/google-ai-edge/mediapipe) and the Pose Landmarker Lite model, Apache 2.0. Bundled in `vendor/mediapipe` and `models/`.
- 3D: [three.js](https://threejs.org), MIT. Bundled in `vendor/three`.
- Music: composed by the app at run time (`js/music.js`). No samples or recordings.
- Moves and routines: original, written for this app.
- Test clip: "Dance of Muralis", Wikimedia Commons, CC0.
- Demo voice-over: macOS text to speech.

## License

MIT
