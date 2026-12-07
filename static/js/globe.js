// Nəzarət mərkəzi: kinematik 3D Yer kürəsi. Real vaxta görə gecə/gündüz sərhədi, şəhər işıqları, buludlar,
// atmosfer, marşrutlar, hərəkət edən yüklər, hava risk zonaları. Teksturlar: NASA Blue/Black Marble (ictimai mülkiyyət).
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { CSS2DObject, CSS2DRenderer } from "three/addons/renderers/CSS2DRenderer.js";
import { Line2 } from "three/addons/lines/Line2.js";
import { LineGeometry } from "three/addons/lines/LineGeometry.js";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { glowTexture } from "./ocean.js";

export const R = 100;
const D2R = Math.PI / 180;
const RISK = { high: "#ff4d5e", medium: "#ffb547", low: "#36e39a" };

export function ll2v(lon, lat, r = R) {
  const phi = (lon + 180) * D2R, th = (90 - lat) * D2R;
  return new THREE.Vector3(-r * Math.cos(phi) * Math.sin(th), r * Math.cos(th), r * Math.sin(phi) * Math.sin(th));
}

// Günəşin altındakı nöqtə (subsolar point): real UTC vaxtına görə
export function sunLonLat(date = new Date()) {
  const start = Date.UTC(date.getUTCFullYear(), 0, 0);
  const doy = (date.getTime() - start) / 864e5;
  const decl = -23.44 * Math.cos((2 * Math.PI / 365) * (doy + 10));
  const hours = date.getUTCHours() + date.getUTCMinutes() / 60;
  return [(12 - hours) * 15, decl];
}

// Böyük dairə üzrə sıxlaşdırma: uzun dəniz seqmentləri kürənin səthi ilə əyilsin
function densify(coords, stepDeg = 1.2) {
  const out = [];
  for (let i = 0; i < coords.length - 1; i++) {
    const a = ll2v(coords[i][0], coords[i][1], 1), b = ll2v(coords[i + 1][0], coords[i + 1][1], 1);
    const ang = a.angleTo(b), n = Math.max(1, Math.ceil(ang / D2R / stepDeg));
    for (let k = 0; k < n; k++) {
      const t = k / n;
      const s = Math.sin(ang) < 1e-6 ? a.clone().lerp(b, t) : a.clone().multiplyScalar(Math.sin((1 - t) * ang) / Math.sin(ang)).add(b.clone().multiplyScalar(Math.sin(t * ang) / Math.sin(ang)));
      out.push(s.normalize());
    }
  }
  const l = coords[coords.length - 1];
  out.push(ll2v(l[0], l[1], 1));
  return out;
}

const EARTH_VS = /* glsl */`
  varying vec2 vUv; varying vec3 vN; varying vec3 vW;
  void main() { vUv = uv; vN = normalize(mat3(modelMatrix) * normal); vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
const EARTH_FS = /* glsl */`
  uniform sampler2D dayMap; uniform sampler2D nightMap; uniform sampler2D waterMap; uniform vec3 sunDir; uniform float uLights;
  varying vec2 vUv; varying vec3 vN; varying vec3 vW;
  void main() {
    vec3 N = normalize(vN); vec3 V = normalize(cameraPosition - vW); vec3 L = normalize(sunDir);
    float ndl = dot(N, L);
    float day = smoothstep(-0.10, 0.22, ndl);
    vec3 dayC = texture2D(dayMap, vUv).rgb;
    vec3 nc = texture2D(nightMap, vUv).rgb;
    // NASA Black Marble: quru mavi (ay işığı), şəhərlər narıncı → "isti" piksellər = şəhər
    float city = smoothstep(0.010, 0.10, nc.r - nc.b);
    vec3 cityCol = vec3(1.0, 0.72, 0.38) * city * 2.6 * uLights;
    float water = texture2D(waterMap, vUv).r;
    vec3 H = normalize(L + V);
    float spec = pow(max(dot(N, H), 0.0), 70.0) * water * day;
    vec3 col = dayC * (0.035 + 1.15 * max(ndl, 0.0)) + vec3(1.0, 0.93, 0.8) * spec * 0.85;
    // gecə tərəfi: ay işığında quru/dəniz seçilir + şəhər işıqları
    vec3 moon = nc * 1.45 + dayC * vec3(0.012, 0.016, 0.03);
    col = mix(cityCol + moon, col, day);
    float fres = pow(1.0 - max(dot(N, V), 0.0), 2.6);
    col += vec3(0.22, 0.48, 1.0) * fres * (0.12 + 0.88 * smoothstep(-0.25, 0.5, ndl)) * 0.75;
    col += vec3(1.0, 0.42, 0.16) * smoothstep(0.22, 0.0, abs(ndl)) * 0.06;
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

// etiketlər üst-üstə düşəndə əsas dəhliz qovşaqları qalır
const HUB = new Set(["alat", "aktau", "poti", "istanbul", "constanta", "suez", "mumbai", "duisburg", "xian", "shanghai"]);

export class Globe {
  constructor(host, { onSelect } = {}) {
    this.host = host; this.onSelect = onSelect;
    this.ships = []; this.shipObjs = new Map(); this.routeLines = []; this.selected = null;
    this.layers = { routes: true, net: true, zones: true, labels: true };
    this.running = false; this.idleT = 0; this.clock = new THREE.Clock();
  }

  async init() {
    const host = this.host;
    const canvas = document.createElement("canvas"); canvas.className = "globe-canvas"; host.appendChild(canvas);
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping; this.renderer.toneMappingExposure = 1.05;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(34, 1, 1, 6000);
    this.labels = new CSS2DRenderer(); this.labels.domElement.className = "globe-labels"; host.appendChild(this.labels.domElement);
    const aniso = this.renderer.capabilities.getMaxAnisotropy();
    const load = (u, srgb = true) => new THREE.TextureLoader().loadAsync(u).then((t) => { if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = Math.min(aniso, 8); return t; });
    const [day, night, water, clouds, stars] = await Promise.all([
      load("/static/img/earth/earth-blue-marble.jpg"), load("/static/img/earth/earth-night.jpg"), load("/static/img/earth/earth-water.jpg", false),
      load("/static/img/earth/earth-clouds.jpg", false), load("/static/img/earth/night-sky.jpg")]);

    // ulduzlu fon
    const sky = new THREE.Mesh(new THREE.SphereGeometry(2600, 48, 24), new THREE.MeshBasicMaterial({ map: stars, side: THREE.BackSide, color: new THREE.Color(0.32, 0.34, 0.4), depthWrite: false }));
    this.scene.add(sky);

    this.sunDir = new THREE.Vector3(1, 0, 0);
    this.earthMat = new THREE.ShaderMaterial({ uniforms: { dayMap: { value: day }, nightMap: { value: night }, waterMap: { value: water }, sunDir: { value: this.sunDir }, uLights: { value: 1 } }, vertexShader: EARTH_VS, fragmentShader: EARTH_FS });
    this.earth = new THREE.Mesh(new THREE.SphereGeometry(R, 160, 96), this.earthMat);
    this.scene.add(this.earth);

    // buludlar: gündüz ağ, gecə tünd
    this.cloudMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { map: { value: clouds }, sunDir: { value: this.sunDir } },
      vertexShader: EARTH_VS,
      fragmentShader: /* glsl */`uniform sampler2D map; uniform vec3 sunDir; varying vec2 vUv; varying vec3 vN; varying vec3 vW;
        void main(){ float a = texture2D(map, vUv).r; float ndl = dot(normalize(vN), normalize(sunDir));
          float d = smoothstep(-0.08, 0.45, ndl);
          vec3 c = mix(vec3(0.06, 0.075, 0.11), vec3(1.08), d);
          // gecə buludları şəffafdır ki, şəhər işıqları görünsün
          gl_FragColor = vec4(c, smoothstep(0.08, 0.85, a) * mix(0.28, 0.82, d));
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }` });
    this.clouds = new THREE.Mesh(new THREE.SphereGeometry(R * 1.009, 120, 60), this.cloudMat);
    this.scene.add(this.clouds);

    // atmosfer işığı
    const atm = new THREE.ShaderMaterial({
      side: THREE.BackSide, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
      uniforms: { sunDir: { value: this.sunDir } },
      vertexShader: `varying vec3 vNV; varying vec3 vNW; void main(){ vNV = normalize(normalMatrix * normal); vNW = normalize(mat3(modelMatrix) * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `uniform vec3 sunDir; varying vec3 vNV; varying vec3 vNW;
        void main(){ float i = pow(clamp(0.72 - dot(vNV, vec3(0.0, 0.0, 1.0)), 0.0, 1.0), 3.2);
          float s = 0.3 + 0.7 * smoothstep(-0.45, 0.5, dot(vNW, normalize(sunDir)));
          gl_FragColor = vec4(vec3(0.22, 0.52, 1.0) * i * s * 1.5, 1.0); }` });
    this.atmo = new THREE.Mesh(new THREE.SphereGeometry(R * 1.13, 96, 48), atm);
    this.scene.add(this.atmo);

    this.netGroup = new THREE.Group(); this.routeGroup = new THREE.Group(); this.markGroup = new THREE.Group(); this.zoneGroup = new THREE.Group(); this.nodeGroup = new THREE.Group();
    this.scene.add(this.netGroup, this.routeGroup, this.zoneGroup, this.nodeGroup, this.markGroup);
    this.glow = glowTexture();

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    Object.assign(this.controls, { enableDamping: true, dampingFactor: 0.06, rotateSpeed: 0.45, zoomSpeed: 0.7, minDistance: 128, maxDistance: 620, enablePan: false, autoRotate: true, autoRotateSpeed: 0.18 });
    this.controls.addEventListener("start", () => { this.controls.autoRotate = false; this.idleT = 0; });
    this.camera.position.copy(ll2v(78, 18, 1150));
    this.controls.update();
    this.introDone = false;

    // post-processing: yumşaq bloom (marşrutlar və şəhər işıqları parlasın)
    const w = host.clientWidth || 1200, h = host.clientHeight || 800;
    this.composer = new EffectComposer(this.renderer, new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: 4 }));
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(w, h), 0.55, 0.6, 0.72);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    this.raycaster = new THREE.Raycaster(); this.pointer = new THREE.Vector2(9, 9);
    const el = this.renderer.domElement;
    el.addEventListener("pointermove", (e) => { const r = el.getBoundingClientRect(); this.pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1); this.hoverDirty = true; });
    el.addEventListener("pointerleave", () => { this.pointer.set(9, 9); this.hoverDirty = true; });
    el.addEventListener("click", () => { if (this.hover) this.onSelect?.(this.hover); });
    this.updateSun();
    setInterval(() => this.updateSun(), 60000);
    addEventListener("resize", () => this.resize());
    this.resize();
  }

  updateSun() { const [lon, lat] = sunLonLat(); this.sunDir.copy(ll2v(lon, lat, 1)).normalize(); }

  resize() {
    const w = this.host.clientWidth, h = this.host.clientHeight;
    if (!w || !h || !this.renderer) return;
    this.renderer.setSize(w, h, false); this.labels.setSize(w, h); this.composer.setSize(w, h);
    // kürəni HUD panellərinin arasındakı boş sahənin mərkəzinə sürüşdür (sağda siyahı, aşağıda lent var)
    const dx = Math.min(190, w * 0.13), dy = Math.min(46, h * 0.055);
    this.camera.aspect = (w + 2 * dx) / (h + 2 * dy);
    this.camera.setViewOffset(w + 2 * dx, h + 2 * dy, 2 * dx, 2 * dy, w, h);
    this.camera.updateProjectionMatrix();
    this.routeLines.forEach((l) => l.material.resolution.set(w, h));
    this.netLines?.forEach((l) => l.material.resolution.set(w, h));
  }

  line(points, color, width, opacity, r = R * 1.0035) {
    const pos = []; for (const p of points) pos.push(p.x * r, p.y * r, p.z * r);
    const g = new LineGeometry(); g.setPositions(pos);
    const m = new LineMaterial({ color, linewidth: width, transparent: true, opacity, depthWrite: false, worldUnits: false });
    m.resolution.set(this.host.clientWidth || 1200, this.host.clientHeight || 800);
    const l = new Line2(g, m); l.computeLineDistances(); return l;
  }

  setNetwork(edges) {
    this.netGroup.clear(); this.netLines = [];
    for (const f of edges.features) {
      const l = this.line(densify(f.geometry.coordinates, 2), f.properties.mode === "rail" ? "#7f9bb5" : "#3a9ed0", 1, 0.32, R * 1.0025);
      this.netGroup.add(l); this.netLines.push(l);
    }
  }

  setNodes(nodes) {
    this.nodeGroup.clear(); this.nodeLabels = [];
    const geo = new THREE.SphereGeometry(0.42, 12, 8);
    for (const n of nodes) {
      const port = n.kind === "port" || n.kind === "chokepoint";
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: port ? "#7fe9ff" : "#9fb3c8" }));
      m.position.copy(ll2v(n.lon, n.lat, R * 1.004)); if (!port) m.scale.setScalar(0.7);
      this.nodeGroup.add(m);
      if (port || n.kind === "border") {
        const d = document.createElement("div"); d.className = "gl-lbl" + (port ? " port" : ""); d.textContent = n.name;
        const o = new CSS2DObject(d); o.position.copy(ll2v(n.lon, n.lat, R * 1.012)); o.center.set(-0.08, 0.5);
        o.userData.dir = o.position.clone().normalize(); o.userData.pri = HUB.has(n.id) ? 2 : port ? 3 : 4;
        this.nodeGroup.add(o); this.nodeLabels.push(o);
      }
    }
  }

  setZones(zones) {
    this.zoneGroup.clear(); this.zoneMeshes = [];
    for (const z of zones) {
      if (z.level === "low") continue;
      const c = new THREE.Color(RISK[z.level]);
      const mat = new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
      const ring = new THREE.Mesh(new THREE.RingGeometry(2.2, 2.6, 64), mat);
      const p = ll2v(z.lon, z.lat, R * 1.006); ring.position.copy(p); ring.lookAt(p.clone().multiplyScalar(2));
      const disc = new THREE.Mesh(new THREE.CircleGeometry(2.4, 48), new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.12, blending: THREE.AdditiveBlending, depthWrite: false }));
      disc.position.copy(p); disc.lookAt(p.clone().multiplyScalar(2));
      ring.userData.base = 1 + z.severity * 1.4; disc.scale.setScalar(ring.userData.base * 1.2);
      this.zoneGroup.add(ring, disc); this.zoneMeshes.push(ring);
    }
  }

  setShips(ships) {
    this.ships = ships;
    this.routeGroup.clear(); this.routeLines = []; this.markGroup.clear(); this.shipObjs.clear();
    for (const s of ships) {
      const pts = densify(s.geometry, 1.2);
      const sel = s.id === this.selected;
      const route = this.line(pts, s.color, sel ? 3 : 1.6, sel ? 0.95 : 0.42);
      route.userData.id = s.id; this.routeGroup.add(route); this.routeLines.push(route);
      const col = new THREE.Color(RISK[s.risk_level] || "#38d6ff");
      const g = new THREE.Group();
      const core = new THREE.Mesh(new THREE.SphereGeometry(0.75, 16, 12), new THREE.MeshBasicMaterial({ color: col.clone().multiplyScalar(1.6) }));
      const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glow, color: col, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.9 }));
      halo.scale.setScalar(6.5);
      const hit = new THREE.Mesh(new THREE.SphereGeometry(2.6, 8, 6), new THREE.MeshBasicMaterial({ visible: false }));
      hit.userData.id = s.id;
      g.add(halo, core, hit);
      const d = document.createElement("div"); d.className = "gl-ship"; d.innerHTML = `<b>${s.id}</b><span>${Math.round(s.on_time_prob * 100)}%</span>`;
      const lbl = new CSS2DObject(d); lbl.center.set(-0.15, 1.1); g.add(lbl);
      g.userData = { id: s.id, halo, core, hit, lbl, el: d };
      this.markGroup.add(g); this.shipObjs.set(s.id, g);
    }
    this.applyLayers();
  }

  select(id) {
    this.selected = id;
    this.routeLines.forEach((l) => { const on = l.userData.id === id; l.material.linewidth = on ? 3.2 : 1.6; l.material.opacity = id ? (on ? 1 : 0.2) : 0.42; });
    this.shipObjs.forEach((g, k) => g.userData.el.classList.toggle("sel", k === id));
    this.controls.autoRotate = false; this.idleT = 0;
  }

  focus(lon, lat, dist = 205, dur = 1.8) {
    const from = this.camera.position.clone(), d0 = from.length();
    const a = from.clone().normalize(), b = ll2v(lon, lat, 1).normalize();
    const ang = a.angleTo(b), k = { t: 0 };
    gsap.killTweensOf(k);
    this.controls.autoRotate = false; this.idleT = 0;
    gsap.to(k, { t: 1, duration: dur, ease: "power2.inOut", onUpdate: () => {
      const t = k.t;
      const dir = ang < 1e-4 ? b.clone() : a.clone().multiplyScalar(Math.sin((1 - t) * ang) / Math.sin(ang)).add(b.clone().multiplyScalar(Math.sin(t * ang) / Math.sin(ang)));
      const arc = Math.sin(Math.PI * t) * Math.min(90, ang * 120);
      this.camera.position.copy(dir.normalize().multiplyScalar(d0 + (dist - d0) * t + arc));
      this.controls.update();
    } });
  }

  setLayer(name, on) { this.layers[name] = on; this.applyLayers(); }
  applyLayers() {
    this.routeGroup.visible = this.layers.routes; this.netGroup.visible = this.layers.net; this.zoneGroup.visible = this.layers.zones;
    this.nodeLabels?.forEach((o) => (o.visible = this.layers.labels));
  }

  // nəqliyyat vasitələrinin mövqeyi hər kadrda xaricdən verilir (2D xəritə ilə eyni zaman modeli)
  updatePositions(posFn) {
    for (const s of this.ships) {
      const g = this.shipObjs.get(s.id); if (!g) continue;
      const p = posFn(s);
      g.position.copy(ll2v(p.pos[0], p.pos[1], R * 1.008));
    }
  }

  intro() {
    if (this.introDone) return; this.introDone = true;
    this.focus(46, 31, 330, 3.2);
  }

  start() { if (this.running) return; this.running = true; setTimeout(() => this.intro(), 150); this.clock.getDelta(); const tick = () => { if (!this.running) return; this.frame(); requestAnimationFrame(tick); }; requestAnimationFrame(tick); }
  stop() { this.running = false; }

  frame() {
    const dt = Math.min(this.clock.getDelta(), 0.05), t = this.clock.elapsedTime;
    this.idleT += dt;
    if (!this.controls.autoRotate && this.idleT > 30 && !this.selected) this.controls.autoRotate = true;
    this.controls.update();
    this.clouds.rotation.y += dt * 0.004;
    const k = (t % 2.4) / 2.4;
    this.zoneMeshes?.forEach((m, i) => { const s = m.userData.base * (1 + ((k + i * 0.17) % 1) * 0.9); m.scale.setScalar(s); m.material.opacity = 0.55 * (1 - ((k + i * 0.17) % 1)); });
    const camDir = this.camera.position.clone().normalize();
    const far = this.camera.position.length() > 380;
    this.nodeLabels?.forEach((o) => { const vis = this.layers.labels && o.userData.dir.dot(camDir) > 0.28 && (!far || o.element.classList.contains("port")); o.userData.base = vis; o.element.style.opacity = vis && !o.userData.clutter ? 1 : 0; });
    const zk = THREE.MathUtils.clamp((this.camera.position.length() - R) / 230, 0.32, 1.6);
    this.shipObjs.forEach((g, id) => {
      const front = g.position.clone().normalize().dot(camDir) > 0.12;
      const sel = id === this.selected;
      g.userData.halo.scale.setScalar((sel ? 8 : 5.2) * zk * (1 + Math.sin(t * 3 + g.position.x) * 0.12));
      g.userData.core.scale.setScalar(zk * (sel ? 1.3 : 1)); g.userData.hit.scale.setScalar(Math.max(zk, 0.6));
      g.userData.base = front && (sel || !far);
      g.userData.el.style.opacity = g.userData.base && (sel || !g.userData.clutter) ? 1 : 0;
    });
    if (this.hoverDirty) {
      this.hoverDirty = false;
      this.raycaster.setFromCamera(this.pointer, this.camera);
      const hits = this.raycaster.intersectObjects([...this.shipObjs.values()].map((g) => g.userData.hit), false);
      const front = hits.find((h) => h.point.clone().normalize().dot(camDir) > 0);
      this.hover = front ? front.object.userData.id : null;
      this.renderer.domElement.style.cursor = this.hover ? "pointer" : "";
      this.shipObjs.forEach((g, id) => g.userData.el.classList.toggle("hov", id === this.hover));
    }
    this.composer.render();
    this.labels.render(this.scene, this.camera);
    if ((this.dcT = (this.dcT || 0) + dt) > 0.25) { this.dcT = 0; this.declutter(); }
  }

  // ekran fəzasında toqquşma: prioritet sırası ilə yerləşdir, üst-üstə düşəni gizlət
  declutter() {
    const items = [];
    this.shipObjs.forEach((g, id) => { if (g.userData.base) items.push({ u: g.userData, el: g.userData.el, pri: id === this.selected ? 0 : 1 }); });
    this.nodeLabels?.forEach((o) => { if (o.userData.base) items.push({ u: o.userData, el: o.element, pri: o.userData.pri }); });
    items.sort((a, b) => a.pri - b.pri);
    const placed = [], pad = 1;
    for (const it of items) {
      const r = it.el.getBoundingClientRect();
      if (!r.width) continue;
      const hit = placed.some((p) => r.left < p.right + pad && r.right > p.left - pad && r.top < p.bottom + pad && r.bottom > p.top - pad);
      it.u.clutter = hit;
      if (!hit) placed.push(r);
    }
  }
}
