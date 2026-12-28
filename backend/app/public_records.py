"""Exclude the original illustrative Utah entries without altering stored records.

The old database predates the opt-in demo seed. Match the original text together
with its source or location. IS NOT TRUE keeps rows with missing optional fields.
"""
from sqlalchemy import and_, or_

from app.models import CommunityEvent, CommunityFind, ForageClub, Sighting


def exclude_demo_sightings():
    return and_(
        Sighting.source == "field desk",
        Sighting.found_on.is_(None),
        Sighting.notes.in_((
            "Seed observation for the Utah field catalogue.",
            "Seed observation from the original Utah field catalogue.",
        )),
    ).is_not(True)


def exclude_demo_finds():
    return or_(
        and_(CommunityFind.title == "Morels after a Wasatch burn",
             CommunityFind.region == "Wasatch Front",
             CommunityFind.summary == "A reviewed seasonal report from mixed aspen and conifer habitat."),
        and_(CommunityFind.title == "Boletes in the high Uintas",
             CommunityFind.region == "Uinta Mountains",
             CommunityFind.summary == "Research and community observations increased after sustained monsoon moisture."),
    ).is_not(True)


def exclude_demo_events():
    return or_(
        and_(CommunityEvent.title == "Beginner mushroom field walk",
             CommunityEvent.location_name == "Wasatch Front trailhead",
             CommunityEvent.organizer == "Mushroom Field Desk",
             CommunityEvent.description == "A leave-no-trace identification walk; exact meeting point is shared after registration."),
        and_(CommunityEvent.title == "Late-summer bolete survey",
             CommunityEvent.location_name == "Uinta Mountains",
             CommunityEvent.organizer == "Volunteer survey team",
             CommunityEvent.description == "Document habitat, elevation, and field marks for the public record."),
    ).is_not(True)


def exclude_demo_groups():
    return or_(
        and_(ForageClub.name == "Utah Mushroom Society", ForageClub.region == "Statewide",
             ForageClub.description == "Local education, identification practice, and responsible foraging."),
        and_(ForageClub.name == "Wasatch Field Table", ForageClub.region == "Wasatch Front",
             ForageClub.description == "Informal field walks focused on observation and habitat literacy."),
    ).is_not(True)
