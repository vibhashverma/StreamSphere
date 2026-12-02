"""Media worker entry point."""

import logging
import os
import signal
import socket
from pathlib import Path

import httpx
from orchestration.worker import Worker, event
from pipeline.storage import storage_from_env

REPO_ROOT = Path(__file__).resolve().parents[2]


def load_dotenv() -> None:
    path = REPO_ROOT / ".env"
    if path.exists():
        for line in path.read_text("utf-8").splitlines():
            key, sep, value = line.strip().partition("=")
            if sep and not key.startswith("#"):
                os.environ.setdefault(key, value)


def main() -> None:
    load_dotenv()
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    token = os.environ.get("WORKER_TOKEN", "")
    if len(token) < 32:
        raise SystemExit("WORKER_TOKEN must be at least 32 characters")
    client = httpx.Client(
        base_url=os.environ.get("API_INTERNAL_URL", "http://127.0.0.1:4600"),
        headers={"authorization": f"Bearer {token}"},
        timeout=30,
    )
    mock = os.environ.get("TRANSCODER", "ffmpeg") == "mock"
    worker = Worker(client, storage_from_env(REPO_ROOT), f"{socket.gethostname()}-{os.getpid()}", mock=mock)
    for name in ("SIGINT", "SIGTERM", "SIGBREAK"):
        if hasattr(signal, name):
            signal.signal(getattr(signal, name), lambda *_: worker.stop())
    event("started", transcoder="mock" if mock else "ffmpeg")
    worker.run_forever()
    event("stopped")


if __name__ == "__main__":
    main()
