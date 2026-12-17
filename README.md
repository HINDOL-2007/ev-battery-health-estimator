# Cellar — EV battery health estimator

A responsive, no-build frontend for the EV Battery Health Estimator. It runs as a static site and uses the live prediction API by default.

## Run locally

Open this directory with a static file server, for example:

```sh
npx serve .
```

Then open the local URL printed by the server. ES modules need to be served over HTTP; opening `index.html` directly as a `file://` URL is not supported.

## Use demo data instead

In [config.js](./config.js), set `USE_MOCK_DATA` to `true` for a presentation-ready demo that does not call the API. With the default `false`, the form sends JSON to `POST https://ev-battery-health-estimator-gkrd.onrender.com/predict`.

Request fields follow the API OpenAPI schema:

- Required: `vehicle_age_years` (0–15), `odometer_km` (0–400,000), `battery_capacity_kwh` (>5–250), `claimed_range_km` (>50–900), `fast_charge_percent` (0–100), `avg_temperature_c` (−20–55).
- Optional: `charge_cycles` (0–5,000), `avg_daily_km` (0–500), `typical_charge_limit_percent` (50–100).

The response adapter accepts the API keys (`battery_health_percent`, `confidence_score`, `claimed_range_km`, `estimated_real_range_km`, `tips`) and the supplied demo keys (`health_percentage`, `confidence`, `dashboard_range_km`, `estimated_real_range_km`, `charging_tips`). The mock keeps the requested example response in `config.js`.

## Included states

- Helpful pre-check state, with a preview of report metrics.
- In-progress diagnostic view and skeletons.
- Friendly timeout, network, and server error view with retry.
- Result report with health gauge, confidence, range comparison, verdict, and charging recommendations.
- Inline input validation and quick-fill vehicle profiles.
