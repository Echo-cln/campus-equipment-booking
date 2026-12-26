"""Isolated tests for administrator changes and private notifications."""
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from datetime import date, timedelta
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import local_booking as booking

def run():
    with TemporaryDirectory() as tmp, patch.object(booking,"FILE",Path(tmp)/"workspace.json"):
        day=(date.today()+timedelta(days=7))
        while day.weekday()>4:day+=timedelta(days=1)
        day=day.isoformat()
        row=dict(id="r1",owner_id="u1",owner_name="用户一",device_no="D-01",date=day,
            start_time="10:00",end_time="12:00",starts_at=day+"T10:00",ends_at=day+"T12:00",
            duration_minutes=120,status="confirmed",allow_coordination=True)
        db=booking.read();db["reservations"].append(row);booking.save(db)
        admin={"id":"a1","role":"admin"};user={"id":"u1","role":"user"};other={"id":"u2","role":"user"}
        def change(body,actor=admin):
            return booking.domain("reservations","PATCH",{"id":"eq.r1"},body,actor,"")
        try:change({"status":"cancelled","reason":"维护"},user)
        except PermissionError:pass
        else:raise AssertionError("user may not manage")
        change({"start_time":"13:00","end_time":"14:00","reason":"调整安排"})
        notices=booking.messaging("notifications",{},user,"")
        assert len(notices)==1 and notices[0]["title"]=="预约时段已调整"
        assert not booking.messaging("notifications",{},other,"")
        try:booking.messaging("read_notification",{"id":notices[0]["id"]},other,"")
        except PermissionError:pass
        else:raise AssertionError("notification privacy")
        booking.messaging("read_notification",{"id":notices[0]["id"]},user,"")
        change({"status":"cancelled","reason":"设备维护"})
        assert booking.read()["reservations"][0]["status"]=="cancelled"
        assert len(booking.messaging("notifications",{},user,""))==2
    print("PASS: admin adjustment, revocation, notification ownership and read state")

if __name__=="__main__":run()
