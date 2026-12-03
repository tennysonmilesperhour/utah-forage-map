"""Photo ID: request validation, rate limits, the Claude call shape and result cleaning.

Only the Claude API client is replaced. No photo reaches a real service.
"""
import base64
import json
import os
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import MagicMock, patch

RUNTIME = tempfile.TemporaryDirectory()
os.environ.update(
    DATABASE_URL=f"sqlite:///{Path(RUNTIME.name) / 'identify.db'}",
    SECRET_KEY="identify-tests",
    ENVIRONMENT="development",
)

import anthropic
import httpx2
from fastapi.testclient import TestClient
from app import identify, main
from app.database import Base, engine

JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 200


def photo(collection="fungi", data=JPEG, media_type="image/jpeg"):
    return {"collection": collection, "media_type": media_type, "image": base64.b64encode(data).decode()}


def reply(payload, stop_reason="end_turn", fallback=False):
    content = [SimpleNamespace(type="fallback")] if fallback else []
    content.append(SimpleNamespace(type="text", text=json.dumps(payload)))
    return SimpleNamespace(stop_reason=stop_reason, content=content)


class IdentifyPhotoTests(unittest.TestCase):
    def setUp(self):
        Base.metadata.drop_all(engine)
        Base.metadata.create_all(engine)
        self.env = patch.dict(os.environ, {"ANTHROPIC_API_KEY": "sk-ant-test", "IDENTIFY_PHOTO_HOURLY_LIMIT": "3"})
        self.env.start()
        self.remote = MagicMock()
        self.patcher = patch.object(identify, "client", return_value=self.remote)
        self.patcher.start()
        self.client = TestClient(main.app)

    def tearDown(self):
        self.patcher.stop()
        self.env.stop()
        self.client.close()

    def test_status_reports_whether_photo_id_is_configured(self):
        self.assertEqual(self.client.get("/api/identify/status").json(), {"photo": True})
        with patch.dict(os.environ, {"ANTHROPIC_API_KEY": ""}):
            self.assertEqual(self.client.get("/api/identify/status").json(), {"photo": False})
            self.assertEqual(self.client.post("/api/identify/photo", json=photo()).status_code, 503)
        self.remote.beta.messages.create.assert_not_called()

    def test_rejects_non_images_and_unknown_collections(self):
        self.assertEqual(self.client.post("/api/identify/photo", json=photo(data=b"GIF89a" + b"\x00" * 200)).status_code, 422)
        self.assertEqual(self.client.post("/api/identify/photo", json=photo(media_type="image/webp", data=b"RIFF0000WAVE" + b"\x00" * 200)).status_code, 422)
        self.assertEqual(self.client.post("/api/identify/photo", json={**photo(), "image": "not base64!" * 20}).status_code, 422)
        self.assertEqual(self.client.post("/api/identify/photo", json=photo(collection="birds")).status_code, 422)
        self.remote.beta.messages.create.assert_not_called()

    def test_sends_one_image_with_the_fixed_catalogue_and_cleans_the_answer(self):
        self.remote.beta.messages.create.return_value = reply({
            "subject": "fungus",
            "seen": "A golden, funnel-shaped mushroom with blunt ridges.",
            "suggestions": [
                {"slug": "golden-chanterelle", "likeness": "strong", "features": "Blunt forked ridges run down the stem."},
                {"slug": "not-in-catalogue", "likeness": "possible", "features": "Invented."},
                {"slug": "golden-chanterelle", "likeness": "weak", "features": "Duplicate."},
                {"slug": "jack-o-lantern", "likeness": "possible", "features": "Orange colour fits; true gills would conflict."},
            ],
            "outside_catalogue": "",
            "check_next": "Look at the underside for true gills.",
        }, fallback=True)
        response = self.client.post("/api/identify/photo", json=photo())
        self.assertEqual(response.status_code, 200, response.text)
        body = response.json()
        self.assertEqual([item["slug"] for item in body["suggestions"]], ["golden-chanterelle", "jack-o-lantern"])
        self.assertEqual(response.headers["cache-control"], "no-store")

        kwargs = self.remote.beta.messages.create.call_args.kwargs
        self.assertEqual(kwargs["fallbacks"], "default")
        self.assertEqual(kwargs["betas"], ["server-side-fallback-2026-07-01"])
        self.assertEqual(kwargs["system"][0]["cache_control"], {"type": "ephemeral"})
        self.assertIn("golden-chanterelle | Golden Chanterelle", kwargs["system"][0]["text"])
        image, text = kwargs["messages"][0]["content"]
        self.assertEqual(image["source"], {"type": "base64", "media_type": "image/jpeg", "data": photo()["image"]})
        self.assertEqual(text["text"], identify.USER_TEXT)
        schema = kwargs["output_config"]["format"]["schema"]
        slugs = schema["properties"]["suggestions"]["items"]["properties"]["slug"]["enum"]
        self.assertEqual(len(slugs), len(identify.CANDIDATES["fungi"]))

    def test_herb_photos_use_the_plant_catalogue(self):
        self.remote.beta.messages.create.return_value = reply({"subject": "plant", "seen": "Nettle leaves.", "suggestions": [{"slug": "stinging-nettle", "likeness": "strong", "features": "Toothed opposite leaves."}], "outside_catalogue": "", "check_next": ""})
        body = self.client.post("/api/identify/photo", json=photo(collection="herbs")).json()
        self.assertEqual(body["suggestions"][0]["slug"], "stinging-nettle")
        system = self.remote.beta.messages.create.call_args.kwargs["system"][0]["text"]
        self.assertIn("stinging-nettle | Stinging nettle | Urtica dioica", system)
        self.assertNotIn("golden-chanterelle", system)

    def test_refusals_and_unfinished_answers_are_handled(self):
        self.remote.beta.messages.create.return_value = SimpleNamespace(stop_reason="refusal", content=[])
        body = self.client.post("/api/identify/photo", json=photo()).json()
        self.assertEqual(body["suggestions"], [])
        self.remote.beta.messages.create.return_value = SimpleNamespace(stop_reason="max_tokens", content=[SimpleNamespace(type="text", text='{"subj')])
        self.assertEqual(self.client.post("/api/identify/photo", json=photo()).status_code, 502)

    def test_api_errors_become_plain_messages(self):
        request = httpx2.Request("POST", "https://api.anthropic.com/v1/messages")
        self.remote.beta.messages.create.side_effect = anthropic.RateLimitError("slow down", response=httpx2.Response(429, request=request), body=None)
        response = self.client.post("/api/identify/photo", json=photo())
        self.assertEqual(response.status_code, 503)
        self.assertIn("busy", response.json()["detail"])
        self.remote.beta.messages.create.side_effect = anthropic.APIConnectionError(request=request)
        self.assertEqual(self.client.post("/api/identify/photo", json=photo()).status_code, 504)

    def test_each_address_is_rate_limited(self):
        self.remote.beta.messages.create.return_value = reply({"subject": "unclear", "seen": "Too dark.", "suggestions": [], "outside_catalogue": "", "check_next": ""})
        codes = [self.client.post("/api/identify/photo", json=photo()).status_code for _ in range(4)]
        self.assertEqual(codes, [200, 200, 200, 429])
        self.assertEqual(self.remote.beta.messages.create.call_count, 3)


def message_body(payload, stop_reason="end_turn", fallback=False):
    """A response body shaped like the real Messages API, so the SDK parses it into real models."""
    content = []
    if fallback:
        content.append({"type": "fallback", "from": {"model": "claude-opus-5"}, "to": {"model": "claude-sonnet-5-5"},
                        "trigger": {"type": "refusal"}})
    if payload is not None:
        content.append({"type": "text", "text": json.dumps(payload)})
    return {"id": "msg_test", "type": "message", "role": "assistant", "model": "claude-opus-5", "content": content,
            "stop_reason": stop_reason, "stop_sequence": None,
            "usage": {"input_tokens": 1200, "output_tokens": 150, "cache_creation_input_tokens": 1000,
                      "cache_read_input_tokens": 0}}


class RealSdkTests(unittest.TestCase):
    """Runs the real anthropic SDK against a fake HTTP transport.

    The SDK builds the request and parses the response; only the network is replaced. These tests fail if an SDK
    upgrade renames or drops a parameter, a beta, an exception class or a response field that identify.py relies on.
    """

    def setUp(self):
        Base.metadata.drop_all(engine)
        Base.metadata.create_all(engine)
        self.env = patch.dict(os.environ, {"ANTHROPIC_API_KEY": "sk-ant-test", "IDENTIFY_PHOTO_HOURLY_LIMIT": "50"})
        self.env.start()
        self.requests = []
        self.answer = lambda request: httpx2.Response(200, json=message_body(None, "refusal"))
        self.sdk = anthropic.Anthropic(
            api_key="sk-ant-test", max_retries=0,
            http_client=httpx2.Client(transport=httpx2.MockTransport(self.handle)),
        )
        self.patcher = patch.object(identify, "client", return_value=self.sdk)
        self.patcher.start()
        self.client = TestClient(main.app)

    def tearDown(self):
        self.patcher.stop()
        self.env.stop()
        self.client.close()
        self.sdk.close()

    def handle(self, request):
        self.requests.append(request)
        return self.answer(request)

    def respond(self, status, error_type="api_error"):
        body = {"type": "error", "error": {"type": error_type, "message": "test failure"}}
        self.answer = lambda request: httpx2.Response(status, json=body)

    def test_request_and_response_survive_the_real_sdk(self):
        answer = {
            "subject": "fungus",
            "seen": "A golden, funnel-shaped mushroom with blunt ridges.",
            "suggestions": [{"slug": "golden-chanterelle", "likeness": "strong", "features": "Blunt forked ridges."}],
            "outside_catalogue": "",
            "check_next": "Look at the underside for true gills.",
        }
        self.answer = lambda request: httpx2.Response(200, json=message_body(answer, fallback=True))
        response = self.client.post("/api/identify/photo", json=photo())
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["suggestions"][0]["slug"], "golden-chanterelle")
        self.assertEqual(response.json()["check_next"], answer["check_next"])

        (request,) = self.requests
        self.assertEqual(request.method, "POST")
        self.assertEqual(request.url.path, "/v1/messages")
        self.assertEqual(request.headers["authorization"], "Bearer sk-ant-test")
        self.assertIn("server-side-fallback-2026-07-01", request.headers["anthropic-beta"].split(","))
        body = json.loads(request.content)
        self.assertEqual(body["model"], "claude-opus-5")
        self.assertEqual(body["max_tokens"], 8000)
        self.assertEqual(body["fallbacks"], "default")
        self.assertNotIn("betas", body)
        self.assertEqual(body["output_config"]["effort"], "medium")
        self.assertEqual(body["output_config"]["format"]["type"], "json_schema")
        self.assertEqual(body["output_config"]["format"]["schema"], identify.output_schema("fungi"))
        (system,) = body["system"]
        self.assertEqual(system["type"], "text")
        self.assertEqual(system["cache_control"], {"type": "ephemeral"})
        self.assertIn("golden-chanterelle | Golden Chanterelle", system["text"])
        image, text = body["messages"][0]["content"]
        self.assertEqual(body["messages"][0]["role"], "user")
        self.assertEqual(image, {"type": "image", "source": {"type": "base64", "media_type": "image/jpeg", "data": photo()["image"]}})
        self.assertEqual(text, {"type": "text", "text": identify.USER_TEXT})

    def test_answer_without_a_fallback_block_and_refusals_parse(self):
        answer = {"subject": "plant", "seen": "Nettle leaves.", "suggestions": [], "outside_catalogue": "", "check_next": ""}
        self.answer = lambda request: httpx2.Response(200, json=message_body(answer))
        self.assertEqual(self.client.post("/api/identify/photo", json=photo(collection="herbs")).json()["subject"], "plant")
        self.answer = lambda request: httpx2.Response(200, json=message_body(None, "refusal"))
        body = self.client.post("/api/identify/photo", json=photo()).json()
        self.assertEqual((body["subject"], body["suggestions"]), ("unclear", []))
        self.answer = lambda request: httpx2.Response(200, json=message_body({"subject": "plant"}, "max_tokens"))
        self.assertEqual(self.client.post("/api/identify/photo", json=photo()).status_code, 502)

    def test_http_errors_raise_the_exception_classes_identify_catches(self):
        cases = [
            (400, "invalid_request_error", 422), (401, "authentication_error", 503), (403, "permission_error", 503),
            (402, "billing_error", 503), (429, "rate_limit_error", 503), (500, "api_error", 503), (529, "overloaded_error", 503),
        ]
        for status, error_type, expected in cases:
            with self.subTest(status=status):
                self.respond(status, error_type)
                response = self.client.post("/api/identify/photo", json=photo())
                self.assertEqual(response.status_code, expected, response.text)
        self.respond(429, "rate_limit_error")
        response = self.client.post("/api/identify/photo", json=photo())
        self.assertEqual(response.headers["retry-after"], "60")

    def test_network_failures_raise_the_connection_error_class(self):
        def fail(request):
            raise httpx2.ConnectError("no route", request=request)

        self.answer = fail
        self.assertEqual(self.client.post("/api/identify/photo", json=photo()).status_code, 504)
        def slow(request):
            raise httpx2.ReadTimeout("slow", request=request)

        self.answer = slow
        self.assertEqual(self.client.post("/api/identify/photo", json=photo()).status_code, 504)

    def test_production_client_settings_are_accepted(self):
        identify.client.cache_clear()
        try:
            with patch.dict(os.environ, {"ANTHROPIC_API_KEY": "sk-ant-test"}):
                self.patcher.stop()
                real = identify.client()
                self.assertEqual(real.max_retries, 1)
                self.assertEqual(real.timeout, 40.0)
                self.assertEqual(real.api_key, "sk-ant-test")
                self.patcher.start()
        finally:
            identify.client.cache_clear()


if __name__ == "__main__":
    unittest.main()
