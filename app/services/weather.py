"""Open-Meteo (pulsuz, açarsız) ilə dəniz/bərə zonalarında dalğa və külək proqnozu."""
from __future__ import annotations

import asyncio
import math
import time
from datetime import date, timedelta

import httpx

from app.config import USE_LIVE_DATA

ZONES = {
    "caspian": {"name": "Xəzər dənizi (Aktau–Ələt xətti)", "lat": 41.6, "lon": 50.7, "wave_limit": 2.5, "gust_limit": 20},
    "black_sea": {"name": "Qara dəniz (Poti–Konstansa)", "lat": 43.0, "lon": 35.0, "wave_limit": 3.5, "gust_limit": 24},
    "red_sea": {"name": "Qırmızı dəniz", "lat": 19.5, "lon": 39.0, "wave_limit": 3.5, "gust_limit": 24},
    "atlantic": {"name": "Biskay körfəzi", "lat": 45.5, "lon": -7.0, "wave_limit": 5.0, "gust_limit": 28},
}

MARINE_URL = "https://marine-api.open-meteo.com/v1/marine"
FORECAST_URL = "https://api.open-meteo.com/v1/forecast"
_CACHE: dict[str, tuple[float, dict]] = {}
TTL = 3600


def _synthetic(zone: str) -> dict:
    """İnternet olmadıqda: mövsümə uyğun, deterministik nümunə proqnoz."""
    z = ZONES[zone]
    today = date.today()
    seed = sum(map(ord, zone))
    days, waves, gusts = [], [], []
    for i in range(7):
        d = today + timedelta(days=i)
        doy = d.timetuple().tm_yday
        winter = 0.5 + 0.5 * math.cos((doy - 15) / 365 * 2 * math.pi)  # qışda güclü
        storm = max(0.0, math.sin((doy + seed) / 2.7)) ** 3
        days.append(d.isoformat())
        waves.append(round(z["wave_limit"] * (0.3 + 0.3 * winter + 0.5 * storm), 2))
        gusts.append(round(z["gust_limit"] * (0.35 + 0.25 * winter + 0.45 * storm), 1))
    return {"days": days, "wave_max": waves, "gust_max": gusts, "source": "nümunə (oflayn)"}


async def _fetch(zone: str) -> dict:
    z = ZONES[zone]
    async with httpx.AsyncClient(timeout=6.0) as client:
        marine, wind = await asyncio.gather(
            client.get(MARINE_URL, params={"latitude": z["lat"], "longitude": z["lon"],
                                           "daily": "wave_height_max", "forecast_days": 7, "timezone": "auto"}),
            client.get(FORECAST_URL, params={"latitude": z["lat"], "longitude": z["lon"],
                                             "daily": "wind_gusts_10m_max", "wind_speed_unit": "ms",
                                             "forecast_days": 7, "timezone": "auto"}),
        )
    marine.raise_for_status()
    wind.raise_for_status()
    m, w = marine.json()["daily"], wind.json()["daily"]
    return {"days": m["time"], "wave_max": [v if v is not None else 0 for v in m["wave_height_max"]],
            "gust_max": [v if v is not None else 0 for v in w["wind_gusts_10m_max"]],
            "source": "Open-Meteo (canlı)"}


def assess(zone: str, fc: dict) -> dict:
    z = ZONES[zone]
    risky = [i for i, (wv, g) in enumerate(zip(fc["wave_max"], fc["gust_max"]))
             if wv >= z["wave_limit"] or g >= z["gust_limit"]]
    peak_wave = max(fc["wave_max"]) if fc["wave_max"] else 0
    peak_gust = max(fc["gust_max"]) if fc["gust_max"] else 0
    severity = max(peak_wave / z["wave_limit"], peak_gust / z["gust_limit"])
    level = "high" if severity >= 1.0 else "medium" if severity >= 0.75 else "low"
    return {
        "zone": zone, "name": z["name"], "lat": z["lat"], "lon": z["lon"],
        "wave_limit": z["wave_limit"], "gust_limit": z["gust_limit"], **fc,
        "risky_days": [fc["days"][i] for i in risky], "risky_day_count": len(risky),
        "peak_wave": peak_wave, "peak_gust": peak_gust, "severity": round(severity, 2), "level": level,
        # bərə/gəmi gözləmə gecikməsi: hər riskli gün təxminən 1 gün gözləmə
        "expected_delay_days": round(len(risky) * 0.9 + max(0, severity - 0.75) * 1.5, 1),
    }


async def zone_forecast(zone: str) -> dict:
    now = time.time()
    if zone in _CACHE and now - _CACHE[zone][0] < TTL:
        return _CACHE[zone][1]
    fc = None
    if USE_LIVE_DATA:
        try:
            fc = await _fetch(zone)
        except Exception:
            fc = None
    if fc is None:
        fc = _synthetic(zone)
    result = assess(zone, fc)
    _CACHE[zone] = (now, result)
    return result


async def all_zones() -> dict[str, dict]:
    results = await asyncio.gather(*(zone_forecast(z) for z in ZONES))
    return dict(zip(ZONES, results))
