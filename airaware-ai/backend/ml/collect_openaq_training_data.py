import argparse
import json
import math
import os
from datetime import datetime, timedelta, timezone
from pathlib import Path

import httpx
import numpy as np
import pandas as pd
from dotenv import load_dotenv

from .india_aqi import INDIA_AQI_STANDARD, derive_india_aqi
from .train_models import train


ROOT = Path(__file__).resolve().parents[2]
OPENAQ_URL = "https://api.openaq.org/v3"
WEATHER_URL = "https://archive-api.open-meteo.com/v1/archive"
POLLUTANT_MOLECULAR_WEIGHTS = {
    "no2": 46.0055,
    "o3": 47.9982,
    "co": 28.01,
}
AQI_SOURCE = (
    "India AQI derived with CPCB pollutant breakpoints and rolling averages "
    "from OpenAQ hourly station measurements; not station-reported"
)

PARAMETER_NAMES = {
    "pm25": "pm2_5",
    "pm10": "pm10",
    "no2": "no2",
    "o3": "o3",
    "co": "co",
}

PM25_BREAKPOINTS = (
    (0.0, 9.0, 0, 50),
    (9.1, 35.4, 51, 100),
    (35.5, 55.4, 101, 150),
    (55.5, 125.4, 151, 200),
    (125.5, 225.4, 201, 300),
    (225.5, 325.4, 301, 500),
)
PM10_BREAKPOINTS = (
    (0, 54, 0, 50),
    (55, 154, 51, 100),
    (155, 254, 101, 150),
    (255, 354, 151, 200),
    (355, 424, 201, 300),
    (425, 604, 301, 500),
)
O3_8H_BREAKPOINTS = (
    (0.000, 0.054, 0, 50),
    (0.055, 0.070, 51, 100),
    (0.071, 0.085, 101, 150),
    (0.086, 0.105, 151, 200),
    (0.106, 0.200, 201, 300),
)
O3_1H_BREAKPOINTS = (
    (0.125, 0.164, 101, 150),
    (0.165, 0.204, 151, 200),
    (0.205, 0.404, 201, 300),
    (0.405, 0.504, 301, 400),
    (0.505, 0.604, 401, 500),
)
CO_BREAKPOINTS = (
    (0.0, 4.4, 0, 50),
    (4.5, 9.4, 51, 100),
    (9.5, 12.4, 101, 150),
    (12.5, 15.4, 151, 200),
    (15.5, 30.4, 201, 300),
    (30.5, 50.4, 301, 500),
)
NO2_BREAKPOINTS = (
    (0, 53, 0, 50),
    (54, 100, 51, 100),
    (101, 360, 101, 150),
    (361, 649, 151, 200),
    (650, 1249, 201, 300),
    (1250, 2049, 301, 500),
)


def canonical_parameter(name: str) -> str | None:
    if not isinstance(name, str):
        return None
    normalized = name.lower().replace(".", "").replace("_", "").replace(" ", "")
    return PARAMETER_NAMES.get(normalized)


def to_micrograms(value: float, unit: str, pollutant: str) -> float:
    if not isinstance(unit, str):
        raise ValueError(f"OpenAQ did not report a unit for {pollutant}.")
    normalized = (
        unit.lower()
        .replace("μ", "u")
        .replace("µ", "u")
        .replace("³", "3")
        .replace(" ", "")
    )
    if normalized in {"ug/m3", "ugm-3", "ugm−3"}:
        return value
    if normalized in {"mg/m3", "mgm-3", "mgm−3"}:
        return value * 1000
    if pollutant in {"pm2_5", "pm10"}:
        raise ValueError(f"Unsupported OpenAQ unit for {pollutant}: {unit}")
    molecular_weight = POLLUTANT_MOLECULAR_WEIGHTS[pollutant]
    if normalized == "ppm":
        return value * molecular_weight * 1000 / 24.45
    if normalized == "ppb":
        return value * molecular_weight / 24.45
    raise ValueError(f"Unsupported OpenAQ unit for {pollutant}: {unit}")


def aqi_subindex(concentration: float | None, breakpoints: tuple) -> int | None:
    if (
        concentration is None
        or not math.isfinite(float(concentration))
        or concentration < 0
    ):
        return None
    for low, high, index_low, index_high in breakpoints:
        if low <= concentration <= high:
            index = (index_high - index_low) * (concentration - low) / (high - low) + index_low
            return math.floor(index + 0.5)
    if breakpoints and concentration > breakpoints[-1][1]:
        return breakpoints[-1][3]
    return None


def nowcast(values: pd.Series, hours: int = 12) -> pd.Series:
    concentrations = values.to_numpy(dtype=float)
    result = np.full(len(concentrations), np.nan)
    for end in range(hours - 1, len(concentrations)):
        window = concentrations[end - hours + 1 : end + 1]
        if not np.isfinite(window).all():
            continue
        maximum = float(window.max())
        weight = min(0.5, float(window.min()) / maximum) if maximum > 0 else 0.5
        weights = weight ** np.arange(hours - 1, -1, -1)
        result[end] = float(np.dot(window, weights) / weights.sum())
    return pd.Series(result, index=values.index)


def derive_us_aqi(frame: pd.DataFrame) -> pd.Series:
    pm25 = nowcast(frame["pm2_5"])
    pm10 = nowcast(frame["pm10"])
    o3_ppm = frame["o3"] * 24.45 / (1000 * 47.9982)
    co_ppm = frame["co"] * 24.45 / (1000 * 28.01)
    no2_ppb = frame["no2"] * 24.45 / 46.0055
    o3_8h = o3_ppm.rolling(8, min_periods=8).mean()
    co_8h = co_ppm.rolling(8, min_periods=8).mean()
    aqi_values = []

    def truncate(value: float, decimals: int) -> float | None:
        if not math.isfinite(float(value)):
            return None
        scale = 10**decimals
        return math.floor(float(value) * scale) / scale

    for index in range(len(frame)):
        pm25_index = aqi_subindex(truncate(pm25.iloc[index], 1), PM25_BREAKPOINTS)
        pm10_index = aqi_subindex(truncate(pm10.iloc[index], 0), PM10_BREAKPOINTS)
        pollutant_indices = [
            pm25_index,
            pm10_index,
            aqi_subindex(truncate(no2_ppb.iloc[index], 0), NO2_BREAKPOINTS),
            aqi_subindex(truncate(co_8h.iloc[index], 1), CO_BREAKPOINTS),
        ]
        if math.isfinite(o3_8h.iloc[index]):
            ozone_average = truncate(o3_8h.iloc[index], 3)
            if ozone_average is not None and ozone_average > 0.200:
                ozone_hour = truncate(o3_ppm.iloc[index], 3)
                ozone_index = aqi_subindex(ozone_hour, O3_1H_BREAKPOINTS)
                pollutant_indices.append(
                    ozone_index
                    if ozone_index is not None
                    else aqi_subindex(ozone_average, O3_8H_BREAKPOINTS)
                )
            else:
                pollutant_indices.append(aqi_subindex(ozone_average, O3_8H_BREAKPOINTS))
        available = [value for value in pollutant_indices if value is not None]
        has_particle_index = pm25_index is not None or pm10_index is not None
        aqi_values.append(max(available) if has_particle_index and len(available) >= 3 else np.nan)
    return pd.Series(aqi_values, index=frame.index, dtype=float)


def request_json(client: httpx.Client, url: str, params: dict) -> dict:
    response = client.get(url, params=params)
    if response.status_code in {401, 403}:
        raise RuntimeError(
            "OpenAQ rejected OPENAQ_API_KEY. Update it in the local .env file; "
            "do not paste it into chat."
        )
    if response.status_code == 429:
        retry_after = response.headers.get("Retry-After", "unknown")
        raise RuntimeError(f"OpenAQ rate limit reached (Retry-After: {retry_after}).")
    response.raise_for_status()
    return response.json()


def find_location(
    client: httpx.Client, lat: float, lon: float, radius_km: int
) -> tuple[dict, dict[str, dict]]:
    payload = request_json(
        client,
        f"{OPENAQ_URL}/locations",
        {
            "coordinates": f"{lat},{lon}",
            "radius": radius_km * 1000,
            "limit": 20,
        },
    )
    candidates = []
    for location in payload.get("results", []):
        sensors_by_parameter = {}
        for sensor in location.get("sensors", []):
            parameter = sensor.get("parameter", {})
            canonical = canonical_parameter(parameter.get("name"))
            if canonical and sensor.get("id") is not None and canonical not in sensors_by_parameter:
                sensors_by_parameter[canonical] = {
                    "id": sensor.get("id"),
                    "units": parameter.get("units"),
                }
        if len(sensors_by_parameter) == len(PARAMETER_NAMES):
            candidates.append((location, sensors_by_parameter))
    if not candidates:
        raise RuntimeError(
            "No nearby OpenAQ station exposes hourly PM2.5, PM10, NO2, O3 and CO sensors together."
        )
    return candidates[0]


def fetch_sensor_hours(
    client: httpx.Client, sensor_id: int, start: datetime, end: datetime
) -> pd.Series:
    values = []
    page = 1
    while True:
        payload = request_json(
            client,
            f"{OPENAQ_URL}/sensors/{sensor_id}/hours",
            {
                "datetime_from": start.isoformat(),
                "datetime_to": end.isoformat(),
                "limit": 1000,
                "page": page,
            },
        )
        results = payload.get("results", [])
        for row in results:
            period = row.get("period", {})
            datetime_to = period.get("datetimeTo") or period.get("datetime_to") or {}
            timestamp = datetime_to.get("utc")
            value = row.get("value")
            if timestamp is not None and value is not None:
                values.append((pd.to_datetime(timestamp, utc=True), float(value)))
        found = payload.get("meta", {}).get("found")
        try:
            total_pages = math.ceil(int(found) / 1000)
        except (TypeError, ValueError):
            total_pages = page if len(results) < 1000 else page + 1
        if not results or page >= total_pages:
            break
        page += 1
    if not values:
        return pd.Series(dtype=float)
    series = pd.Series(
        [value for _, value in values],
        index=pd.DatetimeIndex([timestamp for timestamp, _ in values]),
    )
    return series[~series.index.duplicated(keep="last")].sort_index()


def fetch_weather(
    client: httpx.Client, lat: float, lon: float, start: datetime, end: datetime
) -> pd.DataFrame:
    payload = client.get(
        WEATHER_URL,
        params={
            "latitude": lat,
            "longitude": lon,
            "start_date": start.date().isoformat(),
            "end_date": end.date().isoformat(),
            "hourly": "temperature_2m,relative_humidity_2m,wind_speed_10m",
            "wind_speed_unit": "kmh",
            "timezone": "UTC",
        },
    )
    payload.raise_for_status()
    hourly = payload.json().get("hourly", {})
    times = pd.to_datetime(hourly.get("time", []), utc=True)
    return pd.DataFrame(
        {
            "temperature": hourly.get("temperature_2m", []),
            "humidity": hourly.get("relative_humidity_2m", []),
            "wind_speed": hourly.get("wind_speed_10m", []),
        },
        index=times,
    )


def collect_training_data(
    lat: float, lon: float, radius_km: int, days: int
) -> tuple[pd.DataFrame, dict]:
    load_dotenv(ROOT / ".env")
    api_key = os.getenv("OPENAQ_API_KEY")
    if not api_key:
        raise RuntimeError("OPENAQ_API_KEY is missing from the local .env file.")

    end = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0) - timedelta(days=7)
    start = end - timedelta(days=days)
    with (
        httpx.Client(timeout=30.0, headers={"X-API-Key": api_key}) as openaq_client,
        httpx.Client(timeout=30.0) as weather_client,
    ):
        location, sensors = find_location(openaq_client, lat, lon, radius_km)
        location_coordinates = location.get("coordinates") or {}
        station_lat = location_coordinates.get("latitude", lat)
        station_lon = location_coordinates.get("longitude", lon)
        index = pd.date_range(start=start, end=end, freq="h", tz="UTC")
        frame = pd.DataFrame(index=index)
        for pollutant, sensor in sensors.items():
            sensor_values = fetch_sensor_hours(openaq_client, sensor["id"], start, end)
            normalized = pd.Series(
                [
                    to_micrograms(value, sensor["units"], pollutant)
                    for value in sensor_values.to_numpy()
                ],
                index=sensor_values.index,
                dtype=float,
            )
            frame[pollutant] = normalized.reindex(index)

        weather = fetch_weather(weather_client, station_lat, station_lon, start, end)
        frame = frame.join(weather, how="left")

    frame["aqi"] = derive_india_aqi(frame)
    required = ["aqi", "pm2_5", "pm10", "no2", "o3", "co", "temperature", "humidity", "wind_speed"]
    frame = frame.dropna(subset=required).reset_index(names="timestamp")
    if len(frame) < 400:
        raise RuntimeError(
            f"Only {len(frame)} complete hourly rows are available after aligning station and weather data; "
            "at least 400 are required. No training data or model was written."
        )
    station_timezone = location.get("timezone")
    if not station_timezone:
        raise RuntimeError("OpenAQ station did not provide a timezone for time-of-day features.")
    local_timestamps = frame["timestamp"].dt.tz_convert(station_timezone)
    frame["local_hour"] = local_timestamps.dt.hour
    frame["local_day_of_year"] = local_timestamps.dt.day_of_year
    frame["aqi_source"] = AQI_SOURCE
    frame["aqi_standard"] = INDIA_AQI_STANDARD
    frame["station_id"] = location["id"]
    frame["station_name"] = location.get("name") or "OpenAQ station"
    frame["weather_source"] = "Open-Meteo historical reanalysis"
    return frame, {
        "station_id": location["id"],
        "station_name": frame["station_name"].iloc[0],
        "latitude": station_lat,
        "longitude": station_lon,
        "timezone": station_timezone,
        "rows": len(frame),
        "aqi_source": AQI_SOURCE,
        "aqi_standard": INDIA_AQI_STANDARD,
        "start": frame["timestamp"].min().isoformat(),
        "end": frame["timestamp"].max().isoformat(),
    }


def main() -> None:
    load_dotenv(ROOT / ".env")
    parser = argparse.ArgumentParser(
        description="Collect real OpenAQ hourly measurements, derive India AQI, and train the India AQI forecast model."
    )
    parser.add_argument("--lat", type=float, default=28.6139)
    parser.add_argument("--lon", type=float, default=77.2090)
    parser.add_argument("--radius-km", type=int, default=25, help="Search radius in km (1-25)")
    parser.add_argument("--days", type=int, default=90, help="Historical collection window in days (1-365)")
    parser.add_argument("--output", type=Path)
    parser.add_argument("--model-output", type=Path, default=ROOT / "backend" / "models" / "aqi_forecast_india.joblib")
    parser.add_argument("--collect-only", action="store_true")
    parser.add_argument("--overwrite-model", action="store_true")
    arguments = parser.parse_args()

    if not 1 <= arguments.radius_km <= 25:
        parser.error("--radius-km must be between 1 and 25.")
    if not 1 <= arguments.days <= 365:
        parser.error("--days must be between 1 and 365.")
    if not arguments.collect_only and arguments.model_output.exists() and not arguments.overwrite_model:
        raise SystemExit(
            f"Model already exists at {arguments.model_output}; pass --overwrite-model to replace it."
        )

    try:
        frame, metadata = collect_training_data(
            arguments.lat,
            arguments.lon,
            arguments.radius_km,
            arguments.days,
        )
    except (httpx.HTTPError, RuntimeError, ValueError) as error:
        raise SystemExit(str(error)) from error

    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    output = arguments.output or ROOT / "backend" / "data" / f"openaq_training_{stamp}.csv"
    if output.exists():
        raise SystemExit(f"Refusing to overwrite existing training data: {output}")
    output.parent.mkdir(parents=True, exist_ok=True)
    frame.to_csv(output, index=False)
    result = {"dataset": str(output), **metadata}

    if not arguments.collect_only:
        result["training"] = train(output, arguments.model_output, INDIA_AQI_STANDARD)
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
