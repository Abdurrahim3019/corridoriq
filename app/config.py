"""Mərkəzi konfiqurasiya: .env faylından açarları oxuyur və iş rejimini müəyyən edir."""
from __future__ import annotations

import os
from pathlib import Path

from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parent.parent
# override=True: terminalda köhnə/boş OPENAI_API_KEY ixrac olunubsa belə, .env-dəki açar istifadə olunur
load_dotenv(ROOT / ".env", override=True)

# CrewAI / OTEL telemetriyasını söndür (məlumat xaricə getməsin)
os.environ.setdefault("CREWAI_TELEMETRY_OPT_OUT", "true")
os.environ.setdefault("OTEL_SDK_DISABLED", "true")


def _env(name: str, default: str = "") -> str:
    value = os.getenv(name, default) or ""
    return value.strip()


OPENAI_API_KEY = _env("OPENAI_API_KEY")
OPENAI_MODEL = _env("OPENAI_MODEL", "gpt-4.1-mini")
OPENAI_VISION_MODEL = _env("OPENAI_VISION_MODEL", OPENAI_MODEL)

# Groq: OpenAI ilə uyğun API, çox sürətli; açar varsa əsas model Groq olur
GROQ_API_KEY = _env("GROQ_API_KEY")
GROQ_MODEL = _env("GROQ_MODEL", "openai/gpt-oss-120b")
GROQ_FALLBACK_MODEL = _env("GROQ_FALLBACK_MODEL", "openai/gpt-oss-20b")
GROQ_RAILS_MODEL = _env("GROQ_RAILS_MODEL", "qwen/qwen3.8-27b")
GROQ_BASE_URL = _env("GROQ_BASE_URL", "https://api.groq.com/openai/v1")
GROQ_STT_MODEL = _env("GROQ_STT_MODEL", "whisper-large-v3")

# Aktiv LLM təchizatçısı: LLM_PROVIDER=groq|openai (boşdursa: Groq açarı varsa groq)
LLM_PROVIDER = _env("LLM_PROVIDER", "groq" if GROQ_API_KEY else "openai").lower()
if LLM_PROVIDER == "groq" and GROQ_API_KEY:
    LLM_API_KEY, LLM_BASE_URL, LLM_MODEL = GROQ_API_KEY, GROQ_BASE_URL, GROQ_MODEL
else:
    LLM_PROVIDER = "openai"
    LLM_API_KEY, LLM_BASE_URL, LLM_MODEL = OPENAI_API_KEY, None, OPENAI_MODEL

LANGSMITH_API_KEY = _env("LANGSMITH_API_KEY")
LANGSMITH_PROJECT = _env("LANGSMITH_PROJECT", "corridoriq-5-month")

NVIDIA_API_KEY = _env("NVIDIA_API_KEY")
NVIDIA_BASE_URL = _env("NVIDIA_BASE_URL", "https://integrate.api.nvidia.com/v1")
NEMOGUARD_JAILBREAK_URL = _env(
    "NEMOGUARD_JAILBREAK_URL", "https://ai.api.nvidia.com/v1/security/nvidia/nemoguard-jailbreak-detect"
)
NEMOGUARD_SAFETY_MODEL = _env("NEMOGUARD_SAFETY_MODEL", "nvidia/llama-3.1-nemoguard-8b-content-safety")

# Səsli cavab: az-AZ-BabekNeural (kişi) və ya az-AZ-BanuNeural (qadın)
TTS_VOICE = _env("TTS_VOICE", "az-AZ-BabekNeural")
# Orta yaşlı, sakit kişi tembri: səs bir az qalın və tələsməyən
TTS_PITCH = _env("TTS_PITCH", "-14Hz")
TTS_RATE = _env("TTS_RATE", "-7%")

OLLAMA_HOST = _env("OLLAMA_HOST", "http://localhost:11434")
OLLAMA_MODEL = _env("OLLAMA_MODEL", "qwen2.5:1.5b")

USE_LIVE_DATA = _env("USE_LIVE_DATA", "true").lower() == "true"

if LANGSMITH_API_KEY:
    os.environ.setdefault("LANGSMITH_TRACING", "true")
    os.environ.setdefault("LANGSMITH_API_KEY", LANGSMITH_API_KEY)
    os.environ.setdefault("LANGSMITH_PROJECT", LANGSMITH_PROJECT)

LLM_ENABLED = bool(LLM_API_KEY)
MODE = "live" if LLM_ENABLED else "demo"

DATA_DIR = ROOT / "app" / "data"
RUNTIME_DIR = ROOT / "runtime"
RUNTIME_DIR.mkdir(exist_ok=True)


def status() -> dict:
    """Frontend-də göstərilən sistem vəziyyəti (açarların özü heç vaxt göstərilmir)."""
    return {
        "mode": MODE,
        "openai": bool(OPENAI_API_KEY),
        "groq": bool(GROQ_API_KEY),
        "provider": LLM_PROVIDER if LLM_ENABLED else None,
        "stt": bool(GROQ_API_KEY or OPENAI_API_KEY),
        "tts": True,
        "tts_voice": TTS_VOICE,
        "model": LLM_MODEL if LLM_ENABLED else None,
        "langsmith": bool(LANGSMITH_API_KEY),
        "nvidia_nemoguard": bool(NVIDIA_API_KEY),
        "live_data": USE_LIVE_DATA,
    }
