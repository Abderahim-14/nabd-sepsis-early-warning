"""Load PhysioNet 2019, simulate emergency-department conditions, and build the feature tables.

Run:  python -m src.data      (writes data/processed_A.pkl and data/processed_B.pkl)
"""
import zlib
from typing import Optional
from pathlib import Path

import numpy as np
import pandas as pd
from joblib import Parallel, delayed

from .config import (CHECK_INTERVALS_H, DATA_DIR, HORIZON_H, KEEP_AFTER_ONSET_H, LAB_DROPOUT,
                     LABS, RANDOM_SEED, RESP_NOISE_SD, SET_A_GLOB, SET_B_GLOB, STATIC, VITALS)
from .features import patient_features


def simulate_ed(df: pd.DataFrame, rng: np.random.Generator) -> pd.DataFrame:
    """Turn hourly ICU rows into sparse ED-like observations."""
    df = df[VITALS + LABS + STATIC].copy()
    n = len(df)
    k = int(rng.choice(CHECK_INTERVALS_H))
    offset = int(rng.integers(0, k))
    check = np.zeros(n, dtype=bool)
    check[0] = True
    check[offset::k] = True
    df.loc[~check, VITALS] = np.nan
    noise = rng.normal(0, RESP_NOISE_SD, n).round()
    df["Resp"] = df["Resp"] + np.where(df["Resp"].notna(), noise, 0)
    for lab in LABS:
        drop = rng.random(n) < LAB_DROPOUT
        df.loc[drop, lab] = np.nan
    return df


def process_patient(path: Path, hospital: str) -> Optional[pd.DataFrame]:
    raw = pd.read_csv(path, sep="|")
    if raw.empty:
        return None
    label = raw["SepsisLabel"].to_numpy()
    septic = bool(label.max() == 1)
    onset = None
    if septic:
        first_pos = int(np.argmax(label == 1))
        onset = first_pos + HORIZON_H
        raw = raw.iloc[: onset + KEEP_AFTER_ONSET_H + 1]
        label = label[: len(raw)]
    rng = np.random.default_rng(RANDOM_SEED + zlib.crc32(path.stem.encode()))
    sim = simulate_ed(raw, rng)
    feats = patient_features(sim)
    if feats.empty:
        return None
    feats["y"] = label[feats["hour"].to_numpy()]
    feats["pid"] = path.stem
    feats["hospital"] = hospital
    feats["septic_patient"] = int(septic)
    feats["onset_hour"] = onset if onset is not None else -1
    return feats


def build(glob: str, hospital: str, limit: Optional[int] = None) -> pd.DataFrame:
    files = sorted(DATA_DIR.glob(glob))
    if limit:
        files = files[:limit]
    if not files:
        raise FileNotFoundError(f"No .psv files found for {glob} under {DATA_DIR}. Did the download finish?")
    print(f"Hospital {hospital}: {len(files)} patients")
    parts = Parallel(n_jobs=-1, batch_size=256)(delayed(process_patient)(f, hospital) for f in files)
    return pd.concat([p for p in parts if p is not None], ignore_index=True)


def main(limit: Optional[int] = None):
    for glob, h in ((SET_A_GLOB, "A"), (SET_B_GLOB, "B")):
        df = build(glob, h, limit)
        out = DATA_DIR / f"processed_{h}.pkl"
        df.to_pickle(out)
        print(f"  {len(df):,} checks, {df['pid'].nunique():,} patients, "
              f"{df.groupby('pid')['septic_patient'].first().mean():.1%} septic -> {out.name}")


if __name__ == "__main__":
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=None, help="use only the first N patients per hospital (quick test)")
    main(ap.parse_args().limit)
