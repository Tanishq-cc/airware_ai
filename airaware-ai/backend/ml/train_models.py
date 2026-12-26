import argparse
import json
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from sklearn.ensemble import RandomForestRegressor
from sklearn.metrics import mean_absolute_error, mean_squared_error, r2_score
from xgboost import XGBRegressor

if __package__:
    from .india_aqi import INDIA_AQI_STANDARD
else:
    from india_aqi import INDIA_AQI_STANDARD


FEATURE_COLUMNS = [
    "aqi_current",
    "pm2_5",
    "pm10",
    "no2",
    "o3",
    "co",
    "temperature",
    "humidity",
    "wind_speed",
    "hour_sin",
    "hour_cos",
    "day_sin",
    "day_cos",
]
REQUIRED_COLUMNS = [
    "timestamp",
    "aqi",
    "pm2_5",
    "pm10",
    "no2",
    "o3",
    "co",
    "temperature",
    "humidity",
    "wind_speed",
]


def metrics(actual, predicted):
    return {
        "mae": float(mean_absolute_error(actual, predicted)),
        "rmse": float(np.sqrt(mean_squared_error(actual, predicted))),
        "r2": float(r2_score(actual, predicted)) if len(actual) > 1 else None,
    }


def create_samples(data, horizon):
    frame = data.copy()
    timestamps = frame["timestamp"]
    frame["aqi_current"] = frame["aqi"]
    hours = frame["local_hour"] if "local_hour" in frame else timestamps.dt.hour
    day_of_year = (
        frame["local_day_of_year"]
        if "local_day_of_year" in frame
        else timestamps.dt.day_of_year
    )
    frame["hour_sin"] = np.sin(2 * np.pi * hours / 24)
    frame["hour_cos"] = np.cos(2 * np.pi * hours / 24)
    frame["day_sin"] = np.sin(2 * np.pi * day_of_year / 366)
    frame["day_cos"] = np.cos(2 * np.pi * day_of_year / 366)
    frame["target_time"] = timestamps + pd.Timedelta(hours=horizon)
    targets = pd.Series(frame["aqi"].to_numpy(), index=timestamps)
    frame["target"] = frame["target_time"].map(targets)
    return frame.dropna(subset=FEATURE_COLUMNS + ["target", "target_time"])


def train(csv_path: Path, output_path: Path, expected_aqi_standard=None):
    data = pd.read_csv(csv_path)
    source_columns = (
        "aqi_source",
        "aqi_standard",
        "air_quality_source",
        "weather_source",
        "data_type",
    )
    for column in source_columns:
        if column in data:
            values = data[column].dropna().astype(str).str.lower()
            if values.str.contains("synthetic|demo", regex=True).any():
                raise ValueError("Synthetic/demo data cannot be used to train AQI predictions.")
    aqi_sources = (
        data["aqi_source"].dropna().astype(str).unique().tolist()
        if "aqi_source" in data
        else []
    )
    if len(aqi_sources) > 1:
        raise ValueError("Training data mixes multiple AQI target sources.")
    aqi_standards = (
        data["aqi_standard"].dropna().astype(str).unique().tolist()
        if "aqi_standard" in data
        else []
    )
    if len(aqi_standards) > 1:
        raise ValueError("Training data mixes multiple AQI standards.")
    if expected_aqi_standard and aqi_standards != [expected_aqi_standard]:
        raise ValueError(
            f"Training data must explicitly use {expected_aqi_standard}; "
            f"found {aqi_standards[0] if aqi_standards else 'no declared standard'}."
        )
    missing = sorted(set(REQUIRED_COLUMNS) - set(data.columns))
    if missing:
        raise ValueError(f"CSV is missing required columns: {', '.join(missing)}")
    local_time_columns = {"local_hour", "local_day_of_year"}
    local_time_present = local_time_columns & set(data.columns)
    if local_time_present and local_time_present != local_time_columns:
        raise ValueError("CSV must provide both local_hour and local_day_of_year, or neither.")
    columns = REQUIRED_COLUMNS + (sorted(local_time_columns) if local_time_present else [])
    data = data[columns].copy()
    data["timestamp"] = pd.to_datetime(data["timestamp"], utc=True, errors="coerce")
    numeric_columns = [column for column in columns if column != "timestamp"]
    for column in numeric_columns:
        data[column] = pd.to_numeric(data[column], errors="coerce")
    data = data.dropna(subset=REQUIRED_COLUMNS).sort_values("timestamp").drop_duplicates("timestamp")
    if len(data) < 400:
        raise ValueError("At least 400 complete chronological hourly rows are required.")

    artifact = {
        "feature_columns": FEATURE_COLUMNS,
        "horizons": {},
        "trained_at": pd.Timestamp.now(tz="UTC").isoformat(),
        "aqi_source": aqi_sources[0] if aqi_sources else None,
        "aqi_standard": aqi_standards[0] if aqi_standards else None,
    }
    for horizon in (1, 6, 24):
        samples = create_samples(data, horizon)
        first_cut = samples["target_time"].quantile(0.70)
        second_cut = samples["target_time"].quantile(0.85)
        train_set = samples[samples["target_time"] <= first_cut]
        validation = samples[(samples["target_time"] > first_cut) & (samples["target_time"] <= second_cut)]
        test = samples[samples["target_time"] > second_cut]
        if min(len(train_set), len(validation), len(test)) < 30:
            raise ValueError(f"Not enough chronological samples for the {horizon}-hour horizon.")

        X_train, y_train = train_set[FEATURE_COLUMNS], train_set["target"]
        X_validation, y_validation = validation[FEATURE_COLUMNS], validation["target"]
        X_test, y_test = test[FEATURE_COLUMNS], test["target"]
        validation_persistence_rmse = metrics(
            y_validation, validation["aqi_current"].to_numpy()
        )["rmse"]
        candidates = {
            "RandomForest": RandomForestRegressor(
                n_estimators=300, min_samples_leaf=2, random_state=42, n_jobs=-1
            ),
            "XGBoost": XGBRegressor(
                n_estimators=400,
                max_depth=5,
                learning_rate=0.04,
                subsample=0.85,
                colsample_bytree=0.85,
                objective="reg:squarederror",
                random_state=42,
                n_jobs=-1,
            ),
        }
        validation_scores = {}
        for name, estimator in candidates.items():
            estimator.fit(X_train, y_train)
            validation_scores[name] = metrics(y_validation, estimator.predict(X_validation))["rmse"]
        candidate_name = min(validation_scores, key=validation_scores.get)
        persistence_predictions = test["aqi_current"].to_numpy()
        if validation_persistence_rmse <= validation_scores[candidate_name]:
            selected = None
            selected_name = "Persistence baseline"
            strategy = "persistence"
            test_predictions = persistence_predictions
        else:
            selected = candidates[candidate_name]
            selected_name = candidate_name
            strategy = "model"
            selected.fit(pd.concat([X_train, X_validation]), pd.concat([y_train, y_validation]))
            test_predictions = selected.predict(X_test)
        evaluation_rows = []
        test_times = test["target_time"].tolist()
        actual_values = y_test.tolist()
        predicted_values = test_predictions.tolist()
        baseline_values = persistence_predictions.tolist()
        for timestamp, actual, predicted, baseline in zip(
            test_times[-500:],
            actual_values[-500:],
            predicted_values[-500:],
            baseline_values[-500:],
        ):
            evaluation_rows.append({
                "timestamp": timestamp.isoformat(),
                "actual_aqi": float(actual),
                "predicted_aqi": float(predicted),
                "persistence_aqi": float(baseline),
            })
        artifact["horizons"][str(horizon)] = {
            "model": selected,
            "model_name": selected_name,
            "strategy": strategy,
            "validation_rmse": (
                validation_persistence_rmse
                if strategy == "persistence"
                else validation_scores[selected_name]
            ),
            "validation_persistence_rmse": validation_persistence_rmse,
            "test_metrics": metrics(y_test, test_predictions),
            "persistence_baseline": metrics(y_test, persistence_predictions),
            "evaluation_series": evaluation_rows,
            "test_rows": len(test),
            "training_rows": len(train_set) + len(validation),
        }

    output_path.parent.mkdir(parents=True, exist_ok=True)
    joblib.dump(artifact, output_path)
    summary = {
        "trained_at": artifact["trained_at"],
        "input_file": str(csv_path),
        "rows": len(data),
        "aqi_source": artifact["aqi_source"],
        "aqi_standard": artifact["aqi_standard"],
        "horizons": {
            horizon: {
                key: value
                    for key, value in result.items()
                if key not in {"model", "evaluation_series"}
            }
            for horizon, result in artifact["horizons"].items()
        },
    }
    output_path.with_suffix(".metrics.json").write_text(json.dumps(summary, indent=2))
    return summary


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Train chronological AQI forecast models.")
    parser.add_argument("csv", type=Path, help="Hourly historical AQI and weather CSV")
    parser.add_argument("--output", type=Path, default=Path(__file__).parents[1] / "models" / "aqi_forecast_india.joblib")
    arguments = parser.parse_args()
    result = train(arguments.csv, arguments.output, INDIA_AQI_STANDARD)
    print(json.dumps(result, indent=2))
