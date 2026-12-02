"""
Transparent weighted ranking. This is a rule-based heuristic, not machine learning.
Every score is the sum of weight x signal, and each signal is returned with the result.
"""

from collections import defaultdict
from datetime import datetime

from app.schemas import Candidate, HistoryItem, Recommendation, RecommendationRequest, RecommendationResponse

PERSONAL = {"genre_affinity": 0.45, "in_progress": 0.15, "popularity": 0.20, "recency": 0.12, "editorial": 0.08}
COLD_START = {"popularity": 0.60, "editorial": 0.25, "recency": 0.15}
HISTORY_HALF_LIFE_DAYS = 30
CATALOG_HALF_LIFE_DAYS = 90


def _decay(then: datetime, now: datetime, half_life: float) -> float:
    return 0.5 ** (max((now - then).total_seconds(), 0) / 86400 / half_life)


def genre_affinity(history: list[HistoryItem], now: datetime) -> dict[str, float]:
    """Recent, well-watched titles count most. Normalised so the favourite genre is 1."""
    totals: dict[str, float] = defaultdict(float)
    for item in history:
        weight = (0.2 + item.completionRate) * _decay(item.watchedAt, now, HISTORY_HALF_LIFE_DAYS)
        for genre in item.genres:
            totals[genre] += weight
    top = max(totals.values(), default=0)
    return {genre: value / top for genre, value in totals.items()} if top else {}


def _signals(c: Candidate, affinity: dict[str, float], partial: dict[str, float], most: int, now: datetime) -> dict[str, float]:
    return {
        "genre_affinity": max((affinity.get(g, 0.0) for g in c.genres), default=0.0),
        "in_progress": partial.get(c.id, 0.0),
        "popularity": c.viewers / most if most else 0.0,
        "recency": _decay(c.publishedAt, now, CATALOG_HALF_LIFE_DAYS),
        "editorial": 1.0 if c.editorialPick else 0.0,
    }


def _reasons(signals: dict[str, float], c: Candidate, affinity: dict[str, float]) -> list[str]:
    reasons = []
    if signals.get("in_progress", 0) > 0:
        reasons.append("You started watching this")
    if signals.get("genre_affinity", 0) >= 0.5:
        favourite = max(c.genres, key=lambda g: affinity.get(g, 0))
        reasons.append(f"Because you watch {favourite}")
    if signals["popularity"] >= 0.5:
        reasons.append("Popular with viewers")
    if signals["editorial"]:
        reasons.append("Editor's pick")
    if signals["recency"] >= 0.7:
        reasons.append("Recently added")
    return reasons or ["More to explore"]


def rank(request: RecommendationRequest) -> RecommendationResponse:
    finished = {h.titleId for h in request.history if h.completed}
    partial = {h.titleId: h.completionRate for h in request.history if not h.completed and h.completionRate > 0.05}
    affinity = genre_affinity(request.history, request.now)
    cold = not request.history
    weights = COLD_START if cold else PERSONAL
    eligible = [c for c in request.candidates if c.id not in finished]  # finished titles are excluded
    most = max((c.viewers for c in eligible), default=0)
    items = []
    for candidate in eligible:
        signals = _signals(candidate, affinity, partial, most, request.now)
        score = sum(weight * signals[name] for name, weight in weights.items())
        items.append(
            Recommendation(
                id=candidate.id,
                score=round(score, 6),
                signals={name: round(signals[name], 4) for name in weights},
                reasons=_reasons(signals, candidate, affinity),
            )
        )
    items.sort(key=lambda r: (-r.score, r.id))  # deterministic, ties broken by id
    return RecommendationResponse(strategy="cold_start" if cold else "personalised", weights=weights, items=items[: request.limit])
