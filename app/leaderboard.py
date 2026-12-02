"""Building a room's leaderboard (SPEC.md 6).

One board per room: an Overall tab and a tab per level. Higher scores rank
first; time only breaks ties, so speed never outweighs accuracy. Players with
the same score and time share a rank (1, 2, 2, 4).
"""

from app import db as database


def rank(entries):
    """Sort entries (dicts with score and time_ms) and give each a rank."""
    ordered = sorted(entries, key=lambda e: (-e["score"], e["time_ms"] if e["time_ms"] is not None else float("inf"), e["nickname"]))
    previous = None
    for position, entry in enumerate(ordered, start=1):
        key = (entry["score"], entry["time_ms"])
        if key != previous:
            entry["rank"] = position
            previous = key
        else:
            entry["rank"] = ordered[position - 2]["rank"]
    return ordered


def public(entry):
    """Only what the board shows: rank, nickname, score and time."""
    return {"rank": entry["rank"], "nickname": entry["nickname"], "score": entry["score"], "timeMs": entry["time_ms"]}


def build_board(db, room, levels):
    """The board for a room.

    `levels` is the scenario pack's level list; only the room's open levels are shown.
    """
    shown_levels = [level for level in levels if level["id"] in room["open_levels"]]
    counted = database.counted_scores(db, room["id"], room["attempt_mode"])
    everyone = database.nicknames_in_room(db, room["id"])

    by_level = {}
    for level in shown_levels:
        entries = [dict(row) for row in counted if row["level"] == level["id"]]
        by_level[level["id"]] = [public(entry) for entry in rank(entries)]

    totals = {name: {"nickname": name, "score": 0, "time_ms": None} for name in everyone}
    for row in counted:
        if row["level"] not in room["open_levels"] or row["nickname"] not in totals:
            continue
        total = totals[row["nickname"]]
        total["score"] += row["score"]
        total["time_ms"] = (total["time_ms"] or 0) + row["time_ms"]

    return {
        "room": {
            "code": room["code"],
            "status": room["status"],
            "attemptMode": room["attempt_mode"],
            "openLevels": room["open_levels"],
        },
        "levels": [{"id": level["id"], "number": level["number"], "title": level["title"]} for level in shown_levels],
        "overall": [public(entry) for entry in rank(list(totals.values()))],
        "byLevel": by_level,
        "version": room["board_version"],
    }
