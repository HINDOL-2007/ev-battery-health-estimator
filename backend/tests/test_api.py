from fastapi.testclient import TestClient
from app.main import app

c = TestClient(app)
GOOD = dict(vehicle_age_years=4, odometer_km=62000, battery_capacity_kwh=30.2, claimed_range_km=312,
            charge_cycles=520, fast_charge_percent=40, avg_temperature_c=32, avg_daily_km=35,
            typical_charge_limit_percent=100)


def test_health():
    assert c.get("/health").json()["status"] == "ok"


def test_normal_prediction():
    r = c.post("/predict", json=GOOD).json()
    assert 0 <= r["battery_health_percent"] <= 100
    assert r["estimated_real_range_km"] <= r["claimed_range_km"]
    assert r["verdict"] in {"Good", "Fair", "Risky"}


def test_new_battery_is_good_and_old_is_worse():
    new = c.post("/predict", json={**GOOD, "vehicle_age_years": 0.2, "odometer_km": 2000, "charge_cycles": 10, "fast_charge_percent": 0}).json()
    old = c.post("/predict", json={**GOOD, "vehicle_age_years": 12, "odometer_km": 300000, "charge_cycles": 1800, "fast_charge_percent": 80}).json()
    assert new["battery_health_percent"] > 90 and new["verdict"] == "Good"
    assert old["battery_health_percent"] < new["battery_health_percent"] - 15


def test_cycles_optional():
    g = {k: v for k, v in GOOD.items() if k != "charge_cycles"}
    assert c.post("/predict", json=g).status_code == 200


def test_battery_capacity_is_used_by_model():
    small_pack = c.post("/predict", json={**GOOD, "battery_capacity_kwh": 25}).json()
    large_pack = c.post("/predict", json={**GOOD, "battery_capacity_kwh": 120}).json()
    assert small_pack["battery_health_percent"] < large_pack["battery_health_percent"]


def test_validation_errors():
    for bad in ({**GOOD, "avg_temperature_c": 200}, {**GOOD, "odometer_km": -5}, {**GOOD, "vehicle_age_years": "abc"}):
        r = c.post("/predict", json=bad)
        assert r.status_code == 422 and r.json()["error"] == "Invalid input"
    missing = {k: v for k, v in GOOD.items() if k != "claimed_range_km"}
    assert c.post("/predict", json=missing).status_code == 422


def test_deterministic():
    assert c.post("/predict", json=GOOD).json() == c.post("/predict", json=GOOD).json()
