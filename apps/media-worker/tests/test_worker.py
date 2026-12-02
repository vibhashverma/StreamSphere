"""Orchestration against a fake API, using HTTPX's mock transport."""

import json
import time

import httpx
from orchestration.worker import Worker
from pipeline.errors import Aborted, MediaRejected, ProcessingError

JOB = dict(jobId="j", assetId="a", profileVersion=1, attempt=1, leaseToken="t", leaseSeconds=1,
           sourceKey="k", sourceSha256="s", sourceSizeBytes=1, outputPrefix="media/a/pv1")


def worker(process, handler=None):
    calls = []

    def default(request: httpx.Request) -> httpx.Response:
        calls.append((request.url.path.rsplit("/", 1)[-1], json.loads(request.content)))
        if request.url.path.endswith("claim"):
            return httpx.Response(200, json=JOB)
        return httpx.Response(200, json={})

    transport = httpx.MockTransport((lambda r: handler(r, calls)) if handler else default)
    return Worker(httpx.Client(base_url="http://api", transport=transport), None, "w", process=process), calls


def test_idle_when_there_is_no_work():
    w, _ = worker(None, lambda r, c: httpx.Response(204))
    assert w.run_once() == "idle"


def test_success_and_failure_classification():
    w, calls = worker(lambda *a, **k: {"transcoder": "mock"})
    assert w.run_once() == "succeeded"
    assert calls[-1][0] == "complete"
    for error, retryable in ((MediaRejected("bad file"), False), (ProcessingError("disk"), True), (RuntimeError("secret detail"), True)):
        def boom(*a, _e=error, **k):
            raise _e

        w, calls = worker(boom)
        assert w.run_once() == "failed"
        assert calls[-1][1]["retryable"] is retryable
        assert "secret detail" not in calls[-1][1]["error"]


def test_completion_is_repeated_after_a_server_error():
    seen = []

    def handler(request, calls):
        if request.url.path.endswith("claim"):
            return httpx.Response(200, json=JOB)
        if request.url.path.endswith("heartbeat"):
            return httpx.Response(200, json={})
        seen.append(request.url.path)
        return httpx.Response(503 if len(seen) == 1 else 200, json={})

    w, _ = worker(lambda *a, **k: {}, handler)
    assert w.run_once() == "succeeded"
    assert len(seen) == 2


def test_lost_lease_cancels_processing_and_publishes_nothing():
    def handler(request, calls):
        calls.append(request.url.path.rsplit("/", 1)[-1])
        if request.url.path.endswith("claim"):
            return httpx.Response(200, json=JOB)
        return httpx.Response(409, json={})

    def slow(job, storage, cancel, mock):
        assert cancel.wait(5), "heartbeat should have cancelled the job"
        raise Aborted("lease lost")

    w, calls = worker(slow, handler)
    started = time.monotonic()
    assert w.run_once() == "abandoned"
    assert time.monotonic() - started < 5
    assert "complete" not in calls and "fail" not in calls


def test_shutdown_releases_the_job_for_retry():
    def interrupted(job, storage, cancel, mock):
        w.stop()
        raise Aborted("stopping")

    w, calls = worker(interrupted)
    assert w.run_once() == "abandoned"
    assert calls[-1] == ("fail", {"leaseToken": "t", "error": "worker shut down during processing", "retryable": True})
