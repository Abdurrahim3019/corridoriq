// CorridorIQ: əsas tətbiq (router, API, giriş, ümumi vəziyyət)
export const state = { company: null, key: null, status: null, meta: null, pages: {}, current: null, intent: null };

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* yaddaş əlçatan deyil */ } },
};

export async function api(path, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (state.key) headers["X-Tenant-Key"] = state.key;
  if (opts.json !== undefined) { headers["Content-Type"] = "application/json"; opts.body = JSON.stringify(opts.json); }
  const r = await fetch(path, { ...opts, headers });
  if (r.status === 401) { showLogin(); throw new Error("Giriş tələb olunur"); }
  if (!r.ok) {
    let msg = r.statusText;
    try { msg = (await r.json()).detail || msg; } catch { /* boş */ }
    throw new Error(msg);
  }
  return r.json();
}

// Server-Sent Events (POST) oxuyucusu
export async function streamSSE(path, body, onEvent) {
  const r = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json", "X-Tenant-Key": state.key || "" }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || r.statusText);
  const reader = r.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const chunk = buf.slice(0, i); buf = buf.slice(i + 2);
      if (chunk.startsWith("data:")) { try { onEvent(JSON.parse(chunk.slice(5))); } catch (e) { console.warn(e); } }
    }
  }
}

export function toast(msg, err = false) {
  const el = document.createElement("div");
  el.className = "toast" + (err ? " err" : "");
  el.textContent = msg;
  document.getElementById("toasts").appendChild(el);
  gsap.from(el, { x: 40, opacity: 0, duration: .35 });
  setTimeout(() => gsap.to(el, { opacity: 0, x: 40, duration: .3, onComplete: () => el.remove() }), 4200);
}

const AZ_M = ["yanvar", "fevral", "mart", "aprel", "may", "iyun", "iyul", "avqust", "sentyabr", "oktyabr", "noyabr", "dekabr"];
const AZ_MS = ["yan", "fev", "mar", "apr", "may", "iyn", "iyl", "avq", "sen", "okt", "noy", "dek"];
export const fmt = {
  // Bakı vaxtı (UTC+4, yay vaxtı yoxdur); brauzerin ICU dəstəyindən asılı olmayan tarix formatı
  date: (iso, long = false) => { const d = new Date(new Date(iso).getTime() + 4 * 3600e3); return `${d.getUTCDate()} ${(long ? AZ_M : AZ_MS)[d.getUTCMonth()]}`; },
  usd: (v) => "$" + Math.round(v).toLocaleString("en-US"),
  num: (v, d = 0) => Number(v).toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: d }),
  pct: (v) => Math.round(v * 100) + "%",
  esc: (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])),
};

export const LEVEL_COLOR = { high: "#ff4d5e", medium: "#ffb547", low: "#36e39a", positive: "#38d6ff" };
export const LEVEL_AZ = { high: "YÜKSƏK", medium: "ORTA", low: "AŞAĞI", positive: "MÜSBƏT" };

export function countUp(el, to, { prefix = "", suffix = "", dur = 1.4, dec = 0, money = false } = {}) {
  const o = { v: 0 };
  gsap.to(o, { v: to, duration: dur, ease: "power2.out", onUpdate: () => {
    el.textContent = prefix + (money ? fmt.usd(o.v) : fmt.num(o.v, dec)) + suffix;
  } });
}

// ---------------- Giriş ----------------
export async function showLogin() {
  const bg = document.getElementById("login");
  const list = document.getElementById("co-list");
  const cos = await fetch("/api/companies").then((r) => r.json());
  list.innerHTML = cos.map((c) => `<button class="co-card" data-key="${c.demo_key}">
      <span class="av" style="background:${c.color}">${c.name.split(" ").map((w) => w[0]).slice(0, 2).join("")}</span>
      <span><b>${fmt.esc(c.name)}</b><span>${fmt.esc(c.kind)}</span></span><code>${c.demo_key}</code></button>`).join("");
  list.querySelectorAll(".co-card").forEach((b) => b.onclick = async () => {
    state.key = b.dataset.key; store.set("ciq_key", state.key);
    await loadCompany(); bg.classList.remove("show");
    if (state.current) { const p = state.pages[state.current]; p?.refresh?.(); }
  });
  bg.classList.add("show");
}

async function loadCompany() {
  state.company = await api("/api/me");
  document.getElementById("co-name").textContent = state.company.name;
  const av = document.getElementById("co-av");
  av.textContent = state.company.name.split(" ").map((w) => w[0]).slice(0, 2).join("");
  av.style.background = state.company.color;
}

// ---------------- Router ----------------
const loaders = {
  bridge: () => import("./bridge.js"),
  control: () => import("./control.js"),
  port: () => import("./port.js"),
  agents: () => import("./agents.js"),
  docs: () => import("./docs.js"),
  whatif: () => import("./whatif.js"),
  security: () => import("./security.js"),
  analytics: () => import("./analytics.js"),
};
const ready = {};
function deferred(name) {
  if (!ready[name]) { let res; const p = new Promise((r) => (res = r)); ready[name] = { p, res, done: false }; }
  return ready[name];
}

// Səhifəyə keç və modulun hazır olmasını gözlə (komanda paneli və təqdimat turu üçün)
export async function navigate(name, intent = null) {
  if (intent) state.intent = { page: name, ...intent };
  if (state.current !== name) {
    location.hash = "#/" + name;
    await new Promise((r) => setTimeout(r, 60));
  } else if (intent) {
    state.pages[name]?.show?.();
  }
  await deferred(name).p;
  return state.pages[name];
}

export function takeIntent(page) {
  if (state.intent?.page !== page) return null;
  const it = state.intent; state.intent = null; return it;
}

async function go(name) {
  if (!loaders[name]) name = "bridge";
  if (state.current === name) return;
  const prev = state.current;
  document.querySelectorAll(".nav a").forEach((a) => a.classList.toggle("active", a.dataset.page === name));
  const scan = document.getElementById("scan");
  gsap.fromTo(scan, { opacity: 1, backgroundPositionY: "100%" }, { backgroundPositionY: "-100%", opacity: 0, duration: .9, ease: "power2.inOut" });
  if (prev) { state.pages[prev]?.hide?.(); document.getElementById("page-" + prev).classList.remove("active"); }
  const el = document.getElementById("page-" + name);
  el.classList.add("active");
  gsap.fromTo(el, { opacity: 0, scale: 1.015 }, { opacity: 1, scale: 1, duration: .55, ease: "power2.out" });
  state.current = name;
  if (!state.pages[name]) {
    const mod = await loaders[name]();
    state.pages[name] = mod;
    await mod.init?.(el);
  }
  state.pages[name].show?.();
  const d = deferred(name); if (!d.done) { d.done = true; d.res(); }
  document.dispatchEvent(new CustomEvent("ciq:page", { detail: name }));
}

function route() { go((location.hash.replace("#/", "") || "bridge").split("?")[0]); }

document.addEventListener("click", (e) => {
  const t = e.target.closest("[data-go]");
  if (t) location.hash = "#/" + t.dataset.go;
});
document.getElementById("company-btn").onclick = showLogin;

function tick() {
  const d = new Date();
  document.getElementById("clock-time").textContent = d.toLocaleTimeString("az-AZ", { timeZone: "Asia/Baku", hour12: false });
}

async function boot() {
  gsap.ticker.lagSmoothing(0);
  setInterval(tick, 1000); tick();
  state.status = await fetch("/api/status").then((r) => r.json());
  const b = document.getElementById("mode-badge");
  b.className = "badge " + (state.status.mode === "live" ? "live" : "demo");
  b.querySelector("span:last-child").textContent = state.status.mode === "live" ? `LIVE · ${state.status.model}` : "DEMO";
  b.title = `OpenAI: ${state.status.openai ? "✓" : "✗"} · LangSmith: ${state.status.langsmith ? "✓" : "✗"} · NVIDIA NemoGuard: ${state.status.nvidia_nemoguard ? "✓" : "✗"}`;
  state.meta = await fetch("/api/meta").then((r) => r.json());
  state.key = store.get("ciq_key");
  if (state.key) { try { await loadCompany(); } catch { state.key = null; } }
  if (!state.key) { state.key = "demo-caspian-7f3a"; await loadCompany().catch(() => {}); }
  window.addEventListener("hashchange", route);
  route();
  import("./chat.js").then((m) => m.init());
  import("./shell.js").then((m) => m.init());
}
boot();
