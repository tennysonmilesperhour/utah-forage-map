"""Keep the import catalogue in step with published guides without reseeding."""
import json
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.orm import Session

from app.models import Species


CATALOGUE = Path(__file__).parent / "data" / "fungi-species.json"


def ensure_fungi_catalogue(db: Session) -> None:
    """Called only at the start of an authorized, scheduled import."""
    guides = json.loads(CATALOGUE.read_text(encoding="utf-8"))
    existing = db.execute(select(Species.inaturalist_taxon_id, Species.latin_name)).all()
    ids = {taxon for taxon, _ in existing}
    # The original seed used Latin names, including records without a taxon ID.
    names = {name.strip().casefold() for _, name in existing}
    missing = [row for row in guides if row["inaturalist_taxon_id"] not in ids
               and row["latin_name"].strip().casefold() not in names]
    if missing:
        # Overlapping jobs may read the same gaps. The unique taxon index
        # decides which insert wins, without touching existing rows or IDs.
        insert = sqlite_insert if db.get_bind().dialect.name == "sqlite" else pg_insert
        db.execute(insert(Species.__table__).on_conflict_do_nothing(), missing)
        # Keep additions even when the import is not yet due or the source is down.
        db.commit()
