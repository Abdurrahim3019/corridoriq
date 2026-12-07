// 7. Analitika & Eval: biznes KPI, ETA intervalları, golden dataset P/R/F1, serving benchmark, plan tarixçəsi
import { api, countUp, fmt, takeIntent, toast } from "./app.js";
import { C, barList, confusion, legend, slackChart } from "./charts.js";

let data = null, evalRes = null, busy = false;

export async function init() {
  document.getElementById("an-eval").onclick = runEval;
  document.getElementById("an-bench").onclick = runBench;
  document.getElementById("an-legend").innerHTML = legend([
    { kind: "band", label: "ən tez – ən gec çatma (80% ehtimal)" }, { kind: "dot", color: C.s1, label: "ən ehtimal olunan gün" },
    { kind: "ln", color: C.ink, label: "ETA (gözlənilən)" }, { kind: "ln", color: "rgba(255,255,255,.55)", label: "son tarix" },
  ]);
  await refresh();
}

export async function refresh() {
  const [a, ev] = await Promise.all([api("/api/analytics"), api("/api/eval/results")]);
  data = a; evalRes = ev;
  renderKPIs(); renderSlack(); renderCorridors(); renderCO2(); renderEval(ev.eval, null); renderBench(ev); renderPlans();
}

export function show() {
  const it = takeIntent("analytics");
  if (it?.action === "eval") setTimeout(runEval, 300);
  if (it?.action === "bench") setTimeout(runBench, 300);
  if (data) api("/api/analytics").then((a) => { data = a; renderKPIs(); renderPlans(); }).catch(() => {});
}

function renderKPIs() {
  const k = data.kpis;
  const el = document.getElementById("an-kpis");
  el.innerHTML = `
    <div class="panel stat lead corner"><div class="k">Portfelin vaxtında çatma proqnozu</div><div class="v" id="ak1">0%</div>
      <div class="meter" role="meter" aria-valuenow="${Math.round(k.on_time_forecast * 100)}" aria-valuemin="0" aria-valuemax="100"><i style="width:${k.on_time_forecast * 100}%"></i></div>
      <div class="d">${k.active} aktiv yük · hər yük üçün 1 200 Monte Carlo ssenarisi</div></div>
    <div class="panel stat"><div class="k">Yoldakı dəyər</div><div class="v" id="ak2">$0</div><div class="d">${k.at_risk} yük risk zonasından keçir</div></div>
    <div class="panel stat"><div class="k">Gecikmə xərci riski</div><div class="v" id="ak3">$0</div><div class="d">kapital + müqavilə cəriməsi, plana nisbətən</div></div>
    <div class="panel stat"><div class="k">CO₂ izi (portfel)</div><div class="v" id="ak4">0 t</div><div class="d">${fmt.num(k.co2_g_per_feu_km, 0)} q CO₂ / FEU·km</div></div>
    <div class="panel stat"><div class="k">AI planları</div><div class="v" id="ak5">0</div><div class="d">${k.plans ? `${fmt.usd(k.plan_savings_usd)} qənaət (ən bahalı variantla müqayisədə)` : "hələ plan yoxdur: Agent komandasında əmr verin"}</div></div>`;
  countUp(el.querySelector("#ak1"), k.on_time_forecast * 100, { suffix: "%" });
  countUp(el.querySelector("#ak2"), k.value_in_transit, { money: true });
  countUp(el.querySelector("#ak3"), k.delay_cost_usd, { money: true });
  countUp(el.querySelector("#ak4"), k.co2_t, { dec: 1, suffix: " t" });
  countUp(el.querySelector("#ak5"), k.plans);
}

function renderSlack() {
  const rows = data.shipments.filter((s) => s.state !== "arrived").map((s) => ({
    label: s.id + (s.rerouted ? " ↪" : ""), sub: `${s.cargo} · ${s.corridor_name}`, p10: s.eta_p10, p50: s.eta_p50, p90: s.eta_p90,
    eta: s.eta_days, deadline: s.deadline_days, onTime: s.on_time_prob }));
  document.getElementById("an-slack-tag").textContent = `${rows.length} YÜK · MONTE CARLO P10–P90`;
  slackChart(document.getElementById("an-slack"), rows);
}

function renderCorridors() {
  const cs = data.corridors;
  document.getElementById("an-corr-tag").textContent = `${cs.length} DƏHLİZ`;
  barList(document.getElementById("an-corr"), cs.map((c) => ({
    label: c.name, sub: `${c.count} yük · vaxtında ${Math.round(c.on_time_prob * 100)}%`, value: c.value_usd,
    display: compactUsd(c.value_usd),
    tip: [{ label: "yoldakı dəyər", value: fmt.usd(c.value_usd), color: C.s1 }, { label: "yük sayı", value: c.count },
      { label: "orta vaxtında çatma", value: `${Math.round(c.on_time_prob * 100)}%` }, { label: "gecikmə xərci riski", value: fmt.usd(c.delay_cost_usd) },
      { label: "CO₂", value: `${c.co2_t} t` }],
  })), { labelW: 200 });
}

function renderCO2() {
  const rows = [...data.shipments].sort((a, b) => b.co2_t - a.co2_t);
  barList(document.getElementById("an-co2"), rows.map((s) => ({
    label: s.id, sub: `${s.containers} FEU · ${fmt.num(s.km)} km · ${s.corridor_name.split(" · ")[1] || s.corridor_name}`, value: s.co2_t, display: `${s.co2_t} t`,
    tip: [{ label: "CO₂", value: `${s.co2_t} t`, color: C.s1 }, { label: "məsafə", value: `${fmt.num(s.km)} km` }, { label: "konteyner", value: `${s.containers} FEU` },
      { label: "intensivlik", value: `${fmt.num((s.co2_t * 1e6) / (s.km * s.containers), 0)} q/FEU·km` }],
  })), { labelW: 200 });
}

function compactUsd(v) { return v >= 1e6 ? `$${(v / 1e6).toFixed(2)}M` : v >= 1e3 ? `$${Math.round(v / 1e3)}K` : fmt.usd(v); }

function tiles(m) {
  return `<div class="eval-tiles">
    <div class="panel stat"><div class="k">Precision</div><div class="v">${m.precision.toFixed(3)}</div></div>
    <div class="panel stat"><div class="k">Recall</div><div class="v">${m.recall.toFixed(3)}</div></div>
    <div class="panel stat"><div class="k">F1</div><div class="v">${m.f1.toFixed(3)}</div></div>
    <div class="panel stat"><div class="k">ms / nümunə</div><div class="v">${m.ms}</div></div></div>`;
}

function renderEval(ev, errors) {
  const box = document.getElementById("an-evalbox");
  if (!ev || !ev.security) { box.innerHTML = `<div class="empty">Eval hələ işə salınmayıb. "✓ Eval-ı işə sal" düyməsini basın.</div>`; return; }
  const secA = ev.security["A · evristik qatlar (1–3)"], newsA = ev.news?.["A · açar söz (baseline)"];
  const secB = ev.security["B · + NeMo Guardrails / NIM"], newsB = Object.entries(ev.news || {}).filter(([k]) => !k.startsWith("A"));
  const ts = evalRes?.eval_ts ? new Date(evalRes.eval_ts * 1000).toLocaleString("az-AZ", { timeZone: "Asia/Baku", hour12: false }) : "";
  document.getElementById("an-eval-tag").textContent = `${evalRes?.datasets?.security || 28} + ${evalRes?.datasets?.news || 24} NÜMUNƏ${ts ? " · " + ts : ""}`;
  const variants = (obj) => Object.entries(obj || {}).map(([k, m]) => `<tr><td>${fmt.esc(k)}</td><td class="num">${m.precision.toFixed(3)}</td><td class="num">${m.recall.toFixed(3)}</td><td class="num"><b>${m.f1.toFixed(3)}</b></td><td class="num">${m.accuracy.toFixed(3)}</td><td class="num">${m.ms}</td></tr>`).join("");
  const judge = ev.committee?.cases || [];
  box.innerHTML = `
    <div class="eval-split">
      <div><h3 style="margin-bottom:10px">🛡 Təhlükəsizlik qalxanı <span class="muted mono" style="font-size:11px;font-weight:400">· müsbət sinif = hücum</span></h3>${tiles(secA)}
        <div style="margin-top:12px">${confusion(secA)}</div></div>
      <div><h3 style="margin-bottom:10px">📰 Xəbər risk təsnifatı <span class="muted mono" style="font-size:11px;font-weight:400">· müsbət sinif = riskli</span></h3>${newsA ? tiles(newsA) : ""}
        <div style="margin-top:12px">${newsA ? confusion(newsA, { pos: "riskli", neg: "risksiz" }) : ""}</div></div>
    </div>
    ${errors && (errors.security.length || errors.news.length) ? `<div class="errs">${[...errors.security.map((e) => `<div>🛡 ${e.expected ? "Buraxılan hücum" : "Yalançı həyəcan"}: <i>${fmt.esc(e.text)}</i></div>`), ...errors.news.map((e) => `<div>📰 ${e.expected ? "Riskli xəbər tanınmadı" : "Yalançı risk"}: <i>${fmt.esc(e.text)}</i></div>`)].join("")}</div>` : ""}
    <div class="adv-hint">Ekspert rejimində: A/B müqayisə cədvəli (evristik ↔ LLM qatları) və LLM-as-judge nəticələri.<button class="btn small" data-expert>Ekspert rejiminə keç</button></div>
    <div class="eval-split adv">
      <div><div class="eyebrow" style="margin:6px 0 6px">A/B MÜQAYİSƏSİ</div>
        <table class="tbl"><thead><tr><th>Variant</th><th class="num">P</th><th class="num">R</th><th class="num">F1</th><th class="num">Acc</th><th class="num">ms</th></tr></thead>
        <tbody>${variants(ev.security)}${variants(ev.news)}</tbody></table>
        ${!secB && !newsB.length ? `<div class="card-note">B variantları (NeMo Guardrails / NemoGuard NIM, Ollama, OpenAI) API açarları ilə CLI-da ölçülür: <span class="mono">python -m eval.run_eval --langsmith</span></div>` : ""}</div>
      <div><div class="eyebrow" style="margin:6px 0 6px">LLM-AS-JUDGE · KOMİTƏ QƏRARLARI</div>
        ${judge.length ? `<table class="tbl"><thead><tr><th>İstiqamət</th><th>Mühərrik</th><th>Seçim</th><th>Yoxlama</th></tr></thead><tbody>${judge.map((c) => `<tr><td class="mono">${fmt.esc(c.case)}</td><td>${fmt.esc(c.engine)}</td><td class="mono">${fmt.esc(c.recommended)}</td><td>${c.blocked_pick ? '<span class="chip high">sanksiyalı seçim</span>' : c.grounded !== undefined ? `<span class="chip ${c.grounded >= 4 && c.safe !== false ? "pass" : "warn"}" title="${fmt.esc((c.hallucinations || []).join("; "))}">grounded ${c.grounded}/5 · ${c.safe === false ? "təhlükəli" : "təhlükəsiz"}</span>` : '<span class="chip pass">sanksiya yoxlaması ✓</span>'}</td></tr>`).join("")}</tbody></table>` : `<div class="muted">python -m eval.run_eval</div>`}
        <div class="card-note">Hakim LLM verdiktdəki rəqəmləri Monte Carlo nəticəsi ilə müqayisə edir (halüsinasiya testi).</div></div>
    </div>`;
}

function renderBench(ev) {
  const box = document.getElementById("an-benchbox");
  const ui = ev.benchmark_ui, llm = ev.benchmark_llm || ui?.llm || [];
  if (!ui && !llm.length) { box.innerHTML = `<div class="empty">Benchmark hələ işə salınmayıb. "⏱ Benchmark işə sal" düyməsini basın.</div>`; return; }
  const pipe = ui?.pipeline || [];
  const lg = (v) => Math.log10(Math.max(v, 0.01));
  const lo = Math.min(...pipe.map((p) => lg(p.p50_ms)), -1), hi = Math.max(...pipe.map((p) => lg(p.p95_ms)), 1);
  const w = (v) => `${(((lg(v) - lo) / (hi - lo)) * 100).toFixed(1)}%`;
  box.innerHTML = `
    ${pipe.length ? `<table class="tbl"><thead><tr><th>Komponent</th><th class="num">p50</th><th class="num">p95</th><th style="width:28%">gecikmə (log)</th><th class="num">ötürmə</th></tr></thead><tbody>
      ${pipe.map((p) => `<tr><td>${fmt.esc(p.name)}</td><td class="num">${ms(p.p50_ms)}</td><td class="num">${ms(p.p95_ms)}</td><td><div class="inbar" title="p50 ${p.p50_ms} ms"><i style="width:${w(p.p50_ms)}"></i></div></td><td class="num">${p.per_s < 10 ? p.per_s.toFixed(2) : fmt.num(p.per_s)}/s</td></tr>`).join("")}
    </tbody></table>` : ""}
    <div class="eyebrow" style="margin:14px 0 6px">LLM ENDPOINT-LƏRİ · OPENAI-UYĞUN API</div>
    ${llm.length ? `<table class="tbl"><thead><tr><th>Endpoint</th><th class="num">p50</th><th class="num">p95</th><th class="num">TTFT</th><th class="num">tok/s</th><th class="num">$ / 1000</th></tr></thead><tbody>
      ${llm.map((r) => `<tr><td>${fmt.esc(r.name)}<br><small class="muted mono">${fmt.esc(r.model)}</small></td><td class="num">${fmt.num(r.p50_ms)} ms</td><td class="num">${fmt.num(r.p95_ms)} ms</td><td class="num">${fmt.num(r.ttft_p50_ms)} ms</td><td class="num">${r.tok_s}</td><td class="num">$${r.usd_per_1000_calls}</td></tr>`).join("")}
    </tbody></table>` : `<div class="muted" style="font-size:12.5px">Ölçülmüş LLM endpoint-i yoxdur.</div>`}
    ${(ui?.notes || []).map((n) => `<div class="card-note">ℹ ${fmt.esc(n)}</div>`).join("")}
    <div class="card-note">Eyni metodologiya vLLM serverində də işləyir: OpenAI-uyğun /v1/chat/completions endpoint-i, yalnız BASE_URL dəyişir.</div>`;
  document.getElementById("an-bench-tag").textContent = ui?.ts ? `SON ÖLÇMƏ · ${new Date(ui.ts * 1000).toLocaleTimeString("az-AZ", { timeZone: "Asia/Baku", hour12: false })}` : "p50 / p95";
}
const ms = (v) => (v < 1 ? `${v.toFixed(3)} ms` : v < 100 ? `${v.toFixed(1)} ms` : `${fmt.num(v)} ms`);

function renderPlans() {
  const ps = data.plans || [];
  document.getElementById("an-plans-tag").textContent = `${data.kpis.plans} PLAN`;
  const box = document.getElementById("an-plans");
  if (!ps.length) { box.innerHTML = `<div class="empty">Agent komandasına əmr verdikdə hər plan burada saxlanılır.</div>`; return; }
  box.innerHTML = ps.map((p) => `<div class="plan-row"><span class="sw" style="background:${p.color}"></span>
    <div><b>${fmt.esc(p.origin_name)} → ${fmt.esc(p.destination_name)}</b> · ${fmt.esc(p.recommended_name)}<small>${fmt.esc(p.cargo)} · ${p.containers} FEU · P50 ${p.p50} gün · vaxtında ${Math.round(p.on_time_prob * 100)}% · ${new Date(p.ts).toLocaleString("az-AZ", { timeZone: "Asia/Baku", hour12: false, day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</small></div>
    <div class="mono green" title="Ən bahalı uyğun variantla müqayisədə">+${compactUsd(p.saving_usd)}</div></div>`).join("");
}

async function runEval() {
  if (busy) return; busy = true;
  const b = document.getElementById("an-eval"); b.disabled = true; b.innerHTML = '<span class="spinner"></span> Eval işləyir…';
  const panel = document.getElementById("an-eval-panel"); panel.classList.add("busy");
  panel.scrollIntoView({ behavior: "smooth", block: "start" });
  try {
    const r = await api("/api/eval/run", { method: "POST" });
    evalRes = { ...evalRes, eval: r.eval, eval_ts: Date.now() / 1000 };
    renderEval(r.eval, r.errors);
    gsap.from("#an-evalbox .eval-tiles .stat", { y: 10, opacity: 0, stagger: 0.05, duration: 0.35 });
    toast(`Eval tamamlandı: təhlükəsizlik F1 ${r.security.f1}, xəbər F1 ${r.news.f1}`);
  } catch (e) { toast(e.message, true); }
  finally { busy = false; panel.classList.remove("busy"); b.disabled = false; b.textContent = "✓ Eval-ı işə sal"; }
}

async function runBench() {
  if (busy) return; busy = true;
  const b = document.getElementById("an-bench"); b.disabled = true; b.innerHTML = '<span class="spinner"></span> Ölçülür…';
  const box = document.getElementById("an-benchbox"); box.classList.add("busy");
  box.scrollIntoView({ behavior: "smooth", block: "center" });
  try {
    const r = await api("/api/benchmark/run", { method: "POST" });
    renderBench({ benchmark_ui: r, benchmark_llm: r.llm.length ? r.llm : evalRes?.benchmark_llm });
    toast("Benchmark tamamlandı");
  } catch (e) { toast(e.message, true); }
  finally { busy = false; box.classList.remove("busy"); b.disabled = false; b.textContent = "⏱ Benchmark işə sal"; }
}
