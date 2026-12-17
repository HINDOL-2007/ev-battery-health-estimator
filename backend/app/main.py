import os
from typing import List, Literal, Optional

import joblib
import numpy as np
import pandas as pd
from fastapi import FastAPI, HTTPException
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, model_validator

from app.features import (
    CHEMISTRY_ADJUSTMENTS,
    FEATURES,
    RANGE_STANDARD_FACTORS,
    REAL_WORLD_FACTOR,
    TRAINING_BOUNDS,
    estimate_cycles,
    temperature_range_factor,
)

MODEL_PATH = os.path.join(os.path.dirname(__file__), "..", "model", "soh_model.joblib")
bundle = joblib.load(MODEL_PATH) if os.path.exists(MODEL_PATH) else None

_cors_raw = os.getenv("CORS_ORIGINS", "*").strip()
_allow_origins = [o.strip() for o in _cors_raw.split(",") if o.strip()] if _cors_raw else ["*"]

app = FastAPI(title="Used EV Battery Health & Range Estimator", version="1.1")
app.add_middleware(
    CORSMiddleware,
    allow_origins=_allow_origins,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type", "Accept"],
)


class PredictRequest(BaseModel):
    vehicle_age_years: float = Field(..., ge=0, le=15)
    odometer_km: float = Field(..., ge=0, le=400000)
    battery_capacity_kwh: float = Field(..., gt=5, le=250)
    claimed_range_km: float = Field(..., gt=50, le=900)
    charge_cycles: Optional[float] = Field(None, ge=0, le=5000)
    fast_charge_percent: float = Field(..., ge=0, le=100)
    avg_temperature_c: float = Field(..., ge=-20, le=55)
    avg_daily_km: Optional[float] = Field(None, ge=0, le=500)
    typical_charge_limit_percent: Optional[float] = Field(80, ge=50, le=100)
    battery_chemistry: Literal["unknown", "nmc", "lfp", "nca"] = "unknown"
    range_standard: Literal["WLTP", "EPA", "CLTC", "ARAI", "other"] = "WLTP"
    actual_soh_percent: Optional[float] = Field(None, ge=0, le=100)

    @model_validator(mode="after")
    def validate_combinations(self):
        if self.vehicle_age_years == 0 and self.odometer_km > 25000:
            raise ValueError("Vehicle age of 0 years cannot have an odometer above 25,000 km.")
        if self.vehicle_age_years == 0 and self.charge_cycles is not None and self.charge_cycles > 250:
            raise ValueError("Vehicle age of 0 years cannot have more than 250 charge cycles.")
        if self.charge_cycles == 0 and self.odometer_km > 5000:
            raise ValueError(
                "Charge cycles cannot be 0 with an odometer above 5,000 km. Leave charge cycles blank to estimate automatically."
            )
        efficiency = self.claimed_range_km / self.battery_capacity_kwh
        if efficiency < 1.8 or efficiency > 12.5:
            raise ValueError(
                f"Claimed range ({self.claimed_range_km:g} km) and battery capacity ({self.battery_capacity_kwh:g} kWh) "
                f"imply an unrealistic efficiency of {efficiency:.1f} km/kWh (expected 1.8–12.5 km/kWh)."
            )
        return self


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
    cycles_estimated: bool = False
    estimated_cycles_value: float = 0.0
    daily_km_defaulted: bool = False
    battery_chemistry: str = "unknown"
    chemistry_note: Optional[str] = None
    range_standard: str = "WLTP"
    actual_soh_percent: Optional[float] = None
    soh_difference: Optional[float] = None
    methodology_note: str = (
        "Estimate produced by a gradient-boosted regression model trained on synthetic physics-inspired "
        "Li-ion degradation data (calendar ageing, cycle ageing, temperature, fast-charge share, and charge limit)."
    )
    extrapolation_warning: Optional[str] = None


@app.exception_handler(RequestValidationError)
async def validation_handler(_, exc: RequestValidationError):
    first = exc.errors()[0]
    field = ".".join(str(p) for p in first["loc"] if p != "body")
    msg = first["msg"].removeprefix("Value error, ")
    detail = f"{field}: {msg}" if field else msg
    return JSONResponse(status_code=422, content={"error": "Invalid input", "details": detail})


def verdict_for(soh: float) -> str:
    return "Good" if soh >= 85 else "Fair" if soh >= 70 else "Risky"


def check_extrapolation(req: PredictRequest, cycles: float, daily_km: float, limit_pct: float) -> Optional[str]:
    values = {
        "vehicle_age_years": req.vehicle_age_years,
        "odometer_km": req.odometer_km,
        "battery_capacity_kwh": req.battery_capacity_kwh,
        "charge_cycles": cycles,
        "avg_temperature_c": req.avg_temperature_c,
        "avg_daily_km": daily_km,
        "typical_charge_limit_percent": limit_pct,
    }
    outside = []
    for key, (lo, hi) in TRAINING_BOUNDS.items():
        val = values[key]
        if val < lo or val > hi:
            outside.append(key.replace("_", " "))
    if not outside:
        return None
    return (
        "One or more inputs are outside the model's core calibration range "
        f"({', '.join(outside)}); tree-based estimates clamp near training boundaries."
    )


def make_tips(r: PredictRequest, soh: float) -> List[str]:
    tips = []
    limit_pct = r.typical_charge_limit_percent if r.typical_charge_limit_percent is not None else 80
    if r.fast_charge_percent > 40:
        tips.append("Frequent DC fast charging is speeding up degradation.")
    if limit_pct > 90:
        if r.battery_chemistry == "lfp":
            tips.append("LFP packs tolerate 100% charges better than NMC; periodic full charges also help BMS calibration.")
        else:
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
    return {
        "message": "EV Battery Health API is running",
        "version": "1.1",
        "docs": "/docs",
        "predict": "POST /predict",
    }


@app.get("/health")
def health():
    return {"status": "ok", "model_loaded": bundle is not None}


@app.post("/predict", response_model=PredictResponse)
def predict(req: PredictRequest):
    if bundle is None:
        raise HTTPException(503, detail="Model not trained yet. Run: python train_model.py")

    cycles_estimated = req.charge_cycles is None
    cycles = req.charge_cycles if req.charge_cycles is not None else estimate_cycles(req.odometer_km, req.claimed_range_km)
    daily_km_defaulted = req.avg_daily_km is None
    daily_km = req.avg_daily_km if req.avg_daily_km is not None else 40.0
    limit_pct = req.typical_charge_limit_percent if req.typical_charge_limit_percent is not None else 80.0

    row = pd.DataFrame([{
        "vehicle_age_years": req.vehicle_age_years,
        "odometer_km": req.odometer_km,
        "battery_capacity_kwh": req.battery_capacity_kwh,
        "charge_cycles": cycles,
        "fast_charge_percent": req.fast_charge_percent,
        "avg_temperature_c": req.avg_temperature_c,
        "typical_charge_limit_percent": limit_pct,
        "avg_daily_km": daily_km,
    }])[bundle["features"]]

    raw_soh = float(np.clip(bundle["mid"].predict(row)[0], 0, 100))
    raw_lo = float(np.clip(bundle["low"].predict(row)[0], 0, raw_soh))
    raw_hi = float(np.clip(bundle["high"].predict(row)[0], raw_soh, 100))

    chem_delta, chem_note = CHEMISTRY_ADJUSTMENTS.get(req.battery_chemistry, (0.0, None))
    # Only apply chemistry heuristic when the car has some age or mileage.
    effective_delta = chem_delta if (req.vehicle_age_years > 0 or req.odometer_km > 0) else 0.0
    soh = float(np.clip(raw_soh + effective_delta, 0, 100))
    lo = float(np.clip(raw_lo + effective_delta, 0, soh))
    hi = float(np.clip(raw_hi + effective_delta, soh, 100))

    band = hi - lo
    score = float(np.clip(1 - band / 30, 0.2, 0.95))      # narrow band => higher confidence
    if cycles_estimated:
        score = max(0.2, score - 0.08)                    # we guessed cycles
    if req.battery_chemistry != "unknown" and effective_delta != 0.0:
        score = max(0.2, score - 0.03)                    # heuristic chemistry adjustment
    extrapolation_warning = check_extrapolation(req, cycles, daily_km, limit_pct)
    if extrapolation_warning:
        score = max(0.2, score - 0.06)

    confidence = "High" if score >= 0.75 else "Medium" if score >= 0.5 else "Low"

    std_factor = RANGE_STANDARD_FACTORS.get(req.range_standard, REAL_WORLD_FACTOR)
    real_range = req.claimed_range_km * (soh / 100) * std_factor * temperature_range_factor(req.avg_temperature_c)
    real_range = min(real_range, req.claimed_range_km)

    soh_diff = round(req.actual_soh_percent - soh, 1) if req.actual_soh_percent is not None else None

    return PredictResponse(
        battery_health_percent=round(soh, 1),
        claimed_range_km=req.claimed_range_km,
        estimated_real_range_km=round(real_range),
        verdict=verdict_for(soh),
        confidence=confidence,
        confidence_score=round(score, 2),
        health_range_low=round(lo, 1),
        health_range_high=round(hi, 1),
        tips=make_tips(req, soh),
        cycles_estimated=cycles_estimated,
        estimated_cycles_value=round(cycles, 1),
        daily_km_defaulted=daily_km_defaulted,
        battery_chemistry=req.battery_chemistry,
        chemistry_note=chem_note,
        range_standard=req.range_standard,
        actual_soh_percent=req.actual_soh_percent,
        soh_difference=soh_diff,
        extrapolation_warning=extrapolation_warning,
    )
