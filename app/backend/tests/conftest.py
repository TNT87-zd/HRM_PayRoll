"""Test doubles shared by every backend test module."""
from datetime import datetime
from pathlib import Path
import sys

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from hrm.core import VN


class FakeClock:
    """The app's clock in tests: time moves only when the test sets it."""

    def __init__(self, now):
        self.set(now)

    def set(self, now):
        # A naive datetime would be read in the machine's local timezone.
        if now.tzinfo is None:
            raise ValueError("FakeClock needs a timezone-aware datetime")
        self._now = now

    def __call__(self):
        return self._now


@pytest.fixture
def clock():
    """Clock that app fixtures pass to create_app; starts at 10:00, inside shift slot A (07–15)."""
    return FakeClock(datetime(2026, 11, 10, 10, 0, tzinfo=VN))
