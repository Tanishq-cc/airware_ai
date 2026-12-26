import math
from collections.abc import Mapping, Sequence


INDIA_AQI_STANDARD = "India AQI"
INDIA_AQI_SOURCE = (
    "India AQI calculated with CPCB pollutant breakpoints and averaging periods "
    "from available provider estimates for PM2.5, PM10, NO2, O3 and CO"
)

BREAKPOINTS = {
    "pm2_5": ((0, 30, 0, 50), (31, 60, 51, 100), (61, 90, 101, 200),
              (91, 120, 201, 300), (121, 250, 301, 400), (251, 500, 401, 500)),
    "pm10": ((0, 50, 0, 50), (51, 100, 51, 100), (101, 250, 101, 200),
             (251, 350, 201, 300), (351, 430, 301, 400), (431, 600, 401, 500)),
    "no2": ((0, 40, 0, 50), (41, 80, 51, 100), (81, 180, 101, 200),
            (181, 280, 201, 300), (281, 400, 301, 400), (401, 1000, 401, 500)),
    "o3": ((0, 50, 0, 50), (51, 100, 51, 100), (101, 168, 101, 200),
           (169, 208, 201, 300), (209, 748, 301, 400), (749, 1000, 401, 500)),
    "co": ((0, 1, 0, 50), (1.1, 2, 51, 100), (2.1, 10, 101, 200),
           (10.1, 17, 201, 300), (17.1, 34, 301, 400), (34.1, 50, 401, 500)),
}


def _truncate(value, decimals):
    number = _number(value)
    if number is None:
        return None
    scale = 10**decimals
    return math.floor(number * scale) / scale


def _number(value):
    try:
        result = float(value)
    except (TypeError, ValueError):
        return None
    return result if math.isfinite(result) and result >= 0 else None


def india_aqi_subindex(concentration, pollutant):
    decimals = 1 if pollutant == "co" else 0
    value = _truncate(concentration, decimals)
    breakpoints = BREAKPOINTS.get(pollutant)
    if value is None or not breakpoints:
        return None
    if value > breakpoints[-1][1]:
        return 500
    for low, high, index_low, index_high in breakpoints:
        if low <= value <= high:
            index = (index_high - index_low) * (value - low) / (high - low) + index_low
            return min(500, math.floor(index + 0.5))
    return None


def india_category_for_aqi(aqi):
    value = _number(aqi)
    if value is None:
        return {
            "category": "Not available",
            "guidance": "An India AQI estimate is unavailable until sufficient pollutant averages are available.",
            "risk": "unknown",
        }
    if value <= 50:
        return {
            "category": "Good",
            "guidance": "Air quality is considered good. Continue checking local conditions.",
            "risk": "low",
        }
    if value <= 100:
        return {
            "category": "Satisfactory",
            "guidance": "Most people can continue usual activities; unusually sensitive people may take extra care.",
            "risk": "moderate",
        }
    if value <= 200:
        return {
            "category": "Moderate",
            "guidance": "People who are sensitive to air pollution may consider reducing prolonged outdoor exertion.",
            "risk": "elevated",
        }
    if value <= 300:
        return {
            "category": "Poor",
            "guidance": "Reduce prolonged outdoor exertion and follow local public-health advisories.",
            "risk": "high",
        }
    if value <= 400:
        return {
            "category": "Very Poor",
            "guidance": "Avoid prolonged outdoor exposure where possible and follow official advisories.",
            "risk": "very-high",
        }
    return {
        "category": "Severe",
        "guidance": "Minimize outdoor exposure and follow official public-health advisories.",
        "risk": "hazardous",
    }


def _as_values(value):
    if value is None:
        return []
    if hasattr(value, "tolist"):
        value = value.tolist()
    return list(value) if isinstance(value, Sequence) or hasattr(value, "__iter__") else []


def _rolling_average(values, index, period, minimum):
    if index < period - 1:
        return None
    window = values[index - period + 1:index + 1]
    valid = [value for value in window if value is not None]
    if len(valid) < minimum:
        return None
    return sum(valid) / len(valid)


def india_aqi_from_averages(pm2_5_24h, pm10_24h, no2_24h, o3_8h, co_8h_ug_m3):
    averages = {
        "pm2_5": _number(pm2_5_24h),
        "pm10": _number(pm10_24h),
        "no2": _number(no2_24h),
        "o3": _number(o3_8h),
        "co": None if _number(co_8h_ug_m3) is None else _number(co_8h_ug_m3) / 1000,
    }
    subindices = {
        pollutant: india_aqi_subindex(value, pollutant)
        for pollutant, value in averages.items()
    }
    available = [value for value in subindices.values() if value is not None]
    has_particulate = subindices["pm2_5"] is not None or subindices["pm10"] is not None
    aqi = max(available) if has_particulate and len(available) >= 3 else None
    return {
        "aqi": aqi,
        "averages": averages,
        "subindices": subindices,
        "available_pollutants": len(available),
    }


def derive_india_aqi_series(measurements: Mapping[str, Sequence]):
    aliases = {
        "pm2_5": ("pm2_5",),
        "pm10": ("pm10",),
        "no2": ("no2", "nitrogen_dioxide"),
        "o3": ("o3", "ozone"),
        "co": ("co", "carbon_monoxide"),
    }
    values = {}
    for pollutant, names in aliases.items():
        raw = next((measurements.get(name) for name in names if measurements.get(name) is not None), [])
        values[pollutant] = [_number(value) for value in _as_values(raw)]
    length = max((len(series) for series in values.values()), default=0)
    for series in values.values():
        series.extend([None] * (length - len(series)))

    aqi_series = []
    details_series = []
    for index in range(length):
        details = india_aqi_from_averages(
            _rolling_average(values["pm2_5"], index, 24, 16),
            _rolling_average(values["pm10"], index, 24, 16),
            _rolling_average(values["no2"], index, 24, 16),
            _rolling_average(values["o3"], index, 8, 6),
            _rolling_average(values["co"], index, 8, 6),
        )
        aqi_series.append(details["aqi"])
        details_series.append(details)
    return aqi_series, details_series


def derive_india_aqi(frame):
    measurements = {
        "pm2_5": frame["pm2_5"],
        "pm10": frame["pm10"],
        "no2": frame["no2"],
        "o3": frame["o3"],
        "co": frame["co"],
    }
    aqi, _ = derive_india_aqi_series(measurements)
    return aqi
