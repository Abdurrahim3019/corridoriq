// Holoqrafik əməliyyat masası: agentlər 3D kublar, aralarında data paketləri axır
import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { glowTexture } from "./ocean.js";

export const AGENTS = [
  { id: "dispatcher", name: "Dispetçer", role: "Supervisor · LangGraph", pos: [0, 0], color: "#ffd36b", size: 1.5 },
  { id: "route_planner", name: "Marşrut planlayıcısı", role: "Dəhliz qrafı", pos: [-6.2, -3.4], color: "#38d6ff" },
  { id: "weather_analyst", name: "Hava analitiki", role: "Open-Meteo · subgraph", pos: [-3.2, 4.6], color: "#4aa8ff" },
  { id: "risk_scout", name: "Risk kəşfiyyatçısı", role: "Xəbər · Ollama · subgraph", pos: [1.0, 5.4], color: "#a98bff" },
  { id: "cost_engineer", name: "Xərc mühəndisi", role: "Monte Carlo · 6000 ssenari", pos: [5.6, 2.2], color: "#2ee6c5" },
  { id: "compliance", name: "Uyğunluq", role: "Sanksiya · ikili təyinat", pos: [6.2, -3.6], color: "#ff8a5c" },
  { id: "committee", name: "Qərar komitəsi", role: "CrewAI · 4 direktor", pos: [1.8, -7.0], color: "#36e39a" },
];

export class HoloTable {
  constructor(canvas, labelsEl) {
    this.canvas = canvas; this.labelsEl = labelsEl;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2("#020810", 0.035);
    this.scene.background = new THREE.Color("#040b16");
    this.camera = new THREE.PerspectiveCamera(42, 1, 0.1, 200);
    // kino effekti: holoqramlar, data paketləri və kublar parlasın
    this.composer = new EffectComposer(this.renderer, new THREE.WebGLRenderTarget(800, 560, { type: THREE.HalfFloatType, samples: 4 }));
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(800, 560), 0.6, 0.5, 0.55);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.camera.position.set(0, 17, 14.5); this.camera.lookAt(0, 0, 0.3);
    this.glow = glowTexture();
    this.nodes = {}; this.packets = []; this.ripples = []; this.t = 0; this.running = false;
    this.buildTable(); this.buildNodes(); this.buildEdges(); this.buildDust();
    this.scene.add(new THREE.AmbientLight("#3a6a8a", 0.6));
    const p = new THREE.PointLight("#38d6ff", 40, 30); p.position.set(0, 8, 0); this.scene.add(p);
    this.resize(); addEventListener("resize", () => this.resize());
    canvas.parentElement.addEventListener("mousemove", (e) => {
      const r = canvas.getBoundingClientRect(); this.mx = (e.clientX - r.left) / r.width - 0.5; this.my = (e.clientY - r.top) / r.height - 0.5;
    });
    this.mx = 0; this.my = 0;
  }

  buildTable() {
    const geo = new THREE.CircleGeometry(10.5, 96); geo.rotateX(-Math.PI / 2);
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { uTime: { value: 0 } },
      vertexShader: `varying vec2 vP; void main(){ vP = position.xz; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0);} `,
      fragmentShader: `uniform float uTime; varying vec2 vP;
        float line(float v, float w){ float f = abs(fract(v) - 0.5); return smoothstep(w, 0.0, 0.5 - f); }
        void main(){
          float r = length(vP);
          float grid = max(line(vP.x*1.0, 0.03), line(vP.y*1.0, 0.03)) * 0.35;
          float fine = max(line(vP.x*4.0, 0.06), line(vP.y*4.0, 0.06)) * 0.08;
          float rings = smoothstep(0.06, 0.0, abs(fract(r*0.5 - uTime*0.08) - 0.5) - 0.44) * 0.25;
          float edge = smoothstep(10.5, 10.1, r) * smoothstep(9.6, 10.2, r);
          float fade = smoothstep(10.6, 3.0, r);
          float a = (grid + fine + rings) * fade + edge * 0.9;
          vec3 col = mix(vec3(0.13,0.55,0.8), vec3(0.6,0.95,1.0), edge);
          gl_FragColor = vec4(col, a * 0.85 + 0.12 * fade);
        }`,
    });
    this.table = new THREE.Mesh(geo, mat); this.scene.add(this.table);
    const base = new THREE.Mesh(new THREE.CylinderGeometry(10.7, 11.2, 0.6, 96), new THREE.MeshStandardMaterial({ color: "#071420", roughness: 0.5, metalness: 0.6 }));
    base.position.y = -0.32; this.scene.add(base);
    // kəşfiyyat subgraph sərhədi
    const ring = new THREE.Mesh(new THREE.RingGeometry(3.3, 3.38, 64), new THREE.MeshBasicMaterial({ color: "#a98bff", transparent: true, opacity: 0.5, side: THREE.DoubleSide }));
    ring.rotation.x = -Math.PI / 2; ring.position.set(-1.1, 0.02, 5.0); ring.scale.set(1.25, 0.72, 1); this.scene.add(ring);
    this.subRing = ring;
  }

  buildNodes() {
    for (const a of AGENTS) {
      const g = new THREE.Group(); const s = a.size || 1;
      g.position.set(a.pos[0], 0, a.pos[1]);
      const col = new THREE.Color(a.color);
      const cube = new THREE.Mesh(new THREE.BoxGeometry(0.9 * s, 0.9 * s, 0.9 * s), new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: 0.25, roughness: 0.25, metalness: 0.6, transparent: true, opacity: 0.92 }));
      cube.position.y = 1.6 * s;
      const wire = new THREE.Mesh(new THREE.BoxGeometry(1.3 * s, 1.3 * s, 1.3 * s), new THREE.MeshBasicMaterial({ color: col, wireframe: true, transparent: true, opacity: 0.35 }));
      wire.position.copy(cube.position);
      const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.35 * s, 0.6 * s, 1.6 * s, 24, 1, true), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.12, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, depthWrite: false }));
      beam.position.y = 0.8 * s;
      const pad = new THREE.Mesh(new THREE.RingGeometry(0.7 * s, 0.85 * s, 48), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.6, side: THREE.DoubleSide }));
      pad.rotation.x = -Math.PI / 2; pad.position.y = 0.03;
      const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glow, color: col, transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false }));
      halo.scale.setScalar(3.2 * s); halo.position.copy(cube.position);
      g.add(cube, wire, beam, pad, halo);
      this.scene.add(g);
      const label = document.createElement("div");
      label.className = "holo-label";
      label.innerHTML = `<b>${a.name}</b><span>${a.role}</span><br><span class="st">GÖZLƏMƏDƏ</span>`;
      this.labelsEl.appendChild(label);
      this.nodes[a.id] = { ...a, g, cube, wire, beam, pad, halo, col, label, state: "idle", energy: 0 };
    }
  }

  buildEdges() {
    this.curves = {};
    const mk = (a, b, color, op = 0.38) => {
      const A = this.nodes[a].g.position, B = this.nodes[b].g.position;
      const mid = A.clone().add(B).multiplyScalar(0.5); mid.y = 1.6 + A.distanceTo(B) * 0.12;
      const curve = new THREE.QuadraticBezierCurve3(A.clone().setY(0.1), mid, B.clone().setY(0.1));
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(curve.getPoints(48)), new THREE.LineBasicMaterial({ color, transparent: true, opacity: op, blending: THREE.AdditiveBlending }));
      this.scene.add(line);
      this.curves[`${a}>${b}`] = { curve, line };
      this.curves[`${b}>${a}`] = { curve: new THREE.QuadraticBezierCurve3(curve.v2, curve.v1, curve.v0), line };
    };
    for (const a of AGENTS.slice(1)) mk("dispatcher", a.id, "#38d6ff", 0.3);
    mk("route_planner", "weather_analyst", "#7f9cff"); mk("route_planner", "risk_scout", "#7f9cff");
    mk("weather_analyst", "cost_engineer", "#2ee6c5"); mk("risk_scout", "cost_engineer", "#2ee6c5");
    mk("cost_engineer", "compliance", "#ff8a5c"); mk("compliance", "committee", "#36e39a");
  }

  buildDust() {
    const n = 500, pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { const r = Math.random() * 10, a = Math.random() * 6.28; pos.set([Math.cos(a) * r, Math.random() * 6, Math.sin(a) * r], i * 3); }
    const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    this.dust = new THREE.Points(geo, new THREE.PointsMaterial({ color: "#7fdcff", size: 0.05, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.scene.add(this.dust);
  }

  resize() {
    const r = this.canvas.parentElement.getBoundingClientRect();
    if (!r.width) return;
    this.renderer.setSize(r.width, r.height, false); this.camera.aspect = r.width / r.height; this.camera.updateProjectionMatrix();
    this.composer?.setSize(r.width, r.height);
  }

  setState(id, state) {
    const n = this.nodes[id]; if (!n) return;
    n.state = state;
    n.label.classList.toggle("active", state === "active");
    n.label.classList.toggle("done", state === "done");
    n.label.querySelector(".st").textContent = { idle: "GÖZLƏMƏDƏ", active: "İŞLƏYİR…", done: "TAMAMLANDI ✓", alert: "⛔ TƏHLÜKƏSİZLİK" }[state];
    if (state === "active") { n.energy = 1; this.ripple(id); }
    if (state === "done") { n.cube.material.color.set("#36e39a"); n.cube.material.emissive.set("#36e39a"); }
    if (state === "idle") { n.cube.material.color.copy(n.col); n.cube.material.emissive.copy(n.col); n.energy = 0; }
  }

  alert(id) {
    const n = this.nodes[id]; if (!n) return;
    n.cube.material.emissive.set("#ff2a3a"); n.alertT = 1.2; this.ripple(id, "#ff4d5e");
  }

  ripple(id, color) {
    const n = this.nodes[id];
    const m = new THREE.Mesh(new THREE.RingGeometry(0.9, 1.0, 64), new THREE.MeshBasicMaterial({ color: color || n.col, transparent: true, opacity: 0.8, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false }));
    m.rotation.x = -Math.PI / 2; m.position.copy(n.g.position).setY(0.05);
    this.scene.add(m); this.ripples.push({ m, t: 0 });
  }

  packet(from, to, color = "#bff6ff", count = 3) {
    const c = this.curves[`${from}>${to}`]; if (!c) return;
    c.line.material.opacity = 0.9;
    setTimeout(() => (c.line.material.opacity = 0.25), 900);
    for (let i = 0; i < count; i++) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glow, color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
      s.scale.setScalar(0.55); this.scene.add(s);
      this.packets.push({ s, curve: c.curve, t: -i * 0.12, speed: 0.9 + Math.random() * 0.3 });
    }
  }

  reset() { for (const id in this.nodes) this.setState(id, "idle"); }

  start() { if (!this.running) { this.running = true; this.last = performance.now(); requestAnimationFrame((t) => this.loop(t)); } }
  stop() { this.running = false; }

  loop(now) {
    if (!this.running) return;
    const dt = Math.min((now - this.last) / 1000, 0.05); this.last = now; this.t += dt;
    this.table.material.uniforms.uTime.value = this.t;
    this.camera.position.x = Math.sin(this.t * 0.07) * 1.5 + this.mx * 3;
    this.camera.position.y = 17 - this.my * 2;
    this.camera.lookAt(0, 0, 0.3);
    for (const n of Object.values(this.nodes)) {
      const active = n.state === "active";
      n.energy += ((active ? 1 : n.state === "done" ? 0.35 : 0.12) - n.energy) * dt * 3;
      const s = n.size || 1;
      n.cube.rotation.y += dt * (0.3 + n.energy * 2.4); n.cube.rotation.x += dt * (0.1 + n.energy * 0.8);
      n.wire.rotation.y -= dt * (0.2 + n.energy * 1.2);
      n.cube.position.y = 1.6 * s + Math.sin(this.t * 1.5 + n.pos[0]) * 0.08 + n.energy * 0.25;
      n.wire.position.y = n.halo.position.y = n.cube.position.y;
      n.cube.material.emissiveIntensity = 0.25 + n.energy * 1.6 + (active ? Math.sin(this.t * 10) * 0.3 : 0);
      n.beam.material.opacity = 0.06 + n.energy * 0.3;
      n.halo.material.opacity = 0.2 + n.energy * 0.6;
      n.wire.scale.setScalar(1 + n.energy * 0.15 + (active ? Math.sin(this.t * 8) * 0.05 : 0));
      if (n.alertT > 0) { n.alertT -= dt; if (n.alertT <= 0) { n.cube.material.emissive.copy(n.state === "done" ? new THREE.Color("#36e39a") : n.col); } }
      // etiketin ekran mövqeyi
      const v = n.g.position.clone(); v.y = n.cube.position.y + 1.1 * s;
      v.project(this.camera);
      const r = this.canvas.getBoundingClientRect();
      n.label.style.left = ((v.x + 1) / 2) * r.width + "px"; n.label.style.top = ((1 - v.y) / 2) * r.height + "px";
    }
    for (let i = this.packets.length - 1; i >= 0; i--) {
      const p = this.packets[i]; p.t += dt * p.speed;
      if (p.t < 0) { p.s.visible = false; continue; }
      p.s.visible = true;
      if (p.t >= 1) { this.scene.remove(p.s); this.packets.splice(i, 1); continue; }
      p.s.position.copy(p.curve.getPoint(p.t));
      p.s.scale.setScalar(0.35 + Math.sin(p.t * Math.PI) * 0.4);
    }
    for (let i = this.ripples.length - 1; i >= 0; i--) {
      const r = this.ripples[i]; r.t += dt;
      r.m.scale.setScalar(1 + r.t * 4); r.m.material.opacity = Math.max(0, 0.8 - r.t * 0.7);
      if (r.t > 1.2) { this.scene.remove(r.m); this.ripples.splice(i, 1); }
    }
    const dp = this.dust.geometry.attributes.position;
    for (let i = 0; i < dp.count; i++) { let y = dp.getY(i) + dt * 0.25; if (y > 6) y = 0; dp.setY(i, y); }
    dp.needsUpdate = true;
    this.composer.render();
    requestAnimationFrame((t) => this.loop(t));
  }
}
