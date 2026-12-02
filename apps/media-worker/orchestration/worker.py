import json
import logging
import threading
import time

import httpx
from pipeline.errors import Aborted, MediaRejected, ProcessingError
from pipeline.process import Job, process_job

log = logging.getLogger("worker")


def event(message: str, **fields) -> None:
    log.info(json.dumps({"service": "media-worker", "message": message, **fields}))


class Worker:
    def __init__(self, client: httpx.Client, storage, worker_id: str, mock: bool = False, process=process_job):
        self.client, self.storage, self.worker_id, self.mock, self.process = client, storage, worker_id, mock, process
        self.stopping = threading.Event()
        self.current_cancel: threading.Event | None = None

    def stop(self) -> None:
        self.stopping.set()
        if self.current_cancel:
            self.current_cancel.set()

    def _post(self, path: str, body: dict, attempts: int = 4) -> httpx.Response:
        """Only used for calls that are safe to repeat: they are fenced by the lease token."""
        for attempt in range(1, attempts + 1):
            try:
                response = self.client.post(path, json=body)
                if response.status_code < 500:
                    return response
            except httpx.HTTPError:
                if attempt == attempts:
                    raise
            if attempt < attempts:
                time.sleep(0.2 * 2**attempt)
        return response

    def _keep_lease(self, job: Job, cancel: threading.Event, finished: threading.Event) -> None:
        while not finished.wait(max(job.leaseSeconds / 3, 0.2)):
            try:
                response = self.client.post(f"/api/v1/internal/jobs/{job.jobId}/heartbeat", json={"leaseToken": job.leaseToken})
                if response.status_code == 409:
                    event("lease lost", jobId=job.jobId)
                    cancel.set()
                    return
            except httpx.HTTPError:
                event("heartbeat failed", jobId=job.jobId)

    def run_once(self) -> str:
        """Returns idle | succeeded | failed | abandoned."""
        # Claiming is not retried blindly: a lost response leaves a lease that simply expires.
        response = self.client.post("/api/v1/internal/jobs/claim", json={"workerId": self.worker_id})
        if response.status_code == 204:
            return "idle"
        response.raise_for_status()
        job = Job.model_validate(response.json())
        event("claimed", jobId=job.jobId, attempt=job.attempt)

        cancel, finished = threading.Event(), threading.Event()
        self.current_cancel = cancel
        keeper = threading.Thread(target=self._keep_lease, args=(job, cancel, finished), daemon=True)
        keeper.start()
        try:
            result = self.process(job, self.storage, cancel=cancel, mock=self.mock)
            done = self._post(f"/api/v1/internal/jobs/{job.jobId}/complete", {"leaseToken": job.leaseToken, **result})
            if done.status_code == 409:
                event("result discarded: lease no longer held", jobId=job.jobId)
                return "abandoned"
            if done.status_code != 200:
                raise ProcessingError(f"the API rejected the result ({done.status_code})")
            event("succeeded", jobId=job.jobId)
            return "succeeded"
        except Aborted as exc:
            if self.stopping.is_set():
                self._fail(job, "worker shut down during processing", retryable=True)
            event("aborted", jobId=job.jobId, reason=str(exc))
            return "abandoned"
        except MediaRejected as exc:
            self._fail(job, str(exc), retryable=False)
            return "failed"
        except ProcessingError as exc:
            self._fail(job, str(exc), retryable=True)
            return "failed"
        except Exception as exc:  # unknown faults are retried, without leaking details to users
            log.exception("unexpected processing error")
            self._fail(job, f"unexpected error ({type(exc).__name__})", retryable=True)
            return "failed"
        finally:
            finished.set()
            self.current_cancel = None
            keeper.join(timeout=2)

    def _fail(self, job: Job, error: str, retryable: bool) -> None:
        event("failed", jobId=job.jobId, error=error, retryable=retryable)
        try:
            self._post(f"/api/v1/internal/jobs/{job.jobId}/fail", {"leaseToken": job.leaseToken, "error": error[:500], "retryable": retryable})
        except httpx.HTTPError:
            event("could not report failure; the lease will expire", jobId=job.jobId)

    def run_forever(self, idle_seconds: float = 2.0) -> None:
        while not self.stopping.is_set():
            try:
                outcome = self.run_once()
            except httpx.HTTPError as exc:
                event("API unreachable", error=type(exc).__name__)
                outcome = "idle"
            if outcome == "idle":
                self.stopping.wait(idle_seconds)
