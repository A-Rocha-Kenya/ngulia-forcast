# Ngulia daily forecast

[Open the forecast website](https://a-rocha-kenya.github.io/ngulia-forcast/) · [Explore the forecast](https://a-rocha-kenya.github.io/ngulia-forcast/explore/)

The website predicts daily capture count and the probability of mist at Ngulia. Both models use the same issued Open-Meteo ECMWF hourly forecast, with separate inputs and predictions. The scheduled pipeline refreshes the website twice daily during the ringing season without committing or archiving generated forecasts.

## Daily capture count

**[Understand the count model](https://a-rocha-kenya.github.io/ngulia-forcast/count/)** for the description of the full forecast model, its interactive effect plots and next-season validation.

The forecast estimates the number of birds captured **assuming ringing takes place at front bush**. A negative-binomial generalized additive model combines season timing, moon phase, morning rain, wind, temperature, pressure, cloud cover and humidity. Historical net layout and a smooth year effect account for changes in capture level across the training record.

Training uses 1,033 operated dates in 47 seasons from 1977–2023, including documented zero-catch operation dates. For future seasons, the year effect stays at its fitted 2023 level. The forecast shows an expected count and a likely range, the central 50% of predicted daily catches (an 80% range was too wide to be useful: about 30–1,200 birds for an expected 500). The range does not include uncertainty in the issued weather or the fitted coefficients. The full-season reference curve uses typical historical weather.

Rolling evaluation on 142 operated dates in 2014–2023 gives a mean absolute error of **485 birds per date**. Adding previous-morning rain or an annual level that updates from current-season observations gave uncertain improvements, so the published model remains the simpler choice. The separate [alternatives report](https://a-rocha-kenya.github.io/ngulia-forcast/count/alternatives.html) documents these exploratory comparisons; [selection notes](count/selection_notes.md) summarize the other tests.

The evaluation uses historical ERA5 weather. The rolling assessment holds the year effect at the last training year, matching the production rule. Accuracy with issued ECMWF weather is tracked on the [Season page](#season-review) as counts are entered. The model currently does not update from live capture counts.

To train the count model and refresh both website predictions, run from the repository root with the R dependencies in `DESCRIPTION` and Node.js 22 or later installed:

```sh
Rscript count/scripts/train.R
Rscript scripts/export_models.R
node scripts/verify_javascript.mjs
Rscript scripts/update_forecast.R
Rscript scripts/update_season.R
```

The update scripts write `site/data/forecast.json` and `site/data/season.json` for the website deployment, using the shared weather-to-prediction steps in `scripts/forecast_pipeline.R` (Open-Meteo requests are retried before an update fails). These generated files and issued forecast archives are excluded from Git; the website only needs the latest forecast. The Explore page at `/explore/` runs interactively from the exported model files; it does not shift issued weather onto invented dates. [Data provenance](raw-data/provenance.md) describes the curated snapshot and eligibility rules.

## Season review

Forecasts are labelled by ringing night ("Tue 1 → Wed 2 Dec"), keyed by the morning date used in the counts file and training data: mist covers 21:00–08:00 and the catch weather 00:00–08:00. After 10:00 Kenya time both pages lead with the coming night. The Live page stays simple: tonight, with a slider that switches the whole top row (catch, range, moon, mist and weather) to any of the next five nights, and a season chart with the expected catch as dots and 50% likely ranges, the typical-weather curve and the birds ringed so far. The **Season** page at `/season/` is the research view for the current season (or the last one, outside the season). It shows, for every date:

- **Birds ringed**, from [`raw-data/season_counts.csv`](raw-data/season_counts.csv): one row per ringing morning with `date`, `birds_ringed` (excluding swallows, the model target), `net_site` (`front_bush`, `back_bush` or `mixed`), `mist` (`none`, `light` or `good`) and `notes`. Editing the file on GitHub redeploys the site.
- **Issued forecasts** made 0–7 days ahead. These are rebuilt at every update instead of archived: the [Open-Meteo Previous Runs API](https://open-meteo.com/en/docs/previous-runs-api) keeps the ECMWF IFS 0.25° forecast issued 1–7 days before each hour, at the same aligned 763.27 m elevation, and the current model is applied to it. Forecasts made 8–14 days ahead are not kept, and rebuilt values can differ slightly from those displayed at the time.
- **ERA5 re-prediction**: the model applied to ERA5 reanalysis weather from the Open-Meteo archive, the training weather source, about five days behind. It separates model error from weather-forecast error.
- **Typical weather**: season timing and moon only, a benchmark.

Scores (mean absolute error, bias, share inside the 50% likely range, mist Brier score) are computed in the browser on front-bush dates, and the page downloads all rebuilt predictions with their weather inputs as CSV. `scripts/update_season.R` writes the data; in the workflow it runs with `continue-on-error`, so a failure never blocks the live forecast. Offline replay uses `NGULIA_PREVIOUS_RUNS_FILE`, `NGULIA_ERA5_FILE`, `NGULIA_TODAY` and `NGULIA_SEASON_OUTPUT`.

## Explore the forecast and shared prediction

Choose a season and ringing date using native selectors, previous/next-day buttons, or the season calendar. Expand the calendar to compare ten seasons; its colour matrix uses timing and moon effects with fixed typical weather. Weather plots show fitted catch effects and observed distributions. Panels are ordered by the ratio of largest to smallest predicted catch across the central 90% of each input's observed distribution (approximated from its histogram), holding other weather at typical values. This is a display order based on model sensitivity, rather than a validated ranking of causal importance. Drag the plot markers to change the scenario; focused figures also respond to arrow keys. Rain uses a log(1 + rain) x axis to include dry conditions. The catch estimate, 50% likely range and mist probability update together; the moon card is omitted. Reset restores typical weather, and a copied scenario URL preserves the date and all selected inputs.

`site/prediction.js` is the single count and mist prediction implementation used by the browser and the daily update via `scripts/predict.mjs`. R and Python retain model fitting and research validation. `scripts/export_models.R` writes versioned model artifacts to `site/models/`: count effects sampled at 2,001 points with linear interpolation, and the unchanged frozen CNN weights and preprocessing. Front-bush layout and the 2023 year effect remain fixed. JavaScript implements the same negative-binomial count quantiles (25th and 75th percentiles, `RANGE_PROBABILITIES` in `site/prediction.js`). Export uses exact GAM prediction (`discrete = FALSE`), avoiding the small batch-dependent approximation from `bam`'s default discretized prediction.

Plot controls cover observed training ranges. Wind speed and direction jointly change the two wind components; their combined effect curves do not show a confidence band. Other shaded bands are 95% marginal fitted-effect intervals, distinct from the 50% predictive likely range. Independently selected conditions need not represent an observed weather combination. Mist uses a hypothetical constant 12-hour profile from 21:00–08:00 and derives dew-point depression from temperature and humidity. Date, pressure and rain do not enter the CNN.

The workflow regenerates model artifacts after training and checks JavaScript against 1,548 R prediction cases (observed covariates, random combinations, and issued-weather extrapolation) plus frozen NumPy mist references before publishing. For the larger 200-night mist comparison, run `python3 scripts/export_mist_reference.py` (NumPy required) and `node scripts/verify_javascript.mjs --full`. Prediction references are verification data, not a second production implementation.

The forecast update groups weather by Ngulia local date and includes only dates with complete 00:00–08:00 count inputs and a complete 21:00–08:00 mist window. A date can be omitted when the weather response lacks the previous evening. Both live models use ECMWF weather downscaled to the ERA5 training grid elevation of 763.27 m, explicitly requested from Open-Meteo using the reference in `raw-data/weather_reference.json`. Previously the API used the site's 951 m terrain elevation, which strongly suppressed count forecasts through pressure and also shifted temperature. An [elevation assessment](count/live_forecast_audit.md) documents the change, historical input checks and remaining differences. The historical UTC/local-date grouping issue remains unresolved and requires a separate data rebuild and model assessment.

To reproduce the elevation comparison, run `Rscript count/scripts/alternatives/20_assess_weather_elevation.R` with the local ERA5 archive available. It saves old/aligned weather snapshots, forecast comparisons and historical input errors under `count/intermediate-data/`. For an offline forecast replay, set `NGULIA_WEATHER_FILE` to a saved hourly API response and `NGULIA_FORECAST_OUTPUT` to the output JSON path when running `scripts/update_forecast.R`; without these overrides the script fetches current weather and writes the website forecast.

<details>
<summary>Reproduce the count model report</summary>

```sh
Rscript count/scripts/train.R
Rscript count/scripts/validate.R
Rscript count/scripts/build_report.R
```

`count/` owns the scripts, saved model, intermediate data and reports. Inputs come from `raw-data/daily_coverage.csv`. The main report is `count/reports/model.html`; the separate `count/reports/alternatives.html` preserves comparisons with annual adjustments and additional weather features. Their scripts are under `count/scripts/alternatives/`, with `count/scripts/build_alternatives_report.R` assembling that report.

</details>

## Mist probability

**[Understand the mist model](https://a-rocha-kenya.github.io/ngulia-forcast/mist/)** for the model description, interactive figures, calibration and validation.

The forecast gives the probability of **any recorded mist**, including light or patchy mist. It averages three small convolutional neural networks using hourly cloud cover, humidity, wind components, temperature and dew-point depression from **21:00 on the previous evening through 08:00 on the ringing date**, in Ngulia local time.

Training uses 1,184 observed dates in 43 seasons through 2013. Five whole-season validation folds give a **Brier score of 0.1675** and **AUC of 0.8103**, compared with a Brier score of 0.1845 for logistic regression using average weather. The model guide explains the comparison and probability calibration, with detailed validation scores available to expand; [selection notes](mist/selection_notes.md) explain the tested windows and variants.

The network weights and preprocessing metadata are saved in `mist/model/`. The shared forecast update runs their exported copies through `site/prediction.js`; daily inference needs no Python or neural-network training. Mist probability is displayed independently of the count estimate. The NumPy predictor remains a research reference for parity checks.

This assessment also uses ERA5 weather. There are no observed mist labels after 2013 in the current dataset, so recent accuracy and performance with issued ECMWF weather remain unmeasured.

<details>
<summary>Reproduce the mist assessment</summary>

Install `mist/requirements.txt` in a Python environment, then run:

```sh
MIST_PYTHON=/path/to/python bash mist/scripts/run.sh
```

The ERA5 hourly ZIP is stored locally in `raw-data/` (excluded from Git), copied from `ngulia-dataset`; override its location with `NGULIA_ERA5_ARCHIVE`. Fixed season folds are saved in `mist/season_folds.csv`, and generated results are under `mist/intermediate-data/`. Rebuild the report alone with `Rscript mist/scripts/03_build_report.R`.

</details>

`mist/` owns its scripts, model artifacts, intermediate data and report (`mist/reports/model.html`). The shared `scripts/update_forecast.R` fetches weather and runs both models; `scripts/publish_reports.py` includes their saved HTML reports in the website. Model training and validation run separately from the daily forecast refresh.

The published reports reuse the header, navigation and footer from `site/index.html`
and the theme variables in `site/styles.css`. `site/reports.css` provides the report
layout, tables and responsive figures. Publishing also applies the shared palette to
Plotly widgets while preserving their data and interactivity. Refresh the website
copies after rebuilding a report or editing the shared menu or palette. The Season
page (`site/season/index.html`) keeps its own copy of the menu; edit both when the menu changes:

```sh
python3 scripts/publish_reports.py
python3 -m http.server 8765 --directory site
```

Open `http://localhost:8765/count/` or `http://localhost:8765/mist/`.
The main menu uses `/` (Live), `/season/` (Season), `/explore/` (Explore), `/count/` (Count model),
and `/mist/` (Mist model). Publishing generates the Explore page from the shared
homepage and gives each model an `index.html`; the existing `model.html` links
remain available.
The deployment workflow already runs the publishing step; no Quarto or Vite build is
needed for these existing `htmltools` reports.
