// Post-processing (bloom, kino tonu, vinyet, dən) + mühit effektləri (ulduzlar, ay, yağış, qağayılar, uzaq sahil)
import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";

export function createComposer(renderer, scene, camera, w, h) {
  const rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: 4 });
  const composer = new EffectComposer(renderer, rt);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(w, h), 0.4, 0.55, 0.92);
  composer.addPass(bloom);
  const grade = new ShaderPass({
    uniforms: { tDiffuse: { value: null }, uTime: { value: 0 }, uVignette: { value: 0.32 }, uGrain: { value: 0.035 }, uTint: { value: new THREE.Vector3(1, 1, 1) }, uFlash: { value: 0 } },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `uniform sampler2D tDiffuse; uniform float uTime; uniform float uVignette; uniform float uGrain; uniform vec3 uTint; uniform float uFlash; varying vec2 vUv;
      float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233))) * 43758.5453); }
      void main(){
        vec2 d = vUv - 0.5; float r2 = dot(d, d);
        vec2 ca = d * 0.0035 * r2 * 4.0;
        vec3 c = vec3(texture2D(tDiffuse, vUv + ca).r, texture2D(tDiffuse, vUv).g, texture2D(tDiffuse, vUv - ca).b);
        c *= uTint;
        c += uFlash * vec3(0.85, 0.9, 1.0);
        c *= 1.0 - uVignette * smoothstep(0.08, 0.62, r2 * 1.6);
        c += (h(vUv * 1000.0 + uTime) - 0.5) * uGrain * (0.4 + 0.6 * (1.0 - dot(c, vec3(0.33))));
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
  composer.addPass(grade);
  composer.addPass(new OutputPass());
  return { composer, bloom, grade };
}

// ---------------------------------------------------------------------------
export function createStars() {
  const n = 2600, pos = new Float32Array(n * 3), sizes = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const u = Math.random() * Math.PI * 2, v = Math.acos(Math.random() * 0.96 + 0.04);
    const r = 12000;
    pos.set([r * Math.sin(v) * Math.cos(u), r * Math.cos(v), r * Math.sin(v) * Math.sin(u)], i * 3);
    sizes[i] = Math.random() ** 6 * 3.2 + 0.7;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3)); geo.setAttribute("sz", new THREE.BufferAttribute(sizes, 1));
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
    uniforms: { uOpacity: { value: 0 }, uTime: { value: 0 } },
    vertexShader: `attribute float sz; varying float vTw; uniform float uTime; void main(){ vTw = 0.7 + 0.3 * sin(uTime * 2.0 + position.x * 0.01); vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_PointSize = sz * 1.6; gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform float uOpacity; varying float vTw; void main(){ float d = length(gl_PointCoord - 0.5); if (d > 0.5) discard; gl_FragColor = vec4(vec3(0.85, 0.9, 1.0) * 1.6, (1.0 - d * 2.0) * uOpacity * vTw); }`,
  });
  const pts = new THREE.Points(geo, mat); pts.frustumCulled = false;
  return pts;
}

export function createMoon() {
  const c = document.createElement("canvas"); c.width = c.height = 256;
  const g = c.getContext("2d");
  const grd = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  grd.addColorStop(0, "rgba(255,250,235,1)"); grd.addColorStop(0.38, "rgba(245,240,225,1)"); grd.addColorStop(0.42, "rgba(200,215,255,.25)"); grd.addColorStop(1, "rgba(150,170,255,0)");
  g.fillStyle = grd; g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 14; i++) { g.fillStyle = `rgba(180,175,160,${0.12 + Math.random() * 0.15})`; g.beginPath(); g.arc(128 + (Math.random() - 0.5) * 70, 128 + (Math.random() - 0.5) * 70, 4 + Math.random() * 12, 0, 6.28); g.fill(); }
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false, fog: false, color: new THREE.Color(1.25, 1.25, 1.2) }));
  s.scale.setScalar(320);
  return s;
}

export class Rain {
  constructor(count = 3200) {
    this.n = count;
    const pos = new Float32Array(count * 6);
    this.geo = new THREE.BufferGeometry(); this.geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    this.mat = new THREE.LineBasicMaterial({ color: "#aebdca", transparent: true, opacity: 0, depthWrite: false });
    this.lines = new THREE.LineSegments(this.geo, this.mat); this.lines.frustumCulled = false;
    this.drops = Array.from({ length: count }, () => this.spawn({}, true));
  }
  spawn(d, init) {
    d.x = (Math.random() - 0.5) * 80; d.z = -4 - Math.random() * 70; d.y = init ? Math.random() * 40 - 10 : 30; d.v = 18 + Math.random() * 8;
    return d;
  }
  update(dt, origin) {
    const p = this.geo.attributes.position.array;
    for (let i = 0; i < this.n; i++) {
      const d = this.drops[i];
      d.y -= d.v * dt; d.x -= 4 * dt;
      if (d.y < -12) this.spawn(d);
      p.set([origin.x + d.x, origin.y + d.y, origin.z + d.z, origin.x + d.x + 0.25, origin.y + d.y + 1.3, origin.z + d.z], i * 6);
    }
    this.geo.attributes.position.needsUpdate = true;
  }
}

export class Gulls {
  constructor(n, glowTex) {
    this.group = new THREE.Group(); this.birds = [];
    const bodyMat = new THREE.MeshStandardMaterial({ color: "#e9ecee", roughness: 0.8 });
    const wingGeo = new THREE.BufferGeometry();
    wingGeo.setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0.12, 0, 0, -0.12, 0.62, 0.02, -0.05, 0.62, 0.02, -0.05, 1.0, 0.0, -0.18, 0.66, 0.0, 0.06], 3));
    wingGeo.setAttribute("color", new THREE.Float32BufferAttribute([0.85, 0.87, 0.9, 0.85, 0.87, 0.9, 0.7, 0.72, 0.75, 0.7, 0.72, 0.75, 0.12, 0.12, 0.13, 0.55, 0.57, 0.6], 3));
    wingGeo.setIndex([0, 1, 2, 0, 2, 5, 2, 3, 4, 5, 2, 4]); wingGeo.computeVertexNormals();
    const wingMat = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.8 });
    for (let i = 0; i < n; i++) {
      const b = new THREE.Group();
      const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.09, 0.32, 4, 8), bodyMat); body.rotation.x = Math.PI / 2; b.add(body);
      const wl = new THREE.Mesh(wingGeo, wingMat), wr = new THREE.Mesh(wingGeo, wingMat); wr.scale.x = -1;
      b.add(wl, wr); b.scale.setScalar(1.4);
      this.group.add(b);
      this.birds.push({ b, wl, wr, cx: (Math.random() - 0.5) * 160, cz: -80 - Math.random() * 160, r: 20 + Math.random() * 45, h: 18 + Math.random() * 26, ph: Math.random() * 6.28, sp: (0.12 + Math.random() * 0.1) * (Math.random() < 0.5 ? 1 : -1), fl: Math.random() * 10 });
    }
  }
  update(t) {
    for (const o of this.birds) {
      const a = o.ph + t * o.sp;
      o.b.position.set(o.cx + Math.cos(a) * o.r, o.h + Math.sin(t * 0.4 + o.ph) * 3, o.cz + Math.sin(a) * o.r);
      o.b.rotation.set(0, -a + (o.sp > 0 ? 0 : Math.PI), (o.sp > 0 ? -1 : 1) * 0.35);
      const flapping = Math.sin(t * 0.35 + o.fl) > -0.1;
      const ang = flapping ? Math.sin(t * 9 + o.fl) * 0.55 : 0.12;
      o.wl.rotation.z = ang; o.wr.rotation.z = -ang;
    }
  }
}

export function distantCoast() {
  // sol üfüqdə uzaq sahil (Abşeron) silueti + gecə şəhər işıqları
  const g = new THREE.Group();
  const pts = [], idx = [];
  const N = 160, R = 9200;
  for (let i = 0; i <= N; i++) {
    const a = -2.35 + (i / N) * 1.2; // sol tərəf
    const x = Math.sin(a) * R, z = -Math.cos(a) * R;
    const h = 40 + Math.abs(Math.sin(i * 0.21)) * 70 + Math.sin(i * 0.05) * 50 + Math.random() * 15;
    pts.push(x, -20, z, x, h, z);
  }
  for (let i = 0; i < N; i++) { const a = i * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
  const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3)); geo.setIndex(idx); geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({ color: "#5b6670", roughness: 1, side: THREE.DoubleSide });
  g.add(new THREE.Mesh(geo, mat));
  const n = 700, lp = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { const a = -2.2 + Math.random() * 0.75, r = R - 50; lp.set([Math.sin(a) * r, 2 + Math.random() ** 3 * 60, -Math.cos(a) * r], i * 3); }
  const lg = new THREE.BufferGeometry(); lg.setAttribute("position", new THREE.BufferAttribute(lp, 3));
  const lights = new THREE.Points(lg, new THREE.PointsMaterial({ color: new THREE.Color(2.4, 1.9, 1.2), size: 2.2, sizeAttenuation: false, transparent: true, opacity: 0, fog: false, depthWrite: false }));
  g.add(lights);
  g.userData = { mat, lights };
  return g;
}
