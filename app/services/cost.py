"""Xərc mühəndisi: Monte Carlo simulyasiyası, ümumi sahiblik xərci və CO₂.

Bütün rəqəmlər deterministik kodla hesablanır: LLM-lər burada rəqəm uydurmur, yalnız izah edir.
"""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from app.data.geo import MODE_CO2_G_PER_TKM, RouteOption

TONS_PER_FEU = 14.0           # orta yüklənmiş 40 futluq konteyner
CAPITAL_RATE = 0.12           # illik kapital dəyəri (dövriyyədən çıxmış pul)
INSURANCE_BASE = 0.0018       # yük dəyərinin faizi
LATE_PENALTY_PER_DAY = 0.004  # son tarixi keçən hər gün üçün yük dəyərinin faizi (müqavilə cəriməsi)
COMPLIANCE_BLOCK_TAGS = {"sanctions"}


@dataclass
class SegmentRisk:
    """Hər seqment üçün dinamik risk (hava + xəbər + əl ilə ssenari)."""
    extra_delay_mean: float = 0.0   # gün
    disruption_prob: float = 0.0    # böyük pozuntu ehtimalı
    disruption_days: float = 0.0    # pozuntu baş verərsə əlavə gün
    reasons: tuple[str, ...] = ()


def simulate(route: RouteOption, risks: list[SegmentRisk], cargo_value: float, containers: int,
             deadline_days: float, n: int = 6000, seed: int = 42) -> dict:
    rng = np.random.default_rng(seed)
    total = np.zeros(n)
    per_seg_mean = []
    for seg, rk in zip(route.segments, risks):
        mean = seg.days + seg.dwell + rk.extra_delay_mean
        # lognormal: gecikmələr sağa əyilmiş olur (heç vaxt mənfi deyil)
        sigma = np.sqrt(np.log(1 + (seg.std / max(mean, 0.1)) ** 2))
        mu = np.log(max(mean, 0.1)) - sigma ** 2 / 2
        t = rng.lognormal(mu, sigma, n)
        if rk.disruption_prob > 0:
            hit = rng.random(n) < rk.disruption_prob
            t = t + hit * rng.uniform(0.5, 1.5, n) * rk.disruption_days
        total += t
        per_seg_mean.append(float(t.mean()))

    freight = route.base_cost * containers
    value = cargo_value
    capital = value * CAPITAL_RATE / 365 * total
    late_days = np.clip(total - deadline_days, 0, None)
    penalty = value * LATE_PENALTY_PER_DAY * late_days
    risk_index = min(1.0, float(np.std(total) / max(np.mean(total), 1)) * 2.5)
    insurance = value * INSURANCE_BASE * (1 + 2.5 * risk_index)
    cost = freight + capital + penalty + insurance

    hist, edges = np.histogram(total, bins=28)
    co2 = sum(s.km * TONS_PER_FEU * containers * MODE_CO2_G_PER_TKM[s.mode] / 1e6 for s in route.segments)  # ton
    return {
        "days_p10": round(float(np.percentile(total, 10)), 1),
        "days_p50": round(float(np.percentile(total, 50)), 1),
        "days_p90": round(float(np.percentile(total, 90)), 1),
        "days_mean": round(float(total.mean()), 1),
        "on_time_prob": round(float((total <= deadline_days).mean()), 3),
        "freight_usd": round(freight),
        "capital_usd": round(float(capital.mean())),
        "penalty_usd": round(float(penalty.mean())),
        "insurance_usd": round(float(insurance)),
        "total_cost_usd": round(float(cost.mean())),
        "cost_p90_usd": round(float(np.percentile(cost, 90))),
        "co2_t": round(co2, 2),
        "risk_index": round(risk_index, 3),
        "histogram": {"counts": hist.tolist(), "edges": [round(float(e), 2) for e in edges]},
        "segment_mean_days": [round(x, 2) for x in per_seg_mean],
        "compliance_blocked": bool(route.tags & COMPLIANCE_BLOCK_TAGS),
        "simulations": n,
    }


def score(sim: dict, priority: str) -> float:
    """Aşağı bal = daha yaxşı. Prioritet: 'balanced' | 'speed' | 'cost' | 'green'."""
    w = {"balanced": (0.45, 0.35, 0.2, 0.0), "speed": (0.2, 0.6, 0.2, 0.0),
         "cost": (0.7, 0.15, 0.15, 0.0), "green": (0.35, 0.2, 0.15, 0.3)}[priority]
    s = (w[0] * sim["total_cost_usd"] / 10000 + w[1] * sim["days_p50"] / 10 + w[2] * (1 - sim["on_time_prob"]) * 5
         + w[3] * sim["co2_t"] / 2)
    return s + (1000 if sim["compliance_blocked"] else 0)
