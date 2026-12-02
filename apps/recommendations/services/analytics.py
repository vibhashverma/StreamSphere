from collections import Counter, defaultdict

from app.schemas import ViewEvent


def summarise(events: list[ViewEvent]) -> dict:
    views = len(events)
    titles: dict[str, dict] = defaultdict(lambda: {"views": 0, "watchedMs": 0, "completed": 0, "title": ""})
    for event in events:
        row = titles[event.titleId]
        row["title"] = event.title
        row["views"] += 1
        row["watchedMs"] += event.watchedMs
        row["completed"] += event.completed
    top = sorted(titles.items(), key=lambda kv: (-kv[1]["views"], -kv[1]["watchedMs"], kv[0]))[:10]
    daily = Counter(e.startedAt.date().isoformat() for e in events)
    return {
        "views": views,
        "uniqueViewers": len({e.viewer for e in events}),
        "watchTimeMinutes": round(sum(e.watchedMs for e in events) / 60000, 1),
        "completionRate": round(sum(e.completed for e in events) / views, 4) if views else 0.0,
        "topTitles": [
            {"titleId": title_id, "title": r["title"], "views": r["views"],
             "watchTimeMinutes": round(r["watchedMs"] / 60000, 1),
             "completionRate": round(r["completed"] / r["views"], 4)}
            for title_id, r in top
        ],
        "deviceMix": dict(sorted(Counter(e.platform for e in events).items())),
        "daily": [{"date": day, "views": daily[day]} for day in sorted(daily)],
    }
