from datetime import date
from unittest import TestCase
from uuid import uuid4

from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from app.database import Base
from app.models import CommunityEvent, CommunityFind, ForageClub, Sighting
from app.public_records import exclude_demo_events, exclude_demo_finds, exclude_demo_groups, exclude_demo_sightings


class PublicRecordTests(TestCase):
    def setUp(self):
        engine = create_engine("sqlite://")
        self.addCleanup(engine.dispose)
        Base.metadata.create_all(engine, tables=[
            model.__table__ for model in (Sighting, CommunityFind, CommunityEvent, ForageClub)
        ])
        self.db = self.enterContext(Session(engine))

    def test_filters_both_generations_without_dropping_incomplete_records(self):
        def record(notes, source="field desk", found_on=None):
            return Sighting(user_id=uuid4(), species_id=uuid4(), latitude=40, longitude=-111,
                            notes=notes, source=source, found_on=found_on, review_status="approved")
        old = "Seed observation for the Utah field catalogue."
        new = "Seed observation from the original Utah field catalogue."
        keep = [record(None), record("Field notes"), record(old, "community"),
                record(new, found_on=date.today()), record(None, "iNaturalist")]
        self.db.add_all([record(old), record(new), *keep])
        visible = self.db.query(Sighting).filter(exclude_demo_sightings()).all()
        self.assertCountEqual(visible, keep)
        self.assertEqual(self.db.query(Sighting).count(), 7)

    def test_community_samples_are_matched_by_more_than_title(self):
        cases = [
            (CommunityFind, exclude_demo_finds, dict(title="Morels after a Wasatch burn", region="Wasatch Front"),
             dict(summary="A reviewed seasonal report from mixed aspen and conifer habitat.")),
            (CommunityEvent, exclude_demo_events, dict(title="Late-summer bolete survey", starts_on=date.today(),
             location_name="Uinta Mountains", organizer="Volunteer survey team"),
             dict(description="Document habitat, elevation, and field marks for the public record.")),
            (ForageClub, exclude_demo_groups, dict(name="Wasatch Field Table", region="Wasatch Front"),
             dict(description="Informal field walks focused on observation and habitat literacy.")),
        ]
        for model, predicate, common, copy in cases:
            with self.subTest(model=model):
                edited = model(**common, **{key: "New account from a member" for key in copy})
                incomplete = model(**common)
                self.db.add_all([model(**common, **copy), edited, incomplete])
                self.assertCountEqual(self.db.query(model).filter(predicate()).all(), [edited, incomplete])
