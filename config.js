export const USE_MOCK_DATA = false;
export const API_BASE_URL = "https://ev-battery-health-estimator-gkrd.onrender.com";
export const PREDICT_ENDPOINT = "/predict";

// Set USE_MOCK_DATA to false to send the form payload to POST /predict.
// Schema: vehicle_age_years, odometer_km, battery_capacity_kwh,
// claimed_range_km, charge_cycles?, fast_charge_percent, avg_temperature_c,
// avg_daily_km?, typical_charge_limit_percent?
export const MOCK_RESPONSE = {
  health_percentage: 84,
  verdict: "Good",
  confidence: 0.91,
  dashboard_range_km: 312,
  estimated_real_range_km: 262,
  charging_tips: [
    "Keep daily charging between 20% and 80% to slow chemical aging.",
    "Reserve DC fast charging for highway trips; use AC home charging daily.",
    "Avoid parking at 100% charge in peak summer temperatures above 35°C."
  ]
};
