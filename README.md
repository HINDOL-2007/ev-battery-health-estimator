# Cellar: Used EV Battery Health & Real-World Range Estimator

> Know the real health of a used EV battery before you buy it.

Built for the **DOOMSNIGHT Hackathon** (Problem #04: *Used EV Battery Health and Real-World Range Estimator*).

Second-hand EV buyers struggle to judge a battery's true condition, and the dashboard range number is unreliable because it ignores age, charging habits and climate. Cellar takes a few details about the car and returns:

- **Battery health (State of Health) in %**
- **Estimated real-world range** compared with the claimed range
- **A verdict:** Good / Fair / Risky
- **A confidence level** with a health range (low to high)
- **Practical tips** to slow battery ageing

## Live demo

| | Link |
|---|---|
| Web app | https://ev-battery-health-estimator-1.onrender.com |
| API | https://ev-battery-health-estimator-gkrd.onrender.com |
| API docs | https://ev-battery-health-estimator-gkrd.onrender.com/docs |

> The API runs on a free Render instance and sleeps when idle. The first request can take about 50 seconds while it wakes up.

## Repository structure

```
.
├── backend/
│   ├── app/
│   │   ├── main.py          # FastAPI app (/health, /predict)
│   │   └── features.py      # shared features + range formulas
│   ├── data_generator.py    # builds the training dataset
│   ├── train_model.py       # trains and saves the model
│   ├── tests/test_api.py    # API tests
│   └── requirements.txt
├── index.html               # frontend
├── app.js                   # frontend logic (calls the API)
├── config.js                # API base URL
├── styles.css
└── README.md
```

## How it works

1. **Health model.** A Gradient Boosting model predicts battery State of Health from vehicle age, odometer, charge cycles, share of fast charging, average climate, usual charge limit and daily distance.
2. **Confidence.** Two extra quantile models (10th and 90th percentile) give a health range. A narrow range means higher confidence. If charge cycles are not provided, they are estimated from the odometer and confidence is lowered.
3. **Real range.** `claimed range × health × real-world factor × temperature factor`.
4. **Verdict.** 85% or more is Good, 70 to 85% is Fair, below 70% is Risky.

## API

### `POST /predict`

Request:

```json
{
  "vehicle_age_years": 4,
  "odometer_km": 62000,
  "battery_capacity_kwh": 30.2,
  "claimed_range_km": 312,
  "charge_cycles": 520,
  "fast_charge_percent": 40,
  "avg_temperature_c": 32,
  "avg_daily_km": 35,
  "typical_charge_limit_percent": 100
}
```

`charge_cycles` and `avg_daily_km` are optional.

Response:

```json
{
  "battery_health_percent": 86.8,
  "claimed_range_km": 312,
  "estimated_real_range_km": 234,
  "verdict": "Good",
  "confidence": "High",
  "confidence_score": 0.87,
  "health_range_low": 85.7,
  "health_range_high": 89.5,
  "tips": ["Charging to 80% instead of 100% for daily use can extend battery life."]
}
```

Invalid input returns `422` with `{ "error": "Invalid input", "details": "..." }`. Valid ranges for every field are listed in the interactive docs at `/docs`.

### `GET /health`

Returns `{ "status": "ok", "model_loaded": true }`.

## Run locally

**Backend**

```bash
cd backend
pip install -r requirements.txt
python data_generator.py
python train_model.py
python -m uvicorn app.main:app --reload --port 8000
```

Open http://localhost:8000/docs to try the API. Run the tests with `python -m pytest -q`.

**Frontend**

Set the API address in `config.js`:

```js
const API_BASE_URL = "https://ev-battery-health-estimator-gkrd.onrender.com";
```

Then open `index.html` in a browser (or use VS Code Live Server). To use a local backend, set the URL to `http://localhost:8000`.

## Deployment

- **Backend:** Render Web Service, root directory `backend`, Python 3.12.
  - Build: `pip install -r requirements.txt && python data_generator.py && python train_model.py`
  - Start: `uvicorn app.main:app --host 0.0.0.0 --port $PORT`
- **Frontend:** Render Static Site (or Netlify), publish directory `.`

## Data and limitations

Public datasets do not contain complete used-car records (age, usage, charging habits and measured battery health together). The base model is therefore trained on a **physics-inspired simulation** (calendar ageing, cycle ageing, and stress from temperature, fast charging and high charge limits), calibrated to published Li-ion behaviour.

- Accuracy figures measured on this simulated data (MAE about 1.3 health points) are **not** real-world accuracy.
- Real battery data can be merged: save it as `backend/data/real_data.csv` with the columns `vehicle_age_years, odometer_km, charge_cycles, fast_charge_percent, avg_temperature_c, typical_charge_limit_percent, avg_daily_km, soh_percent`, then run `train_model.py` again.
- Predictions are estimates for guidance. They do not replace a professional battery inspection or an official battery health report.

## Tech stack

Python, FastAPI, scikit-learn, pandas, joblib, HTML, CSS, JavaScript, Render.

## Team

| Name | Role |
|---|---|
| Hindol Paramanick (lead) | Backend and ML model |
| Swaraj Singha | Frontend |
| Utsav Dey | Presentation |
| Sumit Roy | Testing |

## Future work

- Train on real fleet and battery-pack telemetry
- Read live data from the car (OBD / battery management system)
- Compare two cars side by side and export a PDF report
- Price guidance for buyers, dealers and insurers
