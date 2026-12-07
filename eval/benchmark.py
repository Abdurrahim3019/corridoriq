"""Model serving benchmark: lokal Ollama modeli ↔ OpenAI API (latency, tokens/sec, xərc).

Kursda bu dərs vLLM + NVIDIA GPU ilə keçilib. Mac M4-də NVIDIA GPU olmadığı üçün eyni metodologiya
OpenAI-uyğun endpoint verən Ollama ilə tətbiq olunur (vLLM də eyni /v1/chat/completions interfeysini verir:
GPU serveriniz olduqda yalnız BASE_URL-i dəyişin).

    ollama pull qwen2.5:1.5b
    python -m eval.benchmark --n 10
"""
from __future__ import annotations

import argparse
import asyncio
import json
import statistics
import time

import httpx

from app import config

PROMPTS = [
    "Xəzərdə güclü külək: Aktau–Ələt bərə reysləri 48 saatlıq təxirə salındı. Risk səviyyəsi?",
    "Bakı limanında konteyner aşırması rekord həddə çatıb. Risk səviyyəsi?",
    "Qırmızı dənizdə gəmiyə hücum oldu. Bu Orta Dəhlizə necə təsir edər? Qısa cavab ver.",
    "Konteyner nömrəsi MSKU1234565 düzgündürmü? ISO 6346 nədir, bir cümlə ilə izah et.",
]
SYSTEM = "Sən logistika analitikisən. Qısa (2-3 cümlə) Azərbaycan dilində cavab ver."
PRICE_PER_1M = {"gpt-4.1-mini": (0.40, 1.60)}  # $ giriş / çıxış (təxmini, platform.openai.com/pricing ilə yoxlayın)


async def call(base: str, model: str, key: str | None, prompt: str) -> dict:
    headers = {"Authorization": f"Bearer {key}"} if key else {}
    t0 = time.perf_counter()
    first = None
    toks = 0
    async with httpx.AsyncClient(timeout=120) as c:
        async with c.stream("POST", f"{base}/chat/completions", headers=headers, json={
            "model": model, "stream": True, "temperature": 0, "max_tokens": 160,
            "stream_options": {"include_usage": True},
            "messages": [{"role": "system", "content": SYSTEM}, {"role": "user", "content": prompt}]}) as r:
            r.raise_for_status()
            usage = None
            async for line in r.aiter_lines():
                if not line.startswith("data:") or line.strip() == "data: [DONE]":
                    continue
                d = json.loads(line[5:])
                if d.get("usage"):
                    usage = d["usage"]
                if d.get("choices") and d["choices"][0].get("delta", {}).get("content"):
                    if first is None:
                        first = time.perf_counter()
                    toks += 1
    total = time.perf_counter() - t0
    out_toks = (usage or {}).get("completion_tokens", toks)
    gen_time = total - ((first or t0) - t0)
    return {"ttft_ms": round(((first or t0) - t0) * 1000), "total_ms": round(total * 1000), "out_tokens": out_toks,
            "tok_s": round(out_toks / gen_time, 1) if gen_time > 0 else None, "in_tokens": (usage or {}).get("prompt_tokens")}


async def bench(name: str, base: str, model: str, key: str | None, n: int) -> dict | None:
    runs = []
    for i in range(n):
        try:
            runs.append(await call(base, model, key, PROMPTS[i % len(PROMPTS)]))
        except Exception as exc:  # noqa: BLE001
            print(f"  {name}: xəta ({type(exc).__name__}: {str(exc)[:120]})")
            return None
    lat = [r["total_ms"] for r in runs]
    res = {"name": name, "model": model, "n": n, "p50_ms": round(statistics.median(lat)),
           "p95_ms": round(sorted(lat)[max(0, int(len(lat) * 0.95) - 1)]),
           "ttft_p50_ms": round(statistics.median(r["ttft_ms"] for r in runs)),
           "tok_s": round(statistics.mean(r["tok_s"] for r in runs if r["tok_s"]), 1)}
    if model in PRICE_PER_1M:
        pi, po = PRICE_PER_1M[model]
        cost = sum((r["in_tokens"] or 0) * pi / 1e6 + r["out_tokens"] * po / 1e6 for r in runs) / n
        res["usd_per_1000_calls"] = round(cost * 1000, 3)
    else:
        res["usd_per_1000_calls"] = 0.0
    return res


async def main(n: int) -> None:
    results = []
    print(f"Benchmark: {n} sorğu / model\n")
    r = await bench("Lokal · Ollama (OpenAI-uyğun endpoint)", f"{config.OLLAMA_HOST}/v1", config.OLLAMA_MODEL, None, n)
    if r:
        results.append(r)
    if config.OPENAI_API_KEY:
        r = await bench("Bulud · OpenAI API", "https://api.openai.com/v1", config.OPENAI_MODEL, config.OPENAI_API_KEY, n)
        if r:
            results.append(r)
    print(f"{'endpoint':<42}{'p50 ms':>9}{'p95 ms':>9}{'TTFT':>8}{'tok/s':>8}{'$ / 1000':>10}")
    for r in results:
        print(f"{r['name']:<42}{r['p50_ms']:>9}{r['p95_ms']:>9}{r['ttft_p50_ms']:>8}{r['tok_s']:>8}{r['usd_per_1000_calls']:>10}")
    (config.RUNTIME_DIR / "benchmark.json").write_text(json.dumps(results, ensure_ascii=False, indent=2), encoding="utf-8")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--n", type=int, default=8)
    asyncio.run(main(ap.parse_args().n))
