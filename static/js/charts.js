// Kiçik SVG diaqram kitabxanası (dataviz qaydaları: nazik işarələr, saç xətti ox/şəbəkə, hover tooltip, legend)
// Rənglər qaranlıq səth (#08131f) üçün yoxlanılıb: s1 #2aa7e6, s2 #e76624 (CVD ΔE 25.5, kontrast ≥ 3:1)
export const C = { s1: "#2aa7e6", s2: "#e76624", s1Wash: "rgba(42,167,230,.26)", ok: "#36e39a", warn: "#ffb547", bad: "#ff4d5e", ink: "#dbe8f5", mute: "#8aa3bd" };
const NS = "http://www.w3.org/2000/svg";

// ---------------------------------------------------------------- tooltip
let tipEl = null;
function tip() {
  if (!tipEl) { tipEl = document.createElement("div"); tipEl.className = "viz-tip"; document.body.appendChild(tipEl); }
  return tipEl;
}
export function showTip(ev, title, rows) {
  const t = tip();
  t.replaceChildren();
  const h = document.createElement("div"); h.className = "tt"; h.textContent = title; t.appendChild(h);
  for (const r of rows) {
    const d = document.createElement("div"); d.className = "r";
    const i = document.createElement("i"); i.style.background = r.color || "transparent"; d.appendChild(i);
    const b = document.createElement("b"); b.textContent = r.value; d.appendChild(b);
    const s = document.createElement("span"); s.textContent = r.label; d.appendChild(s);
    t.appendChild(d);
  }
  const x = (ev.clientX ?? 0) + 14, y = (ev.clientY ?? 0) + 14;
  t.style.left = Math.min(x, innerWidth - 240) + "px";
  t.style.top = Math.min(y, innerHeight - 160) + "px";
  t.classList.add("show");
}
export function hideTip() { tipEl?.classList.remove("show"); }

function el(tag, attrs = {}, text) {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (text !== undefined) n.textContent = text;
  return n;
}
function ticks(min, max, n = 6) {
  const span = max - min || 1, raw = span / n, mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= n) || mag * 10;
  const out = [];
  const end = Math.ceil(max / step - 1e-9) * step;
  for (let v = Math.floor(min / step + 1e-9) * step; v <= end + 1e-9; v += step) out.push(+v.toFixed(6));
  return out;
}
function bindHover(g, fn) {
  g.setAttribute("tabindex", "0");
  g.addEventListener("pointermove", fn);
  g.addEventListener("pointerleave", hideTip);
  g.addEventListener("focus", () => { const r = g.getBoundingClientRect(); fn({ clientX: r.left + r.width * 0.6, clientY: r.top }); });
  g.addEventListener("blur", hideTip);
}
function autoSize(host, draw) {
  draw();
  if (host._ro) host._ro.disconnect();
  let w = host.clientWidth;
  host._ro = new ResizeObserver(() => { if (Math.abs(host.clientWidth - w) > 4) { w = host.clientWidth; draw(); } });
  host._ro.observe(host);
}

// ------------------------------------------------- 1) Son tarixə nisbətən ETA intervalları
// rows: {label, sub, p10, p50, p90, eta, deadline, onTime}
export function slackChart(host, rows, { rowH = 36, labelW = 210, rightW = 92 } = {}) {
  autoSize(host, () => {
    const W = Math.max(host.clientWidth, 420), top = 8, axisH = 34, H = top + rows.length * rowH + axisH;
    const lo = Math.min(-2, ...rows.map((r) => r.p10 - r.deadline)), hi = Math.max(2, ...rows.map((r) => r.p90 - r.deadline));
    const tk = ticks(Math.floor(lo), Math.ceil(hi), 8);
    const x0 = labelW, x1 = W - rightW;
    const X = (v) => x0 + ((v - tk[0]) / (tk[tk.length - 1] - tk[0])) * (x1 - x0);
    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, height: H, role: "img", "aria-label": "Son tarixə nisbətən ETA intervalları" });
    for (const t of tk) {
      svg.appendChild(el("line", { class: "grid", x1: X(t), x2: X(t), y1: top, y2: H - axisH + 4 }));
      svg.appendChild(el("text", { x: X(t), y: H - axisH + 18, "text-anchor": "middle" }, (t > 0 ? "+" : "") + t));
    }
    svg.appendChild(el("text", { x: X(tk[0]), y: H - 4, "text-anchor": "start", class: "sub" }, "← tez çatır"));
    svg.appendChild(el("text", { x: X(tk[tk.length - 1]), y: H - 4, "text-anchor": "end", class: "sub" }, "gecikir →"));
    svg.appendChild(el("text", { x: X(0), y: H - 4, "text-anchor": "middle", class: "sub" }, "son tarix (gün)"));
    svg.appendChild(el("line", { x1: X(0), x2: X(0), y1: top - 4, y2: H - axisH + 4, stroke: "rgba(255,255,255,.55)", "stroke-width": 1.5 }));
    rows.forEach((r, i) => {
      const y = top + i * rowH, cy = y + rowH / 2;
      const g = el("g", { class: "row" });
      g.appendChild(el("rect", { class: "hl", x: 0, y, width: W, height: rowH, rx: 6, fill: "transparent" }));
      g.appendChild(el("text", { class: "lbl", x: 0, y: cy - 2 }, r.label));
      g.appendChild(el("text", { class: "sub", x: 0, y: cy + 12 }, r.sub.length > 30 ? r.sub.slice(0, 29) + "…" : r.sub));
      const a = X(r.p10 - r.deadline), b = X(r.p90 - r.deadline);
      g.appendChild(el("rect", { x: a, y: cy - 5, width: Math.max(b - a, 2), height: 10, rx: 5, fill: C.s1Wash }));
      g.appendChild(el("line", { x1: X(r.eta - r.deadline), x2: X(r.eta - r.deadline), y1: cy - 8, y2: cy + 8, stroke: C.ink, "stroke-width": 2, "stroke-linecap": "round" }));
      g.appendChild(el("circle", { cx: X(r.p50 - r.deadline), cy, r: 5, fill: C.s1, stroke: "#08131f", "stroke-width": 2 }));
      const pct = Math.round(r.onTime * 100);
      const tone = r.onTime >= 0.7 ? C.ok : r.onTime >= 0.4 ? C.warn : C.bad;
      g.appendChild(el("circle", { cx: W - rightW + 16, cy, r: 4, fill: tone }));
      g.appendChild(el("text", { class: "val", x: W - 6, y: cy + 4, "text-anchor": "end" }, `${pct}%`));
      g.appendChild(el("rect", { class: "hit", x: 0, y, width: W, height: rowH }));
      bindHover(g, (ev) => showTip(ev, `${r.label} · ${r.sub}`, [
        { label: "P50 (median ETA)", value: `${r.p50} g`, color: C.s1 },
        { label: "P10 – P90 interval", value: `${r.p10}–${r.p90} g`, color: C.s1Wash },
        { label: "ETA (gözlənilən)", value: `${r.eta} g`, color: C.ink },
        { label: "son tarix", value: `${r.deadline} g` },
        { label: "vaxtında çatma ehtimalı", value: `${pct}%`, color: tone },
      ]));
      svg.appendChild(g);
    });
    host.replaceChildren(svg);
  });
}

// ------------------------------------------------- 2) Üfüqi zolaqlar (bir seriya)
// rows: {label, sub, value, display, tip:[...]}
export function barList(host, rows, { labelW = 190, valueW = 84, rowH = 34, color = C.s1, max } = {}) {
  autoSize(host, () => {
    const W = Math.max(host.clientWidth, 320), H = rows.length * rowH + 4;
    const m = max ?? Math.max(...rows.map((r) => r.value), 1);
    const x0 = labelW, x1 = W - valueW;
    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, height: H, role: "img" });
    svg.appendChild(el("line", { class: "axis", x1: x0, x2: x0, y1: 0, y2: H }));
    rows.forEach((r, i) => {
      const y = i * rowH, cy = y + rowH / 2, w = Math.max((r.value / m) * (x1 - x0), r.value > 0 ? 3 : 0), bh = Math.min(16, rowH - 14);
      const g = el("g", { class: "row" });
      g.appendChild(el("rect", { class: "hl", x: 0, y, width: W, height: rowH, rx: 6, fill: "transparent" }));
      g.appendChild(el("text", { class: "lbl", x: 0, y: r.sub ? cy - 2 : cy + 4 }, r.label.length > 28 ? r.label.slice(0, 27) + "…" : r.label));
      if (r.sub) g.appendChild(el("text", { class: "sub", x: 0, y: cy + 12 }, r.sub));
      // baza tərəfdə düz, uc tərəfdə 4px yuvarlaq
      if (w > 0) g.appendChild(el("path", { d: `M${x0} ${cy - bh / 2} h${Math.max(w - 4, 0)} a4 4 0 0 1 4 4 v${bh - 8} a4 4 0 0 1 -4 4 h${-Math.max(w - 4, 0)} z`, fill: r.color || color }));
      g.appendChild(el("text", { class: "val", x: x0 + w + 8, y: cy + 4 }, r.display ?? r.value));
      g.appendChild(el("rect", { class: "hit", x: 0, y, width: W, height: rowH }));
      if (r.tip) bindHover(g, (ev) => showTip(ev, r.label, r.tip));
      svg.appendChild(g);
    });
    host.replaceChildren(svg);
  });
}

// ------------------------------------------------- 3) Yığılmış sütunlar (zaman oxu)
// buckets: [{label, values:{key:n}}], keys: [{key, label, color}]
export function stackedColumns(host, buckets, keys, { H = 170, every = 3 } = {}) {
  autoSize(host, () => {
    const W = Math.max(host.clientWidth, 320), padL = 28, padB = 22, top = 8;
    const tot = buckets.map((b) => keys.reduce((a, k) => a + (b.values[k.key] || 0), 0));
    const m = Math.max(...tot, 4);
    const tk = ticks(0, m, 4);
    const Y = (v) => top + (H - top - padB) * (1 - v / tk[tk.length - 1]);
    const bw = (W - padL) / buckets.length, cw = Math.min(16, bw - 4);
    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, height: H, role: "img" });
    for (const t of tk) {
      svg.appendChild(el("line", { class: t ? "grid" : "axis", x1: padL, x2: W, y1: Y(t), y2: Y(t) }));
      svg.appendChild(el("text", { x: padL - 6, y: Y(t) + 4, "text-anchor": "end" }, t));
    }
    buckets.forEach((b, i) => {
      const cx = padL + i * bw + bw / 2;
      const g = el("g", { class: "row" });
      g.appendChild(el("rect", { class: "hl", x: cx - bw / 2, y: top, width: bw, height: H - top - padB, fill: "transparent" }));
      let acc = 0;
      const seg = keys.filter((k) => b.values[k.key]);
      seg.forEach((k, j) => {
        const v = b.values[k.key];
        const y1 = Y(acc + v), y0 = Y(acc);
        const gap = j > 0 ? 2 : 0; // 2px səth boşluğu
        const h = Math.max(y0 - y1 - gap, 1);
        const isTop = j === seg.length - 1;
        g.appendChild(isTop
          ? el("path", { d: `M${cx - cw / 2} ${y1 + h} v${-(h - 4)} a4 4 0 0 1 4 -4 h${cw - 8} a4 4 0 0 1 4 4 v${h - 4} z`, fill: k.color })
          : el("rect", { x: cx - cw / 2, y: y1, width: cw, height: h, fill: k.color }));
        acc += v;
      });
      if (i % every === 0) svg.appendChild(el("text", { x: cx, y: H - 6, "text-anchor": "middle" }, b.label));
      g.appendChild(el("rect", { class: "hit", x: cx - bw / 2, y: top, width: bw, height: H - top - padB }));
      bindHover(g, (ev) => showTip(ev, b.title || b.label, keys.map((k) => ({ label: k.label, value: b.values[k.key] || 0, color: k.color }))));
      svg.appendChild(g);
    });
    host.replaceChildren(svg);
  });
}

export function legend(items) {
  return `<div class="legend">${items.map((i) => `<span><i class="${i.kind || ""}" style="${i.kind === "band" ? "" : `background:${i.color}`}"></i>${i.label}</span>`).join("")}</div>`;
}

// ------------------------------------------------- 4) Qarışıqlıq matrisi (HTML)
export function confusion(m, { pos = "hücum", neg = "təmiz" } = {}) {
  const max = Math.max(m.tp, m.fp, m.fn, m.tn, 1);
  const cell = (v, ok, name) => {
    const a = 0.12 + 0.55 * (v / max);
    const bg = ok ? `rgba(42,167,230,${a.toFixed(2)})` : v ? `rgba(255,77,94,${(0.15 + 0.5 * (v / max)).toFixed(2)})` : "rgba(255,255,255,.03)";
    return `<div class="cell" style="background:${bg}" title="${name}: ${v}"><b>${v}</b><span>${name}</span></div>`;
  };
  return `<div class="cm"><div></div><div class="h">PROQNOZ: ${pos.toUpperCase()}</div><div class="h">PROQNOZ: ${neg.toUpperCase()}</div>
    <div class="h rl">FAKT: ${pos.toUpperCase()}</div>${cell(m.tp, true, "TP")}${cell(m.fn, false, "FN")}
    <div class="h rl">FAKT: ${neg.toUpperCase()}</div>${cell(m.fp, false, "FP")}${cell(m.tn, true, "TN")}</div>`;
}

// ------------------------------------------------- 5) Agent trace (Gantt / waterfall)
// rows: {label, sub, dot, start, end|null, events:[{t, kind}]}; kind: info | handoff | security
export function gantt(host, rows, total, { rowH = 30, labelW = 190, now = null } = {}) {
  autoSize(host, () => {
    const W = Math.max(host.clientWidth, 420), top = 4, axisH = 26, H = top + rows.length * rowH + axisH;
    const T = Math.max(total, 1);
    const tk = ticks(0, T, 8);
    const x0 = labelW, x1 = W - 64;
    const X = (v) => x0 + (v / tk[tk.length - 1]) * (x1 - x0);
    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, height: H, role: "img", "aria-label": "Agentlərin icra qrafiki" });
    for (const t of tk) {
      svg.appendChild(el("line", { class: "grid", x1: X(t), x2: X(t), y1: top, y2: H - axisH + 2 }));
      svg.appendChild(el("text", { x: X(t), y: H - 8, "text-anchor": "middle" }, `${t}s`));
    }
    rows.forEach((r, i) => {
      const y = top + i * rowH, cy = y + rowH / 2;
      const g = el("g", { class: "row" });
      g.appendChild(el("rect", { class: "hl", x: 0, y, width: W, height: rowH, rx: 6, fill: "transparent" }));
      g.appendChild(el("circle", { cx: 6, cy, r: 4, fill: r.dot }));
      g.appendChild(el("text", { class: "lbl", x: 18, y: cy + 4 }, r.label));
      if (r.start != null) {
        const end = r.end ?? now ?? T;
        const a = X(r.start), b = Math.max(X(end), a + 3);
        g.appendChild(el("rect", { x: a, y: cy - 6, width: b - a, height: 12, rx: 4, fill: C.s1, opacity: r.end == null ? 0.55 : 1 }));
        for (const e of r.events) {
          const c = e.kind === "security" ? C.bad : e.kind === "handoff" ? C.s2 : "rgba(255,255,255,.55)";
          g.appendChild(el("line", { x1: X(e.t), x2: X(e.t), y1: cy - 11, y2: cy - 7, stroke: c, "stroke-width": 2, "stroke-linecap": "round" }));
        }
        g.appendChild(el("text", { class: "val", x: b + 6, y: cy + 4 }, r.end == null ? "…" : `${(r.end - r.start).toFixed(2)}s`));
        g.appendChild(el("rect", { class: "hit", x: 0, y, width: W, height: rowH }));
        bindHover(g, (ev) => showTip(ev, r.label, [
          { label: "başladı", value: `T+${r.start.toFixed(2)}s`, color: C.s1 },
          { label: "bitdi", value: r.end == null ? "işləyir…" : `T+${r.end.toFixed(2)}s` },
          { label: "müddət", value: r.end == null ? "—" : `${(r.end - r.start).toFixed(2)}s` },
          { label: "hadisə", value: r.events.length },
          ...(r.events.some((e) => e.kind === "security") ? [{ label: "təhlükəsizlik hadisəsi", value: r.events.filter((e) => e.kind === "security").length, color: C.bad }] : []),
        ]));
      } else {
        g.appendChild(el("text", { class: "sub", x: x0, y: cy + 4 }, "gözləyir"));
      }
      svg.appendChild(g);
    });
    host.replaceChildren(svg);
  });
}
