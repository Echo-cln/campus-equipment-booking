"""Exercise course response handling with isolated records and a stub course service."""
import sys
from datetime import date, timedelta
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import local_booking as booking

def run():
    future=(date.today()+timedelta(days=7)).isoformat()
    user={"id":"u1","displayName":"测试用户","role":"user"}
    admin={"id":"a1","role":"admin"}
    with TemporaryDirectory() as tmp, patch.object(booking,"FILE",Path(tmp)/"records.json"):
        db=booking.read()
        db["equipment"]["D-01"]={"status":"disabled","open_hours":"工作日 09:00—10:00","max_duration_minutes":30}
        db["maintenance_windows"].append({"device_no":"D-01","date":future})
        booking.save(db)
        calls=[]
        def course(base, endpoint, **params):
            calls.append(endpoint)
            if endpoint=="getDeviceNo":return ["D-01"]
            if endpoint=="getRecordByNo":return []
            if endpoint=="regDevice":return []
            raise AssertionError(endpoint)
        with patch.object(booking,"upstream",side_effect=course):
            result=booking.book({"deviceId":"D-01","dates":[future]},user,"")
            assert result["items"][0]["status"]=="confirmed"
            assert result["items"][0]["duration_minutes"] is None
            assert calls==["getDeviceNo","getRecordByNo","regDevice"]
        try:
            booking.domain("reservations","PATCH",{"id":"eq."+result["items"][0]["id"]},{"status":"cancelled"},admin,"")
        except PermissionError:pass
        else:raise AssertionError("课程登记不得本地撤销")
    with TemporaryDirectory() as tmp, patch.object(booking,"FILE",Path(tmp)/"records.json"):
        def unknown(base, endpoint, **params):
            if endpoint=="getDeviceNo":return ["D-01"]
            if endpoint=="getRecordByNo":return []
            if endpoint=="regDevice":return {"unexpected":"value"}
        with patch.object(booking,"upstream",side_effect=unknown):
            result=booking.book({"deviceId":"D-01","dates":[future]},user,"")
            assert "无法核实" in result["error"]
            assert booking.read()["reservations"]==[]
    print("PASS: natural-day acknowledged response, unknown response and no cancellation")

if __name__=="__main__":run()
