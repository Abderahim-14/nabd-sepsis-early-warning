"""NEWS2 (Royal College of Physicians, 2017), scale 1, room air.

Missing values score 0 points. AVPU is optional because PhysioNet 2019 has no consciousness score.
"""
import numpy as np


def _rr(v):
    return np.select([v <= 8, v <= 11, v <= 20, v <= 24], [3, 1, 0, 2], 3)


def _spo2(v):
    return np.select([v <= 91, v <= 93, v <= 95], [3, 2, 1], 0)


def _sbp(v):
    return np.select([v <= 90, v <= 100, v <= 110, v <= 219], [3, 2, 1, 0], 3)


def _hr(v):
    return np.select([v <= 40, v <= 50, v <= 90, v <= 110, v <= 130], [3, 1, 0, 1, 2], 3)


def _temp(v):
    return np.select([v <= 35.0, v <= 36.0, v <= 38.0, v <= 39.0], [3, 1, 0, 1], 2)


def news2(rr, spo2, sbp, hr, temp, avpu=None):
    """Vectorised NEWS2. Inputs are arrays (NaN = missing -> 0 points)."""
    parts = []
    for fn, v in ((_rr, rr), (_spo2, spo2), (_sbp, sbp), (_hr, hr), (_temp, temp)):
        v = np.asarray(v, dtype=float)
        parts.append(np.where(np.isnan(v), 0, fn(np.nan_to_num(v, nan=0.0))))
    score = np.sum(parts, axis=0)
    if avpu is not None:
        avpu = np.asarray(avpu, dtype=object)
        score = score + np.where((avpu != "A") & (avpu != None), 3, 0)  # noqa: E711
    return score.astype(int)
