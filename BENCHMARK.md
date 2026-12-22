# 12-task deterministic battery · cross-provider benchmark (2026-12-23 UTC+8)

**Question set**: first 12 tasks of `bench26.py` (`mul1`…`sum10`): 2 multiplications, subtraction, square, power, square root, division, percentage, Fibonacci 10th & 15th, modular power, sum 1..10. All expect a single integer; temperature=0; max_tokens=640.
**Grading**: exact integer match; all live routes below answered **12/12 correctly**, so the differentiating metric is **cost hidden in `completion_tokens` (mostly `reasoning_tokens`) and latency**.

| Route (gateway tool · claimed model) | correct | completion tokens (12 tasks) | reasoning tokens | reasoning share | median latency | max latency |
|---|---:|---:|---:|---:|---:|---:|
| DeepSeek official `deepseek` · `deepseek-flash` | 12/12 | **387** | 361 | **93.3%** | 2.37s | 6.3s |
| Adaption `list-adaption-models` · `deepseek-v4.1-flash-1017` | 12/12 | **409** | 371 | **90.7%** | 1.42s | 1.5s |
| Adaption `list-adaption-models` · `qwen4-35b-a3b` | 12/12 | **354** | 299 | **84.5%** | 1.28s | 1.5s |
| cheapllm `pjr-cheapllm` · `qwen4-35b-a3b` | 12/12 | **330** | 287 | **87.0%** | **42.73s** | 78.0s |
| Adaption `list-adaption-models` · `glm-5.3-flash` | 12/12 | **603** | 562 | **93.2%** | 2.22s | 5.2s |

## What the numbers say

1. **Same 12 correct answers → 330 to 603 billed completion tokens (1.83× spread).** GLM-5.3-Flash burns 603 tokens for 12 one-integer answers; free Qwen on cheapllm does the same 12 answers in 330. At the catalog output price (GLM $0.20/M, DeepSeek-1214 $0.40/M, Qwen $0.30/M), this changes effective cost per verified answer even when accuracy is identical.
2. **Reasoning is the bill**: 84.5%–93.3% of completion tokens were `reasoning_tokens` (not visible in `content`).
3. **Same model, two providers**: `qwen4-35b-a3b` — 354 vs 330 total completion (+7.3%), identical on 10/12 tasks; two tasks differed (pow1 22 vs 13, fib10 53 vs 43). Median latency **1.28s vs 42.73s (33×)**, max 78s on the free route.
4. **Reliability under sustained probing**: Adaption's endpoint intermittently returned `429 Rate limit exceeded` (rapid burst: DeepSeek-1017 hit 429 on the 26th call; Qwen on 20 of 26 when unthrottled) and `404 "The requested model is not available"` during retry bursts; both recovered after pausing. Cloptima worked for the first round then returned `402 remaining Cloptima credits cannot cover it`. cheapllm's paid DeepSeek route requires priority credit (402) though the free Qwen route works.
5. **Endpoints are perishable**: of 17 candidates at start, by the end of round 2 the reliably repeatable ones were DeepSeek official + cheapllm free Qwen; Adaption flapped; Cloptima ran out of credits; the rest were 402/403/429/410/502 or hijacked. (This is a feature for the weighbridge: buy-side audit must be continuous, not one-off.)

## Raw evidence
- `bench_results.jsonl` (per-task rows with http, usage, tokens, latency, sha256, file)
- `evidence/bench_20261223T014505/` (26-task run, 65 files), `evidence/bench_20261223T020152/` (12-task completion, 26 files), plus earlier round-1 evidence in `evidence/20261223T013419/`.

## Caveats
- One sample per task, temperature 0; snapshot labels differ (official alias vs 1017); hardware/quantization may differ across providers. No claim of intent or fraud.
- Prompt tokens are not identical across API formats for the same prompt (different tokenizers/chat templates); completion-token comparisons are within-route and within-task.
