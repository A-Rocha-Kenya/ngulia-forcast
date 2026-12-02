library(here)
source(here("scripts", "forecast_pipeline.R"))

# Rebuild the current season's forecasts for the Season review page.
# Past forecasts are recomputed rather than archived: Open-Meteo's Previous
# Runs API keeps the ECMWF forecast issued 1–7 days before each hour, and the
# ERA5 archive gives the reanalysis weather the count model was trained on.
cli_h1("Rebuild Ngulia season forecasts and observed counts")
count_model <- readRDS(here("count", "model", "model.rds"))
output_path <- Sys.getenv("NGULIA_SEASON_OUTPUT", here("site", "data", "season.json"))
today_local <- as.Date(Sys.getenv("NGULIA_TODAY",
  as.character(as.Date(Sys.time(), tz = ngulia_site$timezone))))
lead_days <- 0:7

# Review the latest season that has started, up to today -------------------
season <- year(today_local) - as.integer(today_local < make_date(year(today_local), 10L, 20L))
season_start <- make_date(season, 10L, 20L)
season_end <- make_date(season + 1L, 1L, 12L)
review_end <- min(today_local, season_end)
weather_start <- season_start - 1L  # the mist night starts at 21:00 the evening before
site_query <- c(latitude = ngulia_site$latitude, longitude = ngulia_site$longitude,
  elevation = weather_reference$elevation_m, timezone = ngulia_site$timezone,
  wind_speed_unit = "ms", start_date = format(weather_start), end_date = format(review_end))

# Forecasts issued `lead` days ahead from the ECMWF IFS 0.25° previous runs ---
lead_suffix <- function(lead) if (lead == 0) "" else paste0("_previous_day", lead)
previous_url <- open_meteo_url("https://previous-runs-api.open-meteo.com/v1/forecast",
  c(site_query, models = "ecmwf_ifs025", hourly = paste(
    unlist(lapply(lead_days, function(lead) paste0(weather_variables, lead_suffix(lead)))),
    collapse = ",")))
previous <- fetch_json(Sys.getenv("NGULIA_PREVIOUS_RUNS_FILE", previous_url))$hourly
lead_predictions <- bind_rows(lapply(lead_days, function(lead) {
  hourly <- as_tibble(previous)[c("time", paste0(weather_variables, lead_suffix(lead)))]
  names(hourly) <- c("time", weather_variables)
  predict_weather_days(hourly, first_date = season_start) |>
    mutate(source = paste0("lead_", lead))
}))

# Re-predict with ERA5, the training weather (about five days behind) --------
era5_url <- open_meteo_url("https://archive-api.open-meteo.com/v1/archive",
  c(site_query, models = "era5", hourly = paste(weather_variables, collapse = ",")))
era5 <- fetch_json(Sys.getenv("NGULIA_ERA5_FILE", era5_url))$hourly
era5_predictions <- predict_weather_days(era5, first_date = season_start)
era5_predictions <- if (is.null(era5_predictions)) NULL else
  mutate(era5_predictions, source = "era5")

predictions <- bind_rows(era5_predictions, lead_predictions) |>
  filter(date <= review_end) |>
  select(date, source, expected_catch, catch_low, catch_high, mist_probability_pct,
    total_precipitation_00_08_mm, surface_pressure_mean_hpa, temperature_2m_mean_c,
    relative_humidity_mean_pct, wind_speed_10m_mean_ms, wind_direction_10m_mean_deg,
    cloud_cover_mean_pct) |>
  arrange(date, source) |>
  mutate(across(where(is.numeric), ~ round(.x, 1)))

# Calendar, typical-weather curve and observed counts ----------------------
counts <- read_season_counts() |> filter(date >= season_start, date <= season_end)
days <- tibble(date = seq(season_start, season_end, by = "day")) |>
  add_calendar() |>
  mutate(baseline_expected_catch = predict_typical(date, count_model)) |>
  select(date, season_day, moon_days_from_new_moon, baseline_expected_catch) |>
  left_join(counts |> select(date, observed_count = birds_ringed, net_site,
    mist_observed = mist, notes), by = "date") |>
  mutate(across(where(is.numeric), ~ round(.x, 1)))

era5_through <- if (is.null(era5_predictions)) NA else
  format(max(era5_predictions$date))
payload <- list(generated_at = format(Sys.time(), "%Y-%m-%dT%H:%M:%SZ", tz = "UTC"),
  season = season, season_start = format(season_start), season_end = format(season_end),
  review_end = format(review_end), era5_through = era5_through,
  observed_dates = sum(!is.na(counts$birds_ringed)),
  model = list(count = count_model$version, mist = "mist-cnn-2013-v1"),
  sources = list(
    list(id = "era5", label = "ERA5 re-prediction",
      description = "Model run on ERA5 reanalysis weather from the Open-Meteo archive, the same weather source used for training. Available about five days after the date."),
    list(id = "lead", label = "Issued forecast",
      description = "Model run on the ECMWF IFS 0.25° forecast issued the given number of days before the date (Open-Meteo Previous Runs API). Lead 0 uses the same-day run.")),
  days = days, predictions = predictions)
dir.create(dirname(output_path), recursive = TRUE, showWarnings = FALSE)
write_json(payload, output_path, pretty = FALSE, auto_unbox = TRUE,
  na = "null", dataframe = "rows", digits = 4)
cli_alert_success(paste("Wrote {nrow(predictions)} rebuilt predictions for",
  "{n_distinct(predictions$date)} dates and {payload$observed_dates} observed counts to {output_path}"))
