"""
Builds a SYNTHETIC training set from a physics-inspired degradation model
(calendar ageing + cycle ageing + temperature/fast-charge/charge-limit stress),
calibrated to published Li-ion ranges. State this honestly in the UI and docs.

To use REAL data: put a CSV at data/real_data.csv with the columns in
app/features.py plus `soh_percent`. train_model.py merges it automatically.
"""
import numpy as np
import pandas as pd

RNG = np.random.default_rng(42)


def true_soh(age, capacity_kwh, cycles, fast_pct, temp, limit):
    temp_stress = 1 + 0.035 * np.maximum(0, temp - 25) + 0.015 * np.maximum(0, 8 - temp)
    limit_stress = 1 + 0.008 * np.maximum(0, limit - 80)
    calendar = 1.9 * np.power(age, 0.8) * temp_stress * limit_stress
    cycle = 0.0052 * cycles * (1 + 0.012 * fast_pct) * (1 + 0.5 * (temp_stress - 1))
    # Smaller packs typically experience deeper equivalent cycles for comparable use.
    capacity_stress = 1 + 0.08 * np.maximum(0, (60 - capacity_kwh) / 60)
    loss = (calendar + cycle) * capacity_stress
    knee = 0.0009 * np.maximum(0, loss - 18) ** 2      # accelerated decline late in life
    return np.clip(100 - loss - knee, 35, 100)


def generate(n=6000):
    age = RNG.uniform(0, 15, n)
    daily = np.clip(RNG.normal(45, 25, n), 0, 250)
    odometer = np.clip(age * 365 * daily * RNG.uniform(0.5, 1.1, n), 0, 400000)
    capacity = RNG.uniform(10, 200, n)
    range_km = np.clip(capacity * RNG.uniform(3.2, 8.5, n), 60, 900)
    cycles = np.clip(odometer / range_km * RNG.uniform(0.8, 1.3, n), 0, 5000)
    fast = np.clip(RNG.beta(1.5, 3, n) * 100, 0, 100)
    temp = np.clip(RNG.normal(25, 12, n), -20, 55)
    # Include continuous charge limits across 50-100% plus common presets (80/90/100).
    limit_choice = RNG.choice([80, 90, 100], n, p=[0.35, 0.15, 0.5])
    limit_cont = RNG.uniform(50, 100, n)
    limit = np.where(RNG.random(n) < 0.7, limit_choice, limit_cont)
    soh = true_soh(age, capacity, cycles, fast, temp, limit) + RNG.normal(0, 1.5, n)
    df = pd.DataFrame({
        "vehicle_age_years": age,
        "odometer_km": odometer,
        "battery_capacity_kwh": capacity,
        "charge_cycles": cycles,
        "fast_charge_percent": fast,
        "avg_temperature_c": temp,
        "typical_charge_limit_percent": limit,
        "avg_daily_km": daily,
        "soh_percent": np.clip(soh, 30, 100),
    })
    return df


if __name__ == "__main__":
    df = generate()
    df.to_csv("data/synthetic_data.csv", index=False)
    print(df.describe().round(1).T[["mean", "min", "max"]])
