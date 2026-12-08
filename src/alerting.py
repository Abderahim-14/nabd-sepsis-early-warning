"""Alert manager: safety floor first, then an alert budget for the intermediate (high-risk) band.

Used both by the evaluation (replaying hospital B hour by hour) and by the API (live ward board).
"""


def ward_board(patients, budget: int):
    """patients: list of dicts with keys id, risk, level ('high'|'low'|'uncertain'), above_floor, stale_h.

    Returns the same dicts with an added 'status':
      alert (floor or within budget) | queued | uncertain | low
    Floor alerts always fire and use budget slots first; remaining slots go to the highest-risk 'high' patients.
    """
    out = [dict(p) for p in patients]
    for p in out:
        if p.get("above_floor"):
            p["status"], p["floor"] = "alert", True
        elif p.get("stale_h", 0) >= 4 or p["level"] == "uncertain":
            p["status"] = "uncertain"
        elif p["level"] == "high":
            p["status"] = "high"
        else:
            p["status"] = "low"
    n_floor = sum(p["status"] == "alert" for p in out)
    slots = max(0, budget - n_floor)
    for i, p in enumerate(sorted((p for p in out if p["status"] == "high"), key=lambda p: -p["risk"])):
        p["status"] = "alert" if i < slots else "queued"
    return out
