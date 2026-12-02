"""Metadata extraction. Uses ffprobe when FFPROBE_PATH is set, otherwise parses `ffmpeg -i`."""

import json
import os
import re
import subprocess
from pathlib import Path

from pydantic import BaseModel

from .errors import MediaRejected, ProcessingError
from .tools import ffmpeg_path, run


class Metadata(BaseModel):
    container: str
    duration_ms: int
    width: int
    height: int
    video_codec: str
    audio_codec: str | None = None


def parse_ffmpeg_banner(text: str) -> Metadata:
    container = re.search(r"Input #0, ([\w,]+), from", text)
    duration = re.search(r"Duration: (\d+):(\d\d):(\d\d)\.(\d\d)", text)
    video = re.search(r"Stream #0:\d+.*?: Video: (\w+).*?[ ,](\d{2,5})x(\d{2,5})", text)
    audio = re.search(r"Stream #0:\d+.*?: Audio: (\w+)", text)
    if not (container and duration and video):
        raise MediaRejected("the file does not contain readable video")
    hours, minutes, seconds, hundredths = (int(v) for v in duration.groups())
    return Metadata(
        container=container.group(1),
        duration_ms=(hours * 3600 + minutes * 60 + seconds) * 1000 + hundredths * 10,
        width=int(video.group(2)),
        height=int(video.group(3)),
        video_codec=video.group(1),
        audio_codec=audio.group(1) if audio else None,
    )


def parse_ffprobe_json(text: str) -> Metadata:
    data = json.loads(text)
    streams = data.get("streams", [])
    video = next((s for s in streams if s.get("codec_type") == "video"), None)
    audio = next((s for s in streams if s.get("codec_type") == "audio"), None)
    fmt = data.get("format", {})
    if not video or "duration" not in fmt:
        raise MediaRejected("the file does not contain readable video")
    return Metadata(
        container=fmt.get("format_name", ""),
        duration_ms=int(float(fmt["duration"]) * 1000),
        width=int(video["width"]),
        height=int(video["height"]),
        video_codec=video["codec_name"],
        audio_codec=audio["codec_name"] if audio else None,
    )


def probe(path: Path) -> Metadata:
    ffprobe = os.environ.get("FFPROBE_PATH")
    if ffprobe:
        try:
            done = subprocess.run(
                [ffprobe, "-v", "error", "-print_format", "json", "-show_format", "-show_streams", str(path)],
                capture_output=True, text=True, timeout=60, check=False,
            )
        except (OSError, subprocess.TimeoutExpired) as exc:
            raise ProcessingError("ffprobe could not be run") from exc
        if done.returncode != 0:
            raise MediaRejected("the file is corrupt or not a media file")
        return parse_ffprobe_json(done.stdout)
    _, banner = run([ffmpeg_path(), "-hide_banner", "-i", str(path)], timeout=60)
    return parse_ffmpeg_banner(banner)
