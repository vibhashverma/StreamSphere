"""Running FFmpeg with a timeout, cooperative cancellation and no shell."""

import os
import subprocess
import tempfile
import threading
import time

from .errors import Aborted, ProcessingError


def ffmpeg_path() -> str:
    configured = os.environ.get("FFMPEG_PATH")
    if configured:
        return configured
    import imageio_ffmpeg  # bundled static FFmpeg build

    return imageio_ffmpeg.get_ffmpeg_exe()


def run(args: list[str], cancel: threading.Event | None = None, timeout: float = 900) -> tuple[int, str]:
    """Returns (exit code, stderr). stderr goes to a file so a chatty process cannot deadlock."""
    with tempfile.TemporaryFile() as errors:
        try:
            process = subprocess.Popen(args, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=errors)
        except OSError as exc:
            raise ProcessingError(f"media tool could not be started: {exc.strerror}") from exc
        deadline = time.monotonic() + timeout
        try:
            while process.poll() is None:
                if cancel is not None and cancel.is_set():
                    raise Aborted("processing was cancelled")
                if time.monotonic() > deadline:
                    raise ProcessingError("media tool timed out")
                time.sleep(0.05)
        finally:
            if process.poll() is None:
                process.kill()
                process.wait()
        errors.seek(0)
        return process.returncode, errors.read()[-20000:].decode("utf-8", "replace")
