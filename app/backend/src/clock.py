"""The app's source of "now": create_app takes a clock so tests can set the time."""
from collections.abc import Callable
from datetime import datetime, timezone

# Returns the current instant as a timezone-aware datetime.
Clock = Callable[[], datetime]


def system_clock() -> datetime:
    return datetime.now(timezone.utc)
