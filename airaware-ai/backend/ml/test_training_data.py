import tempfile
import unittest
from pathlib import Path

import httpx
import numpy as np
import pandas as pd

from backend.ml.collect_openaq_training_data import (
    PM25_BREAKPOINTS,
    aqi_subindex,
    derive_us_aqi,
    nowcast,
    request_json,
    to_micrograms,
)
from backend.ml.india_aqi import (
    INDIA_AQI_STANDARD,
    derive_india_aqi_series,
    india_aqi_subindex,
)
from backend.ml.train_models import create_samples, train


class TrainingDataTests(unittest.TestCase):
    def test_microgram_conversion_normalizes_gas_units(self):
        self.assertAlmostEqual(to_micrograms(1, "ppm", "co"), 1145.6, places=1)
        self.assertEqual(to_micrograms(1, "mg/m³", "pm2_5"), 1000)
        with self.assertRaisesRegex(ValueError, "Unsupported OpenAQ unit"):
            to_micrograms(1, "ppm", "pm2_5")

    def test_nowcast_requires_a_complete_contiguous_window(self):
        values = pd.Series([10.0] * 11 + [np.nan] + [10.0] * 12)
        result = nowcast(values)
        self.assertTrue(np.isnan(result.iloc[11]))
        self.assertEqual(result.iloc[-1], 10.0)

    def test_us_aqi_uses_current_pm25_breakpoints(self):
        self.assertEqual(aqi_subindex(35.4, PM25_BREAKPOINTS), 100)

    def test_india_aqi_uses_cpcb_pollutant_breakpoints(self):
        self.assertEqual(india_aqi_subindex(30, "pm2_5"), 50)
        self.assertEqual(india_aqi_subindex(31, "pm2_5"), 51)
        self.assertEqual(india_aqi_subindex(60, "pm2_5"), 100)
        self.assertEqual(india_aqi_subindex(61, "pm2_5"), 101)
        self.assertEqual(india_aqi_subindex(1.09, "co"), 50)
        self.assertEqual(india_aqi_subindex(1.1, "co"), 51)

    def test_india_aqi_requires_rolling_window_coverage_and_particles(self):
        pollutants = {
            "pm2_5": [30.0] * 24,
            "pm10": [50.0] * 24,
            "no2": [40.0] * 24,
            "o3": [50.0] * 24,
            "co": [1000.0] * 24,
        }
        aqi, details = derive_india_aqi_series(pollutants)
        self.assertIsNone(aqi[22])
        self.assertEqual(aqi[23], 50)
        self.assertEqual(details[23]["available_pollutants"], 5)

        pollutants["pm2_5"] = [30.0] * 15 + [None] * 9
        pollutants["pm10"] = [50.0] * 15 + [None] * 9
        pollutants["no2"] = [40.0] * 15 + [None] * 9
        aqi, _ = derive_india_aqi_series(pollutants)
        self.assertIsNone(aqi[-1])

        pollutants["pm2_5"] = [None] * 24
        pollutants["pm10"] = [None] * 24
        aqi, _ = derive_india_aqi_series(pollutants)
        self.assertTrue(all(value is None for value in aqi))

    def test_derived_aqi_requires_rolling_measurements(self):
        frame = pd.DataFrame(
            {
                "pm2_5": [35.4] * 12,
                "pm10": [10.0] * 12,
                "no2": [0.0] * 12,
                "o3": [0.0] * 12,
                "co": [0.0] * 12,
            }
        )
        aqi = derive_us_aqi(frame)
        self.assertTrue(np.isnan(aqi.iloc[10]))
        self.assertEqual(aqi.iloc[-1], 100)

    def test_forecast_targets_match_exact_future_hours(self):
        timestamps = pd.to_datetime(
            ["2026-01-01T00:00:00Z", "2026-01-01T01:00:00Z", "2026-01-01T03:00:00Z", "2026-01-01T04:00:00Z"],
            utc=True,
        )
        frame = pd.DataFrame(
            {
                "timestamp": timestamps,
                "aqi": [10, 20, 30, 40],
                "pm2_5": [1, 2, 3, 4],
                "pm10": [1, 2, 3, 4],
                "no2": [1, 2, 3, 4],
                "o3": [1, 2, 3, 4],
                "co": [1, 2, 3, 4],
                "temperature": [1, 2, 3, 4],
                "humidity": [1, 2, 3, 4],
                "wind_speed": [1, 2, 3, 4],
                "local_hour": [5, 6, 8, 9],
                "local_day_of_year": [1, 1, 1, 1],
            }
        )
        samples = create_samples(frame, 1)
        self.assertEqual(samples["target"].tolist(), [20, 40])
        self.assertAlmostEqual(samples.iloc[0]["hour_sin"], np.sin(2 * np.pi * 5 / 24))

    def test_training_rejects_demo_data_without_writing_a_model(self):
        with tempfile.TemporaryDirectory() as directory:
            csv_path = Path(directory) / "demo.csv"
            model_path = Path(directory) / "model.joblib"
            pd.DataFrame(
                {
                    "data_type": ["synthetic_demo_not_observed"],
                    "aqi_standard": ["SYNTHETIC_DEMO_PROXY_NOT_OFFICIAL_AQI"],
                }
            ).to_csv(csv_path, index=False)
            with self.assertRaisesRegex(ValueError, "Synthetic/demo"):
                train(csv_path, model_path)
            self.assertFalse(model_path.exists())

    def test_training_rejects_a_mismatched_aqi_standard(self):
        with tempfile.TemporaryDirectory() as directory:
            csv_path = Path(directory) / "wrong-standard.csv"
            pd.DataFrame({"aqi_standard": ["U.S. AQI"]}).to_csv(csv_path, index=False)
            with self.assertRaisesRegex(ValueError, "must explicitly use India AQI"):
                train(csv_path, Path(directory) / "model.joblib", INDIA_AQI_STANDARD)

    def test_collector_reports_invalid_openaq_key_without_exposing_it(self):
        class UnauthorizedClient:
            def get(self, url, params):
                return httpx.Response(401, request=httpx.Request("GET", url))

        with self.assertRaisesRegex(RuntimeError, "Update it in the local .env"):
            request_json(UnauthorizedClient(), "https://api.openaq.org/v3/locations", {})


if __name__ == "__main__":
    unittest.main()
