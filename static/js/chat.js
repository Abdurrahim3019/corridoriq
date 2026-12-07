// Dispetçer asistenti: mətn və ya SƏS. Hər mesaj input rail → LLM → output rail.
// Səs: OpenAI açarı varsa gpt-4o-mini-transcribe/Whisper + TTS, yoxdursa brauzerin Web Speech API-si.
import { api, fmt, state, toast } from "./app.js";

const history = [];
let voiceOn = (() => { try { return localStorage.getItem("ciq_voice") !== "0"; } catch { return true; } })();
let rec = null, chunks = [], stream = null, actx = null, analyser = null, raf = 0, recognizer = null, speaking = null;

export function init() {
  const fab = document.getElementById("chat-fab"), box = document.getElementById("chat");
  fab.onclick = () => { toggle(); aiNotice(); };
  const form = document.getElementById("chat-form");
  form.insertAdjacentHTML("afterbegin", `<button type="button" class="btn mic" id="chat-mic" title="Səslə soruş (basıb danış, yenidən bas = göndər)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg></button>`);
  const title = box.querySelector(".panel-title");
  title.insertAdjacentHTML("beforeend", `<button class="vo-btn" id="voice-toggle" title="Cavabları səsli oxu">${voiceOn ? "🔊" : "🔇"}</button>`);
  box.insertAdjacentHTML("beforeend", `<div class="voice-ov" id="voice-ov"><canvas id="voice-orb" width="220" height="220"></canvas><b id="voice-st">Dinləyirəm…</b><small id="voice-sub">Danışın, bitirəndə mikrofona yenidən basın</small><button class="btn small" id="voice-cancel">Ləğv et</button></div>`);
  document.getElementById("voice-toggle").onclick = () => { voiceOn = !voiceOn; try { localStorage.setItem("ciq_voice", voiceOn ? "1" : "0"); } catch { /* */ } document.getElementById("voice-toggle").textContent = voiceOn ? "🔊" : "🔇"; if (!voiceOn) stopSpeaking(); };
  document.getElementById("chat-mic").onclick = () => (rec || recognizer ? stopListening(true) : startListening());
  document.getElementById("voice-cancel").onclick = () => stopListening(false);
  form.onsubmit = (e) => { e.preventDefault(); const inp = document.getElementById("chat-in"); const text = inp.value.trim(); if (!text) return; inp.value = ""; send(text); };
  document.addEventListener("ciq:voice", () => { toggle(true); setTimeout(startListening, 300); });
}

function toggle(force) {
  const box = document.getElementById("chat");
  const show = force ?? !box.classList.contains("show");
  box.classList.toggle("show", show);
  if (show) { gsap.fromTo(box, { y: 20, opacity: 0 }, { y: 0, opacity: 1, duration: 0.3 }); document.getElementById("chat-in").focus(); }
}

async function send(text, viaVoice = false) {
  add("user", (viaVoice ? "🎙 " : "") + fmt.esc(text));
  const pending = add("bot", '<span class="spinner"></span>');
  try {
    const r = await api("/api/assistant", { method: "POST", json: { message: text, history } });
    history.push({ role: "user", content: text }, { role: "assistant", content: r.answer });
    const ST = { passed: "low", masked: "medium", blocked: "high", skipped: "skipped", not_needed: "skipped", error: "skipped" };
    pending.className = "msg bot" + (r.blocked ? " blocked" : "");
    pending.innerHTML = fmt.esc(r.answer) + `<div class="lay">${r.layers.map((l) => `<span class="chip ${ST[l.status] || ""}" title="${fmt.esc(l.detail || "")}">${fmt.esc(l.name.split(" (")[0])}: ${({ passed: "keçdi", blocked: "blokladı", masked: "gizlətdi", skipped: "aktiv deyil", not_needed: "lazım olmadı", error: "əlçatmaz" })[l.status] || l.status}</span>`).join("")}</div>`
      + `<button class="say" title="Səsli oxu">🔊</button>`;
    pending.querySelector(".say").onclick = () => speak(r.answer);
    if (voiceOn && (viaVoice || document.getElementById("chat").classList.contains("show"))) speak(r.answer);
  } catch (err) { pending.textContent = "Xəta: " + err.message; }
  document.getElementById("chat-msgs").scrollTop = 1e9;
}

function add(role, html) {
  const d = document.createElement("div"); d.className = "msg " + role; d.innerHTML = html;
  const m = document.getElementById("chat-msgs"); m.appendChild(d); m.scrollTop = 1e9;
  return d;
}

// ------------------------------------------------------------------ dinləmə (nitq → mətn)
async function startListening() {
  stopSpeaking();
  toggle(true);
  const ov = document.getElementById("voice-ov");
  if (state.status?.stt && navigator.mediaDevices?.getUserMedia && window.MediaRecorder) {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch { toast("Mikrofona icazə verilmədi", true); return; }
    const mime = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"].find((m) => MediaRecorder.isTypeSupported?.(m)) || "";
    rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined); chunks = [];
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    rec.start(250);
    visualize(stream);
    setVoiceUI("listen");
    ov.classList.add("show");
    clearTimeout(startListening.cap); startListening.cap = setTimeout(() => rec && stopListening(true), 15000);
    return;
  }
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) { toast("Bu brauzer nitq tanımanı dəstəkləmir. Chrome istifadə edin və ya OPENAI_API_KEY əlavə edin.", true); return; }
  recognizer = new SR(); recognizer.lang = "az-AZ"; recognizer.interimResults = true; recognizer.maxAlternatives = 1;
  let finalText = "";
  recognizer.onresult = (e) => { let txt = ""; for (const r of e.results) txt += r[0].transcript; finalText = txt; document.getElementById("voice-sub").textContent = txt; };
  recognizer.onerror = (e) => { toast("Nitq tanıma xətası: " + e.error, true); stopListening(false); };
  recognizer.onend = () => { const t = finalText.trim(); recognizer = null; ov.classList.remove("show"); cancelAnimationFrame(raf); if (t) send(t, true); };
  recognizer.start();
  fakeOrb();
  setVoiceUI("listen");
  ov.classList.add("show");
}

async function stopListening(submit) {
  const ov = document.getElementById("voice-ov");
  clearTimeout(startListening.cap);
  if (recognizer) { if (submit) recognizer.stop(); else { recognizer.onend = null; recognizer.abort(); recognizer = null; ov.classList.remove("show"); cancelAnimationFrame(raf); } return; }
  if (!rec) return;
  const r = rec; rec = null;
  await new Promise((ok) => { r.onstop = ok; r.stop(); });
  stream?.getTracks().forEach((t) => t.stop()); stream = null;
  cancelAnimationFrame(raf); actx?.close().catch(() => {}); actx = null;
  if (!submit) { ov.classList.remove("show"); return; }
  setVoiceUI("think");
  try {
    const blob = new Blob(chunks, { type: r.mimeType || "audio/webm" });
    const fd = new FormData(); fd.append("audio", blob, "speech." + ((r.mimeType || "").includes("mp4") ? "m4a" : "webm"));
    const res = await fetch("/api/voice/stt", { method: "POST", body: fd, headers: { "X-Tenant-Key": state.key } });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || res.statusText);
    const { text } = await res.json();
    ov.classList.remove("show");
    if (text) send(text, true); else toast("Səs aydın eşidilmədi, yenidən cəhd edin", true);
  } catch (e) { ov.classList.remove("show"); toast("Səs tanıma: " + e.message, true); }
}

function setVoiceUI(mode) {
  document.getElementById("chat-mic").classList.toggle("on", mode === "listen");
  document.getElementById("voice-st").textContent = mode === "listen" ? "Dinləyirəm…" : mode === "think" ? "Mətnə çevirirəm…" : "Danışıram…";
  document.getElementById("voice-sub").textContent = mode === "listen" ? "Danışın, bitirəndə mikrofona yenidən basın" : mode === "think" ? (state.status?.stt ? (state.status?.groq ? "Whisper large-v3 (Groq)" : "OpenAI transkripsiya") : "Web Speech API") : "";
}

// səs səviyyəsinə reaksiya verən enerji kürəsi
function visualize(s) {
  actx = new (window.AudioContext || window.webkitAudioContext)();
  analyser = actx.createAnalyser(); analyser.fftSize = 256;
  actx.createMediaStreamSource(s).connect(analyser);
  const buf = new Uint8Array(analyser.frequencyBinCount);
  const draw = () => { analyser.getByteFrequencyData(buf); let v = 0; for (const b of buf) v += b; orb(v / buf.length / 140); raf = requestAnimationFrame(draw); };
  draw();
}
function fakeOrb() { const t0 = performance.now(); const draw = (t) => { orb(0.25 + 0.2 * Math.abs(Math.sin((t - t0) / 260))); raf = requestAnimationFrame(draw); }; raf = requestAnimationFrame(draw); }
function orb(level) {
  const c = document.getElementById("voice-orb"), g = c.getContext("2d"), W = c.width, cx = W / 2, t = performance.now() / 1000;
  g.clearRect(0, 0, W, W);
  const r0 = 46 + Math.min(level, 1.2) * 34;
  for (let k = 3; k >= 0; k--) {
    g.beginPath();
    for (let a = 0; a <= 64; a++) {
      const ang = (a / 64) * Math.PI * 2, wob = Math.sin(ang * (3 + k) + t * (2 + k)) * (4 + level * 14);
      const r = r0 + k * 9 + wob; const x = cx + Math.cos(ang) * r, y = cx + Math.sin(ang) * r; a ? g.lineTo(x, y) : g.moveTo(x, y);
    }
    g.closePath();
    g.strokeStyle = `rgba(${k % 2 ? "46,230,197" : "56,214,255"},${0.75 - k * 0.15})`; g.lineWidth = 2; g.shadowColor = "#38d6ff"; g.shadowBlur = 18; g.stroke();
  }
  const grd = g.createRadialGradient(cx, cx, 0, cx, cx, r0); grd.addColorStop(0, "rgba(56,214,255,.55)"); grd.addColorStop(1, "rgba(56,214,255,0)");
  g.fillStyle = grd; g.beginPath(); g.arc(cx, cx, r0, 0, 6.28); g.fill();
}

// ------------------------------------------------------------------ danışma (mətn → nitq)
async function speak(text) {
  stopSpeaking();
  const fab = document.getElementById("chat-fab");
  if (state.status?.tts) {
    try {
      const res = await fetch("/api/voice/tts", { method: "POST", headers: { "Content-Type": "application/json", "X-Tenant-Key": state.key }, body: JSON.stringify({ text: text.slice(0, 1500) }) });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || res.statusText);
      const url = URL.createObjectURL(await res.blob());
      const a = new Audio(url); speaking = a; fab.classList.add("talking");
      a.onended = a.onerror = () => { fab.classList.remove("talking"); URL.revokeObjectURL(url); if (speaking === a) speaking = null; };
      await a.play();
      return;
    } catch (e) { console.warn("TTS:", e.message); }
  }
  if (!window.speechSynthesis) return;
  const u = new SpeechSynthesisUtterance(text.replace(/[⛔✓🔊]/g, ""));
  const voices = speechSynthesis.getVoices();
  const v = voices.find((x) => x.lang?.toLowerCase().startsWith("az"));
  if (!v) { toast("Səsli cavab alınmadı: serverdə səs xidməti işləmir (internet bağlantısını yoxlayın)", true); return; }
  u.voice = v; u.lang = v.lang;
  u.rate = 1.02; u.onend = () => fab.classList.remove("talking");
  fab.classList.add("talking"); speaking = u; speechSynthesis.speak(u);
}
function stopSpeaking() {
  document.getElementById("chat-fab")?.classList.remove("talking");
  if (speaking instanceof Audio) speaking.pause();
  if (window.speechSynthesis?.speaking) speechSynthesis.cancel();
  speaking = null;
}

// AI işləmirsə istifadəçiyə əsl səbəbi göstər (məs. OpenAI hesabında kredit bitib)
let noticed = false;
async function aiNotice() {
  if (noticed) return; noticed = true;
  const st = await fetch("/api/status").then((r) => r.json()).catch(() => null);
  const c = st?.llm_check;
  if (st?.openai && c && c.ok === false) {
    document.getElementById("chat-msgs").insertAdjacentHTML("beforeend",
      `<div class="msg bot" style="border-color:rgba(255,181,71,.5);background:rgba(255,181,71,.08)">⚠ AI hazırda canlı cavab verə bilmir. Səbəb: ${fmt.esc(c.reason)}</div>`);
  }
}
