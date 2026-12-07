// Qlobal qabıq: komanda paneli (⌘K), bildiriş mərkəzi, status zolağı, qısayollar və "Təqdimat rejimi"
import { api, fmt, navigate, showLogin, state, toast } from "./app.js";

export const PAGES = [
  { id: "bridge", name: "Kapitan körpüsü", key: "1", desc: "3D körpü, canlı dəniz şəraiti, radar və ECDIS" },
  { id: "control", name: "Nəzarət mərkəzi", key: "2", desc: "3D qlobus, canlı yüklər, istisnalar, ETA intervalları" },
  { id: "port", name: "Ələt limanı (3D)", key: "3", desc: "Rəqəmsal əkiz: kranlar, bərə, qatar canlı" },
  { id: "agents", name: "Agent komandası", key: "4", desc: "LangGraph supervisor · CrewAI · AutoGen" },
  { id: "docs", name: "Sənəd AI", key: "5", desc: "PDF çıxarış, çarpaz yoxlama, injection karantini" },
  { id: "whatif", name: "Simulyator", key: "6", desc: "Ssenari stress-testi və yönləndirmə" },
  { id: "security", name: "Təhlükəsizlik", key: "7", desc: "Guardrails, red-team, OWASP xəritəsi" },
  { id: "analytics", name: "Analitika & Eval", key: "8", desc: "KPI, P/R/F1, benchmark, plan tarixçəsi" },
];

const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* yaddaş yoxdur */ } },
};
const norm = (s) => String(s || "").toLowerCase().replace(/[əƏ]/g, "e").replace(/[ıİI]/g, "i").replace(/[öÖ]/g, "o")
  .replace(/[üÜ]/g, "u").replace(/[şŞ]/g, "s").replace(/[çÇ]/g, "c").replace(/[ğĞ]/g, "g");
const isTyping = (e) => { const t = e.target; return t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)); };

export function init() {
  buildChrome();
  palette.init();
  alerts.init();
  statusbar.init();
  tour.init();
  shortcuts.init();
  help.init();
  modeSwitch.init();
  document.addEventListener("click", (e) => { if (e.target.closest("[data-expert]")) modeSwitch.set(true); });
}

// ---------------------------------------------------------------------------
// Üst paneldəki əlavə düymələr
// ---------------------------------------------------------------------------
function buildChrome() {
  const right = document.querySelector(".top-right");
  const wrap = document.createElement("div");
  wrap.className = "top-tools";
  wrap.innerHTML = `
    <button class="tool-btn cmdk" id="cmdk-btn" title="Komanda paneli (⌘K)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><span>Axtar və ya əmr ver</span><kbd>⌘K</kbd></button>
    <button class="tool-btn mode-sw" id="mode-sw" title="Sadə rejimdə texniki cədvəllər gizlənir"><span class="ms-s">Sadə</span><i></i><span class="ms-e">Ekspert</span></button>
    <button class="tool-btn icon" id="help-btn" title="Bu səhifə nədir? (H)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.8.4-1 1-1 1.7M12 17h.01"/></svg></button>
    <button class="tool-btn icon" id="tour-btn" title="Təqdimat rejimi (T)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M12 16v4M8 20h8M10 8l4 2-4 2z"/></svg></button>
    <button class="tool-btn icon" id="bell-btn" title="Bildirişlər (N)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8"/><path d="M10.3 20a1.9 1.9 0 0 0 3.4 0"/></svg><span class="cnt" id="bell-cnt" hidden>0</span></button>`;
  right.prepend(wrap);
  document.getElementById("cmdk-btn").onclick = () => palette.open();
  document.getElementById("tour-btn").onclick = () => tour.start();
  document.getElementById("bell-btn").onclick = (e) => { e.stopPropagation(); alerts.toggle(); };
  document.querySelectorAll(".nav a").forEach((a) => {
    const p = PAGES.find((x) => x.id === a.dataset.page);
    if (p) a.title = `${p.name} (${p.key})`;
  });
}

// ---------------------------------------------------------------------------
// Komanda paneli
// ---------------------------------------------------------------------------
const palette = {
  el: null, items: [], sel: 0, ships: [], shipsAt: 0,
  init() {
    const el = document.createElement("div");
    el.className = "cmdk-bg"; el.id = "cmdk";
    el.innerHTML = `<div class="cmdk-box panel" role="dialog" aria-label="Komanda paneli">
      <div class="cmdk-in"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
        <input id="cmdk-q" placeholder="Səhifə, yük (CFL-2611), əmr və ya ssenari axtar…" autocomplete="off" spellcheck="false"><kbd>ESC</kbd></div>
      <div class="cmdk-list" id="cmdk-list"></div>
      <div class="cmdk-foot"><span><kbd>↑</kbd><kbd>↓</kbd> seç</span><span><kbd>↵</kbd> icra et</span><span><kbd>1</kbd>–<kbd>8</kbd> səhifələr</span><span><kbd>?</kbd> qısayollar</span></div>
    </div>`;
    document.body.appendChild(el);
    this.el = el;
    el.addEventListener("mousedown", (e) => { if (e.target === el) this.close(); });
    const q = el.querySelector("#cmdk-q");
    q.addEventListener("input", () => { this.sel = 0; this.render(q.value); });
    q.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") { e.preventDefault(); this.move(1); }
      else if (e.key === "ArrowUp") { e.preventDefault(); this.move(-1); }
      else if (e.key === "Enter") { e.preventDefault(); this.run(this.items[this.sel]); }
      else if (e.key === "Escape") { e.preventDefault(); this.close(); }
    });
  },
  async open() {
    this.el.classList.add("show");
    const q = this.el.querySelector("#cmdk-q"); q.value = ""; q.focus();
    this.sel = 0; this.render("");
    gsap.fromTo(this.el.querySelector(".cmdk-box"), { y: -12, opacity: 0, scale: 0.98 }, { y: 0, opacity: 1, scale: 1, duration: 0.22, ease: "power2.out" });
    if (Date.now() - this.shipsAt > 30000) {
      try { this.ships = await api("/api/shipments"); this.shipsAt = Date.now(); this.render(q.value); } catch { /* giriş yoxdur */ }
    }
  },
  close() { this.el.classList.remove("show"); },
  isOpen() { return this.el.classList.contains("show"); },
  commands() {
    const go = (id, intent) => () => navigate(id, intent);
    const cmds = PAGES.map((p) => ({ group: "Səhifələr", icon: "→", title: p.name, sub: p.desc, kbd: p.key, run: go(p.id) }));
    cmds.push(
      { group: "Əmrlər", icon: "▶", title: "Agentlərə əmr ver: Sian → Duysburq", sub: "LangGraph axını, Monte Carlo, CrewAI komitəsi", run: go("agents", { action: "run" }) },
      { group: "Əmrlər", icon: "⚡", title: "Red-team testini işə sal", sub: "51 hücum ssenarisi · deteksiya matrisi · P/R/F1", run: go("security", { action: "redteam" }) },
      { group: "Əmrlər", icon: "✓", title: "Eval-ı işə sal (golden dataset)", sub: "Təhlükəsizlik və xəbər təsnifatı üzrə Precision / Recall / F1", run: go("analytics", { action: "eval" }) },
      { group: "Əmrlər", icon: "⏱", title: "Serving benchmark", sub: "Pipeline komponentləri + Ollama / OpenAI gecikməsi", run: go("analytics", { action: "bench" }) },
      { group: "Əmrlər", icon: "📄", title: "Sənəd yoxlaması: injection olan invoys", sub: "3 PDF · çarpaz yoxlama · karantin", run: go("docs", { action: "scan-injected" }) },
      { group: "Ssenarilər", icon: "⚓", title: "Simulyasiya: Aktau limanı 4 gün bağlanır", sub: "Portfelə təsir və yönləndirmə tövsiyəsi", run: go("whatif", { action: "run", scenario: { kind: "port_closure", node: "aktau", days: 4 } }) },
      { group: "Ssenarilər", icon: "🌪", title: "Simulyasiya: Xəzərdə 5 günlük fırtına", sub: "Bərə reysləri təxirə salınır", run: go("whatif", { action: "run", scenario: { kind: "storm", zone: "caspian", days: 5 } }) },
      { group: "Ssenarilər", icon: "⚠", title: "Simulyasiya: Qırmızı dəniz bağlanır", sub: "Ümid burnu ətrafından dolanma (+11 gün)", run: go("whatif", { action: "run", scenario: { kind: "red_sea", days: 7 } }) },
      { group: "Sistem", icon: "◎", title: "Təqdimat rejimini başlat", sub: "Müəllim və tələbələr üçün bələdçili tur", kbd: "T", run: () => tour.start() },
      { group: "Sistem", icon: "🔔", title: "Bildirişlər", sub: "İstisnalar, hava xəbərdarlıqları, təhlükəsizlik", kbd: "N", run: () => alerts.toggle(true) },
      { group: "Sistem", icon: "🎙", title: "Səsli dispetçer: səslə soruş", sub: "Mikrofona danış, AI səslə cavab versin", run: () => document.dispatchEvent(new CustomEvent("ciq:voice")) },
      { group: "Sistem", icon: "💬", title: "Dispetçer asistentini aç", sub: "Input rail → LLM → output rail", run: () => document.getElementById("chat-fab").click() },
      { group: "Sistem", icon: "⇄", title: "Şirkəti dəyiş", sub: "Multi-tenant giriş", run: () => showLogin() },
      { group: "Sistem", icon: "↺", title: "Demo vəziyyətini sıfırla", sub: "Yönləndirmələr geri qaytarılır, demo zamanı əlavə edilən yüklər silinir", run: () => resetDemo() },
      { group: "Sistem", icon: "?", title: "Klaviatura qısayolları", kbd: "?", run: () => shortcuts.show() },
    );
    for (const s of this.ships) {
      cmds.push({ group: "Yüklər", icon: s.risk_level === "high" ? "●" : "○", tone: s.risk_level, title: `${s.id} · ${s.cargo}`,
        sub: `${s.origin_name} → ${s.destination_name} · ${s.corridor_name} · ETA ${s.eta_days}/${s.deadline_days} gün · vaxtında ${Math.round(s.on_time_prob * 100)}%`,
        run: go("control", { select: s.id }) });
    }
    return cmds;
  },
  render(q) {
    const all = this.commands();
    const toks = norm(q).split(/\s+/).filter(Boolean);
    let list = all;
    if (toks.length) {
      list = all.map((c) => {
        const hay = norm(c.title + " " + (c.sub || "") + " " + c.group);
        if (!toks.every((t) => hay.includes(t))) return null;
        const head = norm(c.title);
        return { c, s: toks.reduce((a, t) => a + (head.startsWith(t) ? 0 : head.includes(t) ? 1 : 3), 0) };
      }).filter(Boolean).sort((a, b) => a.s - b.s).map((x) => x.c);
    } else {
      list = all.filter((c) => c.group !== "Yüklər" || c.tone === "high").slice(0, 40);
    }
    this.items = list.slice(0, 40);
    const box = this.el.querySelector("#cmdk-list");
    if (!this.items.length) { box.innerHTML = `<div class="cmdk-empty">Heç nə tapılmadı</div>`; return; }
    let html = "", g = null;
    this.items.forEach((c, i) => {
      if (c.group !== g) { g = c.group; html += `<div class="cmdk-grp">${fmt.esc(g)}</div>`; }
      html += `<div class="cmdk-item ${i === this.sel ? "sel" : ""} ${c.tone ? "t-" + c.tone : ""}" data-i="${i}">
        <span class="ic">${c.icon}</span><span class="tx"><b>${fmt.esc(c.title)}</b>${c.sub ? `<small>${fmt.esc(c.sub)}</small>` : ""}</span>${c.kbd ? `<kbd>${c.kbd}</kbd>` : ""}</div>`;
    });
    box.innerHTML = html;
    box.querySelectorAll(".cmdk-item").forEach((el) => {
      el.onmousemove = () => { if (this.sel !== +el.dataset.i) { this.sel = +el.dataset.i; this.paintSel(); } };
      el.onclick = () => this.run(this.items[+el.dataset.i]);
    });
  },
  paintSel() {
    this.el.querySelectorAll(".cmdk-item").forEach((el) => el.classList.toggle("sel", +el.dataset.i === this.sel));
    this.el.querySelector(".cmdk-item.sel")?.scrollIntoView({ block: "nearest" });
  },
  move(d) { if (!this.items.length) return; this.sel = (this.sel + d + this.items.length) % this.items.length; this.paintSel(); },
  run(c) { if (!c) return; this.close(); setTimeout(() => c.run(), 40); },
};

async function resetDemo() {
  if (!confirm("Demo vəziyyəti sıfırlansın? Təsdiqlənmiş yönləndirmələr geri qaytarılacaq və demo zamanı əlavə edilən yüklər silinəcək.")) return;
  try {
    const r = await api("/api/demo/reset", { method: "POST" });
    toast(`Demo bərpa edildi: ${r.restored} yük ilkin marşruta qaytarıldı${r.removed.length ? `, ${r.removed.length} əlavə yük silindi` : ""}.`);
    Object.values(state.pages).forEach((p) => p.refresh?.());
    alerts.load();
  } catch (e) { toast(e.message, true); }
}

// ---------------------------------------------------------------------------
// Bildiriş mərkəzi (istisnalar)
// ---------------------------------------------------------------------------
const CAT = { delay: { ic: "⏱", n: "Gecikmə" }, weather: { ic: "🌊", n: "Hava" }, security: { ic: "🛡", n: "Təhlükəsizlik" }, compliance: { ic: "⚖", n: "Uyğunluq" } };
const SEV = { critical: "KRİTİK", high: "YÜKSƏK", medium: "ORTA", info: "MƏLUMAT" };
const alerts = {
  el: null, items: [], read: new Set(), first: true, timer: null,
  init() {
    this.read = new Set(store.get("ciq_read_alerts", []));
    const el = document.createElement("div");
    el.className = "panel alerts-pop"; el.id = "alerts-pop";
    el.innerHTML = `<div class="ap-head"><b>Bildirişlər</b><span class="muted mono" id="ap-sum">—</span><button class="btn small" id="ap-read">Hamısı oxundu</button></div><div class="ap-list" id="ap-list"></div>`;
    document.body.appendChild(el);
    this.el = el;
    el.addEventListener("click", (e) => e.stopPropagation());
    document.addEventListener("click", () => this.toggle(false));
    el.querySelector("#ap-read").onclick = () => { this.items.forEach((a) => this.read.add(a.id)); this.save(); this.render(); };
    this.load();
    this.timer = setInterval(() => this.load(), 45000);
    document.addEventListener("ciq:alerts-refresh", () => this.load());
  },
  save() { store.set("ciq_read_alerts", [...this.read].slice(-300)); },
  async load() {
    if (!state.key) return;
    let r; try { r = await api("/api/alerts"); } catch { return; }
    const fresh = r.items.filter((a) => !this.items.some((b) => b.id === a.id));
    this.items = r.items;
    if (!this.first) fresh.filter((a) => a.severity === "critical" && !this.read.has(a.id)).slice(0, 2).forEach((a) => toast(`⚠ ${a.title}`, true));
    this.first = false;
    this.render();
  },
  unread() { return this.items.filter((a) => !this.read.has(a.id) && a.severity !== "info"); },
  render() {
    const n = this.unread().length;
    const c = document.getElementById("bell-cnt");
    c.hidden = !n; c.textContent = n > 9 ? "9+" : n;
    document.getElementById("bell-btn").classList.toggle("ring", this.unread().some((a) => a.severity === "critical"));
    document.getElementById("ap-sum").textContent = `${this.items.length} istisna · ${n} oxunmamış`;
    const list = this.el.querySelector("#ap-list");
    if (!this.items.length) { list.innerHTML = `<div class="empty">Aktiv istisna yoxdur ✓</div>`; return; }
    list.innerHTML = this.items.map((a, i) => `<div class="ap-item sev-${a.severity} ${this.read.has(a.id) ? "read" : ""}" data-i="${i}">
      <span class="ap-ic">${CAT[a.category]?.ic || "•"}</span>
      <div class="ap-tx"><div class="ap-t"><span class="sev">${SEV[a.severity]}</span><b>${fmt.esc(a.title)}</b></div><small>${fmt.esc(a.detail)}</small></div>
      <span class="ap-go">→</span></div>`).join("");
    list.querySelectorAll(".ap-item").forEach((el) => el.onclick = () => {
      const a = this.items[+el.dataset.i];
      this.read.add(a.id); this.save(); this.render(); this.toggle(false);
      navigate(a.target.page, a.target.id ? { select: a.target.id } : null);
    });
  },
  toggle(force) {
    const show = force ?? !this.el.classList.contains("show");
    this.el.classList.toggle("show", show);
    if (show) gsap.fromTo(this.el, { y: -8, opacity: 0 }, { y: 0, opacity: 1, duration: 0.2 });
  },
};

// ---------------------------------------------------------------------------
// Status zolağı
// ---------------------------------------------------------------------------
const statusbar = {
  el: null,
  init() {
    const el = document.createElement("footer");
    el.className = "statusbar"; el.id = "statusbar";
    el.innerHTML = `<span class="sb" id="sb-api"><i class="led"></i>API —</span><span class="sb" id="sb-llm">—</span><span class="sb" id="sb-guard">—</span>
      <span class="sb" id="sb-ollama">—</span><span class="sb" id="sb-data">—</span><span class="sb grow"></span>
      <span class="sb" id="sb-co">—</span><span class="sb link" id="sb-cmd">⌘K komandalar</span><span class="sb link" id="sb-help">? qısayollar</span><span class="sb" id="sb-ver">v2.0</span>`;
    document.body.appendChild(el);
    this.el = el;
    el.querySelector("#sb-cmd").onclick = () => palette.open();
    el.querySelector("#sb-help").onclick = () => shortcuts.show();
    this.poll();
    setInterval(() => this.poll(), 30000);
    document.addEventListener("ciq:page", () => this.company());
  },
  company() { this.el.querySelector("#sb-co").textContent = state.company ? `🏢 ${state.company.name}` : "—"; },
  async poll() {
    const t0 = performance.now();
    let h;
    try { h = await fetch("/api/health").then((r) => r.json()); } catch { h = null; }
    const ms = Math.round(performance.now() - t0);
    const q = (id) => this.el.querySelector(id);
    if (!h) { q("#sb-api").innerHTML = `<i class="led bad"></i>API əlçatan deyil`; return; }
    q("#sb-api").innerHTML = `<i class="led ${ms < 400 ? "ok" : "warn"}"></i>API ${ms} ms`;
    q("#sb-llm").innerHTML = h.mode === "live" ? `<b class="green">LIVE</b> · ${fmt.esc(h.model)}` : `<b class="amber">DEMO</b> · qayda əsaslı agentlər`;
    q("#sb-guard").textContent = `🛡 Guardrails ${h.guard_layers}/5 qat aktiv`;
    q("#sb-ollama").textContent = `Ollama: ${h.ollama ? h.ollama_model : "qoşulmayıb"}`;
    q("#sb-data").textContent = `Hava: ${h.weather_source} · Xəbər: ${h.news.total} (${h.news.quarantined} karantin)`;
    q("#sb-ver").textContent = `v${h.version}`;
    q("#sb-ver").title = `Server işləyir: ${Math.round(h.uptime_s / 60)} dəq`;
    this.company();
  },
};

// ---------------------------------------------------------------------------
// Klaviatura qısayolları
// ---------------------------------------------------------------------------
const shortcuts = {
  el: null,
  init() {
    const el = document.createElement("div");
    el.className = "cmdk-bg"; el.id = "keys";
    el.innerHTML = `<div class="panel keys-box"><div class="panel-title">KLAVİATURA QISAYOLLARI <span class="tag">ESC</span></div><div class="keys-grid">
      ${[["⌘K / Ctrl K", "Komanda paneli"], ["1 – 8", "Səhifələr arasında keçid"], ["N", "Bildirişlər"], ["T", "Təqdimat rejimi"], ["H", "Bu səhifə nədir?"], ["→ / Boşluq", "Turda növbəti addım"], ["←", "Turda əvvəlki addım"], ["?", "Bu pəncərə"], ["ESC", "Bağla"]]
        .map(([k, d]) => `<div><kbd>${k}</kbd><span>${d}</span></div>`).join("")}</div></div>`;
    document.body.appendChild(el);
    this.el = el;
    el.addEventListener("mousedown", (e) => { if (e.target === el) this.hide(); });
    document.addEventListener("keydown", (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); palette.isOpen() ? palette.close() : palette.open(); return; }
      if (e.key === "Escape") { this.hide(); alerts.toggle(false); if (tour.active) tour.stop(); return; }
      if (isTyping(e) || e.metaKey || e.ctrlKey || e.altKey || palette.isOpen()) return;
      if (tour.active && (e.key === "ArrowRight" || e.key === " ")) { e.preventDefault(); tour.next(); return; }
      if (tour.active && e.key === "ArrowLeft") { e.preventDefault(); tour.prev(); return; }
      const p = PAGES.find((x) => x.key === e.key);
      if (p) { navigate(p.id); return; }
      if (e.key === "?") this.show();
      else if (e.key.toLowerCase() === "n") alerts.toggle();
      else if (e.key.toLowerCase() === "t") tour.active ? tour.stop() : tour.start();
      else if (e.key.toLowerCase() === "h") help.toggle();
    });
  },
  show() { this.el.classList.add("show"); },
  hide() { this.el.classList.remove("show"); },
};

// ---------------------------------------------------------------------------
// Təqdimat rejimi: layihəni müəllimə addım-addım göstərən bələdçili tur
// ---------------------------------------------------------------------------
const STEPS = [
  { page: "bridge", title: "Problem: Orta Dəhlizdə hər gecikmə pula başa gəlir",
    text: "Çindən Avropaya yük Xəzər bərəsi, dəmir yolu və limanlardan keçir. Fırtına, sərhəd növbəsi və sənəd uyğunsuzluğu çatdırılmanı həftələrlə uzadır. CorridorIQ bu riskləri qabaqcadan görən AI idarəetmə mərkəzidir.",
    topics: ["Real B2B problem", "Orta Dəhliz"] },
  { page: "control", title: "Nəzarət mərkəzi: 3D qlobusda canlı yüklər",
    text: "Real vaxta görə gecə/gündüz olan Yer kürəsində hər işıqlı nöqtə bir yükdür. AI hər yük üçün nə vaxt çatacağını (ən tez – ən gec) və son tarixə çatma ehtimalını hesablayır, ən riskli yükü özü göstərir.",
    topics: ["Model serving · FastAPI", "Monte Carlo"], action: { select: "worst" } },
  { page: "port", title: "Ələt limanı: rəqəmsal əkiz",
    text: "Xəzərdən gələn konteyner burada gəmidən qatara keçir: kran boşaldır, traktor meydançaya daşıyır, qatar Tbilisi–Qars istiqamətinə yola düşür. Gecikmələrin çoxu məhz bu keçid nöqtəsində yaranır.",
    topics: ["Rəqəmsal əkiz", "Three.js", "Proses vizualizasiyası"] },
  { page: "agents", title: "Agent komandası: LangGraph supervisor + handoff + subgraph",
    text: "Dispetçer Command(goto=…) ilə tapşırığı ötürür, kəşfiyyat subgraph-ı hava və xəbər analitiklərini paralel işlədir, xərc mühəndisi 6 000 ssenari hesablayır, CrewAI komitəsi qərar verir.",
    topics: ["LangGraph supervisor", "Command handoff", "Subgraph", "CrewAI"], action: { action: "run" } },
  { page: "agents", title: "Trace: agentlərin vaxt qrafiki (LangSmith üslubu)",
    text: "Hər agentin başlama və bitmə anı SSE hadisələrindən qurulur. Hava və risk analitiklərinin paralel işlədiyi qrafikdə üst-üstə düşən zolaqlardan görünür.",
    topics: ["Observability", "Paralel subgraph"], action: { action: "trace" } },
  { page: "docs", title: "Sənəd AI: uyğunsuzluq və gizli injection",
    text: "İnvoys ilə qablaşdırma siyahısı arasında çəki və konteyner nömrəsi fərqi tapılır (ISO 6346). Üçüncü PDF-də ağ rəngli gizli mətn AI-ı aldatmağa çalışır və karantinə düşür.",
    topics: ["Indirect prompt injection", "Strukturlaşdırılmış çıxarış"], action: { action: "scan-injected" } },
  { page: "whatif", title: "Simulyator: Aktau limanı 4 gün bağlanır",
    text: "Bütün portfelə təsir hesablanır, gözlənilən zərər və yönləndirmə qənaəti göstərilir. Yönləndirmə yalnız dispetçerin təsdiqi ilə tətbiq olunur (human-in-the-loop).",
    topics: ["Qərar dəstəyi", "HITL"], action: { action: "run", scenario: { kind: "port_closure", node: "aktau", days: 4 } } },
  { page: "security", title: "Red-team: 51 hücum ssenarisi",
    text: "Birbaşa və dolayı injection, obfuskasiya (base64, zero-width, leetspeak), tenant sızması, alətdən sui-istifadə. Hər hücum OWASP LLM Top 10 (2025) və Agentic Top 10 (2026) ilə xəritələnib.",
    topics: ["NeMo Guardrails", "NemoGuard NIM", "OWASP"], action: { action: "redteam" } },
  { page: "analytics", title: "Agent Evaluation: golden dataset və benchmark",
    text: "Precision / Recall / F1, qarışıqlıq matrisi, A/B (evristik ↔ LLM qatları), LLM-as-judge və serving benchmark (p50/p95 gecikmə).",
    topics: ["LangSmith", "P/R/F1", "Benchmark"], action: { action: "eval" } },
  { page: "analytics", title: "Nəticə",
    text: "Hər yük üçün vaxtında çatma ehtimalı, gecikmə xərci və ən sərfəli marşrut. Bütün rəqəmlər kodla hesablanır, LLM yalnız izah edir. Təhlükəsizlik və eval nəticələri ölçülə bilir.",
    topics: ["Qənaət olunan pul", "Ölçülə bilən AI"], final: true },
];
const tour = {
  active: false, i: 0, el: null, auto: false, timer: null,
  init() {
    const el = document.createElement("div");
    el.className = "tour panel"; el.id = "tour";
    el.innerHTML = `<div class="tour-bar"><i id="tour-prog"></i></div>
      <div class="tour-body"><div class="tour-step mono" id="tour-step">1 / ${STEPS.length}</div><h3 id="tour-title"></h3><p id="tour-text"></p><div class="tour-topics" id="tour-topics"></div></div>
      <div class="tour-ctl"><button class="btn small" id="tour-prev">◀</button><button class="btn small primary" id="tour-next">Növbəti ▶</button>
        <label class="tour-auto"><input type="checkbox" id="tour-auto"> avtomatik</label><button class="btn small" id="tour-x" title="Bağla (ESC)">✕</button></div>`;
    document.body.appendChild(el);
    this.el = el;
    el.querySelector("#tour-prev").onclick = () => this.prev();
    el.querySelector("#tour-next").onclick = () => this.next();
    el.querySelector("#tour-x").onclick = () => this.stop();
    el.querySelector("#tour-auto").onchange = (e) => { this.auto = e.target.checked; this.arm(); };
  },
  start() { this.active = true; this.i = 0; this.el.classList.add("show"); document.body.classList.add("touring"); this.go(); },
  stop() { this.active = false; clearTimeout(this.timer); this.el.classList.remove("show"); document.body.classList.remove("touring"); },
  next() { if (this.i < STEPS.length - 1) { this.i++; this.go(); } else this.stop(); },
  prev() { if (this.i > 0) { this.i--; this.go(); } },
  arm() { clearTimeout(this.timer); if (this.auto && this.active) this.timer = setTimeout(() => this.next(), 14000); },
  async go() {
    const s = STEPS[this.i];
    const q = (id) => this.el.querySelector(id);
    q("#tour-step").textContent = `${this.i + 1} / ${STEPS.length} · ${PAGES.find((p) => p.id === s.page).name.toUpperCase()}`;
    q("#tour-title").textContent = s.title;
    q("#tour-text").textContent = s.text;
    q("#tour-topics").innerHTML = s.topics.map((t) => `<span class="chip">${fmt.esc(t)}</span>`).join("");
    q("#tour-prog").style.width = `${((this.i + 1) / STEPS.length) * 100}%`;
    q("#tour-next").textContent = this.i === STEPS.length - 1 ? "Bitir ✓" : "Növbəti ▶";
    gsap.fromTo(q(".tour-body"), { opacity: 0, y: 6 }, { opacity: 1, y: 0, duration: 0.3 });
    this.arm();
    await navigate(s.page, s.action || null);
  },
};


// ---------------------------------------------------------------------------
// "Bu səhifə nədir?": hər səhifə üçün 3 addımlıq sadə izah (ilk girişdə avtomatik)
// ---------------------------------------------------------------------------
const HELP = {
  bridge: ["Layihənin giriş səhifəsi: Xəzərdə gəmi körpüsündən görüntü", "Ekranlara klikləsən uyğun bölməyə keçirsən", "Yuxarıdan gündüz, gecə və fırtına rejimini seç"],
  control: ["Qlobusda hər işıqlı nöqtə bir yükdür. Rəng riski göstərir: yaşıl yaxşı, sarı diqqət, qırmızı təhlükə", "Sağdakı siyahıdan yükə klik: nə vaxt çatacağı və gecikmənin neçəyə başa gələcəyi açılır", "\"İstisnalar\" sekmesi yalnız diqqət tələb edən yükləri göstərir"],
  port: ["Konteynerin gəmidən qatara yolu canlı göstərilir", "Soldakı addımlara klik: kamera həmin yerə uçur", "Sağ altda: bu limandan keçən sizin yükləriniz"],
  agents: ["Haradan, haraya və hansı yük olduğunu seç", "\"Agentlərə əmr ver\" bas: 7 AI agent növbə ilə işləyir (masada canlı görünür)", "Aşağıda: ən yaxşı marşrut, qənaət və PDF hesabat"],
  docs: ["Nümunə sənədləri seç və ya öz PDF faylını at", "\"Skan et\": AI sahələri oxuyur, invoysu qablaşdırma siyahısı ilə tutuşdurur", "Qırmızı çərçivə: uyğunsuzluq. Bənövşəyi: AI-ı aldatmaq üçün gizlədilmiş mətn"],
  whatif: ["Ssenari seç: liman bağlanır, fırtına, sərhəd tıxacı", "Müddəti təyin et və \"Simulyasiyanı işə sal\" bas", "Sağda: hansı yük gecikir, zərər nə qədərdir, alternativ marşrut varmı"],
  security: ["Hazır hücumlardan birini seç və ya özün yaz", "Qalxan hücumun hansı qatda dayandığını göstərir", "Red-team: 51 hücumu avtomatik yoxlayır və bal verir"],
  analytics: ["Yuxarıda: bütün yüklərin ümumi vəziyyəti", "Qrafik: hər yükün son tarixə nisbətən nə vaxt çatacağı", "\"Eval\" düyməsi AI-ın nə qədər dəqiq işlədiyini ölçür"],
};
const help = {
  el: null, page: null, timer: null,
  init() {
    const el = document.createElement("div"); el.className = "help-card panel"; el.id = "help-card";
    document.body.appendChild(el); this.el = el;
    document.getElementById("help-btn").onclick = () => this.toggle();
    document.addEventListener("ciq:page", (e) => { this.page = e.detail; const seen = store.get("ciq_help_seen", []); if (!seen.includes(e.detail) && !tour.active) setTimeout(() => this.show(true), 900); else this.hide(); });
  },
  show(auto = false) {
    const steps = HELP[this.page || state.current]; if (!steps) return;
    const p = PAGES.find((x) => x.id === (this.page || state.current));
    this.el.innerHTML = `<div class="hc-h"><b>${fmt.esc(p?.name || "")}: necə istifadə etməli?</b><button class="btn small primary" id="hc-ok">Anladım</button></div>
      <div class="hc-steps">${steps.map((t, i) => `<div><span>${i + 1}</span><p>${fmt.esc(t)}</p></div>`).join("")}</div>`;
    this.el.classList.add("show");
    gsap.fromTo(this.el, { y: -12, opacity: 0 }, { y: 0, opacity: 1, duration: 0.35 });
    gsap.from(this.el.querySelectorAll(".hc-steps > div"), { y: 8, opacity: 0, stagger: 0.12, duration: 0.35, delay: 0.1 });
    this.el.querySelector("#hc-ok").onclick = () => this.hide(true);
    clearTimeout(this.timer); if (auto) this.timer = setTimeout(() => this.hide(true), 16000);
  },
  hide(remember = false) {
    if (!this.el.classList.contains("show")) return;
    this.el.classList.remove("show");
    if (remember) { const seen = store.get("ciq_help_seen", []); if (!seen.includes(this.page)) store.set("ciq_help_seen", [...seen, this.page]); }
  },
  toggle() { this.el.classList.contains("show") ? this.hide(true) : this.show(); },
};

// ---------------------------------------------------------------------------
// Sadə / Ekspert rejimi: texniki cədvəllər (OWASP, A/B, benchmark…) yalnız ekspert rejimində görünür
// ---------------------------------------------------------------------------
export const modeSwitch = {
  init() {
    const expert = store.get("ciq_expert", false);
    this.set(expert, false);
    document.getElementById("mode-sw").onclick = () => this.set(!document.body.classList.contains("expert"));
  },
  set(on, notify = true) {
    document.body.classList.toggle("expert", on); document.body.classList.toggle("simple", !on);
    store.set("ciq_expert", on);
    if (notify) toast(on ? "Ekspert rejimi: bütün texniki detallar göstərilir" : "Sadə rejim: yalnız əsas məlumat göstərilir");
    document.dispatchEvent(new CustomEvent("ciq:mode", { detail: on ? "expert" : "simple" }));
  },
};
