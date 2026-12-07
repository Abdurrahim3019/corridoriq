"""Coğrafi model: qovşaqlar (limanlar, dəmir yolu mərkəzləri), seqmentlər və dəhlizlər.

Müddət və xərclər baza parametrləridir (OECD / Dünya Bankı Orta Dəhliz hesabatlarındakı
diapazonlara yaxın seçilib). Şirkət öz real qiymət təkliflərini əlavə edərək onları dəyişə bilər.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field

# ---------------------------------------------------------------------------
# Qovşaqlar: id -> (ad, ölkə, lat, lon, növ)
# ---------------------------------------------------------------------------
NODES: dict[str, dict] = {
    "xian": {"name": "Sian", "country": "Çin", "lat": 34.34, "lon": 108.94, "kind": "rail_hub"},
    "shanghai": {"name": "Şanxay", "country": "Çin", "lat": 31.23, "lon": 121.47, "kind": "port"},
    "khorgos": {"name": "Xorqos", "country": "Çin/Qazaxıstan", "lat": 44.21, "lon": 80.41, "kind": "border"},
    "almaty": {"name": "Almatı", "country": "Qazaxıstan", "lat": 43.24, "lon": 76.89, "kind": "rail_hub"},
    "aktau": {"name": "Aktau limanı", "country": "Qazaxıstan", "lat": 43.65, "lon": 51.17, "kind": "port"},
    "tashkent": {"name": "Daşkənd", "country": "Özbəkistan", "lat": 41.30, "lon": 69.24, "kind": "rail_hub"},
    "turkmenbashi": {"name": "Türkmənbaşı limanı", "country": "Türkmənistan", "lat": 40.02, "lon": 52.97, "kind": "port"},
    "alat": {"name": "Bakı limanı (Ələt)", "country": "Azərbaycan", "lat": 39.94, "lon": 49.40, "kind": "port"},
    "tbilisi": {"name": "Tbilisi", "country": "Gürcüstan", "lat": 41.72, "lon": 44.79, "kind": "rail_hub"},
    "kars": {"name": "Qars", "country": "Türkiyə", "lat": 40.60, "lon": 43.10, "kind": "border"},
    "poti": {"name": "Poti limanı", "country": "Gürcüstan", "lat": 42.15, "lon": 41.67, "kind": "port"},
    "constanta": {"name": "Konstansa limanı", "country": "Rumıniya", "lat": 44.17, "lon": 28.65, "kind": "port"},
    "istanbul": {"name": "İstanbul", "country": "Türkiyə", "lat": 41.01, "lon": 28.98, "kind": "port"},
    "budapest": {"name": "Budapeşt", "country": "Macarıstan", "lat": 47.50, "lon": 19.04, "kind": "rail_hub"},
    "duisburg": {"name": "Duysburq", "country": "Almaniya", "lat": 51.43, "lon": 6.76, "kind": "rail_hub"},
    "singapore": {"name": "Sinqapur", "country": "Sinqapur", "lat": 1.26, "lon": 103.82, "kind": "port"},
    "colombo": {"name": "Kolombo", "country": "Şri-Lanka", "lat": 6.93, "lon": 79.85, "kind": "port"},
    "babelmandeb": {"name": "Babül-Məndəb", "country": "Qırmızı dəniz", "lat": 12.60, "lon": 43.40, "kind": "chokepoint"},
    "suez": {"name": "Süveyş kanalı", "country": "Misir", "lat": 29.97, "lon": 32.55, "kind": "chokepoint"},
    "gibraltar": {"name": "Cəbəllütariq", "country": "İspaniya", "lat": 35.95, "lon": -5.60, "kind": "chokepoint"},
    "rotterdam": {"name": "Rotterdam limanı", "country": "Niderland", "lat": 51.95, "lon": 4.10, "kind": "port"},
    "moscow": {"name": "Moskva", "country": "Rusiya", "lat": 55.75, "lon": 37.62, "kind": "rail_hub"},
    "brest": {"name": "Brest", "country": "Belarus/Polşa", "lat": 52.10, "lon": 23.70, "kind": "border"},
    "mumbai": {"name": "Mumbay (Nhava Sheva)", "country": "Hindistan", "lat": 18.95, "lon": 72.84, "kind": "port"},
    "bandarabbas": {"name": "Bəndər-Abbas", "country": "İran", "lat": 27.18, "lon": 56.27, "kind": "port"},
    "astara": {"name": "Astara", "country": "Azərbaycan/İran", "lat": 38.43, "lon": 48.87, "kind": "border"},
}

# ---------------------------------------------------------------------------
# Seqmentlər. waypoints = [(lat, lon), ...] (iki son nöqtə arasındakı ara nöqtələr)
# days = baza müddət (gün), std = dəyişkənlik, cost = 40 futluq konteyner (FEU) üçün USD
# ---------------------------------------------------------------------------
EDGES: dict[tuple[str, str], dict] = {
    ("xian", "khorgos"): dict(mode="rail", days=3.5, std=0.6, cost=1450, tags=["china"],
                              waypoints=[(36.06, 103.83), (39.7, 98.5), (42.8, 93.5), (43.82, 87.6)]),
    ("khorgos", "almaty"): dict(mode="rail", days=1.2, std=0.8, cost=380, tags=["border_kz", "gauge_change"],
                                waypoints=[(43.9, 78.5)], dwell=0.8, note="Qabarit dəyişimi (1435→1520 mm)"),
    ("almaty", "aktau"): dict(mode="rail", days=4.2, std=0.9, cost=1150, tags=["kazakhstan"],
                              waypoints=[(42.3, 69.6), (44.85, 65.5), (45.3, 55.2), (44.1, 52.6)]),
    ("aktau", "alat"): dict(mode="ferry", days=1.0, std=2.2, cost=1350, tags=["caspian", "port_aktau", "port_alat"],
                            waypoints=[(43.2, 50.9), (42.2, 50.75), (41.1, 50.65), (40.35, 50.55), (40.0, 49.9)],
                            dwell=2.5, weather_zone="caspian", note="Xəzər bərəsi: gözləmə vaxtı əsas risk"),
    ("almaty", "tashkent"): dict(mode="rail", days=1.6, std=0.6, cost=520, tags=["border_uz"],
                                 waypoints=[(42.9, 74.6), (42.3, 69.6)]),
    ("tashkent", "turkmenbashi"): dict(mode="rail", days=3.8, std=1.1, cost=1250, tags=["turkmenistan", "border_tm"],
                                       waypoints=[(39.77, 64.42), (39.07, 63.6), (37.95, 58.38), (39.5, 54.4)]),
    ("turkmenbashi", "alat"): dict(mode="ferry", days=0.8, std=1.8, cost=1200, tags=["caspian", "port_alat"],
                                   waypoints=[(40.0, 52.3), (40.15, 51.2), (40.05, 50.2)],
                                   dwell=2.0, weather_zone="caspian"),
    ("alat", "tbilisi"): dict(mode="rail", days=1.3, std=0.5, cost=620, tags=["azerbaijan", "border_ge"],
                              waypoints=[(40.4, 48.0), (40.68, 46.36), (41.2, 45.4)]),
    ("tbilisi", "kars"): dict(mode="rail", days=1.0, std=0.7, cost=540, tags=["btk", "gauge_change"],
                              waypoints=[(41.4, 43.48), (41.0, 43.2)], dwell=1.0, note="BTK: Axalkalakidə qabarit dəyişimi"),
    ("kars", "istanbul"): dict(mode="rail", days=3.2, std=0.8, cost=980, tags=["turkey"],
                               waypoints=[(39.9, 41.27), (39.75, 37.0), (39.93, 32.85), (40.75, 30.4)]),
    ("istanbul", "budapest"): dict(mode="rail", days=3.0, std=0.9, cost=1050, tags=["balkans", "border_eu"],
                                   waypoints=[(41.68, 26.56), (42.7, 23.3), (44.8, 20.46)]),
    ("budapest", "duisburg"): dict(mode="rail", days=2.2, std=0.5, cost=760, tags=["eu"],
                                   waypoints=[(48.2, 16.37), (49.45, 11.08), (50.1, 8.68)]),
    ("tbilisi", "poti"): dict(mode="rail", days=0.8, std=0.4, cost=340, tags=["georgia"],
                              waypoints=[(42.0, 43.6), (42.27, 42.7)]),
    ("poti", "constanta"): dict(mode="sea", days=2.5, std=1.3, cost=900, tags=["black_sea"],
                                waypoints=[(42.4, 40.2), (42.9, 36.5), (43.4, 32.5), (43.9, 29.6)],
                                dwell=1.5, weather_zone="black_sea"),
    ("constanta", "budapest"): dict(mode="rail", days=2.4, std=0.7, cost=720, tags=["eu"],
                                    waypoints=[(44.43, 26.1), (45.75, 21.2)]),
    ("almaty", "moscow"): dict(mode="rail", days=5.5, std=1.0, cost=1500, tags=["russia", "sanctions"],
                               waypoints=[(51.17, 71.45), (54.87, 69.1), (56.84, 60.6), (55.8, 49.1)]),
    ("moscow", "brest"): dict(mode="rail", days=2.0, std=1.5, cost=650, tags=["belarus", "sanctions", "border_eu"],
                              waypoints=[(54.78, 32.05), (53.9, 27.56)], dwell=1.5),
    ("brest", "duisburg"): dict(mode="rail", days=2.6, std=0.8, cost=820, tags=["eu"],
                                waypoints=[(52.23, 21.0), (52.52, 13.4), (52.37, 9.73)]),
    ("xian", "shanghai"): dict(mode="rail", days=2.0, std=0.4, cost=520, tags=["china"],
                               waypoints=[(34.75, 113.65), (32.06, 118.8)]),
    ("shanghai", "singapore"): dict(mode="sea", days=5.5, std=0.8, cost=900, tags=["south_china_sea"],
                                    waypoints=[(30.6, 122.9), (27.5, 121.6), (24.6, 119.9), (22.2, 116.8), (18.6, 113.0),
                                               (12.5, 110.2), (6.5, 106.0), (2.4, 104.9), (1.25, 104.2)], dwell=2.5),
    ("singapore", "colombo"): dict(mode="sea", days=3.5, std=0.6, cost=550, tags=["malacca"],
                                   waypoints=[(1.6, 103.2), (2.6, 101.5), (4.4, 99.6), (5.9, 97.5), (6.2, 94.5),
                                              (5.9, 88.0), (5.8, 82.0), (6.4, 80.3)]),
    ("colombo", "babelmandeb"): dict(mode="sea", days=6.0, std=0.9, cost=700, tags=["arabian_sea"],
                                     waypoints=[(6.6, 78.0), (8.6, 72.5), (11.0, 64.0), (12.2, 56.0), (12.3, 49.0),
                                                (12.0, 45.0)]),
    ("babelmandeb", "suez"): dict(mode="sea", days=3.0, std=1.5, cost=600, tags=["red_sea", "security"],
                                  waypoints=[(13.6, 42.6), (16.5, 40.9), (20.0, 38.6), (23.5, 36.6), (26.5, 34.9),
                                             (27.8, 33.9), (29.2, 32.7)], weather_zone="red_sea"),
    ("suez", "gibraltar"): dict(mode="sea", days=5.0, std=0.8, cost=850, tags=["mediterranean", "suez_canal"],
                                waypoints=[(31.3, 32.32), (32.4, 30.0), (33.6, 25.0), (34.6, 19.0), (36.4, 14.6),
                                           (37.25, 11.6), (37.6, 8.0), (37.4, 3.0), (36.4, -1.5)], dwell=1.0),
    ("suez", "istanbul"): dict(mode="sea", days=3.0, std=0.7, cost=650, tags=["mediterranean", "suez_canal"],
                               waypoints=[(31.3, 32.32), (32.8, 30.2), (34.6, 27.9), (35.45, 26.6), (37.2, 25.9),
                                          (39.3, 25.7), (40.05, 26.2), (40.5, 27.2), (40.85, 28.4)], dwell=1.0),
    ("gibraltar", "rotterdam"): dict(mode="sea", days=4.2, std=0.9, cost=700, tags=["atlantic"],
                                     waypoints=[(36.0, -6.6), (36.9, -9.4), (40.0, -10.0), (43.4, -9.8), (46.5, -6.5),
                                                (48.6, -5.6), (49.9, -2.6), (50.6, 0.4), (51.2, 1.8), (51.8, 3.3)],
                                     weather_zone="atlantic"),
    ("rotterdam", "duisburg"): dict(mode="rail", days=1.5, std=0.4, cost=380, tags=["eu"],
                                    waypoints=[(51.85, 5.0), (51.65, 6.1)], dwell=1.0),
    ("mumbai", "babelmandeb"): dict(mode="sea", days=5.5, std=0.9, cost=650, tags=["arabian_sea"],
                                    waypoints=[(18.3, 70.5), (15.8, 64.5), (13.4, 56.0), (12.4, 49.0), (12.0, 45.0)],
                                    dwell=2.0),
    ("mumbai", "bandarabbas"): dict(mode="sea", days=3.5, std=0.8, cost=600, tags=["arabian_sea", "hormuz"],
                                    waypoints=[(20.2, 69.0), (22.8, 64.0), (24.6, 59.5), (25.7, 57.4), (26.6, 56.5)],
                                    dwell=2.0),
    ("bandarabbas", "astara"): dict(mode="rail", days=4.5, std=1.6, cost=1300, tags=["iran", "sanctions_watch", "border_az"],
                                    waypoints=[(30.28, 57.08), (32.65, 51.67), (35.69, 51.39), (36.27, 50.0), (37.28, 49.58)],
                                    note="Şimal–Cənub dəhlizi (INSTC)"),
    ("astara", "alat"): dict(mode="rail", days=0.8, std=0.5, cost=320, tags=["azerbaijan"],
                             waypoints=[(38.75, 48.85), (39.4, 49.0)]),
}

MODE_CO2_G_PER_TKM = {"rail": 22.0, "sea": 11.0, "ferry": 25.0, "road": 62.0}
MODE_LABEL = {"rail": "Dəmir yolu", "sea": "Dəniz", "ferry": "Bərə", "road": "Avtomobil"}

# ---------------------------------------------------------------------------
# Dəhlizlər (qovşaq ardıcıllığı). Marşrut = dəhlizin origin..destination dilimi.
# ---------------------------------------------------------------------------
CORRIDORS: list[dict] = [
    {"id": "mc_btk", "name": "Orta Dəhliz · BTK", "color": "#2ee6c5",
     "summary": "Xəzər bərəsi + Bakı–Tbilisi–Qars dəmir yolu",
     "nodes": ["xian", "khorgos", "almaty", "aktau", "alat", "tbilisi", "kars", "istanbul", "budapest", "duisburg"]},
    {"id": "mc_poti", "name": "Orta Dəhliz · Qara dəniz", "color": "#4aa8ff",
     "summary": "Xəzər bərəsi + Poti limanı + Konstansa",
     "nodes": ["xian", "khorgos", "almaty", "aktau", "alat", "tbilisi", "poti", "constanta", "budapest", "duisburg"]},
    {"id": "mc_tkm", "name": "Orta Dəhliz · Türkmənbaşı", "color": "#b48cff",
     "summary": "Özbəkistan–Türkmənistan + Türkmənbaşı bərəsi",
     "nodes": ["xian", "khorgos", "almaty", "tashkent", "turkmenbashi", "alat", "tbilisi", "kars", "istanbul",
               "budapest", "duisburg"]},
    {"id": "sea_eu", "name": "Dəniz yolu · Süveyş", "color": "#ffb547",
     "summary": "Şanxay → Süveyş → Rotterdam",
     "nodes": ["xian", "shanghai", "singapore", "colombo", "babelmandeb", "suez", "gibraltar", "rotterdam", "duisburg"]},
    {"id": "sea_tr", "name": "Dəniz yolu · Aralıq dənizi", "color": "#ffb547",
     "summary": "Şanxay → Süveyş → İstanbul",
     "nodes": ["xian", "shanghai", "singapore", "colombo", "babelmandeb", "suez", "istanbul"]},
    {"id": "north", "name": "Şimal marşrutu", "color": "#ff5d6c",
     "summary": "Rusiya–Belarus üzərindən (sanksiya riski)",
     "nodes": ["xian", "khorgos", "almaty", "moscow", "brest", "duisburg"]},
    {"id": "instc", "name": "Şimal–Cənub (INSTC)", "color": "#2ee6c5",
     "summary": "Hindistan → İran → Astara → Bakı",
     "nodes": ["mumbai", "bandarabbas", "astara", "alat", "tbilisi", "kars", "istanbul", "budapest", "duisburg"]},
    {"id": "sea_in_eu", "name": "Dəniz yolu · Süveyş", "color": "#ffb547",
     "summary": "Mumbay → Süveyş → Rotterdam",
     "nodes": ["mumbai", "babelmandeb", "suez", "gibraltar", "rotterdam", "duisburg"]},
    {"id": "sea_in_tr", "name": "Dəniz yolu · Aralıq dənizi", "color": "#ffb547",
     "summary": "Mumbay → Süveyş → İstanbul",
     "nodes": ["mumbai", "babelmandeb", "suez", "istanbul"]},
]

ORIGINS = ["xian", "almaty", "mumbai"]
DESTINATIONS = ["duisburg", "istanbul", "alat"]


def edge(a: str, b: str) -> dict:
    """İstiqamətdən asılı olmayaraq seqmenti qaytarır."""
    if (a, b) in EDGES:
        return EDGES[(a, b)]
    if (b, a) in EDGES:
        e = dict(EDGES[(b, a)])
        e["waypoints"] = list(reversed(e["waypoints"]))
        return e
    raise KeyError(f"Seqment yoxdur: {a} → {b}")


def haversine_km(lat1, lon1, lat2, lon2) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lon2 - lon1)
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(h))


def segment_path(a: str, b: str) -> list[list[float]]:
    """GeoJSON üçün [lon, lat] nöqtələri."""
    e = edge(a, b)
    pts = [(NODES[a]["lat"], NODES[a]["lon"]), *e["waypoints"], (NODES[b]["lat"], NODES[b]["lon"])]
    return [[round(lon, 4), round(lat, 4)] for lat, lon in pts]


def path_length_km(path: list[list[float]]) -> float:
    return sum(haversine_km(p[1], p[0], q[1], q[0]) for p, q in zip(path, path[1:]))


@dataclass
class Segment:
    a: str
    b: str
    mode: str
    days: float
    std: float
    cost: float
    dwell: float
    km: float
    tags: list[str]
    path: list[list[float]]
    weather_zone: str | None = None
    note: str | None = None

    def as_dict(self) -> dict:
        return {
            "from": self.a, "to": self.b,
            "from_name": NODES[self.a]["name"], "to_name": NODES[self.b]["name"],
            "mode": self.mode, "mode_label": MODE_LABEL[self.mode],
            "days": self.days, "dwell": self.dwell, "std": self.std, "cost": self.cost,
            "km": round(self.km), "tags": self.tags, "path": self.path,
            "weather_zone": self.weather_zone, "note": self.note,
        }


@dataclass
class RouteOption:
    corridor_id: str
    name: str
    color: str
    summary: str
    nodes: list[str]
    segments: list[Segment] = field(default_factory=list)

    @property
    def base_days(self) -> float:
        return sum(s.days + s.dwell for s in self.segments)

    @property
    def base_cost(self) -> float:
        return sum(s.cost for s in self.segments)

    @property
    def km(self) -> float:
        return sum(s.km for s in self.segments)

    @property
    def tags(self) -> set[str]:
        return {t for s in self.segments for t in s.tags}

    def geometry(self) -> list[list[float]]:
        coords: list[list[float]] = []
        for s in self.segments:
            coords.extend(s.path if not coords else s.path[1:])
        return coords


def build_segment(a: str, b: str) -> Segment:
    e = edge(a, b)
    path = segment_path(a, b)
    return Segment(a=a, b=b, mode=e["mode"], days=e["days"], std=e["std"], cost=e["cost"],
                   dwell=e.get("dwell", 0.3), km=path_length_km(path), tags=list(e.get("tags", [])),
                   path=path, weather_zone=e.get("weather_zone"), note=e.get("note"))


def route_options(origin: str, destination: str) -> list[RouteOption]:
    """Verilən istiqamət üçün bütün dəhliz variantlarını qaytarır (dublikatlar çıxarılır)."""
    seen: set[tuple[str, ...]] = set()
    options: list[RouteOption] = []
    for c in CORRIDORS:
        nodes = c["nodes"]
        if origin in nodes and destination in nodes:
            i, j = nodes.index(origin), nodes.index(destination)
            if i < j:
                sl = tuple(nodes[i:j + 1])
                if sl in seen:
                    continue
                seen.add(sl)
                opt = RouteOption(c["id"], c["name"], c["color"], c["summary"], list(sl))
                opt.segments = [build_segment(a, b) for a, b in zip(sl, sl[1:])]
                options.append(opt)
    return options


def network_geojson() -> dict:
    """Xəritədə bütün şəbəkəni çəkmək üçün."""
    feats = []
    for (a, b), e in EDGES.items():
        feats.append({
            "type": "Feature",
            "properties": {"id": f"{a}-{b}", "from": a, "to": b, "mode": e["mode"],
                           "from_name": NODES[a]["name"], "to_name": NODES[b]["name"]},
            "geometry": {"type": "LineString", "coordinates": segment_path(a, b)},
        })
    nodes = [{
        "type": "Feature",
        "properties": {"id": k, **{kk: vv for kk, vv in v.items() if kk not in ("lat", "lon")}},
        "geometry": {"type": "Point", "coordinates": [v["lon"], v["lat"]]},
    } for k, v in NODES.items()]
    return {"edges": {"type": "FeatureCollection", "features": feats},
            "nodes": {"type": "FeatureCollection", "features": nodes}}
