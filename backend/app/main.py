import os
from typing import List, Optional

import joblib
import numpy as np
import pandas as pd
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.exceptions import RequestValidationError
from pydantic import BaseModel, Field

from app.features import (FEATURES, REAL_WORLD_FACTOR, estimate_cycles,
                          temperature_range_factor)

MODEL_PATH = os.path.join(os.path.dirname(__file__), "..", "model", "soh_model.joblib")
bundle = joblib.load(MODEL_PATH) if os.path.exists(MODEL_PATH) else None

app = FastAPI(title="Used EV Battery Health & Range Estimator", version="1.0")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])


class PredictRequest(BaseModel):
    vehicle_age_years: float = Field(..., ge=0, le=15)
    odometer_km: float = Field(..., ge=0, le=400000)
    battery_capacity_kwh: float = Field(..., gt=5, le=250)
    claimed_range_km: float = Field(..., gt=50, le=900)
    charge_cycles: Optional[float] = Field(None, ge=0, le=5000)
    fast_charge_percent: float = Field(..., ge=0, le=100)
    avg_temperature_c: float = Field(..., ge=-20, le=55)
    avg_daily_km: Optional[float] = Field(40, ge=0, le=500)
    typical_charge_limit_percent: float = Field(100, ge=50, le=100)


class PredictResponse(BaseModel):
    battery_health_percent: float
    claimed_range_km: float
    estimated_real_range_km: float
    verdict: str
    confidence: str
    confidence_score: float
    health_range_low: float
    health_range_high: float
    tips: List[str]


@app.exception_handler(RequestValidationError)
async def validation_handler(_, exc: RequestValidationError):
    first = exc.errors()[0]
    field = ".".join(str(p) for p in first["loc"] if p != "body")
    return JSONResponse(status_code=422, content={
        "error": "Invalid input", "details": f"{field}: {first['msg']}"})


def verdict_for(soh: float) -> str:
    return "Good" if soh >= 85 else "Fair" if soh >= 70 else "Risky"


def make_tips(r: PredictRequest, soh: float) -> List[str]:
    tips = []
    if r.fast_charge_percent > 40:
        tips.append("Frequent DC fast charging is speeding up degradation.")
    if r.typical_charge_limit_percent > 90:
        tips.append("Charging to 80% instead of 100% for daily use can extend battery life.")
    if r.avg_temperature_c > 35:
        tips.append("Hot climate accelerates ageing; park in shade and avoid charging right after hard drives.")
    if r.avg_temperature_c < 5:
        tips.append("Cold weather cuts real range; pre-condition the car while plugged in.")
    if soh < 70:
        tips.append("Ask for an official battery health report or a diagnostic scan before buying, and negotiate the price.")
    if not tips:
        tips.append("Usage habits look battery-friendly. Still verify with a diagnostic scan before buying.")
    return tips

@app.get("/")
def root():
    return {"message": "EV Battery Health API is running", "docs": "/docs", "predict": "POST /predict"}
  
@app.get("/health")
def health():
    return {"status": "ok", "model_loaded": bundle is not None}


@app.post("/predict", response_model=PredictResponse)
def predict(req: PredictRequest):
    if bundle is None:
        raise HTTPException(503, detail="Model not trained yet. Run: python train_model.py")

    cycles = req.charge_cycles if req.charge_cycles is not None else estimate_cycles(req.odometer_km, req.claimed_range_km)
    row = pd.DataFrame([{
        "vehicle_age_years": req.vehicle_age_years, "odometer_km": req.odometer_km,
        "battery_capacity_kwh": req.battery_capacity_kwh, "charge_cycles": cycles,
        "fast_charge_percent": req.fast_charge_percent,
        "avg_temperature_c": req.avg_temperature_c,
        "typical_charge_limit_percent": req.typical_charge_limit_percent,
        "avg_daily_km": req.avg_daily_km if req.avg_daily_km is not None else 40,
    }])[bundle["features"]]

    soh = float(np.clip(bundle["mid"].predict(row)[0], 0, 100))
    lo = float(np.clip(bundle["low"].predict(row)[0], 0, soh))
    hi = float(np.clip(bundle["high"].predict(row)[0], soh, 100))

    band = hi - lo
    score = float(np.clip(1 - band / 30, 0.2, 0.95))      # narrow band => higher confidence
    if req.charge_cycles is None:
        score = max(0.2, score - 0.08)                    # we guessed cycles
    confidence = "High" if score >= 0.75 else "Medium" if score >= 0.5 else "Low"

    real_range = req.claimed_range_km * (soh / 100) * REAL_WORLD_FACTOR * temperature_range_factor(req.avg_temperature_c)
    real_range = min(real_range, req.claimed_range_km)

    return PredictResponse(
        battery_health_percent=round(soh, 1), claimed_range_km=req.claimed_range_km,
        estimated_real_range_km=round(real_range), verdict=verdict_for(soh),
        confidence=confidence, confidence_score=round(score, 2),
        health_range_low=round(lo, 1), health_range_high=round(hi, 1), tips=make_tips(req, soh))
