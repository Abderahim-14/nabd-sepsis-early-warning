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

```bash
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
# macOS: LightGBM needs OpenMP -> brew install libomp

# 1. Data (open access, ~40,000 patients; no account needed). On a Mac: brew install wget
cd data && wget -r -N -c -np -nH --cut-dirs=3 https://physionet.org/files/challenge-2019/1.0.0/training/ && cd ..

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

- **Ward board** ranked by priority, with the model's risk, prediction set and SHAP reasons next to NEWS2.
- **Escalation chain**: an unacknowledged alert goes from the doctor on duty to the nurse in charge (15 min) and the
  senior physician (30 min). Demo clock: 1 second = 1 minute.
- **Structured confirmation**: suspected source, bedside qSOFA (pre-filled from vitals), and the decision, including
  "sepsis likely but no ICU bed / no antibiotics".
- **Hour-1 bundle tracker with antibiotic stewardship**: cultures before antibiotics prompt, lactate, fluids when
  needed, 48-hour antibiotic review reminder.
- **Nurse station**: re-check schedule (who to measure next), vitals entry with import from the DME (simulated) or a
  monitor photo (OCR), live NEWS2 and model preview, entry time measured.
- **Shift handover** generated from the board, the log and the capacity register.
- **Management**: response times, escalations, bundle completion, cultures-before-antibiotics rate and the
  **capacity register** of what blocked treatment.
- **Decision log** of every alert, acknowledgement, decision and reason.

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
