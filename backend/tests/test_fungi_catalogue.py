import json
from unittest import TestCase

from sqlalchemy import create_engine, event, select
from sqlalchemy.orm import Session

from app.fungi_catalogue import CATALOGUE, ensure_fungi_catalogue
from app.models import Species


class FungiCatalogueTests(TestCase):
    def setUp(self):
        self.engine = create_engine("sqlite://")
        self.addCleanup(self.engine.dispose)
        Species.__table__.create(self.engine)
        self.guides = json.loads(CATALOGUE.read_text(encoding="utf-8"))

    def test_partial_catalogue_keeps_existing_ids_notes_and_unlisted_taxa(self):
        with Session(self.engine) as db:
            db.add_all(Species(**row) for row in self.guides[:30])
            db.add(Species(common_name="Local record", latin_name="Local species"))
            db.flush()
            existing = db.scalars(select(Species)).all()
            for row in existing:
                row.notes = "Preserve this annotation"
            original = {row.id: row.latin_name for row in existing}
            db.commit()
            ensure_fungi_catalogue(db)

        with Session(self.engine) as db:
            ensure_fungi_catalogue(db)
            all_rows = db.scalars(select(Species)).all()
            self.assertEqual(len(all_rows), len(self.guides) + 1)
            self.assertEqual({s.inaturalist_taxon_id for s in all_rows if s.inaturalist_taxon_id},
                             {g["inaturalist_taxon_id"] for g in self.guides})
            self.assertEqual({s.id: s.latin_name for s in all_rows if s.notes == "Preserve this annotation"},
                             original)

    def test_overlapping_jobs_and_legacy_records_do_not_duplicate_species(self):
        with Session(self.engine) as db:
            db.add(Species(common_name="Legacy", latin_name=self.guides[0]["latin_name"].upper()))
            db.commit()

            @event.listens_for(db, "do_orm_execute")
            def simulate_competing_insert(state):
                # A competing job filled one gap after this job read the catalogue.
                if state.is_insert:
                    db.connection().execute(Species.__table__.insert(), {**self.guides[1], "notes": "First job"})

            ensure_fungi_catalogue(db)
            self.assertEqual(db.query(Species).count(), len(self.guides))
            self.assertEqual(db.query(Species).filter_by(notes="First job").count(), 1)
            self.assertIsNone(db.query(Species).filter_by(common_name="Legacy").one().inaturalist_taxon_id)
