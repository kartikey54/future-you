// The Future You figure (and the coach) drawn with Three.js.
// A stylised body built from simple shapes, posed every frame from joint positions.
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

const BUILDS = {
  classic: { limb: 1, torsoW: 1, torsoD: 1, hip: 1 },
  strong: { limb: 1.18, torsoW: 1.14, torsoD: 1.1, hip: 1.02 },
  soft: { limb: 1.12, torsoW: 1.1, torsoD: 1.18, hip: 1.16 },
};

export const PALETTES = {
  future: { body: '#f2c9a8', outfit: '#5b3cff', accent: '#3ef2d0', hair: '#2a1d3a', rim: '#8ff7ff' },
  coach: { body: '#c9d3e6', outfit: '#1fbf9a', accent: '#ffffff', hair: '#334155', rim: '#9bf2df' },
};

function rimMaterial(color, rimColor, opts = {}) {
  const m = new THREE.MeshStandardMaterial({ color, roughness: opts.roughness ?? 0.45, metalness: opts.metalness ?? 0.05 });
  m.userData.rim = { value: new THREE.Color(rimColor) };
  m.userData.rimStrength = { value: opts.rim ?? 0.9 };
  m.onBeforeCompile = (shader) => {
    shader.uniforms.rimColor = m.userData.rim;
    shader.uniforms.rimStrength = m.userData.rimStrength;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 rimColor;\nuniform float rimStrength;')
      .replace('#include <opaque_fragment>', `
        float rimF = pow(1.0 - saturate(dot(normalize(normal), normalize(vViewPosition))), 2.4);
        outgoingLight += rimColor * rimF * rimStrength;
        #include <opaque_fragment>`);
  };
  return m;
}

// A tapered torso: narrow waist, fuller chest, rounded shoulders. Lathe profile around the spine.
function torsoGeometry() {
  const pts = [
    [0.0, -0.3], [0.1, -0.29], [0.122, -0.24], [0.118, -0.16], [0.128, -0.08], [0.15, 0.0],
    [0.162, 0.07], [0.158, 0.12], [0.138, 0.16], [0.1, 0.185], [0.05, 0.198], [0.0, 0.2],
  ].map(([r, y]) => new THREE.Vector2(r, y));
  const g = new THREE.LatheGeometry(pts, 40);
  g.computeVertexNormals();
  return g;
}

function gradientTexture(top, bottom) {
  const c = document.createElement('canvas');
  c.width = 4; c.height = 256;
  const g = c.getContext('2d');
  const grd = g.createLinearGradient(0, 0, 0, 256);
  grd.addColorStop(0, top); grd.addColorStop(1, bottom);
  g.fillStyle = grd; g.fillRect(0, 0, 4, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function glowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.35, 'rgba(255,255,255,0.35)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd; g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

/** A fading ribbon that follows a point (hand or foot). */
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
      fragmentShader: 'uniform vec3 color; varying float vA; void main(){ gl_FragColor = vec4(color * 1.6, vA); }',
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.frustumCulled = false;
  }
  push(p) {
    // fill gaps when frames are slow, so the ribbon stays smooth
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
      let dx = a[0] - b[0], dy = a[1] - b[1];
      const l = Math.hypot(dx, dy) || 1;
      // side vector, perpendicular to motion in the screen plane
      const sx = -dy / l, sy = dx / l;
      const fade = 1 - i / this.n;
      const w = this.width * fade;
      this.pos.set([a[0] + sx * w, a[1] + sy * w, a[2], a[0] - sx * w, a[1] - sy * w, a[2]], i * 6);
      const al = i < pts.length - 1 ? fade * fade * 0.85 : 0;
      this.alpha[i * 2] = al; this.alpha[i * 2 + 1] = al;
    }
    this.mesh.geometry.attributes.position.needsUpdate = true;
    this.mesh.geometry.attributes.alpha.needsUpdate = true;
  }
  clear() { this.points = []; this.alpha.fill(0); this.mesh.geometry.attributes.alpha.needsUpdate = true; }
}

export class AvatarView {
  /**
   * canvas: target canvas. kind: 'future' | 'coach'.
   */
  constructor(canvas, { kind = 'future', bloom = true } = {}) {
    this.canvas = canvas;
    this.kind = kind;
    this.palette = { ...PALETTES[kind] };
    this.level = 1;
    this.build = 'classic';
    this.seated = false;
    this.reducedMotion = false;
    this.beatPulse = 0;
    this.time = 0;

    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
    const small = Math.min(window.innerWidth, window.innerHeight) < 600;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, kind === 'coach' ? 1 : small ? 1.25 : 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    this.renderer = renderer;

    const scene = new THREE.Scene();
    scene.background = kind === 'coach' ? gradientTexture('#102a2a', '#0b1720') : gradientTexture('#1a1046', '#07061a');
    this.scene = scene;
    this.camera = new THREE.PerspectiveCamera(32, 1, 0.1, 50);
    this.camera.position.set(0, 0.1, 5);
    this.camera.lookAt(0, 0.05, 0);

    scene.add(new THREE.HemisphereLight(0xb8c4ff, 0x1a1030, 1.1));
    const key = new THREE.DirectionalLight(0xffffff, 2.2);
    key.position.set(1.5, 3, 4);
    scene.add(key);
    const back = new THREE.DirectionalLight(kind === 'coach' ? 0x66ffd9 : 0x9d7bff, 2.5);
    back.position.set(-2, 2, -3);
    scene.add(back);

    this.makeFloor();
    this.makeFigure();
    this.makeEffects();

    if (bloom && kind === 'future') {
      this.composer = new EffectComposer(renderer);
      this.composer.addPass(new RenderPass(scene, this.camera));
      this.bloomPass = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.55, 0.6, 0.72);
      this.composer.addPass(this.bloomPass);
      this.composer.addPass(new OutputPass());
    }

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(canvas.parentElement || canvas);
    this.resize();
    this.setLevel(1);
  }

  makeFloor() {
    const floorY = -(BODY.thigh + BODY.shin) - 0.06;
    this.floorY = floorY;
    const disc = new THREE.Mesh(
      new THREE.CircleGeometry(1.4, 64),
      new THREE.ShaderMaterial({
        uniforms: { color: { value: new THREE.Color(this.kind === 'coach' ? '#1fbf9a' : '#6a4cff') }, pulse: { value: 0 }, glow: { value: 0.35 } },
        vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
        fragmentShader: `uniform vec3 color; uniform float pulse; uniform float glow; varying vec2 vUv;
          void main(){ float r = length(vUv - 0.5) * 2.0;
            float base = smoothstep(1.0, 0.0, r) * glow;
            float ring = smoothstep(0.08, 0.0, abs(r - (0.35 + pulse * 0.6))) * (1.0 - pulse) * 1.2;
            float rim = smoothstep(0.03, 0.0, abs(r - 0.92)) * 0.6;
            gl_FragColor = vec4(color * (base + ring + rim), (base + ring + rim)); }`,
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      }),
    );
    disc.rotation.x = -Math.PI / 2;
    disc.position.y = floorY;
    this.floor = disc;
    this.scene.add(disc);
    const sc = document.createElement('canvas'); sc.width = sc.height = 64;
    const sg = sc.getContext('2d'); const gr = sg.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, 'rgba(0,0,0,0.55)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); sg.fillStyle = gr; sg.fillRect(0, 0, 64, 64);
    this.shadow = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.45), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(sc), transparent: true, depthWrite: false }));
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.position.y = floorY + 0.002;
    this.scene.add(this.shadow);

    // a stool for seated mode
    const stool = new THREE.Group();
    const seatMat = new THREE.MeshStandardMaterial({ color: '#3b3566', roughness: 0.6 });
    const seat = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.06, 32), seatMat);
    stool.add(seat);
    for (let i = 0; i < 3; i++) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.4, 8), seatMat);
      const a = (i / 3) * Math.PI * 2;
      leg.position.set(Math.cos(a) * 0.15, -0.22, Math.sin(a) * 0.15 - 0.04);
      stool.add(leg);
    }
    stool.visible = false;
    this.stool = stool;
    this.scene.add(stool);
  }

  makeFigure() {
    const p = this.palette;
    this.mats = {
      skin: rimMaterial(p.body, p.rim, { rim: 0.6 }),
      outfit: rimMaterial(p.outfit, p.rim, { rim: 1.0, roughness: 0.35 }),
      accent: rimMaterial(p.accent, p.accent, { rim: 0.4, roughness: 0.3 }),
      hair: rimMaterial(p.hair, p.rim, { rim: 0.5, roughness: 0.7 }),
    };
    this.mats.accent.emissive = new THREE.Color(p.accent);
    this.mats.visor = new THREE.MeshStandardMaterial({ color: p.accent, emissive: new THREE.Color(p.accent), emissiveIntensity: 1.1, roughness: 0.2, side: THREE.DoubleSide });
    this.mats.accent.emissiveIntensity = 0.0;
    const fig = new THREE.Group();
    this.figure = fig;
    this.scene.add(fig);

    const sph = (r, mat) => new THREE.Mesh(new THREE.SphereGeometry(r, 24, 16), mat);
    // limbs are unit-height tapered cylinders, scaled to length each frame
    const limb = (r0, r1, mat) => {
      const g = new THREE.CylinderGeometry(r1, r0, 1, 16, 1, true);
      g.translate(0, 0.5, 0);
      return new THREE.Mesh(g, mat);
    };
    const o = this.mats.outfit, s = this.mats.skin;
    this.parts = {
      head: sph(0.118, s),
      hair: new THREE.Mesh(new THREE.SphereGeometry(0.126, 24, 16, 0, Math.PI * 2, 0, Math.PI * 0.5), this.mats.hair),
      visor: new THREE.Mesh(new THREE.CylinderGeometry(0.122, 0.122, 0.038, 32, 1, true, -Math.PI * 0.42, Math.PI * 0.84), this.mats.visor),
      neck: limb(0.05, 0.045, s),
      chest: new THREE.Mesh(torsoGeometry(), o),
      waist: new THREE.Mesh(new THREE.CapsuleGeometry(0.13, 0.08, 8, 20), o),
      lUpper: limb(0.062, 0.05, o), rUpper: limb(0.062, 0.05, o),
      lFore: limb(0.047, 0.038, o), rFore: limb(0.047, 0.038, o),
      lThigh: limb(0.085, 0.064, o), rThigh: limb(0.085, 0.064, o),
      lShin: limb(0.06, 0.045, o), rShin: limb(0.06, 0.045, o),
      lHand: sph(0.048, s), rHand: sph(0.048, s),
      lElbow: sph(0.05, o), rElbow: sph(0.05, o),
      lShoulder: sph(0.066, o), rShoulder: sph(0.066, o),
      lKnee: sph(0.066, o), rKnee: sph(0.066, o),
      lHipJ: sph(0.088, o), rHipJ: sph(0.088, o),
      lShoe: new THREE.Mesh(new THREE.CapsuleGeometry(0.055, 0.12, 6, 12), this.mats.accent),
      rShoe: new THREE.Mesh(new THREE.CapsuleGeometry(0.055, 0.12, 6, 12), this.mats.accent),
    };
    for (const m of Object.values(this.parts)) fig.add(m);
  }

  makeEffects() {
    const glow = glowTexture();
    this.aura = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: '#7b5cff', transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.aura.scale.set(2.6, 3.4, 1);
    this.aura.position.set(0, 0.1, -0.4);
    this.scene.add(this.aura);

    this.halo = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.012, 8, 48), new THREE.MeshBasicMaterial({ color: '#ffd76a' }));
    this.halo.visible = false;
    this.scene.add(this.halo);

    const tc = this.kind === 'coach' ? '#7fffe0' : '#3ef2d0';
    this.trails = {
      lWr: new Trail(tc, 28, 0.035), rWr: new Trail(tc, 28, 0.035),
      lAn: new Trail('#ff7ad9', 18, 0.04), rAn: new Trail('#ff7ad9', 18, 0.04),
    };
    for (const t of Object.values(this.trails)) { t.mesh.visible = false; this.scene.add(t.mesh); }

    // star dust: a small pool of particles that burst from the hands on the beat
    const N = 120;
    const geo = new THREE.BufferGeometry();
    this.dust = { n: N, pos: new Float32Array(N * 3), vel: new Float32Array(N * 3), life: new Float32Array(N), next: 0 };
    geo.setAttribute('position', new THREE.BufferAttribute(this.dust.pos, 3));
    this.dustPoints = new THREE.Points(geo, new THREE.PointsMaterial({ color: '#fff2b0', size: 0.035, map: glow, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.dustPoints.frustumCulled = false;
    this.dustPoints.visible = false;
    this.scene.add(this.dustPoints);
  }

  setPalette(pal) {
    Object.assign(this.palette, pal);
    this.mats.skin.color.set(this.palette.body);
    this.mats.outfit.color.set(this.palette.outfit);
    this.mats.hair.color.set(this.palette.hair);
  }

  setBuild(b) { this.build = BUILDS[b] ? b : 'classic'; }

  /** Turn features on as Future You levels up. */
  setLevel(level) {
    this.level = level;
    if (this.kind !== 'future') return;
    const L = level;
    this.trails.lWr.mesh.visible = this.trails.rWr.mesh.visible = L >= 2 && !this.reducedMotion;
    this.mats.accent.emissiveIntensity = L >= 3 ? 1.4 : 0.0;
    this.auraOn = true;
    this.auraLevel = L >= 4 ? 0.32 : 0.12;
    this.trails.lAn.mesh.visible = this.trails.rAn.mesh.visible = L >= 5 && !this.reducedMotion;
    this.floor.material.uniforms.glow.value = L >= 6 ? 0.55 : 0.3;
    this.halo.visible = L >= 7;
    this.dustPoints.visible = L >= 8 && !this.reducedMotion;
    const rim = L >= 9 ? '#ffd76a' : '#8ff7ff';
    for (const m of Object.values(this.mats)) if (m.userData.rim) m.userData.rim.value.set(m === this.mats.accent ? this.palette.accent : rim);
    this.mats.outfit.userData.rimStrength.value = 0.8 + L * 0.06;
    if (this.bloomPass) this.bloomPass.strength = 0.55 + L * 0.04;
  }

  setReducedMotion(on) { this.reducedMotion = on; this.setLevel(this.level); if (on) Object.values(this.trails).forEach((t) => t.clear()); }

  setSeated(on) { this.seated = on; this.stool.visible = on; }

  resize() {
    const el = this.canvas.parentElement || this.canvas;
    const w = Math.max(10, el.clientWidth), h = Math.max(10, el.clientHeight);
    this.renderer.setSize(w, h, false);
    if (this.composer) this.composer.setSize(w, h);
    if (this.bloomPass) this.bloomPass.resolution.set(w / 2, h / 2);
    const aspect = w / h;
    this.camera.aspect = aspect;
    // fit the dancer: a 2.5 m tall, 2.6 m wide box (the coach is framed tighter)
    const t = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const H = this.kind === 'coach' ? 2.25 : 2.5, W = this.kind === 'coach' ? 1.7 : aspect < 0.8 ? 1.9 : 2.6;
    const dist = Math.max(H / 2 / t, W / 2 / (t * aspect)) + 0.6;
    this.camera.position.set(0, 0.15, dist);
    this.camera.lookAt(0, 0.05, 0);
    this.camera.updateProjectionMatrix();
  }

  /** Called on every beat with its strength (1 on bar starts). */
  beat(strength = 1) {
    this.beatPulse = strength;
    if (this.dustPoints.visible && this.lastJoints) {
      for (const k of ['lWr', 'rWr']) this.burst(this.lastJoints[k], 6);
    }
  }

  burst(p, n) {
    const d = this.dust;
    for (let i = 0; i < n; i++) {
      const k = d.next; d.next = (d.next + 1) % d.n;
      d.pos.set([p[0], p[1], p[2]], k * 3);
      d.vel.set([(Math.random() - 0.5) * 0.9, Math.random() * 0.9, (Math.random() - 0.5) * 0.4], k * 3);
      d.life[k] = 1;
    }
  }

  placeLimb(mesh, a, b) {
    tmpA.set(a[0], a[1], a[2]);
    tmpB.set(b[0], b[1], b[2]);
    const len = tmpA.distanceTo(tmpB);
    mesh.position.copy(tmpA);
    tmpB.sub(tmpA).normalize();
    mesh.quaternion.setFromUnitVectors(UP, tmpB);
    const bd = BUILDS[this.build];
    mesh.scale.set(bd.limb, len, bd.limb);
  }

  /** Pose the figure from direction data and draw a frame. */
  render(dirs, dt = 1 / 60) {
    this.time += dt;
    if (dirs) {
      const j = jointsFromDirs(dirs, BODY, { seated: this.seated, seatY: this.floorY + BODY.shin + 0.06 });
      this.lastJoints = j;
      this.pose(j, dirs);
    }
    this.animateEffects(dt);
    if (this.composer) this.composer.render(dt); else this.renderer.render(this.scene, this.camera);
  }

  pose(j, d) {
    const P = this.parts, bd = BUILDS[this.build];
    const set = (m, p) => m.position.set(p[0], p[1], p[2]);
    // torso frame from the shoulder line and spine
    const up = new THREE.Vector3(...d.up).normalize();
    const right = new THREE.Vector3(...d.right).normalize();
    const fwd = new THREE.Vector3().crossVectors(right, up).normalize();
    right.crossVectors(up, fwd).normalize();
    tmpM.makeBasis(right, up, fwd);
    const chestPos = new THREE.Vector3(...j.neck).addScaledVector(up, -0.19);
    P.chest.position.copy(chestPos);
    P.chest.quaternion.setFromRotationMatrix(tmpM);
    P.chest.scale.set(1.3 * bd.torsoW, 1, 0.68 * bd.torsoD);
    const waistPos = new THREE.Vector3(...j.pelvis).addScaledVector(up, 0.15);
    P.waist.position.copy(waistPos);
    P.waist.quaternion.setFromRotationMatrix(tmpM);
    P.waist.scale.set(1.08 * bd.hip, 0.9, 0.78 * bd.torsoD);
    if (this.shadow) this.shadow.position.set(j.pelvis[0], this.floorY + 0.002, 0.05);

    this.placeLimb(P.neck, j.neck, j.head);
    P.neck.scale.y *= 0.5;
    set(P.head, j.head);
    P.head.quaternion.setFromRotationMatrix(tmpM);
    P.head.scale.set(0.95, 1.08, 1);
    set(P.hair, j.head);
    P.hair.position.addScaledVector(fwd, -0.014).addScaledVector(up, 0.02);
    P.hair.quaternion.copy(P.head.quaternion);
    set(P.visor, j.head);
    P.visor.position.addScaledVector(up, 0.012).addScaledVector(fwd, 0.006);
    P.visor.quaternion.copy(P.head.quaternion);

    this.placeLimb(P.lUpper, j.lSh, j.lEl); this.placeLimb(P.rUpper, j.rSh, j.rEl);
    this.placeLimb(P.lFore, j.lEl, j.lWr); this.placeLimb(P.rFore, j.rEl, j.rWr);
    this.placeLimb(P.lThigh, j.lHip, j.lKn); this.placeLimb(P.rThigh, j.rHip, j.rKn);
    this.placeLimb(P.lShin, j.lKn, j.lAn); this.placeLimb(P.rShin, j.rKn, j.rAn);
    set(P.lHand, j.lWr); set(P.rHand, j.rWr);
    set(P.lElbow, j.lEl); set(P.rElbow, j.rEl);
    set(P.lShoulder, j.lSh); set(P.rShoulder, j.rSh);
    set(P.lKnee, j.lKn); set(P.rKnee, j.rKn);
    set(P.lHipJ, j.lHip); set(P.rHipJ, j.rHip);
    for (const s of [P.lElbow, P.rElbow, P.lShoulder, P.rShoulder, P.lKnee, P.rKnee, P.lHand, P.rHand]) s.scale.setScalar(bd.limb);
    for (const s of [P.lHipJ, P.rHipJ]) s.scale.setScalar(bd.hip);
    for (const [shoe, an, kn] of [[P.lShoe, j.lAn, j.lKn], [P.rShoe, j.rAn, j.rKn]]) {
      shoe.position.set(an[0], an[1] - 0.03, an[2] + 0.07);
      // point the shoe forward, tilted a little with the shin
      const shin = new THREE.Vector3(an[0] - kn[0], an[1] - kn[1], an[2] - kn[2]).normalize();
      shoe.quaternion.setFromEuler(new THREE.Euler(Math.PI / 2 + Math.max(-0.6, Math.min(0.9, shin.z * 1.2)), 0, 0));
    }
    if (this.seated) this.stool.position.set(j.pelvis[0], this.floorY + 0.43, j.pelvis[2] - 0.02);

    if (this.kind === 'future') {
      for (const k of ['lWr', 'rWr', 'lAn', 'rAn']) {
        if (this.trails[k].mesh.visible) this.trails[k].push({ x: j[k][0], y: j[k][1], z: j[k][2] + 0.02 });
      }
      this.halo.position.set(j.head[0], j.head[1] + 0.19, j.head[2]);
      this.aura.position.set(j.pelvis[0], j.pelvis[1] + 0.25, -0.5);
    }
  }

  animateEffects(dt) {
    this.beatPulse = Math.max(0, this.beatPulse - dt * 2.2);
    const u = this.floor.material.uniforms;
    u.pulse.value = this.reducedMotion ? 0.0 : 1 - this.beatPulse;
    if (this.reducedMotion) u.pulse.value = 1;
    if (this.kind !== 'future') return;
    const target = this.auraOn ? (this.auraLevel ?? 0.32) + (this.reducedMotion ? 0 : this.beatPulse * 0.2) : 0;
    this.aura.material.opacity += (target - this.aura.material.opacity) * Math.min(1, dt * 6);
    this.aura.material.color.set(this.level >= 9 ? '#ffc861' : '#7b5cff');
    if (this.halo.visible && !this.reducedMotion) this.halo.rotation.set(Math.PI / 2 + Math.sin(this.time) * 0.15, 0, this.time);
    else this.halo.rotation.set(Math.PI / 2, 0, 0);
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
