import hmac
import json
import logging
import os
import time
import uuid
from pathlib import Path

from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from services.analytics import summarise
from services.ranking import rank

from app.schemas import AnalyticsRequest, RecommendationRequest, RecommendationResponse

log = logging.getLogger("recommendations")
env_file = Path(__file__).resolve().parents[3] / ".env"
if env_file.exists():
    for line in env_file.read_text("utf-8").splitlines():
        key, sep, value = line.strip().partition("=")
        if sep and not key.startswith("#"):
            os.environ.setdefault(key, value)
logging.basicConfig(level=logging.INFO, format="%(message)s")

app = FastAPI(title="StreamSphere Recommendations", version="1.0.0")
stats = {"requests_total": 0, "errors_total": 0}


def service_auth(authorization: str = Header(default="")) -> None:
    token = os.environ.get("RECO_TOKEN", "")
    if len(token) < 32 or not hmac.compare_digest(authorization.encode(), f"Bearer {token}".encode()):
        raise HTTPException(status_code=401, detail="Service authentication failed")


def error(status: int, code: str, message: str, request: Request, details=None) -> JSONResponse:
    return JSONResponse(status_code=status, content={"error": {"code": code, "message": message, "details": details, "requestId": request.state.request_id}})


@app.middleware("http")
async def observe(request: Request, call_next):
    request.state.request_id = request.headers.get("x-request-id") or str(uuid.uuid4())
    started = time.perf_counter()
    try:
        response = await call_next(request)
    except Exception:
        stats["errors_total"] += 1
        log.exception("unhandled error")
        response = error(500, "internal_error", "Something went wrong", request)
    stats["requests_total"] += 1
    response.headers["x-request-id"] = request.state.request_id
    log.info(json.dumps({"service": "recommendations", "requestId": request.state.request_id, "path": request.url.path,
                         "status": response.status_code, "ms": round((time.perf_counter() - started) * 1000, 1)}))
    return response


@app.exception_handler(RequestValidationError)
async def invalid(request: Request, exc: RequestValidationError):
    details = [{"field": ".".join(str(p) for p in e["loc"][1:]), "message": e["msg"]} for e in exc.errors()[:20]]
    return error(422, "validation_failed", "Invalid request body", request, details)


@app.exception_handler(HTTPException)
async def refused(request: Request, exc: HTTPException):
    return error(exc.status_code, "unauthenticated" if exc.status_code == 401 else "request_failed", exc.detail, request)


@app.get("/health")
def health():
    return {"status": "ok"}


@app.get("/ready")
def ready(request: Request):
    if len(os.environ.get("RECO_TOKEN", "")) < 32:
        return error(503, "not_ready", "Service credentials are not configured", request)
    return {"status": "ready"}


@app.get("/metrics")
def metrics():
    return stats


@app.post("/v1/recommendations", response_model=RecommendationResponse, dependencies=[Depends(service_auth)])
def recommendations(body: RecommendationRequest):
    return rank(body)


@app.post("/v1/analytics", dependencies=[Depends(service_auth)])
def analytics(body: AnalyticsRequest):
    return summarise(body.events)
