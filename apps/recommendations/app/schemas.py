from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Candidate(Strict):
    id: str = Field(min_length=1, max_length=64)
    genres: list[str] = Field(default_factory=list, max_length=20)
    viewers: int = Field(ge=0)
    editorialPick: bool = False
    publishedAt: datetime


class HistoryItem(Strict):
    titleId: str = Field(min_length=1, max_length=64)
    genres: list[str] = Field(default_factory=list, max_length=20)
    completed: bool
    completionRate: float = Field(ge=0, le=1)
    watchedAt: datetime


class RecommendationRequest(Strict):
    now: datetime
    candidates: list[Candidate] = Field(max_length=1000)
    history: list[HistoryItem] = Field(default_factory=list, max_length=1000)
    limit: int = Field(default=12, ge=1, le=50)


class Recommendation(Strict):
    id: str
    score: float
    signals: dict[str, float]
    reasons: list[str]


class RecommendationResponse(Strict):
    strategy: str
    weights: dict[str, float]
    items: list[Recommendation]


class ViewEvent(Strict):
    titleId: str
    title: str = Field(max_length=200)
    viewer: str = Field(max_length=64)
    watchedMs: int = Field(ge=0)
    completed: bool
    platform: str = Field(max_length=20)
    startedAt: datetime


class AnalyticsRequest(Strict):
    events: list[ViewEvent] = Field(max_length=20000)
