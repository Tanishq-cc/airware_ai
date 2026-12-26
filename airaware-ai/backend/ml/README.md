# India AQI model training

The application uses a CPCB-method India AQI target. It calculates pollutant sub-indices from hourly inputs using 24-hour PM2.5, PM10 and NO2 averages and 8-hour O3 and CO averages, requiring at least 16 valid values in each 24-hour window, 6 in each 8-hour window, and at least three available pollutant sub-indices including PM2.5 or PM10. Provider estimates are clearly identified as estimates; they are not official CPCB station observations. AQI calculation returns unavailable when coverage is insufficient.

Two training sources are supported:

- `collect_openaq_training_data.py` uses OpenAQ hourly station pollutant measurements and Open-Meteo historical weather. It derives India AQI from the available measured pollutants; this is a derived target, not an AQI value reported by the station.
- `collect_openmeteo_training_data.py` uses Open-Meteo CAMS Global historical pollutant estimates and weather data. These are gridded estimates, not ground-station observations; the generated CSV and model metadata retain this distinction.

For station-based data, set a valid `OPENAQ_API_KEY` in the project-root `.env` file. Do not put credentials in the command line or commit them. From the project root, run:

```sh
backend/venv/bin/python -m backend.ml.collect_openaq_training_data
```

By default, the collector searches within 25 km of New Delhi and requests up to 90 days. Override the location with `--lat` and `--lon`, or use `--days` and `--radius-km` to change the collection window. It refuses to write a dataset unless it has at least 400 complete aligned hourly rows, and refuses to replace an existing dataset or trained model unless `--overwrite-model` is supplied.

For New Delhi Open-Meteo grid estimates, run:

```sh
backend/venv/bin/python -m backend.ml.collect_openmeteo_training_data
```

Both collectors require at least 400 complete hourly rows and never overwrite an existing dataset. The OpenAQ collector supports `--collect-only`; the Open-Meteo collector collects and trains in one run. Dataset CSVs are written under `backend/data/`; the India-target model and its evaluation metrics are written to `backend/models/aqi_forecast_india.joblib` and `backend/models/aqi_forecast_india.metrics.json`. The existing U.S.-AQI model artifact is preserved and is not loaded by the application. Training rejects synthetic/demo data and refuses a target whose declared standard is not India AQI.
