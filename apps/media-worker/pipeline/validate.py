"""File validation by content, never by extension."""

import hashlib
import threading
from pathlib import Path

from .errors import MediaRejected, ProcessingError
from .probe import Metadata, probe
from .tools import ffmpeg_path, run

MAX_BYTES = 500 * 1024 * 1024
MIN_DURATION_MS, MAX_DURATION_MS = 1_000, 4 * 3600 * 1000
MIN_SIDE, MAX_WIDTH, MAX_HEIGHT = 64, 3840, 2160
VIDEO_CODECS = {"h264", "hevc", "vp8", "vp9", "av1", "mpeg4"}


def sniff_container(head: bytes) -> str | None:
    if len(head) >= 12 and head[4:8] == b"ftyp":
        return "mp4"
    if head[:4] == b"\x1a\x45\xdf\xa3":
        return "matroska"
    return None


def file_sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        while block := handle.read(1 << 20):
            digest.update(block)
    return digest.hexdigest()


def check_limits(meta: Metadata) -> None:
    if meta.video_codec not in VIDEO_CODECS:
        raise MediaRejected(f"video codec {meta.video_codec} is not accepted")
    if not MIN_DURATION_MS <= meta.duration_ms <= MAX_DURATION_MS:
        raise MediaRejected("duration must be between 1 second and 4 hours")
    if not (MIN_SIDE <= meta.width <= MAX_WIDTH and MIN_SIDE <= meta.height <= MAX_HEIGHT):
        raise MediaRejected("resolution must be between 64x64 and 3840x2160")


def validate_source(
    path: Path, expected_sha256: str, expected_size: int, cancel: threading.Event | None = None
) -> Metadata:
    size = path.stat().st_size
    if size > MAX_BYTES:
        raise MediaRejected("file is larger than 500 MB")
    # A mismatch here means the stored copy differs from the verified upload: possibly a transient read.
    if size != expected_size or file_sha256(path) != expected_sha256:
        raise ProcessingError("source checksum does not match the uploaded file")
    with path.open("rb") as handle:
        if sniff_container(handle.read(16)) is None:
            raise MediaRejected("not an MP4, MOV, MKV or WebM container")
    meta = probe(path)
    check_limits(meta)
    # Decode everything once: truncated or damaged files fail here, before any output is made.
    code, errors = run(
        [ffmpeg_path(), "-v", "error", "-xerror", "-i", str(path), "-map", "0:v:0", "-f", "null", "-"], cancel
    )
    if code != 0 or errors.strip():
        raise MediaRejected("the file is truncated or corrupt")
    return meta
