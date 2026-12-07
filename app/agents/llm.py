"""LLM köməkçiləri (OpenAI). Açar yoxdursa və ya xəta olarsa None qaytarır, çağıran tərəf demo məntiqinə keçir."""
from __future__ import annotations

import json
import logging
import time

from app import config

log = logging.getLogger("corridoriq.llm")
_LAST_ERROR: dict = {}


def last_error() -> dict:
    return dict(_LAST_ERROR)


def explain_error(err: str) -> str:
    """OpenAI xətasını adi dildə izah edir (istifadəçiyə 'açar qoy' əvəzinə əsl səbəb)."""
    e = (err or "").lower()
    if "insufficient_quota" in e or "exceeded your current quota" in e:
        return "OpenAI hesabında kredit bitib (insufficient_quota). Groq açarı əlavə edin və ya balansı artırın."
    if "401" in e or "invalid_api_key" in e or "incorrect api key" in e or "authentication" in e:
        return "Açar qəbul olunmadı (401). Açar silinib və ya səhv kopyalanıb; yenisini yaradıb .env faylına yazın."
    if "model_not_found" in e or "does not exist" in e or "404" in e:
        return "Seçilmiş model bu açarla əlçatan deyil (.env-də GROQ_MODEL / OPENAI_MODEL-i yoxlayın)."
    if "429" in e or "rate limit" in e:
        return "Sorğu limiti dolub (429). Bir dəqiqə sonra yenidən yoxlayın."
    if "connect" in e or "timeout" in e or "timed out" in e:
        return "AI serverinə qoşulmaq olmadı: internet bağlantısını yoxlayın."
    return f"AI xətası: {err[:160]}"


async def self_test() -> dict:
    """Server işə düşəndə açarı kiçik sorğu ilə yoxlayır; nəticə terminala yazılır."""
    if not config.LLM_ENABLED:
        return {"ok": False, "reason": "GROQ_API_KEY və ya OPENAI_API_KEY .env faylında yoxdur"}
    name = "Groq" if config.LLM_PROVIDER == "groq" else "OpenAI"
    try:
        from openai import AsyncOpenAI

        client = AsyncOpenAI(api_key=config.LLM_API_KEY, base_url=config.LLM_BASE_URL, timeout=20)
        await client.chat.completions.create(model=config.LLM_MODEL, max_tokens=16,
                                             messages=[{"role": "user", "content": "ping"}])
        _LAST_ERROR.clear()
        models = []
        try:
            models = sorted(m.id for m in (await client.models.list()).data)
        except Exception:  # noqa: BLE001
            pass
        return {"ok": True, "reason": f"{name} işləyir ({config.LLM_MODEL})", "models": models[:60]}
    except Exception as exc:  # noqa: BLE001
        err = f"{type(exc).__name__}: {str(exc)[:300]}"
        _LAST_ERROR.update({"where": "self_test", "error": err})
        return {"ok": False, "reason": explain_error(err), "error": err}


def _chat_model(temperature: float = 0.2, model: str | None = None):
    from langchain_openai import ChatOpenAI

    return ChatOpenAI(model=model or config.LLM_MODEL, temperature=temperature, api_key=config.LLM_API_KEY,
                      base_url=config.LLM_BASE_URL, timeout=45, max_retries=1)


async def chat_json(system: str, user: str, temperature: float = 0.2) -> dict | None:
    if not config.LLM_ENABLED:
        return None
    try:
        model = _chat_model(temperature).bind(response_format={"type": "json_object"})
        t0 = time.perf_counter()
        msg = await model.ainvoke([("system", system), ("user", user)])
        data = json.loads(msg.content)
        data["_latency_ms"] = round((time.perf_counter() - t0) * 1000)
        return data
    except Exception as exc:  # noqa: BLE001
        _LAST_ERROR.update({"where": "chat_json", "error": f"{type(exc).__name__}: {str(exc)[:200]}"})
        log.warning("LLM xətası: %s", exc)
        return None


async def chat_text(system: str, messages: list[tuple[str, str]], temperature: float = 0.3) -> str | None:
    if not config.LLM_ENABLED:
        return None
    models = [config.LLM_MODEL] + ([config.GROQ_FALLBACK_MODEL] if config.LLM_PROVIDER == "groq" else [])
    for m in models:
        try:
            msg = await _chat_model(temperature, m).ainvoke([("system", system), *messages])
            if msg.content and msg.content.strip():
                _LAST_ERROR.clear()
                return msg.content.strip()
        except Exception as exc:  # noqa: BLE001
            _LAST_ERROR.update({"where": "chat_text", "error": f"{type(exc).__name__}: {str(exc)[:200]}"})
    return None


async def vision_json(system: str, prompt: str, image_b64: str, mime: str) -> dict | None:
    if not config.OPENAI_API_KEY:  # şəkil oxuma yalnız OpenAI vision modeli ilə
        return None
    try:
        from openai import AsyncOpenAI

        client = AsyncOpenAI(api_key=config.OPENAI_API_KEY, timeout=60)
        r = await client.chat.completions.create(
            model=config.OPENAI_VISION_MODEL, response_format={"type": "json_object"}, temperature=0,
            messages=[{"role": "system", "content": system},
                      {"role": "user", "content": [{"type": "text", "text": prompt},
                                                   {"type": "image_url",
                                                    "image_url": {"url": f"data:{mime};base64,{image_b64}"}}]}])
        return json.loads(r.choices[0].message.content)
    except Exception as exc:  # noqa: BLE001
        _LAST_ERROR.update({"where": "vision_json", "error": f"{type(exc).__name__}: {str(exc)[:200]}"})
        return None
