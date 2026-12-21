// Classic worker: runs MediaPipe Pose off the main thread so the dance stays smooth.
/* eslint-env worker */
let landmarker = null;

// Workers do not inherit the page's Content Security Policy, so block network access here too:
// only this site's own files may be fetched (the model and the runtime). Nothing else leaves.
const sameOrigin = (u) => { try { return new URL(String(u), self.location.href).origin === self.location.origin; } catch { return false; } };
const realFetch = self.fetch.bind(self);
self.fetch = (input, init) => (sameOrigin(input && input.url ? input.url : input) ? realFetch(input, init) : Promise.reject(new TypeError('blocked: off-site request')));
const RealXHR = self.XMLHttpRequest;
if (RealXHR) {
  const open = RealXHR.prototype.open;
  RealXHR.prototype.open = function (method, url, ...rest) {
    if (!sameOrigin(url)) throw new TypeError('blocked: off-site request');
    return open.call(this, method, url, ...rest);
  };
}
if (self.navigator && self.navigator.sendBeacon) self.navigator.sendBeacon = () => false;

self.onmessage = async (e) => {
  const msg = e.data;
  if (msg.type === 'init') {
    try {
      const { FilesetResolver, PoseLandmarker } = await import(msg.bundleUrl);
      const fileset = await FilesetResolver.forVisionTasks(msg.wasmBase);
      const make = (delegate) => PoseLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: msg.modelUrl, delegate },
        runningMode: 'VIDEO', numPoses: 1,
        minPoseDetectionConfidence: 0.5, minPosePresenceConfidence: 0.5, minTrackingConfidence: 0.5,
      });
      let delegate = 'GPU';
      try { landmarker = await make('GPU'); } catch { delegate = 'CPU'; landmarker = await make('CPU'); }
      self.postMessage({ type: 'ready', delegate });
    } catch (err) {
      self.postMessage({ type: 'error', message: String(err && err.message || err) });
    }
    return;
  }
  if (msg.type === 'frame') {
    const bmp = msg.bitmap;
    try {
      const t0 = performance.now();
      const res = landmarker.detectForVideo(bmp, msg.ts);
      const ms = performance.now() - t0;
      const pick = (arr) => arr.map((p) => ({ x: p.x, y: p.y, z: p.z, visibility: p.visibility }));
      const has = res && res.worldLandmarks && res.worldLandmarks.length;
      self.postMessage({ type: 'result', id: msg.id, ms, world: has ? pick(res.worldLandmarks[0]) : null, image: has ? pick(res.landmarks[0]) : null });
    } catch (err) {
      self.postMessage({ type: 'result', id: msg.id, ms: 0, world: null, image: null, error: String(err) });
    } finally {
      bmp.close();
    }
  }
};
