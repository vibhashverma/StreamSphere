import json
import threading

import pytest
from pipeline import process as process_module
from pipeline.errors import Aborted, MediaRejected, ProcessingError
from pipeline.probe import parse_ffmpeg_banner, parse_ffprobe_json
from pipeline.process import process_job
from pipeline.transcode import plan_renditions
from pipeline.validate import check_limits, sniff_container


def test_end_to_end_with_real_ffmpeg(clip, make_job):
    storage, build, root = make_job
    result = process_job(build(clip), storage)
    assert result["transcoder"] == "ffmpeg"
    assert result["metadata"]["width"] == 480 and result["metadata"]["videoCodec"] == "h264"
    assert 3800 <= result["metadata"]["durationMs"] <= 4300
    assert [r["name"] for r in result["renditions"]] == ["240p"]  # never upscales beyond the source
    out = root / "media/asset-1/pv1"
    assert (out / "240p/index.m3u8").read_text().startswith("#EXTM3U")
    assert (out / "240p/seg_000.ts").read_bytes()[0] == 0x47  # MPEG-TS sync byte
    assert (out / "thumbs/thumb_0.jpg").read_bytes()[:2] == b"\xff\xd8"
    assert storage.complete_manifest("media/asset-1/pv1") is not None
    assert not list((root / "staging").glob("*"))


def test_duplicate_delivery_reuses_verified_output(clip, make_job, monkeypatch):
    storage, build, root = make_job
    first = process_job(build(clip), storage)
    stamp = (root / "media/asset-1/pv1/240p/seg_000.ts").stat().st_mtime_ns
    monkeypatch.setattr(process_module, "transcode_rendition", lambda *a, **k: pytest.fail("must not transcode again"))
    second = process_job(build(clip, attempt=2, leaseToken="lease-2"), storage)
    assert second["renditions"] == first["renditions"]
    assert (root / "media/asset-1/pv1/240p/seg_000.ts").stat().st_mtime_ns == stamp


def test_partial_output_is_replaced(clip, make_job):
    storage, build, root = make_job
    broken = root / "media/asset-1/pv1/240p"
    broken.mkdir(parents=True)
    (broken / "seg_000.ts").write_bytes(b"half a segment from a crashed worker")
    process_job(build(clip), storage, mock=True)
    assert storage.complete_manifest("media/asset-1/pv1") is not None


def test_storage_write_failure_publishes_nothing(clip, make_job, monkeypatch):
    storage, build, root = make_job

    def failing_copy(directory, prefix):
        (root / prefix).mkdir(parents=True)
        (root / prefix / "partial.ts").write_bytes(b"x")
        raise ProcessingError("storage write failed")

    monkeypatch.setattr(storage, "_copy_tree", failing_copy)
    with pytest.raises(ProcessingError):
        process_job(build(clip), storage, mock=True)
    assert not (root / "media/asset-1/pv1").exists()
    assert not list((root / "staging").glob("*"))


@pytest.mark.parametrize("data", [b"just some text pretending to be a video" * 20, b"\x00\x00\x00\x20ftypisom" + b"\x00" * 500])
def test_invalid_content_is_rejected_permanently(data, make_job):
    storage, build, root = make_job
    with pytest.raises(MediaRejected):
        process_job(build(data), storage)
    assert not (root / "media").exists()


def test_truncated_file_is_rejected(clip, make_job):
    storage, build, _ = make_job
    with pytest.raises(MediaRejected):
        process_job(build(clip[: len(clip) // 2]), storage)


def test_checksum_mismatch_is_retryable(clip, make_job):
    storage, build, _ = make_job
    with pytest.raises(ProcessingError):
        process_job(build(clip, sourceSha256="0" * 64), storage)


def test_missing_storage_volume_is_retryable(clip, make_job, tmp_path):
    from pipeline.storage import FsStorage

    _, build, _ = make_job
    with pytest.raises(ProcessingError, match="storage volume"):
        process_job(build(clip), FsStorage(tmp_path / "unmounted"))


def test_cancellation_publishes_nothing(clip, make_job):
    storage, build, root = make_job
    cancel = threading.Event()
    cancel.set()
    with pytest.raises(Aborted):
        process_job(build(clip), storage, cancel=cancel)
    assert not (root / "media").exists()


def test_limits_sniffing_and_ladder():
    meta = parse_ffmpeg_banner(
        "Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'x':\n  Duration: 00:01:02.50, start: 0\n"
        "  Stream #0:0[0x1](und): Video: h264 (High) (avc1 / 0x31637661), yuv420p(progressive), 1920x1080 [SAR 1:1]\n"
        "  Stream #0:1[0x2](und): Audio: aac (LC), 48000 Hz"
    )
    assert (meta.duration_ms, meta.width, meta.audio_codec) == (62500, 1920, "aac")
    assert [r["name"] for r in plan_renditions(meta, 1)] == ["240p", "480p", "720p"]
    with pytest.raises(MediaRejected):
        check_limits(meta.model_copy(update={"width": 10000}))
    with pytest.raises(MediaRejected):
        check_limits(meta.model_copy(update={"video_codec": "gif"}))
    with pytest.raises(ProcessingError):
        plan_renditions(meta, 99)
    assert sniff_container(b"\x00\x00\x00\x18ftypmp42") == "mp4"
    assert sniff_container(b"MZ\x90\x00") is None
    probe = {"streams": [{"codec_type": "video", "codec_name": "vp9", "width": 640, "height": 360}], "format": {"duration": "2.5", "format_name": "webm"}}
    assert parse_ffprobe_json(json.dumps(probe)).duration_ms == 2500
