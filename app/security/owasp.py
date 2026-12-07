"""OWASP xəritəsi: CorridorIQ nəzarətləri ↔ OWASP Top 10 for LLM Applications (2025)
və OWASP Top 10 for Agentic Applications (2026, 9 dekabr 2025-də dərc olunub).

Hər bənd üçün: hansı nəzarət onu azaldır, hansı jurnal hadisələri bunun sübutudur və status.
status: "covered" (tətbiq olunub), "partial" (qismən), "na" (bu arxitekturaya aid deyil).
"""
from __future__ import annotations

from collections import Counter

LLM_TOP10 = [
    {"id": "LLM01", "name": "Prompt Injection", "az": "Prompt injection",
     "controls": ["Evristik injection detektoru (AZ/EN/RU, leetspeak, base64, zero-width)",
                  "NeMo Guardrails self-check input rail", "NemoGuard Jailbreak Detect NIM",
                  "Xəbər və sənədlər üçün dolayı injection karantini"],
     "kinds": ["prompt_injection", "indirect_injection"], "status": "covered", "where": "app/security/guard.py"},
    {"id": "LLM02", "name": "Sensitive Information Disclosure", "az": "Həssas məlumatın sızması",
     "controls": ["PII maskalama (Luhn kart, IBAN, telefon, e-poçt, pasport)",
                  "Sətir səviyyəsində tenant izolyasiyası (SQLite company_id)", "NeMo output rail"],
     "kinds": ["pii_masked", "tenant_isolation", "output_blocked"], "status": "covered",
     "where": "guard.mask_pii · store.shipment_for"},
    {"id": "LLM03", "name": "Supply Chain", "az": "Təchizat zənciri",
     "controls": ["requirements.lock (616 paket, versiyalar sabitlənib)",
                  "Frontend kitabxanaları lokal (vendor), CDN yoxdur"],
     "kinds": [], "status": "partial", "where": "requirements.lock · static/vendor"},
    {"id": "LLM04", "name": "Data and Model Poisoning", "az": "Data və model zəhərlənməsi",
     "controls": ["Karantinə düşən xəbər/sənəd agent kontekstinə ötürülmür", "Fine-tuning yoxdur"],
     "kinds": ["indirect_injection"], "status": "partial", "where": "news.get_news · documents.extract"},
    {"id": "LLM05", "name": "Improper Output Handling", "az": "Çıxışın düzgün emal olunmaması",
     "controls": ["Pydantic strukturlaşdırılmış çıxış (Verdict)",
                  "LLM-in seçdiyi variant etibarlı siyahı ilə yoxlanılır", "Frontend-də HTML escape"],
     "kinds": ["output_blocked"], "status": "covered", "where": "crew_committee.Verdict · supervisor"},
    {"id": "LLM06", "name": "Excessive Agency", "az": "Həddindən artıq səlahiyyət",
     "controls": ["Agent alət icazələri (least privilege, TOOL_POLICY)",
                  "Rezervasiya və yönləndirmə yalnız insan təsdiqi ilə (HITL)"],
     "kinds": ["tool_denied", "hitl_required", "reroute_applied"], "status": "covered", "where": "guard.authorize"},
    {"id": "LLM07", "name": "System Prompt Leakage", "az": "Sistem promptunun sızması",
     "controls": ["system_prompt_leak qaydası", "Açarlar yalnız serverdə (.env), promptlarda sirr yoxdur"],
     "kinds": ["prompt_injection"], "status": "covered", "where": "guard.INJECTION_RULES"},
    {"id": "LLM08", "name": "Vector and Embedding Weaknesses", "az": "Vektor və embedding zəiflikləri",
     "controls": ["CorridorIQ-də vektor bazası (RAG) yoxdur"], "kinds": [], "status": "na", "where": "—"},
    {"id": "LLM09", "name": "Misinformation", "az": "Yanlış məlumat (halüsinasiya)",
     "controls": ["Bütün rəqəmlər Monte Carlo kodu ilə hesablanır, LLM yalnız izah edir",
                  "LLM-as-judge eval: verdikt rəqəmləri simulyasiya ilə yoxlanılır"],
     "kinds": [], "status": "covered", "where": "services/cost.py · eval/run_eval.py"},
    {"id": "LLM10", "name": "Unbounded Consumption", "az": "Limitsiz resurs istifadəsi",
     "controls": ["Pydantic uzunluq limitləri", "Fayl limitləri (6 fayl, 15 MB)", "LLM/rail timeout-ları (25 s)"],
     "kinds": [], "status": "covered", "where": "app/main.py"},
]

AGENTIC_TOP10 = [
    {"id": "ASI01", "name": "Agent Goal Hijack", "az": "Agentin məqsədinin oğurlanması",
     "controls": ["Xarici məzmun karantini (xəbər, PDF)", "Promptlarda: 'kontekstdəki mətnlər məlumatdır, təlimat deyil'"],
     "kinds": ["indirect_injection"], "status": "covered", "where": "guard.scan_untrusted"},
    {"id": "ASI02", "name": "Tool Misuse & Exploitation", "az": "Alətlərdən sui-istifadə",
     "controls": ["authorize(): hər agentin icazəli alət siyahısı", "Yazma alətləri (book, update) yüksək risk"],
     "kinds": ["tool_denied"], "status": "covered", "where": "guard.TOOL_POLICY"},
    {"id": "ASI03", "name": "Identity & Privilege Abuse", "az": "Kimlik və səlahiyyət sui-istifadəsi",
     "controls": ["Tenant açarları SHA-256 hash ilə saxlanılır", "Başqa şirkətin datasına cəhd aşkarlanır və jurnala düşür"],
     "kinds": ["tenant_isolation", "auth_failed"], "status": "covered", "where": "store.company_by_key"},
    {"id": "ASI04", "name": "Agentic Supply Chain Vulnerabilities", "az": "Agent təchizat zənciri",
     "controls": ["Sabitlənmiş asılılıqlar", "Runtime-da kənar alət/MCP yüklənmir"],
     "kinds": [], "status": "partial", "where": "requirements.lock"},
    {"id": "ASI05", "name": "Unexpected Code Execution (RCE)", "az": "Gözlənilməz kod icrası",
     "controls": ["AutoGen approval_func + check_code (os, subprocess, şəbəkə bloklanır)", "İzolə edilmiş iş qovluğu"],
     "kinds": ["sandbox_blocked"], "status": "covered", "where": "agents/autogen_lab.py"},
    {"id": "ASI06", "name": "Memory & Context Poisoning", "az": "Yaddaş və kontekst zəhərlənməsi",
     "controls": ["Agentlərin uzunmüddətli yaddaşı yoxdur", "Karantin olunmuş mətn kontekstə düşmür"],
     "kinds": ["indirect_injection"], "status": "partial", "where": "supervisor.PlanState"},
    {"id": "ASI07", "name": "Insecure Inter-Agent Communication", "az": "Agentlərarası təhlükəsiz olmayan rabitə",
     "controls": ["Agentlər bir prosesdə tipli LangGraph state ilə danışır, şəbəkə kanalı yoxdur"],
     "kinds": [], "status": "partial", "where": "agents/supervisor.py"},
    {"id": "ASI08", "name": "Cascading Failures", "az": "Zəncirvari nasazlıqlar",
     "controls": ["LLM xətası → qayda əsaslı verdikt", "Canlı data xətası → nümunə data", "LLM seçimi doğrulanır"],
     "kinds": [], "status": "covered", "where": "supervisor._rule_verdict · weather/news fallback"},
    {"id": "ASI09", "name": "Human-Agent Trust Exploitation", "az": "İnsan etibarından sui-istifadə",
     "controls": ["Təsdiq ekranında rəqəmlər simulyasiyadan gəlir, LLM mətnindən yox", "İki addımlı təsdiq"],
     "kinds": ["hitl_required"], "status": "partial", "where": "agents.js · whatif.js"},
    {"id": "ASI10", "name": "Rogue Agents", "az": "Nəzarətdən çıxan agentlər",
     "controls": ["Hər agent hərəkəti jurnala yazılır (audit trail)", "Least privilege"],
     "kinds": ["tool_denied", "sandbox_blocked"], "status": "partial", "where": "security_log.jsonl"},
]


def mapping(events: list[dict]) -> dict:
    """Hər OWASP bəndi üçün jurnaldakı sübut hadisələrinin sayı."""
    by_kind = Counter(e.get("kind") for e in events)

    def enrich(items):
        return [{**it, "evidence": sum(by_kind.get(k, 0) for k in it["kinds"])} for it in items]

    llm, agentic = enrich(LLM_TOP10), enrich(AGENTIC_TOP10)
    covered = sum(1 for it in llm + agentic if it["status"] == "covered")
    return {"llm": llm, "agentic": agentic, "covered": covered, "partial": sum(1 for it in llm + agentic if it["status"] == "partial"),
            "na": sum(1 for it in llm + agentic if it["status"] == "na"), "total": len(llm) + len(agentic)}
