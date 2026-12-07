// 1. Kapitan körpüsü v2: realist okean, hamar gövdəli gəmilər, 3D körpü interyeri, canlı monitorlar, günün vaxtı
import * as THREE from "three";
import { Sky } from "three/addons/Sky.js";
import { api, countUp, state } from "./app.js";
import { Ocean, gerstner } from "./ocean2.js";
import { buildShip, containerStacks, hullGeometry } from "./ship3d.js";
import { buildInterior, INTERIOR } from "./bridge_interior.js";
import { createScreens, NAV, setLand } from "./screens.js";
import { createComposer, createMoon, createStars, distantCoast, Gulls, Rain } from "./fx.js";
import { createPlatform, glowTexture, Particles } from "./ocean.js";
import { loadLand } from "./maps.js";

const FLOOR = 32.3, EYE = 1.78, SPEED = 6.4;
const C = (h) => new THREE.Color(h);
const PRESETS = {
  day: { elev: 38, az: 322, lElev: 38, lAz: 322, turb: 1.4, ray: 3.0, mie: 0.003, mieG: 0.8, exp: 0.36, fog: C("#86a3be"), fogN: 900, fogF: 9500, water: C("#012a44"), scatter: C("#0b6a7e"), sunCol: C("#fff3e4"), sunI: 3.1, hemiS: C("#cfe3f5"), hemiG: C("#3e4c55"), hemiI: 0.85, screen: 2.3, inter: 0, led: 1.2, navL: 0.12, win: 0, stars: 0, moon: 0, coastL: 0, coastC: C("#7b8892"), rain: 0, drops: 0, amp: 0.9, bloomS: 0.28, bloomT: 0.95, tint: [1, 1, 1.02], flood: 0, refl: 0.72, skyG: 0.64 },
  sunset: { elev: 3.2, az: 196, lElev: 3.2, lAz: 196, turb: 7, ray: 2.9, mie: 0.006, mieG: 0.9, exp: 0.42, fog: C("#c98d66"), fogN: 700, fogF: 8200, water: C("#03111a"), scatter: C("#2b4c52"), sunCol: C("#ff9a52"), sunI: 2.3, hemiS: C("#ffc49c"), hemiG: C("#2a2830"), hemiI: 0.62, screen: 1.35, inter: 0.35, led: 0.9, navL: 0.85, win: 0.9, stars: 0.05, moon: 0, coastL: 0.4, coastC: C("#4e4146"), rain: 0, drops: 0, amp: 0.8, bloomS: 0.34, bloomT: 0.96, tint: [1.06, 0.98, 0.92], flood: 0.3, refl: 1, skyG: 1 },
  night: { elev: -14, az: 205, lElev: 16, lAz: 212, turb: 1.2, ray: 0.6, mie: 0.003, mieG: 0.8, exp: 0.95, fog: C("#04070c"), fogN: 600, fogF: 7000, water: C("#000306"), scatter: C("#03121a"), sunCol: C("#9fb8ff"), sunI: 0.28, hemiS: C("#23365a"), hemiG: C("#030508"), hemiI: 0.22, screen: 1.0, inter: 1, led: 0.35, navL: 1, win: 1.7, stars: 1, moon: 1, coastL: 1, coastC: C("#05080c"), rain: 0, drops: 0, amp: 0.7, bloomS: 0.8, bloomT: 0.72, tint: [0.9, 0.97, 1.1], flood: 1, refl: 0.9, skyG: 0.08 },
  storm: { elev: 24, az: 140, lElev: 24, lAz: 140, turb: 16, ray: 0.35, mie: 0.03, mieG: 0.7, exp: 0.36, fog: C("#5c6872"), fogN: 220, fogF: 3300, water: C("#06131a"), scatter: C("#1a3b40"), sunCol: C("#b9c3cb"), sunI: 0.9, hemiS: C("#97a4b0"), hemiG: C("#252b30"), hemiI: 1.15, screen: 1.4, inter: 0.45, led: 1.0, navL: 0.9, win: 0.7, stars: 0, moon: 0, coastL: 0, coastC: C("#4d565d"), rain: 1, drops: 0.6, amp: 1.75, bloomS: 0.35, bloomT: 0.92, tint: [0.95, 0.99, 1.03], flood: 0.4, refl: 0.8, skyG: 0.75 },
};

let renderer, scene, camera, rig, bridgeGrp, interior, ocean, sky, skyScene, pmrem, envRT, sun, hemi, fx;
let own, lead, tanker, platforms = [], stars, moon, rain, gulls, coast, smoke, foam, screens, flood;
let running = false, clock, t = 0, cur = null, mode = "day", liveAmp = 1, glow, lastScreen = {}, hoverKey = null, lightning = 0;
const mouse = { x: 0, y: 0, nx: 0, ny: 0 };
const raycaster = new THREE.Raycaster();
raycaster.layers.enableAll();

export async function init() {
  const canvas = document.getElementById("bridge-canvas");
  renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const aniso = renderer.capabilities.getMaxAnisotropy();
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(58, 1, 0.08, 30000);
  camera.layers.enable(1);
  glow = glowTexture();

  // səma + mühit xəritəsi
  sky = new Sky(); sky.scale.setScalar(25000); scene.add(sky);
  sky.material.uniforms.skyGain = { value: 1 };
  sky.material.fragmentShader = sky.material.fragmentShader.replace("uniform vec3 up;", "uniform vec3 up;\nuniform float skyGain;").replace("gl_FragColor = vec4( retColor, 1.0 );", "gl_FragColor = vec4( retColor * skyGain, 1.0 );");
  skyScene = new THREE.Scene(); const skyClone = new THREE.Mesh(sky.geometry, sky.material); skyClone.scale.setScalar(25000); skyScene.add(skyClone);
  pmrem = new THREE.PMREMGenerator(renderer);
  scene.fog = new THREE.Fog("#b9c8d4", 900, 9500);
  sun = new THREE.DirectionalLight("#fff", 3); sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048); Object.assign(sun.shadow.camera, { left: -7, right: 7, top: 7, bottom: -7, near: 1, far: 160 });
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.03;
  scene.add(sun, sun.target);
  hemi = new THREE.HemisphereLight("#cfe3f5", "#3e4c55", 1.1); scene.add(hemi);

  // okean
  const normals = await new THREE.TextureLoader().loadAsync("/static/img/waternormals.jpg");
  normals.wrapS = normals.wrapT = THREE.RepeatWrapping; normals.anisotropy = aniso;
  ocean = new Ocean(normals, { textureSize: 1024 }); scene.add(ocean);

  // gəmilər
  lead = buildShip({ L: 300, B: 48, hullColor: "#1b2a3a", funnelColor: "#c43a2f", seed: 11, maxAniso: aniso, glow });
  lead.position.set(255, 0, -620); lead.rotation.order = "YXZ"; lead.rotation.y = Math.PI / 2 + 0.07; scene.add(lead);
  tanker = buildShip({ L: 240, B: 42, D: 22, T: 12, hullColor: "#3a1f1c", funnelColor: "#e0e0e0", seed: 4, maxAniso: aniso, glow, cargo: "tanker", accomX: -0.4 });
  tanker.position.set(-1450, 0, -2500); tanker.rotation.order = "YXZ"; tanker.rotation.y = -Math.PI / 2 + 0.5; scene.add(tanker);
  for (const [x, z, s] of [[-2600, -4200, 1.1], [2100, -5200, 1], [3800, -3600, 0.9]]) {
    const p = createPlatform(); p.position.set(x, 0, z); p.scale.setScalar(s); p.rotation.y = Math.random() * 3; scene.add(p); platforms.push(p);
  }
  coast = distantCoast(); scene.add(coast);

  // öz gəmimiz + körpü (rig: gəminin yırğalanması)
  rig = new THREE.Group(); scene.add(rig);
  own = buildOwnShip(aniso); rig.add(own);
  screens = createScreens();
  loadLand().then(setLand);
  bridgeGrp = new THREE.Group(); bridgeGrp.position.y = FLOOR; rig.add(bridgeGrp);
  interior = buildInterior({ screens, glowTex: glow }); bridgeGrp.add(interior);
  camera.position.set(0, FLOOR + EYE, 0.55); rig.add(camera);
  flood = new THREE.SpotLight("#ffe6c2", 0, 180, 0.62, 0.65, 1.4); flood.position.set(0, FLOOR - 1.5, -4.5); flood.target.position.set(0, 8, -80); flood.layers.set(1); rig.add(flood, flood.target);

  stars = createStars(); scene.add(stars);
  moon = createMoon(); scene.add(moon);
  rain = new Rain(); scene.add(rain.lines);
  gulls = new Gulls(9, glow); scene.add(gulls.group);
  smoke = new Particles(500, { color: "#3c3b39", size: 14, opacity: 0.5 }); scene.add(smoke.points);
  foam = new Particles(1400, { color: "#e8f1f3", size: 5, opacity: 0.8 }); scene.add(foam.points);

  const w = canvas.clientWidth, h = canvas.clientHeight;
  fx = createComposer(renderer, scene, camera, w, h);
  addEventListener("resize", resize); resize();
  setupUI();
  clock = new THREE.Clock();
  applyMode(pickInitialMode(), true);
  loadData();
  setInterval(loadData, 60000);
  document.getElementById("bridge-loading")?.remove();
  gsap.from("#hero > *", { y: 30, opacity: 0, stagger: 0.12, duration: 1, ease: "power3.out", delay: 0.2 });
  gsap.from(".stat-strip .panel", { x: 40, opacity: 0, stagger: 0.15, duration: 0.9, delay: 0.6 });
  document.querySelectorAll(".stat-strip [data-count]").forEach((el) => countUp(el, +el.dataset.count, { prefix: el.dataset.prefix || "", suffix: el.dataset.suffix || "", dur: 2 }));
}

function buildOwnShip(aniso) {
  const L = 300, B = 48;
  const g = new THREE.Group();
  const h = hullGeometry({ L, B, D: 25, T: 13, hullColor: "#222b33", sheer: 3 });
  const hull = new THREE.Mesh(h.hull, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.3 }));
  const deck = new THREE.Mesh(h.deck, new THREE.MeshStandardMaterial({ color: "#3a4a45", roughness: 0.85 }));
  g.add(hull, deck);
  const ax = -99, front = ax + 7.5;
  const bays = []; for (let x = ax + 13.5; x < L / 2 - 24; x += 13.1) bays.push(x);
  g.add(containerStacks({ bays, beam: B, deckY: h.deckY, maxAniso: aniso, seed: 21, tiers: (bi, bx) => (bx > L / 2 - 55 ? 3 : bi < 2 ? 4 : 5) }));
  const mastMat = new THREE.MeshStandardMaterial({ color: "#d4d8db", roughness: 0.5 });
  const fore = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.5, 16, 10), mastMat); fore.position.set(L / 2 - 12, h.deckY + 11, 0); g.add(fore);
  const brk = new THREE.Mesh(new THREE.CylinderGeometry(B * 0.42, B * 0.42, 5, 40, 1, true, -1.1, 2.2), new THREE.MeshStandardMaterial({ color: "#2b333b", roughness: 0.6, side: THREE.DoubleSide }));
  brk.position.set(L / 2 - 52, h.deckY + 2.5, 0); brk.rotation.y = Math.PI; g.add(brk);
  const foreLight = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: "#ffffff", blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false }));
  foreLight.scale.setScalar(5); foreLight.position.set(L / 2 - 12, h.deckY + 19.5, 0); g.add(foreLight);
  g.userData = { bowLocal: new THREE.Vector3(L / 2 + 6, 0, 0), foreLight };
  g.rotation.y = Math.PI / 2; g.position.z = INTERIOR.FRONT_Z + front;
  g.traverse((o) => o.layers.set(1));
  return g;
}

function resize() {
  const el = renderer.domElement.parentElement;
  const w = el.clientWidth, h = el.clientHeight;
  if (!w) return;
  renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
  fx.composer.setSize(w, h); fx.bloom.setSize(w, h);
}

export function show() { if (!running) { running = true; clock.getDelta(); requestAnimationFrame(loop); } resize(); loadData(); }
export function hide() { running = false; }

// ------------------------------- Rejimlər -------------------------------
function pickInitialMode() {
  let m = null; try { m = localStorage.getItem("ciq_bridge_mode"); } catch { /* boş */ }
  return m || "day";
}
function liveMode() {
  const h = +new Date().toLocaleString("en-GB", { timeZone: "Asia/Baku", hour: "2-digit", hour12: false });
  const base = h >= 7 && h < 17 ? "day" : h >= 17 && h < 19 ? "sunset" : h >= 5 && h < 7 ? "sunset" : "night";
  return NAV.wave >= 2.4 || NAV.wind >= 17 ? "storm" : base;
}
function snapshot(p) { const o = {}; for (const [k, v] of Object.entries(p)) o[k] = v?.isColor ? v.clone() : Array.isArray(v) ? [...v] : v; return o; }

function applyMode(m, instant = false) {
  mode = m;
  try { localStorage.setItem("ciq_bridge_mode", m); } catch { /* boş */ }
  document.querySelectorAll("#tod button").forEach((b) => b.classList.toggle("on", b.dataset.m === m));
  const target = PRESETS[m === "live" ? liveMode() : m];
  if (m === "live") document.getElementById("tod-info").textContent = `Canlı: Bakı ${new Date().toLocaleTimeString("az-AZ", { timeZone: "Asia/Baku", hour: "2-digit", minute: "2-digit" })} · Xəzər dalğa ${NAV.wave.toFixed(1)} m · külək ${NAV.wind.toFixed(0)} m/s`;
  else document.getElementById("tod-info").textContent = "";
  if (!cur || instant) { cur = snapshot(target); applyParams(cur); regenEnv(); return; }
  const from = snapshot(cur), k = { v: 0 };
  gsap.to(k, { v: 1, duration: 2.6, ease: "power2.inOut", onUpdate: () => {
    for (const key of Object.keys(target)) {
      const a = from[key], b = target[key];
      if (a?.isColor) cur[key].copy(a).lerp(b, k.v);
      else if (Array.isArray(a)) cur[key] = a.map((x, i) => x + (b[i] - x) * k.v);
      else cur[key] = a + (b - a) * k.v;
    }
    applyParams(cur);
  }, onComplete: regenEnv });
}

const dirFrom = (elev, az) => new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - elev), THREE.MathUtils.degToRad(az));
function applyParams(p) {
  const su = sky.material.uniforms;
  su.turbidity.value = p.turb; su.rayleigh.value = p.ray; su.mieCoefficient.value = p.mie; su.mieDirectionalG.value = p.mieG;
  const sunDir = dirFrom(p.elev, p.az); su.sunPosition.value.copy(sunDir).multiplyScalar(1000);
  const lDir = dirFrom(p.lElev, p.lAz);
  sun.userData.dir = lDir; sun.color.copy(p.sunCol); sun.intensity = p.sunI;
  hemi.color.copy(p.hemiS); hemi.groundColor.copy(p.hemiG); hemi.intensity = p.hemiI;
  renderer.toneMappingExposure = p.exp;
  scene.fog.color.copy(p.fog); scene.fog.near = p.fogN; scene.fog.far = p.fogF;
  const U = ocean.uniforms;
  U.waterColor.value.copy(p.water); U.scatterColor.value.copy(p.scatter); U.sunColor.value.copy(p.sunCol).multiplyScalar(p.sunI / 2.2);
  U.sunDirection.value.copy(lDir); U.reflectivity.value = p.refl; U.uAmp.value = p.amp * liveAmp;
  fx.bloom.strength = p.bloomS; fx.bloom.threshold = p.bloomT; fx.grade.uniforms.uTint.value.set(...p.tint);
  const L = interior.userData.lights;
  L.warm.intensity = p.inter * 0.55; L.cool.intensity = p.inter * 0.4; L.screenGlow.intensity = p.inter * 0.5 + 0.1;
  sky.material.uniforms.skyGain.value = p.skyG;
  interior.userData.ledMat.color.setScalar(p.led);
  interior.userData.monitors.forEach((m) => m.material.color.setScalar(p.screen * m.userData.gain));
  for (const s of [lead, tanker]) {
    for (const l of Object.values(s.userData.lights)) l.material.opacity = p.navL;
    s.userData.sup.userData.face.emissiveIntensity = p.win;
  }
  own.userData.foreLight.material.opacity = p.navL;
  platforms.forEach((pl) => { if (pl.userData.flare) pl.userData.flare.material.opacity = 0.4 + p.navL * 0.6; });
  stars.material.uniforms.uOpacity.value = p.stars;
  moon.material.opacity = p.moon; moon.visible = p.moon > 0.01;
  moon.position.copy(dirFrom(16, 212)).multiplyScalar(11000);
  coast.userData.mat.color.copy(p.coastC); coast.userData.lights.material.opacity = p.coastL;
  rain.mat.opacity = p.rain * 0.35; interior.userData.dropsMat.opacity = p.drops;
  flood.intensity = p.flood * 900;
}
function regenEnv() {
  if (envRT) envRT.dispose();
  envRT = pmrem.fromScene(skyScene, 0, 1, 30000);
  scene.environment = envRT.texture;
  scene.environmentIntensity = Math.max(0.15, Math.min(1, cur.sunI / 2.5 + 0.1));
}

// ------------------------------- UI -------------------------------
function setupUI() {
  document.querySelectorAll("#tod button").forEach((b) => b.onclick = () => applyMode(b.dataset.m));
  document.getElementById("clean-view").onclick = () => document.getElementById("page-bridge").classList.toggle("clean");
  const page = document.getElementById("page-bridge");
  const tip = document.getElementById("screen-tip");
  const ROUTES = { radar: ["control", "Radar → Nəzarət mərkəzi"], ecdis: ["control", "ECDIS → Nəzarət mərkəzi"], conning: ["whatif", "Naviqasiya → Simulyator"], ai: ["agents", "CorridorIQ → Agent komandası"] };
  page.addEventListener("mousemove", (e) => {
    const r = renderer.domElement.getBoundingClientRect();
    mouse.x = (e.clientX - r.left) / r.width - 0.5; mouse.y = (e.clientY - r.top) / r.height - 0.5;
    raycaster.setFromCamera(new THREE.Vector2(mouse.x * 2, -mouse.y * 2), camera);
    const hit = raycaster.intersectObjects(interior.userData.monitors, false)[0];
    hoverKey = hit ? hit.object.userData.screen : null;
    renderer.domElement.style.cursor = hoverKey ? "pointer" : "";
    if (hoverKey) { tip.textContent = ROUTES[hoverKey][1] + " ↗"; tip.style.left = e.clientX - r.left + 16 + "px"; tip.style.top = e.clientY - r.top + 12 + "px"; tip.style.opacity = 1; }
    else tip.style.opacity = 0;
  });
  renderer.domElement.addEventListener("click", () => { if (hoverKey) location.hash = "#/" + ROUTES[hoverKey][0]; });
}

// ------------------------------- Döngü -------------------------------
let emitAcc = 0;
const tmpV = new THREE.Vector3(), tmpV2 = new THREE.Vector3();
function loop() {
  if (!running) return;
  const dt = Math.min(clock.getDelta(), 0.05); t += dt;
  const U = ocean.uniforms, off = U.uOffset.value, amp = U.uAmp.value;
  off.y -= SPEED * dt; U.time.value = t;
  fx.grade.uniforms.uTime.value = t;

  // öz gəmimizin hərəkəti (böyük gəmi: yavaş və ağır)
  const sp = (x, z) => gerstner(x + off.x, z + off.y, t, amp)[1];
  const bowY = sp(0, -230), sternY = sp(0, 40), portY = sp(-24, -90), stbY = sp(24, -90), midY = sp(0, -90);
  const pitch = Math.atan2(bowY - sternY, 270) * 0.6, roll = Math.atan2(portY - stbY, 48) * 0.5 + Math.sin(t * 0.21) * 0.004 * amp;
  rig.position.y = midY * 0.35;
  rig.rotation.set(pitch, 0, roll);
  mouse.nx += (mouse.x - mouse.nx) * 0.05; mouse.ny += (mouse.y - mouse.ny) * 0.05;
  camera.rotation.set(-0.025 - mouse.ny * 0.12, -mouse.nx * 0.35, 0, "YXZ");
  camera.position.x = mouse.nx * 0.25; camera.position.y = FLOOR + EYE + Math.sin(t * 0.7) * 0.008; camera.position.z = 0.55;

  // aparıcı gəmi dalğalarda
  for (const s of [lead, tanker]) {
    const L = s.userData.L * 0.42, B = s.userData.B * 0.45;
    const fw = tmpV.set(1, 0, 0).applyAxisAngle(THREE.Object3D.DEFAULT_UP, s.rotation.y);
    const px = s.position.x, pz = s.position.z;
    const b1 = sp(px + fw.x * L, pz + fw.z * L), s1 = sp(px - fw.x * L, pz - fw.z * L), l1 = sp(px + fw.z * B, pz - fw.x * B), r1 = sp(px - fw.z * B, pz + fw.x * B);
    s.position.y = (b1 + s1 + l1 + r1) / 4 * 0.45;
    s.rotation.z = THREE.MathUtils.clamp(Math.atan2(b1 - s1, L * 2) * 0.45, -0.02, 0.02);
    s.rotation.x = THREE.MathUtils.clamp(Math.atan2(l1 - r1, B * 2) * 0.4, -0.035, 0.035);
    s.userData.sup.userData.radars.forEach((r, i) => (r.rotation.y = t * (i ? 2.1 : 1.6)));
    s.userData.lights.beacon && (s.userData.lights.beacon.material.opacity = Math.sin(t * 5) > 0.55 ? cur.navL : 0.02);
  }
  platforms.forEach((p, i) => { if (p.userData.red) p.userData.red.material.opacity = Math.sin(t * 3 + i) > 0.3 ? 1 : 0.1; if (p.userData.flare) p.userData.flare.scale.set(26 + Math.random() * 6, 34 + Math.random() * 8, 1); });

  // hissəciklər: tüstü, burun dalğası, iz
  emitAcc += dt;
  if (emitAcc > 0.05) {
    emitAcc = 0;
    for (const s of [lead, tanker]) {
      s.updateMatrixWorld();
      const top = tmpV.copy(s.userData.funnelTop).applyMatrix4(s.matrixWorld);
      smoke.emit([top.x + (Math.random() - 0.5) * 3, top.y, top.z], [-4 - Math.random() * 2, 3.5 + Math.random() * 2, 1.5 + Math.random() * 2], 12 + Math.random() * 5, 1.3, 2.2);
      const L = s.userData.L, B = s.userData.B;
      for (let k = 0; k < (s === lead ? 7 : 3); k++) {
        const bow = k < 4, side = k % 2 ? 1 : -1;
        const local = bow ? tmpV2.set(L / 2 + 2, 0, side * (1 + Math.random() * 4)) : tmpV2.set(-L / 2 - 3, 0, (Math.random() - 0.5) * B * 0.7);
        const wp = local.applyMatrix4(s.matrixWorld);
        foam.emit([wp.x, 0.8 + Math.random(), wp.z], [side * (bow ? 3.2 : 0.8), 0.05, SPEED * 0.95], bow ? 6 + Math.random() * 3 : 16 + Math.random() * 6, bow ? 1.6 : 1.2, bow ? 0.7 : 0.45);
      }
    }
    own.updateMatrixWorld();
    for (let k = 0; k < 4; k++) {
      const wp = tmpV.copy(own.userData.bowLocal).applyMatrix4(own.matrixWorld);
      const side = k % 2 ? 1 : -1;
      foam.emit([wp.x + side * (1 + Math.random() * 3), 0.8, wp.z + 4], [side * 3.6, 0.05, SPEED * 0.95], 7 + Math.random() * 3, 1.8, 0.8);
    }
  }
  smoke.update(dt); foam.update(dt);
  gulls.update(t);
  stars.material.uniforms.uTime.value = t;
  if (cur.rain > 0.01) {
    camera.getWorldPosition(tmpV); rain.update(dt, tmpV);
    interior.userData.wipers.forEach((w, i) => (w.rotation.z = Math.sin(t * 2.2 + i * 0.2) * 1.15));
    if (Math.random() < 0.004) lightning = 1;
  } else interior.userData.wipers.forEach((w) => (w.rotation.z += (1.2 - w.rotation.z) * 0.05));
  lightning *= 0.86; fx.grade.uniforms.uFlash.value = lightning > 0.05 ? lightning * 0.35 * (Math.random() < 0.5 ? 1 : 0.4) : 0;

  // düymələr yanıb-sönür
  if (Math.floor(t * 2) !== Math.floor((t - dt) * 2)) {
    const btns = interior.userData.btns, cols = interior.userData.btnColors;
    for (let i = 0; i < 6; i++) { const k = Math.floor(Math.random() * cols.length); btns.setColorAt(k, Math.random() < 0.5 ? cols[k] : new THREE.Color(0x111111)); }
    btns.instanceColor.needsUpdate = true;
  }

  // günəş kölgəsi körpünü izləyir
  bridgeGrp.getWorldPosition(tmpV);
  sun.target.position.copy(tmpV);
  sun.position.copy(tmpV).addScaledVector(sun.userData.dir || tmpV2.set(0, 1, 0), 80);

  // naviqasiya məlumatları və ekranlar
  NAV.hdg = 214.3 + Math.sin(t * 0.05) * 0.6 + roll * 8;
  NAV.rudder = Math.sin(t * 0.11) * 3.5 * amp; NAV.rot = Math.sin(t * 0.11 - 0.6) * 0.9;
  NAV.sog = 12.4 + Math.sin(t * 0.07) * 0.15; NAV.stw = NAV.sog - 0.3;
  NAV.lat -= dt * 0.0000028; NAV.lon -= dt * 0.0000022;
  NAV.palette = cur.stars > 0.5 ? "night" : cur.screen < 1.5 ? "dusk" : "day";
  const rate = { radar: 1 / 20, conning: 1 / 10, ai: 1 / 6, ecdis: 1 / 2, overhead: 1 / 2 };
  for (const [k, r] of Object.entries(rate)) if (t - (lastScreen[k] || 0) > r) { screens[k].draw(t); lastScreen[k] = t; }

  fx.composer.render(dt);
  requestAnimationFrame(loop);
}

// ------------------------------- Məlumat -------------------------------
async function loadData() {
  try {
    const wx = await api("/api/weather");
    const c = wx.caspian;
    NAV.wave = c.wave_max[0] ?? 1; NAV.wind = c.gust_max[0] ?? 8; NAV.windDir = 315;
    liveAmp = mode === "live" ? Math.min(1.25, Math.max(0.6, 0.45 + NAV.wave / 3)) : 1;
    if (cur) ocean.uniforms.uAmp.value = cur.amp * liveAmp;
    const el = document.getElementById("caspian-wave");
    el.style.color = { high: "#ff4d5e", medium: "#ffb547", low: "#36e39a" }[c.level];
    countUp(el, c.peak_wave, { suffix: " m", dec: 1 });
    document.getElementById("caspian-wave-k").textContent = `Xəzər: 7 günlük maks. dalğa (${c.risky_day_count} riskli gün)`;
    document.getElementById("caspian-src").textContent = c.source;
    if (mode === "live") applyMode("live");
  } catch (e) { console.warn(e); }
  NAV.mode = state.status?.mode === "live" ? "LIVE" : "DEMO"; NAV.model = state.status?.model || "";
  if (!state.key) return;
  try {
    const [ships, sec, news] = await Promise.all([api("/api/shipments"), api("/api/security/stats"), api("/api/news")]);
    NAV.ships = ships.length; NAV.risk = ships.filter((s) => s.risk_level !== "low").length; NAV.sec = sec.blocked;
    NAV.news = news.filter((n) => n.relevant && !n.quarantined).slice(0, 8).map((n) => n.title);
  } catch (e) { console.warn(e); }
}
