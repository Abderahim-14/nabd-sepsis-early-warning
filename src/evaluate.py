"""Evaluate Nabd against NEWS2 on hospital B (never seen in training).

Run:  python -m src.evaluate
Writes reports/metrics.json, reports/comparison.png, reports/calibration.png, reports/subgroups.png
"""
import json

import matplotlib
import matplotlib.ticker
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
from sklearn.calibration import calibration_curve
from sklearn.metrics import average_precision_score, roc_auc_score

from .alerting import ward_board
from .config import DATA_DIR, LABS, RANDOM_SEED, REPORTS_DIR
from .nabd_model import NabdModel
from .train import split_patients

WINDOW_BEFORE_ONSET_H = 24  # an alert counts as timely if it fires in the 24 h before onset


def patient_level(df: pd.DataFrame, alert: np.ndarray) -> dict:
    d = df.assign(alert=alert)
    hours = d.groupby("pid")["hour"].max().add(1).sum()
    sep = d[d.septic_patient == 1]
    timely = sep[(sep.alert) & (sep.hour >= sep.onset_hour - WINDOW_BEFORE_ONSET_H) & (sep.hour <= sep.onset_hour)]
    first = timely.groupby("pid")["hour"].min()
    lead = (sep.groupby("pid")["onset_hour"].first()[first.index] - first)
    non = d[d.septic_patient == 0]
    return {
        "sensitivity_patients": float(first.size / max(sep.pid.nunique(), 1)),
        "median_lead_time_h": float(lead.median()) if len(lead) else None,
        "false_alarm_patients": float(non.groupby("pid")["alert"].any().mean()),
        "ppv_checks": float(d.loc[d.alert, "y"].mean()) if d.alert.any() else None,
        "alerts_per_100_patient_hours": float(d.alert.sum() / hours * 100),
        "alert_rate_checks": float(d.alert.mean()),
    }


def replay_wards(df: pd.DataFrame, res: pd.DataFrame, budget: int, ward_size: int = 20, max_patients: int = 4000) -> dict:
    """Group hospital-B patients into simulated wards and replay the alert manager hour by hour."""
    d = df[["pid", "hour", "septic_patient", "onset_hour"]].assign(risk=res.risk.to_numpy(), level=res.level.to_numpy(),
                                                                   above_floor=res.above_floor.to_numpy())
    rng = np.random.default_rng(RANDOM_SEED)
    pids = rng.permutation(d.pid.unique())[:max_patients]
    by_pid = {p: g.set_index("hour") for p, g in d.groupby("pid")}
    alerts, hours, detected = 0, 0, set()
    for w in range(0, len(pids), ward_size):
        ward = pids[w:w + ward_size]
        horizon = max(by_pid[p].index.max() for p in ward) + 1
        for h in range(horizon):
            pats = []
            for p in ward:
                g = by_pid[p]
                past = g.index[g.index <= h]
                if len(past) == 0 or h > g.index.max() + 4:
                    continue
                last = past.max()
                r = g.loc[last]
                pats.append({"id": p, "risk": r.risk, "level": r.level, "above_floor": bool(r.above_floor),
                             "stale_h": h - last, "septic": r.septic_patient, "onset": r.onset_hour})
            hours += len(pats)
            for s in ward_board(pats, budget):
                if s["status"] == "alert":
                    alerts += 1
                    if s["septic"] and s["onset"] - WINDOW_BEFORE_ONSET_H <= h <= s["onset"]:
                        detected.add(s["id"])
    n_sep = d[(d.septic_patient == 1) & d.pid.isin(pids)].pid.nunique()
    return {"budget": budget if budget < 99 else "none", "alerts_per_100_patient_hours": alerts / max(hours, 1) * 100,
            "sensitivity_patients": len(detected) / max(n_sep, 1)}


def main():
    model = NabdModel.load()
    A = pd.read_pickle(DATA_DIR / "processed_A.pkl")
    B = pd.read_pickle(DATA_DIR / "processed_B.pkl")
    _, _, ca = split_patients(A)

    res = model.predict(B)
    risk, y = res.risk.to_numpy(), B.y.to_numpy()

    # Fair comparison: Nabd threshold set on hospital A so that it alerts as often as NEWS2 >= 5 does there
    news_rate_A = float((ca.news2 >= 5).mean())
    thr = float(np.quantile(model.risk(ca), 1 - news_rate_A))

    rules = {
        "NEWS2 >= 5": B.news2.to_numpy() >= 5,
        "Nabd, same alert rate as NEWS2": risk >= thr,
        "Nabd, conformal high or floor": (res.level.to_numpy() == "high") | res.above_floor.to_numpy(),
    }
    m = {
        "hospital_B_patients": int(B.pid.nunique()), "hospital_B_checks": int(len(B)),
        "septic_patients": int(B[B.septic_patient == 1].pid.nunique()),
        "auroc": {"Nabd": float(roc_auc_score(y, risk)), "NEWS2": float(roc_auc_score(y, B.news2))},
        "auprc": {"Nabd": float(average_precision_score(y, risk)), "NEWS2": float(average_precision_score(y, B.news2)),
                  "prevalence": float(y.mean())},
        "matched_threshold": thr,
        "rules": {k: patient_level(B, v) for k, v in rules.items()},
        "levels": res.level.value_counts(normalize=True).round(4).to_dict(),
        "uncertain_rate": float((res.level == "uncertain").mean()),
        "floor": model.floor,
    }

    # Subgroups: AUROC for Nabd and NEWS2
    groups = {
        "Age 65+": B.Age >= 65, "Age < 65": B.Age < 65,
        "With lab results": B[[f"{l}_missing" for l in LABS]].min(axis=1) == 0,
        "Without lab results": B[[f"{l}_missing" for l in LABS]].min(axis=1) == 1,
    }
    m["subgroups"] = {}
    for name, mask in groups.items():
        mask = mask.to_numpy()
        if y[mask].min() == y[mask].max():
            continue
        m["subgroups"][name] = {"checks": int(mask.sum()),
                                "Nabd": float(roc_auc_score(y[mask], risk[mask])),
                                "NEWS2": float(roc_auc_score(y[mask], B.news2[mask]))}

    m["budget_replay"] = [replay_wards(B, res, b) for b in (1, 2, 99)]
    REPORTS_DIR.mkdir(exist_ok=True)
    (REPORTS_DIR / "metrics.json").write_text(json.dumps(m, indent=2))

    # --- Figures ---
    names = list(rules)
    fig, axs = plt.subplots(1, 3, figsize=(13, 4))
    for ax, key, title in zip(axs, ["sensitivity_patients", "false_alarm_patients", "alerts_per_100_patient_hours"],
                              ["Septic patients alerted in time", "Non-septic patients with ≥1 alarm",
                               "Alerts per 100 patient-hours"]):
        vals = [m["rules"][n][key] for n in names]
        ax.bar(range(len(names)), vals, color=["#9aa5ab", "#0f5e63", "#5cc3c8"])
        ax.set_xticks(range(len(names)), ["NEWS2 ≥ 5", "Nabd\n(same rate)", "Nabd\n(conformal)"])
        ax.set_title(title, fontsize=11)
        for i, v in enumerate(vals):
            ax.text(i, v, f"{v:.0%}" if key != "alerts_per_100_patient_hours" else f"{v:.1f}", ha="center", va="bottom")
        if key != "alerts_per_100_patient_hours":
            ax.yaxis.set_major_formatter(matplotlib.ticker.PercentFormatter(1.0))
        ax.spines[["top", "right"]].set_visible(False)
    fig.suptitle("Hospital B (external test): Nabd vs NEWS2", fontweight="bold")
    fig.tight_layout()
    fig.savefig(REPORTS_DIR / "comparison.png", dpi=160)

    fig, ax = plt.subplots(figsize=(5, 5))
    pt, pp = calibration_curve(y, risk, n_bins=10, strategy="quantile")
    ax.plot([0, 1], [0, 1], "--", color="#9aa5ab", label="Perfect calibration")
    ax.plot(pp, pt, "o-", color="#0f5e63", label="Nabd on hospital B")
    ax.set_xlabel("Predicted risk"), ax.set_ylabel("Observed share with sepsis within 6 h")
    ax.legend(), ax.spines[["top", "right"]].set_visible(False)
    fig.tight_layout()
    fig.savefig(REPORTS_DIR / "calibration.png", dpi=160)

    if m["subgroups"]:
        fig, ax = plt.subplots(figsize=(7, 4))
        g = list(m["subgroups"])
        x = np.arange(len(g))
        ax.bar(x - 0.2, [m["subgroups"][k]["NEWS2"] for k in g], 0.4, label="NEWS2", color="#9aa5ab")
        ax.bar(x + 0.2, [m["subgroups"][k]["Nabd"] for k in g], 0.4, label="Nabd", color="#0f5e63")
        ax.set_xticks(x, g), ax.set_ylim(0.5, 1.05), ax.set_ylabel("AUROC"), ax.legend(loc="lower right", ncol=2)
        ax.set_title("Performance by subgroup, hospital B"), ax.spines[["top", "right"]].set_visible(False)
        fig.tight_layout()
        fig.savefig(REPORTS_DIR / "subgroups.png", dpi=160)

    print(json.dumps(m, indent=2))


if __name__ == "__main__":
    main()
