"""Yük izləmə (mövqe, ETA) və "Nə olarsa?" portfel simulyatoru."""
from __future__ import annotations

import json
import math
import zlib
from datetime import datetime, timedelta, timezone

import numpy as np

from app.data.geo import NODES, CORRIDORS, MODE_CO2_G_PER_TKM, RouteOption, build_segment, haversine_km, route_options
from app.services.cost import CAPITAL_RATE, LATE_PENALTY_PER_DAY, TONS_PER_FEU, simulate, score
from app.services.risk import route_risks

_CORR = {c["id"]: c for c in CORRIDORS}


def route_for(corridor_id: str, origin: str, destination: str) -> RouteOption:
    for opt in route_options(origin, destination):
        if opt.corridor_id == corridor_id:
            return opt
    c = _CORR[corridor_id]
    nodes = c["nodes"][c["nodes"].index(origin): c["nodes"].index(destination) + 1]
    opt = RouteOption(corridor_id, c["name"], c["color"], c["summary"], nodes)
    opt.segments = [build_segment(a, b) for a, b in zip(nodes, nodes[1:])]
    return opt


def ship_route(ship: dict) -> RouteOption:
    """Yükün faktiki marşrutu: dispetçer yönləndirmə təsdiqləyibsə route_nodes istifadə olunur."""
    raw = ship.get("route_nodes")
    if raw:
        nodes = json.loads(raw) if isinstance(raw, str) else list(raw)
        c = _CORR[ship["corridor_id"]]
        opt = RouteOption(ship["corridor_id"], f"{c['name']} ↪", c["color"], "Yenidən yönləndirilib", nodes)
        opt.segments = [build_segment(a, b) for a, b in zip(nodes, nodes[1:])]
        return opt
    return route_for(ship["corridor_id"], ship["origin"], ship["destination"])


def _interp(path: list[list[float]], frac: float) -> tuple[list[float], float]:
    """Yol boyunca məsafəyə görə nöqtə və istiqamət (bearing)."""
    lens = [haversine_km(p[1], p[0], q[1], q[0]) for p, q in zip(path, path[1:])]
    target = sum(lens) * max(0.0, min(frac, 1.0))
    acc = 0.0
    for (p, q), L in zip(zip(path, path[1:]), lens):
        if acc + L >= target and L > 0:
            t = (target - acc) / L
            pos = [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]
            return pos, _bearing(p, q)
        acc += L
    return path[-1], _bearing(path[-2], path[-1]) if len(path) > 1 else 0.0


def _bearing(p, q) -> float:
    import math
    lon1, lat1, lon2, lat2 = map(math.radians, (p[0], p[1], q[0], q[1]))
    y = math.sin(lon2 - lon1) * math.cos(lat2)
    x = math.cos(lat1) * math.sin(lat2) - math.sin(lat1) * math.cos(lat2) * math.cos(lon2 - lon1)
    return (math.degrees(math.atan2(y, x)) + 360) % 360


def position(ship: dict, now: datetime | None = None) -> dict:
    now = now or datetime.now(timezone.utc)
    route = ship_route(ship)
    elapsed = (now - datetime.fromisoformat(ship["departed_at"])).total_seconds() / 86400
    t = 0.0
    for idx, seg in enumerate(route.segments):
        dur = seg.days + seg.dwell
        if elapsed <= t + dur:
            # əvvəlcə gözləmə (dwell) limanda/stansiyada, sonra hərəkət
            inside = elapsed - t
            if inside < seg.dwell:
                frac, state = 0.0, "waiting"
            else:
                frac, state = (inside - seg.dwell) / max(seg.days, 0.01), "moving"
            pos, brg = _interp(seg.path, frac)
            return {"segment_index": idx, "segment_frac": round(frac, 3), "lon": pos[0], "lat": pos[1],
                    "bearing": round(brg, 1), "mode": seg.mode, "state": state, "elapsed_days": round(elapsed, 2),
                    "at_node": seg.a, "next_node": seg.b, "planned_total_days": round(route.base_days, 1),
                    "progress": round(min(elapsed / route.base_days, 1), 3)}
        t += dur
    last = route.segments[-1]
    return {"segment_index": len(route.segments) - 1, "segment_frac": 1.0, "lon": last.path[-1][0],
            "lat": last.path[-1][1], "bearing": 0, "mode": last.mode, "state": "arrived",
            "elapsed_days": round(elapsed, 2), "at_node": last.b, "next_node": None,
            "planned_total_days": round(route.base_days, 1), "progress": 1.0}


def _eta_band(route: RouteOption, pos: dict, risks: list, deadline: float, seed: int, n: int = 1200) -> dict:
    """Qalan seqmentlər üzrə Monte Carlo: ETA-nın P10/P50/P90 intervalı və vaxtında çatma ehtimalı."""
    if pos["state"] == "arrived":
        e = pos["elapsed_days"]
        return {"p10": e, "p50": e, "p90": e, "on_time_prob": 1.0 if e <= deadline else 0.0}
    rng = np.random.default_rng(seed)
    total = np.full(n, float(pos["elapsed_days"]))
    idx = pos["segment_index"]
    for i, (seg, rk) in enumerate(zip(route.segments, risks)):
        if i < idx:
            continue
        if i == idx:
            left = 1 - pos["segment_frac"]
            mean = seg.days * left + (seg.dwell if pos["state"] == "waiting" else 0) + rk.extra_delay_mean * left
            std, prob = seg.std * max(left, 0.15), rk.disruption_prob * left
        else:
            mean, std, prob = seg.days + seg.dwell + rk.extra_delay_mean, seg.std, rk.disruption_prob
        if mean <= 0.01:
            continue
        # pozuntunun gözlənilən töhfəsi ortadan çıxılır: ETA = orta qiymət, quyruq isə pozuntulardan gəlir
        mean = max(mean - prob * rk.disruption_days, mean * 0.5)
        sigma = math.sqrt(math.log(1 + (std / mean) ** 2))
        t = rng.lognormal(math.log(mean) - sigma ** 2 / 2, sigma, n)
        if prob > 0:
            t = t + (rng.random(n) < prob) * rng.uniform(0.5, 1.5, n) * rk.disruption_days
        total += t
    return {"p10": round(float(np.percentile(total, 10)), 1), "p50": round(float(np.percentile(total, 50)), 1),
            "p90": round(float(np.percentile(total, 90)), 1), "on_time_prob": round(float((total <= deadline).mean()), 3)}


def _milestones(ship: dict, route: RouteOption, pos: dict, risks: list, info: list) -> list[dict]:
    dep = datetime.fromisoformat(ship["departed_at"])
    idx, arrived = pos["segment_index"], pos["state"] == "arrived"
    out = [{"node": route.nodes[0], "name": NODES[route.nodes[0]]["name"], "mode": None, "planned": 0.0,
            "predicted": 0.0, "status": "done", "risk": "low", "date": dep.isoformat()}]
    plan = pred = 0.0
    for i, (seg, rk, inf) in enumerate(zip(route.segments, risks, info)):
        plan += seg.days + seg.dwell
        if arrived or i < idx:
            pred, status = plan, "done"
        elif i == idx:
            left = 1 - pos["segment_frac"]
            pred = pos["elapsed_days"] + seg.days * left + (seg.dwell if pos["state"] == "waiting" else 0) \
                + rk.extra_delay_mean * left
            status = "current"
        else:
            pred += seg.days + seg.dwell + rk.extra_delay_mean
            status = "upcoming"
        out.append({"node": seg.b, "name": NODES[seg.b]["name"], "mode": seg.mode, "planned": round(plan, 1),
                    "predicted": round(pred, 1), "status": status, "risk": inf["level"],
                    "date": (dep + timedelta(days=pred)).isoformat()})
    return out


def enrich(ship: dict, weather: dict, news: list[dict], scenario: dict | None = None) -> dict:
    route = ship_route(ship)
    pos = position(ship)
    risks, info, worst = route_risks(route, weather, news, scenario)
    # yalnız qarşıdakı seqmentlər ETA-ya təsir edir
    remaining = sum(s.days + s.dwell + r.extra_delay_mean
                    for i, (s, r) in enumerate(zip(route.segments, risks)) if i > pos["segment_index"])
    cur = route.segments[pos["segment_index"]]
    cur_left = (1 - pos["segment_frac"]) * cur.days + (cur.dwell if pos["state"] == "waiting" else 0)
    cur_left += risks[pos["segment_index"]].extra_delay_mean * (1 - pos["segment_frac"])
    eta = pos["elapsed_days"] + remaining + cur_left if pos["state"] != "arrived" else pos["elapsed_days"]
    ahead_levels = [inf["level"] for i, inf in enumerate(info) if i >= pos["segment_index"]]
    late = eta - ship["deadline_days"]
    level = ("high" if late > 0.5 or ahead_levels.count("high") >= 2 else
             "medium" if "high" in ahead_levels or "medium" in ahead_levels else "low")
    band = _eta_band(route, pos, risks, ship["deadline_days"], zlib.crc32(ship["id"].encode()))
    value = ship["value_usd"]
    slip = max(0.0, eta - route.base_days)
    late_days = max(0.0, eta - ship["deadline_days"])
    co2 = sum(s.km * TONS_PER_FEU * ship["containers"] * MODE_CO2_G_PER_TKM[s.mode] / 1e6 for s in route.segments)
    meta = json.loads(ship.get("meta") or "{}") if isinstance(ship.get("meta"), str) else (ship.get("meta") or {})
    return {
        **{k: ship[k] for k in ("id", "cargo", "containers", "value_usd", "origin", "destination",
                                 "corridor_id", "departed_at", "deadline_days")},
        "origin_name": NODES[ship["origin"]]["name"], "destination_name": NODES[ship["destination"]]["name"],
        "corridor_name": route.name, "color": route.color, "position": pos,
        "eta_days": round(eta, 1), "delay_vs_deadline": round(eta - ship["deadline_days"], 1),
        "eta_p10": band["p10"], "eta_p50": band["p50"], "eta_p90": band["p90"], "on_time_prob": band["on_time_prob"],
        "plan_days": round(route.base_days, 1), "slip_days": round(slip, 1),
        "delay_cost_usd": round(value * CAPITAL_RATE / 365 * slip + value * LATE_PENALTY_PER_DAY * late_days),
        "cost_per_day_usd": round(value * CAPITAL_RATE / 365 + (value * LATE_PENALTY_PER_DAY if late_days > 0 else 0)),
        "co2_t": round(co2, 2), "km": round(route.km), "nodes": route.nodes,
        "rerouted": bool(ship.get("route_nodes")), "reroutes": meta.get("reroutes", []),
        "risk_level": level, "geometry": route.geometry(),
        "segments": [{**s.as_dict(), **{"risk": inf}} for s, inf in zip(route.segments, info)],
        "milestones": _milestones(ship, route, pos, risks, info),
    }


def whatif(ships: list[dict], weather: dict, news: list[dict], scenario: dict) -> dict:
    """Ssenari tətbiq edildikdə portfelə təsir və yenidən yönləndirmə tövsiyələri."""
    impacted, rows = 0, []
    total_loss, total_saved = 0.0, 0.0
    for ship in ships:
        base = enrich(ship, weather, news, None)
        hit = enrich(ship, weather, news, scenario)
        delta = round(hit["eta_days"] - base["eta_days"], 1)
        if base["position"]["state"] == "arrived" or delta <= 0.05:
            rows.append({"id": ship["id"], "impacted": False, "delta_days": 0, "eta_days": base["eta_days"],
                         "cargo": ship["cargo"], "corridor_name": base["corridor_name"]})
            continue
        impacted += 1
        value = ship["value_usd"]
        late_before = max(0, base["eta_days"] - ship["deadline_days"])
        late_after = max(0, hit["eta_days"] - ship["deadline_days"])
        loss = value * (0.12 / 365 * delta + 0.004 * (late_after - late_before))
        total_loss += loss

        # Yenidən yönləndirmə: hazırkı/növbəti qovşaqdan təyinat nöqtəsinə alternativlər
        pos = hit["position"]
        from_node = pos["next_node"] if pos["state"] == "moving" else pos["at_node"]
        reroute = None
        if from_node and from_node != ship["destination"]:
            best = None
            cur_nodes = ship_route(ship).nodes
            for opt in route_options(from_node, ship["destination"]):
                if opt.corridor_id == ship["corridor_id"] or opt.nodes[1:] == cur_nodes[cur_nodes.index(from_node) + 1:]:
                    continue
                risks, _, _ = route_risks(opt, weather, news, scenario)
                sim = simulate(opt, risks, value, ship["containers"],
                               max(ship["deadline_days"] - pos["elapsed_days"], 1), n=1500)
                if sim["compliance_blocked"]:
                    continue
                cand = (score(sim, "balanced"), opt, sim)
                if best is None or cand[0] < best[0]:
                    best = cand
            current_remaining = hit["eta_days"] - pos["elapsed_days"]
            if best and best[2]["days_p50"] + 0.5 < current_remaining:
                switch_cost = best[1].base_cost * ship["containers"] * 0.35  # artıq ödənmiş hissə üçün itki
                saved_days = round(current_remaining - best[2]["days_p50"], 1)
                saved_usd = value * (0.12 / 365 * saved_days + 0.004 * min(saved_days, late_after)) - switch_cost
                reroute = None if saved_usd <= 0 else {"from_node": from_node, "from_name": NODES[from_node]["name"],
                           "corridor_id": best[1].corridor_id, "corridor_name": best[1].name,
                           "nodes": best[1].nodes, "geometry": best[1].geometry(), "saved_days": saved_days,
                           "net_saving_usd": round(saved_usd), "switch_cost_usd": round(switch_cost)}
                if reroute:
                    total_saved += saved_usd
        rows.append({"id": ship["id"], "impacted": True, "cargo": ship["cargo"], "corridor_name": hit["corridor_name"],
                     "delta_days": delta, "eta_days": hit["eta_days"], "deadline_days": ship["deadline_days"],
                     "late_days": round(late_after, 1), "loss_usd": round(loss), "position": hit["position"],
                     "reroute": reroute})
    return {"scenario": scenario, "impacted": impacted, "total": len(ships),
            "expected_loss_usd": round(total_loss), "reroute_saving_usd": round(total_saved),
            "rows": sorted(rows, key=lambda r: -r.get("loss_usd", 0))}


def plan_reroute(ship: dict, corridor_id: str, from_node: str) -> list[str] | None:
    """Təsdiqlənmiş yönləndirmə üçün yeni qovşaq ardıcıllığı (server tərəfində yoxlanılır, müştəriyə etibar edilmir)."""
    nodes = ship_route(ship).nodes
    if from_node not in nodes or from_node == ship["destination"]:
        return None
    pos = position(ship)
    if pos["state"] == "arrived":
        return None
    i = nodes.index(from_node)
    # nəqliyyat vasitəsi artıq keçdiyi qovşaqdan yönləndirilə bilməz
    if i < pos["segment_index"] or (pos["state"] == "moving" and i <= pos["segment_index"]):
        return None
    opt = next((o for o in route_options(from_node, ship["destination"]) if o.corridor_id == corridor_id), None)
    if not opt:
        return None
    return nodes[: i + 1] + opt.nodes[1:]
