library(here)
source(here("scripts", "forecast_pipeline.R"))

# Set paths and calendar ---------------------------------------------------
cli_h1("Update Ngulia count and mist forecast")
count_model <- readRDS(here("count", "model", "model.rds"))
output_path <- Sys.getenv("NGULIA_FORECAST_OUTPUT", here("site", "data", "forecast.json"))
today_local <- as.Date(Sys.time(), tz = ngulia_site$timezone)

# Fetch one issued ECMWF hourly forecast for both models ------------------
query <- c(latitude = ngulia_site$latitude, longitude = ngulia_site$longitude,
  elevation = weather_reference$elevation_m,
  hourly = paste(weather_variables, collapse = ","),
  models = "ecmwf_ifs025", timezone = ngulia_site$timezone, forecast_days = 15,
  past_days = 1, wind_speed_unit = "ms")
api_url <- open_meteo_url("https://api.open-meteo.com/v1/ecmwf", query)
response <- fetch_json(Sys.getenv("NGULIA_WEATHER_FILE", api_url))
daily_weather <- predict_weather_days(response$hourly, first_date = today_local, max_days = 15)

# Compare with typical weather and the historical record ------------------
expected <- daily_weather$expected_catch
baseline <- predict_typical(daily_weather$date, count_model)
reference_mean <- mean(fitted(count_model$fit))
historical_percentile <- vapply(seq_len(nrow(daily_weather)), function(i) {
  reference <- count_model$historical_reference |>
    filter(abs(season_day - daily_weather$season_day[[i]]) <= 7)
  100 * mean(reference$total_birds_ringed <= expected[[i]])
}, numeric(1))

daily_predictions <- daily_weather |>
  mutate(baseline_index = 100 * baseline / reference_mean,
    opportunity_index = 100 * expected / reference_mean,
    historical_percentile = historical_percentile,
    weather_adjustment_pct = 100 * (expected / baseline - 1),
    forecast_lead_days = as.integer(date - min(date)),
    reliability = case_when(forecast_lead_days <= 2 ~ "higher",
      forecast_lead_days <= 6 ~ "moderate", TRUE ~ "lower")) |>
  filter(in_season) |>
  select(date, weather_valid_date, opportunity_index, baseline_index,
    expected_catch, catch_low, catch_high, historical_percentile,
    mist_probability_pct, weather_adjustment_pct, forecast_lead_days,
    reliability, moon_distance_from_new_moon, moon_days_from_new_moon,
    total_precipitation_00_08_mm, wind_speed_10m_mean_ms,
    wind_direction_10m_mean_deg, temperature_2m_mean_c,
    relative_humidity_mean_pct, surface_pressure_mean_hpa,
    cloud_cover_mean_pct, low_cloud_cover_mean_pct) |>
  mutate(across(where(is.numeric), ~ round(.x, 1)))

# Build the calendar, reference-weather outlook and observed counts -------
outlook_start <- season_start_for(today_local)
season_outlook <- tibble(date = seq(outlook_start,
  make_date(year(outlook_start) + 1L, 1L, 12L), by = "day")) |>
  add_calendar() |>
  mutate(baseline_expected_catch = predict_typical(date, count_model)) |>
  select(date, baseline_expected_catch, moon_distance_from_new_moon,
    moon_days_from_new_moon) |>
  left_join(daily_predictions |> select(date, expected_catch, catch_low, catch_high),
    by = "date") |>
  left_join(read_season_counts() |> select(date, observed_count = birds_ringed,
    observed_net_site = net_site), by = "date") |>
  mutate(across(where(is.numeric), ~ round(.x, 1)))

# Publish one count and one mist model ------------------------------------
payload <- list(generated_at = format(Sys.time(), "%Y-%m-%dT%H:%M:%SZ", tz = "UTC"),
  demo_mode = FALSE,
  source = list(provider = "Open-Meteo", model = "ECMWF IFS 0.25°",
    endpoint = "https://api.open-meteo.com/v1/ecmwf",
    latitude = ngulia_site$latitude, longitude = ngulia_site$longitude,
    timezone = ngulia_site$timezone,
    training_reference_elevation_m = weather_reference$elevation_m,
    elevation_m = response$elevation,
    weather_reference = weather_reference$description),
  model = c(count_model$training, list(version = "count-m2+mist-cnn-2023-v1",
    count = count_model$version, mist = "mist-cnn-2013-v1",
    response = "Catch conditional on operation and front-bush layout",
    reference_index = 100, year_trend_after_2023 = "held at 2023 level")),
  status = list(in_season = any(daily_weather$in_season),
    next_season_start = format(outlook_start, "%Y-%m-%d"),
    forecast_dates_in_season = nrow(daily_predictions)),
  forecast = daily_predictions, season_outlook = season_outlook)
dir.create(dirname(output_path), recursive = TRUE, showWarnings = FALSE)
write_json(payload, output_path, pretty = TRUE, auto_unbox = TRUE,
  na = "null", dataframe = "rows", digits = 4)
cli_alert_success("Wrote {nrow(daily_predictions)} count and mist forecast dates to {output_path}")
