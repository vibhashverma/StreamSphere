"""Benchmarks for the media pipeline (real FFmpeg) and the ranking service, on synthetic data.

  .venv/Scripts/python scripts/benchmark.py [output-file]
"""
import hashlib
import json
import os
import platform
import statistics
import sys
import tempfile
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "apps" / "media-worker"), str(ROOT / "apps" / "recommendations")]

from app.schemas import Candidate, HistoryItem, RecommendationRequest  # noqa: E402
from pipeline.process import Job, process_job  # noqa: E402
from pipeline.storage import FsStorage  # noqa: E402
from services.ranking import rank  # noqa: E402

lines = [
    f"Benchmark run {datetime.now(timezone.utc).isoformat(timespec='seconds')}",
    f"machine: {platform.system()} {platform.release()}, {os.cpu_count()} logical CPUs, Python {platform.python_version()}",
    "",
    "Media pipeline, profile v1, real FFmpeg (validate, renditions, thumbnails, manifest, promote); synthetic clips",
    f"{'clip':<26}{'source kB':>10}{'media s':>9}{'renditions':>12}{'wall s':>8}{'x realtime':>12}{'rerun ms':>10}",
]
for clip in sorted((ROOT / ".local" / "test-media").glob("*.mp4")):
    if clip.stem in ("truncated", "not-a-video"):
        continue
    data = clip.read_bytes()
    with tempfile.TemporaryDirectory() as temp:
        root = Path(temp)
        (root / "uploads").mkdir()
        (root / "uploads" / "source").write_bytes(data)
        storage = FsStorage(root)
        job = Job(jobId="bench", assetId="a", profileVersion=1, attempt=1, leaseToken="l", leaseSeconds=60, sourceKey="uploads/source",
                  sourceSha256=hashlib.sha256(data).hexdigest(), sourceSizeBytes=len(data), outputPrefix="media/a/pv1")
        start = time.perf_counter()
        result = process_job(job, storage)
        wall = time.perf_counter() - start
        start = time.perf_counter()
        process_job(job, storage)  # a duplicate delivery reuses the verified output
        rerun = (time.perf_counter() - start) * 1000
    seconds = result["metadata"]["durationMs"] / 1000
    lines.append(f"{clip.name:<26}{len(data) // 1024:>10}{seconds:>9.1f}{len(result['renditions']):>12}{wall:>8.1f}{seconds / wall:>12.2f}{rerun:>10.1f}")

now = datetime.now(timezone.utc)
genres = ["drama", "science", "abstract", "music", "education", "documentary"]
lines += ["", "Ranking service (in-process call, 200 history items, 30 repetitions)", f"{'candidates':<12}{'median ms':>10}{'p95 ms':>10}"]
history = [HistoryItem(titleId=f"h{i}", genres=[genres[i % 6]], completed=i % 3 == 0, completionRate=(i % 10) / 10, watchedAt=now - timedelta(days=i % 90)) for i in range(200)]
for size in (50, 200, 1000):
    request = RecommendationRequest(now=now, history=history, limit=12, candidates=[
        Candidate(id=f"c{i}", genres=[genres[i % 6], genres[(i + 2) % 6]], viewers=i * 7 % 500, editorialPick=i % 11 == 0, publishedAt=now - timedelta(days=i % 365))
        for i in range(size)
    ])
    times = []
    for _ in range(30):
        start = time.perf_counter()
        rank(request)
        times.append((time.perf_counter() - start) * 1000)
    times.sort()
    lines.append(f"{size:<12}{statistics.median(times):>10.2f}{times[int(0.95 * len(times)) - 1]:>10.2f}")

text = "\n".join(lines) + "\n"
print(text)
if len(sys.argv) > 1:
    target = ROOT / sys.argv[1]
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(text, "utf-8")
