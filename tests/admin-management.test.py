"""Course registrations cannot be modified by local administrator actions."""
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import local_booking as booking

with TemporaryDirectory() as tmp, patch.object(booking, "FILE", Path(tmp)/"workspace.json"):
    for role in ("user", "admin"):
        try:
            booking.domain("reservations", "PATCH", {"id":"eq.r1"},
                           {"status":"cancelled"}, {"id":"x","role":role}, "")
        except PermissionError:
            pass
        else:
            raise AssertionError("course reservations cannot be modified locally")
print("PASS: local cancellation is unavailable to users and administrators")
