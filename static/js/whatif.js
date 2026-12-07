// 5. "Nə olarsa?" simulyatoru: fırtına / liman bağlanması / sərhəd tıxacı / Qırmızı dəniz, portfelə təsir
import { api, countUp, fmt, state, takeIntent, toast } from "./app.js";
import { C, barList } from "./charts.js";
import { createMap, positionAt } from "./maps.js";

let map, kind = "port_closure", ships = [], effect = null, running = false, canvas, ctx, rerouteAnim = [], lastRes = null, lastBody = null;
const PORTS = [["aktau", "Aktau limanı"], ["alat", "Bakı limanı (Ələt)"], ["turkmenbashi", "Türkmənbaşı limanı"], ["poti", "Poti limanı"], ["rotterdam", "Rotterdam limanı"]];
const ZONES = [["caspian", "Xəzər dənizi"], ["black_sea", "Qara dəniz"], ["atlantic", "Biskay körfəzi"]];
const BORDERS = [["tbilisi", "Qırmızı Körpü (AZ–GE)"], ["khorgos", "Xorqos (CN–KZ)"], ["kars", "Qars (GE–TR)"], ["astara", "Astara (IR–AZ)"]];
const CAPE = [[43.4, 12.6], [52.5, 12.6], [53, 5], [45, -12], [40, -25], [33, -34], [20, -35.5], [15, -30], [10, -15], [5, 0], [-5, 2], [-18, 12], [-20, 25], [-12, 36], [-10.5, 44], [-5, 48.5], [1.8, 51.2], [4.1, 51.95]];

export async function init() {
  map = await createMap("sim-map", { center: [46, 38], zoom: 3.4 });
  canvas = document.getElementById("storm-canvas"); ctx = canvas.getContext("2d");
  map.addSource("sroutes", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  map.addLayer({ id: "sroutes", type: "line", source: "sroutes", paint: { "line-color": ["get", "c"], "line-width": ["case", ["get", "hit"], 2, 1.2], "line-opacity": ["case", ["get", "hit"], 0.85, 0.3] } });
  map.addSource("cape", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  map.addLayer({ id: "cape", type: "line", source: "cape", paint: { "line-color": "#ffb547", "line-width": 2, "line-dasharray": [2, 2], "line-opacity": 0.8 } });
  map.addSource("rer", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  map.addLayer({ id: "rer-glow", type: "line", source: "rer", paint: { "line-color": "#2ee6c5", "line-width": 10, "line-blur": 7, "line-opacity": 0.45 } });
  map.addLayer({ id: "rer", type: "line", source: "rer", layout: { "line-cap": "round" }, paint: { "line-color": "#7fffe6", "line-width": 2.6 } });
  map.addSource("impact", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  map.addLayer({ id: "impact", type: "line", source: "impact", layout: { "line-cap": "round" }, paint: { "line-color": "#ff6b78", "line-width": 1.8, "line-opacity": 0.85, "line-dasharray": [0, 4, 3] } });
  map.addSource("sveh", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  map.addLayer({ id: "sveh-pulse", type: "circle", source: "sveh", filter: ["get", "hit"], paint: { "circle-radius": 16, "circle-color": "#ff4d5e", "circle-opacity": 0.2 } });
  map.addLayer({ id: "sveh", type: "symbol", source: "sveh", layout: { "icon-image": ["get", "icon"], "icon-rotate": ["get", "b"], "icon-rotation-alignment": "map", "icon-allow-overlap": true } });
  document.querySelectorAll(".scn").forEach((el) => el.onclick = () => { kind = el.dataset.kind; paintScn(); });
  const days = document.getElementById("days");
  days.oninput = () => (document.getElementById("days-v").textContent = days.value);
  document.getElementById("sim-run").onclick = run;
  paintScn();
  await refresh();
  addEventListener("resize", sizeCanvas); sizeCanvas();
}

function sizeCanvas() { const r = canvas.getBoundingClientRect(); canvas.width = r.width * devicePixelRatio; canvas.height = r.height * devicePixelRatio; }

function paintScn() {
  document.querySelectorAll(".scn").forEach((el) => el.classList.toggle("on", el.dataset.kind === kind));
  const opts = kind === "port_closure" ? PORTS : kind === "storm" ? ZONES : kind === "border" ? BORDERS : null;
  document.getElementById("scn-param").innerHTML = opts ? `<label class="f">${kind === "storm" ? "Zona" : kind === "border" ? "Keçid məntəqəsi" : "Liman"}</label>
    <select class="input" id="scn-sel">${opts.map(([v, n]) => `<option value="${v}">${n}</option>`).join("")}</select>` : `<div class="muted" style="font-size:12px">Süveyş üzərindən gedən yüklər Ümid burnu ətrafından dolanır (+11 gün).</div>`;
}

export async function refresh() {
  ships = await api("/api/shipments");
  paintShips(null);
}

export function show() {
  map?.resize(); sizeCanvas(); if (!running) { running = true; requestAnimationFrame(loop); }
  const it = takeIntent("whatif");
  if (it?.scenario) {
    const sc = it.scenario;
    kind = sc.kind; paintScn();
    const sel = document.getElementById("scn-sel");
    if (sel && (sc.node || sc.zone)) sel.value = sc.node || sc.zone;
    const d = document.getElementById("days"); d.value = sc.days || 4; document.getElementById("days-v").textContent = d.value;
    if (it.action === "run") setTimeout(run, 500);
  }
}
export function hide() { running = false; }

function paintShips(res) {
  const hit = new Set((res?.rows || []).filter((r) => r.impacted).map((r) => r.id));
  map.getSource("sroutes").setData({ type: "FeatureCollection", features: ships.map((s) => ({ type: "Feature", properties: { c: hit.has(s.id) ? "#ff4d5e" : s.color, hit: hit.has(s.id) }, geometry: { type: "LineString", coordinates: s.geometry } })) });
  map.getSource("sveh").setData({ type: "FeatureCollection", features: ships.map((s) => {
    const p = positionAt(s, s.position.elapsed_days);
    return { type: "Feature", properties: { icon: (p.mode === "rail" ? "train-" : "ship-") + (hit.has(s.id) ? "high" : "low"), b: p.bearing, hit: hit.has(s.id) }, geometry: { type: "Point", coordinates: p.pos } };
  }) });
}

async function run() {
  const days = +document.getElementById("days").value;
  const sel = document.getElementById("scn-sel")?.value;
  const body = { kind, days, node: kind === "port_closure" || kind === "border" ? sel : null, zone: kind === "storm" ? sel : null };
  const btn = document.getElementById("sim-run"); btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> Simulyasiya…';
  setEffect(body);
  breaking(body, null);
  rerouteAnim = [];
  map.getSource("rer").setData({ type: "FeatureCollection", features: [] });
  map.getSource("impact").setData({ type: "FeatureCollection", features: [] });
  try {
    const res = await api("/api/whatif", { method: "POST", json: body });
    lastRes = res; lastBody = body;
    render(res);
    breaking(body, res);
    impactLines(res);
  } catch (e) { toast(e.message, true); }
  finally { btn.disabled = false; btn.textContent = "Simulyasiyanı işə sal"; }
}

function setEffect(sc) {
  const z = state.meta.zones;
  let center;
  if (sc.kind === "storm") center = [z[sc.zone].lon, z[sc.zone].lat];
  else if (sc.kind === "red_sea") center = [40.5, 16.5];
  else {
    const n = { aktau: [51.17, 43.65], alat: [49.4, 39.94], turkmenbashi: [52.97, 40.02], poti: [41.67, 42.15], rotterdam: [4.1, 51.95], tbilisi: [44.79, 41.72], khorgos: [80.41, 44.21], kars: [43.1, 40.6], astara: [48.87, 38.43] };
    center = n[sc.node];
  }
  effect = { ...sc, center, t0: performance.now(), particles: Array.from({ length: 480 }, () => ({ a: Math.random() * 6.28, r: Math.random(), s: 0.4 + Math.random() })) };
  map.getSource("cape").setData({ type: "FeatureCollection", features: sc.kind === "red_sea" ? [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: CAPE } }] : [] });
  map.flyTo({ center: sc.kind === "red_sea" ? [30, 10] : center, zoom: sc.kind === "red_sea" ? 2.2 : sc.node === "khorgos" ? 4 : 4.3, speed: 0.8 });
}

function render(res) {
  document.getElementById("sim-tag").textContent = `${res.impacted}/${res.total} YÜK TƏSİRLƏNİR`;
  const k = document.getElementById("sim-kpis");
  k.innerHTML = `<div class="kpi"><div class="k">Təsirlənən</div><div class="v red" id="sk1">0</div></div>
    <div class="kpi"><div class="k">Gözlənilən zərər</div><div class="v amber" id="sk2">$0</div></div>
    <div class="kpi"><div class="k">Yönləndirmə qənaəti</div><div class="v green" id="sk3">$0</div></div>`;
  countUp(k.querySelector("#sk1"), res.impacted); countUp(k.querySelector("#sk2"), res.expected_loss_usd, { money: true }); countUp(k.querySelector("#sk3"), res.reroute_saving_usd, { money: true });
  const hit = res.rows.filter((r) => r.impacted);
  const rows = document.getElementById("sim-rows");
  rows.innerHTML = (hit.length ? `<div class="sim-chart"><div class="eyebrow" style="margin-bottom:6px">GÖZLƏNİLƏN ZƏRƏR · YÜK ÜZRƏ</div><div class="viz" id="sim-loss"></div></div>` : "") +
    res.rows.map((r) => `<div class="imp ${r.impacted ? "hit" : ""}" data-id="${r.id}">
    <div class="t"><b class="mono">${r.id}</b>${r.impacted ? `<span class="chip high">+${r.delta_days} gün</span>` : '<span class="chip low">TƏSİR YOX</span>'}</div>
    <div class="muted" style="font-size:12px">${fmt.esc(r.cargo)} · ${fmt.esc(r.corridor_name)}</div>
    ${r.impacted ? `${shift(r)}<div style="font-size:12px;margin-top:2px">ETA ${+(r.eta_days - r.delta_days).toFixed(1)} → <b>${r.eta_days}</b> / son tarix ${r.deadline_days} gün${r.late_days ? ` · <span class="red">${r.late_days} gün gecikmə</span>` : ""} · zərər <b>${fmt.usd(r.loss_usd)}</b></div>` : ""}
    ${r.reroute ? `<div class="rr">↻ <b>${fmt.esc(r.reroute.from_name)}</b> nöqtəsindən <b>${fmt.esc(r.reroute.corridor_name)}</b>: ${r.reroute.saved_days} gün qazanc, xalis qənaət <b>${fmt.usd(r.reroute.net_saving_usd)}</b>
      <div class="rr-act"><button class="btn small primary" data-apply="${r.id}">✓ Yönləndirməni tətbiq et</button><span>dispetçer təsdiqi tələb olunur</span></div></div>` : ""}
  </div>`).join("");
  if (hit.length) barList(document.getElementById("sim-loss"), hit.map((r) => ({ label: r.id, sub: `+${r.delta_days} gün`, value: r.loss_usd, display: fmt.usd(r.loss_usd),
    tip: [{ label: "gözlənilən zərər", value: fmt.usd(r.loss_usd), color: C.s1 }, { label: "ETA dəyişikliyi", value: `+${r.delta_days} gün` }, { label: "son tarixdən gecikmə", value: `${r.late_days} gün` }] })), { labelW: 110, rowH: 30, valueW: 76 });
  rows.querySelectorAll("[data-apply]").forEach((b) => b.onclick = () => apply(b, res.rows.find((r) => r.id === b.dataset.apply)));
  gsap.from("#sim-rows .imp", { x: 24, opacity: 0, stagger: 0.06, duration: 0.4 });
  paintShips(res);
  rerouteAnim = res.rows.filter((r) => r.reroute).map((r) => ({ coords: r.reroute.geometry, t: 0 }));
}

// ETA dəyişikliyi: əvvəl (boş dairə) → sonra (dolu), şaquli xətt = son tarix
function shift(r) {
  const before = r.eta_days - r.delta_days, w = 330, h = 22;
  const lo = Math.min(before, r.deadline_days) - 1, hi = Math.max(r.eta_days, r.deadline_days) + 1;
  const X = (v) => 6 + ((v - lo) / (hi - lo)) * (w - 12);
  return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="${h}" class="shift" aria-label="ETA ${before.toFixed(1)} → ${r.eta_days} gün">
    <line x1="${X(before)}" x2="${X(r.eta_days)}" y1="11" y2="11" stroke="${C.s1}" stroke-width="2" stroke-linecap="round"/>
    <line x1="${X(r.deadline_days)}" x2="${X(r.deadline_days)}" y1="2" y2="20" stroke="rgba(255,255,255,.6)" stroke-width="1.5"/>
    <circle cx="${X(before)}" cy="11" r="4.5" fill="#08131f" stroke="${C.s1}" stroke-width="2"/><circle cx="${X(r.eta_days)}" cy="11" r="5" fill="${C.s1}" stroke="#08131f" stroke-width="2"/></svg>`;
}

// İnsan təsdiqi ilə yönləndirmə (HITL): iki addımlı təsdiq, server marşrutu özü yoxlayır
async function apply(btn, row) {
  if (!btn.dataset.armed) {
    btn.dataset.armed = "1"; btn.classList.remove("primary"); btn.classList.add("danger");
    btn.textContent = `Təsdiqləyirəm: ${row.reroute.from_name} → ${row.reroute.corridor_name}`;
    setTimeout(() => { if (btn.isConnected && btn.dataset.armed && !btn.disabled) { delete btn.dataset.armed; btn.classList.add("primary"); btn.classList.remove("danger"); btn.textContent = "✓ Yönləndirməni tətbiq et"; } }, 6000);
    return;
  }
  btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> Tətbiq edilir…';
  try {
    const reason = lastBody ? `Ssenari: ${({ port_closure: "liman bağlanması", storm: "fırtına", border: "sərhəd tıxacı", red_sea: "Qırmızı dəniz" })[lastBody.kind]} (${lastBody.days} gün)` : "";
    const r = await api(`/api/shipments/${row.id}/reroute`, { method: "POST", json: { corridor_id: row.reroute.corridor_id, from_node: row.reroute.from_node, reason, human_confirmed: true } });
    btn.textContent = `✓ Tətbiq edildi · ETA ${r.before.eta_days} → ${r.shipment.eta_days} gün`;
    btn.classList.remove("danger"); btn.classList.add("done");
    toast(`${row.id} yönləndirildi: ${r.shipment.corridor_name}. Nəzarət mərkəzində yeni marşrut görünür.`);
    ships = await api("/api/shipments"); paintShips(lastRes);
    state.pages.control?.refresh?.(); state.pages.analytics?.refresh?.();
    document.dispatchEvent(new CustomEvent("ciq:alerts-refresh"));
  } catch (e) { toast(e.message, true); btn.disabled = false; delete btn.dataset.armed; btn.textContent = "✓ Yönləndirməni tətbiq et"; btn.classList.add("primary"); btn.classList.remove("danger"); }
}

function loop(now) {
  if (!running) return;
  // yönləndirmə marşrutlarının "çəkilməsi"
  if (rerouteAnim.length) {
    rerouteAnim.forEach((a) => (a.t = Math.min(1, a.t + 0.008)));
    map.getSource("rer").setData({ type: "FeatureCollection", features: rerouteAnim.map((a) => ({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: a.coords.slice(0, Math.max(2, Math.ceil(a.coords.length * a.t))) } })) });
    if (rerouteAnim.every((a) => a.t >= 1)) rerouteAnim = rerouteAnim.map((a) => ({ ...a, t: 1 }));
  }
  const k = (now % 1400) / 1400;
  if (map.getLayer("sveh-pulse")) { map.setPaintProperty("sveh-pulse", "circle-radius", 8 + k * 22); map.setPaintProperty("sveh-pulse", "circle-opacity", 0.35 * (1 - k)); }
  drawEffect(now);
  animDash(now);
  requestAnimationFrame(loop);
}

function drawEffect(now) {
  const W = canvas.width, H = canvas.height, dpr = devicePixelRatio;
  ctx.clearRect(0, 0, W, H);
  if (!effect) return;
  const p = map.project(effect.center); const cx = p.x * dpr, cy = p.y * dpr;
  const t = (now - effect.t0) / 1000;
  const zoomK = Math.pow(2, map.getZoom() - 4) * dpr;
  if (effect.kind === "storm") {
    const R = 150 * zoomK;
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 1.1);
    g.addColorStop(0, "rgba(28,36,52,.92)"); g.addColorStop(0.55, "rgba(30,40,60,.62)"); g.addColorStop(1, "rgba(20,30,50,0)");
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, R * 1.1, 0, 6.28); ctx.fill();
    for (const q of effect.particles) {
      q.a += 0.012 * q.s * (1.6 - q.r);
      const rr = (0.15 + q.r * 0.9) * R, x = cx + Math.cos(q.a) * rr, y = cy + Math.sin(q.a) * rr * 0.8;
      ctx.strokeStyle = `rgba(190,215,240,${0.25 + 0.35 * (1 - q.r)})`; ctx.lineWidth = 1.4 * dpr;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - Math.sin(q.a) * 9 * dpr, y + Math.cos(q.a) * 7 * dpr); ctx.stroke();
    }
    ctx.strokeStyle = "rgba(160,190,220,.22)"; ctx.lineWidth = 1 * dpr;
    for (let i = 0; i < 90; i++) { const rx = cx + (Math.random() - 0.5) * R * 1.6, ry = cy + (Math.random() - 0.5) * R * 1.2; ctx.beginPath(); ctx.moveTo(rx, ry); ctx.lineTo(rx - 4 * dpr, ry + 14 * dpr); ctx.stroke(); }
    if (Math.random() < 0.035) effect.flash = { t: now, x: cx + (Math.random() - 0.5) * R, y: cy + (Math.random() - 0.5) * R * 0.6 };
    if (effect.flash && now - effect.flash.t < 160) {
      ctx.fillStyle = "rgba(220,235,255,.12)"; ctx.fillRect(0, 0, W, H);
      ctx.strokeStyle = "rgba(240,248,255,.95)"; ctx.lineWidth = 2.2 * dpr; ctx.beginPath();
      let x = effect.flash.x, y = effect.flash.y - 60 * dpr; ctx.moveTo(x, y);
      for (let i = 0; i < 6; i++) { x += (Math.random() - 0.5) * 30 * dpr; y += 18 * dpr; ctx.lineTo(x, y); }
      ctx.stroke();
    }
    label(cx, cy - R * 0.95, `🌪 FIRTINA · ${effect.days} GÜN`, "#ffd36b");
  } else if (effect.kind === "port_closure") {
    for (let i = 0; i < 3; i++) {
      const k = ((t * 0.6 + i / 3) % 1);
      ctx.strokeStyle = `rgba(255,77,94,${1 - k})`; ctx.lineWidth = 2 * dpr; ctx.beginPath(); ctx.arc(cx, cy, (12 + k * 70) * dpr, 0, 6.28); ctx.stroke();
    }
    ctx.save(); ctx.translate(cx, cy); ctx.rotate(t * 0.4);
    ctx.strokeStyle = "rgba(255,77,94,.9)"; ctx.lineWidth = 3 * dpr; ctx.setLineDash([10 * dpr, 7 * dpr]);
    ctx.beginPath(); for (let i = 0; i <= 8; i++) { const a = (i / 8) * 6.28; const r = 34 * dpr; i ? ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r) : ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r); } ctx.stroke();
    ctx.restore(); ctx.setLineDash([]);
    label(cx, cy - 52 * dpr, `⛔ LİMAN BAĞLIDIR · ${effect.days} GÜN`, "#ff8a95");
  } else if (effect.kind === "border") {
    for (let i = 0; i < 26; i++) {
      const off = ((i * 9 + t * 4) % 240) * dpr;
      ctx.fillStyle = i % 4 ? "rgba(255,181,71,.9)" : "rgba(255,77,94,.95)";
      ctx.fillRect(cx - 40 * dpr - off * 0.9, cy + 16 * dpr + Math.sin(i) * 3 * dpr, 6 * dpr, 3.5 * dpr);
    }
    ctx.fillStyle = "rgba(255,181,71,.18)"; ctx.beginPath(); ctx.arc(cx, cy, 26 * dpr + Math.sin(t * 4) * 4 * dpr, 0, 6.28); ctx.fill();
    label(cx, cy - 34 * dpr, `🚧 SƏRHƏD TIXACI · ${effect.days} GÜN`, "#ffd36b");
  } else if (effect.kind === "red_sea") {
    ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, 90 * zoomK, 0, 6.28); ctx.clip();
    ctx.fillStyle = "rgba(255,77,94,.15)"; ctx.fillRect(cx - 200 * zoomK, cy - 200 * zoomK, 400 * zoomK, 400 * zoomK);
    ctx.strokeStyle = "rgba(255,77,94,.55)"; ctx.lineWidth = 2 * dpr;
    for (let x = -300; x < 300; x += 14) { ctx.beginPath(); ctx.moveTo(cx + x * zoomK + (t * 20 % 14), cy - 200 * zoomK); ctx.lineTo(cx + x * zoomK + 200 * zoomK + (t * 20 % 14), cy + 200 * zoomK); ctx.stroke(); }
    ctx.restore();
    label(cx, cy - 95 * zoomK, "⚠ QIRMIZI DƏNİZ BAĞLIDIR", "#ff8a95");
  }
}

function label(x, y, text, color) {
  const dpr = devicePixelRatio;
  ctx.font = `700 ${12 * dpr}px JBM, monospace`; const w = ctx.measureText(text).width + 18 * dpr;
  ctx.fillStyle = "rgba(4,10,18,.85)"; ctx.strokeStyle = color; ctx.lineWidth = 1 * dpr;
  ctx.beginPath(); ctx.roundRect(x - w / 2, y - 14 * dpr, w, 24 * dpr, 6 * dpr); ctx.fill(); ctx.stroke();
  ctx.fillStyle = color; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(text, x, y - 2 * dpr);
}


// ------------------------------------------------------------ kino effektləri: "SON DƏQİQƏ" lenti və təsir xətləri
const SC_TITLE = { port_closure: (b) => `${(PORTS.find((x) => x[0] === b.node) || [, "Liman"])[1]} ${b.days} gün bağlanır`, storm: (b) => `${(ZONES.find((x) => x[0] === b.zone) || [, "Dəniz"])[1]}: ${b.days} günlük fırtına`,
  border: (b) => `${(BORDERS.find((x) => x[0] === b.node) || [, "Sərhəd"])[1]}: ${b.days} günlük tıxac`, red_sea: () => "Qırmızı dəniz gəmiçilik üçün bağlanır" };
function breaking(body, res) {
  let el = document.getElementById("breaking");
  if (!el) {
    el = document.createElement("div"); el.id = "breaking"; el.className = "breaking";
    el.innerHTML = `<span class="bk-tag"><i></i>SON DƏQİQƏ</span><b id="bk-t"></b><span class="bk-s" id="bk-s"></span><button id="bk-x" title="Bağla">✕</button>`;
    document.getElementById("page-whatif").appendChild(el);
    el.querySelector("#bk-x").onclick = () => gsap.to(el, { y: -80, opacity: 0, duration: 0.4, onComplete: () => el.classList.remove("show") });
  }
  el.querySelector("#bk-t").textContent = SC_TITLE[body.kind](body);
  el.querySelector("#bk-s").textContent = !res ? "Portfelə təsir hesablanır…"
    : res.impacted ? `${res.impacted} yük təsirlənir · gözlənilən zərər ${fmt.usd(res.expected_loss_usd)}${res.reroute_saving_usd ? ` · yönləndirmə ilə ${fmt.usd(res.reroute_saving_usd)} qənaət` : ""}` : "Aktiv yüklərinizə təsir yoxdur ✓";
  if (!res) {
    el.classList.add("show");
    gsap.fromTo(el, { y: -80, opacity: 0 }, { y: 0, opacity: 1, duration: 0.6, ease: "back.out(1.6)" });
    let fl = document.getElementById("sim-flash");
    if (!fl) { fl = document.createElement("div"); fl.id = "sim-flash"; fl.className = "sim-flash"; document.getElementById("page-whatif").appendChild(fl); }
    gsap.fromTo(fl, { opacity: 0 }, { opacity: 1, duration: 0.18, yoyo: true, repeat: 3, ease: "power1.inOut" });
  } else gsap.fromTo("#bk-s", { opacity: 0, x: 20 }, { opacity: 1, x: 0, duration: 0.5 });
}

function impactLines(res) {
  if (!effect?.center) return;
  const feats = res.rows.filter((r) => r.impacted && r.position).map((r) => ({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: [effect.center, [r.position.lon, r.position.lat]] } }));
  map.getSource("impact").setData({ type: "FeatureCollection", features: feats });
}

// MapLibre-də "axan" kəsik xətt: dash nümunəsini addım-addım dəyiş
const DASH = [[0, 4, 3], [0.5, 4, 2.5], [1, 4, 2], [1.5, 4, 1.5], [2, 4, 1], [2.5, 4, 0.5], [3, 4, 0], [0, 0.5, 3, 3.5], [0, 1, 3, 3], [0, 1.5, 3, 2.5], [0, 2, 3, 2], [0, 2.5, 3, 1.5], [0, 3, 3, 1], [0, 3.5, 3, 0.5]];
let dashI = 0, dashT = 0;
function animDash(now) {
  if (now - dashT > 60 && map?.getLayer("impact")) { dashT = now; dashI = (dashI + 1) % DASH.length; map.setPaintProperty("impact", "line-dasharray", DASH[dashI]); }
}
