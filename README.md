# Nabd — sepsis early warning for emergency departments

AI Ethics Workshop · Track 1 – AI and Healthcare · ENSIA, Section 2

Nabd predicts the risk that a patient in the emergency department (ED) develops sepsis within 6 hours, from a few
routine vital signs. It says "uncertain" when it cannot tell, explains each alert, limits alert load with a budget
and a safety floor, and logs every human decision. **Research prototype: not validated in Algeria, not for clinical use.**

## Pipeline

| Step | Script | What it does |
| --- | --- | --- |
| 1 | `src/data.py` | Loads PhysioNet 2019, simulates ED conditions (checks every 2–4 h, 70% of labs removed, noisy breathing rate), builds features |
| 2 | `src/train.py` | Trains LightGBM on hospital A, isotonic calibration, class-conditional conformal prediction, safety floor |
| 3 | `src/evaluate.py` | Tests on hospital B against NEWS2: AUROC/AUPRC, matched alert rate, lead time, calibration, subgroups, alert-budget replay |
| 4 | `src/api.py` + `web/` | FastAPI service and the night-shift web demo, scored live by the trained model |
| 5 | `src/ocr.py` | "Snap the monitor": reads vital signs from a monitor photo with Tesseract OCR |

Model inputs: heart rate, breathing rate, systolic BP, temperature, SpO₂ (latest value, change over 3 h and 6 h),
optional lactate / WBC / creatinine, age, hours since the previous check, NEWS2. AVPU is **not** in PhysioNet 2019,
so the model does not use it (the demo still uses it for NEWS2).

## Run it (Python 3.9+)

**Just want to run the demo?** The data is not in the repo, and you don't need it: the trained model
(`models/nabd.joblib`) and the results (`reports/`) are committed. Install the requirements and run
`uvicorn src.api:app`, then open http://127.0.0.1:8000. Download the data only to retrain or re-evaluate.

```bash
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
# macOS: LightGBM needs OpenMP -> brew install libomp

# 1. Data (open access, ~40,000 patients, ~181 MB; no account needed). Needs the AWS CLI: brew install awscli
aws s3 sync --no-sign-request s3://physionet-open/challenge-2019/1.0.0/training/ data/training/

# 2. Build features, train, evaluate
python -m src.data          # ~5 min  -> data/processed_A.pkl, processed_B.pkl
python -m src.train         # ~5 min  -> models/nabd.joblib, reports/training.json
python -m src.evaluate      # ~5 min  -> reports/metrics.json + comparison/calibration/subgroups .png

# 3. Demo
uvicorn src.api:app         # open http://127.0.0.1:8000
```

Optional, for "Snap the monitor": `brew install tesseract` (macOS). Demo monitor photos are in `web/samples/`
(regenerate with `python scripts/make_monitor_samples.py`).

## Demo features (hospital workflow)

Inspired by deployed systems (Duke Sepsis Watch, Johns Hopkins TREWS, UC San Diego COMPOSER, eCART, CONCERN):

- **Overview**: highest-risk patient as a multiple of the average ED patient, risk over the shift, a waterfall of
  why the model flagged them (SHAP turned into risk points), a model-result card and a "needs you" list.
- **Ward board** ranked by priority, with the model's risk, its answer (sepsis / no sepsis / not sure), SHAP
  reasons and a trend next to NEWS2. Filters by status.
- **Escalation chain**: an unacknowledged alert goes from the doctor on duty to the nurse in charge (15 min) and the
  senior physician (30 min). Demo clock: 1 second = 1 minute.
- **Confirm sepsis**: likely source, bedside qSOFA (pre-filled from vitals) and the decision: start the bundle,
  re-check in 1 hour, or not sepsis.
- **Hour-1 bundle with antibiotic stewardship**: antibiotics stay locked until cultures are taken (with an override
  when cultures are not possible), lactate, fluids when needed, 48-hour antibiotic review.
- **Nurse station**: re-check schedule, vitals entry typed, imported from the DME (simulated) or read from a monitor
  photo (OCR), with a live preview of the new risk.
- **Handover** written from the shift log, with open items and a sign-off checklist (copy or print).
- **Decision log** of every alert, acknowledgement, decision and reason, with CSV export.
- **Model results** and **Fairness** read live from `reports/metrics.json`.
- **Capacity**: resources, the register of what blocked treatment, and the alert budget setting.
- **What is real**: what is real, simulated, or not done yet.

The "Demo guide" bar walks through the night shift step by step; the arrows next to the clock move one hour.

No data yet? Smoke-test the whole pipeline on invented patients (never report these numbers):

```bash
python scripts/make_synthetic_physionet.py --n 1200 --out data
python -m src.data && python -m src.train && python -m src.evaluate
```

Quick run on part of the real data: `python -m src.data --limit 5000`.

## Design choices (see the AI Solution Design document)

- **Benchmark is NEWS2**, not a commercial model: every result is reported next to NEWS2 ≥ 5, and Nabd's threshold is
  set on hospital A to alert as often as NEWS2 does, for a fair comparison.
- **External validation**: training uses hospital A only; hospital B is the unseen test site.
- **Uncertainty**: Mondrian conformal prediction (`CONFORMAL_ALPHA_*` in `src/config.py`). Prediction set
  {sepsis} → high, {no sepsis} → low, both → uncertain (re-check within 1 h).
- **Explanations**: SHAP values from LightGBM (`pred_contrib`), turned into sentences.
- **Alert manager** (`src/alerting.py`): safety-floor patients always alert; the remaining budget goes to the
  highest-risk patients; others are queued.
- **No learning from dismissals**: recalibration is meant to use confirmed outcomes only (proposed, not built).

## Limitations

Trained on US ICU data with simulated ED sparsity; no AVPU; labels from Sepsis-3 onset as defined by PhysioNet;
no Algerian validation; synthetic demo patients. See the Technical Analysis for the validation path
(silent pilot → supervised pilot).

## Team

Abderahim Khefif (team leader, AI solution design) · Amani Haichour · Tarek Iouanoughene · Aya Elatra Hezam ·
Chahd Hammami · Minet Ellah Chouit
