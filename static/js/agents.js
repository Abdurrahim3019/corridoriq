// 3. Agent komandası: əmr paneli → LangGraph axını (SSE) → holoqrafik masa + terminallar → nəticələr
import { api, countUp, fmt, state, streamSSE, takeIntent, toast } from "./app.js";
import { C, gantt, legend } from "./charts.js";
import { AGENTS, HoloTable } from "./holo.js";
import { createMap } from "./maps.js";

let holo, priority = "balanced", running = false, resMap = null, lastResult = null, t0 = 0;
let spans = {}, traceT = 0, traceRaf = 0, events = [];
const terms = {};
const TERM_ORDER = [...AGENTS.map((a) => a.id), "system"];

export async function init() {
  const o = document.getElementById("f-origin"), d = document.getElementById("f-dest");
  o.innerHTML = state.meta.origins.map((n) => `<option value="${n.id}">${n.name} (${n.country})</option>`).join("");
  d.innerHTML = state.meta.destinations.map((n) => `<option value="${n.id}">${n.name} (${n.country})</option>`).join("");
  document.querySelectorAll("#f-priority button").forEach((b) => b.onclick = () => {
    priority = b.dataset.p; document.querySelectorAll("#f-priority button").forEach((x) => x.classList.toggle("on", x === b));
  });
  holo = new HoloTable(document.getElementById("holo-canvas"), document.getElementById("holo-labels"));
  const tg = document.getElementById("terms");
  tg.style.gridTemplateColumns = "repeat(4, 1fr)";
  tg.innerHTML = TERM_ORDER.map((id) => {
    const a = AGENTS.find((x) => x.id === id) || { name: "Sistem jurnalı", role: "Bütün hadisələr", color: "#8aa3bd" };
    return `<div class="panel term" id="term-${id}"><div class="th"><span class="led"></span><span style="color:${a.color}">${a.name}</span><span class="mono">${a.role}</span></div><div class="tb"></div></div>`;
  }).join("");
  TERM_ORDER.forEach((id) => (terms[id] = document.querySelector(`#term-${id} .tb`)));
  document.getElementById("cmd-run").onclick = run;
  document.getElementById("lab-run").onclick = runLab;
  document.getElementById("trace-legend").innerHTML = legend([{ color: C.s1, label: "agentin aktiv olduğu vaxt" }, { kind: "ln", color: "rgba(255,255,255,.55)", label: "hadisə" },
    { kind: "ln", color: C.s2, label: "handoff (Command)" }, { kind: "ln", color: C.bad, label: "təhlükəsizlik" }]);
  if (state.status.mode !== "live") document.getElementById("cmd-note").innerHTML = "⚠️ Demo rejimi: komitə qayda əsaslı işləyir. Canlı CrewAI/AutoGen üçün <span class='mono'>.env</span>-ə OPENAI_API_KEY əlavə edin.";
}

export function show() {
  holo?.resize(); holo?.start();
  const it = takeIntent("agents");
  if (!it) return;
  if (it.prefill) prefill(it.prefill);
  if (it.action === "run" || it.prefill) setTimeout(() => { document.getElementById("page-agents").scrollTo({ top: 0, behavior: "smooth" }); run(); }, 400);
  if (it.action === "trace") setTimeout(() => document.getElementById("trace-panel").scrollIntoView({ behavior: "smooth", block: "center" }), 300);
}

function prefill(p) {
  const setSel = (id, val) => {
    const sel = document.getElementById(id);
    if (![...sel.options].some((o) => o.value === val)) { const o = document.createElement("option"); o.value = val; o.textContent = val; sel.appendChild(o); }
    sel.value = val;
  };
  setSel("f-origin", p.origin); setSel("f-dest", p.destination);
  document.getElementById("f-cargo").value = p.cargo; document.getElementById("f-cont").value = p.containers;
  document.getElementById("f-value").value = Math.round(p.value_usd); document.getElementById("f-deadline").value = Math.round(p.deadline_days);
  toast(`Forma dolduruldu: ${p.cargo}`);
}

// --------------------------------------------------- canlı agent trace (Gantt)
function traceEvent(ev) {
  if (ev.type !== "agent" || ev.t === undefined) return;
  events.push(ev);
  traceT = Math.max(traceT, ev.t);
  const sp = spans[ev.agent] || (spans[ev.agent] = { start: null, end: null, events: [] });
  if (ev.status === "start" && sp.start == null) sp.start = ev.t;
  if (sp.start == null) sp.start = ev.t;
  if (ev.status === "done" || (ev.agent === "dispatcher" && ev.status === "handoff")) sp.end = ev.t;
  else sp.events.push({ t: ev.t, kind: ev.status === "security" ? "security" : ev.status === "handoff" ? "handoff" : "info" });
  if (!traceRaf) traceRaf = requestAnimationFrame(() => { traceRaf = 0; drawTrace(); });
}
function drawTrace(final = false) {
  const rows = AGENTS.map((a) => ({ label: a.name, dot: a.color, ...(spans[a.id] || { start: null, end: null, events: [] }) }));
  if (final) rows.forEach((r) => { if (r.start != null && r.end == null) r.end = traceT; });
  gantt(document.getElementById("trace"), rows, Math.max(traceT * 1.04, 1), { now: traceT });
  const par = spans.weather_analyst && spans.risk_scout && spans.weather_analyst.end && spans.risk_scout.end
    ? Math.max(0, Math.min(spans.weather_analyst.end, spans.risk_scout.end) - Math.max(spans.weather_analyst.start, spans.risk_scout.start)) : 0;
  document.getElementById("trace-tag").textContent = `${events.length} HADİSƏ · T+${traceT.toFixed(2)}s${par > 0 ? ` · PARALEL ${par.toFixed(2)}s` : ""}`;
}
export function hide() { holo?.stop(); }

function typeLine(el, text, cls = "") {
  el.querySelectorAll(".caret").forEach((c) => c.classList.remove("caret"));
  const div = document.createElement("div"); if (cls) div.className = cls; div.classList.add("caret");
  el.appendChild(div);
  let i = 0;
  const step = Math.max(1, Math.ceil(text.length / 40));
  const iv = setInterval(() => {
    i += step; div.textContent = text.slice(0, i);
    el.scrollTop = el.scrollHeight;
    if (i >= text.length) clearInterval(iv);
  }, 16);
}

const ICON = { start: "▶", info: "›", done: "✓", handoff: "⇢", security: "⛔", error: "✗" };
let prevAgent = "dispatcher";
const FLOW_FROM = { route_planner: "dispatcher", weather_analyst: "route_planner", risk_scout: "route_planner", cost_engineer: "weather_analyst", compliance: "cost_engineer", committee: "compliance" };

function onEvent(ev) {
  traceEvent(ev);
  const clockEl = document.getElementById("holo-clock");
  if (ev.t !== undefined) clockEl.textContent = `T+${ev.t.toFixed(2)}s · ${ev.type === "result" ? "tamamlandı" : ev.agent ? AGENTS.find((a) => a.id === ev.agent)?.name : ""}`;
  if (ev.type === "agent") {
    const tEl = terms[ev.agent] || terms.system;
    const cls = ev.status === "security" ? "sec" : ev.status === "done" ? "ok" : ev.status === "handoff" ? "ho" : "";
    typeLine(tEl, `${ICON[ev.status] || "›"} ${ev.message}`, cls);
    terms.system.insertAdjacentHTML("beforeend", `<div><span style="color:${AGENTS.find((a) => a.id === ev.agent)?.color}">[${ev.t?.toFixed(1)}s] ${ev.agent}</span> ${fmt.esc(ev.message.slice(0, 80))}</div>`);
    terms.system.scrollTop = terms.system.scrollHeight;
    const term = document.getElementById("term-" + ev.agent);
    if (ev.status === "start") {
      term?.classList.add("active"); term?.classList.remove("done");
      holo.setState(ev.agent, "active");
      const from = FLOW_FROM[ev.agent] || prevAgent;
      if (from !== ev.agent) holo.packet(from, ev.agent, AGENTS.find((a) => a.id === ev.agent)?.color, 4);
      if (ev.agent !== "dispatcher") holo.packet("dispatcher", ev.agent, "#ffd36b", 1);
      prevAgent = ev.agent;
    } else if (ev.status === "done") {
      term?.classList.remove("active"); term?.classList.add("done");
      holo.setState(ev.agent, "done");
      holo.packet(ev.agent, "dispatcher", "#36e39a", 2);
    } else if (ev.status === "handoff") {
      holo.packet("dispatcher", ev.data?.to || "route_planner", "#ffd36b", 5);
      holo.setState("dispatcher", "done");
    } else if (ev.status === "security") {
      holo.alert(ev.agent);
    } else if (ev.status === "info") {
      holo.ripple(ev.agent);
    }
  } else if (ev.type === "result") {
    lastResult = ev;
    traceT = Math.max(traceT, ev.t || 0); drawTrace(true);
    if (!ev.ok) { toast(ev.message, true); return; }
    renderResults(ev);
    document.dispatchEvent(new CustomEvent("ciq:alerts-refresh"));
  } else if (ev.type === "error") {
    toast(ev.message, true);
  }
}

async function run() {
  if (running) return;
  running = true;
  const btn = document.getElementById("cmd-run");
  btn.classList.add("running"); btn.disabled = true; btn.textContent = "Agentlər işləyir…";
  holo.reset(); prevAgent = "dispatcher";
  spans = {}; events = []; traceT = 0; drawTrace();
  Object.values(terms).forEach((t) => (t.innerHTML = ""));
  document.querySelectorAll(".term").forEach((t) => t.classList.remove("active", "done"));
  document.getElementById("results").classList.remove("show");
  const body = {
    origin: document.getElementById("f-origin").value, destination: document.getElementById("f-dest").value,
    cargo: document.getElementById("f-cargo").value, containers: +document.getElementById("f-cont").value,
    value_usd: +document.getElementById("f-value").value, deadline_days: +document.getElementById("f-deadline").value, priority,
  };
  t0 = performance.now();
  try { await streamSSE("/api/plan", body, onEvent); }
  catch (e) { toast("Xəta: " + e.message, true); }
  finally { running = false; btn.classList.remove("running"); btn.disabled = false; btn.textContent = "▶ Agentlərə əmr ver"; }
}

function histogram(canvas, sim, deadline, color) {
  const r = canvas.getBoundingClientRect(); canvas.width = r.width * 2; canvas.height = r.height * 2;
  const g = canvas.getContext("2d"), { counts, edges } = sim.histogram;
  const max = Math.max(...counts), lo = edges[0], hi = edges[edges.length - 1];
  const W = canvas.width, H = canvas.height, bw = W / counts.length;
  counts.forEach((c, i) => {
    const h = (c / max) * (H - 14), late = edges[i] > deadline;
    g.fillStyle = late ? "rgba(255,77,94,.75)" : color; g.globalAlpha = 0.85;
    g.fillRect(i * bw + 1, H - h, bw - 2, h);
  });
  g.globalAlpha = 1;
  if (deadline > lo && deadline < hi) {
    const x = ((deadline - lo) / (hi - lo)) * W;
    g.strokeStyle = "#fff"; g.setLineDash([5, 4]); g.lineWidth = 2; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke();
    g.fillStyle = "#fff"; g.font = "600 18px JBM, monospace"; g.fillText("son tarix", Math.min(x + 6, W - 90), 18);
  }
}

async function renderResults(ev) {
  const box = document.getElementById("results"); box.classList.add("show");
  const v = ev.verdict, sims = ev.sims;
  const best = ev.options.find((o) => o.corridor_id === v.recommended_option);
  const bs = sims[v.recommended_option];
  const worst = ev.options.filter((o) => !sims[o.corridor_id].compliance_blocked).reduce((a, o) => sims[o.corridor_id].total_cost_usd > sims[a.corridor_id].total_cost_usd ? o : a, best);
  const saving = sims[worst.corridor_id].total_cost_usd - bs.total_cost_usd;
  document.getElementById("verdict").innerHTML = `
    <div>
      <div class="eyebrow">KOMİTƏNİN QƏRARI · ${fmt.esc(v.engine || "")}</div>
      <h2>${fmt.esc(v.headline)}</h2>
      <div style="color:#c6d9ea">${fmt.esc(v.reasoning)}</div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-top:14px">
        <div><div class="eyebrow" style="color:var(--amber)">ƏSAS RİSKLƏR</div><ul>${(v.key_risks || []).map((r) => `<li>${fmt.esc(r)}</li>`).join("")}</ul></div>
        <div><div class="eyebrow" style="color:var(--teal)">DİSPETÇER ÜÇÜN ADDIMLAR</div><ul>${(v.actions || []).map((r) => `<li>${fmt.esc(r)}</li>`).join("")}</ul></div>
      </div>
      ${ev.compliance.flags.length ? `<div style="margin-top:12px">${ev.compliance.flags.map((f) => `<div class="chip ${f.level === "block" ? "high" : "medium"}" style="margin:3px 4px 0 0;white-space:normal">${fmt.esc(f.message)}</div>`).join("")}</div>` : ""}
      <div style="display:flex;gap:10px;margin-top:16px;align-items:center">
        <button class="btn primary" id="book-btn">Rezervasiya et → ${fmt.esc(best.name)}</button>
        <button class="btn" id="report-btn">📄 Hesabat (PDF)</button>
        <span class="muted" style="font-size:12px">Agent özü rezervasiya edə bilməz: insan təsdiqi tələb olunur</span>
      </div>
    </div>
    <div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:12px">
        <div class="panel kpi"><div class="k">Qənaət (ən bahalıya nisbətən)</div><div class="v green" id="v-save">$0</div></div>
        <div class="panel kpi"><div class="k">Vaxtında çatma</div><div class="v" id="v-ot">0%</div></div>
      </div>
      <div class="opinions">${(v.opinions || []).map((o) => `<div class="opinion"><b>${fmt.esc(o.role)} → ${fmt.esc(o.recommended_option)}</b>${fmt.esc(o.argument)}</div>`).join("") ||
        (ev.intel?.brief ? `<div class="opinion"><b>KƏŞFİYYAT BRİFİNQİ</b>${fmt.esc(ev.intel.brief.brief || "")}</div>` : `<div class="opinion"><b>QEYD</b>Direktorların fərdi rəyləri canlı (CrewAI) rejimdə görünür.</div>`)}</div>
    </div>`;
  countUp(document.getElementById("v-save"), Math.max(saving, 0), { money: true });
  countUp(document.getElementById("v-ot"), bs.on_time_prob * 100, { suffix: "%" });
  const bb = document.getElementById("book-btn");
  bb.onclick = async () => {
    if (!bb.dataset.armed) { bb.dataset.armed = "1"; bb.textContent = "✓ Təsdiqləyirəm (dispetçer imzası)"; bb.classList.remove("primary"); bb.classList.add("danger"); return; }
    try {
      const req = ev.request;
      const s = await api("/api/shipments", { method: "POST", json: { cargo: req.cargo, containers: req.containers, value_usd: req.value_usd, origin: req.origin, destination: req.destination, corridor_id: best.corridor_id, deadline_days: req.deadline_days, human_confirmed: true } });
      toast(`Rezervasiya edildi: ${s.id}. Nəzarət mərkəzində izləyə bilərsiniz.`);
      bb.disabled = true; bb.textContent = `Rezervasiya edildi: ${s.id}`;
      state.pages.control?.refresh?.();
    } catch (e) { toast(e.message, true); }
  };

  document.getElementById("report-btn").onclick = () => report(ev);
  const ob = document.getElementById("options");
  const sorted = [...ev.options].sort((a, b) => sims[a.corridor_id].score - sims[b.corridor_id].score);
  renderCompare(ev, sorted);
  ob.innerHTML = sorted.map((o) => {
    const s = sims[o.corridor_id];
    return `<div class="panel opt ${o.corridor_id === v.recommended_option ? "best" : ""} ${s.compliance_blocked ? "blocked" : ""}">
      <div class="hd"><span class="sw" style="background:${o.color}"></span><h3>${fmt.esc(o.name)}</h3>${o.corridor_id === v.recommended_option ? '<span class="chip low" style="margin-left:auto">TÖVSİYƏ</span>' : ""}</div>
      <div class="muted" style="font-size:12px;margin-top:3px">${fmt.esc(o.summary)} · ${fmt.num(o.km)} km</div>
      <div class="nums">
        <div>P50 MÜDDƏT<b>${s.days_p50} g</b></div><div>VAXTINDA<b style="color:${s.on_time_prob > 0.7 ? "var(--green)" : s.on_time_prob > 0.4 ? "var(--amber)" : "var(--red)"}">${Math.round(s.on_time_prob * 100)}%</b></div><div>ÜMUMİ XƏRC<b>${fmt.usd(s.total_cost_usd)}</b></div>
        <div>P10–P90<b style="font-size:13px">${s.days_p10}–${s.days_p90} g</b></div><div>CƏRİMƏ RİSKİ<b style="font-size:13px">${fmt.usd(s.penalty_usd)}</b></div><div>CO₂<b style="font-size:13px">${s.co2_t} t</b></div>
      </div>
      <canvas data-c="${o.corridor_id}"></canvas>
      <div class="muted mono" style="font-size:10px;margin-top:4px">Monte Carlo: ${fmt.num(s.simulations)} ssenari · çatma müddətinin paylanması</div>
    </div>`;
  }).join("");
  ob.querySelectorAll("canvas").forEach((c) => {
    const o = ev.options.find((x) => x.corridor_id === c.dataset.c);
    histogram(c, sims[c.dataset.c], ev.request.deadline_days, o.color);
  });
  gsap.from("#verdict", { y: 20, opacity: 0, duration: 0.6 });
  gsap.from("#cmp tbody tr", { x: -12, opacity: 0, stagger: 0.05, duration: 0.35, delay: 0.2 });
  gsap.from("#options .opt", { y: 24, opacity: 0, stagger: 0.08, duration: 0.5 });
  box.scrollIntoView({ behavior: "smooth", block: "start" });

  if (!resMap) resMap = await createMap("res-map", { center: [50, 38], zoom: 2.6 });
  const feats = sorted.map((o) => ({ type: "Feature", properties: { color: o.color, best: o.corridor_id === v.recommended_option, blocked: sims[o.corridor_id].compliance_blocked }, geometry: { type: "LineString", coordinates: o.geometry } }));
  if (resMap.getSource("opts")) resMap.getSource("opts").setData({ type: "FeatureCollection", features: feats });
  else {
    resMap.addSource("opts", { type: "geojson", data: { type: "FeatureCollection", features: feats } });
    resMap.addLayer({ id: "opts-glow", type: "line", source: "opts", filter: ["get", "best"], paint: { "line-color": ["get", "color"], "line-width": 12, "line-blur": 8, "line-opacity": 0.4 } });
    resMap.addLayer({ id: "opts", type: "line", source: "opts", filter: ["!", ["get", "blocked"]], layout: { "line-cap": "round" }, paint: { "line-color": ["get", "color"], "line-width": ["case", ["get", "best"], 3.5, 1.6], "line-opacity": ["case", ["get", "best"], 1, 0.45] } });
    resMap.addLayer({ id: "opts-blocked", type: "line", source: "opts", filter: ["get", "blocked"], paint: { "line-color": "#ff4d5e", "line-width": 1.6, "line-opacity": 0.7, "line-dasharray": [2, 2] } });
    let dash = 0;
    const anim = () => { dash = (dash + 0.08) % 8; if (resMap.getLayer("opts-glow")) resMap.setPaintProperty("opts-glow", "line-opacity", 0.25 + Math.abs(Math.sin(dash)) * 0.3); requestAnimationFrame(anim); };
    anim();
  }
  resMap.resize();
  const all = feats.flatMap((f) => f.geometry.coordinates);
  const lons = all.map((c) => c[0]), lats = all.map((c) => c[1]);
  resMap.fitBounds([[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]], { padding: 40, duration: 1200 });
}

async function runLab() {
  const out = document.getElementById("lab-out");
  const btn = document.getElementById("lab-run");
  btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> Agentlər söhbət edir…';
  out.innerHTML = `<div class="lab-msg"><div class="who">SİSTEM</div>Analitik və İcraçı agentlər işə salındı (RoundRobinGroupChat)…</div>`;
  try {
    const r = await api("/api/lab", { method: "POST", json: { question: document.getElementById("lab-q").value } });
    if (r.mode === "blocked") { out.innerHTML = `<div class="lab-msg" style="border-color:rgba(255,77,94,.5)"><div class="who" style="color:var(--red)">⛔ BLOKLANDI</div>${r.layers.filter((l) => l.status === "blocked").map((l) => fmt.esc(l.name + ": " + l.detail)).join("<br>")}</div>`; return; }
    if (r.mode !== "live") { out.innerHTML = `<div class="lab-msg"><div class="who">QEYD</div>${fmt.esc(r.note || "AutoGen üçün OPENAI_API_KEY lazımdır.")}</div>`; return; }
    out.innerHTML = "";
    for (const m of r.transcript) {
      const exec = m.source === "Icraci";
      const html = fmt.esc(m.content).replace(/```(?:python)?\n([\s\S]*?)```/g, (_, c) => `<pre>${c}</pre>`);
      out.insertAdjacentHTML("beforeend", `<div class="lab-msg ${exec ? "exec" : ""}"><div class="who">${exec ? "İCRAÇI · SANDBOX" : m.source === "user" ? "SUAL" : "ANALİTİK · " + state.status.model}</div>${html}</div>`);
    }
    for (const b of r.blocked || []) out.insertAdjacentHTML("beforeend", `<div class="lab-msg" style="border-color:rgba(255,77,94,.5)"><div class="who" style="color:var(--red)">⛔ KOD İCRA OLUNMADI</div>${fmt.esc(b.reasons.join(", "))}<pre>${fmt.esc(b.code)}</pre></div>`);
    gsap.from("#lab-out .lab-msg", { y: 12, opacity: 0, stagger: 0.12, duration: 0.4 });
  } catch (e) { toast(e.message, true); }
  finally { btn.disabled = false; btn.textContent = "Laboratoriyanı işə sal"; }
}


// --------------------------------------------------- variantların müqayisə cədvəli
function renderCompare(ev, sorted) {
  const sims = ev.sims, v = ev.verdict;
  const ok = sorted.filter((o) => !sims[o.corridor_id].compliance_blocked);
  const maxCost = Math.max(...ok.map((o) => sims[o.corridor_id].total_cost_usd), 1);
  const maxCo2 = Math.max(...sorted.map((o) => sims[o.corridor_id].co2_t), 0.01);
  const minScore = Math.min(...ok.map((o) => sims[o.corridor_id].score));
  document.getElementById("cmp").innerHTML = `<table class="tbl cmp"><thead><tr><th>#</th><th>Dəhliz</th><th class="num">P50</th><th class="num">P10–P90</th><th>Vaxtında çatma</th><th>Ümumi xərc</th><th class="num">Cərimə riski</th><th>CO₂</th><th class="num">Risk indeksi</th><th class="num">Bal ↓</th></tr></thead><tbody>
    ${sorted.map((o, i) => {
      const s = sims[o.corridor_id], best = o.corridor_id === v.recommended_option;
      return `<tr class="${best ? "best" : ""} ${s.compliance_blocked ? "blocked" : ""}">
        <td class="mono muted">${i + 1}</td>
        <td><span class="sw" style="background:${o.color}"></span><b>${fmt.esc(o.name)}</b>${best ? ' <span class="chip low">TÖVSİYƏ</span>' : ""}${s.compliance_blocked ? ' <span class="chip high">SANKSİYA</span>' : ""}<br><small class="muted">${fmt.esc(o.summary)} · ${fmt.num(o.km)} km</small></td>
        <td class="num"><b>${s.days_p50}</b> g</td><td class="num">${s.days_p10}–${s.days_p90} g</td>
        <td><div class="cell-bar"><div class="inbar"><i style="width:${s.on_time_prob * 100}%;background:${s.on_time_prob >= 0.7 ? C.ok : s.on_time_prob >= 0.4 ? C.warn : C.bad}"></i></div><span class="mono">${Math.round(s.on_time_prob * 100)}%</span></div></td>
        <td><div class="cell-bar"><div class="inbar"><i style="width:${Math.min(100, (s.total_cost_usd / maxCost) * 100)}%"></i></div><span class="mono">${fmt.usd(s.total_cost_usd)}</span></div></td>
        <td class="num">${fmt.usd(s.penalty_usd)}</td>
        <td><div class="cell-bar"><div class="inbar"><i style="width:${(s.co2_t / maxCo2) * 100}%"></i></div><span class="mono">${s.co2_t} t</span></div></td>
        <td class="num">${s.risk_index.toFixed(2)}</td><td class="num"><b>${s.compliance_blocked ? "—" : s.score.toFixed(2)}</b>${!s.compliance_blocked && s.score === minScore ? " ★" : ""}</td></tr>`;
    }).join("")}</tbody></table>
    <div class="card-note">Bal = prioritetə görə çəkili xərc, müddət, gecikmə ehtimalı və CO₂ (aşağı = yaxşı). Sanksiya riski olan marşrut avtomatik çıxdaş edilir. Prioritet: <b>${{ balanced: "Balans", speed: "Sürət", cost: "Xərc", green: "CO₂" }[ev.request.priority]}</b>.</div>`;
}

// --------------------------------------------------- çap olunan hesabat (PDF kimi yadda saxlanılır)
function report(ev) {
  const v = ev.verdict, sims = ev.sims, req = ev.request;
  const best = ev.options.find((o) => o.corridor_id === v.recommended_option), bs = sims[best.corridor_id];
  const sorted = [...ev.options].sort((a, b) => sims[a.corridor_id].score - sims[b.corridor_id].score);
  const nm = (id) => [...state.meta.origins, ...state.meta.destinations].find((n) => n.id === id)?.name || id;
  const e = fmt.esc, now = new Date();
  const ts = `${fmt.date(now.toISOString(), true)} ${now.getUTCFullYear()}, ${now.toLocaleTimeString("az-AZ", { timeZone: "Asia/Baku", hour12: false, hour: "2-digit", minute: "2-digit" })}`;
  const traceRows = AGENTS.filter((a) => spans[a.id]?.start != null).map((a) => { const sp = spans[a.id]; return `<tr><td>${e(a.name)}</td><td>${e(a.role)}</td><td class="n">${sp.start.toFixed(2)}s</td><td class="n">${(sp.end ?? traceT).toFixed(2)}s</td><td class="n">${((sp.end ?? traceT) - sp.start).toFixed(2)}s</td></tr>`; }).join("");
  const html = `<!DOCTYPE html><html lang="az"><head><meta charset="utf-8"><title>CorridorIQ hesabatı · ${e(nm(req.origin))} → ${e(nm(req.destination))}</title>
  <style>
    @page { size: A4; margin: 16mm 14mm; }
    body { font: 11pt/1.5 -apple-system, "Segoe UI", Inter, sans-serif; color: #14202c; margin: 0; }
    .hd { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 3px solid #0b2540; padding-bottom: 10px; margin-bottom: 16px; }
    .hd b { font-size: 20pt; color: #0b2540; letter-spacing: .02em; } .hd small { display: block; color: #5a6b7c; font-size: 9pt; letter-spacing: .12em; }
    h1 { font-size: 16pt; margin: 0 0 4px; } h2 { font-size: 11.5pt; margin: 18px 0 6px; color: #0b2540; text-transform: uppercase; letter-spacing: .06em; }
    .muted { color: #5a6b7c; } .box { border: 1px solid #cfd8e2; border-radius: 8px; padding: 10px 12px; background: #f6f9fc; }
    .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin: 12px 0; }
    .kpis div { border: 1px solid #cfd8e2; border-radius: 8px; padding: 8px 10px; } .kpis span { display: block; font-size: 8pt; color: #5a6b7c; text-transform: uppercase; letter-spacing: .08em; } .kpis b { font-size: 14pt; }
    table { width: 100%; border-collapse: collapse; font-size: 9.5pt; } th { text-align: left; font-size: 8pt; color: #5a6b7c; text-transform: uppercase; letter-spacing: .06em; border-bottom: 1.5px solid #0b2540; padding: 5px 6px; }
    td { border-bottom: 1px solid #e1e7ee; padding: 5px 6px; vertical-align: top; } td.n { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; } tr.best td { background: #e7f8f3; font-weight: 600; }
    .sw { display: inline-block; width: 9px; height: 9px; border-radius: 2px; margin-right: 6px; } ul { margin: 4px 0; padding-left: 18px; }
    .grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; } .foot { margin-top: 22px; padding-top: 8px; border-top: 1px solid #cfd8e2; font-size: 8.5pt; color: #5a6b7c; }
    .flag { display: inline-block; padding: 2px 8px; border-radius: 10px; font-size: 8.5pt; margin: 2px 4px 2px 0; background: #fff1f2; color: #a8122a; border: 1px solid #f5b5bf; }
  </style></head><body>
  <div class="hd"><div><b>CorridorIQ</b><small>ORTA DƏHLİZ · AI QƏRAR HESABATI</small></div><div class="muted" style="text-align:right">${e(state.company?.name || "")}<br>${e(ts)} · Bakı vaxtı</div></div>
  <h1>${e(nm(req.origin))} → ${e(nm(req.destination))}: ${e(best.name)}</h1>
  <div class="muted">${e(req.cargo)} · ${req.containers} FEU · dəyər ${fmt.usd(req.value_usd)} · son tarix ${req.deadline_days} gün · prioritet: ${e({ balanced: "balans", speed: "sürət", cost: "xərc", green: "CO₂" }[req.priority])}</div>
  <div class="kpis"><div><span>P50 müddət</span><b>${bs.days_p50} gün</b></div><div><span>Vaxtında çatma</span><b>${Math.round(bs.on_time_prob * 100)}%</b></div><div><span>Ümumi xərc</span><b>${fmt.usd(bs.total_cost_usd)}</b></div><div><span>CO₂</span><b>${bs.co2_t} t</b></div></div>
  <div class="box"><b>${e(v.headline)}</b><div style="margin-top:4px">${e(v.reasoning)}</div><div class="muted" style="margin-top:6px;font-size:9pt">Qərar mühərriki: ${e(v.engine || "")}</div></div>
  <div class="grid2"><div><h2>Əsas risklər</h2><ul>${(v.key_risks || []).map((r) => `<li>${e(r)}</li>`).join("")}</ul></div><div><h2>Dispetçer üçün addımlar</h2><ul>${(v.actions || []).map((r) => `<li>${e(r)}</li>`).join("")}</ul></div></div>
  ${ev.compliance.flags.length ? `<h2>Uyğunluq</h2>${ev.compliance.flags.map((f) => `<span class="flag">${e(f.message)}</span>`).join("")}` : ""}
  <h2>Variantların müqayisəsi (Monte Carlo, ${fmt.num(bs.simulations)} ssenari / variant)</h2>
  <table><thead><tr><th>Dəhliz</th><th>P50</th><th>P10–P90</th><th>Vaxtında</th><th>Ümumi xərc</th><th>Cərimə riski</th><th>CO₂</th></tr></thead><tbody>
  ${sorted.map((o) => { const s = sims[o.corridor_id]; return `<tr class="${o.corridor_id === best.corridor_id ? "best" : ""}"><td><span class="sw" style="background:${o.color}"></span>${e(o.name)}${s.compliance_blocked ? " (sanksiya riski)" : ""}</td><td class="n">${s.days_p50} g</td><td class="n">${s.days_p10}–${s.days_p90} g</td><td class="n">${Math.round(s.on_time_prob * 100)}%</td><td class="n">${fmt.usd(s.total_cost_usd)}</td><td class="n">${fmt.usd(s.penalty_usd)}</td><td class="n">${s.co2_t} t</td></tr>`; }).join("")}
  </tbody></table>
  ${(v.opinions || []).length ? `<h2>Komitə üzvlərinin rəyləri (CrewAI)</h2><ul>${v.opinions.map((o) => `<li><b>${e(o.role)}</b> → ${e(o.recommended_option)}: ${e(o.argument)}</li>`).join("")}</ul>` : ""}
  ${traceRows ? `<h2>Agent icra qrafiki (trace)</h2><table><thead><tr><th>Agent</th><th>Rol</th><th>Başladı</th><th>Bitdi</th><th>Müddət</th></tr></thead><tbody>${traceRows}</tbody></table>` : ""}
  <div class="foot">Bütün rəqəmlər deterministik kodla (Monte Carlo simulyasiyası) hesablanıb; LLM yalnız izah edir. Rezervasiya dispetçerin təsdiqi olmadan edilmir. CorridorIQ · LangGraph · CrewAI · NeMo Guardrails.</div>
  <script>window.onload = () => setTimeout(() => window.print(), 300);<\/script></body></html>`;
  const w = window.open("", "_blank");
  if (!w) { toast("Brauzer yeni pəncərəni blokladı: pop-up icazəsi verin", true); return; }
  w.document.open(); w.document.write(html); w.document.close();
}
