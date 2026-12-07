"""SQLite saxlama qatı. Hər sətirdə company_id var: multi-tenant izolyasiya burada təmin olunur.

Qayda: bu moduldakı heç bir funksiya company_id olmadan yük sətirlərini oxumur.
"""
from __future__ import annotations

import hashlib
import json
import os
import sqlite3
import threading
from datetime import datetime, timedelta, timezone
from pathlib import Path

from app.config import RUNTIME_DIR

DB_PATH: Path = RUNTIME_DIR / "corridoriq.db"
_lock = threading.Lock()

COMPANIES = [
    {"id": "caspian-freight", "name": "Caspian Freight Logistics", "kind": "Logistika operatoru",
     "api_key": "demo-caspian-7f3a", "color": "#2ee6c5"},
    {"id": "absheron-agro", "name": "Abşeron Aqro İxrac", "kind": "KOB · ixracatçı",
     "api_key": "demo-absheron-91c2", "color": "#ffb547"},
]

# (ref, şirkət, yük, konteyner, dəyər $, origin, destination, dəhliz, neçə gün əvvəl yola düşüb, son tarix günü)
SEED_SHIPMENTS = [
    ("CFL-2611", "caspian-freight", "Elektronika (noutbuk, smartfon)", 2, 640000, "xian", "duisburg", "mc_btk", 9.5, 30),
    ("CFL-2614", "caspian-freight", "Günəş panelləri", 4, 310000, "xian", "duisburg", "mc_poti", 6.0, 31),
    ("CFL-2620", "caspian-freight", "Avtomobil ehtiyat hissələri", 3, 420000, "xian", "istanbul", "mc_btk", 3.2, 25),
    ("CFL-2622", "caspian-freight", "Tekstil", 2, 150000, "xian", "duisburg", "sea_eu", 18.0, 42),
    ("CFL-2625", "caspian-freight", "Sənaye avadanlığı", 1, 880000, "xian", "alat", "mc_tkm", 5.5, 19),
    ("CFL-2627", "caspian-freight", "Məişət texnikası", 3, 270000, "mumbai", "alat", "instc", 4.0, 15),
    ("CFL-2630", "caspian-freight", "Kimyəvi xammal", 2, 190000, "almaty", "istanbul", "mc_btk", 1.0, 19),
    ("CFL-2633", "caspian-freight", "Tibbi avadanlıq", 1, 520000, "mumbai", "duisburg", "sea_in_eu", 12.0, 28),
    ("AAI-0412", "absheron-agro", "Təzə meyvə (soyuducu konteyner)", 1, 68000, "alat", "duisburg", "mc_btk", 2.5, 15),
    ("AAI-0415", "absheron-agro", "Fındıq", 2, 210000, "alat", "istanbul", "mc_btk", 1.2, 9),
    ("AAI-0418", "absheron-agro", "Qablaşdırma materialı (idxal)", 1, 42000, "xian", "alat", "mc_btk", 7.0, 18),
]


def _conn() -> sqlite3.Connection:
    c = sqlite3.connect(DB_PATH, check_same_thread=False)
    c.row_factory = sqlite3.Row
    return c


def _hash(key: str) -> str:
    return hashlib.sha256(key.encode()).hexdigest()


SEED_IDS = {row[0] for row in SEED_SHIPMENTS}


def init_db(reset: bool = False) -> None:
    with _lock, _conn() as c:
        if reset:
            c.executescript("DROP TABLE IF EXISTS shipments; DROP TABLE IF EXISTS companies; DROP TABLE IF EXISTS plans;")
        c.executescript(
            """
            CREATE TABLE IF NOT EXISTS companies(
                id TEXT PRIMARY KEY, name TEXT, kind TEXT, key_hash TEXT UNIQUE, color TEXT);
            CREATE TABLE IF NOT EXISTS shipments(
                id TEXT PRIMARY KEY, company_id TEXT NOT NULL REFERENCES companies(id),
                cargo TEXT, containers INTEGER, value_usd REAL, origin TEXT, destination TEXT,
                corridor_id TEXT, departed_at TEXT, deadline_days REAL, meta TEXT);
            CREATE INDEX IF NOT EXISTS ix_ship_company ON shipments(company_id);
            CREATE TABLE IF NOT EXISTS plans(
                id INTEGER PRIMARY KEY AUTOINCREMENT, company_id TEXT NOT NULL, ts TEXT, data TEXT);
            CREATE INDEX IF NOT EXISTS ix_plans_company ON plans(company_id);
            """
        )
        cols = {r[1] for r in c.execute("PRAGMA table_info(shipments)").fetchall()}
        if "route_nodes" not in cols:  # köhnə bazalar üçün miqrasiya
            c.execute("ALTER TABLE shipments ADD COLUMN route_nodes TEXT")
        if c.execute("SELECT COUNT(*) FROM companies").fetchone()[0] == 0:
            for co in COMPANIES:
                c.execute("INSERT INTO companies VALUES(?,?,?,?,?)",
                          (co["id"], co["name"], co["kind"], _hash(co["api_key"]), co["color"]))
        now = datetime.now(timezone.utc)
        if c.execute("SELECT COUNT(*) FROM shipments").fetchone()[0] == 0:
            for ref, comp, cargo, cont, val, o, d, cor, ago, dl in SEED_SHIPMENTS:
                c.execute("INSERT INTO shipments(id,company_id,cargo,containers,value_usd,origin,destination,"
                          "corridor_id,departed_at,deadline_days,meta) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                          (ref, comp, cargo, cont, val, o, d, cor, (now - timedelta(days=ago)).isoformat(), dl,
                           json.dumps({})))
        elif not os.environ.get("CIQ_FREEZE_DEMO"):
            # Demo saatı: hər işə salınmada nümunə yüklər eyni mövqeyə qaytarılır (vaxt keçdikcə hamısı "çatıb" olmasın)
            for ref, *_rest, ago, _dl in SEED_SHIPMENTS:
                c.execute("UPDATE shipments SET departed_at=? WHERE id=?", ((now - timedelta(days=ago)).isoformat(), ref))


def company_by_key(api_key: str | None) -> dict | None:
    if not api_key:
        return None
    with _conn() as c:
        row = c.execute("SELECT id,name,kind,color FROM companies WHERE key_hash=?", (_hash(api_key),)).fetchone()
    return dict(row) if row else None


def list_companies_public() -> list[dict]:
    """Demo giriş ekranı üçün: şirkət adları və demo açarlar (real sistemdə bu endpoint olmaz)."""
    return [{"id": c["id"], "name": c["name"], "kind": c["kind"], "color": c["color"], "demo_key": c["api_key"]}
            for c in COMPANIES]


def shipments_for(company_id: str) -> list[dict]:
    with _conn() as c:
        rows = c.execute("SELECT * FROM shipments WHERE company_id=? ORDER BY departed_at", (company_id,)).fetchall()
    return [dict(r) for r in rows]


def shipment_for(company_id: str, shipment_id: str) -> dict | None:
    """Sətir səviyyəsində izolyasiya: başqa şirkətin yükü heç vaxt qaytarılmır."""
    with _conn() as c:
        row = c.execute("SELECT * FROM shipments WHERE company_id=? AND id=?", (company_id, shipment_id)).fetchone()
    return dict(row) if row else None


def shipment_owner(shipment_id: str) -> str | None:
    """Yalnız təhlükəsizlik jurnalı üçün: icazəsiz cəhdin hədəfini qeyd etmək."""
    with _conn() as c:
        row = c.execute("SELECT company_id FROM shipments WHERE id=?", (shipment_id,)).fetchone()
    return row[0] if row else None


def add_shipment(company_id: str, data: dict) -> dict:
    with _lock, _conn() as c:
        n = c.execute("SELECT COUNT(*) FROM shipments WHERE company_id=?", (company_id,)).fetchone()[0]
        prefix = "CFL" if company_id.startswith("caspian") else "AAI"
        sid = f"{prefix}-{3000 + n}"
        while c.execute("SELECT 1 FROM shipments WHERE id=?", (sid,)).fetchone():
            n += 1
            sid = f"{prefix}-{3000 + n}"
        c.execute("INSERT INTO shipments(id,company_id,cargo,containers,value_usd,origin,destination,corridor_id,"
                  "departed_at,deadline_days,meta) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                  (sid, company_id, data["cargo"], data["containers"], data["value_usd"], data["origin"],
                   data["destination"], data["corridor_id"], datetime.now(timezone.utc).isoformat(),
                   data["deadline_days"], json.dumps({})))
    return shipment_for(company_id, sid)


def set_route(company_id: str, shipment_id: str, corridor_id: str, nodes: list[str], note: dict) -> dict | None:
    """Yenidən yönləndirmə: yalnız həmin şirkətin yükü dəyişir (WHERE company_id)."""
    with _lock, _conn() as c:
        row = c.execute("SELECT meta FROM shipments WHERE company_id=? AND id=?", (company_id, shipment_id)).fetchone()
        if not row:
            return None
        meta = json.loads(row[0] or "{}")
        meta.setdefault("reroutes", []).append(note)
        c.execute("UPDATE shipments SET corridor_id=?, route_nodes=?, meta=? WHERE company_id=? AND id=?",
                  (corridor_id, json.dumps(nodes), json.dumps(meta, ensure_ascii=False), company_id, shipment_id))
    return shipment_for(company_id, shipment_id)


def reset_demo(company_id: str) -> dict:
    """Demo vəziyyətini bərpa edir: nümunə yüklərin ilkin marşrutu, demo zamanı əlavə edilən yüklər silinir."""
    seeds = {r[0]: r for r in SEED_SHIPMENTS if r[1] == company_id}
    now = datetime.now(timezone.utc)
    with _lock, _conn() as c:
        ids = [r[0] for r in c.execute("SELECT id FROM shipments WHERE company_id=?", (company_id,)).fetchall()]
        removed = [i for i in ids if i not in seeds]
        for i in removed:
            c.execute("DELETE FROM shipments WHERE company_id=? AND id=?", (company_id, i))
        for ref, _co, _cargo, _cont, _val, _o, _d, cor, ago, _dl in seeds.values():
            c.execute("UPDATE shipments SET corridor_id=?, route_nodes=NULL, meta=?, departed_at=? WHERE company_id=? AND id=?",
                      (cor, json.dumps({}), (now - timedelta(days=ago)).isoformat(), company_id, ref))
    return {"removed": removed, "restored": len(seeds)}


def add_plan(company_id: str, data: dict) -> None:
    with _lock, _conn() as c:
        c.execute("INSERT INTO plans(company_id, ts, data) VALUES(?,?,?)",
                  (company_id, datetime.now(timezone.utc).isoformat(), json.dumps(data, ensure_ascii=False)))


def plans_for(company_id: str, limit: int = 30) -> list[dict]:
    with _conn() as c:
        rows = c.execute("SELECT id, ts, data FROM plans WHERE company_id=? ORDER BY id DESC LIMIT ?",
                         (company_id, limit)).fetchall()
    return [{"id": r["id"], "ts": r["ts"], **json.loads(r["data"])} for r in rows]
