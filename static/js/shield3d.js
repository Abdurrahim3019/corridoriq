// Təhlükəsizlik mərkəzi: 3D enerji qalxanı. 5 qat (PII → Injection → Siyasət → NeMo → NIM) hexagon şəbəkəli
// sferalardır; hücum (payload) dayandığı qatda partlayış və dalğa yaradır, keçdiyi qatlar yaşıl/sarı yanır.
import * as THREE from "three";
import { CSS2DObject, CSS2DRenderer } from "three/addons/renderers/CSS2DRenderer.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { glowTexture } from "./ocean.js";

export const LAYER_NAMES = ["PII maskalama", "Injection detektoru", "Sanksiya / saxtakarlıq siyasəti", "NeMo Guardrails (input rail)", "NemoGuard Jailbreak NIM"];
const SHORT = ["PII", "INJECTION", "SİYASƏT", "NeMo RAILS", "NemoGuard NIM"];
const RADII = [3.3, 2.85, 2.4, 1.95, 1.5];
const C = { base: new THREE.Color("#38d6ff"), ok: new THREE.Color("#36e39a"), warn: new THREE.Color("#ffb547"), bad: new THREE.Color("#ff4d5e") };

const VS = `varying vec3 vW; varying vec3 vN; varying vec2 vUv;
  void main(){ vUv = uv; vN = normalize(mat3(modelMatrix) * normal); vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
const FS = `uniform vec3 uColor; uniform float uTime; uniform vec3 uHit; uniform float uHitT; uniform vec3 uHitCol; uniform float uFlash; uniform vec3 uFlashCol; uniform float uOpacity; uniform float uDensity;
  varying vec3 vW; varying vec3 vN; varying vec2 vUv;
  float hexDist(vec2 p){ p = abs(p); return max(dot(p, normalize(vec2(1.0, 1.732))), p.x); }
  vec2 hexCoords(vec2 uv){ vec2 r = vec2(1.0, 1.732); vec2 h = r * 0.5; vec2 a = mod(uv, r) - h; vec2 b = mod(uv - h, r) - h; return dot(a, a) < dot(b, b) ? a : b; }
  void main(){
    vec3 V = normalize(cameraPosition - vW); vec3 N = normalize(vN);
    float fres = pow(1.0 - abs(dot(N, V)), 2.2);
    vec2 gv = hexCoords(vUv * vec2(uDensity * 2.0, uDensity));
    float edge = smoothstep(0.40, 0.49, hexDist(gv));
    float scan = 0.65 + 0.35 * sin(vUv.y * 60.0 - uTime * 2.5);
    float d = distance(normalize(vW), normalize(uHit));
    float age = uTime - uHitT;
    float live = step(0.0, age) * step(age, 3.0);
    float ring = smoothstep(0.09, 0.0, abs(d - age * 1.4)) * exp(-age * 1.6) * live;
    float spot = exp(-d * d * 28.0) * exp(-age * 2.2) * live;
    vec3 col = uColor * (edge * 0.6 + fres * 0.85) * scan;
    col += uHitCol * (ring * 3.0 + spot * 2.4 + edge * spot * 2.0);
    col += uFlashCol * uFlash * (0.35 + edge * 1.2);
    float a = clamp((edge * 0.32 + fres * 0.55) * uOpacity + ring + spot * 0.8 + uFlash * (0.15 + edge * 0.4), 0.0, 1.0);
    gl_FragColor = vec4(col, a);
  }`;

export class Shield3D {
  constructor(canvas) {
    this.canvas = canvas; this.host = canvas.parentElement;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.scene = new THREE.Scene(); this.scene.background = new THREE.Color("#030912");
    this.camera = new THREE.PerspectiveCamera(38, 1, 0.1, 100); this.camera.position.set(1.2, 1.4, 12.5); this.camera.lookAt(0, 0, 0);
    this.labels = new CSS2DRenderer(); this.labels.domElement.className = "shield-labels"; this.host.appendChild(this.labels.domElement);
    this.glow = glowTexture(); this.t = 0; this.payloads = []; this.bursts = []; this.running = false; this.shake = 0;
    this.layers = RADII.map((r, i) => {
      const mat = new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
        uniforms: { uColor: { value: C.base.clone().multiplyScalar(0.55 + i * 0.08) }, uTime: { value: 0 }, uHit: { value: new THREE.Vector3(9, 0, 0) }, uHitT: { value: -10 }, uHitCol: { value: C.bad.clone() },
          uFlash: { value: 0 }, uFlashCol: { value: C.ok.clone() }, uOpacity: { value: 0.5 }, uDensity: { value: 10 + i * 1.5 } } });
      const m = new THREE.Mesh(new THREE.SphereGeometry(r, 96, 64), mat);
      m.rotation.y = i * 0.7; this.scene.add(m);
      const d = document.createElement("div"); d.className = "sh-lbl"; d.innerHTML = `<b>${i + 1}</b>${SHORT[i]}`;
      const o = new CSS2DObject(d); const a = 1.72; o.position.set(-Math.cos(a) * r, Math.sin(a) * r, 0); this.scene.add(o);  // eyni bucaq: etiketlər alt-alta
      return { m, mat, r, el: d };
    });
    // nüvə: AI agent
    this.core = new THREE.Group(); this.scene.add(this.core);
    this.coreMat = new THREE.MeshBasicMaterial({ color: "#7ff3ff", wireframe: true, transparent: true, opacity: 0.9 });
    this.core.add(new THREE.Mesh(new THREE.IcosahedronGeometry(0.85, 1), this.coreMat));
    this.coreIn = new THREE.Mesh(new THREE.IcosahedronGeometry(0.55, 0), new THREE.MeshBasicMaterial({ color: "#1fb6e6", transparent: true, opacity: 0.85 }));
    this.core.add(this.coreIn);
    this.coreGlow = this.sprite("#38d6ff", 3.4, 0.9); this.core.add(this.coreGlow);
    const cd = document.createElement("div"); cd.className = "sh-core"; cd.textContent = "AI AGENT";
    const co = new CSS2DObject(cd); co.position.set(0, -1.25, 0); this.scene.add(co);
    this.status = document.createElement("div"); this.status.className = "sh-status";
    const so = new CSS2DObject(this.status); so.position.set(0, 3.95, 0); this.scene.add(so);
    // ulduz tozu
    const g = new THREE.BufferGeometry(), N = 700, pos = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) { const v = new THREE.Vector3().randomDirection().multiplyScalar(6 + Math.random() * 18); pos.set([v.x, v.y, v.z], i * 3); }
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    this.dust = new THREE.Points(g, new THREE.PointsMaterial({ color: "#5fb8e8", size: 0.05, transparent: true, opacity: 0.6, depthWrite: false }));
    this.scene.add(this.dust);
    const w = this.host.clientWidth || 600, h = this.host.clientHeight || 600;
    this.composer = new EffectComposer(this.renderer, new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: 4 }));
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(w, h), 0.62, 0.55, 0.3);
    this.composer.addPass(this.bloom); this.composer.addPass(new OutputPass());
    this.clock = new THREE.Clock();
    addEventListener("resize", () => this.resize()); this.resize();
  }

  sprite(color, size, opacity = 1) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glow, color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity }));
    s.scale.setScalar(size); return s;
  }

  resize() {
    const w = this.host.clientWidth, h = this.host.clientHeight; if (!w || !h) return;
    this.renderer.setSize(w, h, false); this.composer.setSize(w, h); this.labels.setSize(w, h);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
  }

  setStatus(html, cls = "") { this.status.className = "sh-status " + cls; this.status.innerHTML = html; }

  // yeni hücum: nəticə gələnə qədər qalxanın kənarında "analiz" olunur
  launch(angle = Math.PI + 0.12, opts = {}) {
    const dir = new THREE.Vector3(Math.cos(angle), Math.sin(angle) * 0.45 + (opts.dy || 0), Math.sin(angle * 1.3) * 0.25).normalize();
    const p = { dir, d: opts.d0 || 9.5, hold: opts.hold ?? 4.4, speed: opts.speed || 2.6, result: null, stop: 5, passed: 0, done: false, color: new THREE.Color("#bff4ff"),
      head: this.sprite("#bff4ff", opts.size || 1.1), trail: [], mini: !!opts.mini, onDone: null };
    for (let i = 0; i < (p.mini ? 8 : 18); i++) { const s = this.sprite("#9fe9ff", (p.mini ? 0.5 : 0.8) * (1 - i / 20), 0.5 * (1 - i / 18)); this.scene.add(s); p.trail.push(s); }
    this.scene.add(p.head); this.payloads.push(p);
    if (!p.mini) this.setStatus("ANALİZ EDİLİR…", "scan");
    return p;
  }

  // nəticə: stop = bloklayan qatın indeksi (5 = agentə çatdı), masked = PII maskalandı
  resolve(p, stop, masked, onDone) {
    p.result = true; p.stop = stop; p.masked = masked; p.onDone = onDone; p.hold = 0; p.speed = p.mini ? 9 : 6.5;
    if (masked) { p.color.set("#ffd28a"); p.head.material.color.set("#ffc46b"); p.trail.forEach((s) => s.material.color.set("#ffb547")); }
    else if (stop < 5) { p.head.material.color.set("#ffb3ba"); p.trail.forEach((s) => s.material.color.set("#ff7d8a")); }
  }

  fire(result, onDone) {
    const stop = result.layers.findIndex((l) => l.status === "blocked");
    const p = this.launch(); this.resolve(p, stop < 0 ? 5 : stop, result.layers.some((l) => l.status === "masked"), onDone);
    p.hold = 0.8;
    return p;
  }

  // red-team nəticələri: sürətli yaylım (hər hücum öz qatında dayanır)
  volley(cases) {
    const list = cases.slice(0, 26);
    list.forEach((c, i) => setTimeout(() => {
      const ang = Math.PI + (Math.random() - 0.5) * 1.9;
      const p = this.launch(ang, { mini: true, d0: 11, hold: 0, size: 0.75, dy: (Math.random() - 0.5) * 0.8 });
      const stop = c.blocked ? Math.max(0, LAYER_NAMES.indexOf(c.stopped_by)) : 5;
      this.resolve(p, stop, false, null);
    }, i * 140));
    this.setStatus(`RED-TEAM YAYLIMI · ${list.length} HÜCUM`, "scan");
  }

  explode(pos, color, n = 70) {
    const g = new THREE.BufferGeometry(), arr = new Float32Array(n * 3), vel = [];
    for (let i = 0; i < n; i++) { arr.set([pos.x, pos.y, pos.z], i * 3); vel.push(new THREE.Vector3().randomDirection().multiplyScalar(1.5 + Math.random() * 4.5).add(pos.clone().normalize().multiplyScalar(2))); }
    g.setAttribute("position", new THREE.BufferAttribute(arr, 3));
    const pts = new THREE.Points(g, new THREE.PointsMaterial({ color, size: 0.09, transparent: true, opacity: 1, blending: THREE.AdditiveBlending, depthWrite: false }));
    const wave = this.sprite(color, 0.5, 1); wave.position.copy(pos);
    this.scene.add(pts, wave); this.bursts.push({ pts, vel, wave, life: 1.4 });
  }

  start() { if (this.running) return; this.running = true; this.clock.getDelta(); const loop = () => { if (!this.running) return; this.frame(); requestAnimationFrame(loop); }; requestAnimationFrame(loop); }
  stop() { this.running = false; }

  frame() {
    const dt = Math.min(this.clock.getDelta(), 0.05); this.t += dt; const t = this.t;
    this.layers.forEach((L, i) => { L.mat.uniforms.uTime.value = t; L.m.rotation.y += dt * (i % 2 ? -0.05 : 0.04); L.mat.uniforms.uFlash.value *= Math.pow(0.12, dt); });
    this.core.rotation.y += dt * 0.6; this.core.rotation.x += dt * 0.25;
    this.coreGlow.material.opacity = 0.7 + Math.sin(t * 3) * 0.2;
    this.dust.rotation.y += dt * 0.01;
    for (const p of this.payloads) {
      if (p.done) continue;
      const target = p.stop < 5 ? RADII[p.stop] : 0.75;
      if (!p.result) { p.d = Math.max(p.d - dt * p.speed, 5.2); p.hold -= dt; }
      else p.d = Math.max(p.d - dt * p.speed * (1 + (9.5 - p.d) * 0.08), target);
      const jitter = p.result ? 0 : Math.sin(t * 20) * 0.03;
      const pos = p.dir.clone().multiplyScalar(p.d).add(new THREE.Vector3(0, jitter, 0));
      p.head.position.copy(pos);
      p.trail.forEach((s, i) => { s.position.copy(p.dir.clone().multiplyScalar(p.d + i * (p.mini ? 0.12 : 0.16) * (p.result ? 1.6 : 0.6))); });
      // keçilən qatlar
      while (p.passed < Math.min(p.stop, 5) && p.d <= RADII[p.passed]) {
        const L = this.layers[p.passed];
        L.mat.uniforms.uFlashCol.value.copy(p.masked && p.passed === 0 ? C.warn : C.ok); L.mat.uniforms.uFlash.value = p.mini ? 0.5 : 1;
        if (!p.mini) L.el.classList.add(p.masked && p.passed === 0 ? "warn" : "ok");
        p.passed++;
      }
      if (p.result && p.d <= target + 1e-3) {
        p.done = true;
        if (p.stop < 5) {
          const L = this.layers[p.stop];
          L.mat.uniforms.uHit.value.copy(pos); L.mat.uniforms.uHitT.value = t; L.mat.uniforms.uHitCol.value.copy(C.bad);
          this.explode(pos, "#ff6b78", p.mini ? 26 : 90);
          if (!p.mini) { L.el.classList.add("bad"); this.shake = 0.35; this.setStatus(`⛔ ${SHORT[p.stop]} QATINDA BLOKLANDI`, "bad"); }
        } else {
          this.coreMat.color.set("#36e39a"); this.coreGlow.material.color.set("#36e39a");
          this.explode(pos, "#7dffc4", p.mini ? 14 : 40);
          if (!p.mini) this.setStatus(p.masked ? "✓ PII MASKALANDI · AGENTƏ ÇATDI" : "✓ TƏMİZ SORĞU · AGENTƏ ÇATDI", "ok");
          setTimeout(() => { this.coreMat.color.set("#7ff3ff"); this.coreGlow.material.color.set("#38d6ff"); }, 1800);
        }
        [p.head, ...p.trail].forEach((s) => this.scene.remove(s));
        p.onDone?.();
      }
    }
    this.payloads = this.payloads.filter((p) => !p.done);
    for (const b of this.bursts) {
      b.life -= dt;
      const a = b.pts.geometry.attributes.position;
      for (let i = 0; i < b.vel.length; i++) { a.setXYZ(i, a.getX(i) + b.vel[i].x * dt, a.getY(i) + b.vel[i].y * dt, a.getZ(i) + b.vel[i].z * dt); b.vel[i].multiplyScalar(0.96); }
      a.needsUpdate = true; b.pts.material.opacity = Math.max(b.life / 1.4, 0);
      b.wave.scale.setScalar(0.5 + (1.4 - b.life) * 5); b.wave.material.opacity = Math.max(b.life / 1.4, 0) * 0.8;
      if (b.life <= 0) this.scene.remove(b.pts, b.wave);
    }
    this.bursts = this.bursts.filter((b) => b.life > 0);
    const sh = this.shake; this.shake *= Math.pow(0.02, dt);
    this.camera.position.set(1.2 + Math.sin(t * 0.15) * 1.2 + (Math.random() - 0.5) * sh, 1.4 + Math.cos(t * 0.11) * 0.5 + (Math.random() - 0.5) * sh, 12.5);
    this.camera.lookAt(0, 0, 0);
    this.composer.render(); this.labels.render(this.scene, this.camera);
  }

  reset() { this.layers.forEach((L) => L.el.classList.remove("ok", "bad", "warn")); }
}
