import json
import time
from datetime import date, datetime, timedelta

import httpx
from sqlalchemy import func, or_, select
from sqlalchemy.orm import joinedload

from app.models import CrawledSource, ObservationPhoto, Sighting, SourceSync, Species, User
from app.security import new_token, passwords


INATURALIST_URL = "https://api.inaturalist.org/v1/observations"
SOURCE_NAME = "iNaturalist"
INCREMENTAL_SOURCE = "iNaturalist:incremental"
SYNC_INTERVAL = timedelta(days=14)
ROLLING_WINDOW = timedelta(days=90)
PAGE_SIZE = 200
MAX_PAGES_PER_RUN = 18
# The incremental pass fetches only changed records, but iNaturalist can touch
# half of the 90-day window at once (34,000 of 69,000 records on 6 December 2026).
# At 18 pages a day that backlog needs more than a week, and status stays stale
# until it drains. 40 pages is about 2.5 minutes of work, well inside the
# function limit, and lets a bulk update finish in two or three daily runs.
INCREMENTAL_MAX_PAGES = 40
# Match the existing incremental ceiling, with smaller committed batches for
# reconciliation because it can contain many more new observations.
RECONCILE_MAX_PAGES = 40
RECONCILE_CHUNK_PAGES = 8
RECONCILE_PRIORITY_PAGES = 18
RECONCILE_SECONDS = 200
# Long enough that a live invocation is not started twice, short enough that a
# killed run can be retried the same day. A recorded error is always retryable.
IN_FLIGHT_WINDOW = timedelta(minutes=5)
REQUEST_HEADERS = {
    "Accept": "application/json",
    "User-Agent": "MushroomForageMap/2.0 (https://worldmushroomforaging.org)",
}


def crawler_user(db):
    user = db.query(User).filter(User.email == "imports@system.local").one_or_none()
    if user:
        return user
    user = User(
        username="iNaturalist import",
        email="imports@system.local",
        hashed_password=passwords.hash(new_token()),
        role="system",
        email_verified=True,
    )
    db.add(user)
    db.flush()
    return user


def observation_date(observation):
    value = observation.get("observed_on")
    if not value:
        return None
    try:
        return date.fromisoformat(value)
    except ValueError:
        return None


def observation_species(observation, species_by_taxon_id):
    taxon = observation.get("taxon") or {}
    taxon_ids = [taxon.get("id"), *(reversed(taxon.get("ancestor_ids") or []))]
    for taxon_id in taxon_ids:
        if taxon_id in species_by_taxon_id:
            return species_by_taxon_id[taxon_id]
    return None


def fetch_observations(
    client,
    taxon_ids,
    window_start,
    cursor=None,
    per_page=PAGE_SIZE,
    max_pages=MAX_PAGES_PER_RUN,
    sleeper=time.sleep,
    updated_since=None,
    descending=False,
    deadline=None,
):
    per_page = min(max(per_page, 1), PAGE_SIZE)
    params = {
        "taxon_id": ",".join(str(value) for value in taxon_ids),
        "quality_grade": "research",
        "captive": "false",
        "geo": "true",
        "d1": window_start.isoformat(),
        "order_by": "id",
        "order": "desc" if descending else "asc",
        "per_page": per_page,
    }
    if updated_since:
        params["updated_since"] = updated_since.isoformat() + "Z"
    observations = []
    total_results = 0
    next_cursor = cursor
    complete = False

    for page_index in range(max_pages):
        if deadline is not None and time.monotonic() >= deadline:
            break
        if page_index:
            sleeper(1.05)
        page_params = {**params}
        if next_cursor is not None:
            page_params["id_below" if descending else "id_above"] = next_cursor
        response = client.get(INATURALIST_URL, params=page_params)
        response.raise_for_status()
        payload = response.json()
        page = payload.get("results")
        if not isinstance(page, list):
            raise RuntimeError("iNaturalist returned an invalid observations page")
        if next_cursor is not None and any(
            not isinstance(item.get("id"), int) or
            (item["id"] >= next_cursor if descending else item["id"] <= next_cursor)
            for item in page
        ):
            raise RuntimeError("iNaturalist returned observations outside the requested cursor")
        if page_index == 0:
            total_results = int(payload.get("total_results", len(page)))
        observations.extend(page)
        if len(page) < per_page:
            complete = True
            next_cursor = None
            break
        next_cursor = page[-1]["id"]

    return observations, total_results, complete, next_cursor


def compact_observation(observation):
    taxon = observation.get("taxon") or {}
    photos = [
        {
            "url": item.get("url"),
            "attribution": item.get("attribution"),
        }
        for item in (observation.get("photos") or [])[:6]
        if item.get("url")
    ]
    return json.dumps({
        "id": observation.get("id"),
        "observed_on": observation.get("observed_on"),
        "quality_grade": observation.get("quality_grade"),
        "coordinates": (observation.get("geojson") or {}).get("coordinates"),
        "taxon_id": taxon.get("id"),
        "photos": photos,
        "place_guess": observation.get("place_guess"),
        "uri": observation.get("uri"),
    }, default=str, separators=(",", ":"))


def sync_observation_photos(sighting, observation, source_url):
    photo_data = [item for item in (observation.get("photos") or [])[:6] if item.get("url")]
    existing = {item.url: item for item in sighting.photos}
    sighting.photos[:] = [
        existing.get(item["url"]) or ObservationPhoto(url=item["url"])
        for item in photo_data
    ]
    for position, (photo, source_photo) in enumerate(zip(sighting.photos, photo_data)):
        photo.position = position
        photo.attribution = (source_photo.get("attribution") or "")[:300] or None
        photo.source_url = source_url


def import_observation_batch(db, observations, species_by_taxon_id, crawled_at):
    source_urls = [
        f"https://www.inaturalist.org/observations/{item['id']}"
        for item in observations
        if item.get("id")
    ]
    existing_sources = {
        item.source_url: item
        for item in db.query(CrawledSource)
        .options(joinedload(CrawledSource.sighting).selectinload(Sighting.photos))
        .filter(
            CrawledSource.source_name == SOURCE_NAME,
            CrawledSource.source_url.in_(source_urls),
        )
        .all()
    } if source_urls else {}
    importer = crawler_user(db)
    imported = 0
    updated = 0
    unchanged = 0
    skipped = 0

    for observation in observations:
        species = observation_species(observation, species_by_taxon_id)
        coordinates = (observation.get("geojson") or {}).get("coordinates")
        observation_id = observation.get("id")
        if not species or not coordinates or len(coordinates) < 2 or not observation_id:
            skipped += 1
            continue

        source_url = f"https://www.inaturalist.org/observations/{observation_id}"
        found_on = observation_date(observation)
        photo_url = ((observation.get("photos") or [{}])[0].get("url"))
        values = {
            "species_id": species.id,
            "latitude": coordinates[1],
            "longitude": coordinates[0],
            "found_on": found_on,
            "month": found_on.month if found_on else None,
            "place_name": (observation.get("place_guess") or "").strip()[:160] or None,
            "notes": f"Research-grade iNaturalist observation {observation_id}",
            "photo_url": photo_url,
            "source": SOURCE_NAME,
            "confidence_score": 90,
            "verified": True,
            "location_privacy": "approximate",
            "review_status": "approved",
            "review_notes": None,
            "reviewer_id": None,
            "reviewed_at": None,
        }
        source = existing_sources.get(source_url)
        sighting = source.sighting if source else None
        raw_data = compact_observation(observation)

        if sighting is None:
            sighting = Sighting(user_id=importer.id, **values)
            sync_observation_photos(sighting, observation, source_url)
            source = CrawledSource(
                sighting=sighting,
                source_name=SOURCE_NAME,
                source_url=source_url,
                raw_data=raw_data,
                crawled_at=crawled_at,
            )
            db.add_all([sighting, source])
            imported += 1
            continue

        changed = source.raw_data != raw_data or any(
            getattr(sighting, key) != value for key, value in values.items()
        )
        for key, value in values.items():
            setattr(sighting, key, value)
        sync_observation_photos(sighting, observation, source_url)
        source.raw_data = raw_data
        # A reconciliation can be older than the intervening incremental
        # imports. Never undo their evidence that the source was still present.
        source.crawled_at = max(source.crawled_at or crawled_at, crawled_at)
        if changed:
            updated += 1
        else:
            unchanged += 1

    importer.total_finds = db.query(func.count(Sighting.id)).filter(
        Sighting.user_id == importer.id,
        Sighting.review_status == "approved",
    ).scalar()
    db.flush()
    return {
        "imported": imported,
        "updated": updated,
        "unchanged": unchanged,
        "skipped": skipped,
    }


def retire_missing_observations(db, cycle_started_at, fetched_total, window_start=None, taxon_ids=None):
    active = or_(Sighting.verified.is_(True), Sighting.review_status == "approved")
    covered = Sighting.species_id.in_(
        select(Species.id).where(Species.inaturalist_taxon_id.in_(taxon_ids))
    ) if taxon_ids is not None else True
    tracked = db.query(func.count(CrawledSource.id)).join(
        Sighting, Sighting.id == CrawledSource.sighting_id
    ).filter(CrawledSource.source_name == SOURCE_NAME, active, covered)
    # Archived and out-of-window records accumulate over time. They are not
    # a valid denominator for testing a rolling-window upstream result.
    if window_start is not None:
        tracked = tracked.filter(Sighting.found_on >= window_start)
    tracked_count = tracked.scalar()
    if tracked_count >= 20 and fetched_total < tracked_count / 2:
        raise RuntimeError(
            "iNaturalist returned fewer than half of the previously tracked observations; "
            "refusing to retire records from a suspiciously small result set"
        )

    stale_ids = select(CrawledSource.sighting_id).where(
        CrawledSource.source_name == SOURCE_NAME,
        CrawledSource.crawled_at < cycle_started_at,
    )
    # Don't materialize all old observations and ORM relationships at once.
    # The scope filter also protects taxa registered after the scan started.
    return db.query(Sighting).filter(
        Sighting.id.in_(stale_ids), active, covered,
    ).update({
        Sighting.verified: False,
        Sighting.review_status: "rejected",
        Sighting.review_notes: "Outside the current 90-day research-grade iNaturalist window.",
    }, synchronize_session=False)


def _naive(value):
    if isinstance(value, datetime) and value.tzinfo is not None:
        return value.replace(tzinfo=None)
    return value


def run_still_in_flight(sync, now):
    """True only while an attempt may still be executing.

    A finished run, or one that stored last_error, must not block the retry
    Vercel issues after a cron failure. Comparing a timezone-aware clock to a
    naive one used to raise and fail the cron before any work.
    """
    if sync is None or sync.last_error or not sync.last_started_at:
        return False
    try:
        started = _naive(sync.last_started_at)
        succeeded = _naive(sync.last_succeeded_at)
        current = _naive(now)
        if succeeded and started <= succeeded:
            return False
        return current - started < IN_FLIGHT_WINDOW
    except TypeError:
        return False


def parse_cycle(sync):
    if not sync.last_result:
        return None
    try:
        result = json.loads(sync.last_result)
    except (TypeError, ValueError):
        return None
    if not isinstance(result, dict) or result.get("status") != "in_progress":
        return None
    try:
        return {
            **result,
            "cycle_started_at": datetime.fromisoformat(result["cycle_started_at"]),
            "window_start": date.fromisoformat(result["window_start"]),
        }
    except (KeyError, TypeError, ValueError):
        return None


def load_species(db):
    return {
        row.inaturalist_taxon_id: row
        for row in db.query(Species).filter(Species.inaturalist_taxon_id.is_not(None)).all()
    }


def previous_result(sync):
    try:
        result = json.loads(sync.last_result or "{}")
        return result if isinstance(result, dict) else {}
    except (TypeError, ValueError):
        return {}


def priority_taxa(db, taxon_ids, window_start):
    """Give taxa with no recent sourced sightings an early, bounded look."""
    present = {
        taxon for (taxon,) in db.query(Species.inaturalist_taxon_id).join(
            Sighting, Sighting.species_id == Species.id
        ).filter(
            Species.inaturalist_taxon_id.in_(taxon_ids),
            Sighting.source == SOURCE_NAME,
            Sighting.review_status == "approved",
            Sighting.found_on >= window_start,
        ).distinct()
    }
    return [taxon for taxon in taxon_ids if taxon not in present]


def save_reconcile_progress(db, sync, cycle, now):
    result = {
        **cycle,
        "status": "in_progress",
        "complete": False,
        "cycle_started_at": cycle["cycle_started_at"].isoformat(),
        "window_start": cycle["window_start"].isoformat(),
        "last_batch_at": now.isoformat(),
    }
    sync.last_result = json.dumps(result)
    db.commit()
    return result


def run_scheduled_import(db, force=False, client=None, sleeper=time.sleep, now=None,
                         page_budget=RECONCILE_MAX_PAGES):
    now = now or datetime.utcnow()
    sync = db.get(SourceSync, SOURCE_NAME)
    if sync is None:
        sync = SourceSync(source_name=SOURCE_NAME)
        db.add(sync)
        db.flush()

    if not force and run_still_in_flight(sync, now):
        return {"status": "skipped", "reason": "already_running"}

    species_by_taxon_id = load_species(db)
    taxon_ids = sorted(species_by_taxon_id)
    if not taxon_ids:
        raise RuntimeError("No iNaturalist taxon IDs are configured in the species catalogue")
    previous = previous_result(sync)
    # A cursor only describes the exact query that produced it. Older cycles
    # did not store their taxon IDs, so those cursors cannot be proved safe.
    scope_changed = bool(sync.last_result or sync.last_succeeded_at) and previous.get("taxon_ids") != taxon_ids
    cycle = None if scope_changed else parse_cycle(sync)
    next_run_at = sync.last_succeeded_at + SYNC_INTERVAL if sync.last_succeeded_at else None
    if not force and not scope_changed and cycle is None and next_run_at and now < next_run_at:
        return {
            "status": "skipped",
            "reason": "not_due",
            "last_succeeded_at": sync.last_succeeded_at.isoformat(),
            "next_run_at": next_run_at.isoformat(),
        }
    if cycle is None:
        window_start = (now - ROLLING_WINDOW).date()
        priority = priority_taxa(db, taxon_ids, window_start) if scope_changed else []
        cycle = {
            "cycle_started_at": now,
            "window_start": window_start,
            "taxon_ids": taxon_ids,
            "priority_remaining": priority,
            "priority_total": len(priority),
            "priority_imported": 0,
            "cursor": None,
            "fetched": 0,
            "available": 0,
            "imported": 0,
            "updated": 0,
            "unchanged": 0,
            "skipped": 0,
        }

    sync.last_started_at = now
    sync.last_error = None
    db.commit()

    owns_client = client is None
    client = client or httpx.Client(headers=REQUEST_HEADERS, timeout=25)
    deadline = time.monotonic() + RECONCILE_SECONDS
    try:
        pages_left = max(1, min(page_budget, RECONCILE_MAX_PAGES))
        requests_started = False
        result = None

        # On scope expansion, ask for up to one newest-ID page per sparse
        # taxon. This is an additive preview, separate from the full scan and
        # its retirement guard. A true zero is fine; the next taxon gets a turn.
        for _ in range(min(RECONCILE_PRIORITY_PAGES, pages_left)):
            remaining = cycle["priority_remaining"]
            if not remaining or time.monotonic() >= deadline:
                break
            if requests_started:
                sleeper(1.05)
            observations, _, _, _ = fetch_observations(
                client, [remaining[0]], cycle["window_start"],
                descending=True, max_pages=1, sleeper=sleeper,
            )
            requests_started = True
            batch = import_observation_batch(db, observations, species_by_taxon_id, crawled_at=now)
            cycle["priority_imported"] += batch["imported"]
            cycle["priority_remaining"] = remaining[1:]
            pages_left -= 1
            result = save_reconcile_progress(db, sync, cycle, now)

        complete = False
        while pages_left > 0 and time.monotonic() < deadline:
            if requests_started:
                sleeper(1.05)
            chunk = min(RECONCILE_CHUNK_PAGES, pages_left)
            observations, available, complete, cursor = fetch_observations(
                client, taxon_ids, cycle["window_start"], cursor=cycle["cursor"],
                descending=True, max_pages=chunk, sleeper=sleeper, deadline=deadline,
            )
            requests_started = True
            batch = import_observation_batch(
                db, observations, species_by_taxon_id, crawled_at=cycle["cycle_started_at"],
            )
            cycle["cursor"] = cursor
            cycle["fetched"] += len(observations)
            cycle["available"] = max(cycle["available"], available)
            for key in ("imported", "updated", "unchanged", "skipped"):
                cycle[key] += batch[key]
            pages_left -= chunk
            del observations
            if complete:
                break
            result = save_reconcile_progress(db, sync, cycle, now)
            db.expunge_all()
            sync = db.get(SourceSync, SOURCE_NAME)
            species_by_taxon_id = {
                key: species for key, species in load_species(db).items() if key in taxon_ids
            }

        if not complete:
            result = result or save_reconcile_progress(db, sync, cycle, now)
            print(json.dumps({"event": "inaturalist_reconciliation", **result}))
            return result

        retired = retire_missing_observations(
            db, cycle["cycle_started_at"], cycle["fetched"],
            window_start=cycle["window_start"], taxon_ids=taxon_ids,
        )
        result = {
            **cycle,
            "status": "ok",
            "complete": True,
            "cursor": None,
            "retired": retired,
            "priority_remaining": [],
            "last_batch_at": now.isoformat(),
            "cycle_started_at": cycle["cycle_started_at"].isoformat(),
            "window_start": cycle["window_start"].isoformat(),
            "last_succeeded_at": now.isoformat(),
            "next_run_at": (now + SYNC_INTERVAL).isoformat(),
        }
        sync.last_succeeded_at = now
        sync.last_result = json.dumps(result)
        db.commit()
        print(json.dumps({"event": "inaturalist_reconciliation", **result}))
        return result
    except Exception as error:
        db.rollback()
        sync = db.get(SourceSync, SOURCE_NAME)
        if sync is None:
            sync = SourceSync(source_name=SOURCE_NAME, last_started_at=now)
            db.add(sync)
        sync.last_error = f"{type(error).__name__}: {error}"[:2000]
        db.commit()
        raise
    finally:
        if owns_client:
            client.close()


def run_incremental_import(db, client=None, sleeper=time.sleep, now=None):
    """Refresh changed eligible records independently of the 90-day reconciliation.

    A frozen lower bound and descending ID cursor make a capped run resumable.
    Overlap catches indexing delays/updates that arrive behind the cursor. Missing,
    private and downgraded observations are retired only by full reconciliation.
    """
    now = now or datetime.utcnow()
    sync = db.get(SourceSync, INCREMENTAL_SOURCE)
    if sync is None:
        sync = SourceSync(source_name=INCREMENTAL_SOURCE)
        db.add(sync)
        db.flush()
    if run_still_in_flight(sync, now):
        return {"status": "skipped", "reason": "already_running"}
    species = load_species(db)
    taxon_ids = sorted(species)
    cycle = parse_cycle(sync)
    if cycle is None:
        try:
            previous = json.loads(sync.last_result or "{}")
        except (TypeError, ValueError):
            previous = {}
        covered = datetime.fromisoformat(previous["covered_through"]) if previous.get("covered_through") else now - timedelta(days=2)
        cycle = {
            "cycle_started_at": now, "window_start": (now - ROLLING_WINDOW).date(),
            "updated_since": (covered - timedelta(hours=2)).isoformat(),
            "cursor": None, "fetched": 0,
            "taxon_ids": taxon_ids,
        }
    elif cycle.get("taxon_ids") != taxon_ids:
        # Keep the frozen changed-since bound and do not advance coverage
        # across pages that belonged to a different catalogue.
        cycle.update(cursor=None, fetched=0, taxon_ids=taxon_ids)
    sync.last_started_at = now
    sync.last_error = None
    db.commit()
    owns_client = client is None
    client = client or httpx.Client(headers=REQUEST_HEADERS, timeout=25)
    try:
        if not species:
            raise RuntimeError("No iNaturalist taxon IDs are configured")
        # Fetch and import in chunks of MAX_PAGES_PER_RUN pages, committing the
        # cursor after each one. Holding the whole INCREMENTAL_MAX_PAGES budget
        # in memory at once killed the function (out of memory, 2026-12-10).
        pages_left = INCREMENTAL_MAX_PAGES
        cursor = cycle["cursor"]
        fetched = cycle["fetched"]
        available = None
        complete = False
        batch = {}
        while pages_left > 0 and not complete:
            chunk = min(MAX_PAGES_PER_RUN, pages_left)
            observations, chunk_available, complete, cursor = fetch_observations(
                client, taxon_ids, cycle["window_start"], cursor=cursor,
                updated_since=datetime.fromisoformat(cycle["updated_since"]),
                descending=True, sleeper=sleeper, max_pages=chunk,
            )
            if available is None:
                available = chunk_available
            chunk_batch = import_observation_batch(db, observations, species, crawled_at=now)
            for key, value in chunk_batch.items():
                batch[key] = batch.get(key, 0) + value
            fetched += len(observations)
            pages_left -= chunk
            del observations
            result = {
                **cycle, **batch, "status": "ok" if complete else "in_progress",
                "cycle_started_at": cycle["cycle_started_at"].isoformat(),
                "window_start": cycle["window_start"].isoformat(),
                "cursor": cursor, "fetched": fetched,
                "available": available, "last_batch_at": now.isoformat(),
                "complete": complete,
            }
            if complete:
                result["covered_through"] = cycle["cycle_started_at"].isoformat()
                sync.last_succeeded_at = now
            sync.last_result = json.dumps(result)
            db.commit()
            # Drop the imported rows from the session so the next chunk starts lean.
            db.expunge_all()
            sync = db.get(SourceSync, INCREMENTAL_SOURCE)
            species = load_species(db)
        print(json.dumps({"event": "inaturalist_incremental", **result}))
        return result
    except Exception as error:
        db.rollback()
        sync = db.get(SourceSync, INCREMENTAL_SOURCE)
        sync.last_error = f"{type(error).__name__}: {error}"[:2000]
        db.commit()
        raise
    finally:
        if owns_client:
            client.close()


if __name__ == "__main__":
    from app.database import SessionLocal

    session = SessionLocal()
    try:
        print(run_scheduled_import(session, force=True))
    finally:
        session.close()
