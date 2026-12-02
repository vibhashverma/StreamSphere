"""
Generates synthetic test media with FFmpeg's built-in test sources.
No third-party or copyrighted material is used (see media/LICENCES.md).
"""

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "apps" / "media-worker"))
from pipeline.tools import ffmpeg_path, run  # noqa: E402

OUT = ROOT / ".local" / "test-media"
CLIPS = {
    "aurora-test-pattern": ("testsrc2", 44, 440),
    "colour-bars": ("smptehdbars", 24, 330),
    "fractal-voyage": ("mandelbrot", 24, 262),
    "grid-study": ("rgbtestsrc", 20, 392),
}


def make(name: str, source: str, seconds: int, tone: int, size: str = "1280x720") -> Path:
    target = OUT / f"{name}.mp4"
    if target.exists():
        return target
    code, errors = run([
        ffmpeg_path(), "-y", "-v", "error",
        "-f", "lavfi", "-i", f"{source}=size={size}:rate=24",
        "-f", "lavfi", "-i", f"sine=frequency={tone}:sample_rate=48000",
        "-t", str(seconds), "-filter:a", "volume=0.15",
        "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-b:v", "1500k",
        "-c:a", "aac", "-b:a", "96k", "-movflags", "+faststart", str(target),
    ])
    if code != 0:
        raise SystemExit(f"could not generate {name}: {errors}")
    return target


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    for name, (source, seconds, tone) in CLIPS.items():
        print(make(name, source, seconds, tone))
    good = (OUT / "colour-bars.mp4").read_bytes()
    (OUT / "truncated.mp4").write_bytes(good[: len(good) // 3])
    (OUT / "not-a-video.mp4").write_text("This is a text file with a misleading extension.\n" * 50, "utf-8")
    print("invalid samples: truncated.mp4, not-a-video.mp4")


if __name__ == "__main__":
    main()
