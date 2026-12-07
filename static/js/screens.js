// Körpü monitorlarının canlı məzmunu (canvas → 3D ekran teksturası)
import * as THREE from "three";

export const NAV = {
  hdg: 214.3, sog: 12.4, stw: 12.1, rot: 0.4, rudder: 0, wind: 9, windDir: 315, wave: 1.2, depth: 46,
  lat: 40.34, lon: 50.72, ships: "—", risk: "—", sec: "—", mode: "DEMO", model: "", news: [], palette: "day",
  targets: [{ id: "01", name: "CASPIAN LINE", brg: 23, rng: 0.41, cog: 214, sog: 12.3 }, { id: "02", name: "KHAZAR SPIRIT", brg: -38, rng: 1.6, cog: 32, sog: 9.1 },
    { id: "03", name: "PLATFORM-7", brg: -14, rng: 2.2, cog: 0, sog: 0 }, { id: "04", name: "PLATFORM-12", brg: 31, rng: 2.6, cog: 0, sog: 0 }],
};
const ROUTE = [[51.17, 43.65], [50.9, 43.2], [50.75, 42.2], [50.68, 41.1], [50.72, 40.55], [50.55, 40.2], [49.9, 40.0], [49.4, 39.94]];
const FONT = (w, s) => `${w} ${s}px JBM, ui-monospace, monospace`;
let LAND = null;
export function setLand(polys) {
  LAND = polys.filter((p) => p.some((r) => r.some(([lo, la]) => lo > 46 && lo < 56 && la > 37 && la < 46)));
}

function mk(w, h) {
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return { canvas: c, ctx: c.getContext("2d"), texture: t };
}

// ---------------------------------------------------------------------------
// RADAR (ARPA): əks-səda davamlılığı, sahil xətti, hədəflər
// ---------------------------------------------------------------------------
function radarScreen() {
  const s = mk(1024, 640);
  const echo = document.createElement("canvas"); echo.width = echo.height = 600;
  const eg = echo.getContext("2d");
  let prev = 0, coast = [], coastT = -99;
  const R = 290, cx = 320, cy = 320, RANGE = 3; // NM
  function coastPolar() {
    coast = [];
    if (!LAND) return;
    const kx = 60 * Math.cos((NAV.lat * Math.PI) / 180);
    for (const poly of LAND) for (const ring of poly) for (let i = 0; i < ring.length - 1; i++) {
      const [a, b] = [ring[i], ring[i + 1]];
      if (Math.abs(a[0] - NAV.lon) > 0.35 || Math.abs(a[1] - NAV.lat) > 0.25) continue;
      const steps = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) * 400);
      for (let k = 0; k < steps; k++) {
        const lo = a[0] + ((b[0] - a[0]) * k) / steps, la = a[1] + ((b[1] - a[1]) * k) / steps;
        const dx = (lo - NAV.lon) * kx, dy = (la - NAV.lat) * 60;
        const r = Math.hypot(dx, dy);
        if (r < RANGE * 1.02 * 4) coast.push([Math.atan2(dx, dy), r]);
      }
    }
  }
  s.draw = (t) => {
    const g = s.ctx;
    if (t - coastT > 6) { coastPolar(); coastT = t; }
    const sweep = (t * 1.25) % (Math.PI * 2);
    let a0 = prev, a1 = sweep; if (a1 < a0) a1 += Math.PI * 2; prev = sweep;
    // davamlılıq (afterglow)
    eg.fillStyle = "rgba(3,12,24,0.045)"; eg.fillRect(0, 0, 600, 600);
    const inSweep = (ang) => { let a = ((ang % 6.283) + 6.283) % 6.283; if (a < a0) a += 6.283; return a >= a0 && a <= a1; };
    eg.fillStyle = "#ffd23a";
    const hdgR = (NAV.hdg * Math.PI) / 180;
    for (let i = 0; i < 70; i++) { // dəniz dalğa küyü (sea clutter)
      const ang = a0 + Math.random() * (a1 - a0), rr = Math.pow(Math.random(), 2.2) * 0.25 * R * (0.6 + NAV.wave / 3);
      eg.globalAlpha = 0.25 + Math.random() * 0.5;
      eg.fillRect(300 + Math.sin(ang) * rr, 300 - Math.cos(ang) * rr, 2.4, 2.4);
    }
    eg.globalAlpha = 0.9;
    for (const [brg, r] of coast) { // sahil (north-up)
      if (r > RANGE || !inSweep(brg)) continue;
      const rr = (r / RANGE) * R;
      eg.fillRect(300 + Math.sin(brg) * rr - 1.5, 300 - Math.cos(brg) * rr - 1.5, 3 + Math.random() * 3, 3 + Math.random() * 2);
    }
    for (const tg of NAV.targets) {
      const brg = hdgR + (tg.brg * Math.PI) / 180;
      if (!inSweep(brg) || tg.rng > RANGE) continue;
      const rr = (tg.rng / RANGE) * R;
      eg.globalAlpha = 1; eg.beginPath(); eg.ellipse(300 + Math.sin(brg) * rr, 300 - Math.cos(brg) * rr, 4, 6, brg, 0, 6.28); eg.fill();
    }
    eg.globalAlpha = 1;
    // əsas ekran
    g.fillStyle = "#050d18"; g.fillRect(0, 0, 1024, 640);
    g.save(); g.beginPath(); g.arc(cx, cy, R, 0, 6.28); g.clip();
    g.fillStyle = "#03101f"; g.fillRect(cx - R, cy - R, R * 2, R * 2);
    g.drawImage(echo, cx - 300, cy - 300);
    const sw = g.createConicGradient ? g.createConicGradient(sweep - Math.PI / 2 - 0.7, cx, cy) : null;
    if (sw) { sw.addColorStop(0, "rgba(80,200,255,0)"); sw.addColorStop(0.11, "rgba(80,200,255,.16)"); sw.addColorStop(0.112, "rgba(80,200,255,0)"); g.fillStyle = sw; g.fillRect(cx - R, cy - R, R * 2, R * 2); }
    g.restore();
    g.strokeStyle = "rgba(120,200,255,.35)"; g.lineWidth = 1.2;
    for (let i = 1; i <= 3; i++) { g.beginPath(); g.arc(cx, cy, (R * i) / 3, 0, 6.28); g.stroke(); }
    g.strokeStyle = "#7fc8ff"; g.lineWidth = 2; g.beginPath(); g.arc(cx, cy, R, 0, 6.28); g.stroke();
    g.fillStyle = "#9fd8ff"; g.font = FONT(600, 15); g.textAlign = "center"; g.textBaseline = "middle";
    for (let d = 0; d < 360; d += 5) {
      const a = (d * Math.PI) / 180, l = d % 30 === 0 ? 14 : d % 10 === 0 ? 9 : 5;
      g.beginPath(); g.moveTo(cx + Math.sin(a) * R, cy - Math.cos(a) * R); g.lineTo(cx + Math.sin(a) * (R + l), cy - Math.cos(a) * (R + l)); g.stroke();
      if (d % 30 === 0) g.fillText(String(d).padStart(3, "0"), cx + Math.sin(a) * (R + 26), cy - Math.cos(a) * (R + 22));
    }
    g.strokeStyle = "#ffffff"; g.lineWidth = 1.6; g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + Math.sin(hdgR) * R, cy - Math.cos(hdgR) * R); g.stroke();
    g.setLineDash([6, 6]); g.strokeStyle = "#ff8ad8"; g.beginPath(); g.arc(cx, cy, R * 0.47, 0, 6.28); g.stroke(); g.setLineDash([]);
    for (const tg of NAV.targets) { // ARPA
      if (tg.rng > RANGE) continue;
      const brg = hdgR + (tg.brg * Math.PI) / 180, rr = (tg.rng / RANGE) * R, x = cx + Math.sin(brg) * rr, y = cy - Math.cos(brg) * rr;
      g.strokeStyle = tg.sog > 0 ? "#5dff9e" : "#c9d6e2"; g.lineWidth = 1.8; g.beginPath(); g.arc(x, y, 9, 0, 6.28); g.stroke();
      if (tg.sog > 0) { const c = (tg.cog * Math.PI) / 180; g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.sin(c) * tg.sog * 3, y - Math.cos(c) * tg.sog * 3); g.stroke(); }
      g.fillStyle = "#c8ffd9"; g.font = FONT(600, 12); g.textAlign = "left"; g.fillText(tg.id, x + 12, y - 10);
    }
    g.fillStyle = "#fff"; g.beginPath(); g.arc(cx, cy, 4, 0, 6.28); g.fill();
    // sağ panel
    panelText(g, 650, [
      ["X-BAND · ARPA · NORTH UP", "#7fc8ff"], [`RANGE  ${RANGE.toFixed(1)} NM   RINGS 1.0`, "#cfe7ff"],
      [`HDG    ${NAV.hdg.toFixed(1)}°`, "#ffffff"], [`SOG    ${NAV.sog.toFixed(1)} kn`, "#ffffff"], [`COG    ${(NAV.hdg - 0.6).toFixed(1)}°`, "#ffffff"],
      [`GAIN 72  SEA ${Math.round(30 + NAV.wave * 8)}  RAIN 10`, "#9fb6cc"], ["", ""], ["ARPA HƏDƏFLƏR", "#7fc8ff"],
      ...NAV.targets.slice(0, 4).map((tg) => [`${tg.id} ${tg.name.padEnd(13).slice(0, 13)} ${tg.rng.toFixed(2)}NM`, tg.sog ? "#5dff9e" : "#c9d6e2"]),
      ["", ""], [`CPA 01  0.38 NM  TCPA 24:10`, "#ffd23a"],
    ]);
    s.texture.needsUpdate = true;
  };
  return s;
}

function panelText(g, x, lines, y0 = 40, lh = 31) {
  g.fillStyle = "rgba(20,40,64,.55)"; g.fillRect(x - 14, 16, 1024 - x - 6, 608);
  g.strokeStyle = "rgba(120,200,255,.25)"; g.strokeRect(x - 14, 16, 1024 - x - 6, 608);
  g.textAlign = "left"; g.textBaseline = "middle";
  lines.forEach(([txt, col], i) => { g.fillStyle = col || "#fff"; g.font = FONT(600, i === 0 ? 16 : 17); g.fillText(txt, x, y0 + i * lh); });
}

// ---------------------------------------------------------------------------
// ECDIS: elektron naviqasiya xəritəsi
// ---------------------------------------------------------------------------
const PAL = {
  day: { sea: "#8ec5ea", shallow: "#6fb0e0", deep: "#a9d6f3", land: "#d8c27f", coast: "#7a6a3c", grid: "rgba(40,80,120,.18)", text: "#203040", ui: "#e8eef3", uiText: "#1d2b38", route: "#d6246b" },
  dusk: { sea: "#16344f", shallow: "#1f4b6e", deep: "#102a41", land: "#5d5236", coast: "#a08a52", grid: "rgba(160,200,240,.12)", text: "#c9d9e8", ui: "#0e1c2a", uiText: "#cfe3f4", route: "#ff5ab0" },
  night: { sea: "#061424", shallow: "#0b2338", deep: "#040e1a", land: "#2d281b", coast: "#6d5c34", grid: "rgba(160,200,240,.08)", text: "#8fa6bc", ui: "#08121c", uiText: "#9db6cc", route: "#c2338c" },
};
function ecdisScreen() {
  const s = mk(1024, 640);
  let layer = null, key = "";
  const view = () => { const w = 2.1, h = 1.3; return [NAV.lon - w * 0.45, NAV.lat - h * 0.4, NAV.lon + w * 0.55, NAV.lat + h * 0.6]; };
  s.draw = (t) => {
    const g = s.ctx, P = PAL[NAV.palette] || PAL.day, W = 760, H = 640;
    const bb = view();
    const px = (lo, la) => [((lo - bb[0]) / (bb[2] - bb[0])) * W, H - ((la - bb[1]) / (bb[3] - bb[1])) * H];
    const k = `${NAV.palette}|${bb.map((v) => v.toFixed(2)).join(",")}`;
    if (k !== key && LAND) {
      key = k; layer = document.createElement("canvas"); layer.width = W; layer.height = H;
      const lg = layer.getContext("2d");
      lg.fillStyle = P.deep; lg.fillRect(0, 0, W, H);
      const path = () => { lg.beginPath(); for (const poly of LAND) for (const ring of poly) { ring.forEach(([lo, la], i) => { const [x, y] = px(Math.max(bb[0] - 4, Math.min(bb[2] + 4, lo)), Math.max(bb[1] - 4, Math.min(bb[3] + 4, la))); i ? lg.lineTo(x, y) : lg.moveTo(x, y); }); lg.closePath(); } };
      for (const [w, c] of [[70, P.sea], [34, P.shallow]]) { path(); lg.lineJoin = "round"; lg.lineWidth = w; lg.strokeStyle = c; lg.stroke(); }
      path(); lg.fillStyle = P.land; lg.fill("evenodd"); lg.lineWidth = 1.4; lg.strokeStyle = P.coast; lg.stroke();
      lg.strokeStyle = P.grid; lg.lineWidth = 1; lg.font = FONT(400, 12); lg.fillStyle = P.text;
      for (let lo = Math.ceil(bb[0] * 4) / 4; lo < bb[2]; lo += 0.25) { const [x] = px(lo, 0); lg.beginPath(); lg.moveTo(x, 0); lg.lineTo(x, H); lg.stroke(); lg.fillText(`${lo.toFixed(2)}°E`, x + 3, H - 6); }
      for (let la = Math.ceil(bb[1] * 4) / 4; la < bb[3]; la += 0.25) { const [, y] = px(0, la); lg.beginPath(); lg.moveTo(0, y); lg.lineTo(W, y); lg.stroke(); lg.fillText(`${la.toFixed(2)}°N`, 4, y - 4); }
      // lövbər sahəsi və trafik ayırma zonası
      lg.setLineDash([8, 6]); lg.strokeStyle = "#c2338c"; lg.lineWidth = 2;
      lg.beginPath(); [[49.95, 40.25], [50.15, 40.25], [50.15, 40.12], [49.95, 40.12]].forEach(([lo, la], i) => { const [x, y] = px(lo, la); i ? lg.lineTo(x, y) : lg.moveTo(x, y); }); lg.closePath(); lg.stroke();
      lg.setLineDash([]); lg.fillStyle = "#c2338c"; lg.font = FONT(600, 12); const [ax, ay] = px(49.97, 40.19); lg.fillText("⚓ LÖVBƏR", ax, ay);
      lg.font = FONT(400, 11); lg.fillStyle = P.text;
      for (let i = 0; i < 80; i++) { const lo = bb[0] + Math.random() * (bb[2] - bb[0]), la = bb[1] + Math.random() * (bb[3] - bb[1]); const [x, y] = px(lo, la); lg.fillText(String(Math.round(20 + Math.random() * 600)), x, y); }
    }
    if (layer) g.drawImage(layer, 0, 0); else { g.fillStyle = P.deep; g.fillRect(0, 0, W, H); }
    // marşrut
    g.setLineDash([12, 6]); g.strokeStyle = P.route; g.lineWidth = 3; g.beginPath();
    ROUTE.forEach(([lo, la], i) => { const [x, y] = px(lo, la); i ? g.lineTo(x, y) : g.moveTo(x, y); }); g.stroke(); g.setLineDash([]);
    ROUTE.forEach(([lo, la], i) => { const [x, y] = px(lo, la); g.strokeStyle = P.route; g.lineWidth = 2; g.beginPath(); g.arc(x, y, 7, 0, 6.28); g.stroke(); g.fillStyle = P.route; g.font = FONT(600, 12); g.fillText(`WP${i + 1}`, x + 9, y - 8); });
    // AIS hədəfləri
    const kx = 60 * Math.cos((NAV.lat * Math.PI) / 180);
    for (const tg of NAV.targets) {
      const brg = ((NAV.hdg + tg.brg) * Math.PI) / 180;
      const lo = NAV.lon + (Math.sin(brg) * tg.rng) / kx, la = NAV.lat + (Math.cos(brg) * tg.rng) / 60;
      const [x, y] = px(lo, la);
      g.save(); g.translate(x, y); g.rotate((tg.cog * Math.PI) / 180);
      g.fillStyle = tg.sog ? "#18b45a" : "#7d8a96"; g.beginPath(); g.moveTo(0, -9); g.lineTo(6, 7); g.lineTo(-6, 7); g.closePath(); g.fill(); g.restore();
      g.fillStyle = P.text; g.font = FONT(600, 11); g.fillText(tg.name, x + 9, y + 4);
    }
    // öz gəmimiz
    const [sx, sy] = px(NAV.lon, NAV.lat), hr = (NAV.hdg * Math.PI) / 180;
    g.strokeStyle = "#111"; g.lineWidth = 2; g.beginPath(); g.arc(sx, sy, 9, 0, 6.28); g.stroke(); g.beginPath(); g.arc(sx, sy, 15, 0, 6.28); g.stroke();
    g.beginPath(); g.moveTo(sx, sy); g.lineTo(sx + Math.sin(hr) * 90, sy - Math.cos(hr) * 90); g.stroke();
    g.strokeStyle = "#1764c9"; g.setLineDash([5, 4]); g.beginPath(); g.moveTo(sx, sy); g.lineTo(sx + Math.sin(hr - 0.01) * 140, sy - Math.cos(hr - 0.01) * 140); g.stroke(); g.setLineDash([]);
    // yan panel
    g.fillStyle = P.ui; g.fillRect(W, 0, 1024 - W, 640);
    g.fillStyle = P.uiText; g.textAlign = "left"; g.textBaseline = "middle";
    const lat = `${Math.floor(NAV.lat)}°${((NAV.lat % 1) * 60).toFixed(2)}'N`, lon = `0${Math.floor(NAV.lon)}°${((NAV.lon % 1) * 60).toFixed(2)}'E`;
    [["ECDIS · S-57 ENC", 16], ["", 0], ["MÖVQE", 12], [lat, 20], [lon, 20], ["", 0], ["KURS / SÜRƏT", 12], [`${NAV.hdg.toFixed(1)}°  ${NAV.sog.toFixed(1)} kn`, 20], ["", 0],
      ["NÖVBƏTİ WP", 12], ["WP7 ƏLƏT PİLOT", 17], ["DTG 38.2 NM", 17], [`ETA ${eta()}`, 17], ["", 0], ["MİQYAS 1:250 000", 13], ["DƏRİNLİK m · WGS-84", 13]]
      .forEach(([tx, sz], i) => { g.font = FONT(sz > 14 ? 600 : 400, sz || 12); g.fillText(tx, W + 18, 30 + i * 36); });
    s.texture.needsUpdate = true;
  };
  return s;
}
function eta() { const d = new Date(Date.now() + 3.1 * 3600e3); return d.toLocaleTimeString("az-AZ", { timeZone: "Asia/Baku", hour: "2-digit", minute: "2-digit" }); }

// ---------------------------------------------------------------------------
// CONNING: kurs lenti, sükan, ROT, sürət, külək, dərinlik
// ---------------------------------------------------------------------------
function conningScreen() {
  const s = mk(1024, 640);
  const depth = Array.from({ length: 160 }, (_, i) => 46 + Math.sin(i / 9) * 4);
  let lastD = 0;
  s.draw = (t) => {
    const g = s.ctx;
    g.fillStyle = "#0a1119"; g.fillRect(0, 0, 1024, 640);
    // kurs lenti
    g.fillStyle = "#101b26"; g.fillRect(20, 20, 984, 90); g.strokeStyle = "#2c4a66"; g.strokeRect(20, 20, 984, 90);
    g.save(); g.beginPath(); g.rect(20, 20, 984, 90); g.clip();
    g.strokeStyle = "#cfe7ff"; g.fillStyle = "#cfe7ff"; g.textAlign = "center"; g.font = FONT(600, 18);
    for (let d = Math.floor(NAV.hdg) - 40; d <= NAV.hdg + 40; d++) {
      const x = 512 + (d - NAV.hdg) * 12;
      const L = d % 10 === 0 ? 30 : d % 5 === 0 ? 18 : 9;
      g.beginPath(); g.moveTo(x, 110); g.lineTo(x, 110 - L); g.stroke();
      if (d % 10 === 0) g.fillText(String(((d % 360) + 360) % 360).padStart(3, "0"), x, 50);
    }
    g.restore();
    g.fillStyle = "#ffb43a"; g.beginPath(); g.moveTo(512, 112); g.lineTo(502, 128); g.lineTo(522, 128); g.fill();
    g.fillStyle = "#ffffff"; g.font = FONT(600, 64); g.textAlign = "center"; g.fillText(`${NAV.hdg.toFixed(1)}°`, 512, 190);
    g.font = FONT(400, 16); g.fillStyle = "#8fb0cc"; g.fillText("GYRO HEADING", 512, 228);
    // sükan bucağı
    gauge(g, 180, 330, 120, -35, 35, NAV.rudder, "SÜKAN", `${NAV.rudder >= 0 ? "S" : "P"} ${Math.abs(NAV.rudder).toFixed(1)}°`, "#5dff9e");
    gauge(g, 844, 330, 120, -30, 30, NAV.rot, "ROT °/dəq", `${NAV.rot >= 0 ? "+" : ""}${NAV.rot.toFixed(1)}`, "#7fc8ff");
    // sürət
    big(g, 512, 300, `${NAV.sog.toFixed(1)}`, "kn SOG"); big(g, 512, 380, `${NAV.stw.toFixed(1)}`, "kn STW", 34);
    // külək
    const wx = 180, wy = 540;
    g.strokeStyle = "#2c4a66"; g.lineWidth = 2; g.beginPath(); g.arc(wx, wy, 70, 0, 6.28); g.stroke();
    const wd = ((NAV.windDir - NAV.hdg) * Math.PI) / 180;
    g.strokeStyle = "#ffd23a"; g.lineWidth = 4; g.beginPath(); g.moveTo(wx + Math.sin(wd) * 70, wy - Math.cos(wd) * 70); g.lineTo(wx + Math.sin(wd) * 18, wy - Math.cos(wd) * 18); g.stroke();
    g.fillStyle = "#cfe7ff"; g.font = FONT(600, 20); g.fillText(`${NAV.wind.toFixed(1)} m/s`, wx, wy + 4); g.font = FONT(400, 13); g.fillStyle = "#8fb0cc"; g.fillText("NİSBİ KÜLƏK", wx, wy + 92);
    // mühərriklər
    for (const [i, x] of [[0, 430], [1, 560]]) {
      const v = 0.72 + Math.sin(t * 0.7 + i) * 0.01;
      g.fillStyle = "#132233"; g.fillRect(x, 440, 40, 160); g.fillStyle = "#2ee6c5"; g.fillRect(x, 600 - 160 * v, 40, 160 * v);
      g.fillStyle = "#cfe7ff"; g.font = FONT(600, 15); g.fillText(`${Math.round(98 * v)} rpm`, x + 20, 620 - 160 * v - 14);
      g.fillStyle = "#8fb0cc"; g.font = FONT(400, 12); g.fillText(i ? "ME STB" : "ME PORT", x + 20, 625);
    }
    // dərinlik izi
    if (t - lastD > 0.2) { lastD = t; depth.shift(); depth.push(44 + Math.sin(t / 3) * 5 + Math.random() * 1.5); }
    NAV.depth = depth[depth.length - 1];
    const gx = 700, gy = 450, gw = 300, gh = 150;
    g.strokeStyle = "#2c4a66"; g.strokeRect(gx, gy, gw, gh);
    g.fillStyle = "rgba(255,180,58,.25)"; g.beginPath(); g.moveTo(gx, gy + gh);
    depth.forEach((d, i) => g.lineTo(gx + (i / (depth.length - 1)) * gw, gy + ((d - 30) / 30) * gh)); g.lineTo(gx + gw, gy + gh); g.fill();
    g.fillStyle = "#ffb43a"; g.font = FONT(600, 22); g.textAlign = "right"; g.fillText(`${NAV.depth.toFixed(1)} m`, gx + gw - 8, gy + 24);
    g.textAlign = "left"; g.fillStyle = "#8fb0cc"; g.font = FONT(400, 12); g.fillText("ECHO SOUNDER", gx + 8, gy + 18);
    s.texture.needsUpdate = true;
  };
  return s;
}
function gauge(g, cx, cy, r, min, max, v, label, txt, col) {
  g.strokeStyle = "#2c4a66"; g.lineWidth = 10; g.beginPath(); g.arc(cx, cy, r, Math.PI * 1.15, Math.PI * 1.85); g.stroke();
  const a = Math.PI * 1.5 + ((v - (min + max) / 2) / (max - min)) * Math.PI * 0.7;
  g.strokeStyle = col; g.lineWidth = 10; g.beginPath(); g.arc(cx, cy, r, Math.PI * 1.5, a, a < Math.PI * 1.5); g.stroke();
  g.strokeStyle = "#ffffff"; g.lineWidth = 3; g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + Math.cos(a) * (r - 18), cy + Math.sin(a) * (r - 18)); g.stroke();
  g.fillStyle = "#fff"; g.font = FONT(600, 24); g.textAlign = "center"; g.fillText(txt, cx, cy + 34);
  g.fillStyle = "#8fb0cc"; g.font = FONT(400, 13); g.fillText(label, cx, cy + 58);
}
function big(g, x, y, v, unit, size = 46) {
  g.fillStyle = "#fff"; g.font = FONT(600, size); g.textAlign = "center"; g.fillText(v, x, y);
  g.fillStyle = "#8fb0cc"; g.font = FONT(400, 13); g.fillText(unit, x, y + 24);
}

// ---------------------------------------------------------------------------
// CorridorIQ AI status ekranı
// ---------------------------------------------------------------------------
function aiScreen() {
  const s = mk(1024, 640);
  const corridor = [[0.06, 0.62], [0.2, 0.42], [0.36, 0.45], [0.47, 0.52], [0.52, 0.6], [0.6, 0.48], [0.72, 0.5], [0.86, 0.32], [0.95, 0.28]];
  s.draw = (t) => {
    const g = s.ctx;
    const bg = g.createLinearGradient(0, 0, 0, 640); bg.addColorStop(0, "#071423"); bg.addColorStop(1, "#04090f"); g.fillStyle = bg; g.fillRect(0, 0, 1024, 640);
    g.fillStyle = "#38d6ff"; g.font = "700 34px Grotesk, Inter, sans-serif"; g.textAlign = "left"; g.textBaseline = "middle"; g.fillText("CorridorIQ", 36, 50);
    g.font = FONT(600, 15); g.fillStyle = NAV.mode === "LIVE" ? "#36e39a" : "#ffb547"; g.fillText(`● ${NAV.mode}${NAV.model ? " · " + NAV.model : ""}`, 240, 52);
    g.fillStyle = "#8aa3bd"; g.font = FONT(400, 14); g.fillText("ORTA DƏHLİZ AI İDARƏETMƏ MƏRKƏZİ", 36, 86);
    // agentlər
    g.fillStyle = "#cfe7ff"; g.font = FONT(600, 15); g.fillText("AGENTLƏR 7/7 ONLINE", 36, 130);
    for (let i = 0; i < 7; i++) {
      const on = Math.sin(t * 3 + i * 1.3) > -0.2;
      g.fillStyle = on ? ["#ffd36b", "#38d6ff", "#4aa8ff", "#a98bff", "#2ee6c5", "#ff8a5c", "#36e39a"][i] : "#1d3448";
      g.fillRect(36 + i * 44, 150, 32, 32);
    }
    const tiles = [["AKTİV YÜKLƏR", NAV.ships, "#ffffff"], ["RİSK ALTINDA", NAV.risk, "#ffb547"], ["BLOKLANAN HÜCUM", NAV.sec, "#ff6b78"], ["XƏZƏR DALĞA", `${NAV.wave.toFixed(1)} m`, "#38d6ff"]];
    tiles.forEach(([k, v, c], i) => {
      const x = 36 + (i % 2) * 232, y = 210 + Math.floor(i / 2) * 120;
      g.fillStyle = "rgba(20,50,80,.5)"; g.fillRect(x, y, 214, 104); g.strokeStyle = "rgba(110,205,255,.25)"; g.strokeRect(x, y, 214, 104);
      g.fillStyle = "#8aa3bd"; g.font = FONT(600, 13); g.fillText(k, x + 14, y + 24);
      g.fillStyle = c; g.font = "700 44px Grotesk, Inter, sans-serif"; g.fillText(String(v), x + 14, y + 70);
    });
    // mini dəhliz xəritəsi
    const mx = 520, my = 120, mw = 470, mh = 330;
    g.strokeStyle = "rgba(110,205,255,.25)"; g.strokeRect(mx, my, mw, mh);
    g.strokeStyle = "#2ee6c5"; g.lineWidth = 3; g.beginPath(); corridor.forEach(([u, v], i) => { const x = mx + u * mw, y = my + v * mh; i ? g.lineTo(x, y) : g.moveTo(x, y); }); g.stroke();
    for (let k = 0; k < 6; k++) {
      const f = ((t * 0.04 + k / 6) % 1) * (corridor.length - 1), i = Math.floor(f), r = f - i;
      const [u1, v1] = corridor[i], [u2, v2] = corridor[Math.min(i + 1, corridor.length - 1)];
      g.fillStyle = k % 3 ? "#38d6ff" : "#ffb547"; g.beginPath(); g.arc(mx + (u1 + (u2 - u1) * r) * mw, my + (v1 + (v2 - v1) * r) * mh, 6, 0, 6.28); g.fill();
    }
    g.fillStyle = "#cfe7ff"; g.font = FONT(600, 13); g.fillText("SİAN", mx + 0.95 * mw - 50, my + 0.28 * mh - 18); g.fillText("DUYSBURQ", mx + 8, my + 0.62 * mh + 26); g.fillText("BAKI", mx + 0.52 * mw + 6, my + 0.6 * mh + 18);
    // xəbər lenti
    g.fillStyle = "rgba(20,50,80,.5)"; g.fillRect(36, 470, 954, 130);
    g.fillStyle = "#38d6ff"; g.font = FONT(600, 13); g.fillText("RİSK KƏŞFİYYATI", 54, 494);
    const items = NAV.news.length ? NAV.news : ["Xəbərlər yüklənir…"];
    const i0 = Math.floor(t / 4) % items.length;
    g.fillStyle = "#e3eef8"; g.font = "600 21px Inter, sans-serif";
    for (let k = 0; k < 3; k++) g.fillText(("› " + items[(i0 + k) % items.length]).slice(0, 72), 54, 528 + k * 30);
    g.fillStyle = "#2ee6c5"; g.font = FONT(600, 13); g.textAlign = "right"; g.fillText("AGENT KOMANDASINI AÇ  →", 990, 52);
    s.texture.needsUpdate = true;
  };
  return s;
}

// ---------------------------------------------------------------------------
// Tavan LED paneli
// ---------------------------------------------------------------------------
function overheadScreen() {
  const s = mk(2048, 56);
  s.draw = () => {
    const g = s.ctx;
    g.fillStyle = "#050608"; g.fillRect(0, 0, 2048, 56);
    const time = new Date().toLocaleTimeString("az-AZ", { timeZone: "Asia/Baku", hour12: false });
    const segs = [["WIND m/s", NAV.wind.toFixed(1)], ["W.DIR", String(Math.round(NAV.windDir)).padStart(3, "0")], ["HDG", NAV.hdg.toFixed(1)], ["ROT", (NAV.rot >= 0 ? "+" : "") + NAV.rot.toFixed(1)], ["STW kn", NAV.stw.toFixed(1)], ["DEPTH m", NAV.depth.toFixed(1)], ["BAKI", time]];
    const w = 2048 / segs.length;
    segs.forEach(([l, v], i) => {
      const x = i * w;
      g.fillStyle = "#0c0f12"; g.fillRect(x + 8, 6, w - 16, 44); g.strokeStyle = "#1c242c"; g.strokeRect(x + 8, 6, w - 16, 44);
      g.fillStyle = "#6c7680"; g.font = FONT(600, 14); g.textAlign = "left"; g.textBaseline = "middle"; g.fillText(l, x + 18, 28);
      g.font = FONT(600, 32); g.textAlign = "right";
      g.fillStyle = "rgba(255,120,20,.09)"; g.fillText(v.replace(/[0-9]/g, "8"), x + w - 18, 30);
      g.fillStyle = "#ff9a2e"; g.fillText(v, x + w - 18, 30);
    });
    s.texture.needsUpdate = true;
  };
  return s;
}

export function createScreens() {
  return { radar: radarScreen(), ecdis: ecdisScreen(), conning: conningScreen(), ai: aiScreen(), overhead: overheadScreen() };
}
