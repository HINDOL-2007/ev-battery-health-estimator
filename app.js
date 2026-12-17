import { API_BASE_URL, PREDICT_ENDPOINT, USE_MOCK_DATA, MOCK_RESPONSE } from "./config.js";

const form = document.querySelector("#battery-form");
const formError = document.querySelector("#form-error");
const views = Object.fromEntries(["empty", "loading", "error", "report"].map(name => [name, document.querySelector(`#${name}-state`)]));
const presets = {
  commuter: { vehicle_age_years: 3, odometer_km: 42000, battery_capacity_kwh: 75, claimed_range_km: 420, avg_daily_km: 40, charge_cycles: 420, fast_charge_percent: 20, avg_temperature_c: 22, typical_charge_limit_percent: 80 },
  fleet: { vehicle_age_years: 7, odometer_km: 168000, battery_capacity_kwh: 82, claimed_range_km: 450, avg_daily_km: 180, charge_cycles: 1700, fast_charge_percent: 78, avg_temperature_c: 34, typical_charge_limit_percent: 100 },
  city: { vehicle_age_years: 10, odometer_km: 118000, battery_capacity_kwh: 40, claimed_range_km: 250, avg_daily_km: 24, charge_cycles: 920, fast_charge_percent: 12, avg_temperature_c: 30, typical_charge_limit_percent: 90 }
};
let lastPayload = null;

const $ = (selector) => document.querySelector(selector);
const formatKm = n => `${Math.round(Number(n)).toLocaleString()} km`;
const setView = (name) => Object.entries(views).forEach(([key, el]) => el.classList.toggle("hidden", key !== name));

function syncSlider() {
  const slider = $("#fast_charge_percent");
  slider.style.setProperty("--range-progress", `${slider.value}%`);
  $("#fast-output").value = slider.value;
  $("#fast-output").textContent = slider.value;
}

function fillPreset(name) {
  const data = presets[name];
  Object.entries(data).forEach(([key, value]) => { const field = form.elements.namedItem(key); if (field) field.value = value; });
  document.querySelectorAll(".preset-chip").forEach(chip => chip.classList.toggle("selected", chip.dataset.preset === name));
  syncSlider();
  formError.textContent = "";
}

function collectPayload() {
  const data = new FormData(form);
  const payload = {};
  for (const [key, value] of data.entries()) {
    const input = form.elements.namedItem(key);
    if (value === "" && input.type === "number") {
      if (key === "charge_cycles") payload[key] = null;
      continue;
    }
    payload[key] = input.type === "range" || input.type === "number" ? Number(value) : value;
  }
  return payload;
}

function validate(payload) {
  form.querySelectorAll("input[type=number]").forEach(input => input.removeAttribute("aria-invalid"));
  const rules = {
    vehicle_age_years: [0, 15], odometer_km: [0, 400000], battery_capacity_kwh: [5, 250],
    claimed_range_km: [50, 900], charge_cycles: [0, 5000], fast_charge_percent: [0, 100],
    avg_temperature_c: [-20, 55], avg_daily_km: [0, 500], typical_charge_limit_percent: [50, 100]
  };
  for (const [key, value] of Object.entries(payload)) {
    if (value === null || value === undefined) continue;
    const [min, max] = rules[key];
    const exclusiveMinimum = key === "battery_capacity_kwh" || key === "claimed_range_km";
    if (!Number.isFinite(value) || (exclusiveMinimum ? value <= min : value < min) || value > max) {
      const input = form.elements.namedItem(key);
      input?.setAttribute("aria-invalid", "true");
      const rangeText = exclusiveMinimum ? `above ${min} and at most ${max.toLocaleString()}` : `between ${min} and ${max.toLocaleString()}`;
      return `${input.closest(".field")?.querySelector(".field-label")?.textContent.replace("*", "").trim() || key} should be ${rangeText}.`;
    }
  }
  return "";
}

async function getPrediction(payload) {
  if (USE_MOCK_DATA) {
    await new Promise(resolve => setTimeout(resolve, 950));
    return MOCK_RESPONSE;
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 65000);
  try {
    const response = await fetch(`${API_BASE_URL}${PREDICT_ENDPOINT}`, {
      method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(payload), signal: controller.signal
    });
    if (!response.ok) throw new Error(response.status === 422 ? "Some details didn’t pass validation. Check the highlighted fields and try again." : "The diagnostic engine is taking a short break. Please try again in a moment.");
    return await response.json();
  } catch (error) {
    if (error.name === "AbortError") throw new Error("The diagnostic engine took too long to respond. It may be waking up—please try again.");
    if (error instanceof TypeError) throw new Error("We couldn’t reach the diagnostic engine. Check your connection and try again.");
    throw error;
  } finally { clearTimeout(timeout); }
}

function normalize(result) {
  const health = Number(result.battery_health_percent ?? result.health_percentage);
  const confidenceRaw = result.confidence_score ?? result.confidence;
  let confidence = typeof confidenceRaw === "number" ? confidenceRaw : Number.parseFloat(confidenceRaw);
  if (confidence <= 1) confidence *= 100;
  const claimed = Number(result.claimed_range_km ?? result.dashboard_range_km);
  const real = Number(result.estimated_real_range_km);
  const verdict = String(result.verdict || (health >= 80 ? "Good" : health >= 65 ? "Fair" : "Risky"));
  const tips = result.tips ?? result.charging_tips ?? [];
  if (![health, confidence, claimed, real].every(Number.isFinite)) throw new Error("We received an incomplete report. Please run the check again.");
  return { health, confidence: Math.max(0, Math.min(100, confidence)), claimed, real, verdict, low: result.health_range_low, high: result.health_range_high, confidenceLabel: typeof confidenceRaw === "string" ? confidenceRaw : null, tips };
}

function renderReport(raw) {
  const result = normalize(raw);
  const tone = result.health >= 80 ? "good" : result.health >= 65 ? "fair" : "risky";
  const badgeLabel = result.verdict.toLowerCase() === "safe" ? "Good" : result.verdict.toLowerCase() === "warning" ? "Fair" : result.verdict.toLowerCase() === "dangerous" ? "Risky" : result.verdict;
  const report = $("#report-state");
  report.dataset.tone = tone;
  $("#health-number").textContent = Math.round(result.health);
  $("#gauge-desc").textContent = `Battery health ${Math.round(result.health)} percent`;
  $("#gauge-value").style.strokeDasharray = `${Math.max(0, Math.min(100, result.health))} 100`;
  $("#gauge-value").style.stroke = `var(--tone)`;
  $("#verdict-badge").textContent = badgeLabel;
  $("#confidence-text").textContent = result.confidenceLabel || `${Math.round(result.confidence)}%`;
  $("#confidence-bar").style.width = `${result.confidence}%`;
  $("#health-range").textContent = Number.isFinite(Number(result.low)) && Number.isFinite(Number(result.high)) ? `ESTIMATE RANGE ${Math.round(result.low)}–${Math.round(result.high)}%` : "MODEL ESTIMATE";
  const gap = Math.max(0, result.claimed - result.real);
  const pct = result.claimed ? Math.round(gap / result.claimed * 100) : 0;
  $("#range-gap").textContent = `−${formatKm(gap)}  /  ${pct}% gap`;
  $("#claimed-label").textContent = formatKm(result.claimed);
  $("#real-label").textContent = formatKm(result.real);
  $("#axis-max").textContent = formatKm(Math.ceil(Math.max(result.claimed, result.real) / 50) * 50);
  const scale = Math.max(result.claimed, result.real, 1);
  $("#claimed-bar").style.width = `${result.claimed / scale * 100}%`;
  $("#real-bar").style.width = `${result.real / scale * 100}%`;
  $("#takeaway").textContent = tone === "good" ? "Your battery is holding up well. A few thoughtful habits can help keep it that way." : tone === "fair" ? "Your battery shows some wear. A few charging changes can help protect the range you have." : "Your battery may have notable wear. A qualified battery inspection can give you a clearer picture.";
  const icons = ["↗", "ϟ", "◌", "✳"];
  $("#tips-list").replaceChildren(...(result.tips.length ? result.tips : ["Keep daily charging between 20% and 80% to support long-term battery health."]).slice(0, 4).map((tip, i) => {
    const row = document.createElement("div"); row.className = "tip-item";
    const icon = document.createElement("span"); icon.className = "tip-icon"; icon.textContent = icons[i];
    const text = document.createElement("p"); text.textContent = tip;
    const index = document.createElement("span"); index.className = "tip-index"; index.textContent = `0${i + 1}`;
    row.append(icon, text, index); return row;
  }));
  $("#report-id").textContent = Math.random().toString(36).slice(2, 5).toUpperCase();
  $("#report-date").textContent = new Intl.DateTimeFormat("en", { dateStyle: "medium" }).format(new Date());
  setView("report");
}

async function runCheck() {
  const payload = collectPayload();
  const issue = validate(payload);
  if (issue) { formError.textContent = issue; form.querySelector('[aria-invalid="true"]')?.focus(); return; }
  formError.textContent = "";
  lastPayload = payload;
  setView("loading");
  $("#loading-message").textContent = USE_MOCK_DATA ? "Reading your vehicle profile & preparing your battery report..." : "Analyzing battery telemetry & waking up diagnostic engine...";
  try { renderReport(await getPrediction(payload)); }
  catch (error) { $("#error-message").textContent = error.message || "The diagnostic engine couldn’t finish this check. Please try again."; setView("error"); }
}

form.addEventListener("submit", event => { event.preventDefault(); runCheck(); });
document.querySelectorAll(".preset-chip").forEach(button => button.addEventListener("click", () => fillPreset(button.dataset.preset)));
$("#fast_charge_percent").addEventListener("input", syncSlider);
$("#retry-button").addEventListener("click", () => { if (lastPayload) runCheck(); else setView("empty"); });
$("#edit-button").addEventListener("click", () => { document.querySelector("#vehicle_age_years").focus(); window.scrollTo({ top: 0, behavior: "smooth" }); });
$("#another-button").addEventListener("click", () => { setView("empty"); window.scrollTo({ top: 0, behavior: "smooth" }); });
syncSlider();
