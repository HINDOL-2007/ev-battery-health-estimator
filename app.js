import { API_BASE_URL, HEALTH_ENDPOINT, PREDICT_ENDPOINT, USE_MOCK_DATA, MOCK_RESPONSE } from "./config.js";

const STORAGE_KEY = "cellar_ev_state_v1";
const form = document.querySelector("#battery-form");
const formError = document.querySelector("#form-error");
const submitButton = document.querySelector("#submit-button");
const submitLabel = document.querySelector("#submit-label");
const retryButton = document.querySelector("#retry-button");
const views = Object.fromEntries(["empty", "loading", "error", "report"].map(name => [name, document.querySelector(`#${name}-state`)]));

const presets = {
  commuter: {
    vehicle_age_years: 3, odometer_km: 42000, battery_capacity_kwh: 75,
    claimed_range_km: 420, avg_daily_km: 40, charge_cycles: 420,
    fast_charge_percent: 20, avg_temperature_c: 22, typical_charge_limit_percent: 80,
    battery_chemistry: "nmc", range_standard: "WLTP", actual_soh_percent: ""
  },
  fleet: {
    vehicle_age_years: 7, odometer_km: 168000, battery_capacity_kwh: 82,
    claimed_range_km: 450, avg_daily_km: 180, charge_cycles: 1700,
    fast_charge_percent: 78, avg_temperature_c: 34, typical_charge_limit_percent: 100,
    battery_chemistry: "nmc", range_standard: "WLTP", actual_soh_percent: ""
  },
  city: {
    vehicle_age_years: 10, odometer_km: 118000, battery_capacity_kwh: 40,
    claimed_range_km: 250, avg_daily_km: 24, charge_cycles: 920,
    fast_charge_percent: 12, avg_temperature_c: 30, typical_charge_limit_percent: 90,
    battery_chemistry: "lfp", range_standard: "ARAI", actual_soh_percent: ""
  }
};

const REQUIRED_FIELDS = new Set([
  "vehicle_age_years", "odometer_km", "battery_capacity_kwh",
  "claimed_range_km", "fast_charge_percent", "avg_temperature_c"
]);

const NUMERIC_RULES = {
  vehicle_age_years: { min: 0, max: 15, exclusiveMin: false },
  odometer_km: { min: 0, max: 400000, exclusiveMin: false },
  battery_capacity_kwh: { min: 5, max: 250, exclusiveMin: true },
  claimed_range_km: { min: 50, max: 900, exclusiveMin: true },
  charge_cycles: { min: 0, max: 5000, exclusiveMin: false },
  fast_charge_percent: { min: 0, max: 100, exclusiveMin: false },
  avg_temperature_c: { min: -20, max: 55, exclusiveMin: false },
  avg_daily_km: { min: 0, max: 500, exclusiveMin: false },
  typical_charge_limit_percent: { min: 50, max: 100, exclusiveMin: false },
  actual_soh_percent: { min: 0, max: 100, exclusiveMin: false }
};

let inFlight = false;
let loadingTimers = [];

const $ = (selector) => document.querySelector(selector);
const formatKm = n => `${Math.round(Number(n)).toLocaleString()} km`;
const setView = (name) => Object.entries(views).forEach(([key, el]) => el.classList.toggle("hidden", key !== name));

function getFieldLabel(key) {
  const input = form.elements.namedItem(key);
  return input?.closest(".field")?.querySelector(".field-label")?.textContent
    .replace("OPTIONAL", "").replace("*", "").trim() || key;
}

function flagInvalid(key, message) {
  const input = form.elements.namedItem(key);
  if (input) {
    input.setAttribute("aria-invalid", "true");
    input.setAttribute("aria-describedby", "form-error");
  }
  return message;
}

function clearInvalid() {
  form.querySelectorAll("input, select").forEach(el => {
    el.removeAttribute("aria-invalid");
    el.removeAttribute("aria-describedby");
  });
}

function syncSlider() {
  const slider = $("#fast_charge_percent");
  slider.style.setProperty("--range-progress", `${slider.value}%`);
  slider.setAttribute("aria-valuetext", `${slider.value}% DC fast charging`);
  $("#fast-output").value = slider.value;
  $("#fast-output").textContent = slider.value;
}

function fillPreset(name) {
  const data = presets[name];
  if (!data) return;
  Object.entries(data).forEach(([key, value]) => {
    const field = form.elements.namedItem(key);
    if (field) field.value = value;
  });
  document.querySelectorAll(".preset-chip").forEach(chip => chip.classList.toggle("selected", chip.dataset.preset === name));
  clearInvalid();
  syncSlider();
  formError.textContent = "";
  saveFormState();
}

function collectRawFormValues() {
  const data = new FormData(form);
  const raw = {};
  for (const [key, value] of data.entries()) raw[key] = value;
  return raw;
}

function collectPayload() {
  const data = new FormData(form);
  const payload = {};
  for (const [key, rawValue] of data.entries()) {
    const value = String(rawValue).trim();
    const input = form.elements.namedItem(key);
    if (!input) continue;

    if (input.type === "number" || input.type === "range") {
      if (value === "") {
        if (REQUIRED_FIELDS.has(key) || key === "charge_cycles") {
          payload[key] = null;
        } else if (key === "typical_charge_limit_percent") {
          payload[key] = 80;
        }
        // Optional avg_daily_km / actual_soh_percent omitted when blank so backend treats them as unset.
        continue;
      }
      payload[key] = Number(value);
    } else {
      payload[key] = value;
    }
  }
  return payload;
}

function validate(payload) {
  clearInvalid();

  for (const reqKey of REQUIRED_FIELDS) {
    if (payload[reqKey] === null || payload[reqKey] === undefined) {
      return flagInvalid(reqKey, `${getFieldLabel(reqKey)} is required.`);
    }
  }

  for (const [key, value] of Object.entries(payload)) {
    if (value === null || value === undefined) continue;
    const rule = NUMERIC_RULES[key];
    if (!rule) continue;
    if (!Number.isFinite(value) || (rule.exclusiveMin ? value <= rule.min : value < rule.min) || value > rule.max) {
      const rangeText = rule.exclusiveMin
        ? `above ${rule.min} and at most ${rule.max.toLocaleString()}`
        : `between ${rule.min} and ${rule.max.toLocaleString()}`;
      return flagInvalid(key, `${getFieldLabel(key)} should be ${rangeText}.`);
    }
  }

  // Cross-field validation mirroring backend/app/main.py
  if (payload.vehicle_age_years === 0 && payload.odometer_km > 25000) {
    return flagInvalid("odometer_km", "Vehicle age of 0 years cannot have an odometer above 25,000 km.");
  }
  if (payload.vehicle_age_years === 0 && payload.charge_cycles !== null && payload.charge_cycles !== undefined && payload.charge_cycles > 250) {
    return flagInvalid("charge_cycles", "Vehicle age of 0 years cannot have more than 250 charge cycles.");
  }
  if (payload.charge_cycles === 0 && payload.odometer_km > 5000) {
    return flagInvalid("charge_cycles", "Charge cycles cannot be 0 with an odometer above 5,000 km. Leave blank to estimate automatically.");
  }
  const efficiency = payload.claimed_range_km / payload.battery_capacity_kwh;
  if (efficiency < 1.8 || efficiency > 12.5) {
    return flagInvalid(
      "claimed_range_km",
      `Claimed range (${payload.claimed_range_km} km) and battery capacity (${payload.battery_capacity_kwh} kWh) imply ${efficiency.toFixed(1)} km/kWh (expected 1.8–12.5 km/kWh).`
    );
  }

  return "";
}

function deterministicReportId(payload) {
  const keys = Object.keys(payload).sort();
  const str = JSON.stringify(payload, keys);
  let hash = 2166136261;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36).toUpperCase().padStart(4, "0").slice(-4);
}

function clearLoadingTimers() {
  loadingTimers.forEach(clearTimeout);
  loadingTimers = [];
}

function startLoadingMessages() {
  clearLoadingTimers();
  if (USE_MOCK_DATA) {
    $("#loading-message").textContent = "Reading your vehicle profile & preparing your battery report...";
    $("#loading-time").textContent = "~ 1 SEC";
    return;
  }
  $("#loading-message").textContent = "Analyzing battery telemetry & contacting diagnostic engine...";
  $("#loading-time").textContent = "~ 5–15 SEC";
  loadingTimers.push(setTimeout(() => {
    if (inFlight) {
      $("#loading-message").textContent = "The server appears to be waking up from sleep—please hang tight (usually 15–45 seconds on the first check).";
      $("#loading-time").textContent = "WAKING UP";
    }
  }, 6000));
  loadingTimers.push(setTimeout(() => {
    if (inFlight) {
      $("#loading-message").textContent = "Still waiting for the diagnostic engine to finish starting up. Thanks for your patience.";
      $("#loading-time").textContent = "STILL LOADING";
    }
  }, 25000));
}

function setSubmitting(busy) {
  inFlight = busy;
  submitButton.disabled = busy;
  retryButton.disabled = busy;
  submitButton.setAttribute("aria-busy", String(busy));
  submitLabel.textContent = busy ? "Checking battery..." : "Run battery check";
}

async function getPrediction(payload) {
  if (USE_MOCK_DATA) {
    await new Promise(resolve => setTimeout(resolve, 650));
    return MOCK_RESPONSE;
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 75000);
  try {
    const response = await fetch(`${API_BASE_URL}${PREDICT_ENDPOINT}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal
    });
    if (!response.ok) {
      let detail = "";
      try {
        const body = await response.json();
        detail = body.details || body.detail || body.error || "";
      } catch { /* ignore non-JSON error bodies */ }

      if (response.status === 422) {
        throw new Error(detail ? `Validation error: ${detail}` : "Some details didn’t pass validation. Check the highlighted fields and try again.");
      }
      if (response.status === 503) {
        throw new Error(detail || "The model is not ready yet on the diagnostic server. Please try again shortly.");
      }
      if (response.status === 429) {
        throw new Error("Too many checks in a row. Please wait a few seconds and try again.");
      }
      throw new Error(detail ? `Server error (${response.status}): ${detail}` : `The diagnostic engine returned an error (${response.status}). Please try again.`);
    }
    return await response.json();
  } catch (error) {
    if (error.name === "AbortError") {
      throw new Error("The diagnostic engine took too long to respond (75s timeout). It may still be waking up—please try again.");
    }
    if (error instanceof TypeError) {
      throw new Error("We couldn’t reach the diagnostic engine. Check your internet connection and try again.");
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

function normalize(result) {
  const health = Number(result.battery_health_percent ?? result.health_percentage);
  const rawScore = result.confidence_score;
  const rawLabel = typeof result.confidence === "string" ? result.confidence : null;
  let confidence = Number.isFinite(Number(rawScore)) ? Number(rawScore) : NaN;
  if (Number.isFinite(confidence) && confidence <= 1) confidence *= 100;
  if (!Number.isFinite(confidence) && typeof result.confidence === "number") {
    confidence = result.confidence <= 1 ? result.confidence * 100 : result.confidence;
  }
  const claimed = Number(result.claimed_range_km ?? result.dashboard_range_km);
  const real = Number(result.estimated_real_range_km);
  // Thresholds match backend/app/main.py verdict_for(): >=85 Good, >=70 Fair, <70 Risky
  const verdict = String(result.verdict || (health >= 85 ? "Good" : health >= 70 ? "Fair" : "Risky"));
  const tips = result.tips ?? result.charging_tips ?? [];
  if (![health, claimed, real].every(Number.isFinite)) {
    throw new Error("We received an incomplete report. Please run the check again.");
  }
  const confidencePct = Number.isFinite(confidence) ? Math.max(0, Math.min(100, confidence)) : (rawLabel === "High" ? 85 : rawLabel === "Medium" ? 62 : rawLabel === "Low" ? 35 : 0);
  return {
    health,
    confidence: confidencePct,
    confidenceLabel: rawLabel,
    claimed,
    real,
    verdict,
    low: result.health_range_low,
    high: result.health_range_high,
    tips,
    cyclesEstimated: Boolean(result.cycles_estimated),
    estimatedCyclesValue: result.estimated_cycles_value,
    dailyKmDefaulted: Boolean(result.daily_km_defaulted),
    chemistryNote: result.chemistry_note || null,
    rangeStandard: result.range_standard || "WLTP",
    actualSoh: result.actual_soh_percent,
    sohDiff: result.soh_difference,
    methodologyNote: result.methodology_note || null,
    extrapolationWarning: result.extrapolation_warning || null
  };
}

function renderReport(raw, payload, savedDate) {
  const result = normalize(raw);
  const tone = result.health >= 85 ? "good" : result.health >= 70 ? "fair" : "risky";
  const badgeLabel = result.verdict.toLowerCase() === "safe" ? "Good" : result.verdict.toLowerCase() === "warning" ? "Fair" : result.verdict.toLowerCase() === "dangerous" ? "Risky" : result.verdict;
  const report = $("#report-state");
  report.dataset.tone = tone;
  $("#health-number").textContent = Math.round(result.health);
  $("#gauge-desc").textContent = `Battery health ${Math.round(result.health)} percent, verdict ${badgeLabel}`;
  $("#gauge-value").style.strokeDasharray = `${Math.max(0, Math.min(100, result.health))} 100`;
  $("#gauge-value").style.stroke = `var(--tone)`;
  $("#verdict-badge").textContent = badgeLabel;
  $("#confidence-text").textContent = result.confidenceLabel ? `${result.confidenceLabel} (${Math.round(result.confidence)}%)` : `${Math.round(result.confidence)}%`;
  $("#confidence-bar").style.width = `${result.confidence}%`;

  const hasRange = Number.isFinite(Number(result.low)) && Number.isFinite(Number(result.high));
  const lo = hasRange ? Math.max(0, Math.min(100, Number(result.low))) : result.health;
  const hi = hasRange ? Math.max(lo, Math.min(100, Number(result.high))) : result.health;
  $("#health-range").textContent = hasRange ? `ESTIMATE RANGE ${Math.round(lo)}–${Math.round(hi)}%` : "MODEL ESTIMATE";
  $("#uncertainty-span").style.left = `${lo}%`;
  $("#uncertainty-span").style.width = `${Math.max(2, hi - lo)}%`;
  $("#uncertainty-marker").style.left = `${Math.max(0, Math.min(100, result.health))}%`;

  const gap = Math.max(0, result.claimed - result.real);
  const pct = result.claimed ? Math.round(gap / result.claimed * 100) : 0;
  $("#range-gap").textContent = `−${formatKm(gap)}  /  ${pct}% gap`;
  $("#range-caption").textContent = `${result.rangeStandard} claimed range vs. estimated real-world range`;
  $("#claimed-label").textContent = formatKm(result.claimed);
  $("#real-label").textContent = formatKm(result.real);
  $("#axis-max").textContent = formatKm(Math.ceil(Math.max(result.claimed, result.real) / 50) * 50);
  const scale = Math.max(result.claimed, result.real, 1);
  $("#claimed-bar").style.width = `${result.claimed / scale * 100}%`;
  $("#real-bar").style.width = `${result.real / scale * 100}%`;
  $("#takeaway").textContent = tone === "good"
    ? "Your battery is holding up well. A few thoughtful habits can help keep it that way."
    : tone === "fair"
      ? "Your battery shows some wear. A few charging changes can help protect the range you have."
      : "Your battery may have notable wear. A qualified battery inspection can give you a clearer picture.";

  // BMS comparison strip
  const compStrip = $("#comparison-strip");
  if (result.actualSoh !== null && result.actualSoh !== undefined && Number.isFinite(Number(result.actualSoh))) {
    const diff = Number.isFinite(Number(result.sohDiff)) ? Number(result.sohDiff) : (Number(result.actualSoh) - result.health);
    const sign = diff > 0 ? "+" : "";
    $("#bms-actual").textContent = `${Number(result.actualSoh).toFixed(1)}%`;
    $("#bms-diff").textContent = `${sign}${diff.toFixed(1)} pts vs estimate`;
    compStrip.classList.remove("hidden");
  } else {
    compStrip.classList.add("hidden");
  }

  // Transparency notices
  const notices = [];
  if (result.cyclesEstimated && Number.isFinite(Number(result.estimatedCyclesValue))) {
    notices.push(`Charge cycles were estimated as ~${Math.round(result.estimatedCyclesValue)} (odometer ÷ claimed range); confidence adjusted.`);
  }
  if (result.dailyKmDefaulted) {
    notices.push("Daily distance was left blank, so 40 km/day was assumed.");
  }
  if (result.chemistryNote) notices.push(result.chemistryNote);
  if (result.extrapolationWarning) notices.push(result.extrapolationWarning);

  const noticesEl = $("#report-notices");
  if (notices.length) {
    noticesEl.replaceChildren(...notices.map(msg => {
      const p = document.createElement("p");
      p.textContent = msg;
      return p;
    }));
    noticesEl.classList.remove("hidden");
  } else {
    noticesEl.replaceChildren();
    noticesEl.classList.add("hidden");
  }

  if (result.methodologyNote) {
    $("#methodology-text").textContent = result.methodologyNote;
  }

  const icons = ["↗", "ϟ", "◌", "✳"];
  $("#tips-list").replaceChildren(...(result.tips.length ? result.tips : ["Keep daily charging between 20% and 80% to support long-term battery health."]).slice(0, 4).map((tip, i) => {
    const row = document.createElement("div"); row.className = "tip-item";
    const icon = document.createElement("span"); icon.className = "tip-icon"; icon.textContent = icons[i]; icon.setAttribute("aria-hidden", "true");
    const text = document.createElement("p"); text.textContent = tip;
    const index = document.createElement("span"); index.className = "tip-index"; index.textContent = `0${i + 1}`; index.setAttribute("aria-hidden", "true");
    row.append(icon, text, index); return row;
  }));

  $("#report-id").textContent = deterministicReportId(payload);
  $("#report-date").textContent = savedDate || new Intl.DateTimeFormat("en", { dateStyle: "medium" }).format(new Date());
  setView("report");
}

function saveFormState(reportObj = undefined) {
  try {
    const prev = JSON.parse(sessionStorage.getItem(STORAGE_KEY) || "{}");
    const next = {
      formValues: collectRawFormValues(),
      report: reportObj !== undefined ? reportObj : prev.report || null
    };
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch { /* ignore storage quota errors */ }
}

function restoreState() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(STORAGE_KEY) || "null");
    if (!saved) return;
    if (saved.formValues) {
      Object.entries(saved.formValues).forEach(([key, value]) => {
        const field = form.elements.namedItem(key);
        if (field && value !== undefined && value !== null) field.value = value;
      });
      syncSlider();
    }
    if (saved.report && saved.report.raw && saved.report.payload) {
      renderReport(saved.report.raw, saved.report.payload, saved.report.date);
    }
  } catch { /* ignore corrupt sessionStorage */ }
}

async function runCheck() {
  if (inFlight) return;
  const payload = collectPayload();
  const issue = validate(payload);
  if (issue) {
    formError.textContent = issue;
    form.querySelector('[aria-invalid="true"]')?.focus();
    return;
  }
  formError.textContent = "";
  setSubmitting(true);
  setView("loading");
  startLoadingMessages();
  saveFormState();
  try {
    const raw = await getPrediction(payload);
    const dateStr = new Intl.DateTimeFormat("en", { dateStyle: "medium" }).format(new Date());
    renderReport(raw, payload, dateStr);
    saveFormState({ raw, payload, date: dateStr });
  } catch (error) {
    $("#error-title").textContent = error.message?.startsWith("Validation error") ? "Check your details." : "We lost the signal.";
    $("#error-message").textContent = error.message || "The diagnostic engine couldn’t finish this check. Please try again.";
    setView("error");
  } finally {
    clearLoadingTimers();
    setSubmitting(false);
  }
}

form.addEventListener("submit", event => { event.preventDefault(); runCheck(); });
form.addEventListener("input", () => saveFormState());
document.querySelectorAll(".preset-chip").forEach(button => button.addEventListener("click", () => fillPreset(button.dataset.preset)));
$("#fast_charge_percent").addEventListener("input", syncSlider);
// Re-read and validate the current form so edits made after an error are respected.
$("#retry-button").addEventListener("click", () => runCheck());
$("#edit-button").addEventListener("click", () => { document.querySelector("#vehicle_age_years").focus(); window.scrollTo({ top: 0, behavior: "smooth" }); });
$("#another-button").addEventListener("click", () => {
  saveFormState(null);
  $("#report-id").textContent = "— — —";
  setView("empty");
  window.scrollTo({ top: 0, behavior: "smooth" });
});

syncSlider();
restoreState();

// Non-blocking warm-up ping for sleeping Render free-tier backends.
if (!USE_MOCK_DATA) {
  fetch(`${API_BASE_URL}${HEALTH_ENDPOINT}`, { method: "GET" }).catch(() => {});
}

const THEME_KEY = "cellar_theme";
const themeToggle = document.querySelector("#theme-toggle");
const themeIcon = document.querySelector("#theme-icon");
const themeText = document.querySelector("#theme-text");
const themeMeta = document.querySelector('meta[name="theme-color"]');

function applyTheme(theme, persist = false) {
  const mode = theme === "dark" ? "dark" : "light";
  document.documentElement.dataset.theme = mode;
  if (themeMeta) themeMeta.setAttribute("content", mode === "dark" ? "#111714" : "#f4f6f1");
  if (themeToggle) {
    const isDark = mode === "dark";
    themeToggle.setAttribute("aria-pressed", String(isDark));
    themeToggle.setAttribute("aria-label", isDark ? "Switch to light mode" : "Switch to dark mode");
  }
  if (themeIcon) themeIcon.textContent = mode === "dark" ? "☀" : "☾";
  if (themeText) themeText.textContent = mode === "dark" ? "Light" : "Dark";
  if (persist) {
    try { localStorage.setItem(THEME_KEY, mode); } catch { /* ignore */ }
  }
}

function initTheme() {
  let saved = null;
  try { saved = localStorage.getItem(THEME_KEY); } catch { /* ignore */ }
  const preferred = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  applyTheme(saved === "dark" || saved === "light" ? saved : preferred, false);
  themeToggle?.addEventListener("click", () => {
    const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    applyTheme(next, true);
  });
  if (window.matchMedia) {
    window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", (e) => {
      let currentSaved = null;
      try { currentSaved = localStorage.getItem(THEME_KEY); } catch { /* ignore */ }
      if (!currentSaved) applyTheme(e.matches ? "dark" : "light", false);
    });
  }
}

initTheme();
