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
