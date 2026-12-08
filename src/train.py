"""Train Nabd on hospital A only.

Run:  python -m src.train
Splits hospital A by patient: 70% train, 15% validation (early stopping), 15% calibration
(isotonic calibration, conformal quantiles, safety floor). Hospital B is never touched here.
"""
import json

import lightgbm as lgb
import numpy as np
import pandas as pd
from sklearn.isotonic import IsotonicRegression
from sklearn.metrics import average_precision_score, roc_auc_score
from sklearn.model_selection import train_test_split

from .config import (CONFORMAL_ALPHA_NEG, CONFORMAL_ALPHA_POS, DATA_DIR, RANDOM_SEED, REPORTS_DIR,
                     SAFETY_FLOOR_TOP_FRACTION)
from .features import FEATURE_NAMES
from .nabd_model import NabdModel


def conformal_quantile(scores: np.ndarray, alpha: float) -> float:
    n = len(scores)
    level = min(1.0, np.ceil((n + 1) * (1 - alpha)) / n)
    return float(np.quantile(scores, level, method="higher"))


def split_patients(df: pd.DataFrame):
    pats = df.groupby("pid")["septic_patient"].first()
    tr, rest = train_test_split(pats.index, test_size=0.30, stratify=pats, random_state=RANDOM_SEED)
    va, ca = train_test_split(rest, test_size=0.50, stratify=pats[rest], random_state=RANDOM_SEED)
    return (df[df.pid.isin(s)] for s in (tr, va, ca))


def main():
    df = pd.read_pickle(DATA_DIR / "processed_A.pkl")
    tr, va, ca = split_patients(df)
    print(f"Train {tr.pid.nunique()} / val {va.pid.nunique()} / calib {ca.pid.nunique()} patients")

    pos, neg = tr.y.sum(), len(tr) - tr.y.sum()
    params = dict(objective="binary", learning_rate=0.03, num_leaves=31, min_data_in_leaf=100,
                  feature_fraction=0.8, bagging_fraction=0.8, bagging_freq=1, lambda_l2=1.0,
                  scale_pos_weight=float(np.sqrt(neg / max(pos, 1))), metric="average_precision",
                  verbose=-1, seed=RANDOM_SEED)
    dtr = lgb.Dataset(tr[FEATURE_NAMES], tr.y, feature_name=FEATURE_NAMES)
    dva = lgb.Dataset(va[FEATURE_NAMES], va.y, reference=dtr)
    booster = lgb.train(params, dtr, num_boost_round=3000, valid_sets=[dva],
                        callbacks=[lgb.early_stopping(150, verbose=False), lgb.log_evaluation(200)])
    print(f"Best iteration: {booster.best_iteration}")

    raw_ca = booster.predict(ca[FEATURE_NAMES].to_numpy(float), num_iteration=booster.best_iteration)
    iso = IsotonicRegression(out_of_bounds="clip", y_min=0, y_max=1).fit(raw_ca, ca.y)
    risk_ca = iso.predict(raw_ca)

    q_neg = conformal_quantile(risk_ca[ca.y.to_numpy() == 0], CONFORMAL_ALPHA_NEG)
    q_pos = conformal_quantile(1 - risk_ca[ca.y.to_numpy() == 1], CONFORMAL_ALPHA_POS)
    floor = float(np.quantile(risk_ca, 1 - SAFETY_FLOOR_TOP_FRACTION))

    model = NabdModel(booster=booster, calibrator=iso, q_neg=q_neg, q_pos=q_pos, floor=floor)
    model.metrics = {
        "train_patients": int(tr.pid.nunique()), "train_checks": int(len(tr)),
        "val_auroc": float(roc_auc_score(va.y, booster.predict(va[FEATURE_NAMES].to_numpy(float)))),
        "calib_auroc": float(roc_auc_score(ca.y, risk_ca)),
        "calib_auprc": float(average_precision_score(ca.y, risk_ca)),
        "q_neg": q_neg, "q_pos": q_pos, "floor": floor, "best_iteration": int(booster.best_iteration),
        "params": params,
    }
    path = model.save()
    REPORTS_DIR.mkdir(exist_ok=True)
    (REPORTS_DIR / "training.json").write_text(json.dumps(model.metrics, indent=2))
    print(json.dumps({k: v for k, v in model.metrics.items() if k != "params"}, indent=2))
    print(f"Saved {path}")


if __name__ == "__main__":
    main()
