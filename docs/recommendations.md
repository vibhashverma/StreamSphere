# Recommendations and analytics (FastAPI)

**This is a transparent weighted heuristic. No machine learning is used or claimed.**

## Score

| Signal (0–1) | Personalised | New user |
|---|---|---|
| Genre affinity (recent, well-watched titles count most; 30-day half-life) | 0.45 | – |
| In progress | 0.15 | – |
| Popularity (distinct viewers, relative) | 0.20 | 0.60 |
| Recency of publication (90-day half-life) | 0.12 | 0.15 |
| Editor's pick | 0.08 | 0.25 |

Finished titles are excluded; ties break by id. Each item returns its signals and plain-language
reasons.

## Contract and safety

`POST /v1/recommendations` and `POST /v1/analytics`, bearer service token, strict Pydantic
schemas, `/health`, `/ready`. The API sends only titles the viewer may play, calls with a 1.5 s
timeout and one retry, discards unknown ids, and falls back to a cached ranking or popularity if
the service is down. Analytics receive hashed viewer ids.

## Samples and benchmark

Inputs in `apps/recommendations/samples/`; a live response in
[recommendations-example.json](examples/recommendations-example.json). In-process ranking of 1,000
candidates with 200 history items: median 21 ms, p95 28 ms
([benchmarks.txt](../evidence/test-runs/benchmarks.txt)).

## Run and try

```powershell
cd apps/recommendations
..\..\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8600
```
