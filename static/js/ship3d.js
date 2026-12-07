// Prosedur konteyner gəmisi: hamar gövdə (lofting), teksturalı konteynerlər, üst tikili, radar, baca, işıqlar
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

const rand = mulberry(7);
function mulberry(a) { return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// ---------------------------------------------------------------------------
// Gövdə: stansiya kəsikləri üzrə hamar səth (superellips + bort meyli + burun rake)
// ---------------------------------------------------------------------------
export function hullGeometry({ L = 300, B = 48, D = 25, T = 13, hullColor = "#1c2836", sheer = 2.5 } = {}) {
  const S = 130, PB = 16, PS = 10;
  const pos = [], col = [], idx = [];
  const cRed = new THREE.Color("#5e1c1b"), cBoot = new THREE.Color("#101417"), cHull = new THREE.Color(hullColor), cTop = new THREE.Color(hullColor).offsetHSL(0, 0, 0.06);
  const stationsTop = [[], []];
  const rows = PB + PS;
  const sects = [];
  for (let i = 0; i <= S; i++) {
    const s = 0.5 - 0.5 * Math.cos((Math.PI * i) / S);
    const ub = Math.min(1, Math.max(0, (s - 0.64) / 0.36));
    const us = Math.min(1, Math.max(0, (0.2 - s) / 0.2));
    const a = (B / 2) * Math.pow(Math.max(0, 1 - ub * ub), 0.72) * (1 - 0.62 * Math.pow(us, 1.3)) + 0.02;
    const top = (B / 2) * Math.pow(Math.max(0, 1 - Math.pow(ub, 3.2)), 0.5) * (1 - 0.07 * us) + 0.02;
    const keel = -T + T * 0.6 * Math.pow(us, 2.1) + T * 0.55 * Math.pow(Math.max(0, (s - 0.94) / 0.06), 2);
    const deck = D - T + sheer * ub * ub;
    const bil = Math.min((deck - keel) * 0.85, (0.16 + 0.55 * Math.max(ub, us)) * (deck - keel));
    const n = 5.2 - 3.0 * Math.max(ub, us);
    const x0 = -L / 2 + s * L;
    const y0 = keel + bil;
    const pts = [];
    for (let j = 0; j < PB; j++) {
      const th = -Math.PI / 2 + (Math.PI / 2) * (j / (PB - 1));
      const c = Math.cos(th), sn = Math.sin(th);
      pts.push([a * Math.pow(Math.abs(c), 2 / n), y0 + bil * Math.sign(sn) * Math.pow(Math.abs(sn), 2 / n)]);
    }
    for (let j = 1; j <= PS; j++) {
      const t = j / PS;
      pts.push([a + (top - a) * Math.pow(t, 1.7), y0 + (deck - y0) * t]);
    }
    const rake = 0.045 * L * smooth(0.84, 1.0, s);
    sects.push(pts.map(([z, y]) => [x0 + rake * ((y - keel) / Math.max(1, deck - keel)), y, z]));
  }
  const colorFor = (y, deckY) => (y < -0.7 ? cRed : y < 1.0 ? cBoot : y > deckY - 1.4 ? cTop : cHull);
  for (const side of [1, -1]) {
    const base = pos.length / 3;
    for (let i = 0; i <= S; i++) for (let j = 0; j < rows; j++) {
      const [x, y, z] = sects[i][j];
      pos.push(x, y, z * side);
      const c = colorFor(y, sects[i][rows - 1][1]).clone();
      const grime = 0.92 + 0.08 * Math.sin(x * 0.7 + j) * Math.sin(x * 0.13);
      col.push(c.r * grime, c.g * grime, c.b * grime);
    }
    for (let i = 0; i < S; i++) for (let j = 0; j < rows - 1; j++) {
      const a = base + i * rows + j, b = base + (i + 1) * rows + j, c = b + 1, d = a + 1;
      if (side > 0) idx.push(a, b, c, a, c, d); else idx.push(a, c, b, a, d, c);
    }
    for (let i = 0; i <= S; i++) stationsTop[side > 0 ? 0 : 1].push(sects[i][rows - 1]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx); g.computeVertexNormals();
  // göyərtə
  const dp = [], di = [];
  for (let i = 0; i <= S; i++) {
    const [x, y, z] = stationsTop[0][i];
    dp.push(x, y + 0.02, -z, x, y + 0.02, z);
  }
  for (let i = 0; i < S; i++) { const a = i * 2, b = a + 1, c = a + 3, d = a + 2; di.push(a, b, c, a, c, d); }
  const deck = new THREE.BufferGeometry();
  deck.setAttribute("position", new THREE.Float32BufferAttribute(dp, 3)); deck.setIndex(di); deck.computeVertexNormals();
  // transom (arxa güzgü)
  const tp = [], ti = [];
  const st = sects[0];
  const cx = st[0][0], cy = (st[0][1] + st[rows - 1][1]) / 2;
  tp.push(cx, cy, 0);
  for (let j = 0; j < rows; j++) tp.push(st[j][0], st[j][1], st[j][2]);
  for (let j = rows - 1; j >= 0; j--) tp.push(st[j][0], st[j][1], -st[j][2]);
  for (let k = 1; k < rows * 2; k++) ti.push(0, k, k + 1);
  const transom = new THREE.BufferGeometry();
  transom.setAttribute("position", new THREE.Float32BufferAttribute(tp, 3)); transom.setIndex(ti); transom.computeVertexNormals();
  return { hull: g, deck, transom, deckY: D - T, sects };
}

// ---------------------------------------------------------------------------
// Konteyner teksturaları (canvas): büzməli divar, qapılar, pas, uydurma loqolar
// ---------------------------------------------------------------------------
const VARIANTS = [
  ["#2c6aa0", "CASPIAN LINE", "#ffffff"], ["#a3332c", "SILK EXPRESS", "#ffffff"], ["#d58a2b", "", ""], ["#2f6e52", "KHAZAR", "#f2f2f2"],
  ["#e3e3dc", "CIQ LINES", "#1f4e79"], ["#5f6266", "", ""], ["#1e3d63", "TRANS-CASPIAN", "#ffffff"], ["#b8502f", "ABSHERON", "#ffffff"],
  ["#3e8195", "", ""], ["#8f8b3c", "BAKU CARGO", "#ffffff"], ["#6b4a8a", "", ""], ["#c6a43a", "MIDDLE CORRIDOR", "#2a2a2a"],
];
function shade(hex, f) { const c = new THREE.Color(hex); c.multiplyScalar(f); return "#" + c.getHexString(); }

function sideCanvas([base, brand, brandColor], seed) {
  const r = mulberry(seed);
  const c = document.createElement("canvas"); c.width = 1024; c.height = 220;
  const g = c.getContext("2d");
  g.fillStyle = base; g.fillRect(0, 0, 1024, 220);
  for (let x = 14; x < 1010; x += 12) {
    const gr = g.createLinearGradient(x, 0, x + 12, 0);
    gr.addColorStop(0, "rgba(255,255,255,.10)"); gr.addColorStop(0.35, "rgba(255,255,255,0)"); gr.addColorStop(0.55, "rgba(0,0,0,.16)"); gr.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = gr; g.fillRect(x, 10, 12, 198);
  }
  g.fillStyle = shade(base, 0.62); g.fillRect(0, 0, 1024, 10); g.fillRect(0, 206, 1024, 14); g.fillRect(0, 0, 14, 220); g.fillRect(1010, 0, 14, 220);
  g.fillStyle = "rgba(0,0,0,.35)"; g.fillRect(0, 0, 14, 14); g.fillRect(1010, 0, 14, 14); g.fillRect(0, 206, 14, 14); g.fillRect(1010, 206, 14, 14);
  for (let i = 0; i < 26; i++) { // pas və çirk axıntıları
    const x = r() * 1024, w = 2 + r() * 7, h = 20 + r() * 120, y = r() < 0.5 ? 10 : 206 - h;
    const gr = g.createLinearGradient(0, y, 0, y + h);
    gr.addColorStop(0, `rgba(${90 + r() * 40},${45 + r() * 20},20,${0.15 + r() * 0.25})`); gr.addColorStop(1, "rgba(80,40,20,0)");
    g.fillStyle = gr; g.fillRect(x, y, w, h);
  }
  const dirt = g.createLinearGradient(0, 120, 0, 220); dirt.addColorStop(0, "rgba(40,30,20,0)"); dirt.addColorStop(1, "rgba(40,30,20,.28)");
  g.fillStyle = dirt; g.fillRect(0, 120, 1024, 100);
  if (brand) {
    g.font = "bold 74px Grotesk, Inter, Arial"; g.fillStyle = brandColor; g.globalAlpha = 0.92; g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText(brand, 512, 112); g.globalAlpha = 1;
  }
  g.font = "600 17px JBM, monospace"; g.fillStyle = brand ? brandColor : "#f4f4f4"; g.textAlign = "left";
  g.fillText(`CIQU ${String(Math.floor(r() * 899999 + 100000))} ${Math.floor(r() * 10)}`, 820, 34); g.fillText("45G1", 820, 54);
  return c;
}
function endCanvas([base], seed) {
  const r = mulberry(seed + 99);
  const c = document.createElement("canvas"); c.width = 256; c.height = 256;
  const g = c.getContext("2d");
  g.fillStyle = shade(base, 0.92); g.fillRect(0, 0, 256, 256);
  g.fillStyle = shade(base, 0.6); g.fillRect(0, 0, 256, 12); g.fillRect(0, 242, 256, 14); g.fillRect(0, 0, 14, 256); g.fillRect(242, 0, 14, 256); g.fillRect(126, 12, 4, 230);
  for (let x = 20; x < 240; x += 9) { g.fillStyle = "rgba(0,0,0,.09)"; g.fillRect(x, 14, 4, 228); }
  g.strokeStyle = "#cfd3d6"; g.lineWidth = 4;
  for (const x of [46, 98, 158, 210]) { g.beginPath(); g.moveTo(x, 16); g.lineTo(x, 240); g.stroke(); g.fillStyle = "#b8bcc0"; g.fillRect(x - 7, 120, 14, 22); }
  g.fillStyle = "rgba(0,0,0,.35)"; for (const y of [40, 200]) { g.fillRect(14, y, 10, 14); g.fillRect(232, y, 10, 14); }
  for (let i = 0; i < 8; i++) { g.fillStyle = `rgba(95,50,25,${0.1 + r() * 0.2})`; g.fillRect(r() * 256, 120 + r() * 100, 3 + r() * 5, 30 + r() * 60); }
  return c;
}
function topCanvas([base], seed) {
  const r = mulberry(seed + 7);
  const c = document.createElement("canvas"); c.width = 1024; c.height = 220;
  const g = c.getContext("2d");
  g.fillStyle = shade(base, 1.05); g.fillRect(0, 0, 1024, 220);
  for (let x = 0; x < 1024; x += 64) { g.fillStyle = "rgba(0,0,0,.08)"; g.fillRect(x, 0, 3, 220); }
  for (let i = 0; i < 40; i++) { g.fillStyle = `rgba(60,50,40,${r() * 0.15})`; g.beginPath(); g.arc(r() * 1024, r() * 220, 8 + r() * 40, 0, 6.28); g.fill(); }
  g.fillStyle = "rgba(0,0,0,.4)"; g.fillRect(0, 0, 14, 220); g.fillRect(1010, 0, 14, 220);
  return c;
}
function corrugationNormal() {
  const c = document.createElement("canvas"); c.width = 1024; c.height = 4;
  const g = c.getContext("2d");
  for (let x = 0; x < 1024; x++) {
    const p = ((x - 14) % 12 + 12) % 12;
    const slope = x < 14 || x > 1010 ? 0 : Math.sin((p / 12) * Math.PI * 2) * 0.75;
    g.fillStyle = `rgb(${Math.round((slope * 0.5 + 0.5) * 255)},128,255)`; g.fillRect(x, 0, 1, 4);
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.NoColorSpace; return t;
}

let MATS = null;
export function containerMaterials(maxAniso = 8) {
  if (MATS) return MATS;
  const nrm = corrugationNormal(); nrm.anisotropy = maxAniso;
  const mk = (cv, srgb = true) => { const t = new THREE.CanvasTexture(cv); if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = maxAniso; return t; };
  MATS = VARIANTS.map((v, i) => {
    const common = { roughness: 0.72, metalness: 0.3, envMapIntensity: 0.55 };
    const side = new THREE.MeshStandardMaterial({ ...common, map: mk(sideCanvas(v, i * 13 + 1)), normalMap: nrm, normalScale: new THREE.Vector2(1.2, 1.2) });
    const end = new THREE.MeshStandardMaterial({ ...common, map: mk(endCanvas(v, i)) });
    const top = new THREE.MeshStandardMaterial({ ...common, map: mk(topCanvas(v, i)), roughness: 0.8 });
    return [end, end, top, top, side, side]; // BoxGeometry üzləri: +x,-x,+y,-y,+z,-z (uzun ox = X)
  });
  return MATS;
}

const CONT = { L: 12.19, H: 2.59, W: 2.44 };
// Konteyner yığınları: bays = [x mərkəzləri], hər bay üçün sıra və mərtəbə sayı
export function containerStacks({ bays, beam, deckY, tiers, maxAniso, seed = 1, skip = () => false }) {
  const r = mulberry(seed);
  const mats = containerMaterials(maxAniso);
  const geo = new THREE.BoxGeometry(CONT.L, CONT.H, CONT.W);
  const slots = mats.map(() => []);
  const rows = Math.floor((beam - 1.2) / (CONT.W + 0.08));
  bays.forEach((bx, bi) => {
    const tierMax = typeof tiers === "function" ? tiers(bi, bx) : tiers;
    for (let rI = 0; rI < rows; rI++) {
      const z = (rI - (rows - 1) / 2) * (CONT.W + 0.08);
      const edge = Math.abs(rI - (rows - 1) / 2) / ((rows - 1) / 2);
      let h = tierMax - (edge > 0.85 && r() < 0.5 ? 1 : 0) - (r() < 0.12 ? 1 + Math.floor(r() * 2) : 0);
      for (let t = 0; t < h; t++) {
        if (skip(bx, z)) continue;
        const v = Math.floor(r() * mats.length);
        slots[v].push([bx, deckY + 1.6 + CONT.H / 2 + t * (CONT.H + 0.02), z, 0.88 + r() * 0.2]);
      }
    }
  });
  const group = new THREE.Group();
  const m4 = new THREE.Matrix4(), c = new THREE.Color();
  slots.forEach((list, v) => {
    if (!list.length) return;
    const im = new THREE.InstancedMesh(geo, mats[v], list.length);
    list.forEach(([x, y, z, b], i) => { m4.makeTranslation(x, y, z); im.setMatrixAt(i, m4); im.setColorAt(i, c.setScalar(b)); });
    im.castShadow = true; im.receiveShadow = true;
    group.add(im);
  });
  // lashing körpüləri (bay-lar arası polad keçidlər)
  const steel = new THREE.MeshStandardMaterial({ color: "#8e979e", roughness: 0.55, metalness: 0.6 });
  const lb = new THREE.BoxGeometry(0.5, 5.4, beam * 0.96);
  const lashing = new THREE.InstancedMesh(lb, steel, bays.length + 1);
  bays.forEach((bx, i) => { m4.makeTranslation(bx - CONT.L / 2 - 0.45, deckY + 1.6 + 2.7, 0); lashing.setMatrixAt(i, m4); });
  m4.makeTranslation(bays[bays.length - 1] + CONT.L / 2 + 0.45, deckY + 1.6 + 2.7, 0); lashing.setMatrixAt(bays.length, m4);
  group.add(lashing);
  // lyuk qapaqları
  const hatchMat = new THREE.MeshStandardMaterial({ color: "#2e463d", roughness: 0.7, metalness: 0.2 });
  const hatch = new THREE.InstancedMesh(new THREE.BoxGeometry(CONT.L + 0.3, 1.6, beam * 0.86), hatchMat, bays.length);
  bays.forEach((bx, i) => { m4.makeTranslation(bx, deckY + 0.8, 0); hatch.setMatrixAt(i, m4); });
  group.add(hatch);
  return group;
}

// ---------------------------------------------------------------------------
// Üst tikili (yaşayış bloku + kapitan körpüsü + radar dirəyi + baca)
// ---------------------------------------------------------------------------
function windowsCanvas(levels, lit) {
  const c = document.createElement("canvas"); c.width = 512; c.height = 512;
  const g = c.getContext("2d");
  g.fillStyle = "#e9ecee"; g.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 60; i++) { g.fillStyle = `rgba(120,80,40,${Math.random() * 0.06})`; g.fillRect(Math.random() * 512, Math.random() * 512, 2 + Math.random() * 4, 30 + Math.random() * 80); }
  const lh = 512 / levels;
  for (let l = 0; l < levels; l++) {
    const y = l * lh + lh * 0.32;
    g.fillStyle = "rgba(0,0,0,.18)"; g.fillRect(0, l * lh, 512, 3);
    for (let x = 18; x < 500; x += 34) {
      const on = lit && Math.random() < 0.45;
      g.fillStyle = on ? `rgb(255,${200 + Math.random() * 40},${130 + Math.random() * 40})` : "#1b2a36";
      g.fillRect(x, y, 22, lh * 0.36);
      g.fillStyle = "rgba(255,255,255,.18)"; g.fillRect(x, y, 22, 2);
    }
  }
  return c;
}

export function superstructure({ B, deckY, levels = 6, maxAniso = 8, funnelColor = "#1f6fa3" }) {
  const grp = new THREE.Group();
  const lh = 2.9, W = B * 0.74, Lb = 15;
  const wallTex = new THREE.CanvasTexture(windowsCanvas(levels, false)); wallTex.colorSpace = THREE.SRGBColorSpace; wallTex.anisotropy = maxAniso;
  const litTex = new THREE.CanvasTexture(windowsCanvas(levels, true)); litTex.colorSpace = THREE.SRGBColorSpace;
  const white = new THREE.MeshStandardMaterial({ color: "#e8ebee", roughness: 0.6, metalness: 0.1 });
  const face = new THREE.MeshStandardMaterial({ map: wallTex, emissiveMap: litTex, emissive: new THREE.Color("#ffb46a"), emissiveIntensity: 0, roughness: 0.55 });
  const block = new THREE.Mesh(new THREE.BoxGeometry(Lb, levels * lh, W), [face, face, white, white, face, face]);
  block.position.set(0, deckY + (levels * lh) / 2, 0); block.castShadow = true;
  grp.add(block);
  // körpü (geniş qanadlarla)
  const bridgeY = deckY + levels * lh;
  const bridge = new THREE.Mesh(new THREE.BoxGeometry(Lb - 2, 3.4, B + 5), white); bridge.position.set(0.6, bridgeY + 1.7, 0); grp.add(bridge);
  const glass = new THREE.MeshStandardMaterial({ color: "#0f1a22", roughness: 0.08, metalness: 0.9, envMapIntensity: 1.2 });
  const band = new THREE.Mesh(new THREE.BoxGeometry(0.2, 1.4, B + 4.6), glass); band.position.set(0.6 + (Lb - 2) / 2 + 0.02, bridgeY + 2.0, 0); grp.add(band);
  const bandSide = band.clone(); bandSide.position.x = 0.6 - (Lb - 2) / 2 - 0.02; grp.add(bandSide);
  const roof = new THREE.Mesh(new THREE.BoxGeometry(Lb, 0.4, B + 5.6), white); roof.position.set(0.6, bridgeY + 3.6, 0); grp.add(roof);
  // radar dirəyi
  const mastMat = new THREE.MeshStandardMaterial({ color: "#d9dde0", roughness: 0.5, metalness: 0.4 });
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.55, 12, 10), mastMat); mast.position.set(-1, bridgeY + 9.6, 0); grp.add(mast);
  const yard = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.4, 9), mastMat); yard.position.set(-1, bridgeY + 12.5, 0); grp.add(yard);
  const radarMat = new THREE.MeshStandardMaterial({ color: "#f1f1ee", roughness: 0.4 });
  const radars = [];
  for (const [y, len] of [[bridgeY + 8.2, 6.5], [bridgeY + 13.8, 4.5]]) {
    const r = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.45, len), radarMat); r.position.set(-1, y, 0); grp.add(r); radars.push(r);
  }
  // baca
  const funnel = new THREE.Mesh(new RoundedBoxGeometry(9, 16, 7.5, 3, 1.2), new THREE.MeshStandardMaterial({ color: "#20262c", roughness: 0.6 }));
  funnel.position.set(-Lb / 2 - 7, deckY + levels * lh + 2, 0); funnel.castShadow = true; grp.add(funnel);
  const fb = new THREE.Mesh(new RoundedBoxGeometry(9.15, 3.2, 7.65, 2, 1.0), new THREE.MeshStandardMaterial({ color: funnelColor, roughness: 0.5 }));
  fb.position.copy(funnel.position).add(new THREE.Vector3(0, 3.5, 0)); grp.add(fb);
  // xilasetmə qayığı
  const boatMat = new THREE.MeshStandardMaterial({ color: "#ff6a13", roughness: 0.5 });
  for (const sz of [1, -1]) {
    const boat = new THREE.Mesh(new THREE.CapsuleGeometry(1.4, 6, 4, 10), boatMat); boat.rotation.z = Math.PI / 2; boat.scale.set(1, 1, 0.8);
    boat.position.set(-2, deckY + levels * lh * 0.55, sz * (W / 2 + 1.6)); grp.add(boat);
  }
  grp.userData = { face, radars, bridgeY, funnelTop: new THREE.Vector3(-Lb / 2 - 7, deckY + levels * lh + 10.5, 0), mastTop: new THREE.Vector3(-1, bridgeY + 15.5, 0) };
  return grp;
}

export function glowSprite(color, size, tex) {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false }));
  s.scale.setScalar(size); s.userData.baseSize = size;
  return s;
}

// ---------------------------------------------------------------------------
// Tam gəmi (aparıcı gəmi)
// ---------------------------------------------------------------------------
export function buildShip({ L = 300, B = 48, D = 25, T = 13, hullColor = "#1c2836", funnelColor = "#1f6fa3", seed = 3, maxAniso = 8, glow, accomX = -0.33, cargo = "containers" }) {
  const ship = new THREE.Group();
  const h = hullGeometry({ L, B, D, T, hullColor });
  const hullMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.3, envMapIntensity: 0.7 });
  const hull = new THREE.Mesh(h.hull, hullMat); hull.castShadow = true; hull.receiveShadow = true;
  const deck = new THREE.Mesh(h.deck, new THREE.MeshStandardMaterial({ color: cargo === "tanker" ? "#6e2c23" : "#3a4a45", roughness: 0.85 }));
  const transom = new THREE.Mesh(h.transom, new THREE.MeshStandardMaterial({ color: hullColor, roughness: 0.6, side: THREE.DoubleSide }));
  ship.add(hull, deck, transom);
  const ax = L * accomX;
  const sup = superstructure({ B, deckY: h.deckY, maxAniso, funnelColor });
  sup.position.x = ax; ship.add(sup);
  if (cargo === "tanker") {
    const pipeMat = new THREE.MeshStandardMaterial({ color: "#c9c2ae", roughness: 0.5, metalness: 0.5 });
    for (const z of [-3, -1.5, 0, 1.5, 3]) {
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, L * 0.62, 10), pipeMat); p.rotation.z = Math.PI / 2; p.position.set(L * 0.08, h.deckY + 1.2, z); ship.add(p);
    }
    const cat = new THREE.Mesh(new THREE.BoxGeometry(L * 0.62, 0.2, 2), pipeMat); cat.position.set(L * 0.08, h.deckY + 3, 0); ship.add(cat);
    const mani = new THREE.Mesh(new THREE.BoxGeometry(6, 4, B * 0.7), pipeMat); mani.position.set(L * 0.05, h.deckY + 2, 0); ship.add(mani);
  } else {
    const bays = [];
    for (let x = ax + 14; x < L / 2 - 26; x += 13.1) bays.push(x);
    for (let x = ax - 30; x > -L / 2 + 22; x -= 13.1) bays.push(x);
    ship.add(containerStacks({ bays, beam: B, deckY: h.deckY, maxAniso, seed, tiers: (bi, bx) => (bx > L / 2 - 60 ? 4 : bx < ax ? 5 : 6 + (bi % 3 === 0 ? 1 : 0)) }));
  }
  // bak (burun) qurğuları
  const fore = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.45, 14, 8), new THREE.MeshStandardMaterial({ color: "#d4d8db", roughness: 0.5 }));
  fore.position.set(L / 2 - 14, h.deckY + 9, 0); ship.add(fore);
  const lights = {};
  if (glow) {
    const add = (k, col, size, p) => { const s = glowSprite(col, size, glow); s.position.copy(p); ship.add(s); lights[k] = s; };
    add("mast", "#ffffff", 9, sup.userData.mastTop.clone().add(new THREE.Vector3(ax, 0, 0)));
    add("fore", "#ffffff", 8, new THREE.Vector3(L / 2 - 14, h.deckY + 16.5, 0));
    add("port", "#ff2b2b", 7, new THREE.Vector3(ax + 2, sup.userData.bridgeY + 2, B / 2 + 2.4));
    add("star", "#2bff6a", 7, new THREE.Vector3(ax + 2, sup.userData.bridgeY + 2, -B / 2 - 2.4));
    add("stern", "#fff2d0", 6, new THREE.Vector3(-L / 2 - 0.4, h.deckY + 2, 0));
    add("beacon", "#ff2020", 8, sup.userData.mastTop.clone().add(new THREE.Vector3(ax, 1.2, 0)));
  }
  ship.userData = { L, B, D, T, deckY: h.deckY, lights, sup, funnelTop: sup.userData.funnelTop.clone().add(new THREE.Vector3(ax, 0, 0)) };
  return ship;
}
