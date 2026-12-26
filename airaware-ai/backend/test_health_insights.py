import unittest
from copy import deepcopy
from datetime import datetime, timedelta
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient

from backend import main


class FakeResult:
    def __init__(self, *, upserted_id=None, modified_count=0, deleted_count=0):
        self.upserted_id = upserted_id
        self.modified_count = modified_count
        self.deleted_count = deleted_count


class FakeCursor(list):
    def sort(self, key, direction):
        return FakeCursor(sorted(self, key=lambda row: row.get(key), reverse=direction < 0))

    def limit(self, count):
        return FakeCursor(self[:count])


class FakeCollection:
    def __init__(self, documents=None):
        self.documents = deepcopy(documents or [])

    def create_index(self, *_args, **_kwargs):
        return None

    def find_one(self, query, *_args, **_kwargs):
        return next((row for row in self.documents if all(row.get(key) == value for key, value in query.items())), None)

    def find(self, query):
        return FakeCursor([
            row for row in self.documents
            if all(row.get(key) == value for key, value in query.items())
        ])

    def insert_one(self, document):
        row = deepcopy(document)
        row.setdefault("_id", f"fake-{len(self.documents) + 1}")
        self.documents.append(row)
        return FakeResult(upserted_id=row["_id"])

    def update_one(self, query, update, upsert=False):
        row = self.find_one(query)
        if row is None:
            if not upsert:
                return FakeResult()
            row = deepcopy(update.get("$setOnInsert", {}))
            row.update(deepcopy(update.get("$set", {})))
            row["_id"] = f"fake-{len(self.documents) + 1}"
            self.documents.append(row)
            return FakeResult(upserted_id=row["_id"])

        modified = 0
        for key, value in update.get("$set", {}).items():
            if row.get(key) != value:
                row[key] = deepcopy(value)
                modified = 1
        if "$pull" in update:
            for key, condition in update["$pull"].items():
                before = row.get(key, [])
                remaining = [item for item in before if not all(item.get(k) == v for k, v in condition.items())]
                if len(remaining) != len(before):
                    row[key] = remaining
                    modified = 1
        return FakeResult(modified_count=modified)

    def delete_one(self, query):
        row = self.find_one(query)
        if row is None:
            return FakeResult()
        self.documents.remove(row)
        return FakeResult(deleted_count=1)


class FakeDatabase:
    def __init__(self, users):
        self.collections = {
            "users": FakeCollection(users),
            "saved_recommendations": FakeCollection(),
        }

    def __getitem__(self, name):
        return self.collections.setdefault(name, FakeCollection())

    def __getattr__(self, name):
        return self[name]


class AuthenticationTests(unittest.TestCase):
    def setUp(self):
        self.previous_db = main.db
        main.db = None
        main.users_memory.clear()
        self.client = TestClient(main.app)

    def tearDown(self):
        main.users_memory.clear()
        main.db = self.previous_db

    def test_register_and_login_round_trip(self):
        registration = self.client.post("/auth/register", json={
            "full_name": "Test User",
            "email": "test@example.com",
            "password": "test-password",
            "terms_accepted": True,
        })
        self.assertEqual(registration.status_code, 200)
        token = registration.json()["token"]
        self.assertTrue(token)

        login = self.client.post("/auth/login", json={
            "email": "test@example.com",
            "password": "test-password",
        })
        self.assertEqual(login.status_code, 200)
        self.assertTrue(login.json()["token"])

        wrong_password = self.client.post("/auth/login", json={
            "email": "test@example.com",
            "password": "wrong-password",
        })
        self.assertEqual(wrong_password.status_code, 401)


class HealthInsightTests(unittest.TestCase):
    def setUp(self):
        self.previous_db = main.db
        self.previous_database_error = main.database_error
        self.previous_users = main.users_memory.copy()
        main.db = None
        main.users_memory.clear()
        self.user_id = "health-insight-test-user"
        self.user = {
            "_id": self.user_id,
            "name": "Health Insight Test",
            "email": "health-insight-test@example.invalid",
            "health_groups": ["children"],
        }
        main.users_memory[self.user_id] = self.user
        self.token = main.create_token(self.user_id)
        self.client = TestClient(main.app)

    def tearDown(self):
        main.users_memory.clear()
        main.users_memory.update(self.previous_users)
        main.db = self.previous_db
        main.database_error = self.previous_database_error

    def test_recommendations_use_current_risk_forecast_and_pollutants(self):
        response = self.client.get(
            "/health-insights/recommendations",
            params={
                "aqi": 110,
                "pm2_5_24h": 70,
                "pm10_24h": 160,
                "no2_24h": 200,
                "forecast_6h": 220,
                "groups": "children,fitness_outdoors",
                "location_name": "New Delhi",
                "temperature": 34,
                "humidity": 60,
                "wind_speed": 5,
            },
        )
        alerts_response = self.client.get(
            "/health-insights/alerts",
            params={
                "aqi": 110,
                "pm2_5_24h": 70,
                "pm10_24h": 160,
                "no2_24h": 200,
                "forecast_6h": 220,
                "groups": "children,fitness_outdoors",
                "location_name": "New Delhi",
                "temperature": 34,
                "humidity": 60,
                "wind_speed": 5,
            },
        )

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["aqi_standard"], "India AQI")
        recommendations = payload["recommendations"]
        self.assertTrue(any(item["title"] == "Upcoming pollution increase" for item in recommendations))
        self.assertTrue(any(item["title"] == "Elevated PM2.5 level" for item in recommendations))
        self.assertTrue(any(item["title"] == "Elevated NO₂ level" for item in recommendations))
        self.assertEqual(alerts_response.status_code, 200)
        self.assertTrue(any(item["title"] == "Elevated NO₂" for item in alerts_response.json()["alerts"]))
        self.assertTrue(any(item["group_id"] == "fitness_outdoors" and "34.0°C" in item["text"] for item in recommendations))

    def test_india_aqi_uses_cpcb_category_boundaries(self):
        self.assertEqual(main.category_for_aqi(50)["category"], "Good")
        self.assertEqual(main.category_for_aqi(51)["category"], "Satisfactory")
        self.assertEqual(main.category_for_aqi(101)["category"], "Moderate")
        self.assertEqual(main.category_for_aqi(201)["category"], "Poor")
        self.assertEqual(main.category_for_aqi(301)["category"], "Very Poor")
        self.assertEqual(main.category_for_aqi(401)["category"], "Severe")

    def test_provider_outlook_targets_future_local_hour_without_claiming_ml_skill(self):
        data = {
            "observation_time": "2026-01-01T10:30",
            "hourly": {
                "time": [
                    "2026-01-01T09:00",
                    "2026-01-01T10:00",
                    "2026-01-01T11:00",
                    "2026-01-01T12:00",
                ],
                "india_aqi": [80, 90, 100, 120],
            },
        }

        outlook = main.provider_aqi_at_horizon(data, 2)

        self.assertEqual(outlook["aqi"], 120.0)
        self.assertEqual(outlook["category"], "Moderate")
        self.assertEqual(outlook["time"], "2026-01-01T12:00")
        self.assertEqual(outlook["source"], "Open-Meteo air-quality forecast")
        self.assertIn("not a station measurement", outlook["note"])
        self.assertIsNone(main.provider_aqi_at_horizon(data, 24))

    def test_provider_hourly_aqi_is_derived_from_pollutants_not_us_aqi(self):
        times = [f"2026-01-01T{hour:02d}:00" for hour in range(24)]
        hourly = {
            "time": times,
            "pm2_5": [30] * 24,
            "pm10": [50] * 24,
            "nitrogen_dioxide": [40] * 24,
            "ozone": [50] * 24,
            "carbon_monoxide": [1000] * 24,
            "us_aqi": [300] * 24,
        }

        aqi_values, details = main._aqi_series_for_hourly(hourly)
        current_aqi, current_details = main._aqi_at_current_time(
            hourly, times[-1], aqi_values, details
        )

        self.assertEqual(current_aqi, 50)
        self.assertEqual(current_details["subindices"]["pm2_5"], 50)

    def test_unknown_aqi_does_not_create_a_forecast_rise_alert(self):
        response = self.client.get(
            "/health-insights",
            params={"forecast_6h": 220, "location_name": "New Delhi"},
        )

        self.assertEqual(response.status_code, 200)
        self.assertFalse(any(
            item["id"].startswith("rising-pollution")
            for item in response.json()["alerts"]
        ))

    def test_saved_recommendations_are_authenticated_idempotent_and_removable(self):
        recommendation = {
            "id": "test-outdoor-guidance",
            "title": "Outdoor activity",
            "group": "Children",
            "text": "Check current readings.",
            "reason": "Current provider AQI is elevated.",
            "condition": "India AQI 110",
            "priority": "moderate",
        }
        self.assertEqual(self.client.get("/health-insights/saved").status_code, 401)
        headers = {"Authorization": f"Bearer {self.token}"}

        first_save = self.client.post("/health-insights/save", json=recommendation, headers=headers)
        second_save = self.client.post("/health-insights/save", json=recommendation, headers=headers)
        saved = self.client.get("/health-insights/saved", headers=headers)

        self.assertEqual(first_save.status_code, 503)
        self.assertEqual(second_save.status_code, 503)
        self.assertIn("MongoDB", first_save.json()["detail"])
        self.assertEqual(saved.status_code, 503)
        self.assertEqual(
            self.user.get("saved_health_recommendations"),
            None,
        )
        self.assertEqual(
            self.client.delete("/health-insights/saved/test-outdoor-guidance", headers=headers).status_code,
            503,
        )

        main.db = FakeDatabase([self.user])
        retried_save = self.client.post("/health-insights/save", json=recommendation, headers=headers)
        self.assertEqual(retried_save.status_code, 201)
        self.assertEqual(
            len(self.client.get("/health-insights/saved", headers=headers).json()["recommendations"]),
            1,
        )

    def test_saved_recommendations_are_persistent_idempotent_and_user_scoped(self):
        second_user = {
            "_id": "another-health-insight-user",
            "name": "Another User",
            "email": "another@example.com",
        }
        main.db = FakeDatabase([self.user, second_user])
        recommendation = {
            "id": "test-outdoor-guidance",
            "title": "Outdoor activity",
            "group": "Children",
            "text": "Check current readings.",
            "reason": "Current provider AQI is elevated.",
            "condition": "India AQI 110",
            "priority": "moderate",
        }
        first_headers = {"Authorization": f"Bearer {self.token}"}
        second_headers = {
            "Authorization": f"Bearer {main.create_token(second_user['_id'])}",
        }

        first_save = self.client.post("/health-insights/save", json=recommendation, headers=first_headers)
        duplicate_save = self.client.post("/health-insights/save", json=recommendation, headers=first_headers)
        other_user_saved = self.client.get("/health-insights/saved", headers=second_headers)
        saved = self.client.get("/health-insights/saved", headers=first_headers)

        self.assertEqual(first_save.status_code, 201)
        self.assertEqual(duplicate_save.status_code, 200)
        self.assertIn("created_at", first_save.json()["recommendation"])
        self.assertIn("updated_at", first_save.json()["recommendation"])
        self.assertEqual(other_user_saved.json()["recommendations"], [])
        self.assertEqual(len(saved.json()["recommendations"]), 1)

        removed = self.client.delete(
            "/health-insights/saved/test-outdoor-guidance",
            headers=first_headers,
        )
        self.assertEqual(removed.status_code, 200)
        self.assertEqual(self.client.get("/health-insights/saved", headers=first_headers).json()["recommendations"], [])
        self.assertEqual(len(self.client.get("/health-insights/saved", headers=second_headers).json()["recommendations"]), 0)

    def test_legacy_embedded_recommendations_migrate_and_can_be_removed(self):
        self.user["saved_health_recommendations"] = [{
            "id": "legacy-recommendation",
            "title": "Legacy",
            "group": "General",
            "text": "Legacy saved guidance.",
            "reason": "Existing saved data.",
            "condition": "AQI 100",
            "priority": "low",
            "saved_at": "2026-01-01T00:00:00+00:00",
        }]
        main.db = FakeDatabase([self.user])
        stored_user = main.db.users.find_one({"_id": self.user_id})
        headers = {"Authorization": f"Bearer {self.token}"}

        saved = self.client.get("/health-insights/saved", headers=headers)
        self.assertEqual(saved.status_code, 200)
        self.assertEqual(len(saved.json()["recommendations"]), 1)
        self.assertEqual(len(stored_user["saved_health_recommendations"]), 1)

        removed = self.client.delete("/health-insights/saved/legacy-recommendation", headers=headers)
        self.assertEqual(removed.status_code, 200)
        self.assertEqual(stored_user["saved_health_recommendations"], [])

    def test_profile_rejects_unknown_health_groups(self):
        response = self.client.put(
            "/users/profile",
            json={"health_groups": ["unknown_group"]},
            headers={"Authorization": f"Bearer {self.token}"},
        )

        self.assertEqual(response.status_code, 422)

    def test_profile_saves_supported_health_groups(self):
        response = self.client.put(
            "/users/profile",
            json={"health_groups": ["children", "outdoor_workers", "children"]},
            headers={"Authorization": f"Bearer {self.token}"},
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["health_groups"], ["children", "outdoor_workers"])

    def test_health_reports_safe_mongodb_configuration_status(self):
        main.database_error = "MongoDB initialization failed (InvalidURI)."

        response = self.client.get("/health")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["database"], "unavailable")
        self.assertEqual(
            response.json()["database_message"],
            "MongoDB initialization failed (InvalidURI).",
        )


class StationFallbackTests(unittest.TestCase):
    def test_rejected_openaq_key_keeps_map_grid_fallback_message(self):
        request = main.httpx.Request("GET", "https://api.openaq.org/v3/locations")
        unauthorized_response = main.httpx.Response(401, request=request)
        openaq_client = AsyncMock()
        openaq_client.get.return_value = unauthorized_response
        client_context = AsyncMock()
        client_context.__aenter__.return_value = openaq_client
        client_context.__aexit__.return_value = False

        with (
            patch.object(main, "OPENAQ_API_KEY", "invalid-test-key"),
            patch.object(main, "get_collection", return_value=None),
            patch.object(main.httpx, "AsyncClient", return_value=client_context),
            patch.object(main, "add_grid_aqi_estimates", new=AsyncMock(return_value=False)),
        ):
            response = TestClient(main.app).get(
                "/air/stations",
                params={"lat": 19.076, "lon": 72.8777},
            )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["provider_status"], "unavailable")
        self.assertIn("Open-Meteo grid estimate", response.json()["message"])
        self.assertNotIn("saved station data only", response.json()["message"])


class NearbyPlaceTests(unittest.TestCase):
    def test_nearby_places_receive_openmeteo_grid_estimates(self):
        request = main.httpx.Request("GET", "https://overpass-api.de/api/interpreter")
        osm_response = main.httpx.Response(
            200,
            request=request,
            json={
                "elements": [
                    {"type": "node", "id": 1, "lat": 28.6139, "lon": 77.209, "tags": {"name": "New Delhi", "place": "city"}},
                    {"type": "node", "id": 2, "lat": 28.5355, "lon": 77.391, "tags": {"name": "Noida", "place": "city"}},
                    {"type": "way", "id": 3, "center": {"lat": 28.65, "lon": 77.15}, "tags": {"name": "West Delhi", "place": "suburb"}},
                    {"type": "node", "id": 4, "lat": 29.5, "lon": 77.2, "tags": {"name": "Far city", "place": "city"}},
                ],
            },
        )
        openstreetmap_client = AsyncMock()
        openstreetmap_client.get.return_value = osm_response
        client_context = AsyncMock()
        client_context.__aenter__.return_value = openstreetmap_client
        client_context.__aexit__.return_value = False

        async def add_estimates(places):
            for place in places:
                place.update(
                    grid_aqi=95,
                    grid_aqi_category="Satisfactory",
                    grid_aqi_time="2026-12-25T12:00",
                )
            return True

        main.nearby_place_cache.clear()
        with (
            patch.object(main.httpx, "AsyncClient", return_value=client_context),
            patch.object(main, "add_grid_aqi_estimates", new=AsyncMock(side_effect=add_estimates)),
        ):
            response = TestClient(main.app).get(
                "/air/nearby",
                params={"lat": 28.6139, "lon": 77.209, "radius_km": 25},
            )
        main.nearby_place_cache.clear()

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["provider_status"], "available")
        self.assertEqual([place["name"] for place in payload["places"]], ["West Delhi", "Noida"])
        self.assertTrue(all(place["source"] == "Open-Meteo grid estimate" for place in payload["places"]))
        self.assertTrue(all(place["grid_aqi"] == 95 for place in payload["places"]))
        self.assertTrue(all(place["distance_km"] <= 25 for place in payload["places"]))


class RouteComparisonTests(unittest.TestCase):
    @staticmethod
    def _client_context(method, response):
        client = AsyncMock()
        getattr(client, method).return_value = response
        context = AsyncMock()
        context.__aenter__.return_value = client
        context.__aexit__.return_value = False
        return context

    @staticmethod
    def _encode_polyline6(coordinates):
        previous = [0, 0]
        encoded = []
        for latitude, longitude in coordinates:
            for axis, value in enumerate((round(latitude * 1_000_000), round(longitude * 1_000_000))):
                delta = value - previous[axis]
                previous[axis] = value
                value = ~(delta << 1) if delta < 0 else delta << 1
                while value >= 0x20:
                    encoded.append(chr((0x20 | (value & 0x1F)) + 63))
                    value >>= 5
                encoded.append(chr(value + 63))
        return "".join(encoded)

    def setUp(self):
        self.client = TestClient(main.app)

    def _geocode_context(self):
        request = main.httpx.Request("GET", "https://nominatim.openstreetmap.org/search")
        response = main.httpx.Response(
            200,
            request=request,
            json=[{"lat": "28.55", "lon": "77.15", "display_name": "Test destination"}],
        )
        return self._client_context("get", response)

    def test_walking_and_cycling_routes_use_mode_profiles_and_decode_geometry(self):
        expected_coordinates = [[28.6139, 77.209], [28.60, 77.20], [28.55, 77.15]]
        encoded_shape = self._encode_polyline6(expected_coordinates)
        for mode, costing in (("walking", "pedestrian"), ("cycling", "bicycle")):
            with self.subTest(mode=mode):
                request = main.httpx.Request("POST", "https://valhalla1.openstreetmap.de/route")
                route_response = main.httpx.Response(
                    200,
                    request=request,
                    json={"trip": {"legs": [{
                        "summary": {"length": 3.2, "time": 420},
                        "shape": encoded_shape,
                    }]}},
                )
                geocode_context = self._geocode_context()
                route_context = self._client_context("post", route_response)
                with (
                    patch.object(main.httpx, "AsyncClient", side_effect=[geocode_context, route_context]),
                    patch.object(main, "fetch_open_meteo", new=AsyncMock(return_value={
                        "aqi": 50,
                        "aqi_standard": "India AQI",
                        "observation_time": "2026-12-25T12:00",
                        "source": "Open-Meteo grid estimate",
                    })),
                ):
                    response = self.client.get(
                        "/routes/compare",
                        params={
                            "origin_lat": 28.6139,
                            "origin_lon": 77.209,
                            "destination": "Test destination",
                            "mode": mode,
                        },
                    )

                self.assertEqual(response.status_code, 200)
                route_client = route_context.__aenter__.return_value
                self.assertEqual(route_client.post.call_args.kwargs["json"]["costing"], costing)
                route = response.json()["routes"][0]
                self.assertEqual(route["geometry"], expected_coordinates)
                self.assertEqual(route["distance_km"], 3.2)
                self.assertEqual(route["duration_minutes"], 7)
                self.assertEqual(route["pollution_coverage"], "3/3 Open-Meteo grid samples")

    def test_driving_keeps_osrm_route_geometry_and_invalid_mode_is_rejected(self):
        request = main.httpx.Request("GET", "https://router.project-osrm.org/route/v1/driving")
        osrm_response = main.httpx.Response(
            200,
            request=request,
            json={"routes": [{
                "distance": 2400,
                "duration": 600,
                "geometry": {"coordinates": [[77.209, 28.6139], [77.15, 28.55]]},
            }]},
        )
        with (
            patch.object(
                main.httpx,
                "AsyncClient",
                side_effect=[
                    self._geocode_context(),
                    self._client_context("get", osrm_response),
                ],
            ),
            patch.object(main, "fetch_open_meteo", new=AsyncMock(return_value={"aqi": 50})),
        ):
            response = self.client.get(
                "/routes/compare",
                params={
                    "origin_lat": 28.6139,
                    "origin_lon": 77.209,
                    "destination": "Test destination",
                },
            )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["routes"][0]["geometry"], [[28.6139, 77.209], [28.55, 77.15]])

        invalid_mode = self.client.get(
            "/routes/compare",
            params={
                "origin_lat": 28.6139,
                "origin_lon": 77.209,
                "destination": "Test destination",
                "mode": "scooter",
            },
        )
        self.assertEqual(invalid_mode.status_code, 422)


class PublicReportFeedTests(unittest.TestCase):
    def setUp(self):
        self.previous_reports = deepcopy(main.reports_memory)
        main.reports_memory.clear()
        self.collection = FakeCollection()
        self.client = TestClient(main.app)

    def tearDown(self):
        main.reports_memory.clear()
        main.reports_memory.extend(self.previous_reports)

    def test_submitted_report_is_persisted_and_visible_to_public_visitors(self):
        with patch.object(main, "get_collection", return_value=self.collection):
            submitted = self.client.post("/reports", json={
                "category": "Smoke",
                "location": "India Gate, New Delhi",
                "description": "Smoke visible near the main road.",
                "latitude": 28.6129,
                "longitude": 77.2295,
            })
            public_feed = self.client.get("/reports")

        self.assertEqual(submitted.status_code, 200)
        self.assertEqual(public_feed.status_code, 200)
        report = public_feed.json()["reports"][0]
        self.assertEqual(report["id"], submitted.json()["id"])
        self.assertEqual(report["location"], "India Gate, New Delhi")
        self.assertEqual(report["latitude"], 28.6129)
        self.assertNotIn("_id", report)
        self.assertEqual(self.collection.documents[0]["id"], submitted.json()["id"])

    def test_public_feed_loads_existing_reports_for_new_visitors(self):
        self.collection = FakeCollection([
            {
                "_id": "older",
                "category": "Smoke",
                "location": "Old report location",
                "description": "Earlier community report.",
                "created_at": "2026-12-24T10:00:00+00:00",
                "status": "Submitted",
            },
            {
                "_id": "newer",
                "category": "Waste burning",
                "location": "New report location",
                "description": "Recent community report.",
                "created_at": "2026-12-25T10:00:00+00:00",
                "status": "Submitted",
            },
        ])
        with patch.object(main, "get_collection", return_value=self.collection):
            response = self.client.get("/reports")

        reports = response.json()["reports"]
        self.assertEqual(response.status_code, 200)
        self.assertEqual([report["id"] for report in reports], ["newer", "older"])
        self.assertEqual(reports[0]["location"], "New report location")


class OpenMeteoAqiComparisonTests(unittest.IsolatedAsyncioTestCase):
    async def test_current_data_includes_openmeteo_us_aqi_comparison(self):
        request = main.httpx.Request("GET", "https://air-quality-api.open-meteo.com/v1/air-quality")
        hours = 72
        air_response = main.httpx.Response(
            200,
            request=request,
            json={
                "current": {
                    "time": "2026-12-25T18:00",
                    "pm2_5": 35,
                    "pm10": 60,
                    "carbon_monoxide": 200,
                    "nitrogen_dioxide": 20,
                    "ozone": 40,
                    "us_aqi": 96,
                },
                "hourly": {
                    "time": [f"2026-12-{day:02d}T{hour:02d}:00" for day in (23, 24, 25) for hour in range(24)],
                    "pm2_5": [35] * hours,
                    "pm10": [60] * hours,
                    "carbon_monoxide": [200] * hours,
                    "nitrogen_dioxide": [20] * hours,
                    "ozone": [40] * hours,
                },
            },
        )
        weather_response = main.httpx.Response(
            200,
            request=main.httpx.Request("GET", "https://api.open-meteo.com/v1/forecast"),
            json={"current": {}, "hourly": {}},
        )
        client = AsyncMock()
        client.get.side_effect = [air_response, weather_response]
        context = AsyncMock()
        context.__aenter__.return_value = client
        context.__aexit__.return_value = False

        with patch.object(main.httpx, "AsyncClient", return_value=context):
            data = await main.fetch_open_meteo(28.6, 77.2)

        self.assertEqual(data["us_aqi"], 96)
        self.assertEqual(data["source"], "Open-Meteo")
        self.assertIn("us_aqi", client.get.call_args_list[0].kwargs["params"]["current"])
        self.assertIsNotNone(data["aqi"])


class XkdrStationAqiTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.previous_key = main.XKDR_AQI_API_KEY
        self.previous_cache = main.xkdr_station_cache
        main.XKDR_AQI_API_KEY = "test-xkdr-key"
        main.xkdr_station_cache = None

    def tearDown(self):
        main.XKDR_AQI_API_KEY = self.previous_key
        main.xkdr_station_cache = self.previous_cache

    @staticmethod
    def _client_context(responses):
        client = AsyncMock()
        client.get.side_effect = responses
        context = AsyncMock()
        context.__aenter__.return_value = client
        context.__aexit__.return_value = False
        return client, context

    @staticmethod
    def _stations_response(stations):
        return main.httpx.Response(
            200,
            request=main.httpx.Request("GET", "https://airquality.xkdr.org/v1/stations"),
            json={"data": stations, "meta": {"rows": len(stations)}},
        )

    async def test_derives_stale_cpcb_aqi_from_nearest_station_with_unit_conversion(self):
        station = {
            "station_id": "site_near",
            "station_name": "Nearest CPCB monitor",
            "city_name": "Delhi",
            "state_name": "Delhi",
            "latitude": 28.6139,
            "longitude": 77.209,
            "last_seen": "2026-11-08T23:00:00",
            "parameters": ["PM2.5", "PM10", "NO2", "Ozone", "CO"],
        }
        farther_station = {
            **station,
            "station_id": "site_far",
            "station_name": "Farther CPCB monitor",
            "latitude": 29.1,
        }
        rows = []
        start = datetime(2026, 11, 6)
        concentrations = {
            "PM2.5": (35, "µg/m³"),
            "PM10": (60, "µg/m³"),
            "NO2": (20, "µg/m³"),
            "Ozone": (40, "µg/m³"),
            "CO": (0.2, "mg/m³"),
        }
        for hour in range(72):
            timestamp = (start + timedelta(hours=hour)).isoformat(timespec="seconds")
            for parameter, (mean, unit) in concentrations.items():
                rows.append({
                    "station_id": "site_near",
                    "parameter_name": parameter,
                    "unit": unit,
                    "period_start": timestamp,
                    "mean": mean,
                })

        measurements_response = main.httpx.Response(
            200,
            request=main.httpx.Request("GET", "https://airquality.xkdr.org/v1/measurements"),
            json={"data": rows, "meta": {"rows": len(rows), "truncated": False}},
        )
        client, context = self._client_context([
            self._stations_response([farther_station, station]),
            measurements_response,
        ])

        class FixedDateTime(datetime):
            @classmethod
            def now(cls, tz=None):
                return cls(2026, 11, 9, 4, 0, tzinfo=tz)

        with (
            patch.object(main.httpx, "AsyncClient", return_value=context) as async_client,
            patch.object(main, "datetime", FixedDateTime),
        ):
            data = await main.fetch_xkdr_station_aqi(28.6139, 77.209)

        self.assertEqual(async_client.call_args.kwargs["headers"]["Authorization"], "Bearer test-xkdr-key")
        self.assertEqual(data["station"]["id"], "site_near")
        self.assertEqual(data["status"], "stale")
        self.assertFalse(data["is_current"])
        self.assertIsNotNone(data["aqi"])
        self.assertAlmostEqual(data["averages"]["co"], 0.2)
        self.assertIn(("parameter", "PM2.5"), client.get.call_args_list[1].kwargs["params"])

    async def test_returns_no_data_when_no_station_is_within_range(self):
        _, context = self._client_context([self._stations_response([])])
        with patch.object(main.httpx, "AsyncClient", return_value=context):
            data = await main.fetch_xkdr_station_aqi(28.6139, 77.209)

        self.assertEqual(data["status"], "no_nearby_station")
        self.assertIsNone(data["aqi"])

    async def test_returns_no_data_when_nearest_station_has_no_measurements(self):
        station = {
            "station_id": "site_empty",
            "station_name": "Nearby CPCB monitor",
            "latitude": 28.6139,
            "longitude": 77.209,
            "last_seen": "2026-11-08T23:00:00",
            "parameters": ["PM2.5", "PM10", "NO2"],
        }
        empty_measurements = main.httpx.Response(
            200,
            request=main.httpx.Request("GET", "https://airquality.xkdr.org/v1/measurements"),
            json={"data": [], "meta": {"rows": 0, "truncated": False}},
        )
        _, context = self._client_context([
            self._stations_response([station]),
            empty_measurements,
        ])
        with patch.object(main.httpx, "AsyncClient", return_value=context):
            data = await main.fetch_xkdr_station_aqi(28.6139, 77.209)

        self.assertEqual(data["status"], "no_data")
        self.assertIsNone(data["aqi"])

    async def test_reports_rejected_api_key_without_exposing_it(self):
        rejected = main.httpx.Response(
            401,
            request=main.httpx.Request("GET", "https://airquality.xkdr.org/v1/stations"),
            json={"error": "invalid_api_key"},
        )
        _, context = self._client_context([rejected])
        with patch.object(main.httpx, "AsyncClient", return_value=context):
            data = await main.fetch_xkdr_station_aqi(28.6139, 77.209)

        self.assertEqual(data["status"], "unavailable")
        self.assertIn("rejected", data["message"])
        self.assertNotIn("test-xkdr-key", str(data))


if __name__ == "__main__":
    unittest.main()
