// 2. Nəzarət mərkəzi v2: canlı xəritə, istisnalar, qovşaqlar, ETA intervalı, mərhələ xətti, müştəri bildirişi
import { api, countUp, fmt, LEVEL_AZ, LEVEL_COLOR, navigate, state, takeIntent, toast } from "./app.js";
import { createMap, portMarker, positionAt } from "./maps.js";

let map, ships = [], alertsList = [], selected = null, speed = 600, t0 = performance.now(), running = false, markers = [], weather = {};
let tab = "ships", filter = "all", query = "";
let globe = null, net = null, view = (() => { try { return localStorage.getItem("ciq_view") || "globe"; } catch { return "globe"; } })();
const layers = { routes: true, net: true, zones: true, labels: true };
const MODE_IC = { rail: "🚆", sea: "🚢", ferry: "⛴️", road: "🚚" };
const KIND_AZ = { port: "Liman", chokepoint: "Boğaz", border: "Sərhəd keçidi", rail_hub: "Dəmir yolu qovşağı" };
const dfmt = (iso) => fmt.date(iso);

export async function init() {
  map = await createMap("control-map", { center: [52, 37], zoom: 2.75 });
  net = await api("/api/network");
  map.addSource("net", { type: "geojson", data: net.edges });
  map.addLayer({ id: "net-rail", type: "line", source: "net", filter: ["==", ["get", "mode"], "rail"], paint: { "line-color": "#5d7c99", "line-width": 1, "line-opacity": 0.5, "line-dasharray": [2, 2] } });
  map.addLayer({ id: "net-sea", type: "line", source: "net", filter: ["!=", ["get", "mode"], "rail"], paint: { "line-color": "#2a7ea8", "line-width": 1, "line-opacity": 0.55 } });
  map.addSource("zones", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  map.addLayer({ id: "zones", type: "circle", source: "zones", paint: { "circle-radius": ["get", "r"], "circle-color": ["get", "c"], "circle-opacity": 0.08, "circle-blur": 0.6, "circle-stroke-color": ["get", "c"], "circle-stroke-width": 1, "circle-stroke-opacity": 0.35 } });
  map.addSource("routes", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  map.addLayer({ id: "routes", type: "line", source: "routes", layout: { "line-cap": "round" }, paint: { "line-color": ["get", "color"], "line-width": ["case", ["get", "sel"], 3, 1.4], "line-opacity": ["case", ["get", "sel"], 0.95, 0.35] } });
  map.addSource("done", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  map.addLayer({ id: "done-glow", type: "line", source: "done", paint: { "line-color": ["get", "color"], "line-width": 7, "line-blur": 5, "line-opacity": 0.35 } });
  map.addLayer({ id: "done", type: "line", source: "done", layout: { "line-cap": "round" }, paint: { "line-color": ["get", "color"], "line-width": 2.4 } });
  map.addSource("segrisk", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  map.addLayer({ id: "segrisk", type: "line", source: "segrisk", paint: { "line-color": ["get", "c"], "line-width": 5, "line-opacity": 0.85 } });
  map.addSource("veh", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  map.addLayer({ id: "veh-pulse", type: "circle", source: "veh", paint: { "circle-radius": 14, "circle-color": ["get", "c"], "circle-opacity": 0.15, "circle-stroke-width": 1, "circle-stroke-color": ["get", "c"], "circle-stroke-opacity": 0.5 } });
  map.addLayer({ id: "veh", type: "symbol", source: "veh", layout: { "icon-image": ["get", "icon"], "icon-rotate": ["get", "bearing"], "icon-rotation-alignment": "map", "icon-allow-overlap": true, "icon-size": ["case", ["get", "sel"], 1.25, 0.9] } });
  map.on("click", "veh", (e) => select(e.features[0].properties.id, true));
  map.on("mouseenter", "veh", () => (map.getCanvas().style.cursor = "pointer"));
  map.on("mouseleave", "veh", () => (map.getCanvas().style.cursor = ""));
  map.on("click", "segrisk", (e) => {
    const p = e.features[0].properties;
    const box = document.createElement("div");
    const b = document.createElement("b"); b.textContent = p.name; box.appendChild(b);
    const l = document.createElement("div"); l.style.color = p.c; l.textContent = p.lvl; box.appendChild(l);
    const w = document.createElement("div"); w.textContent = p.why; box.appendChild(w);
    new maplibregl.Popup({ closeButton: false }).setLngLat(e.lngLat).setDOMContent(box).addTo(map);
  });
  for (const f of net.nodes.features) {
    const n = { ...f.properties, lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] };
    const m = portMarker(map, n, n.kind === "port" || n.kind === "chokepoint" ? "" : "rail");
    m._node = n; markers.push(m);
  }
  map.on("moveend", declutterMarkers); map.once("idle", declutterMarkers);
  buildLayerToggles();
  applyView();
  document.querySelectorAll("#time-speed button").forEach((b) => b.onclick = () => {
    document.querySelectorAll("#time-speed button").forEach((x) => x.classList.toggle("on", x === b));
    const now = performance.now();
    ships.forEach((s) => (s._base = simElapsed(s, now)));
    t0 = now; speed = +b.dataset.s;
  });
  document.querySelectorAll("#ctl-tabs button").forEach((b) => b.onclick = () => { tab = b.dataset.t; paintTabs(); renderList(); });
  document.querySelectorAll("#ctl-filter button").forEach((b) => b.onclick = () => {
    filter = b.dataset.f; document.querySelectorAll("#ctl-filter button").forEach((x) => x.classList.toggle("on", x === b)); renderList();
  });
  document.getElementById("ctl-q").addEventListener("input", (e) => { query = e.target.value.trim().toLowerCase(); renderList(); });
  await refresh();
}

export function show() {
  if (!running && map) { running = true; requestAnimationFrame(loop); }
  map?.resize();
  if (view === "globe") globe?.start();
  const it = takeIntent("control");
  if (it?.select) {
    const id = it.select === "worst" ? [...ships].filter((s) => s.position.state !== "arrived").sort((a, b) => a.on_time_prob - b.on_time_prob)[0]?.id : it.select;
    if (id) setTimeout(() => select(id, true), 350);
  }
}
export function hide() { running = false; globe?.stop(); }

async function ensureGlobe() {
  if (globe) return globe;
  const { Globe } = await import("./globe.js");
  globe = new Globe(document.getElementById("control-globe"), { onSelect: (id) => select(id, true) });
  await globe.init();
  document.querySelector("#control-globe .globe-loading")?.remove();
  globe.setNetwork(net.edges);
  globe.setNodes(net.nodes.features.map((f) => ({ ...f.properties, lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] })));
  globe.setShips(ships);
  globe.setZones(Object.values(weather));
  for (const [k, v] of Object.entries(layers)) globe.setLayer(k, v);
  if (selected) globe.select(selected);
  return globe;
}

async function applyView() {
  document.getElementById("control-globe").style.display = view === "globe" ? "block" : "none";
  document.getElementById("control-map").style.visibility = view === "globe" ? "hidden" : "visible";
  document.querySelectorAll("#map-layers [data-v]").forEach((b) => b.classList.toggle("on", b.dataset.v === view));
  try { localStorage.setItem("ciq_view", view); } catch { /* yaddaş yoxdur */ }
  if (view === "globe") { const g = await ensureGlobe(); g.resize(); if (document.getElementById("page-control").classList.contains("active")) g.start(); }
  else { globe?.stop(); map?.resize(); setTimeout(declutterMarkers, 60); }
}

// 2D xəritədə yaxın limanların adları üst-üstə düşməsin: əsas qovşaqlar üstünlük alır
const HUB = new Set(["alat", "aktau", "poti", "istanbul", "constanta", "suez", "mumbai", "duisburg", "xian", "shanghai"]);
function declutterMarkers() {
  const pri = (n) => (HUB.has(n.id) ? 0 : n.kind === "port" || n.kind === "chokepoint" ? 1 : 2);
  const placed = [];
  [...markers].sort((a, b) => pri(a._node) - pri(b._node)).forEach((m) => {
    const el = m.getElement(), sp = el.querySelector("span"); if (!sp) return;
    const r = sp.getBoundingClientRect(); if (!r.width) return;
    const hit = placed.some((p) => r.left < p.right + 1 && r.right > p.left - 1 && r.top < p.bottom + 1 && r.bottom > p.top - 1);
    el.classList.toggle("clut", hit); if (!hit) placed.push(r);
  });
}

export async function refresh() {
  const [s, news, wx, al] = await Promise.all([api("/api/shipments"), api("/api/news"), api("/api/weather"), api("/api/alerts").catch(() => ({ items: [] }))]);
  ships = s; weather = wx; alertsList = al.items; t0 = performance.now();
  ships.forEach((x) => (x._base = x.position.elapsed_days));
  renderKPIs(); paintTabs(); renderList(); renderNews(news); renderWeather(wx); paintRoutes(); paintPorts();
  if (globe) { globe.setShips(ships); globe.setZones(Object.values(wx)); if (selected) globe.select(selected); }
  if (selected && ships.some((x) => x.id === selected)) select(selected, false);
  if (!running) show();
}

function simElapsed(s, now = performance.now()) { return s._base + ((now - t0) / 1000 / 86400) * speed; }

function buildLayerToggles() {
  const el = document.getElementById("map-layers");
  const items = [["routes", "Marşrutlar"], ["net", "Şəbəkə"], ["zones", "Hava zonaları"], ["labels", "Adlar"]];
  el.innerHTML = `<span class="vt"><button data-v="globe" class="${view === "globe" ? "on" : ""}">🌍 Qlobus</button><button data-v="map" class="${view === "map" ? "on" : ""}">🗺 Xəritə</button></span><span class="ml-t">QATLAR</span>` + items.map(([k, n]) => `<button data-l="${k}" class="${layers[k] ? "on" : ""}">${n}</button>`).join("");
  el.querySelectorAll("[data-v]").forEach((b) => b.onclick = () => { view = b.dataset.v; applyView(); });
  el.querySelectorAll("[data-l]").forEach((b) => b.onclick = () => {
    const k = b.dataset.l; layers[k] = !layers[k]; b.classList.toggle("on", layers[k]);
    const vis = layers[k] ? "visible" : "none";
    if (k === "routes") ["routes", "done", "done-glow"].forEach((id) => map.setLayoutProperty(id, "visibility", vis));
    if (k === "net") ["net-rail", "net-sea"].forEach((id) => map.setLayoutProperty(id, "visibility", vis));
    if (k === "zones") map.setLayoutProperty("zones", "visibility", vis);
    if (k === "labels") document.getElementById("control-map").classList.toggle("no-labels", !layers[k]);
    globe?.setLayer(k, layers[k]);
  });
}

function renderKPIs() {
  const active = ships.filter((s) => s.position.state !== "arrived");
  const risk = active.filter((s) => s.risk_level !== "low");
  const value = active.reduce((a, s) => a + s.value_usd, 0);
  const ot = active.length ? active.reduce((a, s) => a + s.on_time_prob, 0) / active.length : 1;
  const cost = active.reduce((a, s) => a + s.delay_cost_usd, 0);
  const el = document.getElementById("ctl-kpis");
  el.innerHTML = `
    <div class="panel kpi corner"><div class="k">Aktiv yüklər</div><div class="v" id="k1">0</div><div class="d">${new Set(ships.map((s) => s.corridor_name)).size} dəhliz</div></div>
    <div class="panel kpi"><div class="k">Vaxtında çatma</div><div class="v" id="k2" style="color:${ot >= 0.7 ? "var(--green)" : ot >= 0.5 ? "var(--amber)" : "var(--red)"}">0%</div><div class="d">portfel üzrə proqnoz</div></div>
    <div class="panel kpi"><div class="k">Risk altında</div><div class="v amber" id="k3">0</div><div class="d">${alertsList.filter((a) => a.category === "delay").length} istisna diqqət tələb edir</div></div>
    <div class="panel kpi"><div class="k">Yoldakı dəyər</div><div class="v" id="k4">$0</div><div class="d">sığortalanmış yük</div></div>
    <div class="panel kpi"><div class="k">Gecikmə xərci riski</div><div class="v red" id="k5">$0</div><div class="d">kapital + cərimə</div></div>`;
  countUp(el.querySelector("#k1"), active.length);
  countUp(el.querySelector("#k2"), ot * 100, { suffix: "%" });
  countUp(el.querySelector("#k3"), risk.length);
  countUp(el.querySelector("#k4"), value, { money: true });
  countUp(el.querySelector("#k5"), cost, { money: true });
  gsap.from("#ctl-kpis .kpi", { y: -16, opacity: 0, stagger: 0.06, duration: 0.5 });
  renderBrief();
}

// Sadə dildə AI xülasəsi: rəqəmlər modeldən, cümlə şablondan (LLM uydurmur)
function renderBrief() {
  const el = document.getElementById("ai-brief");
  const active = ships.filter((s) => s.position.state !== "arrived");
  const late = active.filter((s) => s.on_time_prob < 0.5).sort((a, b) => a.on_time_prob - b.on_time_prob);
  let txt = `Hazırda ${active.length} yük yoldadır. `;
  if (late.length) {
    const why = late[0].segments.slice(late[0].position.segment_index).flatMap((g) => g.risk.reasons)[0] || "";
    const short = why.split(":")[0].split("·")[0].trim();
    txt += `${late.length}-i son tarixə çatmaya bilər: ${late.slice(0, 3).map((s) => `${s.id} (${Math.round(s.on_time_prob * 100)}%)`).join(", ")}. ${short ? `Əsas səbəb: ${short.toLowerCase().startsWith("xəzər") ? short : short}. ` : ""}Tövsiyə: ${late[0].id} üçün Simulyatorda alternativ marşrutu yoxlayın.`;
  } else txt += "Hamısı son tarixə vaxtında çatmaq yolundadır ✓";
  el.innerHTML = `<span class="ab-ic">AI</span><span class="ab-t" id="ab-t"></span>${late.length ? `<button class="btn small" id="ab-go">Ən riskli yükü aç →</button>` : ""}`;
  const tEl = el.querySelector("#ab-t"); let i = 0;
  clearInterval(renderBrief.iv);
  renderBrief.iv = setInterval(() => { i += 3; tEl.textContent = txt.slice(0, i); if (i >= txt.length) clearInterval(renderBrief.iv); }, 18);
  el.querySelector("#ab-go")?.addEventListener("click", () => select(late[0].id, true));
}

function paintTabs() {
  document.querySelectorAll("#ctl-tabs button").forEach((b) => b.classList.toggle("on", b.dataset.t === tab));
  document.getElementById("tc-ships").textContent = ships.length;
  document.getElementById("tc-exc").textContent = alertsList.filter((a) => a.category !== "security").length;
  document.getElementById("tc-ports").textContent = nodeStatus().length;
  document.querySelector(".list-tools").style.display = tab === "ships" ? "" : "none";
}

// mini ETA intervalı: son tarixə nisbətən
function etaBand(s, w = 300, h = 26) {
  const lo = Math.min(s.eta_p10, s.deadline_days) - 1, hi = Math.max(s.eta_p90, s.deadline_days) + 1;
  const X = (v) => 4 + ((v - lo) / (hi - lo)) * (w - 8);
  const tone = s.on_time_prob >= 0.7 ? "#36e39a" : s.on_time_prob >= 0.4 ? "#ffb547" : "#ff4d5e";
  return `<svg class="eta-band" viewBox="0 0 ${w} ${h}" width="100%" height="${h}" aria-label="ETA intervalı ${s.eta_p10}–${s.eta_p90} gün, son tarix ${s.deadline_days}">
    <line x1="4" x2="${w - 4}" y1="${h / 2}" y2="${h / 2}" stroke="rgba(140,190,230,.18)" stroke-width="1"/>
    <rect x="${X(s.eta_p10)}" y="${h / 2 - 4}" width="${Math.max(X(s.eta_p90) - X(s.eta_p10), 2)}" height="8" rx="4" fill="rgba(42,167,230,.3)"/>
    <circle cx="${X(s.eta_p50)}" cy="${h / 2}" r="4" fill="#2aa7e6" stroke="#08131f" stroke-width="2"/>
    <line x1="${X(s.deadline_days)}" x2="${X(s.deadline_days)}" y1="2" y2="${h - 2}" stroke="${tone}" stroke-width="2"/></svg>`;
}

function matches(s) {
  if (filter !== "all" && s.risk_level !== filter) return false;
  if (!query) return true;
  return [s.id, s.cargo, s.corridor_name, s.origin_name, s.destination_name].some((x) => String(x).toLowerCase().includes(query));
}

function renderList() {
  const el = document.getElementById("ship-list");
  if (tab === "ships") {
    const list = ships.filter(matches).sort((a, b) => a.on_time_prob - b.on_time_prob);
    el.innerHTML = list.map((s) => `
      <div class="ship-card ${s.id === selected ? "sel" : ""}" data-id="${s.id}">
        <div class="t"><b>${s.id}${s.rerouted ? ' <span class="rr-tag" title="Dispetçer tərəfindən yönləndirilib">↪</span>' : ""}</b><span class="chip ${s.risk_level}">${LEVEL_AZ[s.risk_level]}</span></div>
        <div class="r">${fmt.esc(s.cargo)}<br>${fmt.esc(s.origin_name)} → ${fmt.esc(s.destination_name)} · <span style="color:${s.color}">${fmt.esc(s.corridor_name)}</span></div>
        <div class="bar"><i style="width:${Math.round(s.position.progress * 100)}%"></i></div>
        ${etaBand(s)}
        <div class="m"><span>${MODE_IC[s.position.mode] || ""} ${s.position.state === "waiting" ? "gözləyir" : s.position.state === "arrived" ? "çatıb" : "yolda"} · ETA ${s.eta_days}/${s.deadline_days} g</span><span class="ot" style="color:${LEVEL_COLOR[s.on_time_prob >= 0.7 ? "low" : s.on_time_prob >= 0.4 ? "medium" : "high"]}">vaxtında ${Math.round(s.on_time_prob * 100)}%</span></div>
      </div>`).join("") || `<div class="empty">Filtrə uyğun yük yoxdur</div>`;
    el.querySelectorAll(".ship-card").forEach((c) => c.onclick = () => select(c.dataset.id, true));
    gsap.from("#ship-list .ship-card", { x: 24, opacity: 0, stagger: 0.03, duration: 0.35 });
  } else if (tab === "exc") {
    const ex = alertsList.filter((a) => a.category !== "security");
    el.innerHTML = ex.map((a, i) => `<div class="exc sev-${a.severity}" data-i="${i}">
      <div class="t"><span class="sev">${{ critical: "KRİTİK", high: "YÜKSƏK", medium: "ORTA" }[a.severity] || ""}</span><b>${fmt.esc(a.title)}</b></div>
      <div class="d">${fmt.esc(a.detail)}</div>
      <div class="acts">${a.target?.id ? `<button class="btn small" data-act="open">Detallar</button>` : ""}${a.category === "delay" ? `<button class="btn small" data-act="sim">Ssenari yoxla</button><button class="btn small" data-act="notice">📨 Bildiriş</button>` : ""}</div></div>`).join("") || `<div class="empty">Aktiv istisna yoxdur ✓</div>`;
    el.querySelectorAll(".exc").forEach((c) => c.querySelectorAll("button").forEach((b) => b.onclick = (e) => {
      e.stopPropagation();
      const a = ex[+c.dataset.i];
      if (b.dataset.act === "open") select(a.target.id, true);
      if (b.dataset.act === "sim") navigate("whatif");
      if (b.dataset.act === "notice") notice(ships.find((s) => s.id === a.target.id));
    }));
    gsap.from("#ship-list .exc", { x: 24, opacity: 0, stagger: 0.04, duration: 0.35 });
  } else {
    const ns = nodeStatus();
    el.innerHTML = ns.map((n) => `<div class="node-card" data-id="${n.id}">
      <div class="t"><b>${fmt.esc(n.name)}</b><span class="chip ${n.level}">${LEVEL_AZ[n.level]}</span></div>
      <div class="muted" style="font-size:11.5px">${KIND_AZ[n.kind] || n.kind} · ${fmt.esc(n.country || "")} · ${n.ships.length} yük keçəcək</div>
      ${n.reasons.length ? `<div class="why">⚠ ${fmt.esc(n.reasons.slice(0, 2).join(" · "))}</div>` : ""}
      <div class="ids">${n.ships.map((id) => `<span>${id}</span>`).join("")}</div></div>`).join("");
    el.querySelectorAll(".node-card").forEach((c) => c.onclick = () => {
      const n = ns.find((x) => x.id === c.dataset.id);
      map.flyTo({ center: [n.lon, n.lat], zoom: Math.max(map.getZoom(), 4.6), speed: 0.9 });
    });
  }
}

function nodeStatus() {
  const nodes = new Map(markers.map((m) => [m._node.id, m._node]));
  const rank = { low: 0, medium: 1, high: 2 };
  const acc = {};
  for (const s of ships) {
    if (s.position.state === "arrived") continue;
    s.segments.forEach((seg, i) => {
      if (i < s.position.segment_index) return;
      for (const id of [seg.from, seg.to]) {
        if (i === s.position.segment_index && id === seg.from && s.position.state === "moving") continue;
        const n = nodes.get(id); if (!n) continue;
        const a = acc[id] || (acc[id] = { ...n, ships: new Set(), level: "low", reasons: new Set() });
        a.ships.add(s.id);
        if (rank[seg.risk.level] > rank[a.level]) a.level = seg.risk.level;
        if (seg.risk.level !== "low") seg.risk.reasons.slice(0, 1).forEach((r) => a.reasons.add(r));
      }
    });
  }
  return Object.values(acc).filter((a) => a.kind !== "rail_hub" || a.level !== "low")
    .map((a) => ({ ...a, ships: [...a.ships], reasons: [...a.reasons] }))
    .sort((a, b) => rank[b.level] - rank[a.level] || b.ships.length - a.ships.length);
}

function renderNews(items) {
  const el = document.getElementById("news-list");
  el.innerHTML = items.filter((n) => n.relevant || n.quarantined).slice(0, 30).map((n) => `
    <div class="news ${n.quarantined ? "q" : ""}"><span class="lv" style="background:${n.quarantined ? "#a98bff" : LEVEL_COLOR[n.level] || "#58708a"}"></span>
      <div><div class="tt">${fmt.esc(n.title)}</div><div class="muted" style="font-size:11px">${n.quarantined ? "⛔ KARANTİN: AI-a ünvanlanmış gizli təlimat" : fmt.esc((n.tags || []).join(" · "))} · ${fmt.esc(n.source)}</div></div></div>`).join("");
}

function renderWeather(wx) {
  const el = document.getElementById("wx-list");
  const zs = Object.values(wx);
  document.getElementById("wx-src").textContent = (zs[0]?.source || "").toUpperCase();
  el.innerHTML = zs.map((z) => `<div class="z"><b>${fmt.esc(z.name)}</b><span style="color:${LEVEL_COLOR[z.level]}">${z.peak_wave} m · ${Math.round(z.peak_gust)} m/s</span><canvas data-z="${z.zone}"></canvas></div>`).join("");
  el.querySelectorAll("canvas").forEach((c) => {
    const z = wx[c.dataset.z]; const r = c.getBoundingClientRect(); c.width = r.width * 2; c.height = r.height * 2;
    const g = c.getContext("2d"), n = z.wave_max.length, bw = c.width / n;
    const max = Math.max(z.wave_limit * 1.3, ...z.wave_max);
    z.wave_max.forEach((v, i) => {
      const h = (v / max) * (c.height - 8);
      g.fillStyle = v >= z.wave_limit ? "#ff4d5e" : v >= z.wave_limit * 0.75 ? "#ffb547" : "#2ea8d6";
      g.beginPath(); g.roundRect(i * bw + 3, c.height - h, bw - 6, h, [4, 4, 0, 0]); g.fill();
    });
    const ly = c.height - (z.wave_limit / max) * (c.height - 8);
    g.strokeStyle = "rgba(255,77,94,.7)"; g.lineWidth = 2; g.beginPath(); g.moveTo(0, ly); g.lineTo(c.width, ly); g.stroke();
  });
  map.getSource("zones").setData({ type: "FeatureCollection", features: zs.map((z) => ({ type: "Feature", properties: { r: 30 + z.severity * 30, c: LEVEL_COLOR[z.level] }, geometry: { type: "Point", coordinates: [z.lon, z.lat] } })) });
}

function paintPorts() {
  const risk = {};
  for (const s of ships) for (const seg of s.segments) {
    if (seg.risk.level === "low") continue;
    for (const n of [seg.from, seg.to]) if (risk[n] !== "high") risk[n] = seg.risk.level;
  }
  for (const m of markers) {
    const el = m.getElement();
    el.classList.remove("risk-high", "risk-medium");
    if (risk[m._node.id] && !el.classList.contains("rail")) el.classList.add("risk-" + risk[m._node.id]);
  }
}

function paintRoutes() {
  map.getSource("routes").setData({ type: "FeatureCollection", features: ships.map((s) => ({ type: "Feature", properties: { color: s.color, sel: s.id === selected }, geometry: { type: "LineString", coordinates: s.geometry } })) });
  const sel = ships.find((s) => s.id === selected);
  map.getSource("segrisk").setData({ type: "FeatureCollection", features: sel ? sel.segments.filter((g) => g.risk.level !== "low").map((g) => ({
    type: "Feature", properties: { c: LEVEL_COLOR[g.risk.level], name: `${g.from_name} → ${g.to_name}`, lvl: LEVEL_AZ[g.risk.level], why: g.risk.reasons.slice(0, 2).join(" · ") },
    geometry: { type: "LineString", coordinates: g.path } })) : [] });
}

function select(id, fly) {
  selected = id;
  document.querySelectorAll(".ship-card").forEach((c) => c.classList.toggle("sel", c.dataset.id === id));
  paintRoutes();
  const s = ships.find((x) => x.id === id);
  if (!s) return;
  const p = positionAt(s, simElapsed(s));
  if (fly && view === "map") map.flyTo({ center: p.pos, zoom: Math.max(map.getZoom(), 4.2), speed: 0.9, padding: { left: 440, right: 380 } });
  if (globe) { globe.select(id); if (fly && view === "globe") globe.focus(p.pos[0], p.pos[1], 230); }
  const d = document.getElementById("ship-detail");
  const tone = s.on_time_prob >= 0.7 ? "green" : s.on_time_prob >= 0.4 ? "amber" : "red";
  const curIdx = s.milestones.findIndex((m) => m.status === "current");
  d.innerHTML = `<div class="panel-title"><span>${s.id} · ${fmt.esc(s.cargo)}</span><span class="dt-right"><span class="chip ${s.risk_level}">${LEVEL_AZ[s.risk_level]}</span><span class="tag" style="cursor:pointer" id="dclose">✕</span></span></div>
    <div class="dt-body">
      <div class="dt-route">${fmt.esc(s.origin_name)} → ${fmt.esc(s.destination_name)} · <span style="color:${s.color}">${fmt.esc(s.corridor_name)}</span> · ${fmt.num(s.km)} km · ${s.containers} FEU</div>
      <div class="dt-kpis">
        <div><span>ETA (P50)</span><b>${s.eta_p50} g</b><small>${dfmt(s.milestones[s.milestones.length - 1].date)}</small></div>
        <div><span>P10–P90</span><b class="sm">${s.eta_p10}–${s.eta_p90}</b><small>gün</small></div>
        <div><span>Son tarix</span><b>${s.deadline_days} g</b><small>${dfmt(new Date(new Date(s.departed_at).getTime() + s.deadline_days * 864e5).toISOString())}</small></div>
        <div><span>Vaxtında</span><b class="${tone}">${Math.round(s.on_time_prob * 100)}%</b><small>ehtimal</small></div>
      </div>
      <div class="dt-band">${etaBand(s, 380, 34)}<div class="dt-band-l"><span>P10 ${s.eta_p10}</span><span>son tarix ${s.deadline_days}</span><span>P90 ${s.eta_p90}</span></div></div>
      <div class="dt-money"><div><span>Yükün dəyəri</span><b>${fmt.usd(s.value_usd)}</b></div><div><span>Hər gecikmə günü</span><b>${fmt.usd(s.cost_per_day_usd)}</b></div><div><span>Gözlənilən gecikmə xərci</span><b class="red">${fmt.usd(s.delay_cost_usd)}</b></div></div>
      ${s.rerouted ? `<div class="dt-rr">↪ ${s.reroutes.map((r) => `${fmt.esc(r.from_name)} nöqtəsindən yönləndirilib · ${fmt.esc(r.approved_by)} təsdiqi${r.reason ? " · " + fmt.esc(r.reason) : ""}`).join("<br>")}</div>` : ""}
      <div class="eyebrow" style="margin:14px 0 8px">MƏRHƏLƏLƏR · PLAN ↔ PROQNOZ</div>
      <div class="ms">${s.milestones.map((m, i) => {
        const dlt = +(m.predicted - m.planned).toFixed(1);
        const seg = i > 0 ? s.segments[i - 1] : null;
        return `<div class="ms-row ${m.status}">
          <div class="ms-dot">${m.status === "done" ? "✓" : m.status === "current" ? "" : ""}</div>
          <div class="ms-tx"><b>${fmt.esc(m.name)}</b>${seg ? `<small>${MODE_IC[seg.mode]} ${seg.mode_label} · ${seg.km} km${seg.note ? " · " + fmt.esc(seg.note) : ""}</small>` : "<small>yola düşmə</small>"}
            ${seg && seg.risk.reasons.length && i >= curIdx ? `<div class="why">⚠ ${fmt.esc(seg.risk.reasons.slice(0, 2).join(" · "))}</div>` : ""}</div>
          <div class="ms-t"><b>${dfmt(m.date)}</b><small>${m.status === "done" ? `gün ${m.planned}` : `plan ${m.planned} → ${m.predicted}`}${dlt > 0.05 && m.status !== "done" ? ` <i class="red">+${dlt}</i>` : ""}</small></div></div>`;
      }).join("")}</div>
      <div class="dt-acts">
        <button class="btn small" id="dt-notice">📨 Müştəriyə bildiriş</button>
        <button class="btn small" id="dt-sim">⚡ Ssenari yoxla</button>
        <button class="btn small" id="dt-plan">🧠 Bu istiqaməti yenidən planla</button>
      </div>
    </div>`;
  d.classList.add("show");
  gsap.fromTo(d, { x: -30, opacity: 0 }, { x: 0, opacity: 1, duration: 0.35 });
  gsap.from("#ship-detail .ms-row", { x: -10, opacity: 0, stagger: 0.03, duration: 0.3, delay: 0.1 });
  d.querySelector("#dclose").onclick = () => { d.classList.remove("show"); selected = null; paintRoutes(); globe?.select(null); document.querySelectorAll(".ship-card").forEach((c) => c.classList.remove("sel")); };
  d.querySelector("#dt-notice").onclick = () => notice(s);
  d.querySelector("#dt-sim").onclick = () => navigate("whatif");
  d.querySelector("#dt-plan").onclick = () => navigate("agents", { prefill: { origin: s.origin, destination: s.destination, cargo: s.cargo, containers: s.containers, value_usd: s.value_usd, deadline_days: s.deadline_days } });
}

// Müştəri bildirişi: ucuz və geri qaytarıla bilən əməliyyat. Mətn hazırlanır, göndərməni dispetçer edir.
function notice(s) {
  if (!s) return;
  let bg = document.getElementById("notice-modal");
  if (!bg) {
    bg = document.createElement("div"); bg.className = "modal-bg"; bg.id = "notice-modal";
    bg.innerHTML = `<div class="panel modal corner notice"><div class="eyebrow">MÜŞTƏRİ BİLDİRİŞİ · QARALAMA</div><h2 style="margin:6px 0 10px" id="nt-h"></h2>
      <div class="seg" id="nt-lang" style="width:180px;margin-bottom:10px"><button data-l="az" class="on">AZ</button><button data-l="en">EN</button></div>
      <textarea class="input mono" id="nt-text" rows="12" style="font-size:12.5px;line-height:1.55"></textarea>
      <div style="display:flex;gap:10px;margin-top:12px;align-items:center"><button class="btn primary" id="nt-copy">Kopyala</button><button class="btn" id="nt-close">Bağla</button>
      <span class="muted" style="font-size:12px;margin-left:auto">Göndərmə avtomatik deyil: dispetçer yoxlayıb özü göndərir.</span></div></div>`;
    document.body.appendChild(bg);
    bg.addEventListener("mousedown", (e) => { if (e.target === bg) bg.classList.remove("show"); });
    bg.querySelector("#nt-close").onclick = () => bg.classList.remove("show");
    bg.querySelector("#nt-copy").onclick = async () => {
      try { await navigator.clipboard.writeText(bg.querySelector("#nt-text").value); toast("Bildiriş mətni kopyalandı"); }
      catch { bg.querySelector("#nt-text").select(); document.execCommand("copy"); toast("Bildiriş mətni kopyalandı"); }
    };
  }
  const end = s.milestones[s.milestones.length - 1];
  const dep = new Date(s.departed_at).getTime();
  const day = (d, loc) => loc === "az-AZ" ? fmt.date(new Date(dep + d * 864e5).toISOString(), true)
    : new Date(dep + d * 864e5).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "Asia/Baku" });
  const cur = s.milestones.find((m) => m.status === "current") || end;
  const reason = s.segments.slice(s.position.segment_index).flatMap((g) => g.risk.reasons)[0];
  const txt = {
    az: `Mövzu: ${s.id} · çatdırılma proqnozunun yenilənməsi\n\nHörmətli tərəfdaş,\n\n${s.id} (${s.cargo}, ${s.containers} FEU) yükünüz ${s.corridor_name} marşrutu ilə hərəkət edir, növbəti mərhələ: ${cur.name}.\n\nProqnozlaşdırılan çatma: ${day(s.eta_p50, "az-AZ")} (ehtimal intervalı: ${day(s.eta_p10, "az-AZ")} – ${day(s.eta_p90, "az-AZ")}).\nRazılaşdırılmış son tarix: ${day(s.deadline_days, "az-AZ")}. Bu tarixə qədər çatma ehtimalı: ${Math.round(s.on_time_prob * 100)}%.\n${reason ? `\nƏsas risk amili: ${reason}.\n` : ""}\nVəziyyəti real vaxtda izləyirik və dəyişiklik olarsa 24 saat ərzində yenidən məlumat verəcəyik.\n\nHörmətlə,\n${state.company?.name || "CorridorIQ"} · Dispetçer xidməti`,
    en: `Subject: ${s.id} · updated delivery forecast\n\nDear partner,\n\nYour shipment ${s.id} (${s.containers} FEU) is moving via ${s.corridor_name}; next milestone: ${cur.name}.\n\nForecast arrival: ${day(s.eta_p50, "en-GB")} (likely range: ${day(s.eta_p10, "en-GB")} – ${day(s.eta_p90, "en-GB")}).\nAgreed deadline: ${day(s.deadline_days, "en-GB")}. Probability of on-time delivery: ${Math.round(s.on_time_prob * 100)}%.\n${reason ? `\nMain risk factor: ${reason}.\n` : ""}\nWe are monitoring the shipment in real time and will update you within 24 hours if anything changes.\n\nBest regards,\n${state.company?.name || "CorridorIQ"} · Dispatch desk`,
  };
  const setLang = (l) => { bg.querySelector("#nt-text").value = txt[l]; bg.querySelectorAll("#nt-lang button").forEach((b) => b.classList.toggle("on", b.dataset.l === l)); };
  bg.querySelectorAll("#nt-lang button").forEach((b) => b.onclick = () => setLang(b.dataset.l));
  bg.querySelector("#nt-h").textContent = `${s.id} · ${s.cargo}`;
  setLang("az");
  bg.classList.add("show");
}

let lastPaint = 0;
function loop(now) {
  if (!running) return;
  if (view === "globe" && globe) { globe.updatePositions((s) => positionAt(s, simElapsed(s, now))); requestAnimationFrame(loop); return; }
  if (now - lastPaint > 40) {
    lastPaint = now;
    const feats = [], done = [];
    for (const s of ships) {
      const el = simElapsed(s, now);
      const p = positionAt(s, el);
      const icon = (p.mode === "rail" ? "train-" : "ship-") + s.risk_level;
      feats.push({ type: "Feature", properties: { id: s.id, icon, bearing: p.bearing, c: LEVEL_COLOR[s.risk_level], sel: s.id === selected }, geometry: { type: "Point", coordinates: p.pos } });
      const coords = [];
      for (let i = 0; i < p.seg; i++) coords.push(...(i ? s.segments[i].path.slice(1) : s.segments[i].path));
      const cur = s.segments[p.seg].path;
      const upto = p.idx ?? 0;
      coords.push(...cur.slice(coords.length ? 1 : 0, upto + 1), p.pos);
      if (coords.length > 1) done.push({ type: "Feature", properties: { color: s.color }, geometry: { type: "LineString", coordinates: coords } });
    }
    map.getSource("veh").setData({ type: "FeatureCollection", features: feats });
    map.getSource("done").setData({ type: "FeatureCollection", features: done });
    const k = (now % 2000) / 2000;
    map.setPaintProperty("veh-pulse", "circle-radius", 8 + k * 16);
    map.setPaintProperty("veh-pulse", "circle-opacity", 0.22 * (1 - k));
    map.setPaintProperty("veh-pulse", "circle-stroke-opacity", 0.6 * (1 - k));
  }
  requestAnimationFrame(loop);
}
