export const USE_MOCK_DATA = false;
export const API_BASE_URL = "https://ev-battery-health-estimator-gkrd.onrender.com";
export const PREDICT_ENDPOINT = "/predict";
export const HEALTH_ENDPOINT = "/health";

// Set USE_MOCK_DATA to false to send the form payload to POST /predict.
// Schema: vehicle_age_years, odometer_km, battery_capacity_kwh,
// claimed_range_km, charge_cycles?, fast_charge_percent, avg_temperature_c,
// avg_daily_km?, typical_charge_limit_percent?, battery_chemistry?,
// range_standard?, actual_soh_percent?
export const MOCK_RESPONSE = {
  battery_health_percent: 84,
  verdict: "Fair",
  confidence: "High",
  confidence_score: 0.86,
  health_range_low: 80.5,
  health_range_high: 87.5,
  claimed_range_km: 420,
  estimated_real_range_km: 325,
  cycles_estimated: false,
  estimated_cycles_value: 420,
  daily_km_defaulted: false,
  battery_chemistry: "unknown",
  chemistry_note: null,
  range_standard: "WLTP",
  actual_soh_percent: null,
  soh_difference: null,
  methodology_note:
    "Estimate produced by a gradient-boosted regression model trained on synthetic physics-inspired Li-ion degradation data (calendar ageing, cycle ageing, temperature, fast-charge share, and charge limit).",
  extrapolation_warning: null,
  tips: [
    "Keep daily charging between 20% and 80% to slow chemical aging.",
    "Reserve DC fast charging for highway trips; use AC home charging daily.",
    "Avoid parking at 100% charge in peak summer temperatures above 35°C."
  ]
};
