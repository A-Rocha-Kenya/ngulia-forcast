import { loadSandbox } from "./sandbox.js?v=5";
import { openTrackRecord } from "./season.js?v=5";
import { updateForecastVisuals } from "./card-animation.js?v=2";
import { drawCountChart, legendMarkup, redrawOnResize, currentSession, nightLabel } from "./chart.js?v=4";

const whole = new Intl.NumberFormat("en", { maximumFractionDigits: 0 });
const oneDecimal = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });
const dayMonth = new Intl.DateTimeFormat("en", { day: "numeric", month: "short", timeZone: "UTC" });
const chartDate = new Intl.DateTimeFormat("en", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const exploreMode = /\/explore\/(?:index\.html)?$/.test(window.location.pathname) || new URLSearchParams(window.location.search).get("demo") === "1";
document.querySelectorAll(exploreMode ? "#nav-explore, #mobile-nav-explore" : "#nav-live, #mobile-nav-live").forEach(link => link.setAttribute("aria-current", "page"));
document.title = `${exploreMode ? "Sandbox" : "Live forecast"} | Ngulia`;

const parseDate = value => new Date(`${value}T12:00:00Z`);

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

function setLive(day, session) {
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
  const label = day.date === session.date ? `${session.label} · ` : "";
  const ahead = Math.round((parseDate(day.date) - parseDate(session.date)) / 86400000);
  document.querySelector("#primary-date").textContent = `${label}${nightLabel(day.date)}`;
  document.querySelector("#primary-catch").textContent = whole.format(day.expected_catch);
  document.querySelector("#catch-range").textContent = `Likely range ${whole.format(day.catch_low)}–${whole.format(day.catch_high)} birds`;
  document.querySelector("#catch-range").setAttribute("aria-label", `50% likely range: ${whole.format(day.catch_low)}–${whole.format(day.catch_high)} birds`);
  document.querySelector("#catch-context").textContent = `Higher than ${whole.format(day.historical_percentile)}% of historical catches around this date.${ahead >= 3 ? ` Forecast ${ahead} nights ahead: weather is less certain.` : ""}`;
  document.querySelector("#moon-icon").innerHTML = moonSymbol(day.moon_days_from_new_moon);
  document.querySelector("#moon-phase").textContent = phase.label;
  document.querySelector("#mist-value").textContent = whole.format(day.mist_probability_pct);
  document.querySelector(".mist-meter").style.setProperty("--mist-percent", `${Math.max(0, Math.min(100, day.mist_probability_pct))}%`);
  document.querySelector("#weather-grid").innerHTML = weatherMarkup(day);
}

// Tonight plus the next five nights, chosen with the slider above the cards.
function renderNightPicker(nights, session, onChange) {
  const picker = document.querySelector("#night-picker");
  const slider = document.querySelector("#night-slider");
  const ticks = document.querySelector("#night-ticks");
  if (nights.length < 2) { picker.hidden = true; return; }
  picker.hidden = false;
  picker.style.setProperty("--nights", nights.length);
  slider.max = String(nights.length - 1);
  const evening = date => parseDate(date).getTime() - 86400000;
  const weekday = new Intl.DateTimeFormat("en", { weekday: "short", timeZone: "UTC" });
  ticks.innerHTML = nights.map((day, index) => {
    const name = index === 0 && day.date === session.date ? session.label : weekday.format(evening(day.date));
    return `<button type="button" data-index="${index}" tabindex="-1" aria-hidden="true">
      <span>${name}</span><small>${whole.format(day.expected_catch)}</small></button>`;
  }).join("");
  const choose = index => {
    slider.value = String(index);
    slider.setAttribute("aria-valuetext", `Night ${nightLabel(nights[index].date)}`);
    ticks.querySelectorAll("button").forEach(button => button.toggleAttribute("data-active", Number(button.dataset.index) === index));
    onChange(nights[index]);
  };
  slider.addEventListener("input", () => choose(Number(slider.value)));
  ticks.addEventListener("click", event => {
    const button = event.target.closest("button");
    if (button) choose(Number(button.dataset.index));
  });
  choose(0);
  // Lets the season chart switch the top row to a night it shows.
  return date => { const index = nights.findIndex(day => day.date === date); if (index >= 0) choose(index); };
}

function seasonRows(values, displayDate, range) {
  if (range === "season") return values;
  const todayIndex = Math.max(0, values.findIndex(row => row.date >= displayDate));
  const lastForecast = values.reduce((last, row, index) => row.expected_catch != null ? index : last, todayIndex);
  return values.slice(Math.max(0, todayIndex - 10), Math.min(values.length, Math.max(lastForecast, todayIndex + 14) + 1));
}

function renderSeasonChart(values, displayDate, todayLabel, onPick) {
  let selectedDate = displayDate;
  let chart;
  const container = document.querySelector("#season-chart");
  const readout = document.querySelector("#season-readout");
  if (!values.length) {
    container.innerHTML = `<p class="empty-state">Season outlook unavailable.</p>`;
    return;
  }
  const hasObserved = values.some(row => row.observed_count != null);
  document.querySelector("#season-legend").innerHTML = legendMarkup([
    ["range", "forecast", "Forecast with likely range (50%)"],
    ["line", "typical", "Typical weather"],
    ...(hasObserved ? [["observed", "observed", "Birds ringed"]] : [])
  ]);
  const series = [
    { id: "typical", kind: "line", value: row => row.baseline_expected_catch },
    { id: "forecast", kind: "range", value: row => row.expected_catch, low: row => row.catch_low, high: row => row.catch_high },
    { id: "observed", kind: "observed", value: row => row.observed_count }
  ];
  const describe = row => {
    selectedDate = row.date;
    const parts = [`<strong>Night ${nightLabel(row.date)}</strong>`];
    if (row.expected_catch != null) parts.push(`<span class="readout-forecast">Forecast ${whole.format(row.expected_catch)} <small>(${whole.format(row.catch_low)}–${whole.format(row.catch_high)})</small></span>`);
    parts.push(`<span class="readout-typical">Typical ${whole.format(row.baseline_expected_catch)}</span>`);
    if (row.observed_count != null) parts.push(`<span class="readout-observed">Ringed ${whole.format(row.observed_count)}</span>`);
    readout.innerHTML = parts.join("");
  };
  const buttons = document.querySelectorAll("[data-season-range]");
  // During the ringing season (20 Oct–12 Jan) open on the nights around now; outside it, show the whole season.
  const monthDay = displayDate.slice(5);
  const inSeason = monthDay >= "10-20" || monthDay <= "01-12";
  let range = inSeason || window.matchMedia("(max-width: 639px)").matches ? "near" : "season";
  const draw = () => {
    buttons.forEach(button => button.setAttribute("aria-pressed", String(button.dataset.seasonRange === range)));
    chart = drawCountChart(container, { rows: seasonRows(values, displayDate, range), series, today: displayDate, todayLabel, selected: selectedDate,
      readout: describe, onPick: row => onPick?.(row.date), title: "Expected catch across the ringing season" });
  };
  buttons.forEach(button => button.addEventListener("click", () => { range = button.dataset.seasonRange; draw(); }));
  draw();
  redrawOnResize(container, draw);
  return date => { selectedDate = date; chart?.selectDate(date); };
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
    // Lead with the coming ringing night; if updates have stalled, skip nights already past.
    const session = currentSession();
    const displayDate = session.date;
    const upcoming = data.forecast.filter(day => day.date >= displayDate);
    let pickNight;
    const selectOnChart = renderSeasonChart(data.season_outlook || [], displayDate, session.label, date => pickNight?.(date));
    if (upcoming.length) {
      pickNight = renderNightPicker(upcoming.slice(0, 6), session, day => { setLive(day, session); selectOnChart?.(day.date); });
    } else {
      setLive(undefined, session);
    }
    const monthDay = new Date().toLocaleDateString("en-CA", { timeZone: data.source.timezone }).slice(5);
    if (monthDay > "01-12" && monthDay < "10-20") {
      const nextStart = `${new Date().toLocaleDateString("en-CA", { timeZone: data.source.timezone }).slice(0, 4)}-10-20`;
      document.querySelector("#season-modal-message").textContent = `The ringing season runs from 20 October to 12 January. The next season starts ${chartDate.format(parseDate(nextStart))}.`;
      document.querySelector("#season-modal").showModal();
    }
  } catch (error) {
    console.error(error);
    const label = document.querySelector("#update-label");
    if (label) label.textContent = "Unavailable";
    document.querySelector("#primary-date").textContent = "Forecast unavailable";
    document.querySelector("#catch-range").textContent = "Please try again shortly.";
  }
}

loadForecast();

document.querySelector("#open-track-record")?.addEventListener("click", openTrackRecord);
// Old /season/ links redirect here with #performance.
if (location.hash === "#performance") openTrackRecord();
