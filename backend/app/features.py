"""Shared feature definitions + physics-based helpers (used by training AND the API)."""

# Keep FEATURES unchanged so the pre-trained model/soh_model.joblib remains compatible.
FEATURES = [
    "vehicle_age_years",
    "odometer_km",
    "battery_capacity_kwh",
    "charge_cycles",
    "fast_charge_percent",
    "avg_temperature_c",
    "typical_charge_limit_percent",
    "avg_daily_km",
]

TRAINING_BOUNDS = {
    "vehicle_age_years": (0, 12),
    "odometer_km": (0, 350000),
    "battery_capacity_kwh": (20, 120),
    "charge_cycles": (0, 3500),
    "avg_temperature_c": (-10, 48),
    "avg_daily_km": (5, 150),
    "typical_charge_limit_percent": (80, 100),
}

# Approximate real-world driving multiplier by lab range test standard.
RANGE_STANDARD_FACTORS = {
    "WLTP": 0.92,
    "EPA": 0.98,
    "CLTC": 0.78,
    "ARAI": 0.76,
    "other": 0.90,
}

# Transparent post-model heuristic adjustments for battery chemistry
# (since the pre-trained model was trained without a chemistry feature).
CHEMISTRY_ADJUSTMENTS = {
    "unknown": (0.0, None),
    "nmc": (0.0, "NMC baseline matches the model's calibration."),
    "lfp": (3.0, "LFP packs typically age slower under cycling (+3.0 pts heuristic adjustment)."),
    "nca": (-1.5, "NCA packs can age slightly faster in heat/high charge limits (−1.5 pts heuristic adjustment)."),
}

REAL_WORLD_FACTOR = RANGE_STANDARD_FACTORS["WLTP"]


def estimate_cycles(odometer_km: float, claimed_range_km: float) -> float:
    """If the user doesn't know charge cycles: 1 full cycle ~ one full rated range."""
    return odometer_km / max(claimed_range_km, 1.0)


def temperature_range_factor(temp_c: float) -> float:
    """Real-world range multiplier from climate (batteries/HVAC are best near ~22C)."""
    if temp_c < 22:
        factor = 1.0 - 0.012 * (22 - temp_c)   # cold: lose ~1.2% per degree
    else:
        factor = 1.0 - 0.006 * (temp_c - 22)   # hot: AC load + losses
    return max(0.6, min(1.0, factor))
