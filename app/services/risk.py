"""Seqment səviyyəsində dinamik risk: hava + xəbərlər + ssenari."""
from __future__ import annotations

from app.data.geo import NODES, RouteOption, Segment
from app.services.cost import SegmentRisk
from app.services.news import risk_for_tags

LEVEL_RANK = {"low": 0, "medium": 1, "high": 2}

# Hər teq üçün xəbər riskinin təsiri (gün, ehtimal)
NEWS_IMPACT = {"high": (1.0, 0.14, 2.2), "medium": (0.3, 0.05, 1.0)}


def node_tags(node_id: str) -> set[str]:
    """Qovşağa aid teqlər (liman xəbərləri üçün)."""
    return {"alat": {"port_alat"}, "aktau": {"port_aktau"}, "poti": {"black_sea"}, "rotterdam": {"atlantic"},
            "khorgos": {"border_kz"}, "turkmenbashi": {"turkmenistan"}, "bandarabbas": {"hormuz"},
            "suez": {"suez_canal"}, "babelmandeb": {"red_sea"}}.get(node_id, set())


def segment_risk(seg: Segment, weather: dict[str, dict], news: list[dict],
                 scenario: dict | None = None) -> tuple[SegmentRisk, dict]:
    reasons: list[str] = []
    extra, prob, disr = 0.0, 0.02, 1.0
    level = "low"
    evidence: list[dict] = []

    if seg.weather_zone and seg.weather_zone in weather:
        w = weather[seg.weather_zone]
        if w["level"] != "low":
            extra += w["expected_delay_days"]
            prob += 0.18 if w["level"] == "high" else 0.07
            disr = max(disr, 2.0)
            reasons.append(f"{w['name']}: dalğa {w['peak_wave']} m, külək {w['peak_gust']} m/s "
                           f"({w['risky_day_count']} riskli gün)")
            level = max(level, w["level"], key=LEVEL_RANK.get)
            evidence.append({"type": "weather", "zone": seg.weather_zone, "level": w["level"]})

    tags = set(seg.tags) | node_tags(seg.a) | node_tags(seg.b)
    for n in risk_for_tags(news, tags):
        d, p, dd = NEWS_IMPACT[n["level"]]
        extra += d
        prob += p
        disr = max(disr, dd)
        reasons.append(n["title"])
        level = max(level, "medium", key=LEVEL_RANK.get)
        evidence.append({"type": "news", "id": n["id"], "title": n["title"], "level": n["level"]})

    if "sanctions" in seg.tags:
        reasons.append("Sanksiya məhdudiyyəti: Aİ/ABŞ uyğunluq riski")
        level = "high"
        evidence.append({"type": "compliance", "level": "high"})

    if scenario:
        s_extra, s_reason = apply_scenario_to_segment(seg, scenario)
        if s_extra:
            extra += s_extra
            prob += 0.4
            reasons.append(s_reason)
            level = "high"
            evidence.append({"type": "scenario", "level": "high"})

    if extra >= 1.8 and level != "high":
        level = "high"
    rk = SegmentRisk(extra_delay_mean=round(extra, 2), disruption_prob=min(prob, 0.9),
                     disruption_days=disr, reasons=tuple(reasons))
    return rk, {"level": level, "reasons": reasons, "extra_delay": round(extra, 1), "evidence": evidence}


def apply_scenario_to_segment(seg: Segment, sc: dict) -> tuple[float, str]:
    kind, days = sc.get("kind"), float(sc.get("days", 0))
    if kind == "port_closure" and sc.get("node") in (seg.a, seg.b) and seg.mode in ("ferry", "sea"):
        return days, f"Ssenari: {NODES[sc['node']]['name']} {days:g} gün bağlıdır"
    if kind == "storm" and seg.weather_zone == sc.get("zone"):
        return days * 0.9, f"Ssenari: {sc.get('zone_name', sc.get('zone'))} zonasında {days:g} günlük fırtına"
    if kind == "border" and sc.get("node") in (seg.a, seg.b):
        return days / 2, f"Ssenari: {NODES[sc['node']]['name']} sərhədində {days:g} günlük tıxac"
    if kind == "red_sea" and "red_sea" in seg.tags:
        return 11.0, "Ssenari: Qırmızı dəniz bağlıdır, Ümid burnu ətrafından dolanma (+11 gün)"
    return 0.0, ""


def route_risks(route: RouteOption, weather: dict, news: list[dict], scenario: dict | None = None):
    risks, info = [], []
    for seg in route.segments:
        rk, inf = segment_risk(seg, weather, news, scenario)
        risks.append(rk)
        info.append(inf)
    worst = max((i["level"] for i in info), key=LEVEL_RANK.get, default="low")
    return risks, info, worst
