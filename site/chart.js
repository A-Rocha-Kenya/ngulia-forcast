// Daily count chart shared by the Live and Track record pages.
// Draws at the container's pixel width so text stays legible on phones.
const whole = new Intl.NumberFormat("en", { maximumFractionDigits: 0 });
const shortDate = new Intl.DateTimeFormat("en", { day: "numeric", month: "short", timeZone: "UTC" });
const monthName = new Intl.DateTimeFormat("en", { month: "short", timeZone: "UTC" });
const parseDate = value => new Date(`${value}T12:00:00Z`);
const dayMs = 86400000;
const weekday = new Intl.DateTimeFormat("en", { weekday: "short", timeZone: "UTC" });

// A ringing session runs from the evening before to about 08:00 and is named by
// its morning date, matching the counts file and the training data.
export const SITE_TIMEZONE = "Africa/Nairobi";
export const SESSION_ROLLOVER_HOUR = 10;

export function addDays(date, days) {
  return new Date(parseDate(date).getTime() + days * dayMs).toISOString().slice(0, 10);
}

// The night the page should lead with: after 10:00 in Kenya, the coming night.
export function currentSession(now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: SITE_TIMEZONE,
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" })
    .formatToParts(now).map(part => [part.type, part.value]));
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  const hour = Number(parts.hour);
  return { date: hour >= SESSION_ROLLOVER_HOUR ? addDays(date, 1) : date,
    label: hour >= SESSION_ROLLOVER_HOUR || hour < 5 ? "Tonight" : "Last night" };
}

// "Tue 1 → Wed 2 Dec" for the night ending on the morning of `date`.
export function nightLabel(date, { short = false } = {}) {
  const morning = parseDate(date);
  const evening = parseDate(addDays(date, -1));
  const sameMonth = evening.getUTCMonth() === morning.getUTCMonth();
  const month = monthName.format(morning);
  if (short) return sameMonth ? `${evening.getUTCDate()}→${morning.getUTCDate()} ${month}` : `${evening.getUTCDate()} ${monthName.format(evening)}→${morning.getUTCDate()} ${month}`;
  return `${weekday.format(evening)} ${evening.getUTCDate()}${sameMonth ? "" : ` ${monthName.format(evening)}`} → ${weekday.format(morning)} ${morning.getUTCDate()} ${month}`;
}

const escape = value => String(value).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" })[c]);

function niceMax(value) {
  const rough = Math.max(value, 1) / 3;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].find(s => s * magnitude >= rough) * magnitude;
  return { max: Math.ceil(value / step) * step, step };
}

function dateTicks(rows, x, plotWidth) {
  if (rows.length > 45) {
    return rows.flatMap((row, index) => {
      const date = parseDate(row.date);
      if (index > 0 && date.getUTCDate() !== 1) return [];
      const first = index === 0;
      return [{ index, label: first ? `${monthName.format(date)} ${date.getUTCFullYear()}` : monthName.format(date) }];
    }).filter((tick, i, ticks) => i === 0 || x(tick.index) - x(ticks[i - 1].index) > 34);
  }
  const step = [1, 2, 3, 5, 7, 10, 14].find(s => rows.length / s <= plotWidth / 58) || 14;
  return rows.flatMap((row, index) => (rows.length - 1 - index) % step === 0
    ? [{ index, label: shortDate.format(parseDate(row.date)) }] : []);
}

/**
 * series: [{ id, label, kind: "line" | "range" | "observed", value(row), low(row), high(row),
 *            offset (px, for side-by-side ranges), hollow(row) }]
 */
/** onPick(row) runs when a date is clicked or tapped, or chosen with Enter (not on hover). */
export function drawCountChart(container, { rows, series, today, todayLabel = "Today", selected, readout, onPick, title, height }) {
  if (!rows.length) {
    container.innerHTML = `<p class="empty-state">No dates to show.</p>`;
    return;
  }
  const width = Math.max(280, Math.round(container.clientWidth || 640));
  const chartHeight = height || (width < 560 ? 230 : 280);
  const margin = { top: 22, right: 8, bottom: 28, left: 42 };
  const plotWidth = width - margin.left - margin.right;
  const plotHeight = chartHeight - margin.top - margin.bottom;
  const spacing = plotWidth / Math.max(rows.length, 1);
  const x = index => margin.left + spacing * (index + 0.5);

  // Scale to the expected values and observations; long upper ranges are clipped.
  const centres = series.flatMap(s => rows.map(row => s.value(row))).filter(Number.isFinite);
  const { max: maxValue, step } = niceMax(Math.max(...centres, 10) * 1.2);
  const y = value => margin.top + plotHeight - Math.min(value, maxValue) / maxValue * plotHeight;
  const radius = Math.max(2.2, Math.min(4.5, spacing * 0.3));
  const cap = spacing >= 7 ? Math.min(7, spacing * 0.55) : 0;

  const grid = Array.from({ length: Math.round(maxValue / step) + 1 }, (_, i) => i * step).map(value =>
    `<line class="grid" x1="${margin.left}" x2="${width - margin.right}" y1="${y(value)}" y2="${y(value)}"></line>
     <text class="y-label" x="${margin.left - 6}" y="${y(value) + 4}" text-anchor="end">${whole.format(value)}</text>`).join("");
  const ticks = dateTicks(rows, x, plotWidth).map(tick =>
    `<line class="tick" x1="${x(tick.index)}" x2="${x(tick.index)}" y1="${margin.top + plotHeight}" y2="${margin.top + plotHeight + 4}"></line>
     <text class="x-label" x="${x(tick.index)}" y="${chartHeight - 8}" text-anchor="middle">${tick.label}</text>`).join("");
  const todayIndex = rows.findIndex(row => row.date === today);
  const todayMarker = todayIndex < 0 ? "" :
    `<line class="today-line" x1="${x(todayIndex)}" x2="${x(todayIndex)}" y1="${margin.top}" y2="${margin.top + plotHeight}"></line>
     <text class="today-label" x="${x(todayIndex)}" y="${margin.top - 8}" text-anchor="middle">${escape(todayLabel)}</text>`;

  const marks = series.map(s => {
    if (s.kind === "line") {
      const points = rows.map((row, i) => [x(i), s.value(row)]).filter(p => Number.isFinite(p[1]));
      return `<path class="series-line ${s.id}" d="${points.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(1)},${y(p[1]).toFixed(1)}`).join("")}"></path>`;
    }
    return `<g class="series-${s.kind} ${s.id}">${rows.map((row, i) => {
      const value = s.value(row);
      if (!Number.isFinite(value)) return "";
      const cx = x(i) + (s.offset || 0) * Math.min(1, spacing / 10);
      if (s.kind === "observed") {
        return `<rect class="observed-mark" x="${cx - radius - 0.5}" y="${y(value) - radius - 0.5}" width="${2 * radius + 1}" height="${2 * radius + 1}" transform="rotate(45 ${cx} ${y(value)})"></rect>`;
      }
      const low = s.low?.(row), high = s.high?.(row);
      const clipped = Number.isFinite(high) && high > maxValue;
      const whisker = Number.isFinite(low) && Number.isFinite(high) ? `
        <line class="range-bar" x1="${cx}" x2="${cx}" y1="${y(low)}" y2="${y(high)}"></line>
        ${cap ? `<line class="range-bar" x1="${cx - cap / 2}" x2="${cx + cap / 2}" y1="${y(low)}" y2="${y(low)}"></line>` : ""}
        ${cap && !clipped ? `<line class="range-bar" x1="${cx - cap / 2}" x2="${cx + cap / 2}" y1="${y(high)}" y2="${y(high)}"></line>` : ""}
        ${clipped ? `<path class="range-clip" d="M${cx - 3},${margin.top + 4} L${cx},${margin.top} L${cx + 3},${margin.top + 4}"></path>` : ""}` : "";
      return `${whisker}<circle class="point${s.hollow?.(row) ? " hollow" : ""}" cx="${cx}" cy="${y(value)}" r="${radius}"></circle>`;
    }).join("")}</g>`;
  }).join("");

  container.innerHTML = `<svg class="count-chart" viewBox="0 0 ${width} ${chartHeight}" width="${width}" height="${chartHeight}" role="img" aria-label="${escape(title || "Daily catch")}">
    ${grid}${ticks}${todayMarker}
    <line class="selection-line" y1="${margin.top}" y2="${margin.top + plotHeight}" hidden></line>
    ${marks}
    <line class="axis-line" x1="${margin.left}" x2="${width - margin.right}" y1="${margin.top + plotHeight}" y2="${margin.top + plotHeight}"></line>
    <rect class="hover-overlay" x="${margin.left}" y="0" width="${plotWidth}" height="${chartHeight}" tabindex="0"
      aria-label="Choose a date; use the left and right arrow keys"></rect>
  </svg>`;

  const svg = container.querySelector("svg");
  const overlay = svg.querySelector(".hover-overlay");
  const line = svg.querySelector(".selection-line");
  let current = Math.max(0, rows.findIndex(row => row.date === (selected || today)));
  const select = index => {
    current = Math.max(0, Math.min(rows.length - 1, index));
    line.removeAttribute("hidden");
    line.setAttribute("x1", x(current));
    line.setAttribute("x2", x(current));
    if (readout) readout(rows[current]);
  };
  const fromPointer = event => {
    const bounds = svg.getBoundingClientRect();
    select(Math.floor(((event.clientX - bounds.left) * width / bounds.width - margin.left) / spacing));
  };
  overlay.addEventListener("pointermove", event => { if (event.pointerType === "mouse") fromPointer(event); });
  overlay.addEventListener("pointerdown", event => { fromPointer(event); onPick?.(rows[current]); });
  overlay.addEventListener("keydown", event => {
    const move = { ArrowLeft: -1, ArrowRight: 1, Home: -rows.length, End: rows.length }[event.key];
    if (move) { event.preventDefault(); select(current + move); }
    if (event.key === "Enter" && onPick) { event.preventDefault(); onPick(rows[current]); }
  });
  select(current);
  return { selectDate: date => { const index = rows.findIndex(row => row.date === date); if (index >= 0) select(index); } };
}

// Redraw when the container changes width (rotation, resizing).
export function redrawOnResize(container, draw) {
  let lastWidth = container.clientWidth;
  let frame;
  new ResizeObserver(() => {
    if (Math.abs(container.clientWidth - lastWidth) < 4) return;
    lastWidth = container.clientWidth;
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(draw);
  }).observe(container);
}

export function legendMarkup(items) {
  return items.map(([kind, cls, label]) => `<span><i class="key key-${kind} ${cls}" aria-hidden="true"></i>${escape(label)}</span>`).join("");
}
