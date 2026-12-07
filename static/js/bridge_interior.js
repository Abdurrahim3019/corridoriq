// Kapitan körpüsünün interyeri: pəncərə çərçivələri, konsol, monitorlar, tavan paneli, sükan, qollar, düymələr, silgəclər
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

const FRONT_Z = -2.9, SILL = 1.02, TOP = 2.98, CEIL = 3.16, HALF_W = 5.3;

export function buildInterior({ screens, glowTex }) {
  const g = new THREE.Group();
  const wall = new THREE.MeshStandardMaterial({ color: "#27313b", roughness: 0.7, metalness: 0.2, envMapIntensity: 0.35 });
  const darkWall = new THREE.MeshStandardMaterial({ color: "#1a2129", roughness: 0.7, metalness: 0.2 });
  const frameMat = new THREE.MeshStandardMaterial({ color: "#11161b", roughness: 0.45, metalness: 0.55 });
  const consoleMat = new THREE.MeshStandardMaterial({ color: "#232b34", roughness: 0.5, metalness: 0.3, envMapIntensity: 0.45 });
  const consoleTop = new THREE.MeshStandardMaterial({ color: "#20272f", roughness: 0.45, metalness: 0.25, envMapIntensity: 0.4 });
  const floorMat = new THREE.MeshStandardMaterial({ color: "#14181c", roughness: 0.9 });
  const add = (geo, mat, pos, rot, shadow = true) => {
    const m = new THREE.Mesh(geo, mat); m.position.set(...pos); if (rot) m.rotation.set(...rot);
    m.castShadow = shadow; m.receiveShadow = true; g.add(m); return m;
  };

  // döşəmə, tavan
  add(new THREE.PlaneGeometry(12, 8).rotateX(-Math.PI / 2), floorMat, [0, 0, 0], null, false);
  const ceil = add(new THREE.PlaneGeometry(12, 8).rotateX(Math.PI / 2), darkWall, [0, CEIL, 0], null, false);
  ceil.castShadow = true;
  const ledMat = new THREE.MeshBasicMaterial({ color: new THREE.Color("#dfefff").multiplyScalar(1.4) });
  for (const x of [-3, 0, 3]) add(new THREE.PlaneGeometry(1.6, 0.12).rotateX(Math.PI / 2), ledMat, [x, CEIL - 0.005, -0.6], null, false);
  g.userData.ledMat = ledMat;

  // ön divar: pəncərə altı panel + üst tir
  const front = new THREE.Group(); front.position.z = FRONT_Z; g.add(front);
  front.rotation.x = 0.0;
  const lower = new THREE.Mesh(new THREE.BoxGeometry(HALF_W * 2, SILL, 0.25), wall); lower.position.set(0, SILL / 2, 0); lower.castShadow = lower.receiveShadow = true; front.add(lower);
  const header = new THREE.Mesh(new THREE.BoxGeometry(HALF_W * 2, CEIL - TOP + 0.05, 0.3), wall); header.position.set(0, (TOP + CEIL) / 2, 0); header.castShadow = true; front.add(header);
  const sill = new THREE.Mesh(new THREE.BoxGeometry(HALF_W * 2, 0.06, 0.45), frameMat); sill.position.set(0, SILL + 0.02, 0.05); sill.castShadow = true; front.add(sill);
  // pəncərə dirəkləri (meyilli)
  const winH = TOP - SILL;
  const tilt = 0.16;
  for (const x of [-HALF_W, -3.55, -1.45, 1.45, 3.55, HALF_W]) {
    const w = Math.abs(x) === HALF_W ? 0.32 : 0.13;
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, winH / Math.cos(tilt), 0.22), frameMat);
    m.position.set(x, SILL + winH / 2, -Math.tan(tilt) * winH / 2); m.rotation.x = -tilt; m.castShadow = true; front.add(m);
  }
  const topRail = new THREE.Mesh(new THREE.BoxGeometry(HALF_W * 2, 0.09, 0.26), frameMat); topRail.position.set(0, TOP, -Math.tan(tilt) * winH); topRail.castShadow = true; front.add(topRail);
  // şüşə (cüzi əks + yağış damcıları üçün alpha)
  const glassMat = new THREE.MeshStandardMaterial({ color: "#b8cad6", transparent: true, opacity: 0.06, roughness: 0.04, metalness: 0.0, envMapIntensity: 1.6, depthWrite: false });
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(HALF_W * 2, winH / Math.cos(tilt)), glassMat);
  glass.position.set(0, SILL + winH / 2, -Math.tan(tilt) * winH / 2 - 0.02); glass.rotation.x = -tilt; front.add(glass);
  const dropsMat = new THREE.MeshBasicMaterial({ map: dropsTexture(), transparent: true, opacity: 0, depthWrite: false, color: "#dfe9f1" });
  const drops = new THREE.Mesh(new THREE.PlaneGeometry(HALF_W * 2, winH / Math.cos(tilt)), dropsMat);
  drops.position.copy(glass.position).add(new THREE.Vector3(0, 0, 0.01)); drops.rotation.x = -tilt; front.add(drops);
  // silgəclər (yağışda işləyir)
  const wipers = [];
  for (const x of [-2.5, 0, 2.5]) {
    const piv = new THREE.Group(); piv.position.set(x, SILL + 0.05, -0.02 - Math.tan(tilt) * 0.05); piv.rotation.x = -tilt;
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.03, 1.05, 0.02), frameMat); arm.position.y = 0.52; arm.position.z = -0.06;
    piv.add(arm); piv.rotation.z = 1.25; front.add(piv); wipers.push(piv);
  }

  // yan divarlar və yan pəncərələr
  for (const s of [1, -1]) {
    const side = new THREE.Group(); side.position.x = s * HALF_W; g.add(side);
    const lw = new THREE.Mesh(new THREE.BoxGeometry(0.25, SILL, 6), wall); lw.position.set(0, SILL / 2, -0.1); lw.receiveShadow = true; side.add(lw);
    const hw = new THREE.Mesh(new THREE.BoxGeometry(0.3, CEIL - TOP + 0.05, 6), wall); hw.position.set(0, (TOP + CEIL) / 2, -0.1); side.add(hw);
    for (const z of [-2.85, -1.0, 0.9, 2.8]) { const p = new THREE.Mesh(new THREE.BoxGeometry(0.2, winH, 0.14), frameMat); p.position.set(0, SILL + winH / 2, z); side.add(p); }
  }

  // ---------------- Konsol ----------------
  const cons = new THREE.Group(); g.add(cons);
  const base = new THREE.Mesh(new RoundedBoxGeometry(9.6, 0.86, 0.78, 3, 0.04), consoleMat); base.position.set(0, 0.43, -2.32); base.castShadow = base.receiveShadow = true; cons.add(base);
  // maili iş səthi
  const slant = new THREE.Mesh(new RoundedBoxGeometry(9.6, 0.05, 0.62, 2, 0.02), consoleTop); slant.position.set(0, 0.93, -2.1); slant.rotation.x = 0.22; slant.receiveShadow = true; cons.add(slant);
  const shelf = new THREE.Mesh(new RoundedBoxGeometry(9.6, 0.08, 0.36, 2, 0.02), consoleMat); shelf.position.set(0, 1.0, -2.62); shelf.receiveShadow = true; cons.add(shelf);
  const kick = new THREE.Mesh(new THREE.BoxGeometry(9.5, 0.1, 0.05), new THREE.MeshStandardMaterial({ color: "#0b0e11" })); kick.position.set(0, 0.05, -1.92); cons.add(kick);
  // konsolun ön paneli: qapaqlar, tikişlər, havalandırma, LED zolaq
  const seamMat = new THREE.MeshStandardMaterial({ color: "#2a333c", roughness: 0.8, metalness: 0.1 });
  for (let x = -4.2; x <= 4.21; x += 1.05) { const sm = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.66, 0.01), seamMat); sm.position.set(x, 0.46, -1.925); cons.add(sm); }
  const seamH = new THREE.Mesh(new THREE.BoxGeometry(9.4, 0.012, 0.01), seamMat); seamH.position.set(0, 0.8, -1.925); cons.add(seamH);
  for (let x = -3.7; x <= 3.71; x += 2.1) for (let k = 0; k < 6; k++) { const v = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.012, 0.01), new THREE.MeshStandardMaterial({ color: "#0c1014" })); v.position.set(x, 0.22 + k * 0.03, -1.924); cons.add(v); }
  const ledStrip = new THREE.Mesh(new THREE.BoxGeometry(9.5, 0.008, 0.008), new THREE.MeshBasicMaterial({ color: new THREE.Color("#2ee6c5").multiplyScalar(2.2) })); ledStrip.position.set(0, 0.875, -1.92); cons.add(ledStrip);
  for (let x = -4.0; x <= 4.01; x += 2.0) { const plate = new THREE.Mesh(new THREE.PlaneGeometry(0.22, 0.05), new THREE.MeshStandardMaterial({ color: "#7d8995", roughness: 0.5, metalness: 0.6 })); plate.position.set(x + 0.5, 0.72, -1.919); cons.add(plate); }

  // monitorlar
  const monitors = [];
  const bezelMat = new THREE.MeshStandardMaterial({ color: "#0a0d10", roughness: 0.28, metalness: 0.6 });
  const defs = [
    { key: "radar", x: -2.95, w: 0.82, h: 0.52 }, { key: "ecdis", x: -1.55, w: 0.98, h: 0.6 },
    { key: "conning", x: 1.5, w: 0.82, h: 0.52 }, { key: "ai", x: 2.92, w: 0.82, h: 0.52 },
  ];
  for (const d of defs) {
    const grp = new THREE.Group(); grp.position.set(d.x, 0.99 + (d.h / 2) * Math.cos(0.3), -2.6 - (d.h / 2) * Math.sin(0.3)); grp.rotation.x = -0.3;
    grp.rotation.y = -d.x * 0.045;
    const bezel = new THREE.Mesh(new RoundedBoxGeometry(d.w + 0.06, d.h + 0.06, 0.05, 2, 0.012), bezelMat); bezel.castShadow = true; grp.add(bezel);
    const mat = new THREE.MeshBasicMaterial({ map: screens[d.key].texture, toneMapped: true });
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(d.w, d.h), mat); scr.position.z = 0.027; grp.add(scr);
    const sheen = new THREE.Mesh(new THREE.PlaneGeometry(d.w, d.h), new THREE.MeshStandardMaterial({ color: "#ffffff", transparent: true, opacity: 0.035, roughness: 0.3, metalness: 0.4, depthWrite: false }));
    sheen.position.z = 0.03; grp.add(sheen);
    const stand = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.12, 0.06), bezelMat); stand.position.set(0, -d.h / 2 - 0.05, -0.02); grp.add(stand);
    scr.userData = { screen: d.key, gain: d.key === "ecdis" ? 0.72 : 1 };
    cons.add(grp); monitors.push(scr);
  }
  // sükan dayağı + kiçik sükan
  const helm = new THREE.Group(); helm.position.set(0, 1.03, -1.7); helm.rotation.x = -0.62; cons.add(helm);
  const chrome = new THREE.MeshStandardMaterial({ color: "#c9cfd4", roughness: 0.18, metalness: 1 });
  const rubber = new THREE.MeshStandardMaterial({ color: "#121416", roughness: 0.6 });
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.018, 14, 48), rubber); rim.castShadow = true; helm.add(rim);
  for (let k = 0; k < 3; k++) { const sp = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.17), chrome); sp.rotation.z = (k * Math.PI * 2) / 3; sp.position.set(Math.sin((k * Math.PI * 2) / 3) * -0.085, Math.cos((k * Math.PI * 2) / 3) * 0.085, 0); helm.add(sp); }
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.05, 20), chrome); hub.rotation.x = Math.PI / 2; helm.add(hub);
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.2, 12), chrome); shaft.rotation.x = Math.PI / 2; shaft.position.z = -0.1; helm.add(shaft);
  const col = new THREE.Mesh(new RoundedBoxGeometry(0.5, 0.86, 0.42, 2, 0.03), consoleMat); col.position.set(0, 0.43, -1.98); col.castShadow = true; cons.add(col);
  // mühərrik telqrafı qolları
  for (const [x, c] of [[0.62, "#c33"], [0.78, "#2a6"]]) {
    const slot = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.01, 0.22), rubber); slot.position.set(x, 0.952, -2.08); slot.rotation.x = 0.22; cons.add(slot);
    const lever = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.16), chrome); lever.position.set(x, 1.03, -2.1); lever.rotation.x = -0.35; cons.add(lever);
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.024, 16, 12), new THREE.MeshStandardMaterial({ color: c, roughness: 0.3 })); knob.position.set(x, 1.105, -2.07); cons.add(knob);
  }
  // trekbol + VHF dəstəyi + kofe fincanı + jurnal
  const tb = new THREE.Mesh(new THREE.SphereGeometry(0.035, 20, 16), new THREE.MeshStandardMaterial({ color: "#333a40", roughness: 0.2, metalness: 0.4 })); tb.position.set(-2.5, 0.965, -1.98); cons.add(tb);
  const vhf = new THREE.Mesh(new RoundedBoxGeometry(0.07, 0.04, 0.2, 2, 0.015), rubber); vhf.position.set(-0.75, 0.955, -2.0); vhf.rotation.set(0.22, 0.3, 0); cons.add(vhf);
  const mug = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.036, 0.1, 24), new THREE.MeshStandardMaterial({ color: "#f2f2ee", roughness: 0.35 })); mug.position.set(2.45, 1.09, -2.66); mug.castShadow = true; cons.add(mug);
  const handle = new THREE.Mesh(new THREE.TorusGeometry(0.025, 0.007, 8, 16), mug.material); handle.position.set(2.495, 1.09, -2.66); handle.rotation.y = Math.PI / 2; cons.add(handle);
  const book = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.03, 0.23), new THREE.MeshStandardMaterial({ color: "#1d3b5a", roughness: 0.8 })); book.position.set(-0.45, 0.948, -2.02); book.rotation.set(0.22, -0.2, 0); cons.add(book);

  // düymə panelləri (instansiyalı, bəziləri yanıb-sönür)
  const btnGeo = new THREE.CylinderGeometry(0.011, 0.011, 0.01, 12);
  const btnMat = new THREE.MeshBasicMaterial({ color: "#ffffff" });
  const spots = [];
  for (const [cx, n] of [[-2.55, 18], [-0.6, 14], [0.45, 10], [2.35, 16], [-4.2, 12], [4.1, 12]]) {
    for (let i = 0; i < n; i++) spots.push([cx + (i % 6) * 0.05 - 0.12, Math.floor(i / 6)]);
  }
  const btns = new THREE.InstancedMesh(btnGeo, btnMat, spots.length);
  const palette = ["#39ff8a", "#ffb02e", "#ff3b3b", "#d8f0ff", "#3aa0ff", "#39ff8a", "#39ff8a"];
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.22, 0, 0)), s1 = new THREE.Vector3(1, 1, 1);
  const btnColors = [];
  spots.forEach(([x, row], i) => {
    const z = -2.0 - row * 0.06, y = 0.94 + row * 0.0134;
    m4.compose(new THREE.Vector3(x, y, z), q, s1); btns.setMatrixAt(i, m4);
    const c = new THREE.Color(palette[Math.floor(Math.random() * palette.length)]).multiplyScalar(1.8 + Math.random());
    btnColors.push(c); btns.setColorAt(i, c);
  });
  cons.add(btns);

  // tavan alət paneli (pəncərənin yuxarısında)
  const over = new THREE.Group(); over.position.set(0, CEIL - 0.11, -2.7); g.add(over);
  const overBox = new THREE.Mesh(new RoundedBoxGeometry(5.0, 0.2, 0.36, 2, 0.03), consoleMat); over.add(overBox);
  const overScr = new THREE.Mesh(new THREE.PlaneGeometry(4.7, 0.128), new THREE.MeshBasicMaterial({ map: screens.overhead.texture }));
  overScr.position.set(0, -0.03, 0.185); overScr.rotation.x = -0.55; over.add(overScr);
  g.userData.overScr = overScr;

  // interyer işıqları (gecə)
  const warm = new THREE.PointLight("#ffd2a0", 0, 9, 2); warm.position.set(-1.6, 2.1, 0.6); g.add(warm);
  const cool = new THREE.PointLight("#9fc8ff", 0, 9, 2); cool.position.set(2.2, 1.9, 0.4); g.add(cool);
  const screenGlow = new THREE.PointLight("#7fd3ff", 0, 5, 2); screenGlow.position.set(0, 1.4, -2.2); g.add(screenGlow);

  g.traverse((o) => o.layers.set(1));
  g.userData = { ...g.userData, monitors, btns, btnColors, wipers, dropsMat, glassMat, lights: { warm, cool, screenGlow }, helm };
  return g;
}

function dropsTexture() {
  const c = document.createElement("canvas"); c.width = 1024; c.height = 256;
  const g = c.getContext("2d");
  g.clearRect(0, 0, 1024, 256);
  for (let i = 0; i < 900; i++) {
    const x = Math.random() * 1024, y = Math.random() * 256, r = 0.6 + Math.random() ** 3 * 4;
    const grd = g.createRadialGradient(x - r * 0.3, y - r * 0.3, 0, x, y, r);
    grd.addColorStop(0, "rgba(255,255,255,.85)"); grd.addColorStop(0.5, "rgba(200,220,235,.35)"); grd.addColorStop(1, "rgba(120,150,170,0)");
    g.fillStyle = grd; g.beginPath(); g.ellipse(x, y, r, r * (1 + Math.random() * 0.5), 0, 0, 6.28); g.fill();
    if (r > 2.6 && Math.random() < 0.5) { g.strokeStyle = "rgba(220,235,245,.25)"; g.lineWidth = r * 0.5; g.beginPath(); g.moveTo(x, y); g.lineTo(x + (Math.random() - 0.5) * 3, y + 10 + Math.random() * 30); g.stroke(); }
  }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export const INTERIOR = { FRONT_Z, SILL, TOP, CEIL, HALF_W };
