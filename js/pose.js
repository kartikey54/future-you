// On-device pose tracking with MediaPipe Pose Landmarker. The model and runtime are served from this
// site, so camera frames never leave the device. Runs in a worker when it can, so drawing stays smooth;
// falls back to the main thread otherwise.

const bundleUrl = new URL('../vendor/mediapipe/vision_bundle.mjs', import.meta.url).href;
const wasmBase = new URL('../vendor/mediapipe/wasm', import.meta.url).href;
const modelUrl = new URL('../models/pose_landmarker_lite.task', import.meta.url).href;

export class PoseTracker {
  constructor() {
    this.mode = null; // 'worker' | 'main'
    this.delegate = null;
    this.ms = 0;
    this.busy = false;
    this.pending = undefined; // latest result not yet read
    this.lastVideoTime = -1;
    this.seq = 0;
    this.numPoses = 2;
  }

  /** Track fewer people when the device is slow. */
  setNumPoses(n) {
    if (n === this.numPoses) return;
    this.numPoses = n;
    if (this.worker) this.worker.postMessage({ type: 'numPoses', n });
    else { try { this.landmarker?.setOptions({ numPoses: n }); } catch { /* ignore */ } }
  }

  async init(onStatus = () => {}) {
    onStatus('Waking up the pose model');
    try {
      await this.initWorker();
      this.mode = 'worker';
    } catch (e) {
      onStatus('Using the main thread');
      await this.initMain();
      this.mode = 'main';
    }
    return this;
  }

  initWorker() {
    return new Promise((resolve, reject) => {
      if (typeof Worker === 'undefined' || typeof createImageBitmap === 'undefined') return reject(new Error('no worker'));
      const w = new Worker(new URL('./pose-worker.js', import.meta.url));
      const timer = setTimeout(() => { w.terminate(); reject(new Error('worker timeout')); }, 45000);
      w.onmessage = (e) => {
        const m = e.data;
        if (m.type === 'ready') { clearTimeout(timer); this.delegate = m.delegate; this.worker = w; w.onmessage = (ev) => this.onResult(ev.data); resolve(); }
        else if (m.type === 'error') { clearTimeout(timer); w.terminate(); reject(new Error(m.message)); }
      };
      w.onerror = (err) => { clearTimeout(timer); w.terminate(); reject(err); };
      w.postMessage({ type: 'init', bundleUrl, wasmBase, modelUrl, numPoses: this.numPoses });
    });
  }

  async initMain() {
    const { FilesetResolver, PoseLandmarker } = await import(bundleUrl);
    const fileset = await FilesetResolver.forVisionTasks(wasmBase);
    const make = (delegate) => PoseLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: modelUrl, delegate }, runningMode: 'VIDEO', numPoses: this.numPoses,
      minPoseDetectionConfidence: 0.5, minPosePresenceConfidence: 0.5, minTrackingConfidence: 0.5,
    });
    try { this.landmarker = await make('GPU'); this.delegate = 'GPU'; } catch { this.landmarker = await make('CPU'); this.delegate = 'CPU'; }
  }

  onResult(m) {
    this.busy = false;
    this.ms = this.ms ? this.ms * 0.85 + m.ms * 0.15 : m.ms;
    this.pending = m.poses && m.poses.length ? { poses: m.poses, world: m.poses[0].world, image: m.poses[0].image } : null;
  }

  /**
   * Feed the current video frame (if new) and return the newest result:
   * an object, null (no body found) or undefined (nothing new since last call).
   */
  detect(video, nowMs) {
    if (video.readyState < 2) return undefined;
    const fresh = video.currentTime !== this.lastVideoTime;
    if (this.mode === 'worker') {
      if (fresh && !this.busy) {
        this.lastVideoTime = video.currentTime;
        this.busy = true;
        const id = ++this.seq;
        createImageBitmap(video).then((bitmap) => {
          this.worker.postMessage({ type: 'frame', id, ts: nowMs, bitmap }, [bitmap]);
        }).catch(() => { this.busy = false; });
      }
      const out = this.pending;
      this.pending = undefined;
      return out;
    }
    if (!fresh || !this.landmarker) return undefined;
    this.lastVideoTime = video.currentTime;
    const t0 = performance.now();
    const res = this.landmarker.detectForVideo(video, nowMs);
    const dt = performance.now() - t0;
    this.ms = this.ms ? this.ms * 0.9 + dt * 0.1 : dt;
    if (!res || !res.worldLandmarks || !res.worldLandmarks.length) return null;
    const poses = res.worldLandmarks.map((w, i) => ({ world: w, image: res.landmarks[i] }));
    return { poses, world: poses[0].world, image: poses[0].image };
  }

  close() {
    this.worker?.terminate();
    try { this.landmarker?.close(); } catch { /* ignore */ }
  }
}
