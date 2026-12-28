"""Exercise guest tips over HTTP. Stub Stripe's transport, never a live account."""
import json
import os
from unittest import TestCase
from unittest.mock import MagicMock, patch
from urllib.parse import parse_qs
from uuid import uuid4

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
import stripe

from app.billing import TIP_KIND, billing_router
from app.database import get_db


class GuestTipTests(TestCase):
    def setUp(self):
        self.enterContext(patch.dict(os.environ, {
            "SUPPORTER_BILLING_ENABLED": "true", "APP_URL": "https://forage.test",
            "STRIPE_SECRET_KEY": "sk_test_dummy", "STRIPE_WEBHOOK_SECRET": "dummy",
            "STRIPE_SUPPORTER_PRICE_ID": "price_test", "CORS_ORIGINS": "",
        }))
        self.transport = self.enterContext(patch.object(stripe.RequestsClient, "request"))
        self.db, self.limit = MagicMock(), MagicMock()
        app = FastAPI()
        app.include_router(billing_router(lambda: self.fail("Login required"), self.limit))
        app.dependency_overrides[get_db] = lambda: self.db
        self.client = self.enterContext(TestClient(app, headers={"Origin": "https://forage.test"}))
        self.tip = {"amount_cents": 500, "attempt_id": str(uuid4()), "collection": "fungi"}
        self.session = {"id": "cs_test_tip", "object": "checkout.session",
                        "url": "https://checkout.stripe.com/test"}

    def stripe_response(self, **fields):
        self.transport.return_value = (json.dumps({**self.session, **fields}).encode(), 200, {})

    def test_tip_checkout_is_one_time_and_idempotent(self):
        self.stripe_response()
        for _ in range(2):
            response = self.client.post("/api/billing/tip", json=self.tip)
            self.assertEqual(response.json(), {"url": self.session["url"]})
        first, second = self.transport.call_args_list
        self.assertEqual(first.args[2]["Idempotency-Key"], second.args[2]["Idempotency-Key"])
        self.assertIn(self.tip["attempt_id"], first.args[2]["Idempotency-Key"])
        fields = parse_qs(first.args[3])
        self.assertEqual(fields["mode"], ["payment"])
        self.assertEqual(fields["line_items[0][price_data][unit_amount]"], ["500"])
        self.assertEqual(fields["line_items[0][price_data][currency]"], ["usd"])
        self.assertEqual(fields["metadata[kind]"], [TIP_KIND])
        self.assertEqual(fields["metadata[amount_cents]"], ["500"])
        self.assertNotIn("customer", fields)
        self.assertEqual(fields["success_url"], ["https://forage.test/supporters?tip=returned&session_id={CHECKOUT_SESSION_ID}"])
        self.assertEqual(fields["cancel_url"], ["https://forage.test/supporters?tip=canceled"])
        self.assertEqual(self.limit.call_count, 2)
        self.db.query.assert_not_called()
        self.db.add.assert_not_called()

    def test_herb_return_and_amount_boundaries(self):
        self.stripe_response()
        for amount in (100, 50_000):
            tip = dict(self.tip, collection="herbs", amount_cents=amount, attempt_id=str(uuid4()))
            self.assertEqual(self.client.post("/api/billing/tip", json=tip).status_code, 200)
            fields = parse_qs(self.transport.call_args.args[3])
            for key in ("success_url", "cancel_url"):
                self.assertTrue(fields[key][0].endswith("&collection=herbs"))

    def test_invalid_amounts_or_fields_disabled_billing_and_rate_limit(self):
        for bad in [*({"amount_cents": value} for value in [99, 50_001, 500.5, "500", True]),
                    {"collection": "other"}, {"attempt_id": "bad"}, {"price": "unknown"}]:
            self.assertEqual(self.client.post("/api/billing/tip", json={**self.tip, **bad}).status_code, 422)
        with patch.dict(os.environ, SUPPORTER_BILLING_ENABLED="false"):
            self.assertEqual(self.client.post("/api/billing/tip", json=self.tip).status_code, 503)
        for path, body in [("/api/billing/tip", self.tip), ("/api/billing/tip/confirm", {"session_id": "cs_test_tip"})]:
            self.assertEqual(self.client.post(path, json=body, headers={"Origin": "https://other.test"}).status_code, 403)
            self.limit.side_effect = HTTPException(429)
            self.assertEqual(self.client.post(path, json=body).status_code, 429)
        self.transport.assert_not_called()

    def test_confirm_only_returns_verified_paid_boolean(self):
        paid = {"status": "complete", "payment_status": "paid", "mode": "payment", "currency": "usd",
                "amount_total": 500, "metadata": {"kind": TIP_KIND, "amount_cents": "500"}}
        for overrides in [{}, {"payment_status": "unpaid"}, {"mode": "subscription"}, {"status": "open"},
                          {"currency": "cad"}, {"id": "cs_test_other"}, {"amount_total": 600}, {"metadata": {}}]:
            with self.subTest(overrides=overrides):
                self.stripe_response(**{**paid, **overrides})
                result = self.client.post("/api/billing/tip/confirm", json={"session_id": "cs_test_tip"})
                self.assertEqual(result.json(), {"paid": not overrides})
        self.db.query.assert_not_called()
        self.db.add.assert_not_called()

    def test_tip_event_never_updates_membership(self):
        event = {"livemode": False, "type": "checkout.session.completed", "id": "evt_test_tip",
                 "data": {"object": {"mode": "payment", "customer": "cus_test",
                                     "metadata": {"kind": TIP_KIND}}}}
        self.db.get.return_value = None
        with patch("stripe.Webhook.construct_event") as construct:
            construct.return_value.to_dict.return_value = event
            self.assertEqual(self.client.post("/api/billing/webhook").json(), {"received": True})
        self.db.query.assert_not_called()
        self.db.add.assert_not_called()
        self.transport.assert_not_called()
