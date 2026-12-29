"""Regression tests for catalogue expansion and bounded reconciliation."""
from datetime import datetime, timedelta
import json
import unittest
from unittest.mock import patch

from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from app.database import Base
from app.freshness import observation_freshness
from app.models import Sighting, SourceSync, Species
from crawler.inaturalist import (
    SOURCE_NAME, INCREMENTAL_SOURCE, fetch_observations, import_observation_batch,
    load_species, retire_missing_observations, run_incremental_import,
    run_scheduled_import,
)


class FakeResponse:
    def __init__(self, payload):
        self.payload = payload

    def raise_for_status(self):
        pass

    def json(self):
        return self.payload


class FakeClient:
    def __init__(self, records):
        self.records = records
        self.calls = []

    def get(self, url, params):
        self.calls.append(params.copy())
        ids = set(map(int, params["taxon_id"].split(",")))
        rows = [record for record in self.records if record["taxon"]["id"] in ids]
        descending = params["order"] == "desc"
        if descending:
            rows = [record for record in rows if record["id"] < params.get("id_below", 2**63)]
        else:
            rows = [record for record in rows if record["id"] > params.get("id_above", 0)]
        rows.sort(key=lambda row: row["id"], reverse=descending)
        return FakeResponse({"total_results": len(rows), "results": rows[:params["per_page"]]})


def observation(obs_id, taxon, day):
    return {
        "id": obs_id, "observed_on": day.isoformat(), "quality_grade": "research",
        "geojson": {"coordinates": [-111.8, 40.7]}, "taxon": {"id": taxon},
        "photos": [],
    }


class ReconciliationTests(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine("sqlite://")
        Base.metadata.create_all(self.engine)
        self.db = Session(self.engine)
        self.now = datetime(2026, 12, 30, 12)
        self.day = self.now.date() - timedelta(days=2)
        self.db.add_all([
            Species(common_name="First", latin_name="First species", inaturalist_taxon_id=100),
            Species(common_name="Second", latin_name="Second species", inaturalist_taxon_id=200),
        ])
        self.db.commit()

    def tearDown(self):
        self.db.close()
        self.engine.dispose()

    def add_legacy_cycle(self, **fields):
        start = self.now - timedelta(days=3)
        self.db.add(SourceSync(
            source_name=SOURCE_NAME, last_started_at=start,
            last_succeeded_at=self.now - timedelta(days=20),
            last_result=json.dumps({
                "status": "in_progress", "cycle_started_at": start.isoformat(),
                "window_start": (start.date() - timedelta(days=90)).isoformat(),
                "cursor": 999, "fetched": 32000, "available": 50000,
                "imported": 10000, "updated": 0, "unchanged": 22000, "skipped": 0,
                **fields,
            }),
        ))
        self.db.commit()

    def run_import(self, client, **kwargs):
        return run_scheduled_import(self.db, client=client, sleeper=lambda _: None,
                                    now=kwargs.pop("now", self.now), **kwargs)

    def test_resets_legacy_cursor_and_prioritizes_missing_taxa(self):
        self.add_legacy_cycle()
        first = observation(2000, 100, self.day)
        missing = observation(50, 200, self.day)
        import_observation_batch(self.db, [first], load_species(self.db), self.now - timedelta(days=3))
        self.db.commit()
        client = FakeClient([first, missing])
        result = self.run_import(client, page_budget=2)
        self.assertEqual(result["status"], "ok")
        self.assertEqual(result["taxon_ids"], [100, 200])
        self.assertEqual(result["priority_total"], 1)
        self.assertEqual(result["priority_imported"], 1)
        self.assertEqual(result["fetched"], 2)
        self.assertEqual([call["taxon_id"] for call in client.calls], ["200", "100,200"])
        self.assertTrue(all("id_above" not in call and "id_below" not in call for call in client.calls))
        self.assertEqual(self.db.query(Sighting).filter_by(verified=True).count(), 2)

    def test_scope_change_overrides_the_wait_for_next_reconciliation(self):
        previous = self.now - timedelta(days=1)
        self.db.add(SourceSync(source_name=SOURCE_NAME, last_succeeded_at=previous,
                               last_result=json.dumps({"status": "ok", "taxon_ids": [100]})))
        self.db.commit()
        client = FakeClient([])
        result = self.run_import(client, page_budget=1)
        self.assertEqual(result["status"], "in_progress")
        self.assertEqual(result["priority_remaining"], [200])
        self.assertEqual(client.calls[0]["taxon_id"], "100")
        result = self.run_import(client, now=self.now + timedelta(days=1), page_budget=1)
        self.assertEqual(result["priority_remaining"], [])
        self.assertFalse(result["complete"])
        self.assertEqual(client.calls[-1]["taxon_id"], "200")
        result = self.run_import(client, now=self.now + timedelta(days=2), page_budget=1)
        self.assertTrue(result["complete"])

    def test_descending_cursor_resumes_with_same_scope(self):
        client = FakeClient([observation(i, 200, self.day) for i in range(1, 202)])
        first = self.run_import(client, page_budget=1)
        self.assertEqual(first["fetched"], 200)
        self.assertEqual(first["cursor"], 2)
        self.assertFalse(first["complete"])
        self.assertEqual(self.db.query(Sighting).count(), 200)
        second = self.run_import(client, now=self.now + timedelta(days=1), page_budget=1)
        self.assertEqual(client.calls[-1]["id_below"], 2)
        self.assertEqual(second["fetched"], 201)
        self.assertTrue(second["complete"])
        self.assertEqual(self.db.query(Sighting).filter_by(verified=True).count(), 201)

    def test_failed_batch_retains_prior_committed_cursor_and_does_not_retire(self):
        obs = observation(9, 100, self.day)
        with patch("crawler.inaturalist.RECONCILE_CHUNK_PAGES", 1), patch(
            "crawler.inaturalist.fetch_observations",
            side_effect=[([obs], 4000, False, 9), RuntimeError("upstream failed")],
        ), patch("crawler.inaturalist.retire_missing_observations") as retire:
            with self.assertRaisesRegex(RuntimeError, "upstream failed"):
                self.run_import(object(), page_budget=2)
            retire.assert_not_called()
        saved = json.loads(self.db.get(SourceSync, SOURCE_NAME).last_result)
        self.assertEqual(saved["cursor"], 9)
        self.assertEqual(self.db.query(Sighting).count(), 1)
        self.assertTrue(observation_freshness(self.db, self.now)["reconciliation_failed"])

    def test_retirement_ignores_archive_in_guard_and_protects_other_scope(self):
        old = self.now - timedelta(days=5)
        records = [observation(i, 100, self.day) for i in range(1, 32)]
        records.append(observation(50, 200, self.day))
        import_observation_batch(self.db, records, load_species(self.db), old)
        self.db.commit()
        archived_ids = [row.id for row in self.db.query(Sighting).filter_by(
            species_id=load_species(self.db)[100].id).order_by(Sighting.id).limit(30)]
        self.db.query(Sighting).filter(Sighting.id.in_(archived_ids)).update({
            Sighting.verified: False, Sighting.review_status: "rejected",
        }, synchronize_session=False)
        self.db.commit()
        retired = retire_missing_observations(self.db, self.now, 0,
                                               self.day - timedelta(days=1), [100])
        self.db.commit()
        self.assertEqual(retired, 1)
        self.assertEqual(self.db.query(Sighting).filter_by(verified=True).count(), 1)
        self.assertEqual(self.db.query(Sighting).filter_by(verified=True).one().species.inaturalist_taxon_id, 200)

    def test_suspicious_upstream_result_refuses_retirement(self):
        import_observation_batch(self.db, [observation(i, 100, self.day) for i in range(1, 21)],
                                 load_species(self.db), self.now - timedelta(days=3))
        self.db.commit()
        with self.assertRaisesRegex(RuntimeError, "fewer than half"):
            retire_missing_observations(self.db, self.now, 0, self.day - timedelta(days=1), [100])
        self.assertEqual(self.db.query(Sighting).filter_by(verified=True).count(), 20)

    def test_incremental_resets_changed_scope_without_advancing_its_lower_bound(self):
        since = self.now - timedelta(days=2)
        self.db.add(SourceSync(source_name=INCREMENTAL_SOURCE, last_result=json.dumps({
            "status": "in_progress", "cycle_started_at": since.isoformat(),
            "window_start": (since.date() - timedelta(days=90)).isoformat(),
            "updated_since": since.isoformat(), "cursor": 999,
            "fetched": 8000, "taxon_ids": [100],
        })))
        self.db.commit()
        with patch("crawler.inaturalist.fetch_observations", return_value=([], 0, True, None)) as fetch:
            result = run_incremental_import(self.db, client=object(), now=self.now)
        self.assertIsNone(fetch.call_args.kwargs["cursor"])
        self.assertEqual(fetch.call_args.kwargs["updated_since"], since)
        self.assertEqual(result["taxon_ids"], [100, 200])
        self.assertEqual(result["covered_through"], since.isoformat())

    def test_upstream_cursor_violation_is_not_treated_as_completion(self):
        client = FakeClient([])
        with patch.object(client, "get", return_value=FakeResponse({
            "total_results": 1, "results": [{"id": 20}],
        })):
            with self.assertRaisesRegex(RuntimeError, "outside the requested cursor"):
                fetch_observations(client, [100], self.day, cursor=10, descending=True)


if __name__ == "__main__":
    unittest.main()
