"""Rendition ladder, HLS packaging and thumbnails. `mock` mode writes labelled placeholders."""

import json
import os
import threading
from pathlib import Path

from .errors import ProcessingError
from .probe import Metadata
from .tools import ffmpeg_path, run

LADDER = json.loads((Path(__file__).parent.parent / "profiles" / "ladder.json").read_text("utf-8"))
THUMBNAILS = 3
MOCK_MARKER = b"STREAMSPHERE MOCK TRANSCODER OUTPUT - NOT PLAYABLE MEDIA\n"


def plan_renditions(meta: Metadata, profile_version: int) -> list[dict]:
    profile = LADDER.get(str(profile_version))
    if not profile:
        raise ProcessingError(f"unknown rendition profile version {profile_version}")
    wanted = [r for r in profile["renditions"] if r["height"] <= meta.height] or profile["renditions"][:1]
    planned = []
    for rung in wanted:
        height = min(rung["height"], meta.height) // 2 * 2
        width = round(meta.width * height / meta.height / 2) * 2
        planned.append({**rung, "height": height, "width": width, "segmentSeconds": profile["segmentSeconds"]})
    return planned


def _checked(args: list[str], cancel: threading.Event | None, step: str) -> None:
    code, errors = run(args, cancel)
    if code != 0:
        last = errors.strip().splitlines()[-1:] or ["no output"]
        raise ProcessingError(f"{step} failed: {last[0][:200]}")


def transcode_rendition(source: Path, out: Path, rung: dict, cancel: threading.Event | None, mock: bool) -> int:
    out.mkdir(parents=True, exist_ok=True)
    if mock:
        (out / "seg_000.ts").write_bytes(MOCK_MARKER)
        (out / "index.m3u8").write_text(
            "#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:4\n#EXTINF:4.0,\nseg_000.ts\n#EXT-X-ENDLIST\n", "utf-8"
        )
        return 1
    seconds = rung["segmentSeconds"]
    kbps = rung["videoKbps"]
    _checked(
        [
            ffmpeg_path(), "-y", "-v", "error", "-i", str(source),
            "-threads", os.environ.get("FFMPEG_THREADS", "2"),
            "-map", "0:v:0", "-map", "0:a:0?",
            "-vf", f"scale={rung['width']}:{rung['height']}",
            "-c:v", "libx264", "-preset", "veryfast", "-profile:v", "main", "-pix_fmt", "yuv420p",
            "-b:v", f"{kbps}k", "-maxrate", f"{kbps * 107 // 100}k", "-bufsize", f"{kbps * 3 // 2}k",
            "-force_key_frames", f"expr:gte(t,n_forced*{seconds})", "-sc_threshold", "0",
            "-c:a", "aac", "-ac", "2", "-b:a", f"{rung['audioKbps']}k",
            "-f", "hls", "-hls_time", str(seconds), "-hls_playlist_type", "vod",
            "-hls_segment_filename", str(out / "seg_%03d.ts"), str(out / "index.m3u8"),
        ],
        cancel,
        f"transcoding {rung['name']}",
    )
    return len(list(out.glob("seg_*.ts")))


def master_playlist(renditions: list[dict]) -> str:
    lines = ["#EXTM3U", "#EXT-X-VERSION:3"]
    for r in renditions:
        bandwidth = (r["videoKbps"] + r["audioKbps"]) * 1100
        lines.append(f"#EXT-X-STREAM-INF:BANDWIDTH={bandwidth},RESOLUTION={r['width']}x{r['height']}")
        lines.append(f"{r['name']}/index.m3u8")
    return "\n".join(lines) + "\n"


def thumbnails(source: Path, out: Path, meta: Metadata, cancel: threading.Event | None, mock: bool) -> int:
    out.mkdir(parents=True, exist_ok=True)
    for index, fraction in enumerate((0.1, 0.5, 0.85)):
        target = out / f"thumb_{index}.jpg"
        if mock:
            target.write_bytes(MOCK_MARKER)
            continue
        at = meta.duration_ms * fraction / 1000
        _checked(
            [ffmpeg_path(), "-y", "-v", "error", "-ss", f"{at:.2f}", "-i", str(source),
             "-frames:v", "1", "-vf", "scale=480:-2", "-q:v", "4", str(target)],
            cancel,
            "thumbnail generation",
        )
        if not target.exists():
            raise ProcessingError("thumbnail was not produced")
    return THUMBNAILS
