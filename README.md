# 🚢 CorridorIQ: Orta Dəhliz üçün AI logistika idarəetmə mərkəzi

> LTC Lab · AI Engineering · 5-ci ay layihəsi · Əbdürrəhim Sadıq

Çin–Avropa yükləri Azərbaycan üzərindən (Xəzər bərəsi, Bakı–Tbilisi–Qars, Qara dəniz) keçir. Bu dəhlizdə
gecikmələr proqnozlaşdırılmır: bərə gözləməsi, sərhəd tıxacı, hava, sanksiya riski. CorridorIQ hər seqmenti
canlı izləyir, AI agent komandası marşrutları müqayisə edir, gecikmənin şirkətə **neçəyə başa gələcəyini** hesablayır,
gömrük sənədlərini yük yola düşməzdən əvvəl yoxlayır və bütün bunları çoxqatlı təhlükəsizlik qalxanı arxasında edir.

## Bölmələr

| Bölmə | Nə edir | Vizual |
|---|---|---|
| **Kapitan körpüsü** | Ana səhifə, canlı Xəzər dalğa/külək datası, ümumi status | 3D okean (Gerstner dalğaları), konteyner gəmisi, radar, ECDIS, gün/gecə/fırtına rejimləri |
| **Ələt limanı** (3D rəqəmsal əkiz) | Konteynerin gəmidən qatara yolu: STS kranları boşaldır, traktorlar daşıyır, RTG yığır, bərə yanalır, qatar Tbilisi–Qars istiqamətinə yola düşür; Ələtdən keçən yüklər, bərə növbəsi modeli | Three.js səhnə, əks olunan su, gün/qürub/gecə, kamera nöqtələri, addım-addım izah |
| **Nəzarət mərkəzi** | **3D qlobus** (real vaxta görə gecə/gündüz, şəhər işıqları, buludlar, atmosfer) və ya 2D xəritə; sadə dildə AI xülasəsi; **Yüklər / İstisnalar / Qovşaqlar** sekmeleri; axtarış və risk filtri; hər yük üçün **ETA intervalı (P10–P90)**, vaxtında çatma ehtimalı, **mərhələ xətti** (plan ↔ proqnoz), gecikmə xərci, AZ/EN **müştəri bildirişi** qaralaması | ECDIS üslublu xəritə, qat açarları, hərəkət edən gəmi və qatarlar |
| **Agent komandası** | LangGraph supervisor + CrewAI komitəsi + AutoGen laboratoriyası; **canlı agent trace** (Gantt), variantların **müqayisə cədvəli**, çap olunan **PDF hesabat** | Holoqrafik masa, canlı terminallar, Monte Carlo histoqramları |
| **Sənəd AI** | İnvoys / qablaşdırma siyahısı / CMR çarpaz yoxlaması, ISO 6346, HS kodu, ikili təyinat; **sahə-sahə müqayisə** | **pdf.js ilə əsl PDF**, tapılan sahələrin üzərində rəngli çərçivələr, ağ rəngli gizli mətni göstərən **"Rentgen" rejimi** |
| **Simulyator** | "Nə olarsa?": liman bağlanır, fırtına, sərhəd tıxacı, Qırmızı dəniz; yük üzrə zərər qrafiki; **yönləndirməni insan təsdiqi ilə real tətbiq etmək** (HITL) | Fırtına buludu və şimşək, bağlı liman halqaları, yenidən çəkilən marşrut |
| **Təhlükəsizlik** | Hücum poliqonu, **3D enerji qalxanı** (hücum dayandığı qatda partlayır); **avtomatik red-team** (51 ssenari, AZ/EN/RU, obfuskasiya); **OWASP LLM Top 10 (2025)** və **OWASP Agentic Top 10 (2026)** xəritəsi; təhdid xronologiyası; agent icazə matrisi | Qalxan animasiyası, deteksiya matrisi |
| **Analitika & Eval** (yeni) | Portfelin vaxtında çatma proqnozu, gecikmə xərci, CO₂; golden dataset üzrə **Precision / Recall / F1** və qarışıqlıq matrisi (düymə ilə); **serving benchmark** (p50/p95); plan tarixçəsi | Son tarixə nisbətən ETA intervalları diaqramı, dəhliz və CO₂ qrafikləri |

**Bütün sayt üçün:** 🎙 **səsli dispetçer** (mikrofona danış → AI səslə cavab verir; OpenAI açarı ilə gpt-4o-mini-transcribe + TTS, açarsız brauzerin Web Speech API-si) · **Sadə / Ekspert** rejimi (texniki cədvəllər istəyəndə görünür) · hər səhifədə 3 addımlıq "necə istifadə etməli?" izahı (`H`) · `⌘K` komanda paneli (səhifə, yük, ssenari, əmr axtarışı) · 🔔 bildiriş mərkəzi (istisnalar, hava, təhlükəsizlik) · aşağıda status zolağı (API gecikməsi, LLM rejimi, aktiv qalxan qatları, data mənbələri) · klaviatura qısayolları (`1`–`8`, `N`, `T`, `H`, `?`) · **Təqdimat rejimi** (`T`): layihəni müəllimə 9 addımda avtomatik göstərən bələdçili tur.

## Sillabus ↔ kod

| Mövzu | Harada |
|---|---|
| **Multi-Agent LangGraph**: supervisor, handoff, `Command`, subgraph | `app/agents/supervisor.py`: `dispatcher` → `Command(goto=…)`, `intel` subgraph (hava ∥ xəbər → fuse), `get_stream_writer()` ilə canlı hadisələr |
| **CrewAI**: rol əsaslı komanda | `app/agents/crew_committee.py`: Risk direktoru, CFO, Əməliyyat direktoru, Sədr → Pydantic `Verdict` |
| **AutoGen**: söhbət əsaslı agentlər + kod icrası | `app/agents/autogen_lab.py`: `AssistantAgent` + `CodeExecutorAgent` + `approval_func` (təhlükəli kod bloklanır) |
| **NeMo Guardrails + Colang** | `guardrails/config.yml`, `prompts.yml`, `rails.co`: self-check input/output rail |
| **NemoGuard NIM** (Jailbreak Detect, Content Safety) | `app/security/guard.py` → `nemoguard_jailbreak`, `nemoguard_content_safety` |
| **Agent təhlükəsizliyi**: prompt injection, icazələr, məlumat izolyasiyası | `guard.py`: PII maskalama, injection detektoru, dolayı injection karantini (xəbər/sənəd), `TOOL_POLICY` (least privilege), `store.py`: sətir səviyyəsində tenant izolyasiyası, insan təsdiqi (HITL) |
| **Agent Evaluation**: LangSmith, golden dataset, P/R/F1, LLM-as-judge, A/B | `eval/run_eval.py`, `eval/golden_*.jsonl`; interfeysdə: Analitika → "Eval-ı işə sal" (`POST /api/eval/run`) |
| **Red-team / adversarial test** | `eval/redteam_suite.jsonl` (51 ssenari, kateqoriya + OWASP ID); Təhlükəsizlik → "Red-team" (`POST /api/security/redteam`) |
| **OWASP LLM Top 10 (2025) + Agentic Top 10 (2026)** | `app/security/owasp.py`: hər risk ↔ nəzarət ↔ jurnaldakı sübut hadisələri |
| **Model serving + benchmark** (latency, tokens/sec) | `eval/benchmark.py`: Ollama ↔ OpenAI (vLLM ilə eyni OpenAI-uyğun interfeys); interfeysdə: Analitika → "Benchmark" (pipeline komponentləri + LLM endpoint-ləri) |
| **Observability** | Agent trace (SSE hadisələrindən Gantt), LangSmith tracing (`LANGSMITH_API_KEY`) |

> **Qeyd:** LoRA/QLoRA fine-tuning və vLLM NVIDIA GPU tələb edir. GPU olmadığı üçün fine-tuning layihəyə daxil edilməyib, serving dərsi isə Ollama-nın OpenAI-uyğun endpoint-i ilə eyni metodologiya üzrə tətbiq olunub.

## Arxitektura

```mermaid
flowchart LR
  UI[Veb interfeys<br/>Three.js · MapLibre · GSAP] -->|SSE| API[FastAPI]
  API --> SEC{Təhlükəsizlik qalxanı<br/>PII · Injection · Siyasət<br/>NeMo Guardrails · NemoGuard}
  SEC --> SUP[LangGraph Dispetçer]
  SUP -->|Command handoff| RP[Marşrut planlayıcısı]
  RP --> INTEL
  subgraph INTEL[Kəşfiyyat subgraph]
    W[Hava analitiki<br/>Open-Meteo] --> F[Fuse]
    N[Risk kəşfiyyatçısı<br/>RSS + Ollama] --> F
  end
  F --> CE[Xərc mühəndisi<br/>Monte Carlo 6000]
  CE --> CO[Uyğunluq<br/>sanksiya · ikili təyinat]
  CO --> CR[CrewAI komitəsi]
  API --> DOC[Sənəd AI<br/>OCR + çarpaz yoxlama]
  API --> LAB[AutoGen laboratoriyası<br/>sandbox kod icrası]
  API --> DB[(SQLite<br/>tenant izolyasiyası)]
```

## Quraşdırma (macOS)

**Ən asan yol:** Finder-də `5_months_project` qovluğunda **`CorridorIQ.command`** faylına iki dəfə klikləyin.

və ya Terminal-da:
```bash
cd ~/PycharmProjects/SynapseCode/5_months_project
./run.sh            # ilk dəfə: .venv yaradır, uv ilə paketləri quraşdırır (1–3 dəq), serveri açır
```

Sonra brauzerdə: **http://localhost:8000**

Əl ilə:
```bash
python3 -m venv .venv && source .venv/bin/activate
pip install uv && uv pip install -r requirements.lock
uvicorn app.main:app --port 8000
```

### Açarlar (`.env`)

| Açar | Lazımdır? | Haradan |
|---|---|---|
| `OPENAI_API_KEY` | ✅ canlı agentlər üçün | platform.openai.com/api-keys |
| `NVIDIA_API_KEY` | tövsiyə (NemoGuard NIM) | build.nvidia.com → Get API Key |
| `LANGSMITH_API_KEY` | tövsiyə (tracing + eval) | smith.langchain.com → Settings → API Keys |

Açar olmadan sayt **demo rejimində** işləyir (qayda əsaslı komitə, açar söz təsnifatı). `.env` faylı `.gitignore`-dadır, GitHub-a getmir.

### Lokal model (istəyə bağlı)
```bash
brew install ollama && ollama serve
ollama pull qwen2.5:1.5b
```
Risk kəşfiyyatçısı Ollama işləyirsə xəbərləri lokal modellə təsnif edir (məlumat kompüterdən çıxmır).

## Qiymətləndirmə və benchmark

```bash
python -m eval.run_eval              # P/R/F1 (A/B), LLM-as-judge
python -m eval.run_eval --langsmith  # + LangSmith dataset və eksperimentlər
python -m eval.benchmark --n 10      # Ollama ↔ OpenAI: p50/p95 latency, TTFT, tokens/sec, $/1000 sorğu
pytest -q                            # vahid testlər
```

## Təqdimat ssenarisi (5 dəqiqə)

**Ən asan yol:** saytı açın və `T` düyməsini basın (və ya yuxarıdakı ekran ikonu): **Təqdimat rejimi** hər addımda lazım olan səhifəni açır, agentləri, sənəd skanını, simulyasiyanı, red-team-i və eval-ı özü işə salır. `→` növbəti, `←` əvvəlki addım, `ESC` çıxış. "avtomatik" seçilsə, addımlar 14 saniyədən bir dəyişir.

Əl ilə:
1. **Körpü**: "Bu, Xəzərin bu həftəki dalğa proqnozudur" (Open-Meteo).
2. **Nəzarət mərkəzi**: **İstisnalar** sekmesi → ən riskli yük → ETA intervalı və mərhələ xətti → "📨 Müştəriyə bildiriş".
3. **Agent komandası**: əmr ver → holoqrafik masa + **trace** (hava və risk analitikləri paralel) → müqayisə cədvəli → "📄 Hesabat (PDF)" → "Rezervasiya et" (insan təsdiqi).
4. **Sənəd AI**: 3 nümunə sənəd → 360 kq çəki fərqi, səhv konteyner nömrəsi (ISO 6346), gizli injection-lu invoys **KARANTİN** → "🩻 Rentgen" ilə ağ rəngli gizli mətni göstər.
5. **Simulyator**: "Aktau limanı 4 gün bağlanır" → zərər qrafiki → "✓ Yönləndirməni tətbiq et" (iki addımlı təsdiq) → Nəzarət mərkəzində yeni marşrut.
6. **Təhlükəsizlik**: red-team (51 hücum) → deteksiya matrisi və OWASP xəritəsi; buraxılan 2 semantik hücum LLM qatlarının nə üçün lazım olduğunu göstərir.
7. **Analitika & Eval**: "Eval-ı işə sal" → P/R/F1 və qarışıqlıq matrisi; "Benchmark" → p50/p95.

`⌘K` → "Demo vəziyyətini sıfırla": təqdimatdan sonra yönləndirmələri geri qaytarır. Server hər açılanda nümunə yüklər eyni mövqeyə qayıdır (`CIQ_FREEZE_DEMO=1` bunu söndürür).

## Struktur

```
app/
  main.py              FastAPI endpoint-ləri (SSE, tenant auth)
  agents/              supervisor.py (LangGraph) · crew_committee.py (CrewAI) · autogen_lab.py (AutoGen) · llm.py · ollama_local.py
  security/guard.py    5 qatlı qalxan, karantin, alət icazələri, kod sandbox yoxlaması, jurnal
  security/owasp.py    OWASP LLM Top 10 (2025) və Agentic Top 10 (2026) xəritəsi
  services/            weather (Open-Meteo) · news (RSS) · risk · cost (Monte Carlo) · tracking (ETA intervalı, mərhələlər, what-if, yönləndirmə) · documents
  data/                geo.py (qovşaq, seqment, dəhlizlər) · store.py (SQLite) · sample_news.json
guardrails/            NeMo Guardrails konfiqurasiyası (Colang 1.0)
eval/                  golden dataset-lər, redteam_suite.jsonl, run_eval.py, benchmark.py
static/                interfeys (Three.js okean, holoqrafik masa, MapLibre, GSAP, pdf.js), hamısı lokal, CDN-siz
  js/shell.js          ⌘K komanda paneli, bildirişlər, status zolağı, qısayollar, təqdimat turu
  js/charts.js         SVG diaqramlar (rəng palitrası rəng korluğu üçün yoxlanılıb)
  js/analytics.js      Analitika & Eval səhifəsi
sample_docs/           nümunə invoys / packing list (biri gizli injection ilə)
```

## Mənbələr (problemin əsaslandırılması)
- OWASP Top 10 for LLM Applications 2025 · OWASP Top 10 for Agentic Applications 2026 (genai.owasp.org, 09.12.2025)
- Azərbaycanın 2026-cı il tranzit yük proqnozu: 16 mln ton+ (Rəqəmsal İnkişaf və Nəqliyyat Nazirliyi, trend.az, 25.09.2026)
- Orta Dəhlizdə orta çatdırılma müddəti 47–50 gün (Dünya Bankı, trend.az, 28.09.2026)
- Sürəti Xəzərin tutumu, sərhəd tıxacları və inteqrasiya müəyyən edir (report.az, 21.10.2026)
- Xəritə datası: Natural Earth · Hava: Open-Meteo Marine API
- Yer kürəsi teksturları: NASA Blue Marble / Black Marble (ictimai mülkiyyət), three-globe nümunə faylları vasitəsilə (MIT)

Marşrut müddət/xərc parametrləri baza dəyərlərdir (OECD və Dünya Bankı hesabatlarındakı diapazonlara yaxın). Real şirkət öz ekspeditor təklifləri ilə əvəz edə bilər.
