# EV Battery Health & Range Estimator – Backend (Hindol)

## Run
```bash
pip install -r requirements.txt
python data_generator.py     # builds data/synthetic_data.csv
python train_model.py        # trains + saves model/soh_model.joblib
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```
Docs for Swaraj/Sumit: http://localhost:8000/docs

Tests: `python -m pytest -q`

## Endpoints
- `GET /health`
- `POST /predict` (fields exactly as in the team guide; `charge_cycles` and `avg_daily_km` optional)

## How it works
1. **SoH model**: Gradient Boosting predicts battery health from age, odometer, charge cycles,
   fast-charge share, climate, charge limit, daily km. Two extra quantile models (10th/90th percentile)
   give a health range -> confidence level (narrow range = higher confidence).
2. **Real range** = claimed range x SoH x 0.92 (real-world factor) x temperature factor.
3. **Verdict**: >=85 Good, 70-85 Fair, <70 Risky.
4. **Cycles missing?** Estimated as odometer / claimed range, and confidence is lowered.

## Using real data (do this to boost credibility)
Download NASA / Oxford / Kaggle battery data, convert it to a CSV with the columns
`vehicle_age_years, odometer_km, battery_capacity_kwh, charge_cycles, fast_charge_percent, avg_temperature_c,
typical_charge_limit_percent, avg_daily_km, soh_percent`, save as `data/real_data.csv`,
re-run `python train_model.py`. It is merged automatically.

## Honest limitation (say this in the pitch)
Public data has no complete "used-car" records, so the base model is trained on a physics-inspired
simulation (calendar + cycle ageing, temperature, fast-charge and charge-limit stress) calibrated to
published Li-ion behaviour, and can be refined with real data. Accuracy numbers (MAE ~1.3 points)
are measured on that simulated set, so do not present them as real-world accuracy.

## Deploy (Render/Railway)
Build: `pip install -r requirements.txt && python data_generator.py && python train_model.py`
Start: `uvicorn app.main:app --host 0.0.0.0 --port $PORT`
