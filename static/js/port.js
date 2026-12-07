// Ələt limanı: rəqəmsal əkiz. STS kranları gəmidən konteyner boşaldır, terminal traktorları meydançaya daşıyır,
// RTG kranı yığır, bərə yanalır, qatar Bakı–Tbilisi–Qars xətti ilə yola düşür. Hər proses addımı ekranda izah olunur.
import * as THREE from "three";
import { Sky } from "three/addons/Sky.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { CSS2DObject, CSS2DRenderer } from "three/addons/renderers/CSS2DRenderer.js";
import { api, fmt, navigate } from "./app.js";
import { Ocean } from "./ocean2.js";
import { buildShip, containerMaterials } from "./ship3d.js";
import { createComposer } from "./fx.js";
import { glowTexture } from "./ocean.js";

const CONT = { L: 12.19, H: 2.59, W: 2.44 };
const DECK = 2.5;                 // terminal səthinin hündürlüyü
const SHIP = { L: 220, B: 27, x: -40, accom: -0.36 };
// STS kranları gəminin konteyner bay-larının üstündə dayanır (bay addımı 13.1 m)
const CRANES = [1, 6, 11].map((k) => SHIP.x + SHIP.L * SHIP.accom + 14 + 13.1 * k);
const P = 22;                     // kran dövrü (s)
const LOOP = 2 * P - 3;           // traktorun gediş-gəliş müddəti
const STEPS = [
  { k: "ship", t: "Bərə yanalır", d: "Aktaudan gələn bərə Ələt limanına yan alır" },
  { k: "crane", t: "Kran boşaldır", d: "STS kranı konteyneri gəmidən götürüb traktora qoyur" },
  { k: "yard", t: "Meydançaya daşınır", d: "Traktor konteyneri meydançaya aparır, RTG kranı yığır" },
  { k: "train", t: "Qatar yola düşür", d: "Konteynerlər Bakı–Tbilisi–Qars xətti ilə Avropaya gedir" },
];

let renderer, scene, camera, controls, sky, skyScene, sun, hemi, ocean, composer, pmrem, envRT, labels, clock;
let running = false, t = 0, mode = "day", ship, ferry, cranes = [], trucks = [], rtgs = [], train, train2, lamps = [], glow, aniso = 8;
let teu = 0, lastMoves = 0, stepI = 0, stepT = 0, labelObjs = {}, data = { ships: [], wx: null };
const mats = {};

// ------------------------------------------------------------------ köməkçilər
const lerp = (a, b, k) => a + (b - a) * k;
const ease = (k) => (k <= 0 ? 0 : k >= 1 ? 1 : k * k * (3 - 2 * k));
const seg = (x, a, b) => ease((x - a) / (b - a));
function box(w, h, d, mat, cast = true) { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.castShadow = cast; m.receiveShadow = true; return m; }
function beam(a, b, th, mat) {
  const dir = new THREE.Vector3().subVectors(b, a), len = dir.length();
  const m = box(th, len, th, mat); m.position.copy(a).add(b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize()); return m;
}
function canvasTex(w, h, draw, repeat = [1, 1]) {
  const c = document.createElement("canvas"); c.width = w; c.height = h; draw(c.getContext("2d"), w, h);
  const tx = new THREE.CanvasTexture(c); tx.colorSpace = THREE.SRGBColorSpace; tx.anisotropy = aniso;
  tx.wrapS = tx.wrapT = THREE.RepeatWrapping; tx.repeat.set(...repeat); return tx;
}
function noise(g, w, h, n, a) { for (let i = 0; i < n; i++) { g.fillStyle = `rgba(${Math.random() < 0.5 ? "0,0,0" : "255,255,255"},${Math.random() * a})`; g.fillRect(Math.random() * w, Math.random() * h, 1 + Math.random() * 3, 1 + Math.random() * 3); } }
function sprite(color, size, opacity = 1) {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity }));
  s.scale.setScalar(size); return s;
}
function containerMesh(v = Math.floor(Math.random() * 6)) {
  const cm = containerMaterials(aniso);
  const m = new THREE.Mesh(new THREE.BoxGeometry(CONT.L, CONT.H, CONT.W), cm[v % cm.length]); m.castShadow = true; m.receiveShadow = true; return m;
}
function polyLen(pts) { let L = 0; for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); return L; }
function polyAt(pts, k) {
  const L = polyLen(pts); let d = Math.max(0, Math.min(1, k)) * L;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (d <= l || i === pts.length - 1) { const f = l ? Math.min(d / l, 1) : 0; return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]; }
    d -= l;
  }
  return pts[pts.length - 1];
}

// ------------------------------------------------------------------ səhnə
export async function init() {
  const canvas = document.getElementById("port-canvas");
  renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  aniso = Math.min(renderer.capabilities.getMaxAnisotropy(), 8);
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(42, 1, 0.5, 30000);
  glow = glowTexture();
  labels = new CSS2DRenderer(); labels.domElement.className = "port-labels"; document.getElementById("page-port").appendChild(labels.domElement);

  sky = new Sky(); sky.scale.setScalar(25000); scene.add(sky);
  sky.material.uniforms.skyGain = { value: 1 };
  sky.material.fragmentShader = sky.material.fragmentShader.replace("uniform vec3 up;", "uniform vec3 up;\nuniform float skyGain;").replace("gl_FragColor = vec4( retColor, 1.0 );", "gl_FragColor = vec4( retColor * skyGain, 1.0 );");
  skyScene = new THREE.Scene(); const sc = new THREE.Mesh(sky.geometry, sky.material); sc.scale.setScalar(25000); skyScene.add(sc);
  pmrem = new THREE.PMREMGenerator(renderer);
  scene.fog = new THREE.Fog("#b9c8d4", 1400, 9000);
  sun = new THREE.DirectionalLight("#fff", 3); sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048); Object.assign(sun.shadow.camera, { left: -330, right: 330, top: 330, bottom: -330, near: 10, far: 1600 });
  sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.4;
  scene.add(sun, sun.target); sun.target.position.set(-40, 0, 80);
  hemi = new THREE.HemisphereLight("#cfe3f5", "#5a5040", 1.1); scene.add(hemi);

  const normals = await new THREE.TextureLoader().loadAsync("/static/img/waternormals.jpg");
  normals.wrapS = normals.wrapT = THREE.RepeatWrapping; normals.anisotropy = aniso;
  ocean = new Ocean(normals, { textureSize: 1024 }); scene.add(ocean);
  ocean.uniforms.uAmp.value = 0.16; ocean.uniforms.foamAmount.value = 0.2;

  buildLand();
  buildYard();
  CRANES.forEach((cx, i) => cranes.push(buildCrane(cx, i)));
  CRANES.forEach((cx, i) => { rtgs.push(buildRTG(cx)); trucks.push(buildTruck(i * 2), buildTruck(i * 2 + 1)); });
  ship = buildShip({ L: SHIP.L, B: SHIP.B, D: 15, T: 8, hullColor: "#203546", funnelColor: "#1f8fb8", seed: 21, maxAniso: aniso, glow, accomX: SHIP.accom });
  ship.position.set(SHIP.x, 0, -17.5); scene.add(ship);
  ship.updateMatrixWorld(true);
  const stacks = ship.children.find((c) => c.isGroup && c.children.some((m) => m.isInstancedMesh)) || ship;
  ship.userData.top = new THREE.Box3().setFromObject(stacks).max.y;
  ship.userData.stacks = stacks;
  cranes.forEach((c) => addPickSlots(c));
  ferry = buildShip({ L: 150, B: 22, D: 13, T: 7, hullColor: "#2c2f36", funnelColor: "#e4e4e4", seed: 7, maxAniso: aniso, glow, accomX: 0.3 });
  ferry.rotation.order = "YXZ"; scene.add(ferry);
  train = buildTrain(16, 241); train2 = buildTrain(11, 249, true);
  buildMasts(); buildBackground();
  buildLabels();

  const w = canvas.clientWidth || 1200, h = canvas.clientHeight || 800;
  const fx = createComposer(renderer, scene, camera, w, h); composer = fx;
  fx.grade.uniforms.uGrain.value = 0.02; fx.grade.uniforms.uVignette.value = 0.26;
  controls = new OrbitControls(camera, renderer.domElement);
  Object.assign(controls, { enableDamping: true, dampingFactor: 0.06, maxPolarAngle: 1.42, minDistance: 60, maxDistance: 1600, autoRotate: true, autoRotateSpeed: 0.22 });
  controls.addEventListener("start", () => (controls.autoRotate = false));
  camera.position.set(300, 150, -330); controls.target.set(-40, 6, 60); controls.update();
  addEventListener("resize", resize); resize();
  clock = new THREE.Clock();
  setupUI();
  teu = baseTEU();
  applyMode("day");
  await refresh();
  document.getElementById("port-loading")?.remove();
  gsap.from("#port-card", { x: -30, opacity: 0, duration: 0.8, ease: "power3.out" });
  gsap.from("#port-kpis > *", { y: -14, opacity: 0, stagger: 0.08, duration: 0.6, delay: 0.2 });
}

export function show() { resize(); if (!running) { running = true; clock?.getDelta(); requestAnimationFrame(loop); } }
export function hide() { running = false; }

export async function refresh() {
  try {
    const [ships, wx] = await Promise.all([api("/api/shipments"), api("/api/weather")]);
    data = { ships, wx };
  } catch { /* oflayn */ }
  renderSide();
}

function resize() {
  const c = document.getElementById("port-canvas"); if (!c || !renderer) return;
  const w = c.clientWidth, h = c.clientHeight; if (!w || !h) return;
  renderer.setSize(w, h, false); composer.composer.setSize(w, h); labels.setSize(w, h);
  camera.aspect = w / h; camera.updateProjectionMatrix();
}

// ------------------------------------------------------------------ quru hissə, körpü, meydança
function buildLand() {
  const ground = canvasTex(1024, 1024, (g, w, h) => {
    g.fillStyle = "#8d8a80"; g.fillRect(0, 0, w, h); noise(g, w, h, 26000, 0.08);
    for (let i = 0; i < 40; i++) { g.fillStyle = `rgba(60,55,45,${Math.random() * 0.08})`; g.beginPath(); g.arc(Math.random() * w, Math.random() * h, 20 + Math.random() * 80, 0, 6.28); g.fill(); }
  }, [10, 6]);
  mats.land = new THREE.MeshStandardMaterial({ map: ground, roughness: 0.95, color: "#cfc6b4" });
  const land = box(3200, 9, 1500, mats.land, false); land.position.set(0, DECK - 4.5, 750); scene.add(land);
  // terminal asfaltı: zolaq və yığın xətləri
  const apron = canvasTex(2048, 1024, (g, w, h) => {
    g.fillStyle = "#56585a"; g.fillRect(0, 0, w, h); noise(g, w, h, 60000, 0.07);
    const X = (x) => ((x + 300) / 600) * w, Z = (z) => (z / 300) * h;
    g.strokeStyle = "rgba(246,196,46,.9)"; g.lineWidth = 4; g.setLineDash([]);
    for (const z of [8, 36, 46, 72, 104]) { g.beginPath(); g.moveTo(0, Z(z)); g.lineTo(w, Z(z)); g.stroke(); }
    g.strokeStyle = "rgba(255,255,255,.55)"; g.lineWidth = 2; g.setLineDash([26, 22]);
    for (const z of [14, 20, 62]) { g.beginPath(); g.moveTo(0, Z(z)); g.lineTo(w, Z(z)); g.stroke(); }
    g.setLineDash([]); g.strokeStyle = "rgba(255,255,255,.28)"; g.lineWidth = 1.5;
    for (let x = -260; x < 260; x += 13) { g.beginPath(); g.moveTo(X(x), Z(84)); g.lineTo(X(x), Z(100)); g.stroke(); g.beginPath(); g.moveTo(X(x), Z(120)); g.lineTo(X(x), Z(136)); g.stroke(); g.beginPath(); g.moveTo(X(x), Z(156)); g.lineTo(X(x), Z(172)); g.stroke(); }
    g.fillStyle = "rgba(255,255,255,.75)"; g.font = "bold 22px sans-serif";
    for (const [i, x] of CRANES.entries()) g.fillText(`STS-${i + 1}`, X(x) - 24, Z(28));
  });
  const ap = new THREE.Mesh(new THREE.PlaneGeometry(600, 300), new THREE.MeshStandardMaterial({ map: apron, roughness: 0.9 }));
  ap.rotation.x = -Math.PI / 2; ap.position.set(0, DECK + 0.02, 150); ap.receiveShadow = true; scene.add(ap);
  // körpü divarı, sarı haşiyə, fenderlər, pollardlar
  const quay = new THREE.MeshStandardMaterial({ color: "#5e5f5c", roughness: 0.9 });
  const wall = box(3200, 9.2, 1.2, quay, false); wall.position.set(0, DECK - 4.6, 0.4); scene.add(wall);
  const curb = box(900, 0.35, 0.5, new THREE.MeshStandardMaterial({ color: "#e3b21f", roughness: 0.7 }), false); curb.position.set(-120, DECK + 0.18, 0.5); scene.add(curb);
  const rub = new THREE.MeshStandardMaterial({ color: "#111214", roughness: 0.95 });
  const fend = new THREE.InstancedMesh(new THREE.BoxGeometry(2.2, 5.5, 1.6), rub, 40); const m4 = new THREE.Matrix4();
  for (let i = 0; i < 40; i++) { m4.makeTranslation(-540 + i * 24, DECK - 3, -0.6); fend.setMatrixAt(i, m4); } scene.add(fend);
  const boll = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.35, 0.45, 0.9, 10), new THREE.MeshStandardMaterial({ color: "#2b2d30", metalness: 0.5, roughness: 0.6 }), 40);
  for (let i = 0; i < 40; i++) { m4.makeTranslation(-528 + i * 24, DECK + 0.45, 1.4); boll.setMatrixAt(i, m4); } scene.add(boll);
  // kran relsləri
  const railM = new THREE.MeshStandardMaterial({ color: "#3d4247", metalness: 0.7, roughness: 0.4 });
  for (const z of [4, 34]) { const r = box(900, 0.25, 0.4, railM, false); r.position.set(-120, DECK + 0.12, z); scene.add(r); }
  // dəmir yolu xətləri
  const sleeper = new THREE.MeshStandardMaterial({ color: "#4a3f36", roughness: 0.95 });
  for (const z of [241, 249]) {
    for (const dz of [-0.75, 0.75]) { const r = box(3200, 0.22, 0.16, railM, false); r.position.set(0, DECK + 0.45, z + dz); scene.add(r); }
    const sl = new THREE.InstancedMesh(new THREE.BoxGeometry(0.3, 0.2, 2.6), sleeper, 1000);
    for (let i = 0; i < 1000; i++) { m4.makeTranslation(-1600 + i * 3.2, DECK + 0.22, z); sl.setMatrixAt(i, m4); } scene.add(sl);
    const ballast = box(3200, 0.3, 4.2, new THREE.MeshStandardMaterial({ color: "#6b655c", roughness: 1 }), false); ballast.position.set(0, DECK + 0.1, z); scene.add(ballast);
  }
}

function buildYard() {
  const cm = containerMaterials(aniso);
  const slots = cm.map(() => []);
  const r = mulberry(5);
  const addBlock = (z0, x0, x1, maxT, skipX) => {
    for (let x = x0; x <= x1; x += 13) {
      if (skipX?.some((s) => Math.abs(s - x) < 7)) continue;
      for (let row = 0; row < 6; row++) {
        const hgt = Math.floor(r() * (maxT + 1));
        for (let tier = 0; tier < hgt; tier++) slots[Math.floor(r() * cm.length)].push([x, DECK + CONT.H / 2 + tier * (CONT.H + 0.02), z0 + 1.3 + row * (CONT.W + 0.15)]);
      }
    }
  };
  addBlock(85, -250, 250, 3, CRANES);
  addBlock(121, -250, 250, 4);
  addBlock(157, -250, 250, 4);
  addBlock(193, -170, 170, 3);
  const geo = new THREE.BoxGeometry(CONT.L, CONT.H, CONT.W);
  const m4 = new THREE.Matrix4(), c = new THREE.Color();
  slots.forEach((list, v) => {
    if (!list.length) return;
    const im = new THREE.InstancedMesh(geo, cm[v], list.length);
    list.forEach(([x, y, z], i) => { m4.makeTranslation(x, y, z); im.setMatrixAt(i, m4); im.setColorAt(i, c.setScalar(0.86 + r() * 0.2)); });
    im.castShadow = true; im.receiveShadow = true; scene.add(im);
  });
}
function mulberry(a) { return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// ------------------------------------------------------------------ STS kranı
function buildCrane(cx, idx) {
  const g = new THREE.Group(); g.position.x = cx; scene.add(g);
  const steel = mats.crane || (mats.crane = new THREE.MeshStandardMaterial({ color: "#c4512c", roughness: 0.55, metalness: 0.35 }));
  const white = mats.white || (mats.white = new THREE.MeshStandardMaterial({ color: "#e7ebee", roughness: 0.5, metalness: 0.2 }));
  const dark = mats.dark || (mats.dark = new THREE.MeshStandardMaterial({ color: "#2a2f35", roughness: 0.6, metalness: 0.5 }));
  const Y0 = DECK, TOP = DECK + 50;
  for (const x of [-9, 9]) for (const z of [4, 34]) {
    const leg = box(1.7, 50, 1.7, steel); leg.position.set(x, Y0 + 25, z); g.add(leg);
    const bogie = box(4.5, 1.6, 2.2, dark); bogie.position.set(x, Y0 + 0.8, z); g.add(bogie);
  }
  for (const x of [-9, 9]) { const p = box(1.6, 2.4, 32, steel); p.position.set(x, TOP, 19); g.add(p); const s = box(1.2, 1.6, 31, steel); s.position.set(x, Y0 + 20, 19); g.add(s); }
  for (const z of [4, 34]) { const c = box(20, 1.8, 1.6, steel); c.position.set(0, TOP, z); g.add(c); const c2 = box(19, 1.2, 1.2, steel); c2.position.set(0, Y0 + 20, z); g.add(c2); }
  for (const x of [-4.6, 4.6]) { const b = box(1.3, 3.4, 112, steel); b.position.set(x, TOP + 2.6, -3); g.add(b); }
  const deck = box(7.5, 0.4, 110, dark); deck.position.set(0, TOP + 1.0, -3); g.add(deck);
  // A-çərçivə və dayaq kanatları
  const apex = new THREE.Vector3(0, TOP + 26, 28);
  for (const x of [-8.5, 8.5]) { g.add(beam(new THREE.Vector3(x, TOP + 1, 34), apex.clone().setX(x * 0.25), 1.4, steel)); g.add(beam(new THREE.Vector3(x, TOP + 1, 12), apex.clone().setX(x * 0.25), 1.2, steel)); }
  const cable = mats.cable || (mats.cable = new THREE.MeshStandardMaterial({ color: "#202326", roughness: 0.5, metalness: 0.8 }));
  for (const x of [-4.6, 4.6]) { g.add(beam(apex.clone().setX(x * 0.3), new THREE.Vector3(x, TOP + 4, -58), 0.35, cable)); g.add(beam(apex.clone().setX(x * 0.3), new THREE.Vector3(x, TOP + 4, -20), 0.3, cable)); g.add(beam(apex.clone().setX(x * 0.3), new THREE.Vector3(x, TOP + 4, 52), 0.35, cable)); }
  const house = box(11, 7, 13, white); house.position.set(0, TOP + 7.6, 45); g.add(house);
  const logo = box(11.2, 1.4, 13.2, steel); logo.position.set(0, TOP + 9.2, 45); g.add(logo);
  // arabacıq, operator kabinəsi, spreder
  const trolley = new THREE.Group(); g.add(trolley);
  const tb = box(8, 2.4, 7, white); trolley.add(tb);
  const cab = box(3.2, 2.8, 3.6, new THREE.MeshStandardMaterial({ color: "#d6dde2", roughness: 0.3, metalness: 0.4, emissive: "#ffd9a0", emissiveIntensity: 0 })); cab.position.set(3.6, -3.4, 0); trolley.add(cab);
  const spreader = new THREE.Group(); g.add(spreader);
  const sp = box(12.4, 0.7, 2.6, new THREE.MeshStandardMaterial({ color: "#f2b530", roughness: 0.6, metalness: 0.3 })); spreader.add(sp);
  const cables = [];
  for (const dx of [-5, 5]) { const c = box(0.18, 1, 0.18, cable, false); g.add(c); cables.push([c, dx]); }
  const carry = containerMesh(idx * 2 + 1); carry.visible = false; g.add(carry);
  const tip = sprite("#ff3b2f", 6, 0.9); tip.position.set(0, TOP + 5, -59); g.add(tip);
  const light = sprite("#fff4d6", 10, 0.0); light.position.set(0, TOP - 1, -3); g.add(light);
  trolley.position.set(0, TOP + 2.2, 14);
  return { g, cx, trolley, spreader, cables, carry, cab, tip, light, slots: [], phase: idx * 7.3, moves: 0 };
}

function addPickSlots(c) {
  // hər sıra üçün yığının real üst nöqtəsini şüa ilə tap: konteyner havada asılı qalmasın
  const rc = new THREE.Raycaster();
  for (let i = 0; i < 6; i++) {
    const z = -17.5 + (i - 2.5) * (CONT.W + 0.08);
    rc.set(new THREE.Vector3(c.cx, 300, z), new THREE.Vector3(0, -1, 0));
    const hit = rc.intersectObject(ship.userData.stacks, true)[0];
    const top = hit ? hit.point.y : ship.userData.top || 20;
    const m = containerMesh(i + 2);
    m.position.set(c.cx, top + CONT.H / 2 + 0.02, z);
    m.userData.home = m.position.clone(); scene.add(m); c.slots.push(m);
  }
}

// ------------------------------------------------------------------ RTG, traktor, qatar, dirəklər
function buildRTG(cx) {
  const g = new THREE.Group(); g.position.set(cx, DECK, 0); scene.add(g);
  const y = mats.rtg || (mats.rtg = new THREE.MeshStandardMaterial({ color: "#e2b21c", roughness: 0.55, metalness: 0.3 }));
  for (const x of [-7.5, 7.5]) for (const z of [74, 103]) { const l = box(1.2, 19, 1.2, y); l.position.set(x, 9.5, z); g.add(l); }
  for (const z of [74, 103]) { const b = box(16.5, 1.6, 1.4, y); b.position.set(0, 19, z); g.add(b); const s = box(1.6, 0.8, 1.6, mats.dark); s.position.set(-7.5, 0.4, z); g.add(s); const s2 = s.clone(); s2.position.x = 7.5; g.add(s2); }
  for (const x of [-7.5, 7.5]) { const b = box(1.4, 1.8, 31, y); b.position.set(x, 19.6, 88.5); g.add(b); }
  const trolley = box(6, 1.6, 4, mats.white); trolley.position.set(0, 20.6, 78); g.add(trolley);
  const hoist = box(12.3, 0.6, 2.5, new THREE.MeshStandardMaterial({ color: "#f2b530", roughness: 0.6 })); g.add(hoist);
  const carry = containerMesh(3); carry.visible = false; g.add(carry);
  const slots = [];
  for (let k = 0; k < 12; k++) { const m = containerMesh(k + 1); m.visible = false; m.position.set(0, CONT.H / 2 + Math.floor(k / 6) * (CONT.H + 0.02), 86.3 + (k % 6) * (CONT.W + 0.15)); g.add(m); slots.push(m); }
  return { g, trolley, hoist, carry, slots };
}

function buildTruck(i) {
  const g = new THREE.Group(); scene.add(g);
  const cabCol = ["#f4c430", "#2f7fd8", "#f4c430", "#e8e8e8", "#2f7fd8", "#f4c430"][i % 6];
  const cab = box(3.2, 3.1, 2.6, new THREE.MeshStandardMaterial({ color: cabCol, roughness: 0.5, metalness: 0.2 })); cab.position.set(6.4, 1.9, 0); g.add(cab);
  const glass = box(0.1, 1.2, 2.2, new THREE.MeshStandardMaterial({ color: "#1a2a36", roughness: 0.1, metalness: 0.8 })); glass.position.set(8.05, 2.5, 0); g.add(glass);
  const chassis = box(12.6, 0.55, 2.4, mats.dark); chassis.position.set(-1, 1.15, 0); g.add(chassis);
  const wheel = new THREE.CylinderGeometry(0.55, 0.55, 0.5, 14); wheel.rotateX(Math.PI / 2);
  for (const x of [6.4, -4.2, -5.6]) for (const z of [-1.05, 1.05]) { const w = new THREE.Mesh(wheel, mats.cable); w.position.set(x, 0.55, z); g.add(w); }
  const head = sprite("#fff1c8", 3.2, 0); head.position.set(8.2, 1.6, 0); g.add(head);
  const beacon = sprite("#ffae2a", 2.4, 0.9); beacon.position.set(6.4, 3.7, 0); g.add(beacon);
  const cont = containerMesh(i + 4); cont.position.set(-1, 1.42 + CONT.H / 2, 0); cont.visible = false; g.add(cont);
  g.position.y = DECK;
  return { g, cont, head, beacon };
}

function buildTrain(cars, z, reverse = false) {
  const g = new THREE.Group(); g.position.set(0, DECK + 0.55, z); scene.add(g);
  const loco = new THREE.Group(); g.add(loco);
  const body = box(20, 4.2, 3.1, new THREE.MeshStandardMaterial({ color: reverse ? "#2b5d9a" : "#b7322c", roughness: 0.5, metalness: 0.3 })); body.position.set(0, 2.9, 0); loco.add(body);
  const roof = box(18, 0.6, 2.8, mats.dark); roof.position.set(0, 5.3, 0); loco.add(roof);
  const stripe = box(20.1, 0.5, 3.15, mats.white); stripe.position.set(0, 2.2, 0); loco.add(stripe);
  const hl = sprite("#fff3d0", 4, 0.9); hl.position.set(-10.2, 3.2, 0); loco.add(hl);
  const flat = new THREE.MeshStandardMaterial({ color: "#3b3f44", roughness: 0.7, metalness: 0.5 });
  for (let i = 0; i < cars; i++) {
    const x = 22 + i * 19.5;
    const f = box(18.6, 0.7, 2.6, flat); f.position.set(x, 1.3, 0); g.add(f);
    if ((i * 7 + cars) % 5 !== 0) { const c = containerMesh(i + (reverse ? 3 : 0)); c.position.set(x, 1.65 + CONT.H / 2, 0); g.add(c); }
  }
  g.userData = { len: 22 + cars * 19.5, reverse, hl };
  return g;
}

function buildMasts() {
  const pole = new THREE.MeshStandardMaterial({ color: "#9aa3aa", roughness: 0.5, metalness: 0.6 });
  for (const [x, z] of [[-240, 60], [-120, 60], [0, 60], [120, 60], [-240, 140], [0, 140], [240, 140], [-120, 210], [120, 210]]) {
    const p = box(1, 34, 1, pole); p.position.set(x, DECK + 17, z); scene.add(p);
    const head = box(4, 1.4, 4, mats.dark); head.position.set(x, DECK + 34.5, z); scene.add(head);
    const s = sprite("#ffbf6b", 26, 0); s.position.set(x, DECK + 33.6, z); scene.add(s);
    const pl = new THREE.PointLight("#ffb466", 0, 170, 1.6); pl.position.set(x, DECK + 32, z); scene.add(pl);
    lamps.push({ s, pl });
  }
}

function buildBackground() {
  // binalar: anbar, idarə binası, nəzarət qülləsi
  const win = canvasTex(256, 256, (g, w, h) => { g.fillStyle = "#c9ced2"; g.fillRect(0, 0, w, h); for (let y = 10; y < h; y += 28) for (let x = 8; x < w; x += 22) { g.fillStyle = Math.random() < 0.4 ? "#ffd99a" : "#26323d"; g.fillRect(x, y, 14, 14); } });
  mats.office = new THREE.MeshStandardMaterial({ map: win, roughness: 0.6, emissive: "#ffcf8a", emissiveMap: win, emissiveIntensity: 0 });
  const shed = new THREE.MeshStandardMaterial({ color: "#a9b0b5", roughness: 0.7, metalness: 0.3 });
  const b1 = box(120, 16, 46, shed); b1.position.set(380, DECK + 8, 120); scene.add(b1);
  const b2 = box(90, 13, 40, shed); b2.position.set(-420, DECK + 6.5, 150); scene.add(b2);
  const off = box(36, 26, 22, mats.office); off.position.set(330, DECK + 13, 40); scene.add(off);
  const tower = box(7, 38, 7, mats.white); tower.position.set(300, DECK + 19, 12); scene.add(tower);
  const twTop = box(11, 5, 11, mats.office); twTop.position.set(300, DECK + 40, 12); scene.add(twTop);
  // uzaq təpələr (Abşeron yarımadası)
  const geo = new THREE.PlaneGeometry(9000, 2400, 120, 30); geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position, r = mulberry(9);
  for (let i = 0; i < pos.count; i++) { const x = pos.getX(i), z = pos.getZ(i); const d = Math.max(0, z + 1200 - 900) / 2400; pos.setY(i, d * (60 + 90 * Math.sin(x * 0.0013) + 50 * Math.sin(x * 0.004 + 1)) + r() * 6); }
  geo.computeVertexNormals();
  const hills = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: "#9d8f74", roughness: 1 })); hills.position.set(0, DECK - 1, 1700); hills.receiveShadow = true; scene.add(hills);
}

// ------------------------------------------------------------------ izah etiketləri (3D məkanda)
function buildLabels() {
  const mk = (key, n, title, sub, pos) => {
    const d = document.createElement("div"); d.className = "pl3"; d.dataset.k = key;
    d.innerHTML = `<span class="n">${n}</span><div><b>${title}</b><small>${sub}</small></div>`;
    const o = new CSS2DObject(d); o.position.copy(pos); scene.add(o); labelObjs[key] = d; return o;
  };
  mk("ship", 1, STEPS[0].t, "Aktau → Ələt, Xəzər bərəsi", new THREE.Vector3(-300, 32, -40));
  mk("crane", 2, STEPS[1].t, "STS kranı · gəmi → traktor", new THREE.Vector3(CRANES[1], 88, -10));
  mk("yard", 3, STEPS[2].t, "Traktor → RTG → meydança", new THREE.Vector3(150, 28, 110));
  mk("train", 4, STEPS[3].t, "Ələt → Tbilisi → Qars → Avropa", new THREE.Vector3(-230, 14, 250));
}

// ------------------------------------------------------------------ gün vaxtı
const MODES = {
  day: { elev: 38, az: 200, turb: 6, ray: 1.6, mie: 0.004, mieG: 0.8, sunI: 3.0, sunCol: "#fff4e6", hemiI: 1.15, exp: 0.62, skyG: 1, fog: "#c7d3dc", water: "#0d3b4c", scatter: "#1d8a8f", lamps: 0, bloomS: 0.18, bloomT: 0.95 },
  sunset: { elev: 4, az: 248, turb: 9, ray: 3, mie: 0.006, mieG: 0.88, sunI: 2.0, sunCol: "#ffb27a", hemiI: 0.65, exp: 0.55, skyG: 1, fog: "#d9a88a", water: "#132c3a", scatter: "#5a5a6a", lamps: 0.55, bloomS: 0.35, bloomT: 0.82 },
  night: { elev: -14, az: 240, turb: 2, ray: 0.4, mie: 0.002, mieG: 0.7, sunI: 0.25, sunCol: "#8fa6c9", hemiI: 0.42, exp: 1.0, skyG: 0.06, fog: "#0b1520", water: "#03101a", scatter: "#05202a", lamps: 1, bloomS: 0.85, bloomT: 0.55 },
};
function liveMode() { const h = (new Date().getUTCHours() + 4) % 24; return h >= 7 && h < 17 ? "day" : h >= 17 && h < 19 ? "sunset" : "night"; }
const dirFrom = (elev, az) => new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - elev), THREE.MathUtils.degToRad(az));
function applyMode(m) {
  mode = m; const p = MODES[m];
  const su = sky.material.uniforms;
  su.turbidity.value = p.turb; su.rayleigh.value = p.ray; su.mieCoefficient.value = p.mie; su.mieDirectionalG.value = p.mieG; su.skyGain.value = p.skyG;
  const sd = dirFrom(p.elev, p.az); su.sunPosition.value.copy(sd).multiplyScalar(1000);
  const ld = dirFrom(Math.max(p.elev, 12), p.az);
  sun.position.copy(ld).multiplyScalar(900).add(sun.target.position); sun.color.set(p.sunCol); sun.intensity = p.sunI;
  hemi.intensity = p.hemiI; hemi.color.set(m === "night" ? "#3b5272" : "#cfe3f5");
  renderer.toneMappingExposure = p.exp; scene.fog.color.set(p.fog);
  const U = ocean.uniforms; U.waterColor.value.set(p.water); U.scatterColor.value.set(p.scatter); U.sunDirection.value.copy(ld); U.sunColor.value.set(p.sunCol).multiplyScalar(p.sunI / 2.4);
  composer.bloom.strength = p.bloomS; composer.bloom.threshold = p.bloomT;
  for (const l of lamps) { l.s.material.opacity = p.lamps; l.pl.intensity = p.lamps * 2600; }
  for (const c of cranes) { c.light.material.opacity = p.lamps * 0.9; c.cab.material.emissiveIntensity = p.lamps * 0.8; }
  for (const tr of trucks) tr.head.material.opacity = p.lamps;
  mats.office.emissiveIntensity = p.lamps * 1.2;
  if (envRT) envRT.dispose(); envRT = pmrem.fromScene(skyScene, 0, 1, 30000); scene.environment = envRT.texture;
  scene.environmentIntensity = m === "night" ? 0.12 : m === "sunset" ? 0.5 : 0.9;
  document.querySelectorAll("#port-tod button").forEach((b) => b.classList.toggle("on", b.dataset.m === m));
}

// ------------------------------------------------------------------ UI
const CAMS = {
  all: { p: [300, 150, -330], t: [-40, 6, 60] },
  crane: { p: [-150, 42, -88], t: [-40, 26, 0] },
  ship: { p: [-520, 70, -260], t: [-300, 6, -20] },
  yard: { p: [170, 95, 10], t: [0, 4, 100] },
  train: { p: [260, 36, 330], t: [0, 4, 245] },
};
function flyCam(k) {
  const c = CAMS[k]; controls.autoRotate = false;
  gsap.to(camera.position, { x: c.p[0], y: c.p[1], z: c.p[2], duration: 2.2, ease: "power2.inOut" });
  gsap.to(controls.target, { x: c.t[0], y: c.t[1], z: c.t[2], duration: 2.2, ease: "power2.inOut" });
  document.querySelectorAll("#port-cams [data-c]").forEach((b) => b.classList.toggle("on", b.dataset.c === k));
}
function setupUI() {
  document.querySelectorAll("#port-cams [data-c]").forEach((b) => b.onclick = () => flyCam(b.dataset.c));
  document.querySelectorAll("#port-tod button").forEach((b) => b.onclick = () => applyMode(b.dataset.m === "live" ? liveMode() : b.dataset.m));
  document.getElementById("port-steps").innerHTML = STEPS.map((s, i) => `<div class="pstep" data-k="${s.k}"><span>${i + 1}</span><div><b>${s.t}</b><small>${s.d}</small></div></div>`).join("");
  document.querySelectorAll("#port-steps .pstep").forEach((el) => el.onclick = () => flyCam({ ship: "ship", crane: "crane", yard: "yard", train: "train" }[el.dataset.k]));
}

function baseTEU() { const now = new Date(); const h = (now.getUTCHours() + 4) % 24 + now.getUTCMinutes() / 60; return Math.round(h * 46); }

function renderSide() {
  const z = data.wx?.caspian;
  const waitH = !z ? 12 : z.level === "high" ? 36 : z.level === "medium" ? 18 : 6;
  const ferryIn = ferry?.userData.docked;
  const k = document.getElementById("port-kpis");
  k.innerHTML = `
    <div class="pk"><span>Bu gün emal olunub</span><b id="pk-teu">${fmt.num(teu)}</b><small>TEU · 3 STS kranı</small></div>
    <div class="pk"><span>Yanalma körpüləri</span><b>${ferryIn ? "2 / 2" : "1 / 2"}</b><small>${ferryIn ? "hər ikisi məşğuldur" : "bərə yaxınlaşır"}</small></div>
    <div class="pk"><span>Bərə növbəsi (model)</span><b class="${waitH > 20 ? "red" : waitH > 10 ? "amber" : "green"}">≈ ${waitH} saat</b><small>Xəzər: ${z ? `${z.peak_wave} m dalğa, ${Math.round(z.peak_gust)} m/s külək` : "məlumat yoxdur"}</small></div>`;
  const via = data.ships.filter((s) => s.nodes?.includes("alat"));
  const box = document.getElementById("port-ships-list");
  document.getElementById("port-ships-tag").textContent = `${via.length} YÜK`;
  box.innerHTML = via.map((s) => {
    const m = s.milestones.find((x) => x.node === "alat");
    const seg = s.segments[s.position.segment_index];
    const near = seg && (seg.to === "alat" || seg.from === "alat") && m?.status !== "done";
    const st = m?.status === "done" && !near ? ["keçib", "low"] : near ? ["limana yaxınlaşır", "medium"] : ["gözlənilir", "skipped"];
    return `<div class="psh" data-id="${s.id}"><div class="t"><b>${s.id}</b><span class="chip ${st[1]}">${st[0]}</span></div>
      <div class="muted">${fmt.esc(s.cargo)} · ${fmt.esc(s.origin_name)} → ${fmt.esc(s.destination_name)}</div>
      <div class="mono">Ələt: ${m ? fmt.date(m.date) : "—"} · vaxtında ${Math.round(s.on_time_prob * 100)}%</div></div>`;
  }).join("") || `<div class="empty">Ələtdən keçən yük yoxdur</div>`;
  box.querySelectorAll(".psh").forEach((el) => el.onclick = () => navigate("control", { select: el.dataset.id }));
}

// ------------------------------------------------------------------ animasiya
function craneStep(c, time) {
  const T = time + c.phase, n = Math.floor(T / P), u = T - n * P;
  const TOP = DECK + 50, HI = TOP - 6;
  const r = n % c.slots.length, slot = c.slots[r];
  c.slots.forEach((q, i) => (q.visible = i > r || (i === r && u < 6.3)));
  const shipZ = slot.userData.home.z, pickY = slot.userData.home.y + CONT.H / 2 + 0.45, truckY = DECK + 1.42 + CONT.H + 0.45;
  let z, y, carrying = false;
  if (u < 3.5) { z = lerp(14, shipZ, seg(u, 0, 3.5)); y = HI; }
  else if (u < 6) { z = shipZ; y = lerp(HI, pickY, seg(u, 3.5, 6)); }
  else if (u < 6.6) { z = shipZ; y = pickY; carrying = u > 6.3; }
  else if (u < 9) { z = shipZ; y = lerp(pickY, HI, seg(u, 6.6, 9)); carrying = true; }
  else if (u < 12.5) { z = lerp(shipZ, 14, seg(u, 9, 12.5)); y = HI; carrying = true; }
  else if (u < 15) { z = 14; y = lerp(HI, truckY, seg(u, 12.5, 15)); carrying = true; }
  else if (u < 15.6) { z = 14; y = truckY; carrying = u < 15.3; }
  else if (u < 18) { z = 14; y = lerp(truckY, HI, seg(u, 15.6, 18)); }
  else { z = 14; y = HI; }
  c.trolley.position.z = z;
  c.spreader.position.set(0, y, z);
  for (const [cb, dx] of c.cables) { const top = TOP + 1, len = Math.max(top - y, 0.5); cb.scale.y = len; cb.position.set(dx, y + len / 2, z); }
  c.carry.visible = carrying;
  if (carrying) c.carry.position.set(0, y - 0.35 - CONT.H / 2, z);
  if (u >= 15.3 && c.lastN !== n) { c.lastN = n; c.moves++; teu += 2; }
  return { n, u };
}

function truckStep(tr, c, k, time) {
  const T = time + c.phase, n = Math.floor(T / P), u = T - n * P;
  let m = n - ((n - k) % 2 + 2) % 2;            // bu traktorun xidmət etdiyi son dövr
  if (m === n && u < 15.6) m -= 2;              // hələ krana xidmət etmir: əvvəlki gedişin davamı
  const since = (n - m) * P + u - 15.6;         // kranın altından çıxandan keçən vaxt
  const cx = c.cx, out = [[cx, 14], [cx + 30, 14], [cx + 30, 78], [cx, 78]], back = [[cx, 78], [cx - 30, 78], [cx - 30, 14], [cx, 14]];
  let p, look, carrying = false;
  if (since >= 0 && since < 13) { const f = since / 13; p = polyAt(out, f); look = polyAt(out, Math.min(1, f + 0.03)); carrying = true; }
  else if (since >= 13 && since < 24) { p = [cx, 78]; look = [cx - 1, 78]; carrying = since - 13 < 2.3; }
  else if (since >= 24 && since < 37) { const f = (since - 24) / 13; p = polyAt(back, f); look = polyAt(back, Math.min(1, f + 0.03)); }
  else { p = [cx, 14]; look = [cx + 1, 14]; carrying = m + 2 === n && u >= 15.3; }
  tr.g.position.set(p[0], DECK, p[1]);
  const dx = look[0] - p[0], dz = look[1] - p[1];
  if (Math.abs(dx) + Math.abs(dz) > 1e-3) tr.g.rotation.y = -Math.atan2(dz, dx);
  tr.cont.visible = carrying;
}

// RTG: traktordan götürüb meydançadakı növbəti yerə qoyur (vəziyyət vaxtdan hesablanır)
function rtgStep(rtg, c, time) {
  const T = time + c.phase, W0 = 15.6 + 13, m = Math.floor((T - W0) / P), s = T - (m * P + W0);
  const mod = (a, b) => ((a % b) + b) % b;
  const done = s >= 9.2 ? m : m - 1;
  rtg.slots.forEach((q, i) => (q.visible = i <= mod(done, 12)));
  const HI = 17;
  let z = 78, y = HI, carry = false;
  if (s < 11) {
    const slot = rtg.slots[mod(m, 12)];
    const tY = 1.42 + CONT.H + 0.4, sY = slot.position.y + CONT.H / 2 + 0.4;
    if (s < 2) y = lerp(HI, tY, seg(s, 0, 2));
    else if (s < 2.5) { y = tY; carry = s > 2.3; }
    else if (s < 4.5) { y = lerp(tY, HI, seg(s, 2.5, 4.5)); carry = true; }
    else if (s < 7) { z = lerp(78, slot.position.z, seg(s, 4.5, 7)); carry = true; }
    else if (s < 9.2) { z = slot.position.z; y = lerp(HI, sY, seg(s, 7, 9)); carry = true; }
    else { z = slot.position.z; y = lerp(sY, HI, seg(s, 9.2, 11)); }
  }
  rtg.trolley.position.z = z; rtg.hoist.position.set(0, y, z);
  rtg.carry.visible = carry; if (carry) rtg.carry.position.set(0, y - 0.3 - CONT.H / 2, z);
}

function trainStep(g, time, period, offset) {
  const u = ((time + offset) % period + period) % period, L = g.userData.len;
  const dir = g.userData.reverse ? -1 : 1;
  let x, vis = true, state = "wait";
  if (u < 28) { x = lerp(1500, -40, ease(u / 28) * 0.6 + (u / 28) * 0.4); state = "arrive"; }
  else if (u < 80) { x = -40; state = "wait"; }
  else if (u < 108) { const f = (u - 80) / 28; x = lerp(-40, -1700 - L, f * f); state = "depart"; }
  else { x = 1600; vis = false; }
  g.position.x = dir > 0 ? x : -x - L * 0.2; g.visible = vis; g.rotation.y = dir > 0 ? 0 : Math.PI;
  return state;
}

function ferryStep(time) {
  const per = 150, u = time % per;
  const berth = new THREE.Vector3(-300, 0, -14), far = new THREE.Vector3(-1400, 0, -520);
  let p, yaw = 0, docked = false;
  if (u < 55) { const f = ease(u / 55); p = far.clone().lerp(berth, f); p.z = lerp(far.z, berth.z, Math.pow(f, 0.7)); yaw = lerp(0.42, 0, f); }
  else if (u < 115) { p = berth.clone(); docked = true; }
  else if (u < 145) { const f = ease((u - 115) / 30); p = berth.clone().lerp(new THREE.Vector3(-1500, 0, -160), f * f); yaw = lerp(0, -0.08, f); }
  else { p = far.clone(); }
  ferry.position.set(p.x, Math.sin(time * 0.7) * 0.12, p.z); ferry.rotation.y = yaw;
  ferry.rotation.z = Math.sin(time * 0.5) * 0.004;
  const was = ferry.userData.docked; ferry.userData.docked = docked;
  if (was !== docked) renderSide();
  return u < 55 ? "arrive" : docked ? "docked" : "leave";
}

let sideT = 0;
function loop() {
  if (!running) return;
  const dt = Math.min(clock.getDelta(), 0.05); t += dt;
  ocean.uniforms.time.value = t; composer.grade.uniforms.uTime.value = t;
  cranes.forEach((c, i) => { craneStep(c, t); truckStep(trucks[i * 2], c, 0, t); truckStep(trucks[i * 2 + 1], c, 1, t); rtgStep(rtgs[i], c, t); });
  trucks.forEach((tr, i) => (tr.beacon.material.opacity = 0.4 + 0.6 * (Math.sin(t * 9 + i) > 0 ? 1 : 0)));
  cranes.forEach((c, i) => (c.tip.material.opacity = Math.sin(t * 3 + i) > 0.2 ? 0.95 : 0.15));
  const ts = trainStep(train, t, 130, 0); trainStep(train2, t, 130, 65);
  const fs = ferryStep(t);
  ship.position.y = Math.sin(t * 0.6) * 0.08;
  // addımların vurğulanması: hekayə ardıcıl göstərilir
  stepT += dt;
  if (stepT > 5.5) { stepT = 0; stepI = (stepI + 1) % 4; }
  const key = STEPS[stepI].k;
  document.querySelectorAll("#port-steps .pstep").forEach((el) => el.classList.toggle("on", el.dataset.k === key));
  for (const [k2, d] of Object.entries(labelObjs)) d.classList.toggle("on", k2 === key);
  labelObjs.train.querySelector("small").textContent = ts === "wait" ? "Yüklənir · Tbilisi → Qars → Avropa" : ts === "depart" ? "Yola düşdü · Bakı–Tbilisi–Qars" : "Qatar yaxınlaşır";
  labelObjs.ship.querySelector("small").textContent = fs === "docked" ? "Bərə yan alıb · boşaldılır" : fs === "arrive" ? "Aktaudan gəlir · yanalır" : "Aktaua qayıdır";
  sideT += dt; if (sideT > 1) { sideT = 0; const e = document.getElementById("pk-teu"); if (e) e.textContent = fmt.num(teu); }
  controls.update();
  composer.composer.render();
  labels.render(scene, camera);
  requestAnimationFrame(loop);
}
