"""Xəbər kəşfiyyatı: RSS lentlərindən logistika xəbərləri, yoxdursa nümunə xəbərlər.

Hər xəbər əvvəlcə təhlükəsizlik filtrindən keçir (xəbər mətni etibarsız girişdir: prompt injection ola bilər).
"""
from __future__ import annotations

import json
import re
import time
from datetime import datetime, timedelta, timezone

import httpx

from app.config import DATA_DIR, USE_LIVE_DATA

RSS_FEEDS = [
    "https://report.az/rss/",
    "https://www.trend.az/feeds/index.rss",
    "https://en.apa.az/rss",
]

TAG_KEYWORDS: dict[str, list[str]] = {
    "caspian": ["xəzər", "caspian", "bərə", "ferry"],
    "port_alat": ["ələt", "bakı limanı", "baku port", "port of baku", "alat"],
    "port_aktau": ["aktau"],
    "border_ge": ["qırmızı körpü", "red bridge", "gürcüstan sərhəd", "georgia border"],
    "btk": ["bakı–tbilisi–qars", "bakı-tbilisi-qars", "btk", "baku-tbilisi-kars", "axalkalaki"],
    "red_sea": ["qırmızı dəniz", "red sea", "husi", "houthi", "babül-məndəb", "bab el-mandeb"],
    "suez_canal": ["süveyş", "suez"],
    "hormuz": ["hörmüz", "hormuz", "bəndər-abbas", "bandar abbas"],
    "sanctions": ["sanksiya", "sanction"],
    "belarus": ["belarus"],
    "border_kz": ["xorqos", "khorgos", "dostyk"],
    "turkmenistan": ["türkmənbaşı", "turkmenbashi"],
    "black_sea": ["poti", "qara dəniz", "black sea", "konstansa", "constanta"],
    "atlantic": ["rotterdam"],
}
NEGATIVE = ["təxirə", "bağlan", "dayandır", "hücum", "fırtına", "tıxac", "dolub", "tətil", "məhdud", "gərginlik",
            "gecik", "closed", "suspend", "attack", "storm", "congestion", "strike", "delay", "sanksiya"]
SEVERE = ["hücum", "bağlan", "dayandır", "48 saat", "tətil", "attack", "closed"]
POSITIVE = ["rekord", "artırıl", "genişlən", "istismara verildi", "endirim", "azalıb", "kağızsız", "tətbiq edildi"]

_CACHE: tuple[float, list[dict]] | None = None


def _resolve_time(rel: str) -> str:
    now = datetime.now(timezone.utc)
    m = re.fullmatch(r"-(\d+)([hd])", rel or "")
    if not m:
        return now.isoformat()
    n, unit = int(m.group(1)), m.group(2)
    return (now - (timedelta(hours=n) if unit == "h" else timedelta(days=n))).isoformat()


def _load_samples() -> list[dict]:
    items = json.loads((DATA_DIR / "sample_news.json").read_text(encoding="utf-8"))
    for it in items:
        it["published"] = _resolve_time(it["published"])
    return items


async def _fetch_rss() -> list[dict]:
    import feedparser

    items: list[dict] = []
    async with httpx.AsyncClient(timeout=6.0, follow_redirects=True) as client:
        for url in RSS_FEEDS:
            try:
                r = await client.get(url, headers={"User-Agent": "CorridorIQ/1.0 (educational project)"})
                feed = feedparser.parse(r.text)
                for e in feed.entries[:60]:
                    items.append({"id": e.get("id") or e.get("link"), "source": url.split("/")[2],
                                  "title": e.get("title", ""), "summary": re.sub("<[^>]+>", "", e.get("summary", ""))[:400],
                                  "published": e.get("published", ""), "link": e.get("link")})
            except Exception:
                continue
    return items


def classify(item: dict) -> dict:
    """Açar söz əsaslı ilkin təsnifat (LLM olmadan da işləyir; Ollama / CrewAI bunu dəqiqləşdirir)."""
    text = f"{item.get('title', '')} {item.get('summary', '')}".lower()
    tags = [t for t, kws in TAG_KEYWORDS.items() if any(k in text for k in kws)]
    neg = sum(k in text for k in NEGATIVE)
    severe = any(k in text for k in SEVERE)
    pos = sum(k in text for k in POSITIVE)
    score = min(1.0, 0.25 * neg + (0.35 if severe else 0)) - 0.2 * pos
    level = "high" if score >= 0.55 else "medium" if score >= 0.25 else "positive" if pos and not neg else "low"
    return {**item, "tags": tags, "risk_score": round(max(score, 0), 2), "level": level, "relevant": bool(tags)}


async def get_news(include_live: bool = True) -> list[dict]:
    global _CACHE
    if _CACHE and time.time() - _CACHE[0] < 900:
        return _CACHE[1]
    from app.security.guard import scan_untrusted  # dövri importdan qaçmaq üçün

    raw: list[dict] = []
    if include_live and USE_LIVE_DATA:
        live = await _fetch_rss()
        raw.extend(i for i in live if classify(i)["relevant"])
    raw.extend(_load_samples())

    result = []
    for it in raw:
        verdict = scan_untrusted(f"{it.get('title', '')}. {it.get('summary', '')}", source=f"xəbər:{it.get('source')}")
        c = classify(it)
        c["quarantined"] = verdict["blocked"]
        c["security"] = verdict
        result.append(c)
    _CACHE = (time.time(), result)
    return result


def risk_for_tags(news: list[dict], tags: set[str]) -> list[dict]:
    """Bir seqmentin teqlərinə uyğun aktiv riskli xəbərlər (karantindəkilər istisna)."""
    return [n for n in news if not n.get("quarantined") and n["level"] in ("high", "medium")
            and tags.intersection(n["tags"])]
