"""Shared feature definitions + physics-based helpers (used by training AND the API)."""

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


def estimate_cycles(odometer_km: float, claimed_range_km: float) -> float:
    """If the seller doesn't know charge cycles: 1 full cycle ~ one full rated range."""
    return odometer_km / max(claimed_range_km, 1.0)


def temperature_range_factor(temp_c: float) -> float:
    """Real-world range multiplier from climate (batteries/HVAC are best near ~22C)."""
    if temp_c < 22:
        factor = 1.0 - 0.012 * (22 - temp_c)   # cold: lose ~1.2% per degree
    else:
        factor = 1.0 - 0.006 * (temp_c - 22)   # hot: AC load + losses
    return max(0.6, min(1.0, factor))


REAL_WORLD_FACTOR = 0.92  # rated (lab) range -> typical mixed real driving
