import { drawCountChart, legendMarkup, redrawOnResize } from "./chart.js?v=1";

const whole = new Intl.NumberFormat("en", { maximumFractionDigits: 0 });
const twoDecimals = new Intl.NumberFormat("en", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fullDate = new Intl.DateTimeFormat("en", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const shortDate = new Intl.DateTimeFormat("en", { day: "numeric", month: "short", timeZone: "UTC" });
const parseDate = value => new Date(`${value}T12:00:00Z`);
const leads = [0, 1, 2, 3, 4, 5, 6, 7];
const countsUrl = "https://github.com/A-Rocha-Kenya/ngulia-forcast/blob/main/raw-data/season_counts.csv";
const escape = value => String(value ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" })[c]);
const leadLabel = lead => lead === 0 ? "Same day" : `${lead} day${lead === 1 ? "" : "s"} ahead`;
const mistSeen = value => value == null || value === "" ? null : value !== "none";
const scored = day => day.observed_count != null && (!day.net_site || day.net_site === "front_bush");

async function fetchJson(path) {
  const response = await fetch(`${path}?v=${Date.now()}`, { cache: "no-store" });
  if (!response.ok) throw new Error(`${path}: ${response.status}`);
  return response.json();
}

// Days enriched with rebuilt predictions (by source) and the current forecast.
function joinDays(season, live) {
  const byDate = new Map(season.days.map(day => [day.date, { ...day, predictions: {} }]));
  season.predictions.forEach(row => byDate.get(row.date)?.predictions && (byDate.get(row.date).predictions[row.source] = row));
  (live?.forecast || []).forEach(row => {
    const day = byDate.get(row.date);
    if (day && row.date > season.review_end) day.live = row;
  });
  return [...byDate.values()];
}

function scoreRows(days) {
  const sources = [["era5", "ERA5 re-prediction"], ...leads.map(lead => [`lead_${lead}`, `Issued ${leadLabel(lead).toLowerCase()}`])];
  const rows = sources.map(([id, label]) => {
    const pairs = days.filter(scored).filter(day => day.predictions[id]);
    const errors = pairs.map(day => day.predictions[id].expected_catch - day.observed_count);
    const inside = pairs.filter(day => day.observed_count >= day.predictions[id].catch_low && day.observed_count <= day.predictions[id].catch_high);
    const mist = days.filter(day => mistSeen(day.mist_observed) != null && day.predictions[id]);
    const brier = mist.map(day => (day.predictions[id].mist_probability_pct / 100 - (mistSeen(day.mist_observed) ? 1 : 0)) ** 2);
    return { id, label, n: pairs.length,
      mae: errors.length ? errors.reduce((s, e) => s + Math.abs(e), 0) / errors.length : null,
      bias: errors.length ? errors.reduce((s, e) => s + e, 0) / errors.length : null,
      coverage: pairs.length ? 100 * inside.length / pairs.length : null,
      mistN: mist.length, brier: brier.length ? brier.reduce((s, e) => s + e, 0) / brier.length : null };
  });
  const typical = days.filter(scored);
  const errors = typical.map(day => day.baseline_expected_catch - day.observed_count);
  rows.push({ id: "typical", label: "Typical weather", n: typical.length,
    mae: errors.length ? errors.reduce((s, e) => s + Math.abs(e), 0) / errors.length : null,
    bias: errors.length ? errors.reduce((s, e) => s + e, 0) / errors.length : null, coverage: null, mistN: 0, brier: null });
  return rows;
}

function renderScores(days) {
  const container = document.querySelector("#scores");
  if (!days.some(scored)) {
    container.innerHTML = `<p class="empty-state">Scores appear once this season's counts are added to
      <a href="${countsUrl}"><code>raw-data/season_counts.csv</code></a>. The site rebuilds after each edit.</p>`;
    return;
  }
  const fmt = (value, format = whole, suffix = "") => value == null ? "—" : `${format.format(value)}${suffix}`;
  const signed = value => value == null ? "—" : `${value > 0 ? "+" : value < 0 ? "−" : ""}${whole.format(Math.abs(value))}`;
  container.innerHTML = `<div class="table-scroll"><table class="data-table scores-table">
    <thead><tr><th scope="col">Prediction</th><th scope="col">Dates</th><th scope="col">Mean error</th>
      <th scope="col">Bias</th><th scope="col">Inside 80% range</th><th scope="col">Mist Brier</th></tr></thead>
    <tbody>${scoreRows(days).map(row => `<tr class="score-${row.id.replace(/_\d$/, "")}">
      <th scope="row">${escape(row.label)}</th><td>${row.n}</td><td>${fmt(row.mae)}</td><td>${signed(row.bias)}</td>
      <td>${fmt(row.coverage, whole, "%")}</td><td>${row.brier == null ? "—" : `${twoDecimals.format(row.brier)} <small>(${row.mistN})</small>`}</td></tr>`).join("")}
    </tbody></table></div>
    <p class="table-note">Mean error is the average absolute difference in birds; bias is the average of predicted minus ringed (positive means the forecast was too high). Only front-bush dates are scored.</p>`;
}

function renderTable(days, reviewEnd) {
  const columns = [["era5", "ERA5"], ...[0, 1, 3, 7].map(lead => [`lead_${lead}`, lead === 0 ? "Same day" : `${lead} d ahead`])];
  const rows = days.filter(day => day.date <= reviewEnd).reverse();
  const cell = prediction => prediction
    ? `<td title="80% range ${whole.format(prediction.catch_low)}–${whole.format(prediction.catch_high)}">${whole.format(prediction.expected_catch)}<small>${whole.format(prediction.mist_probability_pct)}% mist</small></td>`
    : `<td class="missing">—</td>`;
  document.querySelector("#day-table").innerHTML = `<table class="data-table day-table">
    <thead><tr><th scope="col">Date</th><th scope="col">Ringed</th><th scope="col">Mist seen</th>
      ${columns.map(([, label]) => `<th scope="col">${label}</th>`).join("")}<th scope="col">Typical</th></tr></thead>
    <tbody>${rows.map(day => `<tr>
      <th scope="row">${fullDate.format(parseDate(day.date))}</th>
      <td class="observed">${day.observed_count == null ? "—" : whole.format(day.observed_count)}${day.net_site && day.net_site !== "front_bush" ? `<small>${escape(day.net_site.replace("_", " "))}</small>` : ""}${day.notes ? `<small title="${escape(day.notes)}">note</small>` : ""}</td>
      <td>${escape(day.mist_observed || "—")}</td>
      ${columns.map(([id]) => cell(day.predictions[id])).join("")}
      <td>${whole.format(day.baseline_expected_catch)}</td></tr>`).join("")}</tbody></table>`;
}

function downloadCsv(days, season) {
  const fields = ["expected_catch", "catch_low", "catch_high", "mist_probability_pct", "total_precipitation_00_08_mm",
    "surface_pressure_mean_hpa", "temperature_2m_mean_c", "relative_humidity_mean_pct", "wind_speed_10m_mean_ms",
    "wind_direction_10m_mean_deg", "cloud_cover_mean_pct"];
  const header = ["date", "season_day", "observed_count", "net_site", "mist_observed", "baseline_expected_catch", "source", ...fields];
  const quote = value => value == null ? "" : /[",\n]/.test(String(value)) ? `"${String(value).replace(/"/g, "\"\"")}"` : String(value);
  const lines = days.flatMap(day => Object.values(day.predictions).map(prediction =>
    [day.date, day.season_day, day.observed_count, day.net_site, day.mist_observed, day.baseline_expected_catch,
      prediction.source, ...fields.map(field => prediction[field])].map(quote).join(",")));
  const blob = new Blob([[header.join(","), ...lines].join("\n") + "\n"], { type: "text/csv" });
  const link = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: `ngulia-season-${season.season}.csv` });
  link.click();
  URL.revokeObjectURL(link.href);
}

function renderChart(days, season, today) {
  const container = document.querySelector("#review-chart");
  const leadSelect = document.querySelector("#lead-select");
  const era5Toggle = document.querySelector("#show-era5");
  const buttons = document.querySelectorAll("[data-range]");
  const lastDate = days.reduce((last, day) => day.live || day.date <= season.review_end ? day.date : last, season.season_start);
  let range = window.matchMedia("(max-width: 639px)").matches ? "recent" : "season";
  let selected = today;

  const draw = () => {
    const lead = Number(leadSelect.value);
    const source = `lead_${lead}`;
    const showEra5 = era5Toggle.checked;
    let rows = days.filter(day => day.date <= lastDate);
    if (range === "recent") {
      const todayIndex = rows.findIndex(day => day.date >= today);
      const end = todayIndex < 0 ? rows.length : todayIndex + 8;
      rows = rows.slice(Math.max(0, end - 29), end);
    }
    buttons.forEach(button => button.setAttribute("aria-pressed", String(button.dataset.range === range)));
    const hasLive = rows.some(day => day.live);
    document.querySelector("#review-legend").innerHTML = legendMarkup([
      ["observed", "observed", "Birds ringed"],
      ["range", "lead", `Forecast, ${leadLabel(lead).toLowerCase()}`],
      ...(showEra5 ? [["range", "era5", "ERA5 re-prediction"]] : []),
      ...(hasLive ? [["range", "live", "Current forecast"]] : []),
      ["line", "typical", "Typical weather"]
    ]);
    const series = [
      { id: "typical", kind: "line", value: day => day.baseline_expected_catch },
      ...(showEra5 ? [{ id: "era5", kind: "range", offset: -3, value: day => day.predictions.era5?.expected_catch,
        low: day => day.predictions.era5?.catch_low, high: day => day.predictions.era5?.catch_high }] : []),
      { id: "lead", kind: "range", offset: showEra5 ? 3 : 0, value: day => day.predictions[source]?.expected_catch,
        low: day => day.predictions[source]?.catch_low, high: day => day.predictions[source]?.catch_high },
      { id: "live", kind: "range", value: day => day.live?.expected_catch, low: day => day.live?.catch_low,
        high: day => day.live?.catch_high, hollow: () => true },
      { id: "observed", kind: "observed", value: day => day.observed_count }
    ];
    const readout = day => {
      selected = day.date;
      const parts = [`<strong>${fullDate.format(parseDate(day.date))}</strong>`];
      if (day.observed_count != null) parts.push(`<span class="readout-observed">Ringed ${whole.format(day.observed_count)}${day.mist_observed ? ` · mist ${escape(day.mist_observed)}` : ""}</span>`);
      const describe = (row, label, cls) => row && parts.push(`<span class="${cls}">${label} ${whole.format(row.expected_catch)} <small>(${whole.format(row.catch_low)}–${whole.format(row.catch_high)}, ${whole.format(row.mist_probability_pct)}% mist)</small></span>`);
      describe(day.predictions[source], leadLabel(lead), "readout-lead");
      if (showEra5) describe(day.predictions.era5, "ERA5", "readout-era5");
      describe(day.live, "Current forecast", "readout-lead");
      parts.push(`<span class="readout-typical">Typical ${whole.format(day.baseline_expected_catch)}</span>`);
      document.querySelector("#review-readout").innerHTML = parts.join("");
    };
    drawCountChart(container, { rows, series, today, selected, readout, title: "Birds ringed and predicted catch this season" });
  };
  buttons.forEach(button => button.addEventListener("click", () => { range = button.dataset.range; draw(); }));
  leadSelect.addEventListener("change", draw);
  era5Toggle.addEventListener("change", draw);
  draw();
  redrawOnResize(container, draw);
}

async function load() {
  try {
    const [season, live] = await Promise.all([fetchJson("data/season.json"), fetchJson("data/forecast.json").catch(() => null)]);
    const today = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Nairobi" });
    const days = joinDays(season, live);
    document.querySelector("#season-label").textContent = `${season.season}–${String(season.season + 1).slice(-2)} ringing season`;
    const observed = days.filter(day => day.observed_count != null);
    const updated = new Date(season.generated_at);
    document.querySelector("#season-stats").innerHTML = [
      `<span><strong>${observed.length}</strong> mornings with counts${observed.length ? `, latest ${shortDate.format(parseDate(observed.at(-1).date))}` : ""}</span>`,
      `<span>ERA5 weather to <strong>${season.era5_through ? shortDate.format(parseDate(season.era5_through)) : "—"}</strong></span>`,
      `<span>Rebuilt ${updated.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Nairobi" })} EAT</span>`
    ].join("");
    if (!observed.length) {
      document.querySelector("#season-stats").insertAdjacentHTML("afterend",
        `<p class="notice">No counts entered yet for this season. Add each morning's total to <a href="${countsUrl}"><code>raw-data/season_counts.csv</code></a> to compare.</p>`);
    }
    renderChart(days, season, today);
    renderScores(days);
    renderTable(days, season.review_end);
    document.querySelector("#download-csv").addEventListener("click", () => downloadCsv(days, season));
  } catch (error) {
    console.error(error);
    document.querySelector("#season-stats").innerHTML = `<p class="empty-state">The season review is not available right now.</p>`;
  }
}

load();
