"""Visibility is a separate decision from stock quantity and from price."""

from dataclasses import dataclass
from typing import Literal

Availability = Literal["موجود", "ناموجود", "عدم نمایش"]
Visibility = Literal["inherit", "visible", "hidden"]


@dataclass(frozen=True)
class PublicAvailability:
    visible: bool
    status: Availability


def public_availability(
    status: Availability,
    override: Visibility = "inherit",
    *,
    is_draft: bool = False,
    archived: bool = False,
    required_fields_complete: bool = True,
) -> PublicAvailability:
    if status not in {"موجود", "ناموجود", "عدم نمایش"}:
        raise ValueError("invalid availability status")
    if override not in {"inherit", "visible", "hidden"}:
        raise ValueError("invalid visibility override")
    # Even a forced-visible override cannot expose incomplete or archived drafts.
    if is_draft or archived or not required_fields_complete or override == "hidden":
        return PublicAvailability(False, status)
    if status == "عدم نمایش":
        # A legacy hidden status has no reliable underlying stock status. Require an explicit
        # authorized status edit rather than guessing availability when forcing visibility.
        return PublicAvailability(False, status)
    return PublicAvailability(True, status)
