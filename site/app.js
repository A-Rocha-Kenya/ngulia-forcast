import { loadSandbox } from "./sandbox.js?v=2";
import { updateForecastVisuals } from "./card-animation.js";
import { drawCountChart, legendMarkup, redrawOnResize } from "./chart.js?v=1";

const whole = new Intl.NumberFormat("en", { maximumFractionDigits: 0 });
const oneDecimal = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });
const dayMonth = new Intl.DateTimeFormat("en", { day: "numeric", month: "short", timeZone: "UTC" });
const longDate = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const chartDate = new Intl.DateTimeFormat("en", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const exploreMode = /\/explore\/(?:index\.html)?$/.test(window.location.pathname) || new URLSearchParams(window.location.search).get("demo") === "1";
document.querySelectorAll(exploreMode ? "#nav-explore, #mobile-nav-explore" : "#nav-live, #mobile-nav-live").forEach(link => link.setAttribute("aria-current", "page"));
document.title = `${exploreMode ? "Explore forecast" : "Live forecast"} | Ngulia`;

const parseDate = value => new Date(`${value}T12:00:00Z`);

function ringingDate(value) {
  const date = parseDate(value);
  const day = date.getUTCDate();
  const suffix = day >= 11 && day <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" }[day % 10] || "th");
  return longDate.format(date).replace(" ", ", ").replace(String(day), `${day}${suffix} of`);
}

function moonPhase(signedDays) {
  const distance = Math.abs(signedDays);
  if (distance <= 1.5) return { icon: "🌑", label: "New moon" };
  if (distance >= 13.5) return { icon: "🌕", label: "Full moon" };
  if (signedDays > 9.5) return { icon: "🌔", label: "Waxing gibbous" };
  if (signedDays > 5.5) return { icon: "🌓", label: "First quarter" };
  if (signedDays > 0) return { icon: "🌒", label: "Waxing crescent" };
  if (signedDays < -9.5) return { icon: "🌖", label: "Waning gibbous" };
  if (signedDays < -5.5) return { icon: "🌗", label: "Last quarter" };
  return { icon: "🌘", label: "Waning crescent" };
}

function moonSymbol(signedDays) {
  const radius = 22;
  const centre = 25;
  const phaseAngle = signedDays >= 0
    ? Math.min(Math.PI, signedDays / 14.765 * Math.PI)
    : 2 * Math.PI - Math.min(Math.PI, Math.abs(signedDays) / 14.765 * Math.PI);
  const waxing = phaseAngle <= Math.PI;
  const distanceFromNew = waxing ? phaseAngle : 2 * Math.PI - phaseAngle;
  const terminatorFactor = Math.cos(distanceFromNew);
  const terminatorRadius = Math.abs(terminatorFactor) * radius;
  const terminatorSweep = (waxing ? terminatorFactor : -terminatorFactor) >= 0 ? 1 : 0;
  const path = `M${centre},${centre - radius} A${terminatorRadius.toFixed(4)},${radius} 0 0 ${terminatorSweep} ${centre},${centre + radius} A${radius},${radius} 0 0 ${waxing ? 0 : 1} ${centre},${centre - radius} Z`;
  return `<svg viewBox="0 0 50 50" role="img" aria-label="${moonPhase(signedDays).label}">
    <circle class="moon-disc" cx="25" cy="25" r="22"></circle>
    <path class="moon-light" d="${path}"></path>
    <circle class="moon-outline" cx="25" cy="25" r="22"></circle>
  </svg>`;
}

function weatherMarkup(day) {
  const items = [
    ["Rain 00–08", `${oneDecimal.format(day.total_precipitation_00_08_mm)} mm`],
    ["Low cloud", `${whole.format(day.low_cloud_cover_mean_pct)}%`],
    ["Humidity", `${whole.format(day.relative_humidity_mean_pct)}%`],
    ["Wind", `${oneDecimal.format(day.wind_speed_10m_mean_ms)} m/s`],
    ["Wind direction", `${whole.format(day.wind_direction_10m_mean_deg)}° ${["N", "NE", "E", "SE", "S", "SW", "W", "NW"][Math.round(day.wind_direction_10m_mean_deg / 45) % 8]}`],
    ["Temperature", `${oneDecimal.format(day.temperature_2m_mean_c)}°C`],
    ["Pressure", `${whole.format(day.surface_pressure_mean_hpa)} hPa`]
  ];
  return items.map(([label, value]) => `<div class="weather-item"><span>${label}</span><strong>${value}</strong></div>`).join("");
}

function setLive(day, notToday = false) {
  updateForecastVisuals(day?.expected_catch ?? 0, day?.mist_probability_pct ?? 0);
  if (!day) {
    document.querySelector("#primary-date").textContent = "Outside the forecast window";
    document.querySelector("#primary-catch").textContent = "—";
    document.querySelector("#catch-range").textContent = "Live predictions begin 15 days before the season.";
    document.querySelector("#catch-context").textContent = "";
    document.querySelector("#moon-phase").textContent = "—";
    document.querySelector("#mist-value").textContent = "—";
    document.querySelector("#weather-grid").innerHTML = "";
    return;
  }

  const phase = moonPhase(day.moon_days_from_new_moon);
  document.querySelector("#primary-date").textContent = notToday ? ringingDate(day.date) : "Today";
  document.querySelector("#primary-catch").textContent = whole.format(day.expected_catch);
  document.querySelector("#catch-range").textContent = `Likely range ${whole.format(day.catch_low)}–${whole.format(day.catch_high)} birds`;
  document.querySelector("#catch-range").setAttribute("aria-label", `80% likely range: ${whole.format(day.catch_low)}–${whole.format(day.catch_high)} birds`);
  document.querySelector("#catch-context").textContent = `Higher than ${whole.format(day.historical_percentile)}% of historical catches around this date.`;
  document.querySelector("#moon-icon").innerHTML = moonSymbol(day.moon_days_from_new_moon);
  document.querySelector("#moon-phase").textContent = phase.label;
  document.querySelector("#mist-value").textContent = whole.format(day.mist_probability_pct);
  document.querySelector(".mist-meter").style.setProperty("--mist-percent", `${Math.max(0, Math.min(100, day.mist_probability_pct))}%`);
  document.querySelector("#weather-grid").innerHTML = weatherMarkup(day);
}

function renderNextDays(days) {
  const container = document.querySelector("#next-days");
  if (!days.length) {
    container.innerHTML = `<p class="empty-state">No live weather forecast is available for the next three ringing dates.</p>`;
    return;
  }

  container.innerHTML = days.map(day => {
    return `<article class="day-card">
      <p class="day-date">${ringingDate(day.date)}</p>
      <div class="catch-reading"><span class="catch-value">${whole.format(day.expected_catch)}</span><span class="catch-unit">birds</span></div>
      <p class="catch-range" aria-label="80% likely range: ${whole.format(day.catch_low)}–${whole.format(day.catch_high)} birds"><span class="range-label">Likely range</span> ${whole.format(day.catch_low)}–${whole.format(day.catch_high)}</p>
      <div class="day-signals">
        <span class="day-moon">${moonSymbol(day.moon_days_from_new_moon)}</span>
        <span class="day-mist"><strong>${whole.format(day.mist_probability_pct)}%</strong><span>mist</span></span>
      </div>
    </article>`;
  }).join("");
}

function seasonRows(values, displayDate, range) {
  if (range === "season") return values;
  const todayIndex = Math.max(0, values.findIndex(row => row.date >= displayDate));
  const lastForecast = values.reduce((last, row, index) => row.expected_catch != null ? index : last, todayIndex);
  return values.slice(Math.max(0, todayIndex - 10), Math.min(values.length, Math.max(lastForecast, todayIndex + 14) + 1));
}

function renderSeasonChart(values, displayDate) {
  const container = document.querySelector("#season-chart");
  const readout = document.querySelector("#season-readout");
  if (!values.length) {
    container.innerHTML = `<p class="empty-state">Season outlook unavailable.</p>`;
    return;
  }
  const hasObserved = values.some(row => row.observed_count != null);
  document.querySelector("#season-legend").innerHTML = legendMarkup([
    ["range", "forecast", "Forecast with 80% range"],
    ["line", "typical", "Typical weather"],
    ...(hasObserved ? [["observed", "observed", "Birds ringed"]] : [])
  ]);
  const series = [
    { id: "typical", kind: "line", value: row => row.baseline_expected_catch },
    { id: "forecast", kind: "range", value: row => row.expected_catch, low: row => row.catch_low, high: row => row.catch_high },
    { id: "observed", kind: "observed", value: row => row.observed_count }
  ];
  const describe = row => {
    const parts = [`<strong>${chartDate.format(parseDate(row.date))}</strong>`];
    if (row.expected_catch != null) parts.push(`<span class="readout-forecast">Forecast ${whole.format(row.expected_catch)} <small>(${whole.format(row.catch_low)}–${whole.format(row.catch_high)})</small></span>`);
    parts.push(`<span class="readout-typical">Typical ${whole.format(row.baseline_expected_catch)}</span>`);
    if (row.observed_count != null) parts.push(`<span class="readout-observed">Ringed ${whole.format(row.observed_count)}</span>`);
    readout.innerHTML = parts.join("");
  };
  const buttons = document.querySelectorAll("[data-season-range]");
  let range = window.matchMedia("(max-width: 639px)").matches ? "near" : "season";
  const draw = () => {
    buttons.forEach(button => button.setAttribute("aria-pressed", String(button.dataset.seasonRange === range)));
    drawCountChart(container, { rows: seasonRows(values, displayDate, range), series, today: displayDate,
      readout: describe, title: "Expected catch across the ringing season" });
  };
  buttons.forEach(button => button.addEventListener("click", () => { range = button.dataset.seasonRange; draw(); }));
  draw();
  redrawOnResize(container, draw);
}

async function loadForecast() {
  try {
    if (exploreMode) { await loadSandbox(); return; }
    const response = await fetch(`data/forecast.json?v=${Date.now()}`, { cache: "no-store" });
    if (!response.ok) throw new Error(`Forecast request failed: ${response.status}`);
    const data = await response.json();
    const generated = new Date(data.generated_at);
    if (data.forecast.length) {
      const updateAge = () => {
        const minutes = Math.max(1, Math.round((Date.now() - generated) / 60000));
        const amount = minutes < 60 ? minutes : Math.round(minutes / 60);
        const unit = minutes < 60 ? "minute" : "hour";
        document.querySelector("#update-label").textContent = `Live forecast · updated ${amount} ${unit}${amount === 1 ? "" : "s"} ago`;
      };
      updateAge();
      setInterval(updateAge, 60000);
    } else {
      document.querySelector("#update-label").textContent = `Forecast starts ${dayMonth.format(parseDate(data.status.next_season_start))}`;
    }
    // Show today's row; if updates have stalled, skip forecast dates already past.
    const displayDate = new Date().toLocaleDateString("en-CA", { timeZone: data.source.timezone });
    const upcoming = data.forecast.filter(day => day.date >= displayDate);
    setLive(upcoming[0], upcoming[0] && upcoming[0].date !== displayDate);
    renderNextDays(upcoming.slice(1, 6));
    renderSeasonChart(data.season_outlook || [], displayDate);
    const monthDay = displayDate.slice(5);
    if (monthDay > "01-12" && monthDay < "10-20") {
      const nextStart = `${displayDate.slice(0, 4)}-10-20`;
      document.querySelector("#season-modal-message").textContent = `The ringing season runs from 20 October to 12 January. The next season starts ${chartDate.format(parseDate(nextStart))}.`;
      document.querySelector("#season-modal").showModal();
    }
  } catch (error) {
    document.querySelector("#update-label").textContent = "Unavailable";
    document.querySelector("#primary-date").textContent = "Forecast unavailable";
    document.querySelector("#catch-range").textContent = "Please try again shortly.";
    console.error(error);
  }
}

loadForecast();
