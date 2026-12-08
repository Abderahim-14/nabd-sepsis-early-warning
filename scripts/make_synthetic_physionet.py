"""Write fake patients in PhysioNet 2019 .psv format, to smoke-test the pipeline without the real data.

Run:  python scripts/make_synthetic_physionet.py --n 1500
Never use these numbers in a report: they are invented.
"""
import argparse
from pathlib import Path

import numpy as np
import pandas as pd

COLS = ("HR|O2Sat|Temp|SBP|MAP|DBP|Resp|EtCO2|BaseExcess|HCO3|FiO2|pH|PaCO2|SaO2|AST|BUN|Alkalinephos|"
        "Calcium|Chloride|Creatinine|Bilirubin_direct|Glucose|Lactate|Magnesium|Phosphate|Potassium|"
        "Bilirubin_total|TroponinI|Hct|Hgb|PTT|WBC|Fibrinogen|Platelets|Age|Gender|Unit1|Unit2|"
        "HospAdmTime|ICULOS|SepsisLabel").split("|")


def patient(rng, septic):
    n = int(rng.integers(20, 60))
    t = np.arange(n)
    age = float(rng.integers(18, 90))
    hr, rr, sbp, temp, spo2 = (rng.normal(m, s) for m, s in ((82, 8), (17, 2), (125, 12), (37.0, 0.3), (97, 1.2)))
    drift = np.zeros(n)
    label = np.zeros(n, dtype=int)
    if septic:
        onset = int(rng.integers(12, n))
        start = onset - int(rng.integers(6, 14))
        drift = np.clip((t - start) / max(onset - start, 1), 0, 1.5)
        label[max(onset - 6, 0):] = 1
    d = pd.DataFrame({c: np.nan for c in COLS}, index=t)
    d["HR"] = hr + 30 * drift + rng.normal(0, 4, n)
    d["Resp"] = rr + 8 * drift + rng.normal(0, 1.5, n)
    d["SBP"] = sbp - 30 * drift + rng.normal(0, 6, n)
    d["Temp"] = temp + 1.3 * drift + rng.normal(0, 0.2, n)
    d["O2Sat"] = np.clip(spo2 - 4 * drift + rng.normal(0, 0.8, n), 80, 100)
    lab_rows = rng.random(n) < 0.25
    d.loc[lab_rows, "Lactate"] = (1.2 + 2.5 * drift + rng.normal(0, 0.3, n))[lab_rows]
    d.loc[lab_rows, "WBC"] = (8 + 6 * drift + rng.normal(0, 1.5, n))[lab_rows]
    d.loc[lab_rows, "Creatinine"] = (0.9 + 0.8 * drift + rng.normal(0, 0.15, n))[lab_rows]
    d.loc[rng.random(n) < 0.1, ["HR", "Resp"]] = np.nan
    d["Age"], d["Gender"], d["ICULOS"], d["SepsisLabel"] = age, int(rng.integers(0, 2)), t + 1, label
    return d.round(2)


def main(n, out):
    rng = np.random.default_rng(0)
    for setname, start in (("training_setA", 0), ("training_setB", 100000)):
        folder = Path(out) / "training" / setname
        folder.mkdir(parents=True, exist_ok=True)
        for i in range(n):
            patient(rng, rng.random() < 0.08).to_csv(folder / f"p{start + i:06d}.psv", sep="|", index=False, na_rep="NaN")
    print(f"Wrote {2 * n} synthetic patients under {out}/training/")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--n", type=int, default=1500)
    ap.add_argument("--out", default="data_synthetic")
    a = ap.parse_args()
    main(a.n, a.out)
