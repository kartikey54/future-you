// Future You, drawn with three.js: a dark, glossy light body with a glowing rim, standing in a
// spotlight on a dark floor. A second, faint copy of the same body (the guide) shows the coach's
// move just behind Future You. Posed every frame from joint directions.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { BODY, jointsFromDirs } from './skeleton.js';

const UP = new THREE.Vector3(0, 1, 0);
const tmpA = new THREE.Vector3();
const tmpB = new THREE.Vector3();
const tmpM = new THREE.Matrix4();

export const COLORS = { void: '#05050A', signal: '#4FF0FF', gold: '#FFC24A', ink: '#F6F5FA' };

const BUILDS = {
  classic: { limb: 1, torsoW: 1, torsoD: 1, hip: 1 },
  strong: { limb: 1.16, torsoW: 1.12, torsoD: 1.1, hip: 1.02 },
  soft: { limb: 1.1, torsoW: 1.08, torsoD: 1.16, hip: 1.14 },
};

const FLOOR_Y = -(BODY.thigh + BODY.shin) - 0.055;

// ---------- materials ----------
function coreMaterial() {
  const m = new THREE.MeshPhysicalMaterial({ color: '#0B0D14', roughness: 0.35, metalness: 0.1, clearcoat: 1, clearcoatRoughness: 0.18 });
  m.userData.rim = { value: new THREE.Color(COLORS.signal) };
  m.userData.rimStrength = { value: 1 };
  m.userData.rimPower = { value: 2.2 };
  m.onBeforeCompile = (shader) => {
    shader.uniforms.rimColor = m.userData.rim;
    shader.uniforms.rimStrength = m.userData.rimStrength;
    shader.uniforms.rimPower = m.userData.rimPower;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 rimColor;\nuniform float rimStrength;\nuniform float rimPower;')
      .replace('#include <opaque_fragment>', `
        float rimF = pow(1.0 - saturate(dot(normalize(normal), normalize(vViewPosition))), rimPower);
        outgoingLight += rimColor * rimF * rimStrength * 1.6;
        #include <opaque_fragment>`);
  };
  return m;
}

function ghostMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { color: { value: new THREE.Color('#ffffff') }, opacity: { value: 0.18 }, inner: { value: 0.28 } },
    vertexShader: `varying vec3 vN; varying vec3 vV;
      void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform vec3 color; uniform float opacity; uniform float inner; varying vec3 vN; varying vec3 vV;
      void main(){ float f = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 1.7);
        gl_FragColor = vec4(color * opacity * (inner + 1.6 * f), 1.0); }`,
    // drawn in the opaque pass with depth, so overlapping parts never add up into bright blobs
    transparent: false, depthWrite: true, blending: THREE.AdditiveBlending,
  });
}

// ---------- shapes ----------
/** A tapered limb with rounded ends, from y=0 to y=len. */
function limbGeo(len, r0, r1) {
  const pts = [];
  const n = 8;
  for (let i = 0; i <= n; i++) { const a = -Math.PI / 2 + (i / n) * (Math.PI / 2); pts.push(new THREE.Vector2(Math.cos(a) * r0, Math.sin(a) * r0)); }
  for (let i = 0; i <= n; i++) { const a = (i / n) * (Math.PI / 2); pts.push(new THREE.Vector2(Math.max(0.0001, Math.cos(a) * r1), len + Math.sin(a) * r1)); }
  pts[0].x = 0.0001;
  const g = new THREE.LatheGeometry(pts, 24);
  g.computeVertexNormals();
  g.userData.len = len;
  return g;
}

// A torso: fuller chest, narrow waist, rounded shoulders.
function torsoGeo() {
  const pts = [
    [0.0001, -0.3], [0.09, -0.29], [0.112, -0.24], [0.108, -0.16], [0.118, -0.08], [0.142, 0.0],
    [0.158, 0.07], [0.156, 0.12], [0.138, 0.16], [0.1, 0.186], [0.05, 0.199], [0.0001, 0.202],
  ].map(([r, y]) => new THREE.Vector2(r, y));
  const g = new THREE.LatheGeometry(pts, 40);
  g.computeVertexNormals();
  return g;
}

function radialTexture(stops) {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  for (const [o, col] of stops) grd.addColorStop(o, col);
  g.fillStyle = grd; g.fillRect(0, 0, 256, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const GEO = {};
function geos() {
  if (GEO.head) return GEO;
  Object.assign(GEO, {
    head: new THREE.SphereGeometry(0.1, 32, 24),
    neck: limbGeo(0.1, 0.044, 0.04),
    chest: torsoGeo(),
    pelvis: new THREE.SphereGeometry(0.13, 28, 18),
    upper: limbGeo(BODY.upperArm, 0.056, 0.045),
    fore: limbGeo(BODY.forearm, 0.045, 0.031),
    thigh: limbGeo(BODY.thigh, 0.082, 0.058),
    shin: limbGeo(BODY.shin, 0.057, 0.04),
    hand: new THREE.SphereGeometry(0.045, 20, 14),
    foot: new THREE.CapsuleGeometry(0.043, 0.12, 6, 14),
  });
  return GEO;
}

function makeRig(mat, soleMat) {
  const G = geos();
  const group = new THREE.Group();
  const mk = (g, m = mat) => { const mesh = new THREE.Mesh(g, m); group.add(mesh); return mesh; };
  const parts = {
    head: mk(G.head), neck: mk(G.neck), chest: mk(G.chest), pelvis: mk(G.pelvis),
    lUpper: mk(G.upper), rUpper: mk(G.upper), lFore: mk(G.fore), rFore: mk(G.fore),
    lThigh: mk(G.thigh), rThigh: mk(G.thigh), lShin: mk(G.shin), rShin: mk(G.shin),
    lHand: mk(G.hand), rHand: mk(G.hand),
    lFoot: mk(G.foot, soleMat || mat), rFoot: mk(G.foot, soleMat || mat),
  };
  return { group, parts };
}

function placeLimb(mesh, a, b, thick = 1) {
  tmpA.set(a[0], a[1], a[2]);
  tmpB.set(b[0], b[1], b[2]);
  const len = tmpA.distanceTo(tmpB);
  mesh.position.copy(tmpA);
  tmpB.sub(tmpA).normalize();
  mesh.quaternion.setFromUnitVectors(UP, tmpB);
  mesh.scale.set(thick, len / (mesh.geometry.userData.len || 1), thick);
}

function poseRig(rig, j, d, build) {
  const P = rig.parts, bd = BUILDS[build] || BUILDS.classic;
  const up = new THREE.Vector3(...d.up).normalize();
  const right = new THREE.Vector3(...d.right).normalize();
  const fwd = new THREE.Vector3().crossVectors(right, up).normalize();
  right.crossVectors(up, fwd).normalize();
  tmpM.makeBasis(right, up, fwd);
  P.chest.position.set(...j.neck).addScaledVector(up, -0.2);
  P.chest.quaternion.setFromRotationMatrix(tmpM);
  P.chest.scale.set(1.24 * bd.torsoW, 1, 0.64 * bd.torsoD);
  P.pelvis.position.set(...j.pelvis).addScaledVector(up, 0.05);
  P.pelvis.quaternion.setFromRotationMatrix(tmpM);
  P.pelvis.scale.set(1.02 * bd.hip, 0.78, 0.7 * bd.torsoD);
  placeLimb(P.neck, j.neck, j.head, 1);
  P.neck.scale.y *= 0.55;
  P.head.position.set(...j.head).addScaledVector(up, 0.01);
  P.head.quaternion.setFromRotationMatrix(tmpM);
  P.head.scale.set(0.86, 1.12, 0.94);
  placeLimb(P.lUpper, j.lSh, j.lEl, bd.limb); placeLimb(P.rUpper, j.rSh, j.rEl, bd.limb);
  placeLimb(P.lFore, j.lEl, j.lWr, bd.limb); placeLimb(P.rFore, j.rEl, j.rWr, bd.limb);
  placeLimb(P.lThigh, j.lHip, j.lKn, bd.limb); placeLimb(P.rThigh, j.rHip, j.rKn, bd.limb);
  placeLimb(P.lShin, j.lKn, j.lAn, bd.limb); placeLimb(P.rShin, j.rKn, j.rAn, bd.limb);
  // paddle hands, along the forearm
  for (const [hand, el, wr] of [[P.lHand, j.lEl, j.lWr], [P.rHand, j.rEl, j.rWr]]) {
    tmpB.set(wr[0] - el[0], wr[1] - el[1], wr[2] - el[2]).normalize();
    hand.position.set(wr[0], wr[1], wr[2]).addScaledVector(tmpB, 0.055);
    hand.quaternion.setFromUnitVectors(UP, tmpB);
    hand.scale.set(0.78 * bd.limb, 1.4, 0.45 * bd.limb);
  }
  // wedge feet, pointing forward, tilting a little with the shin
  for (const [foot, an, kn] of [[P.lFoot, j.lAn, j.lKn], [P.rFoot, j.rAn, j.rKn]]) {
    foot.position.set(an[0], an[1] - 0.035, an[2] + 0.06);
    const shz = (an[2] - kn[2]) / (Math.hypot(an[0] - kn[0], an[1] - kn[1], an[2] - kn[2]) || 1);
    foot.rotation.set(Math.PI / 2 + Math.max(-0.6, Math.min(0.9, shz * 1.2)), 0, 0);
    foot.scale.set(1, 1, 0.62);
  }
}

/** A fading ribbon behind a hand or foot. */
class Trail {
  constructor(color, length = 28, width = 0.05) {
    this.n = length; this.width = width;
    this.points = [];
    const geo = new THREE.BufferGeometry();
    this.pos = new Float32Array(this.n * 2 * 3);
    this.alpha = new Float32Array(this.n * 2);
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    geo.setAttribute('alpha', new THREE.BufferAttribute(this.alpha, 1));
    const idx = [];
    for (let i = 0; i < this.n - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    geo.setIndex(idx);
    this.mat = new THREE.ShaderMaterial({
      uniforms: { color: { value: new THREE.Color(color) } },
      vertexShader: 'attribute float alpha; varying float vA; void main(){ vA = alpha; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: 'uniform vec3 color; varying float vA; void main(){ gl_FragColor = vec4(color * 1.4, vA); }',
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.frustumCulled = false;
  }
  push(p) {
    const last = this.points[0];
    const steps = last ? Math.min(4, Math.floor(Math.hypot(p.x - last[0], p.y - last[1]) / 0.035)) : 0;
    for (let i = 1; i <= steps; i++) {
      const t = i / (steps + 1);
      this.points.unshift([last[0] + (p.x - last[0]) * t, last[1] + (p.y - last[1]) * t, last[2] + (p.z - last[2]) * t]);
    }
    this.points.unshift([p.x, p.y, p.z]);
    while (this.points.length > this.n) this.points.pop();
    const pts = this.points;
    for (let i = 0; i < this.n; i++) {
      const a = pts[Math.min(i, pts.length - 1)];
      const b = pts[Math.min(i + 1, pts.length - 1)];
      const dx = a[0] - b[0], dy = a[1] - b[1];
      const l = Math.hypot(dx, dy) || 1;
      const sx = -dy / l, sy = dx / l;
      const fade = 1 - i / this.n;
      const w = this.width * fade;
      this.pos.set([a[0] + sx * w, a[1] + sy * w, a[2], a[0] - sx * w, a[1] - sy * w, a[2]], i * 6);
      const al = i < pts.length - 1 ? fade * fade * 0.5 : 0;
      this.alpha[i * 2] = al; this.alpha[i * 2 + 1] = al;
    }
    this.mesh.geometry.attributes.position.needsUpdate = true;
    this.mesh.geometry.attributes.alpha.needsUpdate = true;
  }
  clear() { this.points = []; this.alpha.fill(0); this.mesh.geometry.attributes.alpha.needsUpdate = true; }
}

export class AvatarView {
  constructor(canvas, { bloom = true } = {}) {
    this.canvas = canvas;
    this.level = 1;
    this.build = 'classic';
    this.seated = false;
    this.reducedMotion = false;
    this.beatPulse = 0;
    this.time = 0;
    this.focus = { x: 0.5, y: 0.5, h: 0.8 };
    this.rimBoost = 1; this.rimBoostTarget = 1; this.rimSpike = 0;
    this.gold = false;
    this.tint = null;
    this.zoom = 1; this.zoomTarget = 1;
    this.spinT = -1;
    this.ghostMode = 'off';
    this.ghostOpacity = 0.18; this.ghostTarget = 0.18;

    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
    const small = Math.min(window.innerWidth, window.innerHeight) < 600;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, small ? 1.5 : 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.setClearColor(COLORS.void, 1);
    this.renderer = renderer;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(COLORS.void);
    this.scene = scene;
    this.camera = new THREE.PerspectiveCamera(34, 1, 0.1, 60);

    scene.add(new THREE.HemisphereLight(0x9fb4ff, 0x05050a, 0.5));
    const key = new THREE.DirectionalLight(0xffffff, 1.6);
    key.position.set(1.2, 4, 3);
    scene.add(key);
    const top = new THREE.SpotLight(0xdff9ff, 16, 9, 0.5, 0.6, 1.2);
    top.position.set(0, 4.2, 0.6);
    top.target.position.set(0, FLOOR_Y, 0);
    scene.add(top, top.target);
    const back = new THREE.DirectionalLight(0x4ff0ff, 1.2);
    back.position.set(-2, 2, -3);
    scene.add(back);

    this.makeStage();
    this.core = coreMaterial();
    this.sole = coreMaterial();
    this.rig = makeRig(this.core, this.sole);
    scene.add(this.rig.group);
    this.ghostMat = ghostMaterial();
    this.ghost = makeRig(this.ghostMat);
    this.ghost.group.renderOrder = -1;
    this.ghost.group.traverse((o) => { o.renderOrder = -1; });
    this.ghost.group.visible = false;
    scene.add(this.ghost.group);
    this.makeEffects();

    if (bloom) {
      this.composer = new EffectComposer(renderer);
      this.composer.addPass(new RenderPass(scene, this.camera));
      this.bloomPass = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.8, 0.5, 0.6);
      this.composer.addPass(this.bloomPass);
      this.composer.addPass(new OutputPass());
    }

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(canvas);
    this.resize();
    this.setLevel(1);
  }

  makeStage() {
    const s = this.scene;
    // a dark floor that melts into the void, so there is never a horizon line
    const floor = new THREE.Mesh(new THREE.CircleGeometry(7, 64), new THREE.MeshBasicMaterial({ map: radialTexture([[0, '#10131c'], [0.25, '#0a0c13'], [1, '#05050A']]) }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = FLOOR_Y - 0.002;
    s.add(floor);

    this.poolMat = new THREE.MeshBasicMaterial({ map: radialTexture([[0, 'rgba(79,240,255,0.55)'], [0.35, 'rgba(79,240,255,0.16)'], [1, 'rgba(79,240,255,0)']]), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.5 });
    this.pool = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 2.6), this.poolMat);
    this.pool.rotation.x = -Math.PI / 2;
    this.pool.position.y = FLOOR_Y;
    s.add(this.pool);

    const shadow = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.5), new THREE.MeshBasicMaterial({ map: radialTexture([[0, 'rgba(0,0,0,0.85)'], [1, 'rgba(0,0,0,0)']]), transparent: true, depthWrite: false }));
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = FLOOR_Y + 0.003;
    this.shadow = shadow;
    s.add(shadow);

    // beat ring: expands from the feet over one beat
    this.ringMat = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending });
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.985, 1, 96), this.ringMat);
    this.ring.rotation.x = -Math.PI / 2;
    this.ring.position.y = FLOOR_Y + 0.004;
    s.add(this.ring);

    // today's ring on the results stage: a 2.4 m gold circle that draws itself closed
    this.todayMat = new THREE.ShaderMaterial({
      uniforms: { progress: { value: 0 }, color: { value: new THREE.Color(COLORS.gold) }, alpha: { value: 0 } },
      vertexShader: 'varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: `uniform float progress; uniform vec3 color; uniform float alpha; varying vec2 vP;
        void main(){ float a = atan(vP.x, -vP.y) / 6.2831853; a = fract(a + 1.0); if (a > progress) discard; gl_FragColor = vec4(color * 1.6 * alpha, alpha); }`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    this.today = new THREE.Mesh(new THREE.RingGeometry(1.16, 1.2, 160), this.todayMat);
    this.today.rotation.x = -Math.PI / 2;
    this.today.position.y = FLOOR_Y + 0.005;
    this.today.visible = false;
    s.add(this.today);
    this.todayTrack = new THREE.Mesh(new THREE.RingGeometry(1.17, 1.19, 160), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.06, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.todayTrack.rotation.x = -Math.PI / 2;
    this.todayTrack.position.y = FLOOR_Y + 0.004;
    this.todayTrack.visible = false;
    s.add(this.todayTrack);

    // spotlight cone: soft, vertical fade, no haze
    const H = 5.2;
    this.coneMat = new THREE.ShaderMaterial({
      uniforms: { color: { value: new THREE.Color('#bff8ff') }, strength: { value: 0.1 } },
      vertexShader: `varying float vY; varying vec3 vN; varying vec3 vV;
        void main(){ vY = (position.y + ${(H / 2).toFixed(2)}) / ${H.toFixed(2)}; vec4 mv = modelViewMatrix * vec4(position,1.0);
          vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform vec3 color; uniform float strength; varying float vY; varying vec3 vN; varying vec3 vV;
        void main(){ float edge = pow(abs(dot(normalize(vN), normalize(vV))), 2.0);
          float a = strength * edge * smoothstep(0.0, 0.25, vY) * (0.55 + 0.45 * vY);
          gl_FragColor = vec4(color * a, 1.0); }`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    this.cone = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 1.25, H, 64, 1, true), this.coneMat);
    this.cone.position.y = FLOOR_Y + H / 2;
    s.add(this.cone);

    // a stool for seated mode
    const stool = new THREE.Group();
    const seatMat = new THREE.MeshStandardMaterial({ color: '#12141d', roughness: 0.4, metalness: 0.3 });
    stool.add(new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.05, 40), seatMat));
    const edge = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.006, 6, 64), new THREE.MeshBasicMaterial({ color: COLORS.signal, transparent: true, opacity: 0.5 }));
    edge.rotation.x = Math.PI / 2; edge.position.y = 0.026;
    stool.add(edge);
    for (let i = 0; i < 3; i++) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.42, 8), seatMat);
      const a = (i / 3) * Math.PI * 2;
      leg.position.set(Math.cos(a) * 0.15, -0.22, Math.sin(a) * 0.15 - 0.04);
      stool.add(leg);
    }
    stool.visible = false;
    this.stool = stool;
    s.add(stool);
  }

  makeEffects() {
    const glow = radialTexture([[0, 'rgba(255,255,255,1)'], [0.35, 'rgba(255,255,255,0.3)'], [1, 'rgba(255,255,255,0)']]);
    this.aura = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: COLORS.signal, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.aura.scale.set(2.2, 3.0, 1);
    this.scene.add(this.aura);

    this.halo = new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.008, 8, 64), new THREE.MeshBasicMaterial({ color: COLORS.signal }));
    this.halo.visible = false;
    this.scene.add(this.halo);

    this.trails = {
      lWr: new Trail(COLORS.signal, 24, 0.012), rWr: new Trail(COLORS.signal, 24, 0.012),
      lAn: new Trail(COLORS.signal, 16, 0.014), rAn: new Trail(COLORS.signal, 16, 0.014),
    };
    for (const t of Object.values(this.trails)) { t.mesh.visible = false; this.scene.add(t.mesh); }

    const N = 120;
    const geo = new THREE.BufferGeometry();
    this.dust = { n: N, pos: new Float32Array(N * 3), vel: new Float32Array(N * 3), life: new Float32Array(N), next: 0 };
    geo.setAttribute('position', new THREE.BufferAttribute(this.dust.pos, 3));
    this.dustPoints = new THREE.Points(geo, new THREE.PointsMaterial({ color: '#d9fbff', size: 0.03, map: glow, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.dustPoints.frustumCulled = false;
    this.dustPoints.visible = false;
    this.scene.add(this.dustPoints);
  }

  // ---------- settings ----------
  setBuild(b) { this.build = BUILDS[b] ? b : 'classic'; }
  setRimTint(hex) { this.tint = hex || null; this.applyRim(); }
  setGold(on) { this.gold = !!on; this.applyRim(); }

  rimColor() {
    if (this.gold || this.level >= 9) return COLORS.gold;
    return this.tint || COLORS.signal;
  }

  applyRim() {
    const c = this.rimColor();
    this.core.userData.rim.value.set(c);
    this.halo.material.color.set(c);
    this.aura.material.color.set(c);
    for (const t of Object.values(this.trails)) t.mat.uniforms.color.value.set(c);
    this.sole.userData.rim.value.set(c);
    this.ghostMat.uniforms.color.value.set(this.ghostMode === 'future' || this.gold ? COLORS.gold : '#ffffff');
  }

  /** Turn on more light as Future You levels up. More light, never a different person. */
  setLevel(level) {
    this.level = Math.max(1, Math.min(10, level));
    const L = this.level;
    const rm = this.reducedMotion;
    this.trails.lWr.mesh.visible = this.trails.rWr.mesh.visible = L >= 2 && !rm;
    this.sole.emissive = new THREE.Color(L >= 3 ? COLORS.signal : '#000000');
    this.sole.emissiveIntensity = L >= 3 ? 0.9 : 0;
    this.auraLevel = L >= 4 ? 0.16 : 0.0;
    this.trails.lAn.mesh.visible = this.trails.rAn.mesh.visible = L >= 5 && !rm;
    this.poolMat.opacity = L >= 6 ? 0.8 : 0.5;
    this.halo.visible = L >= 7;
    this.dustPoints.visible = L >= 8 && !rm;
    this.baseRim = 1.0 + ((L - 1) / 9) * 0.6;
    if (this.bloomPass) this.bloomPass.strength = 0.7 + L * 0.02;
    this.applyRim();
  }

  setReducedMotion(on) {
    this.reducedMotion = !!on;
    this.setLevel(this.level);
    if (on) Object.values(this.trails).forEach((t) => t.clear());
  }

  setSeated(on) { this.seated = !!on; this.stool.visible = this.seated; }

  /** Where the dancer sits in the canvas: x, y as fractions of the canvas, h = share of height for a 2.4 m box. */
  setFocus(f) { this.focus = { ...this.focus, ...f }; this.resize(); }

  /** The guide: 'off', 'coach' (the move to follow) or 'future' (Month One You, gold, behind). */
  setGhost(mode) {
    this.ghostMode = mode;
    this.ghost.group.visible = mode !== 'off';
    this.applyRim();
  }

  /** How well you match: above 0.75 the guide fades and Future You's rim lifts, below 0.5 the guide shows clearly. */
  lock(sim, { help = false } = {}) {
    if (sim == null) { this.ghostTarget = 0.18; this.rimBoostTarget = 1; return; }
    if (sim > 0.75) { this.ghostTarget = 0.08; this.rimBoostTarget = 1.4; }
    else if (sim < 0.5) { this.ghostTarget = 0.35; this.rimBoostTarget = 1; }
    else { this.ghostTarget = 0.18; this.rimBoostTarget = 1.15; }
    if (help) this.ghostTarget = Math.max(this.ghostTarget, 0.4);
  }
  setGhostOpacity(o) { this.ghostTarget = o; }

  pulseRim(amount = 0.4) { this.rimSpike = Math.max(this.rimSpike, amount); }
  dolly() { if (!this.reducedMotion) this.zoomTarget = this.zoomTarget > 1.01 ? 1 : 1.03; }
  spin() { if (!this.reducedMotion) this.spinT = 0; }

  /** Results: today's ring, 0..1. */
  setToday(progress, visible = true) {
    this.today.visible = this.todayTrack.visible = visible;
    this.todayMat.uniforms.progress.value = progress;
    this.todayMat.uniforms.alpha.value = visible ? 1 : 0;
  }

  setSpotWide(on) { this.cone.scale.set(on ? 1.5 : 1, 1, on ? 1.5 : 1); this.pool.scale.setScalar(on ? 1.35 : 1); }

  resize() {
    const w = Math.max(10, this.canvas.clientWidth), h = Math.max(10, this.canvas.clientHeight);
    this.renderer.setSize(w, h, false);
    if (this.composer) this.composer.setSize(w, h);
    if (this.bloomPass) this.bloomPass.resolution.set(w / 2, h / 2);
    this.w = w; this.h = h;
    const aspect = w / h;
    const cam = this.camera;
    cam.aspect = aspect;
    const t = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2));
    const boxH = 2.4, boxW = 1.9;
    const f = this.focus;
    const dist = Math.max(boxH / (f.h * 2 * t), boxW / (0.92 * 2 * t * aspect));
    const cy = 0.22;
    cam.position.set(0, cy - Math.tan(THREE.MathUtils.degToRad(2)) * dist, dist);
    cam.lookAt(0, cy, 0);
    cam.setViewOffset(w, h, (0.5 - f.x) * w, (0.5 - f.y) * h, w, h);
    cam.updateProjectionMatrix();
  }

  /** Called on every beat with its strength (1 on bar starts). */
  beat(strength = 1) {
    this.beatPulse = strength;
    this.ringT = 0;
    if (this.dustPoints.visible && this.lastJoints) for (const k of ['lWr', 'rWr']) this.burst(this.lastJoints[k], 5);
  }

  burst(p, n) {
    const d = this.dust;
    for (let i = 0; i < n; i++) {
      const k = d.next; d.next = (d.next + 1) % d.n;
      d.pos.set([p[0], p[1], p[2]], k * 3);
      d.vel.set([(Math.random() - 0.5) * 0.8, Math.random() * 0.8, (Math.random() - 0.5) * 0.3], k * 3);
      d.life[k] = 1;
    }
  }

  /** Screen position (CSS px inside the canvas) of a joint of Future You. */
  project(name = 'head') {
    const j = this.lastJoints?.[name];
    if (!j) return null;
    tmpA.set(j[0], j[1], j[2]).applyMatrix4(this.rig.group.matrixWorld).project(this.camera);
    return { x: (tmpA.x * 0.5 + 0.5) * this.w, y: (-tmpA.y * 0.5 + 0.5) * this.h };
  }
  /** Screen position of a world point (for labels on the floor). */
  projectPoint(x, y, z) {
    tmpA.set(x, y, z).project(this.camera);
    return { x: (tmpA.x * 0.5 + 0.5) * this.w, y: (-tmpA.y * 0.5 + 0.5) * this.h };
  }

  /** Pose Future You (and the guide) and draw a frame. */
  render(dirs, dt = 1 / 60, { ghostDirs = null } = {}) {
    this.time += dt;
    const seatY = FLOOR_Y + BODY.shin + 0.09;
    if (dirs) {
      const j = jointsFromDirs(dirs, BODY, { seated: this.seated, seatY });
      this.lastJoints = j;
      poseRig(this.rig, j, dirs, this.build);
      if (this.seated) this.stool.position.set(j.pelvis[0], FLOOR_Y + 0.44, j.pelvis[2] - 0.02);
      this.shadow.position.set(j.pelvis[0], FLOOR_Y + 0.003, 0.04);
      for (const k of ['lWr', 'rWr', 'lAn', 'rAn']) if (this.trails[k].mesh.visible) this.trails[k].push({ x: j[k][0], y: j[k][1], z: j[k][2] + 0.02 });
      this.halo.position.set(j.head[0], j.head[1] + 0.17, j.head[2]);
      this.aura.position.set(j.pelvis[0], j.pelvis[1] + 0.3, -0.45);
    }
    if (this.ghost.group.visible) {
      const gd = ghostDirs || dirs;
      if (gd) {
        const gj = jointsFromDirs(gd, BODY, { seated: this.seated, seatY });
        poseRig(this.ghost, gj, gd, this.build);
      }
      if (this.ghostMode === 'future') { this.ghost.group.position.set(0.55, 0, -0.9); this.ghost.group.scale.setScalar(1.08); }
      else { this.ghost.group.position.set(0, 0, -0.25); this.ghost.group.scale.setScalar(1); }
    }
    this.animate(dt);
    if (this.composer) this.composer.render(dt); else this.renderer.render(this.scene, this.camera);
  }

  animate(dt) {
    const rm = this.reducedMotion;
    this.beatPulse = Math.max(0, this.beatPulse - dt * 2.4);
    // rim: level, lock-in, short spikes on Perfect
    this.rimBoost += (this.rimBoostTarget - this.rimBoost) * Math.min(1, dt * 4);
    this.rimSpike = Math.max(0, this.rimSpike - dt * 2);
    this.core.userData.rimStrength.value = this.baseRim * this.rimBoost + this.rimSpike;
    this.sole.userData.rimStrength.value = this.core.userData.rimStrength.value;
    // the guide's opacity eases
    this.ghostOpacity += (this.ghostTarget - this.ghostOpacity) * Math.min(1, dt * 3);
    this.ghostMat.uniforms.opacity.value = this.ghostMode === 'future' ? 0.13 : this.ghostOpacity;
    this.ghostMat.uniforms.inner.value = this.ghostMode === 'future' ? 0.0 : 0.2;
    // floor pulse, max 15% lift
    this.poolMat.color.setScalar(1 + (rm ? 0 : this.beatPulse * 0.15));
    // beat ring
    if (!rm && this.ringT != null && this.ringT < 1) {
      this.ringT += dt * 1.9;
      const r = 0.3 + this.ringT * 1.3;
      this.ring.scale.set(r, r, 1);
      this.ringMat.opacity = 0.2 * (1 - this.ringT);
    } else this.ringMat.opacity = 0;
    // aura
    const target = (this.auraLevel ?? 0) + (rm ? 0 : this.beatPulse * 0.08);
    this.aura.material.opacity += (target - this.aura.material.opacity) * Math.min(1, dt * 6);
    if (this.halo.visible && !rm) this.halo.rotation.set(Math.PI / 2 + Math.sin(this.time) * 0.12, 0, this.time);
    else this.halo.rotation.set(Math.PI / 2, 0, 0);
    // level-up spin
    if (this.spinT >= 0) {
      this.spinT += dt / 0.9;
      const e = Math.min(1, this.spinT);
      this.rig.group.rotation.y = (e < 0.5 ? 2 * e * e : 1 - Math.pow(-2 * e + 2, 2) / 2) * Math.PI * 2;
      if (this.spinT >= 1) { this.spinT = -1; this.rig.group.rotation.y = 0; }
    }
    // slow dolly on a new move
    if (!rm) {
      const z = this.zoom + (this.zoomTarget - this.zoom) * Math.min(1, dt * 0.8);
      if (Math.abs(z - this.camera.zoom) > 1e-4) { this.zoom = z; this.camera.zoom = z; this.camera.updateProjectionMatrix(); }
    }
    if (this.dustPoints.visible) {
      const d = this.dust;
      for (let i = 0; i < d.n; i++) {
        if (d.life[i] <= 0) { d.pos[i * 3 + 1] = -99; continue; }
        d.life[i] -= dt * 1.2;
        d.vel[i * 3 + 1] -= dt * 0.8;
        for (let k = 0; k < 3; k++) d.pos[i * 3 + k] += d.vel[i * 3 + k] * dt;
      }
      this.dustPoints.geometry.attributes.position.needsUpdate = true;
    }
  }

  dispose() { this.ro.disconnect(); this.renderer.dispose(); }
}

/** Without WebGL: a glowing stick figure on a 2D canvas, same methods. */
export class FlatView {
  constructor(canvas) {
    this.canvas = canvas; this.g = canvas.getContext('2d');
    this.level = 1; this.seated = false; this.focus = { x: 0.5, y: 0.5, h: 0.8 }; this.tint = null; this.gold = false;
    this.ghostMode = 'off';
  }
  setBuild() {} setReducedMotion() {} beat() {} pulseRim() {} dolly() {} spin() {} setToday() {} setSpotWide() {} lock() {} setGhostOpacity() {}
  setRimTint(h) { this.tint = h; } setGold(o) { this.gold = o; } setLevel(l) { this.level = l; } setSeated(s) { this.seated = s; }
  setFocus(f) { this.focus = { ...this.focus, ...f }; } setGhost(m) { this.ghostMode = m; }
  project(name = 'head') { return this.lastP?.[name] || null; }
  projectPoint() { return null; }
  render(dirs, dt, { ghostDirs } = {}) {
    const c = this.canvas, w = c.clientWidth, h = c.clientHeight;
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    const g = this.g;
    g.fillStyle = COLORS.void; g.fillRect(0, 0, w, h);
    const draw = (d, color, alpha) => {
      if (!d) return null;
      const j = jointsFromDirs(d, BODY, { seated: this.seated, seatY: -BODY.shin + 0.05 });
      const k = (h * this.focus.h) / 2.4, cx = w * this.focus.x, cy = h * this.focus.y + 0.2 * k;
      const P = (p) => [cx + p[0] * k, cy - (p[1] - 0.22) * k];
      g.save(); g.globalAlpha = alpha; g.strokeStyle = color; g.lineWidth = Math.max(4, k * 0.07); g.lineCap = 'round';
      g.shadowColor = color; g.shadowBlur = 18;
      for (const [a, b] of [['pelvis', 'neck'], ['lSh', 'rSh'], ['lSh', 'lEl'], ['lEl', 'lWr'], ['rSh', 'rEl'], ['rEl', 'rWr'], ['lHip', 'rHip'], ['lHip', 'lKn'], ['lKn', 'lAn'], ['rHip', 'rKn'], ['rKn', 'rAn']]) {
        const p = P(j[a]), q = P(j[b]); g.beginPath(); g.moveTo(p[0], p[1]); g.lineTo(q[0], q[1]); g.stroke();
      }
      const hd = P(j.head); g.beginPath(); g.arc(hd[0], hd[1], k * 0.1, 0, Math.PI * 2); g.stroke();
      g.restore();
      return Object.fromEntries(Object.entries(j).map(([n, p]) => { const q = P(p); return [n, { x: q[0], y: q[1] }]; }));
    };
    if (this.ghostMode === 'coach') draw(ghostDirs, '#ffffff', 0.25);
    this.lastP = draw(dirs, this.gold || this.level >= 9 ? COLORS.gold : this.tint || COLORS.signal, 1);
  }
}

export function createAvatar(canvas, opts) {
  try { return new AvatarView(canvas, opts); } catch (e) { console.info('WebGL unavailable, using 2D', e); return new FlatView(canvas); }
}
