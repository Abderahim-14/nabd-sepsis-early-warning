"""Central configuration for Nabd: paths, inputs, ED simulation and decision thresholds."""
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA_DIR = ROOT / "data"
MODELS_DIR = ROOT / "models"
REPORTS_DIR = ROOT / "reports"
WEB_DIR = ROOT / "web"

# PhysioNet 2019: training_setA = hospital A (train), training_setB = hospital B (external test)
SET_A_GLOB = "**/training_setA/*.psv"
SET_B_GLOB = "**/training_setB/*.psv"

# Nabd inputs (PhysioNet column names). AVPU is not in PhysioNet 2019: documented limitation.
VITALS = ["HR", "Resp", "SBP", "Temp", "O2Sat"]
LABS = ["Lactate", "WBC", "Creatinine"]
STATIC = ["Age"]

# Emergency-department simulation (from the Technical Analysis)
CHECK_INTERVALS_H = [2, 3, 4]   # vitals measured every 2-4 h instead of hourly ICU data
LAB_DROPOUT = 0.7               # most lab values are missing in the ED
RESP_NOISE_SD = 1.5             # breathing rate is often estimated on busy shifts
RANDOM_SEED = 42

# Prediction target: PhysioNet's SepsisLabel turns on 6 h before sepsis onset
HORIZON_H = 6
KEEP_AFTER_ONSET_H = 0          # stop scoring a patient once sepsis onset is reached

# Conformal prediction (class-conditional / Mondrian), error rate per class
CONFORMAL_ALPHA_NEG = 0.10
CONFORMAL_ALPHA_POS = 0.20

# Alert manager
SAFETY_FLOOR_TOP_FRACTION = 0.005   # floor = risk level of the top 0.5% of checks on calibration data
DEFAULT_ALERT_BUDGET = 1            # max simultaneous budgeted alerts per ward (night, 1 doctor)

MODEL_VERSION = "v1.0-physionet2019"
