"""Feature computation, shared by training and the live API so both see exactly the same inputs.

Input: one patient as an hourly DataFrame (index = hour from arrival, 0..n-1) with columns
VITALS + LABS + Age. Hours without a measurement are NaN.
Output: one feature row per *check* (an hour where at least one vital sign was measured).
"""
import numpy as np
import pandas as pd

from .config import LABS, VITALS
from .news2 import news2

FEATURE_NAMES = (
    [f"{v}_last" for v in VITALS]
    + [f"{v}_d3" for v in VITALS]
    + [f"{v}_d6" for v in VITALS]
    + [f"{l}_last" for l in LABS]
    + [f"{l}_age_h" for l in LABS]
    + [f"{l}_missing" for l in LABS]
    + ["hours_since_prev_check", "n_checks", "hours_in_ed", "Age", "news2"]
)


def _lagged(filled: pd.Series, lag: int) -> np.ndarray:
    """Value of a forward-filled series `lag` hours earlier (first known value if too early)."""
    shifted = filled.shift(lag)
    first = filled.dropna().iloc[0] if filled.notna().any() else np.nan
    return shifted.fillna(first).to_numpy()


def patient_features(df: pd.DataFrame) -> pd.DataFrame:
    df = df.reset_index(drop=True)
    hours = np.arange(len(df))
    out = {}
    for v in VITALS:
        filled = df[v].ffill()
        out[f"{v}_last"] = filled.to_numpy()
        out[f"{v}_d3"] = filled.to_numpy() - _lagged(filled, 3)
        out[f"{v}_d6"] = filled.to_numpy() - _lagged(filled, 6)
    for l in LABS:
        seen = df[l].notna()
        out[f"{l}_last"] = df[l].ffill().to_numpy()
        last_seen = pd.Series(np.where(seen, hours, np.nan)).ffill().to_numpy()
        out[f"{l}_age_h"] = hours - last_seen
        out[f"{l}_missing"] = np.isnan(last_seen).astype(int)

    is_check = df[VITALS].notna().any(axis=1).to_numpy()
    check_hours = pd.Series(np.where(is_check, hours, np.nan))
    prev_check = check_hours.shift(1).ffill().to_numpy()
    out["hours_since_prev_check"] = np.where(np.isnan(prev_check), 0, hours - prev_check)
    out["n_checks"] = np.cumsum(is_check)
    out["hours_in_ed"] = hours
    out["Age"] = df["Age"].ffill().bfill().to_numpy() if "Age" in df else np.nan
    out["news2"] = news2(out["Resp_last"], out["O2Sat_last"], out["SBP_last"], out["HR_last"], out["Temp_last"])

    feats = pd.DataFrame(out)[FEATURE_NAMES]
    feats.insert(0, "hour", hours)
    return feats[is_check].reset_index(drop=True)
