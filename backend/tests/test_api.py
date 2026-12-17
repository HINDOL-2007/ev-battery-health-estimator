from fastapi.testclient import TestClient
from app.main import app, verdict_for

c = TestClient(app)
GOOD = dict(
    vehicle_age_years=4,
    odometer_km=62000,
    battery_capacity_kwh=30.2,
    claimed_range_km=312,
    charge_cycles=520,
    fast_charge_percent=40,
    avg_temperature_c=32,
    avg_daily_km=35,
    typical_charge_limit_percent=100,
)


def test_health():
    assert c.get("/health").json()["status"] == "ok"


def test_normal_prediction():
    r = c.post("/predict", json=GOOD).json()
    assert 0 <= r["battery_health_percent"] <= 100
    assert r["estimated_real_range_km"] <= r["claimed_range_km"]
    assert r["verdict"] in {"Good", "Fair", "Risky"}
    assert r["cycles_estimated"] is False
    assert r["daily_km_defaulted"] is False


def test_verdict_thresholds():
    assert verdict_for(85) == "Good"
    assert verdict_for(84.9) == "Fair"
    assert verdict_for(70) == "Fair"
    assert verdict_for(69.9) == "Risky"


def test_new_battery_is_good_and_old_is_worse():
    new = c.post("/predict", json={**GOOD, "vehicle_age_years": 0.2, "odometer_km": 2000, "charge_cycles": 10, "fast_charge_percent": 0}).json()
    old = c.post("/predict", json={**GOOD, "vehicle_age_years": 12, "odometer_km": 300000, "charge_cycles": 1800, "fast_charge_percent": 80}).json()
    assert new["battery_health_percent"] > 90 and new["verdict"] == "Good"
    assert old["battery_health_percent"] < new["battery_health_percent"] - 15


def test_cycles_optional_and_reported():
    g = {k: v for k, v in GOOD.items() if k != "charge_cycles"}
    r = c.post("/predict", json=g)
    assert r.status_code == 200
    body = r.json()
    assert body["cycles_estimated"] is True
    assert body["estimated_cycles_value"] > 0


def test_daily_km_optional_reported():
    g = {k: v for k, v in GOOD.items() if k != "avg_daily_km"}
    r = c.post("/predict", json=g)
    assert r.status_code == 200
    assert r.json()["daily_km_defaulted"] is True


def test_battery_capacity_is_used_by_model():
    small_pack = c.post("/predict", json={**GOOD, "battery_capacity_kwh": 25}).json()
    large_pack = c.post("/predict", json={**GOOD, "battery_capacity_kwh": 120}).json()
    assert small_pack["battery_health_percent"] < large_pack["battery_health_percent"]


def test_exclusive_lower_bounds():
    for bad in ({**GOOD, "battery_capacity_kwh": 5}, {**GOOD, "claimed_range_km": 50}):
        r = c.post("/predict", json=bad)
        assert r.status_code == 422 and r.json()["error"] == "Invalid input"


def test_cross_field_validation():
    cases = [
        {**GOOD, "vehicle_age_years": 0, "odometer_km": 100000, "charge_cycles": 200},
        {**GOOD, "vehicle_age_years": 0, "odometer_km": 5000, "charge_cycles": 500},
        {**GOOD, "odometer_km": 50000, "charge_cycles": 0},
        {**GOOD, "battery_capacity_kwh": 6, "claimed_range_km": 900},
        {**GOOD, "battery_capacity_kwh": 200, "claimed_range_km": 60},
    ]
    for bad in cases:
        r = c.post("/predict", json=bad)
        assert r.status_code == 422 and r.json()["error"] == "Invalid input"
        assert r.json()["details"]


def test_chemistry_range_standard_and_actual_soh():
    nmc = c.post("/predict", json={**GOOD, "battery_chemistry": "nmc", "range_standard": "WLTP"}).json()
    lfp = c.post("/predict", json={**GOOD, "battery_chemistry": "lfp", "range_standard": "ARAI", "actual_soh_percent": 90}).json()
    assert lfp["battery_health_percent"] >= nmc["battery_health_percent"]
    assert lfp["estimated_real_range_km"] < nmc["estimated_real_range_km"]
    assert lfp["soh_difference"] == round(90 - lfp["battery_health_percent"], 1)


def test_validation_errors():
    for bad in ({**GOOD, "avg_temperature_c": 200}, {**GOOD, "odometer_km": -5}, {**GOOD, "vehicle_age_years": "abc"}):
        r = c.post("/predict", json=bad)
        assert r.status_code == 422 and r.json()["error"] == "Invalid input"
    missing = {k: v for k, v in GOOD.items() if k != "claimed_range_km"}
    assert c.post("/predict", json=missing).status_code == 422


def test_deterministic():
    assert c.post("/predict", json=GOOD).json() == c.post("/predict", json=GOOD).json()
