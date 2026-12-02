# Shared weather-to-prediction steps for the live forecast and season review.
# Source from scripts/update_forecast.R and scripts/update_season.R.
library(dplyr)
library(tidyr)
library(tibble)
library(lubridate)
library(jsonlite)
library(readr)
library(cli)
library(here)

ngulia_site <- list(latitude = -3.0142286, longitude = 38.2108675,
  timezone = "Africa/Nairobi")
weather_variables <- c("temperature_2m", "relative_humidity_2m", "dew_point_2m",
  "precipitation", "surface_pressure", "cloud_cover", "cloud_cover_low",
  "wind_speed_10m", "wind_direction_10m")
# Low cloud is displayed only; it is not a model input.
model_weather_variables <- setdiff(weather_variables, "cloud_cover_low")
weather_reference <- fromJSON(here("raw-data", "weather_reference.json"))
options(timeout = max(120, getOption("timeout")))

open_meteo_url <- function(base, query) {
  paste0(base, "?", paste(names(query),
    vapply(query, URLencode, character(1), reserved = TRUE),
    sep = "=", collapse = "&"))
}

# Open-Meteo occasionally times out; retry before failing the update.
fetch_json <- function(source, attempts = 4, wait_seconds = 30) {
  if (file.exists(source)) return(fromJSON(source, simplifyVector = TRUE))
  # Download first: jsonlite treats URLs longer than ~2,000 characters as JSON text.
  download <- function() {
    connection <- url(source, open = "rb")
    on.exit(close(connection))
    fromJSON(paste(readLines(connection, warn = FALSE), collapse = "\n"), simplifyVector = TRUE)
  }
  for (attempt in seq_len(attempts)) {
    result <- tryCatch(download(), error = function(e) e)
    if (!inherits(result, "error")) return(result)
    message <- conditionMessage(result)
    cli_alert_warning("Weather request failed (attempt {attempt} of {attempts}): {message}")
    if (attempt < attempts) Sys.sleep(wait_seconds * attempt)
  }
  stop(result)
}

# Use the same prediction implementation as the browser sandbox ------------
predict_shared <- function(mode, input) {
  input_path <- tempfile(fileext = ".json")
  result_path <- tempfile(fileext = ".json")
  write_json(input, input_path, dataframe = "rows", auto_unbox = TRUE, digits = 16)
  status <- system2(Sys.getenv("NGULIA_NODE", "node"),
    c(shQuote(here("scripts", "predict.mjs")), mode, shQuote(input_path), shQuote(result_path)))
  stopifnot(status == 0)
  result <- fromJSON(result_path)
  unlink(c(input_path, result_path))
  result
}

add_calendar <- function(data) {
  bind_cols(data, as_tibble(predict_shared("calendar", data |> select(date)))) |>
    mutate(season_start = make_date(season, 10L, 20L),
      season_end = make_date(season + 1L, 1L, 12L),
      in_season = date >= season_start & date <= season_end,
      model_season = pmin(season, 2023),
      bush_period = factor("front_bush", levels = c("back_bush", "front_bush")))
}

season_start_for <- function(today) {
  this_season_end <- make_date(year(today), 1L, 12L)
  if (today <= this_season_end) make_date(year(today) - 1L, 10L, 20L) else
    make_date(year(today), 10L, 20L)
}

# Observed counts entered during the season (birds ringed excluding swallows).
read_season_counts <- function(path = here("raw-data", "season_counts.csv")) {
  read_csv(path, show_col_types = FALSE, comment = "#",
    col_types = cols(date = col_date(), birds_ringed = col_double(),
      net_site = col_character(), mist = col_character(), notes = col_character())) |>
    filter(!is.na(date)) |>
    distinct(date, .keep_all = TRUE) |>
    arrange(date)
}

# Hourly weather -> daily count inputs, mist nights and predictions ---------
hourly_features <- function(hourly) {
  as_tibble(hourly) |>
    mutate(datetime = ymd_hm(time, tz = ngulia_site$timezone),
      weather_valid_date = as.Date(datetime, tz = ngulia_site$timezone), hour = hour(datetime),
      complete = if_all(all_of(model_weather_variables), ~ !is.na(.x)),
      cloud = cloud_cover / 100, humidity = relative_humidity_2m,
      u = -wind_speed_10m * sin(wind_direction_10m * pi / 180),
      v = -wind_speed_10m * cos(wind_direction_10m * pi / 180),
      temperature = temperature_2m,
      depression = pmax(0, temperature_2m - dew_point_2m))
}

# Count inputs average 00:00–08:00; the mist CNN uses 21:00–08:00. Dates
# without complete weather for both windows are dropped.
predict_weather_days <- function(hourly, first_date = NULL, max_days = Inf) {
  hourly <- hourly_features(hourly)
  daily <- hourly |> filter(hour %in% 0:8) |>
    group_by(weather_valid_date) |>
    summarise(n_hours = n(), n_complete = sum(complete),
      total_precipitation_00_08_mm = sum(precipitation),
      wind_speed_10m_mean_ms = mean(wind_speed_10m),
      wind_direction_10m_mean_deg = mean(wind_direction_10m),
      temperature_2m_mean_c = mean(temperature),
      relative_humidity_mean_pct = mean(humidity),
      surface_pressure_mean_hpa = mean(surface_pressure),
      total_cloud_cover_mean = mean(cloud),
      cloud_cover_mean_pct = mean(cloud_cover),
      low_cloud_cover_mean_pct = mean(cloud_cover_low),
      wind_u_10m_mean_ms = mean(u), wind_v_10m_mean_ms = mean(v), .groups = "drop") |>
    filter(n_hours == 9, n_complete == 9)
  if (!is.null(first_date)) daily <- filter(daily, weather_valid_date >= first_date)
  daily <- daily |> slice_head(n = max_days) |>
    mutate(date = weather_valid_date,
      rain_log = log1p(total_precipitation_00_08_mm))

  mist_hours <- hourly |>
    filter(hour %in% c(21:23, 0:8),
      if_all(c(cloud, humidity, u, v, temperature, depression), ~ !is.na(.x))) |>
    mutate(mist_date = weather_valid_date + as.integer(hour >= 21),
      relative_hour = if_else(hour >= 21, hour - 24L, hour)) |>
    group_by(mist_date) |> filter(n() == 12) |> ungroup() |>
    semi_join(daily, by = c("mist_date" = "weather_valid_date")) |>
    arrange(mist_date, relative_hour) |>
    select(weather_valid_date = mist_date, hour = relative_hour,
      cloud, humidity, u, v, temperature, depression)
  daily <- semi_join(daily, mist_hours, by = "weather_valid_date")
  if (!nrow(daily)) return(NULL)
  stopifnot(nrow(mist_hours) == 12 * nrow(daily))
  mist_input <- lapply(split(mist_hours, mist_hours$weather_valid_date), function(night)
    list(weather_valid_date = as.character(night$weather_valid_date[[1]]),
      hours = as.matrix(night |> select(cloud, humidity, u, v, temperature, depression))))
  mist <- as_tibble(predict_shared("mist", unname(mist_input))) |>
    mutate(weather_valid_date = as.Date(weather_valid_date))
  daily <- left_join(daily, mist, by = "weather_valid_date") |> add_calendar()

  # Predict conditional catch with fixed front-bush layout and year effect.
  counts <- predict_shared("count", daily |> mutate(season = model_season))
  daily |> mutate(expected_catch = counts$expected_catch,
    catch_low = counts$catch_low, catch_high = counts$catch_high)
}

# Typical-weather expected catch for dates (season curve).
predict_typical <- function(dates, count_model) {
  data <- tibble(date = dates) |> add_calendar() |> mutate(season = model_season)
  data[names(count_model$reference_weather)] <- count_model$reference_weather[
    rep(1, nrow(data)), ]
  predict_shared("count", data)$expected_catch
}
