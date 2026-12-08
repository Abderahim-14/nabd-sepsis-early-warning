"""The Nabd model bundle: risk model + calibration + conformal uncertainty + explanations.

Saved as one file (models/nabd.joblib) so the API loads exactly what training produced.
"""
from dataclasses import dataclass, field

import joblib
import lightgbm as lgb
import numpy as np
import pandas as pd
from sklearn.isotonic import IsotonicRegression

from .config import MODEL_VERSION, MODELS_DIR
from .features import FEATURE_NAMES

# Plain-language templates for the explanation layer: feature -> sentence
TEMPLATES = {
    "HR_last": "Heart rate {v:.0f} bpm", "HR_d3": "Heart rate {s} {a:.0f} bpm in 3 h", "HR_d6": "Heart rate {s} {a:.0f} bpm in 6 h",
    "Resp_last": "Breathing rate {v:.0f}/min", "Resp_d3": "Breathing rate {s} {a:.0f}/min in 3 h", "Resp_d6": "Breathing rate {s} {a:.0f}/min in 6 h",
    "SBP_last": "Systolic BP {v:.0f} mmHg", "SBP_d3": "Systolic BP {s} {a:.0f} mmHg in 3 h", "SBP_d6": "Systolic BP {s} {a:.0f} mmHg in 6 h",
    "Temp_last": "Temperature {v:.1f} °C", "Temp_d3": "Temperature {s} {a:.1f} °C in 3 h", "Temp_d6": "Temperature {s} {a:.1f} °C in 6 h",
    "O2Sat_last": "SpO₂ {v:.0f}%", "O2Sat_d3": "SpO₂ {s} {a:.0f} points in 3 h", "O2Sat_d6": "SpO₂ {s} {a:.0f} points in 6 h",
    "Lactate_last": "Lactate {v:.1f} mmol/L", "WBC_last": "White cells {v:.1f} ×10⁹/L", "Creatinine_last": "Creatinine {v:.2f} mg/dL",
    "Lactate_missing": "No lactate result yet", "WBC_missing": "No white cell count yet", "Creatinine_missing": "No creatinine result yet",
    "hours_since_prev_check": "{v:.0f} h since the previous check", "n_checks": "{v:.0f} checks so far",
    "hours_in_ed": "{v:.0f} h in the department", "Age": "Age {v:.0f}", "news2": "NEWS2 {v:.0f}",
}


def sentence(feature: str, value: float) -> str:
    t = TEMPLATES.get(feature, feature + " {v}")
    if np.isnan(value):
        return feature.replace("_", " ") + " not measured"
    return t.format(v=value, a=abs(value), s="up" if value >= 0 else "down")


@dataclass
class NabdModel:
    booster: lgb.Booster
    calibrator: IsotonicRegression
    q_neg: float                 # conformal quantile for class 0
    q_pos: float                 # conformal quantile for class 1
    floor: float                 # safety-floor risk level
    version: str = MODEL_VERSION
    metrics: dict = field(default_factory=dict)

    def _X(self, feats: pd.DataFrame) -> np.ndarray:
        return feats[FEATURE_NAMES].to_numpy(dtype=float)

    def risk(self, feats: pd.DataFrame) -> np.ndarray:
        raw = self.booster.predict(self._X(feats))
        return np.clip(self.calibrator.predict(raw), 0, 1)

    def prediction_set(self, risk: np.ndarray):
        """Mondrian conformal: include 'no sepsis' if risk <= q_neg; include 'sepsis' if 1-risk <= q_pos."""
        has_neg = risk <= self.q_neg
        has_pos = (1 - risk) <= self.q_pos
        level = np.where(has_pos & ~has_neg, "high", np.where(has_neg & ~has_pos, "low", "uncertain"))
        return level

    def explain(self, feats: pd.DataFrame, top: int = 3):
        """Top-k reasons per row from LightGBM's built-in SHAP values (pred_contrib)."""
        X = self._X(feats)
        contrib = self.booster.predict(X, pred_contrib=True)[:, :-1]
        out = []
        for row, c in zip(X, contrib):
            idx = [i for i in np.argsort(-c) if c[i] > 0][:top]
            out.append([{"feature": FEATURE_NAMES[i], "text": sentence(FEATURE_NAMES[i], row[i]),
                         "contribution": float(c[i])} for i in idx])
        return out

    def predict(self, feats: pd.DataFrame) -> pd.DataFrame:
        r = self.risk(feats)
        res = pd.DataFrame({"hour": feats["hour"].to_numpy(), "risk": r, "level": self.prediction_set(r),
                            "news2": feats["news2"].to_numpy(), "above_floor": r >= self.floor})
        res["reasons"] = self.explain(feats)
        return res

    def save(self, path=None):
        path = path or MODELS_DIR / "nabd.joblib"
        path.parent.mkdir(exist_ok=True)
        joblib.dump(self, path)
        return path

    @staticmethod
    def load(path=None) -> "NabdModel":
        return joblib.load(path or MODELS_DIR / "nabd.joblib")
