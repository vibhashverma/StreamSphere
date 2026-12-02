"""One job, end to end. Safe to run any number of times for the same job."""

import tempfile
import threading
from pathlib import Path

from pydantic import BaseModel

from .errors import Aborted
from .storage import build_manifest
from .transcode import master_playlist, plan_renditions, thumbnails, transcode_rendition
from .validate import validate_source


class Job(BaseModel):
    jobId: str
    assetId: str
    profileVersion: int
    attempt: int
    leaseToken: str
    leaseSeconds: int
    sourceKey: str
    sourceSha256: str
    sourceSizeBytes: int
    outputPrefix: str


def process_job(job: Job, storage, cancel: threading.Event | None = None, mock: bool = False, scratch: Path | None = None) -> dict:
    cancel = cancel or threading.Event()
    transcoder = "mock" if mock else "ffmpeg"
    steps: list[str] = []

    # A retry after a timeout or crash may find the work already done and verified.
    done = storage.complete_manifest(job.outputPrefix)
    if done and done.get("sourceSha256") == job.sourceSha256 and done.get("transcoder") == transcoder:
        return {**done["result"], "log": "reused verified output from an earlier attempt"}

    with tempfile.TemporaryDirectory(prefix="ss-job-", dir=scratch) as temp:
        work = Path(temp)
        source = work / "source"
        storage.download(job.sourceKey, source)
        meta = validate_source(source, job.sourceSha256, job.sourceSizeBytes, cancel)
        steps.append(f"validated {meta.container} {meta.width}x{meta.height} {meta.video_codec} {meta.duration_ms} ms")

        out = work / "out"
        renditions = []
        for rung in plan_renditions(meta, job.profileVersion):
            segments = transcode_rendition(source, out / rung["name"], rung, cancel, mock)
            renditions.append({**rung, "segmentCount": segments})
            steps.append(f"{transcoder} rendition {rung['name']}: {segments} segments")
        (out / "master.m3u8").write_text(master_playlist(renditions), "utf-8")
        count = thumbnails(source, out / "thumbs", meta, cancel, mock)
        steps.append(f"{count} thumbnails")

        result = {
            "transcoder": transcoder,
            "metadata": {
                "durationMs": meta.duration_ms, "width": meta.width, "height": meta.height,
                "videoCodec": meta.video_codec, "audioCodec": meta.audio_codec,
            },
            "renditions": [
                {"name": r["name"], "width": r["width"], "height": r["height"],
                 "bitrateKbps": r["videoKbps"] + r["audioKbps"], "segmentCount": r["segmentCount"]}
                for r in renditions
            ],
            "thumbnailCount": count,
        }
        build_manifest(out, {"sourceSha256": job.sourceSha256, "profileVersion": job.profileVersion, "transcoder": transcoder, "result": result})
        if cancel.is_set():
            raise Aborted("lease lost before publishing")
        storage.publish(out, job.outputPrefix, f"staging/{job.jobId}-{job.attempt}")
        steps.append("promoted")
    return {**result, "log": "\n".join(steps)}
