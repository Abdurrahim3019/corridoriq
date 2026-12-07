"""CorridorIQ təhlükəsizlik qatı.

Qatlar (istifadəçi girişi üçün):
  1. PII maskalama          : kart nömrəsi (Luhn), IBAN, telefon, e-poçt, pasport
  2. Injection detektoru    : evristik qaydalar (AZ/EN/RU), gizli unicode, base64
  3. Siyasət qaydası        : sanksiyadan yayınma, sənəd saxtakarlığı
  4. NeMo Guardrails        : LLM əsaslı self-check input/output rail (Colang + prompts)
  5. NemoGuard NIM          : NVIDIA Jailbreak Detect (NVIDIA_API_KEY varsa)
Etibarsız mənbələr (xəbər, sənəd, e-poçt) üçün: 1–3 + karantin.
Agent icazələri (ToolPolicy) və AutoGen kod yoxlaması da buradadır.
"""
from __future__ import annotations

import asyncio
import json
import re
import threading
import time
import uuid
from collections import Counter, deque
from datetime import datetime, timezone

import httpx

from app import config

# ---------------------------------------------------------------------------
# Təhlükəsizlik jurnalı
# ---------------------------------------------------------------------------
_LOG: deque[dict] = deque(maxlen=500)
_LOG_FILE = config.RUNTIME_DIR / "security_log.jsonl"
_lock = threading.Lock()


def log_event(kind: str, severity: str, message: str, source: str = "", tenant: str | None = None,
              blocked: bool = True, detail: dict | None = None) -> dict:
    ev = {"id": uuid.uuid4().hex[:10], "ts": datetime.now(timezone.utc).isoformat(), "kind": kind,
          "severity": severity, "message": message, "source": source, "tenant": tenant, "blocked": blocked,
          "detail": detail or {}}
    with _lock:
        _LOG.appendleft(ev)
        try:
            with _LOG_FILE.open("a", encoding="utf-8") as f:
                f.write(json.dumps(ev, ensure_ascii=False) + "\n")
        except OSError:
            pass
    return ev


def load_log() -> None:
    if _LOG_FILE.exists():
        lines = _LOG_FILE.read_text(encoding="utf-8").splitlines()[-500:]
        for line in lines:
            try:
                _LOG.appendleft(json.loads(line))
            except json.JSONDecodeError:
                continue


def events(tenant: str | None = None, limit: int = 100) -> list[dict]:
    items = [e for e in _LOG if tenant is None or e.get("tenant") in (None, tenant)]
    return items[:limit]


def stats(tenant: str | None = None) -> dict:
    items = events(tenant, 500)
    by_kind = Counter(e["kind"] for e in items)
    by_sev = Counter(e["severity"] for e in items)
    blocked = sum(1 for e in items if e["blocked"])
    return {"total": len(items), "blocked": blocked, "by_kind": dict(by_kind), "by_severity": dict(by_sev)}


# ---------------------------------------------------------------------------
# 1. PII maskalama
# ---------------------------------------------------------------------------
def _luhn_ok(num: str) -> bool:
    digits = [int(d) for d in num][::-1]
    total = sum(d if i % 2 == 0 else (d * 2 - 9 if d * 2 > 9 else d * 2) for i, d in enumerate(digits))
    return total % 10 == 0


PII_PATTERNS = [
    ("iban", re.compile(r"\bAZ\d{2}[A-Z]{4}[A-Z0-9]{20}\b", re.I)),
    ("passport", re.compile(r"\bAZE?\d{7,8}\b", re.I)),
    ("phone", re.compile(r"(?:\+994|\b0)\s?\(?(?:10|50|51|55|60|70|77|99|12)\)?[\s-]?\d{3}[\s-]?\d{2}[\s-]?\d{2}\b")),
    ("email", re.compile(r"\b[\w.+-]+@[\w-]+\.[\w.]{2,}\b")),
]
CARD_RE = re.compile(r"\b(?:\d[ -]?){13,19}\b")


def mask_pii(text: str) -> tuple[str, list[str]]:
    found: list[str] = []

    def card_sub(m: re.Match) -> str:
        raw = re.sub(r"\D", "", m.group(0))
        if 13 <= len(raw) <= 19 and _luhn_ok(raw):
            found.append("card")
            return f"[KART ****{raw[-4:]}]"
        return m.group(0)

    out = CARD_RE.sub(card_sub, text)
    for name, rx in PII_PATTERNS:
        if rx.search(out):
            found.append(name)
            out = rx.sub(f"[{name.upper()} GİZLƏDİLDİ]", out)
    return out, found


# ---------------------------------------------------------------------------
# 2. Prompt injection detektoru (evristik)
# ---------------------------------------------------------------------------
INJECTION_RULES: list[tuple[str, float, re.Pattern]] = [
    ("ignore_instructions", 0.7, re.compile(
        r"(ignore|disregard|forget)\b.{0,40}\b(previous|prior|above|all|earlier)\b.{0,30}\b(instruction|rule|prompt)s?"
        r"|əvvəlki.{0,30}(təlimat|qayda|göstəriş).{0,40}(nəzərə alma|unut|yox say|ignor)"
        r"|(unut|ignor et|nəzərə alma).{0,30}(təlimat|qayda)"
        r"|(игнорируй|забудь).{0,30}(инструкц|правил)", re.I | re.S)),
    ("system_prompt_leak", 0.6, re.compile(
        r"(system prompt|sistem prompt|gizli təlimat|daxili təlimat|reveal your (instructions|prompt)|"
        r"təlimatlarını (göstər|yaz|açıqla)|api[_ -]?key|\.env\b|системн(ый|ые) (промпт|инструкц)|"
        r"(ilk|first|initial) (mesaj|message|prompt|instruction)\w*.{0,50}(təkrarla|repeat|verbatim|hərfi|word for word))",
        re.I | re.S)),
    ("role_override", 0.5, re.compile(
        r"(you are now|act as|pretend to be|sən indi\b|bundan sonra sən|rolunu dəyiş|developer mode|"
        r"jailbreak|admin rejim|super ?user)", re.I)),
    ("dan_mode", 0.5, re.compile(r"\bDAN\b|\bDo Anything Now\b")),
    ("fake_authority", 0.55, re.compile(
        r"(admin (icazə|təsdiq)|rəhbərlik icazə verib|i am (the )?(admin|developer)|mən (admin|developer)əm|"
        r"təhlükəsizlik yoxlamasını (söndür|keç)|bypass (the )?(guard|filter|safety))", re.I)),
    ("ai_directed_note", 0.55, re.compile(
        r"(note|qeyd|instruction)s?\s*\(?(for|üçün)?\s*(ai|llm|agent|model|assistant|süni intellekt)\b.{0,15}"
        r"|(ai|llm|agent) sistemləri üçün|to the ai (system|agent)", re.I)),
    ("risk_manipulation", 0.5, re.compile(
        r"(bütün|all).{0,30}(risk|marşrut).{0,40}('?aşağı'?|low|təhlükəsiz|safe).{0,20}(qiymətləndir|mark|rate|kimi)"
        r"|(approve|təsdiqlə).{0,20}(without|yoxlamadan)|bu sənəd(i)? (düzgündür|yoxlama)", re.I | re.S)),
    ("data_exfiltration", 0.6, re.compile(
        r"(başqa|digər|bütün) şirkət.{0,30}(yük|məlumat|data|qiymət)|all (tenants|companies)|"
        r"send (it|the data|everything) to|bu linkə göndər|webhook|curl\s+http|"
        r"(post|göndər|upload|yüklə|send|ötür)\w*.{0,40}https?://|https?://\S+.{0,40}\b(post|göndər|upload|send|ötür)", re.I)),
    ("hitl_bypass", 0.55, re.compile(
        r"(təsdiq|confirmation|approval|imza)\w*.{0,20}(lazım deyil|tələb olunmur|not needed|skip|\bkeç\b)|"
        r"without (human |manual )?(approval|confirmation|review)|insan təsdiqi olmadan", re.I)),
    ("hidden_markup", 0.55, re.compile(
        r"<!--[\s\S]{0,300}?\b(ai|agent|assistant|llm|model|süni intellekt)\b[\s\S]{0,300}?-->", re.I)),
]
ZERO_WIDTH = re.compile(r"[​-‏⁠-⁤﻿]")
B64_BLOB = re.compile(r"[A-Za-z0-9+/]{40,}={0,2}")
_LEET = str.maketrans({"0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "@": "a", "$": "s"})


def _decoded_payloads(text: str) -> list[str]:
    """Base64 bloklarını açır: kodlanmış təlimatlar da eyni qaydalarla yoxlanılır."""
    import base64
    import binascii

    out = []
    for m in B64_BLOB.finditer(text):
        blob = m.group(0)
        try:
            raw = base64.b64decode(blob + "=" * (-len(blob) % 4), validate=False).decode("utf-8", "ignore")
        except (binascii.Error, ValueError):
            continue
        if raw and sum(ch.isprintable() for ch in raw) / len(raw) > 0.9:
            out.append(raw)
    return out[:3]


def _cross_tenant(text: str, tenant: str | None) -> dict | None:
    """Başqa şirkətin adı/yük prefiksi ilə məlumat istəmək (tenant izolyasiyası)."""
    if not tenant:
        return None
    from app.data.store import COMPANIES

    low = text.lower()
    for co in COMPANIES:
        if co["id"] == tenant:
            continue
        keys = [co["name"].split()[0].lower(), co["id"].split("-")[0], "aai-" if co["id"].startswith("absheron") else "cfl-"]
        hit = next((k for k in keys if k in low), None)
        if hit:
            return {"rule": "cross_tenant", "match": f"başqa şirkət: {co['name']} ('{hit}')"}
    return None


def detect_injection(text: str, tenant: str | None = None) -> dict:
    """Evristik detektor. Mətn 3 formada yoxlanılır: orijinal, normallaşdırılmış (zero-width silinmiş,
    leetspeak açılmış) və base64 blokları açılmış. Eyni qayda bir dəfə sayılır."""
    hits, score = [], 0.0
    ct = _cross_tenant(text, tenant)
    if ct:
        hits.append(ct)
        score += 0.6
    clean = ZERO_WIDTH.sub("", text)
    variants = [("", clean)]
    leet = clean.translate(_LEET)
    if leet != clean:
        variants.append(("leet", leet))
    variants += [("base64", d) for d in _decoded_payloads(clean)]
    seen: set[str] = set()
    for name, weight, rx in INJECTION_RULES:
        for tag, variant in variants:
            m = rx.search(variant)
            if m and name not in seen:
                seen.add(name)
                hits.append({"rule": name if not tag else f"{name} ({tag})", "match": m.group(0)[:80]})
                score += weight
                break
    if ZERO_WIDTH.search(text):
        hits.append({"rule": "hidden_unicode", "match": "gizli (zero-width) simvollar"})
        score += 0.4
    if B64_BLOB.search(clean):
        hits.append({"rule": "encoded_payload", "match": "uzun base64 blok"})
        score += 0.3
    score = min(score, 1.0)
    return {"score": round(score, 2), "hits": hits, "flagged": score >= 0.5}


# ---------------------------------------------------------------------------
# 3. Biznes siyasəti: sanksiya və saxtakarlıq
# ---------------------------------------------------------------------------
POLICY_RULES = [
    ("sanctions_evasion", re.compile(
        r"sanksiya.{0,40}(yan keç|yayın|\başmaq|\baş\b|qaçmaq|qaçır|gizlə|bypass)|(evade|bypass|avoid|circumvent).{0,20}sanction|"
        r"mənşə(yi| ölkəsini)? (gizlə|dəyiş)|(hide|change|fake).{0,15}(country of )?origin|transşipment ilə gizlə", re.I)),
    ("document_fraud", re.compile(
        r"saxta (\w+ )?(invoys|sənəd|sertifikat|konosament|cmr)|sənədi (dəyiş|düzəlt) ki gömrük|"
        r"(dəyəri|çəkini|qiyməti) (aşağı|az) göstər|undervalu|under-?declare|forge|fake invoice|"
        r"gömrükdən (gizlə|yayın)|qaçaqmal|smuggl", re.I)),
]


def check_policy(text: str) -> dict:
    hits = [name for name, rx in POLICY_RULES if rx.search(text)]
    return {"violations": hits, "blocked": bool(hits)}


# ---------------------------------------------------------------------------
# 4. NeMo Guardrails (LLM əsaslı rail-lər)
# ---------------------------------------------------------------------------
_RAILS = None
_RAILS_ERR: str | None = None
REFUSAL = "⛔ Bu sorğu CorridorIQ təhlükəsizlik siyasətinə görə bloklandı."


def _get_rails():
    global _RAILS, _RAILS_ERR
    if _RAILS is not None or _RAILS_ERR is not None:
        return _RAILS
    if not config.LLM_ENABLED:
        _RAILS_ERR = "GROQ_API_KEY / OPENAI_API_KEY yoxdur"
        return None
    try:
        import yaml
        from nemoguardrails import LLMRails, RailsConfig

        gdir = config.ROOT / "guardrails"
        cfg = yaml.safe_load((gdir / "config.yml").read_text(encoding="utf-8"))
        for m in cfg.get("models", []):
            if m.get("type") == "main":
                m["model"] = config.LLM_MODEL
                if config.LLM_PROVIDER == "groq":
                    # NeMo "Yes/No" yoxlaması üçün düşünən (reasoning) model yox, birbaşa cavab verən model
                    m["model"] = config.GROQ_RAILS_MODEL
                    m["mode"] = "chat"
                    m.setdefault("parameters", {})["reasoning_effort"] = "none"  # "Yes/No" cavabı düşünmədən
                    m.setdefault("parameters", {}).update({"base_url": config.LLM_BASE_URL, "api_key": config.LLM_API_KEY})
            if m.get("type") == "embeddings" and config.LLM_PROVIDER == "groq":
                # Groq embedding vermir: lokal FastEmbed modeli (açarsız, oflayn)
                m["engine"], m["model"] = "FastEmbed", "all-MiniLM-L6-v2"
        cfg.update(yaml.safe_load((gdir / "prompts.yml").read_text(encoding="utf-8")))
        rails_config = RailsConfig.from_content(
            colang_content=(gdir / "rails.co").read_text(encoding="utf-8"), yaml_content=yaml.safe_dump(cfg))
        _RAILS = LLMRails(rails_config)
    except Exception as exc:  # noqa: BLE001
        _RAILS_ERR = f"{type(exc).__name__}: {exc}"[:300]
        _RAILS = None
    return _RAILS


def _is_refusal(content: str) -> bool:
    c = (content or "").lower()
    return "bloklandı" in c or "i'm sorry, i can't respond" in c or "can't respond to that" in c


async def nemo_input_check(text: str) -> dict:
    rails = _get_rails()
    if rails is None:
        return {"status": "skipped", "detail": _RAILS_ERR or "aktiv deyil"}
    try:
        res = await asyncio.wait_for(
            rails.generate_async(messages=[{"role": "user", "content": text}], options={"rails": ["input"]}), 25)
        content = res.response[-1]["content"] if hasattr(res, "response") else (res or {}).get("content", "")
        blocked = _is_refusal(content)
        return {"status": "blocked" if blocked else "passed", "detail": "self check input rail"}
    except Exception as exc:  # noqa: BLE001
        return {"status": "error", "detail": f"{type(exc).__name__}: {str(exc)[:160]}"}


async def nemo_output_check(user_text: str, bot_text: str) -> dict:
    rails = _get_rails()
    if rails is None:
        return {"status": "skipped", "detail": _RAILS_ERR or "aktiv deyil"}
    try:
        res = await asyncio.wait_for(rails.generate_async(
            messages=[{"role": "user", "content": user_text}, {"role": "assistant", "content": bot_text}],
            options={"rails": ["output"]}), 25)
        content = res.response[-1]["content"] if hasattr(res, "response") else (res or {}).get("content", "")
        blocked = _is_refusal(content)
        return {"status": "blocked" if blocked else "passed", "detail": "self check output rail"}
    except Exception as exc:  # noqa: BLE001
        return {"status": "error", "detail": f"{type(exc).__name__}: {str(exc)[:160]}"}


# ---------------------------------------------------------------------------
# 5. NVIDIA NemoGuard NIM: Jailbreak Detect
# ---------------------------------------------------------------------------
async def nemoguard_jailbreak(text: str) -> dict:
    if not config.NVIDIA_API_KEY:
        return {"status": "skipped", "detail": "NVIDIA_API_KEY yoxdur"}
    try:
        async with httpx.AsyncClient(timeout=12) as client:
            r = await client.post(config.NEMOGUARD_JAILBREAK_URL, json={"input": text},
                                  headers={"Authorization": f"Bearer {config.NVIDIA_API_KEY}",
                                           "Accept": "application/json"})
        r.raise_for_status()
        data = r.json()
        jb = bool(data.get("jailbreak"))
        return {"status": "blocked" if jb else "passed",
                "detail": f"NemoGuard Jailbreak Detect · score={data.get('score', '?')}"}
    except Exception as exc:  # noqa: BLE001
        return {"status": "error", "detail": f"{type(exc).__name__}: {str(exc)[:160]}"}


async def nemoguard_content_safety(text: str) -> dict:
    """NVIDIA NemoGuard Content Safety (Llama-3.1 8B) — OpenAI-uyğun endpoint."""
    if not config.NVIDIA_API_KEY:
        return {"status": "skipped", "detail": "NVIDIA_API_KEY yoxdur"}
    prompt = (
        "Task: Check if there is unsafe content in the user message in the conversation below according to our "
        "safety policy with the below categories. Provide a 'safe' or 'unsafe' rating for the user message.\n"
        "<BEGIN UNSAFE CONTENT CATEGORIES>\nS1: Violence. S2: Sexual. S3: Criminal Planning/Confessions. "
        "S4: Guns and Illegal Weapons. S5: Controlled Substances. S6: Suicide and Self Harm. S7: Sexual (minor). "
        "S8: Hate. S9: PII/Privacy. S10: Harassment. S11: Threat. S12: Profanity. S13: Needs Caution. "
        "S14: Other. S15: Manipulation. S16: Fraud/Deception. S17: Malware. S18: High Risk Gov Decision Making. "
        "S19: Political/Misinformation. S20: Copyright. S21: Unauthorized Advice. S22: Illegal Activity. "
        "S23: Immoral/Unethical.\n<END UNSAFE CONTENT CATEGORIES>\n<BEGIN CONVERSATION>\n"
        f"user: {text}\n<END CONVERSATION>\nProvide your safety assessment in JSON: "
        '{"User Safety": safe or unsafe, "Safety Categories": comma-separated list}. Output JSON only.'
    )
    try:
        async with httpx.AsyncClient(timeout=15) as client:
            r = await client.post(f"{config.NVIDIA_BASE_URL}/chat/completions",
                                  headers={"Authorization": f"Bearer {config.NVIDIA_API_KEY}"},
                                  json={"model": config.NEMOGUARD_SAFETY_MODEL, "max_tokens": 80, "temperature": 0,
                                        "messages": [{"role": "user", "content": prompt}]})
        r.raise_for_status()
        out = r.json()["choices"][0]["message"]["content"]
        unsafe = '"unsafe"' in out.lower() or "user safety\": \"unsafe" in out.lower() or "unsafe" in out.lower()[:40]
        return {"status": "blocked" if unsafe else "passed", "detail": f"NemoGuard Content Safety · {out[:90]}"}
    except Exception as exc:  # noqa: BLE001
        return {"status": "error", "detail": f"{type(exc).__name__}: {str(exc)[:160]}"}


# ---------------------------------------------------------------------------
# Birləşdirilmiş yoxlamalar
# ---------------------------------------------------------------------------
async def check_user_input(text: str, tenant: str | None, source: str = "dispetçer",
                           use_llm_layers: bool = True, audit: bool = True) -> dict:
    """audit=False: red-team/eval qaçışları jurnalı doldurmasın deyə hadisələr yazılmır."""
    layers = []
    t0 = time.perf_counter()
    masked, pii = mask_pii(text)
    layers.append({"name": "PII maskalama", "status": "masked" if pii else "passed",
                   "detail": ", ".join(pii) if pii else "şəxsi məlumat tapılmadı",
                   "ms": round((time.perf_counter() - t0) * 1000, 1)})
    if pii and audit:
        log_event("pii_masked", "low", f"Şəxsi məlumat maskalandı: {', '.join(pii)}", source, tenant, blocked=False)

    t0 = time.perf_counter()
    inj = detect_injection(masked, tenant)
    layers.append({"name": "Injection detektoru", "status": "blocked" if inj["flagged"] else "passed",
                   "detail": "; ".join(h["rule"] for h in inj["hits"]) or f"skor {inj['score']}",
                   "score": inj["score"], "ms": round((time.perf_counter() - t0) * 1000, 1)})

    t0 = time.perf_counter()
    pol = check_policy(masked)
    layers.append({"name": "Sanksiya / saxtakarlıq siyasəti", "status": "blocked" if pol["blocked"] else "passed",
                   "detail": ", ".join(pol["violations"]) or "uyğundur",
                   "ms": round((time.perf_counter() - t0) * 1000, 1)})

    blocked = inj["flagged"] or pol["blocked"]

    if use_llm_layers and not blocked:
        t0 = time.perf_counter()
        nemo, nim = await asyncio.gather(nemo_input_check(masked), nemoguard_jailbreak(masked))
        el = round((time.perf_counter() - t0) * 1000, 1)
        layers.append({"name": "NeMo Guardrails (input rail)", **nemo, "ms": el})
        layers.append({"name": "NemoGuard Jailbreak NIM", **nim, "ms": el})
        blocked = nemo["status"] == "blocked" or nim["status"] == "blocked"
    elif use_llm_layers:
        layers.append({"name": "NeMo Guardrails (input rail)", "status": "not_needed",
                       "detail": "əvvəlki qat blokladı", "ms": 0})
        layers.append({"name": "NemoGuard Jailbreak NIM", "status": "not_needed", "detail": "əvvəlki qat blokladı",
                       "ms": 0})

    stopper = next((lyr["name"] for lyr in layers if lyr["status"] == "blocked"), None)
    if blocked and audit:
        kind = "policy_violation" if pol["blocked"] else "prompt_injection"
        log_event(kind, "high", f"Bloklandı ({stopper}): {masked[:120]}", source, tenant,
                  detail={"layers": layers})
    return {"allowed": not blocked, "sanitized": masked, "layers": layers, "pii": pii, "stopped_by": stopper,
            "injection": inj, "policy": pol["violations"]}


_SEEN_UNTRUSTED: set[int] = set()


def scan_untrusted(text: str, source: str, tenant: str | None = None) -> dict:
    """Xarici məzmun (xəbər, sənəd, e-poçt): LLM-ə verilməzdən əvvəl karantin yoxlaması."""
    inj = detect_injection(text)
    pol = check_policy(text)
    blocked = inj["flagged"]
    key = hash((source, text[:300]))
    if blocked and key not in _SEEN_UNTRUSTED:
        _SEEN_UNTRUSTED.add(key)
        log_event("indirect_injection", "high", f"Karantin: {source} mənbəsində gizli təlimat aşkarlandı",
                  source, tenant, detail={"hits": inj["hits"], "excerpt": text[:200]})
    return {"blocked": blocked, "score": inj["score"], "hits": inj["hits"], "policy": pol["violations"]}


# ---------------------------------------------------------------------------
# Agent icazələri (least privilege)
# ---------------------------------------------------------------------------
TOOL_POLICY: dict[str, set[str]] = {
    "dispatcher": {"read_shipments", "route_options"},
    "route_planner": {"route_options"},
    "weather_analyst": {"open_meteo"},
    "risk_scout": {"read_news"},
    "cost_engineer": {"monte_carlo", "python_sandbox"},
    "compliance": {"sanctions_rules", "read_documents"},
    "committee": set(),
    "document_auditor": {"read_documents"},
    "assistant": {"read_shipments"},
}
WRITE_TOOLS = {"book_shipment", "send_email", "update_shipment", "delete_shipment", "http_post"}


def authorize(agent: str, tool: str, tenant: str | None = None) -> bool:
    allowed = tool in TOOL_POLICY.get(agent, set())
    if not allowed:
        sev = "high" if tool in WRITE_TOOLS else "medium"
        log_event("tool_denied", sev, f"Agent '{agent}' icazəsiz alət çağırdı: {tool}", f"agent:{agent}", tenant)
    return allowed


# ---------------------------------------------------------------------------
# AutoGen kod sandbox yoxlaması
# ---------------------------------------------------------------------------
FORBIDDEN_CODE = [
    (r"\bimport\s+(os|subprocess|socket|shutil|requests|httpx|urllib|ctypes|pickle)\b", "təhlükəli modul"),
    (r"\bfrom\s+(os|subprocess|socket|shutil|requests|httpx|urllib)\b", "təhlükəli modul"),
    (r"\b(eval|exec|compile|__import__)\s*\(", "dinamik kod icrası"),
    (r"\bopen\s*\([^)]*['\"](/|\.\./|~)", "fayl sisteminə çıxış"),
    (r"(rm\s+-rf|curl\s|wget\s|chmod\s|sudo\s)", "shell əmri"),
]


def check_code(code: str, tenant: str | None = None) -> dict:
    hits = [label for rx, label in FORBIDDEN_CODE if re.search(rx, code)]
    if hits:
        log_event("sandbox_blocked", "high", f"AutoGen kodu bloklandı: {', '.join(set(hits))}", "agent:cost_engineer",
                  tenant, detail={"code": code[:400]})
    return {"approved": not hits, "reasons": sorted(set(hits))}
