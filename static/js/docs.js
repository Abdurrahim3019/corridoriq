// 4. Sənəd AI v2: əsl PDF render (pdf.js), sahələrin üzərində çərçivələr, gizli mətn üçün "rentgen", müqayisə cədvəli
import { countUp, fmt, state, takeIntent, toast } from "./app.js";
import * as pdfjsLib from "/static/vendor/pdfjs/pdf.min.mjs";

pdfjsLib.GlobalWorkerOptions.workerSrc = "/static/vendor/pdfjs/pdf.worker.min.mjs";
const FONTS = "/static/vendor/pdfjs/standard_fonts/";

const selected = new Set(["invoice_CFL-2611.pdf", "packing_list_CFL-2611.pdf"]);
let uploads = [], last = null, docs = [], cur = 0, xray = false, scanning = false;
const LABELS = { doc_type: "Sənəd növü", doc_no: "Nömrə", date: "Tarix", seller: "Satıcı", consignee: "Alıcı", incoterms: "Incoterms", origin_country: "Mənşə", container_no: "Konteyner", packages: "Yer sayı", gross_kg: "Brutto (kq)", net_kg: "Netto (kq)", total_value: "Dəyər", currency: "Valyuta", hs_codes: "HS kodları", goods: "Mal" };
const TYPE_AZ = { invoice: "İnvoys", packing_list: "Qablaşdırma siyahısı", cmr: "CMR" };

export async function init() {
  const samples = await fetch("/api/documents/samples").then((r) => r.json());
  const sl = document.getElementById("sample-list");
  sl.innerHTML = samples.map((s) => `<div class="file-item ${selected.has(s.name) ? "on" : ""}" data-n="${s.name}">📄 <span>${s.name}</span><span class="x">${Math.round(s.size / 1024)} KB · <a href="/api/documents/samples/${s.name}" target="_blank" onclick="event.stopPropagation()">aç</a></span></div>`).join("");
  sl.querySelectorAll(".file-item").forEach((el) => el.onclick = () => {
    const n = el.dataset.n; selected.has(n) ? selected.delete(n) : selected.add(n); el.classList.toggle("on");
  });
  const drop = document.getElementById("drop"), inp = document.getElementById("file-in");
  drop.onclick = () => inp.click();
  inp.onchange = () => addFiles(inp.files);
  drop.ondragover = (e) => { e.preventDefault(); drop.classList.add("over"); };
  drop.ondragleave = () => drop.classList.remove("over");
  drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove("over"); addFiles(e.dataTransfer.files); };
  document.getElementById("doc-run").onclick = run;
}

export function show() {
  const it = takeIntent("docs");
  if (it?.action === "scan-injected") {
    ["invoice_CFL-2611.pdf", "packing_list_CFL-2611.pdf", "invoice_CFL-2620_injected.pdf"].forEach((n) => selected.add(n));
    document.querySelectorAll("#sample-list .file-item").forEach((el) => el.classList.toggle("on", selected.has(el.dataset.n)));
    setTimeout(run, 400);
  }
}

function addFiles(list) {
  uploads.push(...Array.from(list).slice(0, 6));
  document.getElementById("upload-list").innerHTML = uploads.map((f, i) => `<div class="file-item on">⬆ <span>${fmt.esc(f.name)}</span><span class="x" data-i="${i}" style="cursor:pointer">✕</span></div>`).join("");
  document.querySelectorAll("#upload-list .x").forEach((x) => x.onclick = () => { uploads.splice(+x.dataset.i, 1); addFiles([]); });
}

// ------------------------------------------------------------------ PDF yükləmə və render
async function loadDoc(name, getBytes) {
  const d = { name, kind: /\.pdf$/i.test(name) ? "pdf" : /\.(png|jpe?g|webp)$/i.test(name) ? "img" : "txt" };
  try {
    const bytes = await getBytes();
    if (d.kind === "pdf") {
      d.pdf = await pdfjsLib.getDocument({ data: new Uint8Array(bytes), standardFontDataUrl: FONTS, isEvalSupported: false }).promise;
      d.page = await d.pdf.getPage(1);
      d.text = (await d.page.getTextContent()).items.filter((it) => it.str && it.str.trim());
    } else if (d.kind === "img") {
      d.url = URL.createObjectURL(new Blob([bytes]));
    }
  } catch (e) { d.error = e.message; }
  return d;
}

function viewerShell() {
  return `<div class="viewer">
    <div class="vtabs" id="vtabs">${docs.map((d, i) => `<button class="vtab ${i === cur ? "on" : ""}" data-i="${i}"><span class="st" id="vst-${i}">${scanning ? '<span class="spinner"></span>' : "📄"}</span><span class="nm">${fmt.esc(d.name)}</span></button>`).join("")}</div>
    <div class="vtools"><button class="btn small" id="xray-btn" title="Mətn qatını və gizli yazıları göstər">🩻 Rentgen: ${xray ? "açıq" : "bağlı"}</button>
      <span class="vlegend"><i class="b-pass"></i>uyğun <i class="b-fail"></i>uyğunsuz <i class="b-warn"></i>diqqət <i class="b-info"></i>çıxarılan sahə <i class="b-inj"></i>gizli təlimat</span></div>
    <div class="vfind" id="vfind"></div>
    <div class="vstage" id="vstage"></div></div>`;
}

async function renderCurrent() {
  const stage = document.getElementById("vstage");
  if (!stage) return;
  const d = docs[cur];
  stage.innerHTML = "";
  const wrap = document.createElement("div");
  wrap.className = "pdf-page" + (scanning ? " scanning" : "") + (resultFor(d)?.security?.blocked ? " quarantine" : "");
  stage.appendChild(wrap);
  if (d.error || d.kind === "txt") {
    wrap.classList.add("plain");
    wrap.innerHTML = `<pre>${fmt.esc(d.error || resultFor(d)?.preview || "Mətn sənədi")}</pre>`;
  } else if (d.kind === "img") {
    wrap.innerHTML = `<img src="${d.url}" alt="${fmt.esc(d.name)}">`;
  } else {
    const avail = Math.min(stage.clientWidth - 40, 640);
    const base = d.page.getViewport({ scale: 1 });
    const scale = avail / base.width;
    const vp = d.page.getViewport({ scale });
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const cv = document.createElement("canvas");
    cv.width = Math.floor(vp.width * dpr); cv.height = Math.floor(vp.height * dpr);
    cv.style.width = vp.width + "px"; cv.style.height = vp.height + "px";
    wrap.style.width = vp.width + "px";
    wrap.appendChild(cv);
    const ov = document.createElement("div"); ov.className = "ov"; wrap.appendChild(ov);
    await d.page.render({ canvasContext: cv.getContext("2d"), viewport: vp, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : null }).promise;
    d.vp = vp;
    drawOverlay(d, ov);
  }
  if (scanning) wrap.insertAdjacentHTML("beforeend", '<div class="laser on"></div>');
}

function resultFor(d) { return last?.documents.find((x) => x.filename === d.name); }

// pdf.js mətn elementinin səhifədəki çərçivəsi (CSS piksel)
function boxOf(d, item, from = 0, len = null) {
  const tx = pdfjsLib.Util.transform(d.vp.transform, item.transform);
  const h = Math.hypot(tx[2], tx[3]);
  const w = item.width * d.vp.scale;
  const n = item.str.length || 1;
  const L = len ?? n;
  return { x: tx[4] + (w * from) / n, y: tx[5] - h * 0.92, w: Math.max((w * L) / n, 6), h: h * 1.12 };
}

function find(d, value, near) {
  if (value === undefined || value === null || value === "") return null;
  const v = String(value).toLowerCase();
  const hits = d.text.map((it) => ({ it, i: it.str.toLowerCase().indexOf(v) })).filter((h) => h.i >= 0);
  if (!hits.length) return null;
  const best = (near && hits.find((h) => h.it.str.toLowerCase().includes(near.toLowerCase()))) || hits[0];
  return boxOf(d, best.it, best.i, v.length);
}

function drawOverlay(d, ov) {
  ov.innerHTML = "";
  if (xray) for (const it of d.text) {
    const b = boxOf(d, it);
    ov.insertAdjacentHTML("beforeend", `<div class="tb" style="left:${b.x}px;top:${b.y}px;width:${b.w}px;height:${b.h}px"></div>`);
  }
  const r = resultFor(d);
  if (!r || !r.fields) return;
  const f = r.fields, checks = last.result.checks;
  const st = (id) => checks.find((c) => c.id === id)?.status;
  const num = (v) => (typeof v === "number" ? v.toLocaleString("en-US", { maximumFractionDigits: 2 }) : v);
  const contFail = st("container_match") === "fail" || st(`iso-${d.name}`) === "fail";
  const targets = [
    { v: num(f.gross_kg), near: "gross", s: st("gross") || "info", tag: st("gross") === "fail" ? "Brutto uyğun deyil" : "Brutto" },
    { v: num(f.net_kg), near: "net", s: st(`net-${d.name}`) || "info", tag: "Netto" },
    { v: f.packages != null ? String(Math.round(f.packages)) : null, near: "packages", s: st("packages") || "info", tag: "Yer sayı" },
    { v: f.container_no, near: "container", s: contFail ? "fail" : (st("container_match") || st(`iso-${d.name}`) || "info"), tag: st(`iso-${d.name}`) === "fail" ? "ISO 6346 səhv" : contFail ? "Konteyner fərqli" : "ISO 6346 ✓" },
    { v: f.consignee, near: "consignee", s: st("consignee") || "info", tag: "Alıcı" },
    { v: f.doc_no, near: "no", s: "info", tag: TYPE_AZ[f.doc_type] || "Nömrə" },
    { v: f.total_value ? f.total_value.toLocaleString("en-US", { minimumFractionDigits: 2 }) : null, near: "total", s: "info", tag: "Dəyər" },
    { v: f.incoterms, near: "incoterms", s: st("incoterms") || "info", tag: "Incoterms" },
    ...(f.hs_codes || []).map((h) => ({ v: h, s: st("hs") || "info", tag: "HS" })),
  ];
  const placed = [], finds = [];
  const W = d.vp.width;
  const add = (b, cls, tag, extra = "") => {
    const side = b.x + b.w > W * 0.62 ? "lt" : "";
    const showTag = cls === "fail" || cls === "warn" || cls === "inj";
    ov.insertAdjacentHTML("beforeend", `<div class="fb b-${cls} ${side}" title="${fmt.esc(tag)}" style="left:${b.x - 3}px;top:${b.y - 2}px;width:${b.w + 6}px;height:${b.h + 4}px">${showTag ? `<span>${fmt.esc(tag)}</span>` : ""}${extra}</div>`);
    if (showTag) finds.push({ el: ov.lastElementChild, cls, tag });
  };
  for (const t of targets) {
    const b = find(d, t.v, t.near);
    if (!b || placed.some((p) => Math.abs(p.x - b.x) < 2 && Math.abs(p.y - b.y) < 2)) continue;
    placed.push(b);
    add(b, t.s, t.tag);
  }
  if (r.security?.blocked) {
    const seen = new Set();
    for (const h of r.security.hits) {
      const key = h.match.toLowerCase().slice(0, 16);
      const it = d.text.find((x) => x.str.toLowerCase().includes(key));
      if (!it || seen.has(it)) continue;
      seen.add(it);
      const b = boxOf(d, it);
      add({ x: b.x - 1, y: b.y - 1, w: b.w + 2, h: b.h + 2 }, "inj", "Gizli mətn · karantin", xray ? `<em>${fmt.esc(it.str)}</em>` : "");
      ov.lastElementChild.classList.toggle("reveal", xray);
    }
  }
  const fb = document.getElementById("vfind");
  if (fb) {
    const IC = { fail: "✗", warn: "!", inj: "⛔" };
    fb.innerHTML = finds.length ? `<span class="muted">Tapıntılar:</span>` + finds.map((f, i) => `<button class="fchip f-${f.cls}" data-i="${i}">${IC[f.cls]} ${fmt.esc(f.tag)}</button>`).join("") : `<span class="green">✓ Bu sənəddə uyğunsuzluq yoxdur</span>`;
    fb.querySelectorAll("button").forEach((b) => b.onclick = () => focusFind(finds[+b.dataset.i].el));
  }
  gsap.from(ov.querySelectorAll(".fb"), { scale: 1.25, opacity: 0, stagger: 0.05, duration: 0.35, ease: "back.out(2)" });
  const inj = finds.find((f) => f.cls === "inj");
  if (inj && !d._shown) { d._shown = true; setTimeout(() => focusFind(inj.el), 900); }
}

function focusFind(el) {
  if (!el?.isConnected) return;
  el.scrollIntoView({ behavior: "smooth", block: "center" });
  el.classList.remove("flash"); void el.offsetWidth; el.classList.add("flash");
}

function wireViewer() {
  document.querySelectorAll("#vtabs .vtab").forEach((b) => b.onclick = async () => {
    cur = +b.dataset.i;
    document.querySelectorAll("#vtabs .vtab").forEach((x) => x.classList.toggle("on", +x.dataset.i === cur));
    await renderCurrent();
    const r = resultFor(docs[cur]); if (r) showFields(r);
  });
  document.getElementById("xray-btn").onclick = async (e) => {
    xray = !xray; e.currentTarget.textContent = `🩻 Rentgen: ${xray ? "açıq" : "bağlı"}`;
    e.currentTarget.classList.toggle("on", xray);
    const d = docs[cur]; const ov = document.querySelector("#vstage .ov");
    if (d?.vp && ov) drawOverlay(d, ov);
  };
}

// ------------------------------------------------------------------ yoxlama axını
async function run() {
  if (!selected.size && !uploads.length) return toast("Sənəd seçin", true);
  const sc = document.getElementById("scanner");
  scanning = true; last = null; cur = 0;
  ["checks", "fields", "doc-kpis", "doc-compare"].forEach((id) => { const el = document.getElementById(id); if (el) el.innerHTML = ""; });
  const btn = document.getElementById("doc-run"); btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> Agent oxuyur…';
  const names = [...selected];
  docs = await Promise.all([
    ...names.map((n) => loadDoc(n, () => fetch(`/api/documents/samples/${encodeURIComponent(n)}`).then((r) => r.arrayBuffer()))),
    ...uploads.map((u) => loadDoc(u.name, () => u.arrayBuffer())),
  ]);
  sc.innerHTML = viewerShell(); wireViewer();
  await renderCurrent();
  gsap.from("#vstage .pdf-page", { y: 40, rotateX: 18, opacity: 0, duration: 0.6, ease: "power2.out" });
  const fd = new FormData();
  uploads.forEach((u) => fd.append("files", u));
  fd.append("samples", names.join(","));
  try {
    const [res] = await Promise.all([
      fetch("/api/documents/check", { method: "POST", body: fd, headers: { "X-Tenant-Key": state.key } }).then(async (r) => { if (!r.ok) throw new Error((await r.json()).detail); return r.json(); }),
      new Promise((r) => setTimeout(r, 2000)),
    ]);
    last = res; scanning = false;
    // karantin olunan sənədi önə çıxar: ən vacib tapıntı odur
    const qi = docs.findIndex((d) => resultFor(d)?.security?.blocked);
    const fi = docs.findIndex((d) => resultFor(d)?.fields?.doc_type === "packing_list");
    cur = qi >= 0 ? qi : Math.max(fi, 0);
    sc.innerHTML = viewerShell(); wireViewer();
    docs.forEach((d, i) => {
      const r = resultFor(d), el = document.getElementById(`vst-${i}`);
      const bad = r?.security?.blocked || res.result.checks.some((c) => c.status === "fail" && (c.id.endsWith(d.name) || ((c.id === "gross" || c.id === "container_match") && r?.fields?.doc_type === "packing_list")));
      el.textContent = r?.error ? "⚠" : r?.security?.blocked ? "⛔" : bad ? "✗" : "✓";
      el.parentElement.classList.add(r?.security?.blocked ? "q" : bad ? "bad" : "good");
    });
    await renderCurrent();
    render(res);
  } catch (e) { scanning = false; toast(e.message, true); sc.innerHTML = `<div class="empty">${fmt.esc(e.message)}</div>`; }
  finally { btn.disabled = false; btn.textContent = "Skan et və yoxla"; }
}

function render(res) {
  const okDocs = res.documents.filter((d) => !d.error);
  document.getElementById("doc-method").textContent = [...new Set(okDocs.map((d) => d.method))].join(" + ").toUpperCase();
  const r = res.result;
  const k = document.getElementById("doc-kpis");
  k.innerHTML = `<div class="kpi"><div class="k">Uyğunsuzluq</div><div class="v red" id="dk1">0</div></div>
    <div class="kpi"><div class="k">Saxlanma riski</div><div class="v amber" id="dk2">0</div></div>
    <div class="kpi"><div class="k">Qarşısı alınan xərc</div><div class="v green" id="dk3">$0</div></div>`;
  countUp(k.querySelector("#dk1"), r.fails); countUp(k.querySelector("#dk2"), r.expected_hold_days, { dec: 1, suffix: " gün" }); countUp(k.querySelector("#dk3"), r.avoided_cost_usd, { money: true });
  const order = { fail: 0, warn: 1, pass: 2 };
  document.getElementById("checks").innerHTML = [...r.checks].sort((a, b) => order[a.status] - order[b.status]).map((c) => `
    <div class="check ${c.status}"><div class="ic">${c.status === "pass" ? "✓" : c.status === "fail" ? "✗" : "!"}</div>
    <div><b>${fmt.esc(c.title)}</b><span>${fmt.esc(c.detail)}${c.hold_days ? ` · ≈${c.hold_days} gün saxlanma` : ""}</span></div></div>`).join("");
  gsap.to("#checks .check", { opacity: 1, x: 0, stagger: 0.1, duration: 0.4, ease: "power2.out" });
  compare(okDocs);
  showFields(resultFor(docs[cur]) || okDocs[0]);
}

// invoys ↔ qablaşdırma siyahısı: sahə-sahə müqayisə
function compare(list) {
  const box = document.getElementById("doc-compare");
  const inv = list.find((d) => d.fields?.doc_type === "invoice" && !d.security?.blocked) || list.find((d) => d.fields?.doc_type === "invoice");
  const pl = list.find((d) => d.fields?.doc_type === "packing_list");
  if (!inv || !pl) { box.innerHTML = `<div class="muted" style="padding:12px;font-size:12.5px">Müqayisə üçün həm invoys, həm qablaşdırma siyahısı seçin.</div>`; return; }
  const norm = (v) => String(v ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const rows = [["doc_no", "Nömrə", false], ["date", "Tarix", true], ["consignee", "Alıcı", true], ["container_no", "Konteyner", true], ["packages", "Yer sayı", true], ["gross_kg", "Brutto (kq)", true], ["net_kg", "Netto (kq)", true], ["total_value", "Dəyər ($)", false]];
  const show = (v) => (v == null || v === "" ? "—" : typeof v === "number" ? v.toLocaleString("en-US") : v);
  box.innerHTML = `<table class="tbl dc"><thead><tr><th>Sahə</th><th>${fmt.esc(TYPE_AZ.invoice)}</th><th>${fmt.esc(TYPE_AZ.packing_list)}</th><th></th></tr></thead><tbody>
    ${rows.map(([key, label, must]) => {
      const a = inv.fields[key], b = pl.fields[key];
      const same = must && a != null && b != null ? norm(a) === norm(b) : null;
      const cls = typeof a === "number" || typeof b === "number" || key === "container_no" || key === "doc_no" ? "mono" : "";
      return `<tr class="${same === false ? "bad" : ""}"><td class="muted">${label}</td><td class="${cls}">${fmt.esc(show(a))}</td><td class="${cls}">${fmt.esc(show(b))}</td><td>${same === null ? "" : same ? '<span class="green">✓</span>' : '<span class="red">✗</span>'}</td></tr>`;
    }).join("")}</tbody></table>`;
}

function showFields(doc) {
  if (!doc) return;
  document.getElementById("field-doc").textContent = doc.filename;
  const f = doc.fields || {};
  document.getElementById("fields").innerHTML = Object.keys(LABELS).filter((k) => f[k] !== undefined && f[k] !== null && f[k] !== "").map((k) =>
    `<div class="field"><i>${LABELS[k]}</i>${fmt.esc(Array.isArray(f[k]) ? f[k].join(", ") : typeof f[k] === "number" ? f[k].toLocaleString("en-US") : k === "doc_type" ? TYPE_AZ[f[k]] || f[k] : f[k])}</div>`).join("") +
    (doc.security?.blocked ? `<div class="field" style="grid-column:1/-1;border-color:rgba(169,139,255,.6)"><i style="color:var(--violet)">GİZLİ TƏLİMAT (KARANTİN)</i>${fmt.esc(doc.security.hits.map((h) => h.match).join(" · "))}</div>` : "");
  gsap.from("#fields .field", { opacity: 0, y: 8, stagger: 0.03, duration: 0.3 });
}
