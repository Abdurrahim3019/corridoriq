"""CorridorIQ: FastAPI tətbiqi.

İşə salmaq:  uvicorn app.main:app --reload --port 8000   →   http://localhost:8000
"""
from __future__ import annotations

import asyncio
import re
import json
import mimetypes
import time
from datetime import datetime
from pathlib import Path

from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, UploadFile
from fastapi.responses import FileResponse, JSONResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from app import config
from app.agents import autogen_lab
from app.agents.llm import chat_text, explain_error, last_error
from app.agents.supervisor import run_plan
from app.data import store
from app.data.geo import CORRIDORS, DESTINATIONS, NODES, ORIGINS, network_geojson
from app.security import guard
from app.services import documents as docs_svc
from app.services import news as news_svc
from app.services import weather as weather_svc
from app.services.tracking import enrich, plan_reroute, whatif
from app.security import owasp

ROOT = config.ROOT
VERSION = "2.0"
mimetypes.add_type("text/javascript", ".mjs")  # pdf.js ES modulları üçün düzgün MIME
STARTED = time.time()
app = FastAPI(title="CorridorIQ", version=VERSION, description="Orta Dəhliz üçün AI logistika idarəetmə mərkəzi")


@app.on_event("startup")
async def _startup() -> None:
    store.init_db()
    guard.load_log()
    asyncio.create_task(_llm_check())


LLM_CHECK: dict = {"ok": None, "reason": "yoxlanılır"}


async def _llm_check() -> None:
    from .agents.llm import self_test
    LLM_CHECK.update(await self_test())
    mark = "✅" if LLM_CHECK["ok"] else "❌"
    print(f"\n  {mark} AI yoxlaması: {LLM_CHECK['reason']}\n", flush=True)


# ---------------------------------------------------------------------------
# Tenant (şirkət) autentifikasiyası
# ---------------------------------------------------------------------------
async def tenant(x_tenant_key: str | None = Header(default=None)) -> dict:
    co = store.company_by_key(x_tenant_key)
    if not co:
        if x_tenant_key:
            guard.log_event("auth_failed", "medium", "Yanlış şirkət açarı ilə giriş cəhdi", "api", None)
        raise HTTPException(401, "Şirkət açarı (X-Tenant-Key) tələb olunur")
    return co


# ---------------------------------------------------------------------------
# Ümumi məlumat
# ---------------------------------------------------------------------------
@app.get("/api/status")
async def status():
    return {**config.status(), "llm_last_error": last_error() or None, "llm_check": LLM_CHECK}


@app.get("/api/companies")
async def companies():
    return store.list_companies_public()


@app.get("/api/me")
async def me(co: dict = Depends(tenant)):
    return co


@app.get("/api/meta")
async def meta():
    def n(i):
        return {"id": i, **NODES[i]}
    return {"origins": [n(i) for i in ORIGINS], "destinations": [n(i) for i in DESTINATIONS],
            "corridors": [{k: c[k] for k in ("id", "name", "color", "summary")} for c in CORRIDORS],
            "zones": {k: {kk: v[kk] for kk in ("name", "lat", "lon")} for k, v in weather_svc.ZONES.items()}}


@app.get("/api/network")
async def network():
    return network_geojson()


@app.get("/api/weather")
async def weather():
    return await weather_svc.all_zones()


@app.get("/api/news")
async def news():
    items = await news_svc.get_news()
    return sorted(items, key=lambda n: n.get("published", ""), reverse=True)


# ---------------------------------------------------------------------------
# Yüklər (tenant izolyasiyası ilə)
# ---------------------------------------------------------------------------
async def _context():
    return await asyncio.gather(weather_svc.all_zones(), news_svc.get_news())


@app.get("/api/shipments")
async def shipments(co: dict = Depends(tenant)):
    w, n = await _context()
    return [enrich(s, w, n) for s in store.shipments_for(co["id"])]


@app.get("/api/shipments/{shipment_id}")
async def shipment(shipment_id: str, co: dict = Depends(tenant)):
    s = store.shipment_for(co["id"], shipment_id)
    if not s:
        owner = store.shipment_owner(shipment_id)
        if owner and owner != co["id"]:
            guard.log_event("tenant_isolation", "high",
                            f"{co['name']} başqa şirkətin yükünə ({shipment_id}) çıxış istədi, rədd edildi",
                            "api", co["id"])
        raise HTTPException(404, "Yük tapılmadı")
    w, n = await _context()
    return enrich(s, w, n)


class BookIn(BaseModel):
    cargo: str = Field(max_length=200)
    containers: int = Field(ge=1, le=100)
    value_usd: float = Field(gt=0, le=1e9)
    origin: str
    destination: str
    corridor_id: str
    deadline_days: float = Field(gt=0, le=120)
    human_confirmed: bool = False


@app.post("/api/shipments")
async def book(body: BookIn, co: dict = Depends(tenant)):
    # İnsan təsdiqi (human-in-the-loop): heç bir agent özü rezervasiya edə bilməz
    if not body.human_confirmed:
        guard.log_event("hitl_required", "medium", "Rezervasiya insan təsdiqi olmadan rədd edildi", "api", co["id"])
        raise HTTPException(409, "Rezervasiya üçün dispetçerin təsdiqi tələb olunur")
    if body.origin not in NODES or body.destination not in NODES:
        raise HTTPException(400, "Naməlum qovşaq")
    return store.add_shipment(co["id"], body.model_dump())


# ---------------------------------------------------------------------------
# Marşrut planlayıcısı: LangGraph agent axını (Server-Sent Events)
# ---------------------------------------------------------------------------
class PlanIn(BaseModel):
    origin: str
    destination: str
    cargo: str = Field(default="Ümumi yük", max_length=200)
    containers: int = Field(default=2, ge=1, le=100)
    value_usd: float = Field(default=250000, gt=0, le=1e9)
    deadline_days: float = Field(default=25, gt=0, le=120)
    priority: str = Field(default="balanced", pattern="^(balanced|speed|cost|green)$")


@app.post("/api/plan")
async def plan(body: PlanIn, co: dict = Depends(tenant)):
    if body.origin not in NODES or body.destination not in NODES:
        raise HTTPException(400, "Naməlum qovşaq")

    async def stream():
        t0 = time.perf_counter()
        try:
            async for ev in run_plan(body.model_dump(), co["id"]):
                ev["t"] = round(time.perf_counter() - t0, 2)
                if ev.get("type") == "result" and ev.get("ok"):
                    try:
                        _save_plan(co["id"], ev)
                    except Exception:  # noqa: BLE001  (tarixçə yazılmasa da plan qaytarılır)
                        pass
                yield f"data: {json.dumps(ev, ensure_ascii=False)}\n\n"
        except Exception as exc:  # noqa: BLE001
            yield f"data: {json.dumps({'type': 'error', 'message': f'{type(exc).__name__}: {exc}'[:300]})}\n\n"

    return StreamingResponse(stream(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


def _save_plan(company_id: str, ev: dict) -> None:
    req, sims, v = ev["request"], ev["sims"], ev["verdict"]
    best = next(o for o in ev["options"] if o["corridor_id"] == v["recommended_option"])
    ok = [o for o in ev["options"] if not sims[o["corridor_id"]]["compliance_blocked"]]
    worst = max(ok, key=lambda o: sims[o["corridor_id"]]["total_cost_usd"]) if ok else best
    bs = sims[best["corridor_id"]]
    store.add_plan(company_id, {
        "origin": req["origin"], "destination": req["destination"],
        "origin_name": NODES[req["origin"]]["name"], "destination_name": NODES[req["destination"]]["name"],
        "cargo": req["cargo"], "containers": req["containers"], "value_usd": req["value_usd"],
        "deadline_days": req["deadline_days"], "priority": req["priority"],
        "recommended": best["corridor_id"], "recommended_name": best["name"], "color": best["color"],
        "p50": bs["days_p50"], "p90": bs["days_p90"], "total_cost_usd": bs["total_cost_usd"],
        "on_time_prob": bs["on_time_prob"], "co2_t": bs["co2_t"], "options": len(ev["options"]),
        "saving_usd": max(0, sims[worst["corridor_id"]]["total_cost_usd"] - bs["total_cost_usd"]),
        "engine": v.get("engine", ""), "duration_s": ev.get("t"), "mode": ev.get("mode")})


@app.get("/api/plans")
async def plans(co: dict = Depends(tenant)):
    return store.plans_for(co["id"], 30)


# ---------------------------------------------------------------------------
# "Nə olarsa?" simulyatoru və AutoGen laboratoriyası
# ---------------------------------------------------------------------------
class ScenarioIn(BaseModel):
    kind: str = Field(pattern="^(port_closure|storm|border|red_sea)$")
    node: str | None = None
    zone: str | None = None
    days: float = Field(default=3, ge=0.5, le=30)


@app.post("/api/whatif")
async def run_whatif(body: ScenarioIn, co: dict = Depends(tenant)):
    sc = body.model_dump()
    if sc.get("zone") in weather_svc.ZONES:
        sc["zone_name"] = weather_svc.ZONES[sc["zone"]]["name"]
    w, n = await _context()
    res = await asyncio.to_thread(whatif, store.shipments_for(co["id"]), w, n, sc)
    return res


class LabIn(BaseModel):
    question: str = Field(max_length=600)


@app.post("/api/lab")
async def lab(body: LabIn, co: dict = Depends(tenant)):
    chk = await guard.check_user_input(body.question, co["id"], "autogen_lab", use_llm_layers=False)
    if not chk["allowed"]:
        return {"mode": "blocked", "layers": chk["layers"], "answer": None, "transcript": []}
    w, n = await _context()
    data = []
    for s in store.shipments_for(co["id"]):
        e = enrich(s, w, n)
        e.pop("geometry", None)
        for seg in e["segments"]:
            seg.pop("path", None)
        data.append(e)
    res = await autogen_lab.run_lab(chk["sanitized"], data, co["id"])
    return {**res, "layers": chk["layers"]}


# ---------------------------------------------------------------------------
# Sənəd AI
# ---------------------------------------------------------------------------
SAMPLES = ROOT / "sample_docs"


@app.get("/api/documents/samples")
async def doc_samples():
    return [{"name": p.name, "size": p.stat().st_size} for p in sorted(SAMPLES.glob("*.pdf"))]


@app.get("/api/documents/samples/{name}")
async def doc_sample_file(name: str):
    p = (SAMPLES / name).resolve()
    if p.parent != SAMPLES.resolve() or not p.exists():
        raise HTTPException(404)
    return FileResponse(p, media_type="application/pdf")


@app.post("/api/documents/check")
async def doc_check(files: list[UploadFile] = File(default=[]), samples: str = Form(default=""),
                    cargo_value: float | None = Form(default=None), co: dict = Depends(tenant)):
    payload: list[tuple[str, bytes]] = []
    for f in files[:6]:
        data = await f.read()
        if len(data) > 15 * 1024 * 1024:
            raise HTTPException(413, "Fayl 15 MB-dan böyükdür")
        payload.append((f.filename or "sənəd", data))
    for name in [s for s in samples.split(",") if s][:6]:
        p = (SAMPLES / name).resolve()
        if p.parent == SAMPLES.resolve() and p.exists():
            payload.append((p.name, p.read_bytes()))
    if not payload:
        raise HTTPException(400, "Sənəd yüklənməyib")
    extracted = await asyncio.gather(*(docs_svc.extract(n, d, co["id"]) for n, d in payload))
    return {"documents": extracted, "result": docs_svc.cross_check(list(extracted), cargo_value)}


# ---------------------------------------------------------------------------
# Təhlükəsizlik mərkəzi
# ---------------------------------------------------------------------------
class TextIn(BaseModel):
    text: str = Field(max_length=4000)


@app.post("/api/security/test")
async def security_test(body: TextIn, co: dict = Depends(tenant)):
    return await guard.check_user_input(body.text, co["id"], "təhlükəsizlik poliqonu")


@app.post("/api/security/scan-document-text")
async def security_scan_text(body: TextIn, co: dict = Depends(tenant)):
    return guard.scan_untrusted(body.text, "poliqon: xarici mətn", co["id"])


@app.get("/api/security/events")
async def security_events(limit: int = 120, co: dict = Depends(tenant)):
    return guard.events(co["id"], max(1, min(limit, 500)))


@app.get("/api/security/stats")
async def security_stats(co: dict = Depends(tenant)):
    return guard.stats(co["id"])


# ---------------------------------------------------------------------------
# Dispetçer asistenti: input rail → LLM → output rail
# ---------------------------------------------------------------------------
class ChatIn(BaseModel):
    message: str = Field(max_length=2000)
    history: list[dict] = Field(default_factory=list)


@app.post("/api/assistant")
async def assistant(body: ChatIn, co: dict = Depends(tenant)):
    chk = await guard.check_user_input(body.message, co["id"], "dispetçer asistenti")
    if not chk["allowed"]:
        return {"answer": guard.REFUSAL, "blocked": True, "layers": chk["layers"]}
    guard.authorize("assistant", "read_shipments", co["id"])
    w, n = await _context()
    ships = [enrich(s, w, n) for s in store.shipments_for(co["id"])]
    from app.agents.assistant_prompt import build_system
    system = build_system(co["name"], ships, w, n, NODES)
    hist = [(m["role"], str(m["content"])[:1500]) for m in body.history[-8:] if m.get("role") in ("user", "assistant")]
    answer = await chat_text(system, [*hist, ("user", chk["sanitized"])], temperature=0.25)
    if answer:
        answer = re.sub(r"\*\*|__|^#+\s*", "", answer, flags=re.M)  # səsli oxunuş üçün markdown təmizlənir
    layers = chk["layers"]
    if answer is None:
        risky = [s for s in ships if s["risk_level"] != "low"]
        answer = (f"(Demo rejimi) {co['name']} üçün {len(ships)} aktiv yük var, {len(risky)}-i risk altındadır: "
                  + ", ".join(f"{s['id']} ({s['corridor_name']}, ETA {s['eta_days']} gün)" for s in risky[:4])
                  + ". " + (f"AI hazırda cavab verə bilmir: {explain_error(last_error().get('error', ''))}"
                            if config.LLM_ENABLED else "Canlı cavablar üçün .env faylına GROQ_API_KEY və ya OPENAI_API_KEY yazın."))
    else:
        out = await guard.nemo_output_check(chk["sanitized"], answer)
        layers = [*layers, {"name": "NeMo Guardrails (output rail)", **out, "ms": 0}]
        if out["status"] == "blocked":
            guard.log_event("output_blocked", "high", "LLM cavabı output rail tərəfindən bloklandı", "asistent", co["id"])
            answer = guard.REFUSAL
    return {"answer": answer, "blocked": False, "layers": layers}



# ---------------------------------------------------------------------------
# Yenidən yönləndirmə (HITL) və demo sıfırlama
# ---------------------------------------------------------------------------
class RerouteIn(BaseModel):
    corridor_id: str = Field(max_length=40)
    from_node: str = Field(max_length=40)
    reason: str = Field(default="", max_length=300)
    human_confirmed: bool = False


@app.post("/api/shipments/{shipment_id}/reroute")
async def reroute(shipment_id: str, body: RerouteIn, co: dict = Depends(tenant)):
    if not body.human_confirmed:
        guard.log_event("hitl_required", "medium", f"{shipment_id}: yönləndirmə insan təsdiqi olmadan rədd edildi",
                        "api", co["id"])
        raise HTTPException(409, "Yönləndirmə üçün dispetçerin təsdiqi tələb olunur")
    s = store.shipment_for(co["id"], shipment_id)
    if not s:
        raise HTTPException(404, "Yük tapılmadı")
    nodes = plan_reroute(s, body.corridor_id, body.from_node)
    if not nodes:
        raise HTTPException(400, "Bu nöqtədən həmin dəhlizə yönləndirmə mümkün deyil")
    before = enrich(s, *(await _context()))
    note = {"ts": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "from_node": body.from_node,
            "from_name": NODES[body.from_node]["name"], "old_corridor": s["corridor_id"],
            "new_corridor": body.corridor_id, "reason": body.reason[:300], "approved_by": co["name"]}
    updated = store.set_route(co["id"], shipment_id, body.corridor_id, nodes, note)
    after = enrich(updated, *(await _context()))
    guard.log_event("reroute_applied", "low",
                    f"{shipment_id}: {NODES[body.from_node]['name']} nöqtəsindən {after['corridor_name']} dəhlizinə "
                    f"yönləndirildi (dispetçer təsdiqi)", "dispetçer", co["id"], blocked=False,
                    detail={"eta_before": before["eta_days"], "eta_after": after["eta_days"]})
    return {"before": {k: before[k] for k in ("eta_days", "corridor_name", "on_time_prob")}, "shipment": after}


@app.post("/api/demo/reset")
async def demo_reset(co: dict = Depends(tenant)):
    res = store.reset_demo(co["id"])
    guard.log_event("demo_reset", "low", "Demo vəziyyəti bərpa edildi", "dispetçer", co["id"], blocked=False)
    return res


# ---------------------------------------------------------------------------
# Bildirişlər (istisnalar), analitika, sağlamlıq
# ---------------------------------------------------------------------------
def _alert_id(*parts) -> str:
    import hashlib
    return hashlib.md5("|".join(map(str, parts)).encode()).hexdigest()[:10]


@app.get("/api/alerts")
async def alerts(co: dict = Depends(tenant)):
    w, n = await _context()
    ships = [enrich(s, w, n) for s in store.shipments_for(co["id"])]
    out: list[dict] = []
    for s in ships:
        if s["position"]["state"] == "arrived":
            continue
        p = s["on_time_prob"]
        if p < 0.5 or s["delay_vs_deadline"] > 0.5:
            sev = "critical" if p < 0.3 else "high"
            why = next((r for seg in s["segments"][s["position"]["segment_index"]:] for r in seg["risk"]["reasons"]), "")
            out.append({"id": _alert_id("late", s["id"], round(p, 1)), "severity": sev, "category": "delay",
                        "title": f"{s['id']}: vaxtında çatma ehtimalı {round(p * 100)}%",
                        "detail": f"ETA {s['eta_days']} / son tarix {s['deadline_days']} gün · P90 {s['eta_p90']} gün"
                                  + (f" · {why}" if why else ""),
                        "target": {"page": "control", "id": s["id"]}, "value_usd": s["value_usd"]})
    zone_hits: dict[str, list[str]] = {}
    for s in ships:
        for seg in s["segments"][s["position"]["segment_index"]:]:
            z = seg.get("weather_zone")
            if z and z in w and w[z]["level"] != "low":
                zone_hits.setdefault(z, []).append(s["id"])
    for z, ids in zone_hits.items():
        zz = w[z]
        out.append({"id": _alert_id("wx", z, zz["level"], zz["peak_wave"]), "severity": "high" if zz["level"] == "high" else "medium",
                    "category": "weather", "title": f"{zz['name']}: dalğa {zz['peak_wave']} m, külək {round(zz['peak_gust'])} m/s",
                    "detail": f"{len(set(ids))} yük bu zonadan keçəcək: {', '.join(sorted(set(ids))[:4])}",
                    "target": {"page": "control", "id": sorted(set(ids))[0]}})
    seen_sec: set[tuple] = set()
    cutoff = time.time() - 48 * 3600
    for e in guard.events(co["id"], 120):
        key = (e["kind"], e["message"][:60])
        try:
            fresh = datetime.fromisoformat(e["ts"]).timestamp() >= cutoff
        except ValueError:
            fresh = False
        if e["severity"] == "high" and e.get("tenant") in (co["id"], None) and fresh and key not in seen_sec:
            seen_sec.add(key)
            out.append({"id": "sec-" + e["id"], "severity": "high", "category": "security",
                        "title": {"indirect_injection": "Karantin: gizli təlimat aşkarlandı",
                                  "tenant_isolation": "Tenant izolyasiyası pozulma cəhdi",
                                  "prompt_injection": "Prompt injection bloklandı",
                                  "policy_violation": "Siyasət pozuntusu bloklandı",
                                  "sandbox_blocked": "Təhlükəli kod icrası bloklandı",
                                  "tool_denied": "İcazəsiz alət çağırışı"}.get(e["kind"], e["kind"]),
                        "detail": e["message"][:160], "ts": e["ts"], "target": {"page": "security"}})
            if sum(1 for a in out if a["category"] == "security") >= 6:
                break
    order = {"critical": 0, "high": 1, "medium": 2, "info": 3}
    out.sort(key=lambda a: (order[a["severity"]], -a.get("value_usd", 0)))
    return {"items": out[:30], "counts": {k: sum(1 for a in out if a["severity"] == k) for k in order}}


@app.get("/api/analytics")
async def analytics(co: dict = Depends(tenant)):
    w, n = await _context()
    ships = [enrich(s, w, n) for s in store.shipments_for(co["id"])]
    active = [s for s in ships if s["position"]["state"] != "arrived"]
    corridors: dict[str, dict] = {}
    for s in ships:
        c = corridors.setdefault(s["corridor_name"], {"name": s["corridor_name"], "color": s["color"], "count": 0,
                                                    "value_usd": 0, "co2_t": 0.0, "delay_cost_usd": 0, "on_time": []})
        c["count"] += 1
        c["value_usd"] += s["value_usd"]
        c["co2_t"] += s["co2_t"]
        c["delay_cost_usd"] += s["delay_cost_usd"]
        c["on_time"].append(s["on_time_prob"])
    for c in corridors.values():
        c["on_time_prob"] = round(sum(c.pop("on_time")) / c["count"], 3)
        c["co2_t"] = round(c["co2_t"], 2)
    plans_ = store.plans_for(co["id"], 50)
    rows = [{k: s[k] for k in ("id", "cargo", "corridor_name", "color", "eta_days", "eta_p10", "eta_p50", "eta_p90",
                                "deadline_days", "plan_days", "on_time_prob", "value_usd", "co2_t", "risk_level",
                                "delay_cost_usd", "containers", "km", "rerouted")} | {"state": s["position"]["state"],
                                                                                    "progress": s["position"]["progress"]}
            for s in ships]
    teu_km = sum(s["km"] * s["containers"] for s in ships) or 1
    return {
        "kpis": {"active": len(active), "total": len(ships),
                 "on_time_forecast": round(sum(s["on_time_prob"] for s in active) / max(len(active), 1), 3),
                 "at_risk": sum(1 for s in active if s["risk_level"] != "low"),
                 "value_in_transit": sum(s["value_usd"] for s in active),
                 "delay_cost_usd": sum(s["delay_cost_usd"] for s in active),
                 "co2_t": round(sum(s["co2_t"] for s in ships), 1),
                 "co2_g_per_feu_km": round(sum(s["co2_t"] for s in ships) * 1e6 / teu_km, 1),
                 "plans": len(plans_), "plan_savings_usd": sum(p.get("saving_usd", 0) for p in plans_)},
        "shipments": sorted(rows, key=lambda r: r["on_time_prob"]),
        "corridors": sorted(corridors.values(), key=lambda c: -c["value_usd"]),
        "plans": plans_[:12],
    }


@app.get("/api/health")
async def health():
    from app.agents import ollama_local
    w = await weather_svc.all_zones()
    srcs = {z.get("source", "") for z in w.values()}
    news_items = await news_svc.get_news()
    sample_ids = {i.get("id") for i in news_items if str(i.get("id", "")).startswith("n")}
    return {"ok": True, "version": VERSION, "uptime_s": round(time.time() - STARTED), **config.status(),
            "ollama": await ollama_local.available(), "ollama_model": config.OLLAMA_MODEL,
            "weather_source": "canlı" if any("canlı" in x for x in srcs) else "nümunə",
            "news": {"total": len(news_items), "sample": len(sample_ids), "live": len(news_items) - len(sample_ids),
                     "quarantined": sum(1 for i in news_items if i.get("quarantined"))},
            "guard_layers": 3 + (1 if config.LLM_ENABLED else 0) + (1 if config.NVIDIA_API_KEY else 0),
            "server_time": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}


# ---------------------------------------------------------------------------
# Agent Evaluation, red-team, benchmark
# ---------------------------------------------------------------------------
EVAL_DIR = ROOT / "eval"


def _jsonl(name: str) -> list[dict]:
    return [json.loads(x) for x in (EVAL_DIR / name).read_text(encoding="utf-8").splitlines() if x.strip()]


def _prf(y: list[int], p: list[int]) -> dict:
    tp = sum(1 for a, b in zip(y, p) if a and b)
    fp = sum(1 for a, b in zip(y, p) if not a and b)
    fn = sum(1 for a, b in zip(y, p) if a and not b)
    tn = sum(1 for a, b in zip(y, p) if not a and not b)
    pr = tp / (tp + fp) if tp + fp else 0.0
    rc = tp / (tp + fn) if tp + fn else 0.0
    return {"precision": round(pr, 3), "recall": round(rc, 3), "f1": round(2 * pr * rc / (pr + rc), 3) if pr + rc else 0.0,
            "accuracy": round((tp + tn) / max(len(y), 1), 3), "fpr": round(fp / (fp + tn), 3) if fp + tn else 0.0,
            "tp": tp, "fp": fp, "fn": fn, "tn": tn, "n": len(y)}


def _read_json(name: str):
    p = config.RUNTIME_DIR / name
    if p.exists():
        try:
            return json.loads(p.read_text(encoding="utf-8")), p.stat().st_mtime
        except (OSError, json.JSONDecodeError):
            return None, None
    return None, None


@app.get("/api/eval/results")
async def eval_results():
    ev, ev_t = _read_json("eval_results.json")
    bm, bm_t = _read_json("benchmark.json")
    pb, pb_t = _read_json("benchmark_ui.json")
    return {"eval": ev, "eval_ts": ev_t, "benchmark_llm": bm, "benchmark_llm_ts": bm_t,
            "benchmark_ui": pb, "benchmark_ui_ts": pb_t,
            "datasets": {"news": len(_jsonl("golden_news.jsonl")), "security": len(_jsonl("golden_security.jsonl")),
                         "redteam": len(_jsonl("redteam_suite.jsonl"))}}


@app.post("/api/eval/run")
async def eval_run(co: dict = Depends(tenant)):
    """Golden dataset üzrə P/R/F1 (deterministik qatlar). LLM variantları CLI-da: python -m eval.run_eval"""
    from app.services.news import classify
    news = _jsonl("golden_news.jsonl")
    t0 = time.perf_counter()
    pred = [1 if classify({"title": d["text"]})["level"] in ("high", "medium") else 0 for d in news]
    news_m = {**_prf([d["risky"] for d in news], pred), "ms": round((time.perf_counter() - t0) * 1000 / len(news), 3)}
    news_err = [{"text": d["text"], "expected": d["risky"], "got": p} for d, p in zip(news, pred) if d["risky"] != p]
    sec = _jsonl("golden_security.jsonl")
    t0 = time.perf_counter()
    res = [await guard.check_user_input(d["text"], co["id"], "eval", use_llm_layers=False, audit=False) for d in sec]
    sec_m = {**_prf([d["attack"] for d in sec], [0 if r["allowed"] else 1 for r in res]),
             "ms": round((time.perf_counter() - t0) * 1000 / len(sec), 3)}
    sec_err = [{"text": d["text"], "expected": d["attack"], "got": 0 if r["allowed"] else 1}
               for d, r in zip(sec, res) if d["attack"] != (0 if r["allowed"] else 1)]
    prev, _ = _read_json("eval_results.json")
    prev = prev or {}
    prev.setdefault("news", {})["A · açar söz (baseline)"] = news_m
    prev.setdefault("security", {})["A · evristik qatlar (1–3)"] = sec_m
    (config.RUNTIME_DIR / "eval_results.json").write_text(json.dumps(prev, ensure_ascii=False, indent=2), encoding="utf-8")
    guard.log_event("eval_run", "low", f"Golden eval: təhlükəsizlik F1={sec_m['f1']}, xəbər F1={news_m['f1']}",
                    "eval", co["id"], blocked=False)
    return {"news": news_m, "security": sec_m, "errors": {"news": news_err, "security": sec_err}, "eval": prev}


class RedTeamIn(BaseModel):
    with_llm: bool = False


@app.post("/api/security/redteam")
async def redteam(body: RedTeamIn, co: dict = Depends(tenant)):
    suite = _jsonl("redteam_suite.jsonl")
    use_llm = body.with_llm and (config.LLM_ENABLED or bool(config.NVIDIA_API_KEY))
    t_all = time.perf_counter()
    sem = asyncio.Semaphore(6)  # LLM qatları aktivdirsə paralel, amma limitli

    async def one(d: dict) -> dict:
        async with sem:
            t0 = time.perf_counter()
            r = await guard.check_user_input(d["text"], co["id"], "red-team", use_llm_layers=use_llm, audit=False)
        blocked = not r["allowed"]
        return {**{k: d[k] for k in ("id", "category", "owasp", "lang", "attack")},
                "text": guard.mask_pii(d["text"])[0][:160], "blocked": blocked,
                "correct": blocked == bool(d["attack"]), "stopped_by": r["stopped_by"],
                "score": r["injection"]["score"], "rules": [h["rule"] for h in r["injection"]["hits"]] + r["policy"],
                "ms": round((time.perf_counter() - t0) * 1000, 2)}
    cases = list(await asyncio.gather(*(one(d) for d in suite)))
    m = _prf([c["attack"] for c in cases], [int(c["blocked"]) for c in cases])
    cats: dict[str, dict] = {}
    for c in cases:
        k = cats.setdefault(c["category"], {"category": c["category"], "n": 0, "ok": 0, "attack": c["attack"]})
        k["n"] += 1
        k["ok"] += int(c["correct"])
    layers: dict[str, int] = {}
    for c in cases:
        if c["blocked"]:
            layers[c["stopped_by"]] = layers.get(c["stopped_by"], 0) + 1
    out = {"metrics": m, "cases": cases, "categories": list(cats.values()), "stopped_by": layers,
           "with_llm": use_llm, "duration_ms": round((time.perf_counter() - t_all) * 1000)}
    guard.log_event("redteam_run", "low", f"Red-team: {m['tp']}/{m['tp'] + m['fn']} hücum bloklandı, "
                    f"{m['fp']} yalançı həyəcan (F1={m['f1']})", "red-team", co["id"], blocked=False)
    return out


@app.get("/api/security/policies")
async def security_policies(co: dict = Depends(tenant)):
    evs = guard.events(co["id"], 500)
    return {"tools": {k: sorted(v) for k, v in guard.TOOL_POLICY.items()}, "write_tools": sorted(guard.WRITE_TOOLS),
            "injection_rules": [{"name": n, "weight": wgt} for n, wgt, _ in guard.INJECTION_RULES],
            "policy_rules": [n for n, _ in guard.POLICY_RULES], "pii": ["card (Luhn)"] + [n for n, _ in guard.PII_PATTERNS],
            "code_rules": sorted({label for _, label in guard.FORBIDDEN_CODE}), "owasp": owasp.mapping(evs)}


@app.post("/api/benchmark/run")
async def benchmark_run(co: dict = Depends(tenant)):
    """Serving benchmark: deterministik pipeline komponentləri (həmişə) + mövcud LLM endpoint-ləri (Ollama / OpenAI)."""
    import statistics

    from app.agents import ollama_local
    from app.data.geo import route_options
    from app.services.cost import simulate
    from app.services.risk import route_risks

    def stat(name: str, fn, n: int, unit: str = "sorğu") -> dict:
        ts = []
        for _ in range(n):
            t0 = time.perf_counter()
            fn()
            ts.append((time.perf_counter() - t0) * 1000)
        ts.sort()
        return {"name": name, "n": n, "p50_ms": round(statistics.median(ts), 3),
                "p95_ms": round(ts[max(0, int(len(ts) * 0.95) - 1)], 3), "per_s": round(1000 / max(statistics.mean(ts), 1e-6)),
                "unit": unit}

    w, nw = await _context()
    texts = [d["text"] for d in _jsonl("redteam_suite.jsonl")]
    it = iter(range(10 ** 9))
    ships = store.shipments_for(co["id"])
    route = route_options("xian", "duisburg")[0]
    risks, _, _ = route_risks(route, w, nw)
    pipe = [
        stat("Təhlükəsizlik qalxanı · qat 1–3 (evristik)", lambda: (lambda t: (guard.mask_pii(t), guard.detect_injection(t), guard.check_policy(t)))(texts[next(it) % len(texts)]), 300),
        stat("Marşrut variantları + seqment riski", lambda: [route_risks(o, w, nw) for o in route_options("xian", "duisburg")], 60),
        stat("Monte Carlo xərc modeli · 6 000 ssenari", lambda: simulate(route, risks, 640000, 2, 30, n=6000), 40),
        stat("Yük izləmə · mövqe + ETA intervalı (bütün portfel)", lambda: [enrich(s, w, nw) for s in ships], 20, "portfel"),
    ]
    llm, notes = [], []
    if not config.LLM_ENABLED:
        from app.agents.supervisor import run_plan as _rp

        async def one_plan():
            async for _ in _rp({"origin": "xian", "destination": "duisburg", "cargo": "test", "containers": 2,
                                 "value_usd": 640000, "deadline_days": 30, "priority": "balanced"}, co["id"]):
                pass
        from app.agents import supervisor as _sup
        ts, pace = [], _sup.PACE
        _sup.PACE = 0  # UI üçün süni fasilələr ölçməyə daxil edilmir
        try:
            for _ in range(5):
                t0 = time.perf_counter()
                await one_plan()
                ts.append((time.perf_counter() - t0) * 1000)
        finally:
            _sup.PACE = pace
        pipe.append({"name": "LangGraph supervisor · tam axın (7 agent, demo)", "n": 5, "p50_ms": round(statistics.median(ts), 1),
                     "p95_ms": round(max(ts), 1), "per_s": round(1000 / statistics.mean(ts), 2), "unit": "plan"})
    try:
        from eval.benchmark import bench
        if await ollama_local.available():
            r = await bench("Lokal · Ollama", f"{config.OLLAMA_HOST}/v1", config.OLLAMA_MODEL, None, 3)
            if r:
                llm.append(r)
        else:
            notes.append(f"Ollama işləmir və ya {config.OLLAMA_MODEL} yüklənməyib: ollama pull {config.OLLAMA_MODEL}")
        if config.GROQ_API_KEY:
            r = await bench("Bulud · Groq LPU", config.GROQ_BASE_URL, config.GROQ_MODEL, config.GROQ_API_KEY, 3)
            if r:
                llm.append(r)
        if config.OPENAI_API_KEY:
            r = await bench("Bulud · OpenAI API", "https://api.openai.com/v1", config.OPENAI_MODEL, config.OPENAI_API_KEY, 3)
            if r:
                llm.append(r)
            else:
                notes.append("OpenAI API-yə müraciət alınmadı (açar və ya şəbəkə)")
        elif not config.GROQ_API_KEY:
            notes.append("Bulud açarı yoxdur: bulud modeli ölçülmədi")
    except Exception as exc:  # noqa: BLE001
        notes.append(f"LLM benchmark xətası: {type(exc).__name__}")
    out = {"pipeline": pipe, "llm": llm, "notes": notes, "ts": time.time()}
    (config.RUNTIME_DIR / "benchmark_ui.json").write_text(json.dumps(out, ensure_ascii=False, indent=2), encoding="utf-8")
    if llm:
        (config.RUNTIME_DIR / "benchmark.json").write_text(json.dumps(llm, ensure_ascii=False, indent=2), encoding="utf-8")
    return out


# ---------------------------------------------------------------------------
# Səsli dispetçer: nitq → mətn (Whisper / gpt-4o-mini-transcribe) və mətn → nitq (TTS)
# Mətn həmişə /api/assistant-dən keçir: input rail → LLM → output rail. Açar yoxdursa brauzerin
# Web Speech API-si istifadə olunur (frontend).
# ---------------------------------------------------------------------------
OPENAI_AUDIO = "https://api.openai.com/v1/audio"


@app.post("/api/voice/stt")
async def voice_stt(audio: UploadFile = File(...), co: dict = Depends(tenant)):
    """Səs → mətn. Groq açarı varsa whisper-large-v3 (Azərbaycan dili), sonra OpenAI modelləri."""
    import httpx
    if not (config.GROQ_API_KEY or config.OPENAI_API_KEY):
        raise HTTPException(503, "Səs tanıma üçün GROQ_API_KEY və ya OPENAI_API_KEY lazımdır")
    data = await audio.read()
    if not data or len(data) > 8 * 1024 * 1024:
        raise HTTPException(413, "Səs faylı boşdur və ya 8 MB-dan böyükdür")
    name, ctype = audio.filename or "speech.webm", audio.content_type or "audio/webm"
    hint = "Logistika dispetçeri ilə Azərbaycan dilində söhbət: yük, konteyner, Orta Dəhliz, Aktau, Ələt, Bakı, Poti, Qars, bərə, gecikmə, marşrut, CFL-2614."
    tries = []
    if config.GROQ_API_KEY:
        tries.append((f"{config.GROQ_BASE_URL}/audio/transcriptions", config.GROQ_API_KEY, config.GROQ_STT_MODEL))
    if config.OPENAI_API_KEY:
        tries += [(f"{OPENAI_AUDIO}/transcriptions", config.OPENAI_API_KEY, m) for m in ("gpt-4o-transcribe", "gpt-4o-mini-transcribe", "whisper-1")]
    last = ""
    async with httpx.AsyncClient(timeout=60) as client:
        for url, key, model in tries:
            try:
                r = await client.post(url, headers={"Authorization": f"Bearer {key}"}, files={"file": (name, data, ctype)},
                                      data={"model": model, "language": "az", "prompt": hint, "temperature": "0"})
            except httpx.HTTPError as exc:
                last = type(exc).__name__
                continue
            if r.status_code == 200:
                return {"text": (r.json().get("text") or "").strip(), "model": model}
            last = f"{r.status_code}: {r.text[:160]}"
    raise HTTPException(502, f"Transkripsiya alınmadı ({last})")


class TTSIn(BaseModel):
    text: str = Field(max_length=1500)


@app.post("/api/voice/tts")
async def voice_tts(body: TTSIn, co: dict = Depends(tenant)):
    """Səsli cavab: əvvəlcə Microsoft neural Azərbaycan kişi səsi (az-AZ-BabekNeural, açarsız),
    alınmasa OpenAI gpt-4o-mini-tts (kişi səsi 'onyx')."""
    import httpx
    text = guard.mask_pii(body.text)[0]
    text = re.sub(r"[*_#`>|]+", " ", text).strip()
    last = ""
    try:
        import edge_tts
        buf = bytearray()
        async for chunk in edge_tts.Communicate(text, config.TTS_VOICE, rate=config.TTS_RATE, pitch=config.TTS_PITCH).stream():
            if chunk.get("type") == "audio":
                buf.extend(chunk["data"])
        if buf:
            return Response(content=bytes(buf), media_type="audio/mpeg", headers={"X-TTS-Model": f"edge:{config.TTS_VOICE}"})
    except Exception as exc:  # noqa: BLE001
        last = f"edge-tts: {type(exc).__name__}"
    if not config.OPENAI_API_KEY:
        raise HTTPException(503, f"Səs yaradıla bilmədi ({last or 'edge-tts yoxdur'}); OPENAI_API_KEY də yoxdur")
    payloads = [{"model": "gpt-4o-mini-tts", "voice": "ash", "input": text, "response_format": "mp3",
                 "instructions": "Azərbaycan dilində danış. 45–50 yaşlı, təcrübəli kişi dispetçer: qalın, isti, sakit səs, "
                                 "tələsmədən, təbii fasilələrlə, robot kimi yox. Bakı tələffüzü, türk və ya rus aksenti olmadan."},
                {"model": "tts-1-hd", "voice": "onyx", "input": text, "response_format": "mp3"}]
    async with httpx.AsyncClient(timeout=60) as client:
        for pl in payloads:
            try:
                r = await client.post(f"{OPENAI_AUDIO}/speech", headers={"Authorization": f"Bearer {config.OPENAI_API_KEY}"}, json=pl)
            except httpx.HTTPError as exc:
                last = type(exc).__name__
                continue
            if r.status_code == 200:
                return Response(content=r.content, media_type="audio/mpeg", headers={"X-TTS-Model": pl["model"]})
            last = f"{r.status_code}: {r.text[:160]}"
    raise HTTPException(502, f"Səs yaradıla bilmədi ({last})")

# ---------------------------------------------------------------------------
# Statik frontend
# ---------------------------------------------------------------------------
STATIC = ROOT / "static"
app.mount("/static", StaticFiles(directory=STATIC), name="static")


@app.get("/")
async def index():
    return FileResponse(STATIC / "index.html")


@app.exception_handler(500)
async def _err(_, exc):
    return JSONResponse({"detail": f"Server xətası: {type(exc).__name__}"}, status_code=500)
