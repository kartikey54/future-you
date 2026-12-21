# Local changes to MediaPipe Tasks Vision 1.5.0

`vision_bundle.mjs` is the npm build of `@mediapipe/tasks-vision` 1.5.0 with one change:

- The usage logger (it batches stats and POSTs them to `https://odml.pa.googleapis.com/v1/log` every 60 s) is turned off. Its `flush()` now drops the queue and returns without sending.

Why: this app promises that nothing leaves your device. The page's Content Security Policy already blocks the request on the main thread, but Web Workers do not inherit a page's CSP, so the worker also blocks off-site `fetch`, `XMLHttpRequest` and `sendBeacon` (see `js/pose-worker.js`).
