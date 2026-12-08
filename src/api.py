"""Nabd API + web demo.

Run:  uvicorn src.api:app --reload      then open http://127.0.0.1:8000
"""
import json
from typing import List, Optional

import numpy as np
import pandas as pd
from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .alerting import ward_board
from .config import LABS, REPORTS_DIR, VITALS, WEB_DIR
from .features import patient_features
from .nabd_model import NabdModel
from . import ocr

app = FastAPI(title="Nabd sepsis early warning", version="1.0")
model = NabdModel.load()

FIELD_TO_COL = {"hr": "HR", "rr": "Resp", "sbp": "SBP", "temp": "Temp", "spo2": "O2Sat",
                "lactate": "Lactate", "wbc": "WBC", "creatinine": "Creatinine"}


class Check(BaseModel):
    hour: int = Field(ge=0, le=240)
    hr: Optional[float] = None
    rr: Optional[float] = None
    sbp: Optional[float] = None
    temp: Optional[float] = None
    spo2: Optional[float] = None
    lactate: Optional[float] = None
    wbc: Optional[float] = None
    creatinine: Optional[float] = None


class Patient(BaseModel):
    id: str
    age: float
    checks: List[Check]


class BoardRequest(BaseModel):
    hour: int
    budget: int = 1
    patients: List[Patient]


def to_hourly(p: Patient, upto: Optional[int] = None) -> pd.DataFrame:
    checks = [c for c in p.checks if upto is None or c.hour <= upto]
    if not checks:
        return pd.DataFrame()
    n = max(c.hour for c in checks) + 1
    df = pd.DataFrame(np.nan, index=range(n), columns=VITALS + LABS + ["Age"])
    df["Age"] = p.age
    for c in checks:
        for f, col in FIELD_TO_COL.items():
            v = getattr(c, f)
            if v is not None:
                df.loc[c.hour, col] = v
    return df


def predict_patient(p: Patient, upto: Optional[int] = None):
    df = to_hourly(p, upto)
    if df.empty:
        return None
    feats = patient_features(df)
    if feats.empty:
        return None
    res = model.predict(feats)
    return res


SCENARIOS = json.loads((WEB_DIR / "scenarios.json").read_text())


@app.get("/api/dme/{patient_id}")
def dme(patient_id: str, hour: int):
    """SIMULATED link to the hospital electronic medical record (DME): latest charted vitals up to `hour`."""
    p = next((x for x in SCENARIOS["patients"] if x["id"] == patient_id), None)
    if p is None:
        raise HTTPException(404, "Unknown patient")
    if not p.get("dme"):
        return {"available": False, "message": "Patient not yet registered in the DME — enter vitals manually."}
    for h in range(min(hour, len(p["v"]) - 1), -1, -1):
        v = p["v"][h]
        if v:
            return {"available": True, "source": "DME (simulated)", "charted_at": SCENARIOS["hours"][h], "hour": h,
                    "vitals": {"rr": v[0], "hr": v[1], "sbp": v[2], "temp": v[3], "spo2": v[4], "avpu": v[5],
                               "lactate": v[6] if len(v) > 6 else None}}
    return {"available": False, "message": "No vitals charted yet."}


class Photo(BaseModel):
    image_base64: str


@app.post("/api/ocr")
def read_monitor(photo: Photo):
    """Snap the monitor: OCR the vital signs from a monitor photo. The nurse confirms every value."""
    import base64
    if not ocr.available():
        raise HTTPException(503, "Tesseract is not installed on this computer (macOS: brew install tesseract).")
    data = base64.b64decode(photo.image_base64.split(",")[-1])
    return ocr.read_vitals(data)


@app.get("/api/info")
def info():
    def read(name):
        f = REPORTS_DIR / name
        return json.loads(f.read_text()) if f.exists() else None
    return {"version": model.version, "floor": model.floor, "q_neg": model.q_neg, "q_pos": model.q_pos,
            "low_below": model.q_neg, "sepsis_possible_above": 1 - model.q_pos,
            "training": read("training.json"), "evaluation": read("metrics.json")}


@app.post("/api/predict")
def predict(p: Patient):
    res = predict_patient(p)
    if res is None:
        raise HTTPException(400, "No vital signs in the request")
    return {"version": model.version, "predictions": json.loads(res.to_json(orient="records"))}


@app.post("/api/board")
def board(req: BoardRequest):
    rows = []
    for p in req.patients:
        res = predict_patient(p, req.hour)
        if res is None:
            rows.append({"id": p.id, "risk": 0.0, "level": "uncertain", "above_floor": False, "stale_h": 99,
                         "history": [], "reasons": [], "news2": None, "last_check": None})
            continue
        last = res.iloc[-1]
        rows.append({"id": p.id, "risk": float(last.risk), "level": last.level, "above_floor": bool(last.above_floor),
                     "stale_h": int(req.hour - last.hour), "last_check": int(last.hour), "news2": int(last.news2),
                     "reasons": last.reasons,
                     "history": [{"hour": int(h), "risk": float(r), "level": l} for h, r, l in zip(res.hour, res.risk, res.level)]})
    return {"hour": req.hour, "budget": req.budget, "version": model.version, "floor": model.floor,
            "patients": ward_board(rows, req.budget)}


REPORTS_DIR.mkdir(exist_ok=True)
app.mount("/reports", StaticFiles(directory=REPORTS_DIR), name="reports")
app.mount("/web", StaticFiles(directory=WEB_DIR), name="web")


@app.get("/")
def index():
    return FileResponse(WEB_DIR / "index.html")
