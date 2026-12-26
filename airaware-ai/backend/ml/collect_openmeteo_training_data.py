import argparse
import json
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import httpx
import pandas as pd

from .india_aqi import INDIA_AQI_STANDARD, derive_india_aqi
from .train_models import train


ROOT = Path(__file__).resolve().parents[2]
AIR_QUALITY_URL = "https://air-quality-api.open-meteo.com/v1/air-quality"
WEATHER_ARCHIVE_URL = "https://archive-api.open-meteo.com/v1/archive"
AQI_SOURCE = (
    "India AQI derived with CPCB pollutant breakpoints and rolling averages "
    "from Open-Meteo CAMS Global pollutant estimates for New Delhi; "
    "gridded data, not an official CPCB or ground-station observation"
)
WEATHER_SOURCE = "Open-Meteo historical weather reanalysis"
REQUIRED_COLUMNS = [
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


def fetch_json(client: httpx.Client, url: str, params: dict) -> dict:
    response = client.get(url, params=params)
    response.raise_for_status()
    payload = response.json()
    if payload.get("error"):
        raise RuntimeError(payload.get("reason") or "Open-Meteo returned an error.")
    return payload


def local_index(times: list[str], timezone_name: str) -> pd.DatetimeIndex:
    index = pd.DatetimeIndex(pd.to_datetime(times, errors="coerce"))
    if index.hasnans:
        raise ValueError("Open-Meteo returned an invalid hourly timestamp.")
    if index.tz is not None:
        return index.tz_convert(timezone_name).tz_localize(None)
    return index


def collect_training_data(
    latitude: float,
    longitude: float,
    days: int,
    timezone_name: str,
) -> tuple[pd.DataFrame, dict]:
    try:
        local_timezone = ZoneInfo(timezone_name)
    except ZoneInfoNotFoundError as error:
        raise ValueError(f"Unknown timezone: {timezone_name}") from error

    with httpx.Client(timeout=45.0) as client:
        air = fetch_json(
            client,
            AIR_QUALITY_URL,
            {
                "latitude": latitude,
                "longitude": longitude,
                "hourly": "pm2_5,pm10,carbon_monoxide,nitrogen_dioxide,ozone",
                "past_days": days,
                "forecast_days": 0,
                "timezone": timezone_name,
                "domain": "cams_global",
            },
        )
        air_hourly = air.get("hourly", {})
        air_times = air_hourly.get("time", [])
        if not air_times:
            raise RuntimeError("Open-Meteo did not return historical air-quality timestamps.")
        air_index = local_index(air_times, timezone_name)
        air_frame = pd.DataFrame(
            {
                "pm2_5": air_hourly.get("pm2_5", []),
                "pm10": air_hourly.get("pm10", []),
                "co": air_hourly.get("carbon_monoxide", []),
                "no2": air_hourly.get("nitrogen_dioxide", []),
                "o3": air_hourly.get("ozone", []),
            },
            index=air_index,
        )

        latest_weather_date = datetime.now(local_timezone).date() - timedelta(days=6)
        start_date = air_index.min().date()
        end_date = min(air_index.max().date(), latest_weather_date)
        if end_date < start_date:
            raise RuntimeError("The requested period has no matching historical weather coverage.")
        weather = fetch_json(
            client,
            WEATHER_ARCHIVE_URL,
            {
                "latitude": latitude,
                "longitude": longitude,
                "start_date": start_date.isoformat(),
                "end_date": end_date.isoformat(),
                "hourly": "temperature_2m,relative_humidity_2m,wind_speed_10m",
                "wind_speed_unit": "kmh",
                "timezone": timezone_name,
            },
        )
        weather_hourly = weather.get("hourly", {})
        weather_times = weather_hourly.get("time", [])
        if not weather_times:
            raise RuntimeError("Open-Meteo did not return historical weather timestamps.")
        weather_index = local_index(weather_times, timezone_name)
        weather_frame = pd.DataFrame(
            {
                "temperature": weather_hourly.get("temperature_2m", []),
                "humidity": weather_hourly.get("relative_humidity_2m", []),
                "wind_speed": weather_hourly.get("wind_speed_10m", []),
            },
            index=weather_index,
        )

    frame = air_frame.join(weather_frame, how="inner").sort_index()
    frame["aqi"] = derive_india_aqi(frame)
    for column in REQUIRED_COLUMNS:
        frame[column] = pd.to_numeric(frame[column], errors="coerce")
    frame = frame.dropna(subset=REQUIRED_COLUMNS)
    if len(frame) < 400:
        raise RuntimeError(
            f"Only {len(frame)} complete hourly provider rows are available; "
            "at least 400 are required. No training data or model was written."
        )

    frame["local_hour"] = frame.index.hour
    frame["local_day_of_year"] = frame.index.day_of_year
    frame["timestamp"] = (
        frame.index.tz_localize(local_timezone)
        .tz_convert("UTC")
        .astype(str)
    )
    frame["location"] = "New Delhi, India"
    frame["latitude"] = latitude
    frame["longitude"] = longitude
    frame["aqi_source"] = AQI_SOURCE
    frame["aqi_standard"] = INDIA_AQI_STANDARD
    frame["weather_source"] = WEATHER_SOURCE
    frame["data_type"] = "provider_grid_estimate"
    return frame.reset_index(drop=True), {
        "rows": len(frame),
        "location": "New Delhi, India",
        "timezone": timezone_name,
        "start": frame["timestamp"].iloc[0],
        "end": frame["timestamp"].iloc[-1],
        "aqi_source": AQI_SOURCE,
        "aqi_standard": INDIA_AQI_STANDARD,
        "weather_source": WEATHER_SOURCE,
    }


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Download Open-Meteo historical grid estimates and train the AQI forecast model."
    )
    parser.add_argument("--lat", type=float, default=28.6139)
    parser.add_argument("--lon", type=float, default=77.2090)
    parser.add_argument("--days", type=int, default=90, help="Historical window in days (1-92)")
    parser.add_argument("--timezone", default="Asia/Kolkata")
    parser.add_argument("--output", type=Path)
    parser.add_argument(
        "--model-output",
        type=Path,
        default=ROOT / "backend" / "models" / "aqi_forecast_india.joblib",
    )
    parser.add_argument("--overwrite-model", action="store_true")
    arguments = parser.parse_args()

    if not 1 <= arguments.days <= 92:
        parser.error("--days must be between 1 and 92.")
    if arguments.model_output.exists() and not arguments.overwrite_model:
        parser.error(
            f"Model already exists at {arguments.model_output}; pass --overwrite-model to replace it."
        )
    stamp = datetime.now().strftime("%Y%m%dT%H%M%S")
    output = arguments.output or ROOT / "backend" / "data" / f"openmeteo_new_delhi_{stamp}.csv"
    if output.exists():
        parser.error(f"Refusing to overwrite existing training data: {output}")

    try:
        frame, metadata = collect_training_data(
            arguments.lat,
            arguments.lon,
            arguments.days,
            arguments.timezone,
        )
    except (httpx.HTTPError, RuntimeError, ValueError) as error:
        raise SystemExit(str(error)) from error

    output.parent.mkdir(parents=True, exist_ok=True)
    frame.to_csv(output, index=False)
    result = {"dataset": str(output), **metadata}
    result["training"] = train(output, arguments.model_output, INDIA_AQI_STANDARD)
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
