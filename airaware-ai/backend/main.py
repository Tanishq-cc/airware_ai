import os
import uuid
import asyncio
import math
import time
import logging
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Literal, Optional

import bcrypt
import certifi
import httpx
import jwt
from fastapi import Depends, FastAPI, Header, HTTPException, Query, Request, Response, status
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, EmailStr, Field
from pymongo import ASCENDING, MongoClient
from pymongo.errors import ConfigurationError, OperationFailure, PyMongoError, ServerSelectionTimeoutError
from dotenv import load_dotenv

if __package__:
    from .ml.india_aqi import (
        INDIA_AQI_SOURCE,
        INDIA_AQI_STANDARD,
        derive_india_aqi_series,
        india_category_for_aqi,
        india_aqi_subindex,
    )
else:
    from ml.india_aqi import (
        INDIA_AQI_SOURCE,
        INDIA_AQI_STANDARD,
        derive_india_aqi_series,
        india_category_for_aqi,
        india_aqi_subindex,
    )


PROJECT_ROOT = Path(__file__).resolve().parent.parent
load_dotenv(PROJECT_ROOT / ".env")

JWT_SECRET = os.getenv("JWT_SECRET", "change-this-development-secret-to-at-least-32-chars")
JWT_ALGORITHM = "HS256"
MONGODB_URI = os.getenv("MONGODB_URI", "").strip()
MONGODB_DATABASE = "airaware_ai"
OPENAQ_API_KEY = os.getenv("OPENAQ_API_KEY", "")
OPENAQ_LOCATION_LIMIT = 20
OPENAQ_CACHE_TTL_SECONDS = 300
openaq_station_cache = {}
openaq_rate_limited_until = 0.0
XKDR_AQI_API_KEY = os.getenv("XKDR_AQI_API_KEY", "").strip()
XKDR_STATION_CACHE_TTL_SECONDS = 3600
XKDR_CURRENT_MAX_AGE_MINUTES = 180
xkdr_station_cache = None
xkdr_station_cache_lock = asyncio.Lock()
NEARBY_PLACE_CACHE_TTL_SECONDS = 600
nearby_place_cache = {}
MODEL_PATH = Path(__file__).parent / "models" / "aqi_forecast_india.joblib"
logger = logging.getLogger(__name__)
INDIA_TIMEZONE = timezone(timedelta(hours=5, minutes=30))
XKDR_PARAMETER_NAMES = ("PM2.5", "PM10", "NO2", "Ozone", "CO")
XKDR_PARAMETER_KEYS = {
   "pm2.5": "pm2_5",
   "pm10": "pm10",
   "no2": "no2",
   "ozone": "o3",
   "co": "co",
}
XKDR_POLLUTANT_MOLECULAR_WEIGHTS = {"no2": 46.0055, "o3": 47.9982, "co": 28.01}


def mongo_connection_error(error: Exception) -> str:
    if isinstance(error, ConfigurationError):
        return (
            "MongoDB URI configuration is invalid. Verify MONGODB_URI in the project-root .env "
            "matches the complete Atlas connection string; URL-encode special characters in credentials."
        )
    if isinstance(error, OperationFailure) and (
        "authentication failed" in str(error).lower() or error.code == 8000
    ):
        return (
            "MongoDB Atlas rejected authentication. Verify the Atlas database username/password "
            "and authentication source in MONGODB_URI."
        )
    if isinstance(error, ServerSelectionTimeoutError):
        return (
            "MongoDB could not reach an Atlas server. Check that the cluster is running and "
            "this machine's public IP is allowed in Atlas Network Access."
        )
    return f"MongoDB initialization failed ({type(error).__name__})."


def set_openaq_rate_limit(response: httpx.Response) -> None:
    global openaq_rate_limited_until
    retry_after = response.headers.get("Retry-After") or response.headers.get("X-RateLimit-Reset")
    try:
        delay = min(max(float(retry_after), 1.0), 300.0)
    except (TypeError, ValueError):
        delay = 60.0
    openaq_rate_limited_until = max(openaq_rate_limited_until, time.monotonic() + delay)


app = FastAPI(title="AirAware AI API", version="2.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=os.getenv("CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173").split(","),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

mongo = None
db = None
database_error = None
if not MONGODB_URI:
    database_error = "MONGODB_URI is not configured in the project-root .env."
else:
    try:
        mongo = MongoClient(
            MONGODB_URI,
            tlsCAFile=certifi.where(),
            connectTimeoutMS=10000,
            serverSelectionTimeoutMS=10000,
        )
        db = mongo[MONGODB_DATABASE]
        mongo.admin.command("ping")
        db.users.create_index([("email", ASCENDING)], unique=True)
        db.saved_locations.create_index([("user_id", ASCENDING)])
        db.reports.create_index([("created_at", ASCENDING)])
        db.air_quality.create_index([("station_id", ASCENDING), ("observation_time", ASCENDING)])
        db.predictions.create_index([("station_id", ASCENDING), ("created_at", ASCENDING)])
        db.saved_recommendations.create_index(
            [("user_id", ASCENDING), ("id", ASCENDING)],
            unique=True,
        )
        db.saved_recommendations.create_index([("user_id", ASCENDING), ("created_at", -1)])
    except (PyMongoError, TypeError, ValueError) as error:
        database_error = mongo_connection_error(error)
        logger.error("%s", database_error)
        if mongo is not None and db is None:
            mongo.close()
            mongo = None

users_memory = {}
reports_memory = []


LOCATIONS = {
    "delhi": {"name": "New Delhi", "state": "Delhi", "country": "India", "lat": 28.6139, "lon": 77.2090},
    "mumbai": {"name": "Mumbai", "state": "Maharashtra", "country": "India", "lat": 19.0760, "lon": 72.8777},
    "bengaluru": {"name": "Bengaluru", "state": "Karnataka", "country": "India", "lat": 12.9716, "lon": 77.5946},
    "kolkata": {"name": "Kolkata", "state": "West Bengal", "country": "India", "lat": 22.5726, "lon": 88.3639},
    "chennai": {"name": "Chennai", "state": "Tamil Nadu", "country": "India", "lat": 13.0827, "lon": 80.2707},
    "hyderabad": {"name": "Hyderabad", "state": "Telangana", "country": "India", "lat": 17.3850, "lon": 78.4867},
    "ahmedabad": {"name": "Ahmedabad", "state": "Gujarat", "country": "India", "lat": 23.0225, "lon": 72.5714},
    "pune": {"name": "Pune", "state": "Maharashtra", "country": "India", "lat": 18.5204, "lon": 73.8567},
    "jaipur": {"name": "Jaipur", "state": "Rajasthan", "country": "India", "lat": 26.9124, "lon": 75.7873},
    "lucknow": {"name": "Lucknow", "state": "Uttar Pradesh", "country": "India", "lat": 26.8467, "lon": 80.9462},
    "bhopal": {"name": "Bhopal", "state": "Madhya Pradesh", "country": "India", "lat": 23.2599, "lon": 77.4126},
    "patna": {"name": "Patna", "state": "Bihar", "country": "India", "lat": 25.5941, "lon": 85.1376},
    "chandigarh": {"name": "Chandigarh", "state": "Chandigarh", "country": "India", "lat": 30.7333, "lon": 76.7794},
    "bhubaneswar": {"name": "Bhubaneswar", "state": "Odisha", "country": "India", "lat": 20.2961, "lon": 85.8245},
    "guwahati": {"name": "Guwahati", "state": "Assam", "country": "India", "lat": 26.1445, "lon": 91.7362},
    "kochi": {"name": "Kochi", "state": "Kerala", "country": "India", "lat": 9.9312, "lon": 76.2673},
}

HEALTH_GROUP_LABELS = {
    "general": "General public",
    "children": "Children",
    "older_adults": "Older adults",
    "respiratory_sensitivities": "Respiratory sensitivities",
    "outdoor_workers": "Outdoor workers",
    "fitness_outdoors": "Fitness and outdoor activities",
}
HEALTH_RISK_RANK = {
    "low": 0,
    "moderate": 1,
    "elevated": 2,
    "high": 3,
    "very-high": 4,
    "hazardous": 5,
    "unknown": -1,
}
HEALTH_POLLUTANT_AVERAGES = (
    ("pm2_5", "PM2.5", "pm2_5_24h", "24-hour", "µg/m³"),
    ("pm10", "PM10", "pm10_24h", "24-hour", "µg/m³"),
    ("no2", "NO₂", "no2_24h", "24-hour", "µg/m³"),
    ("o3", "O₃", "o3_8h", "8-hour", "µg/m³"),
    ("co", "CO", "co_8h_mg_m3", "8-hour", "mg/m³"),
)


class RegisterRequest(BaseModel):
    full_name: str = Field(min_length=2, max_length=100)
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    terms_accepted: bool


class LoginRequest(BaseModel):
    email: EmailStr
    password: str


class ProfileRequest(BaseModel):
    name: Optional[str] = Field(default=None, min_length=2, max_length=100)
    preferred_location: Optional[str] = None
    notification_preferences: Optional[dict] = None
    health_groups: Optional[list[str]] = None


class SavedLocationRequest(BaseModel):
    name: str = Field(min_length=2, max_length=100)
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)


class ReportRequest(BaseModel):
    category: str = Field(min_length=2, max_length=50)
    location: str = Field(min_length=2, max_length=200)
    description: str = Field(min_length=10, max_length=1000)
    latitude: Optional[float] = Field(default=None, ge=-90, le=90)
    longitude: Optional[float] = Field(default=None, ge=-180, le=180)


class SaveHealthRecommendationRequest(BaseModel):
    id: str = Field(min_length=1, max_length=128)
    title: str = Field(min_length=1, max_length=160)
    group: str = Field(min_length=1, max_length=80)
    text: str = Field(min_length=1, max_length=800)
    reason: str = Field(min_length=1, max_length=500)
    condition: str = Field(min_length=1, max_length=200)
    priority: Literal["low", "moderate", "high"]


class ScenarioRequest(BaseModel):
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    traffic_change_pct: float = Field(default=0, ge=-50, le=50)
    industrial_change_pct: float = Field(default=0, ge=-50, le=50)
    construction_change_pct: float = Field(default=0, ge=-50, le=50)
    wind_change_kmh: float = Field(default=0, ge=-20, le=20)


class ExposureRequest(BaseModel):
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    outdoor_hours: float = Field(ge=0, le=24)


class AssistantRequest(BaseModel):
    question: str = Field(min_length=2, max_length=300)
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)


class HealthInsightQuery:
    def __init__(
        self,
        aqi: Optional[float] = Query(default=None, ge=0, le=500),
        pm2_5: Optional[float] = Query(default=None, ge=0),
        pm10: Optional[float] = Query(default=None, ge=0),
        no2: Optional[float] = Query(default=None, ge=0),
        o3: Optional[float] = Query(default=None, ge=0),
        co: Optional[float] = Query(default=None, ge=0),
        pm2_5_24h: Optional[float] = Query(default=None, ge=0),
        pm10_24h: Optional[float] = Query(default=None, ge=0),
        no2_24h: Optional[float] = Query(default=None, ge=0),
        o3_8h: Optional[float] = Query(default=None, ge=0),
        co_8h_mg_m3: Optional[float] = Query(default=None, ge=0),
        temperature: Optional[float] = Query(default=None, ge=-100, le=100),
        humidity: Optional[float] = Query(default=None, ge=0, le=100),
        wind_speed: Optional[float] = Query(default=None, ge=0, le=500),
        forecast_1h: Optional[float] = Query(default=None, ge=0, le=500),
        forecast_6h: Optional[float] = Query(default=None, ge=0, le=500),
        forecast_24h: Optional[float] = Query(default=None, ge=0, le=500),
        groups: str = Query(default="general", max_length=300),
        location_name: str = Query(default="Selected location", max_length=200),
        data_source: str = Query(default="Not available", max_length=100),
        observation_time: Optional[str] = Query(default=None, max_length=80),
    ):
        self.aqi = aqi
        self.pollutants = {
            "pm2_5": pm2_5,
            "pm10": pm10,
            "no2": no2,
            "o3": o3,
            "co": co,
            "pm2_5_24h": pm2_5_24h,
            "pm10_24h": pm10_24h,
            "no2_24h": no2_24h,
            "o3_8h": o3_8h,
            "co_8h_mg_m3": co_8h_mg_m3,
        }
        self.weather = {
            "temperature": temperature,
            "humidity": humidity,
            "wind_speed": wind_speed,
        }
        self.forecasts = {1: forecast_1h, 6: forecast_6h, 24: forecast_24h}
        self.groups = groups
        self.location_name = location_name
        self.data_source = data_source
        self.observation_time = observation_time


def public_user(user: dict) -> dict:
    return {
        "id": str(user["_id"]),
        "name": user["name"],
        "email": user["email"],
        "preferred_location": user.get("preferred_location"),
        "notification_preferences": user.get("notification_preferences", {}),
        "health_groups": user.get("health_groups", ["general"]),
    }


def create_token(user_id: str) -> str:
    return jwt.encode(
        {"sub": user_id, "exp": datetime.now(timezone.utc) + timedelta(days=7)},
        JWT_SECRET,
        algorithm=JWT_ALGORITHM,
    )


def get_user_from_token(authorization: Optional[str] = Header(default=None)) -> dict:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required")
    try:
        payload = jwt.decode(authorization.removeprefix("Bearer "), JWT_SECRET, algorithms=[JWT_ALGORITHM])
        user_id = payload["sub"]
    except jwt.PyJWTError:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired session")
    if db is not None:
        try:
            user = db.users.find_one({"_id": user_id})
        except PyMongoError as error:
            logger.error("MongoDB user lookup failed (%s).", type(error).__name__)
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="User account could not be verified because MongoDB is unavailable.",
            ) from error
    else:
        user = users_memory.get(user_id)
    if not user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User not found")
    return user


def get_collection(name: str):
    return db[name] if db is not None else None


def require_mongodb_collection(name: str):
    global database_error
    if db is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=database_error or "MongoDB is unavailable. Saved recommendations were not changed.",
        )
    collection = db[name]
    if name == "saved_recommendations":
        try:
            collection.create_index([("user_id", ASCENDING), ("id", ASCENDING)], unique=True)
            collection.create_index([("user_id", ASCENDING), ("created_at", -1)])
            database_error = None
        except PyMongoError as error:
            database_error = mongo_connection_error(error)
            logger.error("MongoDB collection check failed: %s", database_error)
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail=database_error,
            ) from error
    return collection


def serialize_saved_recommendation(saved: dict) -> dict:
    recommendation = {
        key: value
        for key, value in saved.items()
        if key not in {"_id", "user_id"}
    }
    for key in ("created_at", "updated_at"):
        if isinstance(recommendation.get(key), datetime):
            recommendation[key] = recommendation[key].isoformat()
    return recommendation


def migrate_legacy_saved_recommendations(collection, user: dict) -> None:
    user_id = str(user["_id"])
    legacy_saved = user.get("saved_health_recommendations", [])
    if not isinstance(legacy_saved, list):
        return
    for item in legacy_saved:
        if not isinstance(item, dict) or not item.get("id"):
            continue
        saved_at = item.get("saved_at")
        try:
            created_at = datetime.fromisoformat(saved_at.replace("Z", "+00:00"))
            if created_at.tzinfo is None:
                created_at = created_at.replace(tzinfo=timezone.utc)
        except (AttributeError, TypeError, ValueError):
            created_at = datetime.now(timezone.utc)
        recommendation = {
            key: item[key]
            for key in ("id", "title", "group", "text", "reason", "condition", "priority", "saved_at")
            if key in item
        }
        recommendation.update(
            user_id=user_id,
            created_at=created_at,
            updated_at=created_at,
        )
        collection.update_one(
            {"user_id": user_id, "id": item["id"]},
            {"$setOnInsert": recommendation},
            upsert=True,
        )


def nearest_location(lat: float, lon: float) -> dict:
    nearest = min(
        LOCATIONS.values(),
        key=lambda item: (item["lat"] - lat) ** 2 + (item["lon"] - lon) ** 2,
    )
    return nearest


def category_for_aqi(aqi: Optional[float]) -> dict:
    return india_category_for_aqi(aqi)


def _aqi_series_for_hourly(hourly: dict) -> tuple[list[Optional[float]], list[dict]]:
    return derive_india_aqi_series({
        "pm2_5": hourly.get("pm2_5", []),
        "pm10": hourly.get("pm10", []),
        "no2": hourly.get("nitrogen_dioxide", []),
        "o3": hourly.get("ozone", []),
        "co": hourly.get("carbon_monoxide", []),
    })


def _aqi_at_current_time(
    hourly: dict,
    current_time: Optional[str],
    aqi_values: list[Optional[float]],
    details: list[dict],
) -> tuple[Optional[float], Optional[dict]]:
    times = hourly.get("time", [])
    index = None
    if current_time in times:
        index = times.index(current_time)
    elif current_time:
        candidates = [i for i, timestamp in enumerate(times) if timestamp <= current_time]
        if candidates:
            index = candidates[-1]
    if index is None or index >= len(aqi_values):
        return None, None
    return aqi_values[index], details[index]


def provider_aqi_at_horizon(data: dict, horizon: int) -> Optional[dict]:
    hourly = data.get("hourly") or {}
    times = hourly.get("time") or []
    values = hourly.get("india_aqi") or []
    current_time = data.get("observation_time")
    if not current_time:
        return None

    current_indices = [
        index for index, timestamp in enumerate(times)
        if timestamp <= current_time
    ]
    if not current_indices:
        return None
    target_index = current_indices[-1] + horizon
    if target_index >= len(times) or target_index >= len(values):
        return None

    try:
        aqi = float(values[target_index])
    except (TypeError, ValueError):
        return None
    if not math.isfinite(aqi):
        return None

    category = category_for_aqi(aqi)
    return {
        "aqi": round(aqi, 1),
        "category": category["category"],
        "time": times[target_index],
        "source": "Open-Meteo air-quality forecast",
        "note": "Grid-derived India AQI from forecast pollutants; not a station measurement or AirAware ML estimate.",
    }


async def fetch_open_meteo(lat: float, lon: float) -> dict:
    air_params = {
        "latitude": lat,
        "longitude": lon,
        "current": "pm2_5,pm10,carbon_monoxide,nitrogen_dioxide,ozone,us_aqi",
        "hourly": "pm2_5,pm10,carbon_monoxide,nitrogen_dioxide,ozone,us_aqi",
        "past_days": 3,
        "forecast_days": 2,
        "timezone": "auto",
    }
    weather_params = {
        "latitude": lat,
        "longitude": lon,
        "current": "temperature_2m,relative_humidity_2m,wind_speed_10m",
        "hourly": "temperature_2m,relative_humidity_2m,wind_speed_10m",
        "past_days": 3,
        "forecast_days": 2,
        "timezone": "auto",
    }
    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            air_response, weather_response = await asyncio.gather(
                client.get("https://air-quality-api.open-meteo.com/v1/air-quality", params=air_params),
                client.get("https://api.open-meteo.com/v1/forecast", params=weather_params),
            )
        air_response.raise_for_status()
        air = air_response.json()
        current = air.get("current", {})
        weather = {}
        weather_hourly = {}
        if weather_response.status_code == 200:
            weather_payload = weather_response.json()
            weather_current = weather_payload.get("current", {})
            weather_hourly = weather_payload.get("hourly", {})
            weather = {
                "temperature": weather_current.get("temperature_2m"),
                "humidity": weather_current.get("relative_humidity_2m"),
                "wind_speed": weather_current.get("wind_speed_10m"),
            }
        updated = current.get("time")
        hourly = air.get("hourly", {})
        hourly_aqi, hourly_details = _aqi_series_for_hourly(hourly)
        aqi, aqi_details = _aqi_at_current_time(hourly, updated, hourly_aqi, hourly_details)
        hourly["india_aqi"] = hourly_aqi
        return {
            "aqi": aqi,
            "us_aqi": current.get("us_aqi"),
            "aqi_standard": INDIA_AQI_STANDARD,
            "aqi_standard_note": (
                "Calculated with CPCB breakpoints using available PM2.5, PM10, NO2, O3 and CO "
                "averages from Open-Meteo gridded estimates; SO2, NH3 and Pb are not included "
                "when unavailable. Not an official CPCB station reading."
            ),
            "aqi_details": aqi_details,
            "pollutants": {
                "pm2_5": current.get("pm2_5"),
                "pm10": current.get("pm10"),
                "no2": current.get("nitrogen_dioxide"),
                "o3": current.get("ozone"),
                "co": current.get("carbon_monoxide"),
            },
            "weather": weather,
            "weather_hourly": weather_hourly,
            "hourly": hourly,
            "observation_time": updated,
            "utc_offset_seconds": air.get("utc_offset_seconds", 0),
            "source": "Open-Meteo",
            "aqi_source": INDIA_AQI_SOURCE,
            "provider_status": "available",
        }
    except (httpx.HTTPError, KeyError, ValueError, TypeError):
        return {
            "aqi": None,
            "us_aqi": None,
            "aqi_standard": INDIA_AQI_STANDARD,
            "aqi_standard_note": (
                "CPCB-method estimate; provider data is unavailable, so no AQI is shown."
            ),
            "aqi_details": None,
            "pollutants": {"pm2_5": None, "pm10": None, "no2": None, "o3": None, "co": None},
            "weather": {"temperature": None, "humidity": None, "wind_speed": None},
            "weather_hourly": {},
            "hourly": {},
            "observation_time": None,
            "utc_offset_seconds": 0,
            "source": "Open-Meteo",
            "aqi_source": INDIA_AQI_SOURCE,
            "provider_status": "unavailable",
        }


def xkdr_value_to_micrograms(value, unit: str, pollutant: str) -> Optional[float]:
    try:
        concentration = float(value)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(concentration) or concentration < 0 or not isinstance(unit, str):
        return None

    normalized_unit = (
        unit.lower().replace("μ", "u").replace("µ", "u").replace("³", "3")
        .replace(" ", "")
    )
    if normalized_unit in {"ug/m3", "ugm-3", "ugm−3"}:
        return concentration
    if normalized_unit in {"mg/m3", "mgm-3", "mgm−3"}:
        return concentration * 1000
    if pollutant in {"pm2_5", "pm10"}:
        raise ValueError(f"Unsupported XKDR unit for {pollutant}: {unit}")

    molecular_weight = XKDR_POLLUTANT_MOLECULAR_WEIGHTS[pollutant]
    if normalized_unit == "ppm":
        return concentration * molecular_weight * 1000 / 24.45
    if normalized_unit == "ppb":
        return concentration * molecular_weight / 24.45
    raise ValueError(f"Unsupported XKDR unit for {pollutant}: {unit}")


def xkdr_station_distance_km(latitude: float, longitude: float, station: dict) -> Optional[float]:
    try:
        station_lat = float(station.get("latitude"))
        station_lon = float(station.get("longitude"))
    except (TypeError, ValueError):
        return None
    if (
        not math.isfinite(station_lat)
        or not math.isfinite(station_lon)
        or not -90 <= station_lat <= 90
        or not -180 <= station_lon <= 180
    ):
        return None

    lat1, lat2 = math.radians(latitude), math.radians(station_lat)
    delta_lat = lat2 - lat1
    delta_lon = math.radians(station_lon - longitude)
    haversine = (
        math.sin(delta_lat / 2) ** 2
        + math.cos(lat1) * math.cos(lat2) * math.sin(delta_lon / 2) ** 2
    )
    return 6371 * 2 * math.asin(math.sqrt(min(1, haversine)))


async def get_xkdr_stations(client: httpx.AsyncClient) -> list[dict]:
    global xkdr_station_cache
    if (
        xkdr_station_cache
        and time.monotonic() - xkdr_station_cache[0] < XKDR_STATION_CACHE_TTL_SECONDS
    ):
        return xkdr_station_cache[1]

    async with xkdr_station_cache_lock:
        if (
            xkdr_station_cache
            and time.monotonic() - xkdr_station_cache[0] < XKDR_STATION_CACHE_TTL_SECONDS
        ):
            return xkdr_station_cache[1]
        response = await client.get(
            "https://airquality.xkdr.org/v1/stations",
            params={"source": "cpcb_caaqm", "format": "json"},
        )
        response.raise_for_status()
        payload = response.json()
        metadata = payload.get("meta") or {}
        if metadata.get("truncated"):
            raise ValueError("XKDR station list was truncated.")
        stations = payload.get("data")
        if not isinstance(stations, list):
            raise ValueError("XKDR station response did not contain a data list.")
        xkdr_station_cache = (time.monotonic(), stations)
        return stations


def xkdr_unavailable(status_value: str, message: str) -> dict:
    return {
        "status": status_value,
        "source": "India Air Quality Database, XKDR Forum · CPCB CAAQM",
        "standard": INDIA_AQI_STANDARD,
        "aqi": None,
        "category": "Not available",
        "station": None,
        "observation_time": None,
        "last_observation_time": None,
        "age_minutes": None,
        "is_current": False,
        "averages": None,
        "subindices": None,
        "message": message,
    }


async def fetch_xkdr_station_aqi(latitude: float, longitude: float) -> dict:
    if not XKDR_AQI_API_KEY:
        return xkdr_unavailable("not_configured", "XKDR_AQI_API_KEY is not configured on the server.")

    try:
        async with httpx.AsyncClient(
            timeout=20.0,
            headers={"Authorization": f"Bearer {XKDR_AQI_API_KEY}"},
        ) as client:
            stations = await get_xkdr_stations(client)
            nearest = None
            nearest_distance = None
            for station in stations:
                if not isinstance(station, dict):
                    continue
                parameters = station.get("parameters")
                available_parameters = {
                    str(parameter).casefold() for parameter in parameters
                } if isinstance(parameters, list) else set()
                has_particulate = bool(available_parameters & {"pm2.5", "pm10"})
                supported_count = sum(
                    parameter.casefold() in available_parameters
                    for parameter in XKDR_PARAMETER_KEYS
                )
                if not has_particulate or supported_count < 3:
                    continue
                distance = xkdr_station_distance_km(latitude, longitude, station)
                if distance is not None and (nearest_distance is None or distance < nearest_distance):
                    nearest, nearest_distance = station, distance

            if nearest is None or nearest_distance is None or nearest_distance > 50:
                return xkdr_unavailable(
                    "no_nearby_station",
                    "No CPCB monitor with sufficient pollutant coverage was found within 50 km.",
                )

            latest_seen = nearest.get("last_seen")
            try:
                end_date = datetime.fromisoformat(latest_seen[:19]).date()
            except (TypeError, ValueError):
                end_date = datetime.now(INDIA_TIMEZONE).date()
            start_date = end_date - timedelta(days=2)
            query = [
                ("station", nearest["station_id"]),
                ("source", "cpcb_caaqm"),
                ("start", start_date.isoformat()),
                ("end", end_date.isoformat()),
                ("agg", "hourly"),
                ("format", "json"),
                ("limit", "2000"),
            ]
            query.extend(("parameter", parameter) for parameter in XKDR_PARAMETER_NAMES)
            response = await client.get(
                "https://airquality.xkdr.org/v1/measurements",
                params=query,
            )
            response.raise_for_status()
            payload = response.json()
            metadata = payload.get("meta") or {}
            if metadata.get("truncated"):
                raise ValueError("XKDR measurement query was truncated.")
            rows = payload.get("data")
            if not isinstance(rows, list):
                raise ValueError("XKDR measurements response did not contain a data list.")
            if not rows:
                return xkdr_unavailable("no_data", "The nearest CPCB monitor has no readings in its latest reported period.")

            measurements = {key: {} for key in XKDR_PARAMETER_KEYS.values()}
            for row in rows:
                if not isinstance(row, dict):
                    continue
                parameter_key = XKDR_PARAMETER_KEYS.get(
                    str(row.get("parameter_name", "")).casefold()
                )
                timestamp = row.get("period_start")
                if parameter_key is None or not isinstance(timestamp, str):
                    continue
                try:
                    datetime.fromisoformat(timestamp)
                except ValueError:
                    continue
                concentration = xkdr_value_to_micrograms(
                    row.get("mean"),
                    row.get("unit"),
                    parameter_key,
                )
                if concentration is not None:
                    measurements[parameter_key][timestamp] = concentration

            timestamps = sorted(
                timestamp
                for values in measurements.values()
                for timestamp in values
            )
            if not timestamps:
                return xkdr_unavailable("no_data", "The nearest CPCB monitor returned no usable pollutant values.")

            first_hour = datetime.fromisoformat(min(timestamps)).replace(minute=0, second=0, microsecond=0)
            last_hour = datetime.fromisoformat(max(timestamps)).replace(minute=0, second=0, microsecond=0)
            timeline = []
            while first_hour <= last_hour:
                timeline.append(first_hour.isoformat(timespec="seconds"))
                first_hour += timedelta(hours=1)
            hourly_measurements = {
                parameter: [values.get(timestamp) for timestamp in timeline]
                for parameter, values in measurements.items()
            }
            aqi_values, details = derive_india_aqi_series(hourly_measurements)
            valid_indices = [
                index for index, value in enumerate(aqi_values) if value is not None
            ]
            if not valid_indices:
                return xkdr_unavailable(
                    "insufficient_data",
                    "The nearest CPCB monitor does not yet have enough pollutant coverage to calculate India AQI.",
                )

            latest_index = valid_indices[-1]
            observed_at = datetime.fromisoformat(timeline[latest_index]).replace(tzinfo=INDIA_TIMEZONE)
            latest_data_at = datetime.fromisoformat(max(timestamps)).replace(tzinfo=INDIA_TIMEZONE)
            now = datetime.now(INDIA_TIMEZONE)
            age_minutes = round((now - observed_at).total_seconds() / 60)
            if age_minutes < -15:
                freshness_status = "unavailable"
                message = "The CPCB monitor returned a future observation timestamp."
            elif age_minutes <= XKDR_CURRENT_MAX_AGE_MINUTES:
                freshness_status = "available"
                message = None
            else:
                freshness_status = "stale"
                message = "The latest CPCB station calculation is older than three hours; it is not a live reading."

            aqi = aqi_values[latest_index]
            category = category_for_aqi(aqi)
            return {
                "status": freshness_status,
                "source": "India Air Quality Database, XKDR Forum · CPCB CAAQM",
                "standard": INDIA_AQI_STANDARD,
                "aqi": round(aqi, 1) if freshness_status != "unavailable" else None,
                "category": category["category"],
                "station": {
                    "id": nearest["station_id"],
                    "name": nearest.get("station_name"),
                    "city": nearest.get("city_name"),
                    "state": nearest.get("state_name"),
                    "distance_km": round(nearest_distance, 1),
                },
                "observation_time": observed_at.isoformat(),
                "last_observation_time": latest_data_at.isoformat(),
                "age_minutes": max(0, age_minutes),
                "is_current": freshness_status == "available",
                "averages": details[latest_index]["averages"],
                "subindices": details[latest_index]["subindices"],
                "message": message,
            }
    except httpx.HTTPStatusError as error:
        status_code = error.response.status_code
        logger.warning("XKDR AQI API request failed with HTTP %s.", status_code)
        if status_code in {401, 403}:
            message = "The XKDR API rejected the configured server key."
        elif status_code == 429:
            message = "The XKDR API rate limit was reached. Try again later."
        else:
            message = f"The XKDR API returned HTTP {status_code}."
        return xkdr_unavailable("unavailable", message)
    except httpx.RequestError as error:
        logger.warning("XKDR AQI API request could not complete (%s).", type(error).__name__)
        return xkdr_unavailable("unavailable", "Could not connect to the XKDR CPCB station service.")
    except (KeyError, TypeError, ValueError) as error:
        logger.warning("XKDR AQI response could not be processed (%s).", type(error).__name__)
        return xkdr_unavailable("unavailable", "The XKDR service returned data that could not be processed.")


async def add_grid_aqi_estimates(stations: list[dict]) -> bool:
    candidates = [
        station for station in stations
        if station.get("latitude") is not None and station.get("longitude") is not None
    ]
    for station in candidates:
        station["grid_aqi"] = None
        station["grid_aqi_time"] = None
        station["grid_aqi_source"] = "Open-Meteo"
        station["grid_aqi_standard"] = INDIA_AQI_STANDARD
        station["grid_aqi_category"] = "Not available"
        station["grid_aqi_status"] = "unavailable"

    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            for offset in range(0, len(candidates), 20):
                batch = candidates[offset:offset + 20]
                response = await client.get(
                    "https://air-quality-api.open-meteo.com/v1/air-quality",
                    params={
                        "latitude": ",".join(str(station["latitude"]) for station in batch),
                        "longitude": ",".join(str(station["longitude"]) for station in batch),
                        "current": "pm2_5,pm10,carbon_monoxide,nitrogen_dioxide,ozone",
                        "hourly": "pm2_5,pm10,carbon_monoxide,nitrogen_dioxide,ozone",
                        "past_days": 3,
                        "timezone": "auto",
                    },
                )
                response.raise_for_status()
                payload = response.json()
                readings = payload if isinstance(payload, list) else [payload]
                if len(readings) != len(batch):
                    return False
                for station, reading in zip(batch, readings):
                    current = reading.get("current") or {}
                    hourly = reading.get("hourly") or {}
                    aqi_values, details = _aqi_series_for_hourly(hourly)
                    station["grid_aqi"], _ = _aqi_at_current_time(
                        hourly,
                        current.get("time"),
                        aqi_values,
                        details,
                    )
                    station["grid_aqi_time"] = current.get("time")
                    station["grid_aqi_status"] = (
                        "available" if station["grid_aqi"] is not None else "no_data"
                    )
                    station["grid_aqi_category"] = category_for_aqi(station["grid_aqi"])["category"]
        return True
    except (httpx.HTTPError, ValueError, TypeError):
        return False


forecast_model_cache = None
forecast_model_mtime = None


def load_forecast_model():
    global forecast_model_cache, forecast_model_mtime
    if not MODEL_PATH.is_file():
        return None
    modified = MODEL_PATH.stat().st_mtime
    if forecast_model_cache is None or modified != forecast_model_mtime:
        import joblib

        artifact = joblib.load(MODEL_PATH)
        if artifact.get("aqi_standard") != INDIA_AQI_STANDARD:
            forecast_model_cache = None
            forecast_model_mtime = modified
            return None
        forecast_model_cache = artifact
        forecast_model_mtime = modified
    return forecast_model_cache


def model_feature_row(data: dict) -> Optional[dict]:
    from math import cos, sin, tau

    pollutants = data.get("pollutants", {})
    weather = data.get("weather", {})
    required = {
        "aqi_current": data.get("aqi"),
        "pm2_5": pollutants.get("pm2_5"),
        "pm10": pollutants.get("pm10"),
        "no2": pollutants.get("no2"),
        "o3": pollutants.get("o3"),
        "co": pollutants.get("co"),
        "temperature": weather.get("temperature"),
        "humidity": weather.get("humidity"),
        "wind_speed": weather.get("wind_speed"),
    }
    if any(value is None for value in required.values()):
        return None
    raw_timestamp = data.get("observation_time")
    try:
        timestamp = datetime.fromisoformat(raw_timestamp.replace("Z", "+00:00"))
    except (AttributeError, ValueError):
        timestamp = datetime.now(timezone.utc)
    day = timestamp.timetuple().tm_yday
    return {
        **{key: float(value) for key, value in required.items()},
        "hour_sin": sin(tau * timestamp.hour / 24),
        "hour_cos": cos(tau * timestamp.hour / 24),
        "day_sin": sin(tau * day / 366),
        "day_cos": cos(tau * day / 366),
    }


@app.get("/api/health")
@app.get("/health")
def health() -> dict:
    global database_error
    if mongo is not None and db is not None:
        try:
            mongo.admin.command("ping")
            database_error = None
            return {"status": "ok", "database": "connected", "database_message": None}
        except PyMongoError as error:
            message = mongo_connection_error(error)
            database_error = message
            logger.error("MongoDB health ping failed: %s", message)
            return {
                "status": "ok",
                "database": "unavailable",
                "database_message": message,
            }
    return {
        "status": "ok",
        "database": "unavailable",
        "database_message": database_error,
    }


@app.get("/api/locations")
@app.get("/locations")
def locations() -> dict:
    return {"locations": [{"id": key, **value} for key, value in LOCATIONS.items()]}


@app.get("/api/locations/search")
@app.get("/locations/search")
async def search_locations(q: str = Query(min_length=2, max_length=100)) -> dict:
    async with httpx.AsyncClient(timeout=8.0) as client:
        try:
            response = await client.get(
                "https://nominatim.openstreetmap.org/search",
                params={
                    "q": f"{q}, India",
                    "format": "json",
                    "addressdetails": 1,
                    "countrycodes": "in",
                    "limit": 10,
                    "accept-language": "en",
                },
                headers={"User-Agent": "AirAwareAI/2.0"},
            )
            response.raise_for_status()
        except httpx.HTTPError:
            return {"results": [], "error": "Location search is temporarily unavailable."}

    results = []
    for item in response.json():
        address = item.get("address", {})
        results.append({
            "name": item.get("display_name"),
            "city": address.get("city") or address.get("town") or address.get("village") or address.get("county"),
            "state": address.get("state"),
            "country": address.get("country"),
            "latitude": float(item["lat"]),
            "longitude": float(item["lon"]),
        })
    return {"results": results}


@app.get("/api/locations/reverse")
@app.get("/locations/reverse")
async def reverse_location(
    lat: float = Query(ge=-90, le=90),
    lon: float = Query(ge=-180, le=180),
) -> dict:
    async with httpx.AsyncClient(timeout=8.0) as client:
        try:
            response = await client.get(
                "https://nominatim.openstreetmap.org/reverse",
                params={"lat": lat, "lon": lon, "format": "jsonv2", "addressdetails": 1},
                headers={"User-Agent": "AirAwareAI/2.0"},
            )
            response.raise_for_status()
        except httpx.HTTPError:
            return {"name": "Current location", "state": None, "country": None}

    address = response.json().get("address", {})
    city = address.get("city") or address.get("town") or address.get("village") or address.get("suburb") or address.get("county")
    return {
        "name": city or "Current location",
        "state": address.get("state"),
        "country": address.get("country"),
    }


@app.get("/api/air/current")
@app.get("/air/current")
async def air_current(
    location: Optional[str] = None,
    lat: Optional[float] = Query(default=None, ge=-90, le=90),
    lon: Optional[float] = Query(default=None, ge=-180, le=180),
    name: Optional[str] = Query(default=None, max_length=200),
    state: Optional[str] = Query(default=None, max_length=100),
    country: Optional[str] = Query(default=None, max_length=100),
    include_cpcb_station: bool = Query(default=False),
) -> dict:
    if lat is None or lon is None:
        if location and location.lower() in LOCATIONS:
            place = LOCATIONS[location.lower()]
        else:
            place = LOCATIONS["delhi"]
        lat, lon = place["lat"], place["lon"]
        location_name = place
        location_mode = "manual"
    else:
        place = nearest_location(lat, lon)
        location_name = {
            "name": name or "Current location",
            "state": state or place["state"],
            "country": country or place["country"],
            "lat": lat,
            "lon": lon,
        }
        location_mode = "current"

    data = await fetch_open_meteo(lat, lon)
    if include_cpcb_station:
        data["cpcb_station_aqi"] = await fetch_xkdr_station_aqi(lat, lon)
    category = category_for_aqi(data["aqi"])
    return {
        "location": location_name,
        "coordinates": {"latitude": lat, "longitude": lon},
        "location_mode": location_mode,
        **data,
        **category,
    }


@app.get("/api/air/history")
@app.get("/air/history")
async def air_history(
    lat: float = Query(ge=-90, le=90),
    lon: float = Query(ge=-180, le=180),
) -> dict:
    data = await fetch_open_meteo(lat, lon)
    hourly = data["hourly"]
    timestamps = hourly.get("time", [])
    values = hourly.get("india_aqi", [])
    series = [{"time": timestamp, "aqi": value} for timestamp, value in zip(timestamps, values) if value is not None]
    return {
        "source": "Open-Meteo",
        "aqi_standard": INDIA_AQI_STANDARD,
        "aqi_standard_note": data["aqi_standard_note"],
        "provider_status": data["provider_status"],
        "utc_offset_seconds": data.get("utc_offset_seconds", 0),
        "series": series,
    }


@app.get("/api/air/stations")
@app.get("/air/stations")
async def stations(
    lat: float = Query(ge=-90, le=90),
    lon: float = Query(ge=-180, le=180),
    radius_km: int = Query(default=25, ge=1, le=25),
) -> dict:
    found = []
    collection = get_collection("stations")
    if collection is not None:
        try:
            for record in collection.find().limit(500):
                coordinates = record.get("coordinates") or {}
                station_lat = coordinates.get("latitude", record.get("latitude"))
                station_lon = coordinates.get("longitude", record.get("longitude"))
                if station_lat is None or station_lon is None:
                    continue
                lat_delta = math.radians(float(station_lat) - lat)
                lon_delta = math.radians(float(station_lon) - lon)
                haversine = (
                    math.sin(lat_delta / 2) ** 2
                    + math.cos(math.radians(lat))
                    * math.cos(math.radians(float(station_lat)))
                    * math.sin(lon_delta / 2) ** 2
                )
                distance = 6371 * 2 * math.asin(math.sqrt(haversine))
                if distance <= radius_km:
                    found.append({
                        "id": str(record.get("_id", record.get("id", ""))),
                        "name": record.get("name", "Monitoring station"),
                        "location": record.get("location") or record.get("locality") or record.get("city"),
                        "latitude": float(station_lat),
                        "longitude": float(station_lon),
                        "aqi": record.get("aqi")
                        if record.get("aqi_standard") == INDIA_AQI_STANDARD
                        else None,
                        "reported_aqi": record.get("aqi")
                        if record.get("aqi_standard") != INDIA_AQI_STANDARD
                        else None,
                        "aqi_standard": record.get("aqi_standard"),
                        "pollutants": record.get("pollutants", {}),
                        "observation_time": record.get("observation_time"),
                        "source": record.get("source", "MongoDB station record"),
                        "aqi_category": category_for_aqi(
                            record.get("aqi")
                            if record.get("aqi_standard") == INDIA_AQI_STANDARD
                            else None
                        )["category"],
                    })
        except PyMongoError:
            return {
                "stations": [],
                "provider_status": "database_unavailable",
                "message": "Verified station records could not be read from MongoDB.",
            }

    openaq_cache_key = (round(lat, 3), round(lon, 3), radius_km)
    openaq_cache_hit = False
    if OPENAQ_API_KEY:
        cached = openaq_station_cache.get(openaq_cache_key)
        if cached and time.monotonic() - cached[0] < OPENAQ_CACHE_TTL_SECONDS:
            found.extend(cached[1])
            openaq_cache_hit = True
        elif cached:
            del openaq_station_cache[openaq_cache_key]

    if OPENAQ_API_KEY and not openaq_cache_hit and time.monotonic() < openaq_rate_limited_until:
        await add_grid_aqi_estimates(found)
        retry_seconds = max(1, round(openaq_rate_limited_until - time.monotonic()))
        return {
            "stations": found,
            "provider_status": "rate_limited",
            "message": f"OpenAQ station data is rate limited. Try again in about {retry_seconds} seconds. Open-Meteo grid estimates remain available for the selected location.",
        }

    if OPENAQ_API_KEY and not openaq_cache_hit:
        headers = {"X-API-Key": OPENAQ_API_KEY}
        try:
            async with httpx.AsyncClient(timeout=10.0, headers=headers) as client:
                location_response = await client.get(
                    "https://api.openaq.org/v3/locations",
                    params={
                        "coordinates": f"{lat},{lon}",
                        "radius": radius_km * 1000,
                        "limit": OPENAQ_LOCATION_LIMIT,
                    },
                )
                location_response.raise_for_status()
                openaq_locations = location_response.json().get("results", [])
                latest_rate_limited = False
                semaphore = asyncio.Semaphore(5)

                async def load_latest(location_row):
                    nonlocal latest_rate_limited
                    location_id = location_row.get("id")
                    if location_id is None:
                        return None
                    async with semaphore:
                        latest_response = await client.get(
                            f"https://api.openaq.org/v3/locations/{location_id}/latest"
                        )
                    if latest_response.status_code == 429:
                        latest_rate_limited = True
                        set_openaq_rate_limit(latest_response)
                        return None
                    if latest_response.status_code != 200:
                        return None
                    sensors_by_id = {
                        sensor.get("id"): sensor.get("parameter", {}).get("name")
                        for sensor in location_row.get("sensors", [])
                    }
                    measurements = {}
                    observed = []
                    for measurement in latest_response.json().get("results", []):
                        parameter = sensors_by_id.get(measurement.get("sensorsId"))
                        if parameter:
                            measurements[parameter.lower()] = {
                                "value": measurement.get("value"),
                                "unit": next(
                                    (sensor.get("parameter", {}).get("units") for sensor in location_row.get("sensors", [])
                                     if sensor.get("id") == measurement.get("sensorsId")),
                                    None,
                                ),
                            }
                        timestamp = (measurement.get("datetime") or {}).get("utc")
                        if timestamp:
                            observed.append(timestamp)
                    coordinates = location_row.get("coordinates") or {}
                    if not measurements or not coordinates:
                        return None
                    return {
                        "id": f"openaq-{location_id}",
                        "name": location_row.get("name") or "OpenAQ monitoring station",
                        "location": location_row.get("locality") or location_row.get("city") or location_row.get("region"),
                        "latitude": coordinates.get("latitude"),
                        "longitude": coordinates.get("longitude"),
                        "aqi": None,
                        "aqi_category": "AQI not supplied",
                        "pollutants": measurements,
                        "observation_time": max(observed) if observed else None,
                        "source": "OpenAQ",
                    }

                latest_rows = await asyncio.gather(*(load_latest(row) for row in openaq_locations))
                openaq_stations = [row for row in latest_rows if row]
                found.extend(openaq_stations)
                if latest_rate_limited:
                    await add_grid_aqi_estimates(found)
                    return {
                        "stations": found,
                        "provider_status": "partial" if openaq_stations else "unavailable",
                        "message": "OpenAQ rate limit reached for some station readings. Showing available results; try again later.",
                    }
                openaq_station_cache[openaq_cache_key] = (time.monotonic(), openaq_stations)
        except httpx.HTTPStatusError as error:
            await add_grid_aqi_estimates(found)
            status_code = error.response.status_code
            if status_code in {401, 403}:
                message = "OpenAQ station data is unavailable because its API key was rejected. The selected location can still show an Open-Meteo grid estimate."
            elif status_code == 429:
                set_openaq_rate_limit(error.response)
                retry_seconds = max(1, round(openaq_rate_limited_until - time.monotonic()))
                message = f"OpenAQ station rate limit reached. Try again in about {retry_seconds} seconds. The selected location can still show an Open-Meteo grid estimate."
            else:
                message = f"OpenAQ station service returned HTTP {status_code}. The selected location can still show an Open-Meteo grid estimate."
            return {
                "stations": found,
                "provider_status": "unavailable",
                "message": message,
            }
        except httpx.RequestError:
            await add_grid_aqi_estimates(found)
            return {
                "stations": found,
                "provider_status": "unavailable",
                "message": "Could not connect to OpenAQ station data. The selected location can still show an Open-Meteo grid estimate.",
            }
        except (ValueError, TypeError):
            await add_grid_aqi_estimates(found)
            return {
                "stations": found,
                "provider_status": "unavailable",
                "message": "OpenAQ returned station data the application could not read. The selected location can still show an Open-Meteo grid estimate.",
            }

    grid_estimates_available = await add_grid_aqi_estimates(found)
    return {
        "stations": found,
        "provider_status": "available" if found else "no_data",
        "message": (
            "Some Open-Meteo grid AQI estimates could not be loaded. Station readings remain available."
            if found and not grid_estimates_available
            else None if found
            else "No nearby OpenAQ station records are available. The selected location may still show an Open-Meteo grid estimate."
        ),
    }


@app.get("/api/air/nearby")
@app.get("/air/nearby")
async def nearby_air_quality(
    lat: float = Query(ge=-90, le=90),
    lon: float = Query(ge=-180, le=180),
    radius_km: int = Query(default=25, ge=1, le=50),
) -> dict:
    cache_key = (round(lat, 3), round(lon, 3), radius_km)
    cached = nearby_place_cache.get(cache_key)
    if cached and time.monotonic() - cached[0] < NEARBY_PLACE_CACHE_TTL_SECONDS:
        return {**cached[1], "places": [dict(place) for place in cached[1]["places"]]}
    if cached:
        del nearby_place_cache[cache_key]

    radius_meters = radius_km * 1000
    query = f"""
        [out:json][timeout:15];
        (
          node["place"~"city|town|village|suburb|neighbourhood|hamlet"]["name"](around:{radius_meters},{lat},{lon});
          way["place"~"city|town|village|suburb|neighbourhood|hamlet"]["name"](around:{radius_meters},{lat},{lon});
          relation["place"~"city|town|village|suburb|neighbourhood|hamlet"]["name"](around:{radius_meters},{lat},{lon});
        );
        out center 40;
    """
    try:
        async with httpx.AsyncClient(timeout=20.0) as client:
            response = await client.get(
                "https://overpass-api.de/api/interpreter",
                params={"data": query},
                headers={"User-Agent": "AirAwareAI/2.0"},
            )
            response.raise_for_status()
            payload = response.json()
            elements = payload.get("elements") if isinstance(payload, dict) else None
            if not isinstance(elements, list):
                raise ValueError("Nearby place response did not contain an elements list.")
    except (httpx.HTTPError, ValueError, TypeError) as error:
        logger.warning("Nearby OpenStreetMap place lookup failed (%s).", type(error).__name__)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Nearby place lookup is temporarily unavailable. The selected location estimate is still available.",
        ) from error

    places_by_id = {}
    for element in elements:
        if not isinstance(element, dict):
            continue
        tags = element.get("tags") or {}
        if not isinstance(tags, dict):
            continue
        name = tags.get("name") or tags.get("name:en")
        coordinates = element.get("center") or element
        if (
            not name
            or not isinstance(coordinates, dict)
            or coordinates.get("lat") is None
            or coordinates.get("lon") is None
        ):
            continue
        try:
            place_lat = float(coordinates["lat"])
            place_lon = float(coordinates["lon"])
        except (TypeError, ValueError):
            continue
        lat_delta = math.radians(place_lat - lat)
        lon_delta = math.radians(place_lon - lon)
        haversine = (
            math.sin(lat_delta / 2) ** 2
            + math.cos(math.radians(lat))
            * math.cos(math.radians(place_lat))
            * math.sin(lon_delta / 2) ** 2
        )
        distance_km = 6371 * 2 * math.asin(math.sqrt(min(1.0, haversine)))
        if distance_km < 0.5 or distance_km > radius_km:
            continue
        place_id = f"{element.get('type', 'place')}-{element.get('id', name)}"
        places_by_id[place_id] = {
            "id": place_id,
            "name": name,
            "place_type": tags.get("place", "place"),
            "latitude": place_lat,
            "longitude": place_lon,
            "distance_km": round(distance_km, 1),
        }

    nearby_places = sorted(
        places_by_id.values(),
        key=lambda place: place["distance_km"],
    )[:8]
    await add_grid_aqi_estimates(nearby_places)
    places = [
        {
            **place,
            "grid_aqi": place.get("grid_aqi"),
            "grid_aqi_category": place.get("grid_aqi_category"),
            "grid_aqi_time": place.get("grid_aqi_time"),
            "source": "Open-Meteo grid estimate",
        }
        for place in nearby_places
    ]
    has_estimates = any(place["grid_aqi"] is not None for place in places)
    result = {
        "places": places,
        "radius_km": radius_km,
        "provider_status": "available" if has_estimates else "no_data" if not places else "unavailable",
        "message": (
            None if has_estimates
            else "Nearby places were found, but Open-Meteo estimates are temporarily unavailable."
            if places
            else f"No named nearby places were found within {radius_km} km."
        ),
    }
    nearby_place_cache[cache_key] = (time.monotonic(), result)
    if len(nearby_place_cache) > 100:
        oldest_key = next(iter(nearby_place_cache))
        if oldest_key != cache_key:
            del nearby_place_cache[oldest_key]
    return {**result, "places": [dict(place) for place in places]}


@app.get("/api/forecast/{station_id}")
@app.get("/forecast/{station_id}")
async def forecast(
    station_id: str,
    lat: Optional[float] = Query(default=None, ge=-90, le=90),
    lon: Optional[float] = Query(default=None, ge=-180, le=180),
) -> dict:
    if (lat is None) != (lon is None):
        raise HTTPException(status_code=422, detail="Both latitude and longitude are required.")
    if lat is None:
        place = LOCATIONS.get(station_id)
        if place is None:
            raise HTTPException(status_code=404, detail="Station or supported location not found")
        lat, lon = place["lat"], place["lon"]
    else:
        place = {"name": "Selected location", "lat": lat, "lon": lon}

    data = await fetch_open_meteo(lat, lon)
    if data["provider_status"] != "available" or data["aqi"] is None:
        return {
            "location": place,
            "forecast": [],
            "provider_status": "unavailable",
            "message": "No current environmental inputs are available for this location.",
            "source": data["source"],
        }
    artifact = load_forecast_model()
    if artifact is None:
        return {
            "location": place,
            "forecast": [],
            "provider_status": "model_unavailable",
            "message": "No India AQI model is installed. Run backend/ml/collect_openmeteo_training_data.py for labeled gridded estimates, or configure a valid OpenAQ key and run backend/ml/collect_openaq_training_data.py for station data. Training requires sufficient complete pollutant and weather history.",
            "source": data["source"],
            "current_aqi": data["aqi"],
            "aqi_standard": INDIA_AQI_STANDARD,
        }
    features = model_feature_row(data)
    if features is None:
        return {
            "location": place,
            "forecast": [],
            "provider_status": "insufficient_inputs",
            "message": "Current pollutant or weather inputs required by the trained model are missing.",
            "source": data["source"],
            "current_aqi": data["aqi"],
            "aqi_standard": INDIA_AQI_STANDARD,
        }

    feature_columns = artifact["feature_columns"]
    row = [[features[column] for column in feature_columns]]
    forecast_values = []
    generated_at = datetime.now(timezone.utc)
    for hours in (1, 6, 24):
        entry = artifact["horizons"].get(str(hours))
        if entry is None:
            forecast_values.append({
                "hours": hours,
                "aqi": None,
                "category": "Not available",
                "status": "unavailable",
            })
            continue
        if entry.get("strategy") == "persistence":
            predicted_aqi = min(500, max(0, float(features["aqi_current"])))
        else:
            predicted_aqi = min(500, max(0, float(entry["model"].predict(row)[0])))
        test_metrics = entry.get("test_metrics") or {}
        test_r2 = test_metrics.get("r2")
        reliable = isinstance(test_r2, (int, float)) and math.isfinite(test_r2) and test_r2 > 0
        predicted_category = category_for_aqi(predicted_aqi) if reliable else None
        forecast_values.append({
            "hours": hours,
            "aqi": round(predicted_aqi, 1) if reliable else None,
            "category": predicted_category["category"] if predicted_category else "Not reliable",
            "guidance": predicted_category["guidance"] if predicted_category else None,
            "status": "available" if reliable else "unreliable",
            "message": None if reliable else "Held-out evaluation does not support a reliable forecast for this horizon.",
            "prediction_time": (generated_at + timedelta(hours=hours)).isoformat(),
            "model": entry["model_name"],
            "provider_forecast": provider_aqi_at_horizon(data, hours),
            "test_metrics": test_metrics,
            "persistence_baseline": entry["persistence_baseline"],
            "test_rows": entry.get("test_rows"),
        })
    return {
        "location": place,
        "forecast": forecast_values,
        "current_aqi": data["aqi"],
        "aqi_standard": INDIA_AQI_STANDARD,
        "provider_status": "available",
        "source": data["source"],
        "model": "Chronological model with validation-selected strategy per horizon",
        "confidence": "Not estimated",
        "trained_at": artifact.get("trained_at"),
        "generated_at": generated_at.isoformat(),
        "training_target_source": artifact.get("aqi_source"),
    }


@app.get("/api/forecast/{station_id}/history")
@app.get("/forecast/{station_id}/history")
async def forecast_history(
    station_id: str,
    lat: Optional[float] = Query(default=None, ge=-90, le=90),
    lon: Optional[float] = Query(default=None, ge=-180, le=180),
) -> dict:
    if (lat is None) != (lon is None):
        raise HTTPException(status_code=422, detail="Both latitude and longitude are required.")
    use_station_history = lat is None and lon is None
    if lat is None or lon is None:
        place = LOCATIONS.get(station_id)
        if place is None:
            raise HTTPException(status_code=404, detail="Station or supported location not found")
        lat, lon = place["lat"], place["lon"]
    data = await fetch_open_meteo(lat, lon)
    hourly = data.get("hourly", {})
    timestamps = hourly.get("time", [])
    values = hourly.get("india_aqi", [])
    provider_series = [
        {"timestamp": timestamp, "actual_aqi": value}
        for timestamp, value in zip(timestamps, values)
        if value is not None
    ]
    collection = get_collection("air_quality")
    stored_series = []
    if collection is not None and use_station_history:
        rows = collection.find({"station_id": station_id}).sort("observation_time", ASCENDING).limit(500)
        for row in rows:
            timestamp = row.get("observation_time")
            if isinstance(timestamp, datetime):
                timestamp = timestamp.isoformat()
            if (
                timestamp is not None
                and row.get("aqi") is not None
                and row.get("aqi_standard") == INDIA_AQI_STANDARD
            ):
                stored_series.append({
                    "timestamp": timestamp,
                    "actual_aqi": row["aqi"],
                    "source": row.get("source", "MongoDB historical observation"),
                })
    series = stored_series or provider_series
    artifact = load_forecast_model()
    model_evaluation = []
    model_info = None
    if artifact and artifact.get("horizons", {}).get("1"):
        one_hour = artifact["horizons"]["1"]
        model_evaluation = one_hour.get("evaluation_series", [])
        model_info = {
            "name": one_hour.get("model_name"),
            "test_metrics": one_hour.get("test_metrics"),
            "persistence_baseline": one_hour.get("persistence_baseline"),
        }
    return {
        "series": series,
        "aqi_standard": INDIA_AQI_STANDARD,
        "aqi_standard_note": data["aqi_standard_note"],
        "evaluation_series": model_evaluation,
        "evaluation_source": "Chronological held-out training dataset test period" if model_evaluation else None,
        "model_evaluation": model_info,
        "provider_status": "available" if series else data["provider_status"],
        "source": "MongoDB air_quality collection" if stored_series else data["source"],
        "model_status": "available" if artifact is not None else "unavailable",
        "message": None if series else "Historical AQI observations are not available.",
    }


@app.post("/api/intelligence/scenario")
@app.post("/intelligence/scenario")
async def scenario_simulation(payload: ScenarioRequest) -> dict:
    data = await fetch_open_meteo(payload.latitude, payload.longitude)
    return {
        "kind": "experimental_assumptions",
        "status": "not_calculated",
        "baseline": {
            "aqi": data.get("aqi"),
            "category": category_for_aqi(data["aqi"])["category"] if data.get("aqi") is not None else None,
            "pollutants": data.get("pollutants"),
            "weather": data.get("weather"),
            "observation_time": data.get("observation_time"),
            "source": data.get("source"),
            "provider_status": data.get("provider_status"),
        },
        "assumptions": {
            "traffic_change_pct": payload.traffic_change_pct,
            "industrial_change_pct": payload.industrial_change_pct,
            "construction_change_pct": payload.construction_change_pct,
            "wind_change_kmh": payload.wind_change_kmh,
        },
        "impact": None,
        "chart": None,
        "limitations": [
            "No calibrated emissions-to-pollutant response model is installed.",
            "No validated atmospheric-dispersion or source-apportionment relationship is used.",
            "The assumptions are hypothetical and must not be interpreted as actual AQI improvements.",
        ],
    }


@app.post("/api/intelligence/exposure")
@app.post("/intelligence/exposure")
async def exposure_estimate(payload: ExposureRequest) -> dict:
    data = await fetch_open_meteo(payload.latitude, payload.longitude)
    pollutants = data.get("pollutants") or {}
    estimates = {}
    for key in ("pm2_5", "pm10", "no2", "o3", "co"):
        value = pollutants.get(key)
        estimates[key] = (
            round(float(value) * payload.outdoor_hours, 2)
            if isinstance(value, (int, float)) and math.isfinite(float(value))
            else None
        )
    return {
        "kind": "concentration_time_proxy",
        "outdoor_hours": payload.outdoor_hours,
        "estimates": estimates,
        "units": "µg·h/m³",
        "current_concentrations": pollutants,
        "observation_time": data.get("observation_time"),
        "source": data.get("source"),
        "provider_status": data.get("provider_status"),
        "medical_note": "This is not a medical measurement, inhaled dose, or health-risk assessment.",
    }


@app.post("/api/intelligence/assistant")
@app.post("/intelligence/assistant")
async def data_grounded_assistant(payload: AssistantRequest) -> dict:
    data = await fetch_open_meteo(payload.latitude, payload.longitude)
    question = payload.question.lower()
    if data.get("provider_status") != "available":
        answer = "Current environmental information is unavailable, so I cannot provide an AQI or pollutant value."
    elif "pm2" in question or "pm 2.5" in question:
        value = (data.get("pollutants") or {}).get("pm2_5")
        answer = (
            f"PM2.5 is not available in the selected provider response."
            if value is None
            else f"PM2.5 is {float(value):.1f} µg/m³ for the selected location. This is a provider grid estimate, not a station measurement."
        )
    elif "6" in question or "six" in question or "forecast" in question or "outlook" in question:
        hourly = data.get("hourly") or {}
        times = hourly.get("time") or []
        values = hourly.get("india_aqi") or []
        current_time = data.get("observation_time")
        current_indices = [i for i, timestamp in enumerate(times) if timestamp <= current_time]
        target_index = current_indices[-1] + 6 if current_indices else -1
        if target_index >= 0 and target_index < len(values) and values[target_index] is not None:
            answer = (
                f"The provider's hourly grid estimate is {round(float(values[target_index]))} India AQI "
                f"at {times[target_index]}. This is a provider forecast estimate, not an AirAware ML prediction."
            )
        else:
            answer = "A six-hour provider outlook is not available from the current response."
    elif "aqi" in question or "air quality" in question:
        if data.get("aqi") is None:
            answer = "Current India AQI is unavailable because the provider returned insufficient pollutant coverage."
        else:
            category = category_for_aqi(data["aqi"])
            answer = f"Current India AQI is {round(data['aqi'])} ({category['category']}) for the selected location."
    else:
        answer = (
            "I can summarize current AQI, PM2.5, and the available six-hour provider outlook. "
            "Comparisons and source-attribution questions are not supported by the available data."
        )
    return {
        "answer": answer,
        "source": data.get("source"),
        "observation_time": data.get("observation_time"),
        "provider_status": data.get("provider_status"),
        "data_grounded": True,
        "generative_ai": False,
    }


def _selected_health_groups(raw_groups: str) -> list[str]:
    groups = list(dict.fromkeys(group.strip() for group in raw_groups.split(",") if group.strip()))
    invalid = sorted(set(groups) - HEALTH_GROUP_LABELS.keys())
    if invalid:
        raise HTTPException(status_code=422, detail=f"Unsupported health group(s): {', '.join(invalid)}")
    return groups or ["general"]


def _make_health_recommendation(
    recommendation_id: str,
    group_id: str,
    title: str,
    text: str,
    reason: str,
    condition: str,
    priority: str,
) -> dict:
    return {
        "id": recommendation_id,
        "group_id": group_id,
        "group": HEALTH_GROUP_LABELS.get(group_id, "General public"),
        "title": title,
        "text": text,
        "reason": reason,
        "condition": condition,
        "priority": priority,
    }


def _build_health_recommendations(
    aqi: Optional[float],
    pollutants: dict,
    weather: dict,
    forecasts: dict[int, Optional[float]],
    groups: list[str],
    location_name: str,
) -> list[dict]:
    category = category_for_aqi(aqi)
    if aqi is None:
        priority = "low"
        activity_guidance = "Current AQI is unavailable. Check a current local reading or official advisory before making outdoor plans."
    elif aqi <= 50:
        priority = "low"
        activity_guidance = "Usual outdoor activities are generally reasonable under the current India AQI estimate; keep checking for changes."
    elif aqi <= 100:
        priority = "low"
        activity_guidance = "Most people can continue usual activities; unusually sensitive people may reduce prolonged exertion if concerned."
    elif aqi <= 200:
        priority = "moderate"
        activity_guidance = "People sensitive to air pollution may consider reducing prolonged outdoor exertion and recheck local conditions."
    elif aqi <= 300:
        priority = "high"
        activity_guidance = "Reduce prolonged outdoor exertion and consider moving strenuous activity indoors."
    elif aqi <= 400:
        priority = "high"
        activity_guidance = "Avoid prolonged outdoor exposure where possible and follow official local public-health advisories."
    else:
        priority = "high"
        activity_guidance = "Minimize outdoor exposure and follow official local public-health advisories."

    condition = "Current India AQI unavailable" if aqi is None else f"Current India AQI {round(aqi)} · {category['category']}"
    reason = (
        f"Current AQI data for {location_name} is unavailable."
        if aqi is None
        else f"Based on the CPCB-method India AQI estimate of {round(aqi)} ({category['category']}) for {location_name}."
    )
    recommendations = []
    group_guidance = {
        "general": ("Outdoor activity", activity_guidance),
        "children": (
            "Children",
            "Children can be more affected by poor air quality. "
            + ("Usual activity is generally reasonable under this AQI; continue checking local updates."
               if aqi is not None and aqi <= 50
               else "Consider shorter or less strenuous outdoor activity when air quality worsens."),
        ),
        "older_adults": (
            "Older adults",
            "Consider reducing prolonged outdoor exertion when the current AQI is elevated and follow local advisories."
            if aqi is None or aqi > 50
            else "Usual activity is generally reasonable under this AQI; continue checking local updates.",
        ),
        "respiratory_sensitivities": (
            "Respiratory sensitivities",
            "People with respiratory sensitivities may consider reducing prolonged outdoor exertion when AQI is elevated."
            if aqi is None or aqi > 50
            else "Continue checking local updates and follow any personal care advice from a qualified professional.",
        ),
        "outdoor_workers": (
            "Outdoor work",
            "When AQI is elevated, consider sheltered breaks and check updated readings and official workplace guidance."
            if aqi is None or aqi > 100
            else "Check updated readings during the workday and follow applicable workplace guidance.",
        ),
    }

    for group_id in groups:
        if group_id == "fitness_outdoors":
            available_forecasts = [
                (hours, value) for hours, value in forecasts.items() if value is not None
            ]
            weather_context = []
            if weather.get("temperature") is not None:
                weather_context.append(f"{weather['temperature']:.1f}°C")
            if weather.get("humidity") is not None:
                weather_context.append(f"{weather['humidity']:.0f}% humidity")
            if weather.get("wind_speed") is not None:
                weather_context.append(f"{weather['wind_speed']:.1f} km/h wind")
            if available_forecasts:
                lowest_hours, lowest_aqi = min(available_forecasts, key=lambda row: row[1])
                text = (
                    f"The available model forecasts its lowest AQI ({round(lowest_aqi)}) "
                    f"in {lowest_hours} hours. Consider checking conditions again before strenuous activity."
                )
            else:
                text = activity_guidance
            if weather_context:
                text += f" Current weather context: {', '.join(weather_context)}."
            recommendations.append(_make_health_recommendation(
                f"{category['risk']}-fitness-outdoors",
                group_id,
                "Fitness and outdoor activities",
                text,
                reason,
                condition,
                priority,
            ))
            continue

        title, text = group_guidance[group_id]
        recommendations.append(_make_health_recommendation(
            f"{category['risk']}-{group_id}",
            group_id,
            title,
            text,
            reason,
            condition,
            priority,
        ))

    if aqi is not None and aqi > 100:
        recommendations.append(_make_health_recommendation(
            f"{category['risk']}-indoor-precautions",
            "general",
            "Indoor activity and exposure",
            "Consider indoor alternatives for strenuous activity. If indoor air is also affected, follow local public-health guidance.",
            reason,
            condition,
            priority,
        ))

    current_rank = HEALTH_RISK_RANK[category["risk"]]
    worsening = [
        (hours, value, category_for_aqi(value))
        for hours, value in forecasts.items()
        if aqi is not None
        and value is not None
        and HEALTH_RISK_RANK[category_for_aqi(value)["risk"]] > current_rank
    ]
    if worsening:
        hours, value, future_category = max(
            worsening,
            key=lambda row: (HEALTH_RISK_RANK[row[2]["risk"]], -row[0]),
        )
        recommendations.append(_make_health_recommendation(
            f"forecast-worsening-{hours}-{future_category['risk']}",
            "general",
            "Upcoming pollution increase",
            f"The available {hours}-hour model forecast reaches India AQI {round(value)} ({future_category['category']}). "
            "Consider planning strenuous outdoor activity before the increase and recheck conditions.",
            f"The forecast category is higher than the current category in {location_name}.",
            f"{hours}-hour model forecast · India AQI {round(value)}",
            "high" if future_category["risk"] in {"high", "very-high", "hazardous"} else "moderate",
        ))

    for pollutant, label, value_key, period, unit in HEALTH_POLLUTANT_AVERAGES:
        concentration = pollutants.get(value_key)
        subindex = india_aqi_subindex(concentration, pollutant)
        if subindex is None or subindex <= 100:
            continue
        priority = "high" if subindex > 200 else "moderate"
        recommendations.append(_make_health_recommendation(
            f"elevated-{pollutant}-{period.split('-')[0]}h",
            "general",
            f"Elevated {label} level",
            f"The available {period} {label} average has a CPCB-method India AQI sub-index of {subindex}. "
            "Reduce prolonged outdoor exertion and recheck local conditions.",
            f"Provider-derived {period} {label} average is {concentration:.1f} {unit} at {location_name}.",
            f"{label} {period} average {concentration:.1f} {unit} · India AQI sub-index {subindex}",
            priority,
        ))
    priority_order = {"high": 0, "moderate": 1, "low": 2}
    return sorted(recommendations, key=lambda item: priority_order[item["priority"]])


def _build_health_alerts(
    aqi: Optional[float],
    pollutants: dict,
    forecasts: dict[int, Optional[float]],
    location_name: str,
) -> list[dict]:
    alerts_by_id = {}

    def add_alert(alert_id: str, title: str, message: str, priority: str, condition: str) -> None:
        alerts_by_id.setdefault(alert_id, {
            "id": alert_id,
            "title": title,
            "message": message,
            "priority": priority,
            "condition": condition,
            "location": location_name,
        })

    current_category = category_for_aqi(aqi)
    current_rank = HEALTH_RISK_RANK[current_category["risk"]]
    for hours, value in forecasts.items():
        if value is None:
            continue
        predicted_category = category_for_aqi(value)
        if value > 100:
            add_alert(
                f"predicted-unhealthy-{hours}h",
                "Elevated India AQI forecast",
                f"The available {hours}-hour model forecast is India AQI {round(value)} ({predicted_category['category']}) for {location_name}.",
                "high" if predicted_category["risk"] in {"high", "very-high", "hazardous"} else "moderate",
                f"{hours}-hour model forecast",
            )
        if aqi is not None and HEALTH_RISK_RANK[predicted_category["risk"]] > current_rank:
            add_alert(
                f"rising-pollution-{hours}h-{predicted_category['risk']}",
                "Rising pollution forecast",
                f"The {hours}-hour model forecast shows a higher AQI category than the current reading in {location_name}.",
                "high" if predicted_category["risk"] in {"high", "very-high", "hazardous"} else "moderate",
                f"Current {current_category['category']} → {hours}-hour {predicted_category['category']}",
            )
    for pollutant, label, value_key, period, unit in HEALTH_POLLUTANT_AVERAGES:
        concentration = pollutants.get(value_key)
        subindex = india_aqi_subindex(concentration, pollutant)
        if subindex is None or subindex <= 100:
            continue
        add_alert(
            f"high-{pollutant}-{period.split('-')[0]}h",
            f"Elevated {label}",
            f"The provider-derived {period} {label} average is {concentration:.1f} {unit} "
            f"(CPCB-method India AQI sub-index {subindex}) in {location_name}.",
            "high" if subindex > 200 else "moderate",
            f"{period} {label} average above India AQI sub-index 100",
        )
    improving = [
        (hours, value, category_for_aqi(value))
        for hours, value in forecasts.items()
        if aqi is not None
        and value is not None
        and HEALTH_RISK_RANK[category_for_aqi(value)["risk"]] < current_rank
    ]
    if improving:
        hours, value, predicted_category = min(improving, key=lambda row: row[0])
        add_alert(
            "improving-air-quality",
            "Air quality may improve",
            f"The available {hours}-hour model forecast is India AQI {round(value)} ({predicted_category['category']}) for {location_name}. Recheck conditions before changing plans.",
            "low",
            f"Forecast horizon: {hours} hours",
        )
    priority_order = {"high": 0, "moderate": 1, "low": 2}
    return sorted(alerts_by_id.values(), key=lambda alert: (priority_order[alert["priority"]], alert["id"]))


def _build_health_insights(params: HealthInsightQuery) -> dict:
    numeric_values = [params.aqi, *params.pollutants.values(), *params.weather.values(), *params.forecasts.values()]
    if any(value is not None and not math.isfinite(value) for value in numeric_values):
        raise HTTPException(status_code=422, detail="Health insight measurements must be finite numbers.")

    groups = _selected_health_groups(params.groups)
    category = category_for_aqi(params.aqi)
    forecasts = params.forecasts
    recommendations = _build_health_recommendations(
        params.aqi,
        params.pollutants,
        params.weather,
        forecasts,
        groups,
        params.location_name,
    )
    alerts = _build_health_alerts(
        params.aqi,
        params.pollutants,
        forecasts,
        params.location_name,
    )
    return {
        "aqi": params.aqi,
        "aqi_standard": INDIA_AQI_STANDARD,
        "aqi_standard_note": (
            "CPCB-method India AQI from available PM2.5, PM10, NO2, O3 and CO averages; "
            "other CPCB pollutants are not included when unavailable. Not an official CPCB station reading."
        ),
        **category,
        "risk_level": category["risk"],
        "location": params.location_name,
        "source": params.data_source,
        "observation_time": params.observation_time,
        "weather": params.weather,
        "pollutants": params.pollutants,
        "forecasts": [
            {"hours": hours, "aqi": value, "status": "available" if value is not None else "unavailable"}
            for hours, value in forecasts.items()
        ],
        "groups": groups,
        "recommendations": recommendations,
        "alerts": alerts,
        "alert": alerts[0] if alerts else None,
        "disclaimer": "General environmental awareness only; not a medical diagnosis or substitute for professional advice.",
    }


@app.get("/health-insights/forecast")
@app.get("/api/health-insights/forecast")
async def health_insights_forecast(
    station_id: str = Query(default="delhi", min_length=1, max_length=100),
    lat: Optional[float] = Query(default=None, ge=-90, le=90),
    lon: Optional[float] = Query(default=None, ge=-180, le=180),
) -> dict:
    return await forecast(station_id, lat, lon)


@app.get("/health-insights")
@app.get("/api/health-insights")
def health_insights(params: HealthInsightQuery = Depends()) -> dict:
    return _build_health_insights(params)


@app.get("/health-insights/recommendations")
@app.get("/api/health-insights/recommendations")
def health_insight_recommendations(params: HealthInsightQuery = Depends()) -> dict:
    insights = _build_health_insights(params)
    return {
        "recommendations": insights["recommendations"],
        "groups": insights["groups"],
        "location": insights["location"],
        "aqi_standard": insights["aqi_standard"],
        "source": insights["source"],
        "observation_time": insights["observation_time"],
        "disclaimer": insights["disclaimer"],
    }


@app.get("/health-insights/alerts")
@app.get("/api/health-insights/alerts")
def health_insight_alerts(params: HealthInsightQuery = Depends()) -> dict:
    insights = _build_health_insights(params)
    return {
        "alerts": insights["alerts"],
        "location": insights["location"],
        "aqi_standard": insights["aqi_standard"],
        "source": insights["source"],
    }


@app.post("/health-insights/save")
@app.post("/api/health-insights/save")
def save_health_recommendation(
    payload: SaveHealthRecommendationRequest,
    response: Response,
    user: dict = Depends(get_user_from_token),
) -> dict:
    collection = require_mongodb_collection("saved_recommendations")
    user_id = str(user["_id"])
    now = datetime.now(timezone.utc)
    try:
        result = collection.update_one(
            {"user_id": user_id, "id": payload.id},
            {
                "$set": {
                    **payload.model_dump(exclude={"id"}),
                    "updated_at": now,
                },
                "$setOnInsert": {
                    "user_id": user_id,
                    "id": payload.id,
                    "created_at": now,
                },
            },
            upsert=True,
        )
    except PyMongoError as error:
        logger.error("MongoDB recommendation save failed (%s).", type(error).__name__)
        raise HTTPException(
            status_code=503,
            detail="MongoDB could not save this recommendation. No temporary copy was created.",
        ) from error

    try:
        saved = collection.find_one({"user_id": user_id, "id": payload.id})
    except PyMongoError as error:
        logger.error("MongoDB recommendation confirmation failed (%s).", type(error).__name__)
        raise HTTPException(
            status_code=503,
            detail="MongoDB could not confirm the saved recommendation. Retry to check its status.",
        ) from error
    if saved is None:
        raise HTTPException(status_code=503, detail="MongoDB did not confirm the saved recommendation.")
    response.status_code = 201 if result.upserted_id is not None else 200
    return {"recommendation": serialize_saved_recommendation(saved), "storage": "mongodb"}


@app.get("/health-insights/saved")
@app.get("/api/health-insights/saved")
def saved_health_recommendations(user: dict = Depends(get_user_from_token)) -> dict:
    collection = require_mongodb_collection("saved_recommendations")
    user_id = str(user["_id"])
    try:
        migrate_legacy_saved_recommendations(collection, user)
        saved = list(collection.find({"user_id": user_id}).sort("created_at", -1))
    except PyMongoError as error:
        logger.error("MongoDB recommendation fetch failed (%s).", type(error).__name__)
        raise HTTPException(
            status_code=503,
            detail="Saved recommendations could not be loaded from MongoDB. Retry when the database is available.",
        ) from error
    return {
        "recommendations": [serialize_saved_recommendation(item) for item in saved],
        "storage": "mongodb",
    }


@app.delete("/health-insights/saved/{recommendation_id}")
@app.delete("/api/health-insights/saved/{recommendation_id}")
def delete_saved_health_recommendation(
    recommendation_id: str,
    user: dict = Depends(get_user_from_token),
) -> dict:
    if not recommendation_id or len(recommendation_id) > 128:
        raise HTTPException(status_code=422, detail="Invalid saved recommendation identifier.")
    collection = require_mongodb_collection("saved_recommendations")
    user_id = str(user["_id"])
    try:
        result = collection.delete_one(
            {"user_id": user_id, "id": recommendation_id},
        )
        legacy_result = db.users.update_one(
            {"_id": user_id},
            {"$pull": {"saved_health_recommendations": {"id": recommendation_id}}},
        )
    except PyMongoError as error:
        logger.error("MongoDB recommendation removal failed (%s).", type(error).__name__)
        raise HTTPException(
            status_code=503,
            detail="Saved recommendation could not be removed from MongoDB.",
        ) from error
    if not result.deleted_count and not legacy_result.modified_count:
        raise HTTPException(status_code=404, detail="Saved recommendation not found.")
    return {"status": "removed", "storage": "mongodb"}


@app.post("/auth/register")
async def register(payload: RegisterRequest) -> dict:
    if not payload.terms_accepted:
        raise HTTPException(status_code=422, detail="Terms and privacy consent is required")
    email = str(payload.email).lower()
    existing = db.users.find_one({"email": email}) if db is not None else users_memory.get(email)
    if existing:
        raise HTTPException(status_code=409, detail="An account with this email already exists")
    user_id = str(uuid.uuid4())
    user = {
        "_id": user_id,
        "name": payload.full_name,
        "email": email,
        "password_hash": bcrypt.hashpw(payload.password.encode(), bcrypt.gensalt()).decode(),
        "preferred_location": None,
        "notification_preferences": {},
        "health_groups": ["general"],
        "created_at": datetime.now(timezone.utc),
    }
    if db is not None:
        db.users.insert_one(user)
    else:
        users_memory[user_id] = user
        users_memory[email] = user
    return {"token": create_token(user_id), "user": public_user(user)}


@app.post("/auth/login")
async def login(payload: LoginRequest) -> dict:
    email = str(payload.email).lower()
    if db is not None:
        user = db.users.find_one({"email": email})
    else:
        user = users_memory.get(email)
    if not user or not bcrypt.checkpw(payload.password.encode(), user["password_hash"].encode()):
        raise HTTPException(status_code=401, detail="Incorrect email or password")
    return {"token": create_token(str(user["_id"])), "user": public_user(user)}


@app.get("/auth/me")
@app.get("/api/auth/me")
def auth_me(user: dict = Depends(get_user_from_token)) -> dict:
    return public_user(user)


@app.post("/auth/logout")
@app.post("/api/auth/logout")
def logout() -> dict:
    return {"status": "logged_out"}


@app.post("/auth/forgot-password")
@app.post("/api/auth/forgot-password")
def forgot_password(payload: dict) -> dict:
    return {"status": "accepted", "message": "If the account exists, password reset instructions may be sent."}


@app.get("/users/profile")
@app.get("/api/users/profile")
def profile(user: dict = Depends(get_user_from_token)) -> dict:
    return public_user(user)


@app.put("/users/profile")
@app.put("/api/users/profile")
def update_profile(payload: ProfileRequest, user: dict = Depends(get_user_from_token)) -> dict:
    update = {key: value for key, value in payload.model_dump(exclude_unset=True).items() if value is not None}
    if "health_groups" in update:
        invalid_groups = sorted(set(update["health_groups"]) - HEALTH_GROUP_LABELS.keys())
        if invalid_groups:
            raise HTTPException(
                status_code=422,
                detail=f"Unsupported health group(s): {', '.join(invalid_groups)}",
            )
        update["health_groups"] = list(dict.fromkeys(update["health_groups"])) or ["general"]
    if db is not None:
        db.users.update_one({"_id": str(user["_id"])}, {"$set": update})
        user = db.users.find_one({"_id": str(user["_id"])})
    else:
        if "name" in update:
            user["name"] = update["name"]
        if "preferred_location" in update:
            user["preferred_location"] = update["preferred_location"]
        if "notification_preferences" in update:
            user["notification_preferences"] = update["notification_preferences"]
        if "health_groups" in update:
            user["health_groups"] = update["health_groups"]
    return public_user(user)


@app.get("/users/saved-locations")
@app.get("/api/users/saved-locations")
def saved_locations(user: dict = Depends(get_user_from_token)) -> dict:
    collection = get_collection("saved_locations")
    if collection is not None:
        rows = list(collection.find({"user_id": str(user["_id"])}, {"_id": 0}))
    else:
        rows = []
    return {"locations": rows}


@app.post("/users/saved-locations")
@app.post("/api/users/saved-locations")
def add_saved_location(payload: SavedLocationRequest, user: dict = Depends(get_user_from_token)) -> dict:
    row = {"id": str(uuid.uuid4()), "user_id": str(user["_id"]), **payload.dict()}
    collection = get_collection("saved_locations")
    if collection is not None:
        collection.insert_one(row)
    return row


@app.post("/api/reports")
@app.post("/reports")
async def create_report(request: Request, payload: ReportRequest) -> dict:
    forwarded = request.headers.get("x-forwarded-for", request.client.host if request.client else "unknown")
    now = datetime.now(timezone.utc)
    spam_key = f"{forwarded}:{payload.description.lower()}"
    recent = [row for row in reports_memory if row.get("_spam_key") == spam_key and now - row["_created"] < timedelta(minutes=10)]
    if len(recent) >= 3:
        raise HTTPException(status_code=429, detail="Too many similar reports. Please wait before submitting again.")
    row = {
        "_id": str(uuid.uuid4()),
        "category": payload.category,
        "location": payload.location,
        "description": payload.description,
        "latitude": payload.latitude,
        "longitude": payload.longitude,
        "created_at": now,
        "_spam_key": spam_key,
        "_created": now,
        "status": "Submitted",
    }
    public = {key: value.isoformat() if isinstance(value, datetime) else value for key, value in row.items() if not key.startswith("_")}
    public["id"] = row["_id"]
    collection = get_collection("reports")
    if collection is not None:
        stored = public.copy()
        stored["created_at"] = now
        collection.insert_one(stored)
    reports_memory.append(row)
    return public


def serialize_public_report(row: dict) -> dict:
    allowed_fields = {"category", "location", "description", "latitude", "longitude", "created_at", "status"}
    public = {
        key: value.isoformat() if isinstance(value, datetime) else value
        for key, value in row.items()
        if key in allowed_fields
    }
    report_id = row.get("id") or row.get("_id")
    if report_id is not None:
        public["id"] = str(report_id)
    return public


@app.get("/api/reports")
@app.get("/reports")
def list_reports() -> dict:
    collection = get_collection("reports")
    if collection is not None:
        rows = list(collection.find({}).sort("created_at", -1).limit(50))
    else:
        rows = sorted(reports_memory, key=lambda row: row.get("created_at", ""), reverse=True)[:50]
    return {"reports": [serialize_public_report(row) for row in rows]}


def decode_polyline6(encoded: str) -> list[list[float]]:
    index = latitude = longitude = 0
    coordinates = []
    scale = 1_000_000

    while index < len(encoded):
        deltas = []
        for _ in range(2):
            result = shift = 0
            while True:
                if index >= len(encoded):
                    raise ValueError("Incomplete Valhalla route geometry.")
                byte = ord(encoded[index]) - 63
                index += 1
                if byte < 0:
                    raise ValueError("Invalid Valhalla route geometry.")
                result |= (byte & 0x1F) << shift
                shift += 5
                if byte < 0x20:
                    break
            deltas.append(~(result >> 1) if result & 1 else result >> 1)

        latitude += deltas[0]
        longitude += deltas[1]
        coordinates.append([latitude / scale, longitude / scale])

    if not coordinates:
        raise ValueError("Valhalla returned empty route geometry.")
    return coordinates


@app.get("/api/routes/compare")
@app.get("/routes/compare")
async def routes_compare(
    origin: Optional[str] = None,
    destination: str = Query(min_length=2, max_length=200),
    origin_lat: Optional[float] = Query(default=None, ge=-90, le=90),
    origin_lon: Optional[float] = Query(default=None, ge=-180, le=180),
    mode: str = "driving",
) -> dict:
    if mode not in {"driving", "cycling", "walking"}:
        raise HTTPException(status_code=422, detail="Travel mode must be driving, cycling, or walking.")
    if (origin_lat is None) != (origin_lon is None):
        raise HTTPException(status_code=422, detail="Both origin_lat and origin_lon are required.")

    async def geocode(query: str):
        try:
            async with httpx.AsyncClient(timeout=8.0) as client:
                response = await client.get(
                    "https://nominatim.openstreetmap.org/search",
                    params={"q": query, "format": "json", "limit": 1},
                    headers={"User-Agent": "AirAwareAI/2.0"},
                )
                response.raise_for_status()
            rows = response.json()
            return rows[0] if rows else None
        except httpx.HTTPError:
            return None

    if origin_lat is not None:
        start = {"lat": str(origin_lat), "lon": str(origin_lon), "display_name": origin or "Current location"}
    elif origin:
        start = await geocode(origin)
    else:
        raise HTTPException(status_code=422, detail="Provide an origin location or current-location coordinates.")
    end = await geocode(destination)
    if not start or not end:
        return {
            "routes": [],
            "message": "The route could not be geocoded. Check both location names.",
            "pollution_coverage": "Unavailable",
        }
    if mode == "driving":
        try:
            async with httpx.AsyncClient(timeout=10.0) as client:
                response = await client.get(
                    "https://router.project-osrm.org/route/v1/driving/"
                    f"{start['lon']},{start['lat']};{end['lon']},{end['lat']}",
                    params={"alternatives": "true", "steps": "false", "overview": "full", "geometries": "geojson"},
                )
                response.raise_for_status()
        except httpx.HTTPError:
            return {"routes": [], "message": "Routing service unavailable.", "pollution_coverage": "Unavailable"}
        raw_routes = [
            {
                "distance_m": route["distance"],
                "duration_s": route["duration"],
                "coordinates": [
                    [float(point[1]), float(point[0])]
                    for point in route.get("geometry", {}).get("coordinates", [])
                ],
            }
            for route in response.json().get("routes", [])
        ]
    else:
        costing = {"cycling": "bicycle", "walking": "pedestrian"}[mode]
        try:
            async with httpx.AsyncClient(timeout=15.0) as client:
                response = await client.post(
                    "https://valhalla1.openstreetmap.de/route",
                    json={
                        "locations": [
                            {"lat": float(start["lat"]), "lon": float(start["lon"])},
                            {"lat": float(end["lat"]), "lon": float(end["lon"])},
                        ],
                        "costing": costing,
                        "units": "kilometers",
                    },
                )
                response.raise_for_status()
            trip = response.json().get("trip", {})
            legs = trip.get("legs", [])
            if not legs:
                return {
                    "routes": [],
                    "message": f"No {mode} route was found between those locations.",
                    "pollution_coverage": "Unavailable",
                }
            summary = legs[0]["summary"]
            raw_routes = [{
                "distance_m": float(summary["length"]) * 1000,
                "duration_s": float(summary["time"]),
                "coordinates": decode_polyline6(legs[0]["shape"]),
            }]
        except httpx.HTTPError:
            return {"routes": [], "message": f"{mode.title()} routing service unavailable. Please try again.", "pollution_coverage": "Unavailable"}
        except (KeyError, TypeError, ValueError) as error:
            raise HTTPException(status_code=502, detail="The walking and cycling routing service returned an invalid route.") from error

    routes = []
    for index, route in enumerate(raw_routes):
        coordinates = route["coordinates"]
        if coordinates:
            sample_indices = sorted({0, len(coordinates) // 2, len(coordinates) - 1})
            selected_points = [coordinates[position] for position in sample_indices]
            samples = await asyncio.gather(*(
                fetch_open_meteo(float(point[0]), float(point[1]))
                for point in selected_points
            ))
        else:
            samples = []
        readings = [
            {
                "latitude": float(point[0]),
                "longitude": float(point[1]),
                "aqi": sample.get("aqi"),
                "aqi_standard": sample.get("aqi_standard"),
                "observation_time": sample.get("observation_time"),
                "source": sample.get("source"),
            }
            for point, sample in zip(selected_points if coordinates else [], samples)
        ]
        valid_readings = [reading["aqi"] for reading in readings if reading["aqi"] is not None]
        coverage_complete = bool(readings) and len(valid_readings) == len(readings)
        exposure = round(sum(valid_readings) / len(valid_readings), 1) if coverage_complete else None
        routes.append({
            "id": index + 1,
            "distance_km": round(route["distance_m"] / 1000, 1),
            "duration_minutes": round(route["duration_s"] / 60),
            "geometry": coordinates,
            "pollution_exposure": exposure,
            "exposure_category": category_for_aqi(exposure)["category"] if exposure is not None else "Not available",
            "pollution_coverage": f"{len(valid_readings)}/{len(readings)} Open-Meteo grid samples",
            "coverage_complete": coverage_complete,
            "pollution_source": "Open-Meteo modeled grid estimate · CPCB-method India AQI",
            "pollution_samples": readings,
        })
    comparable = len(routes) > 1 and all(route["coverage_complete"] for route in routes)
    lower_route_id = min(routes, key=lambda route: route["pollution_exposure"])["id"] if comparable else None
    return {
        "routes": routes,
        "pollution_coverage": "Sufficient for relative estimate" if comparable else "Limited or incomplete; no healthier route comparison",
        "lower_exposure_route_id": lower_route_id,
        "aqi_standard": INDIA_AQI_STANDARD,
        "disclaimer": "Exposure values are sampled CPCB-method India AQI estimates from Open-Meteo grids, not official CPCB station measurements or a medical-safety assessment.",
    }
