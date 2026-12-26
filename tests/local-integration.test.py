"""Verify the real loopback proxy and temporary login against an isolated course fixture."""
import json
import subprocess
import sys
import time
from datetime import date, timedelta
from tempfile import TemporaryDirectory
import os
from http.cookiejar import CookieJar
from urllib.request import build_opener, HTTPCookieProcessor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlsplit
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
BASE = "http://127.0.0.1:5500"
DAY = (date.today()+timedelta(days=7)).isoformat()
OTHER = (date.today()+timedelta(days=8)).isoformat()
DEVICES = [{"No": "D-01", "Name": "打印设备", "UseCount": 3}]
REGISTRATIONS = []


class CourseFixture(BaseHTTPRequestHandler):
    def do_GET(self):
        parts = urlsplit(self.path)
        params = parse_qs(parts.query)
        endpoint = parts.path.rsplit("/", 1)[-1]
        if endpoint == "getDevices":
            result = DEVICES if params.get("page") == ["1"] else []
        elif endpoint == "getDeviceNo":
            result = ["D-01"]
        elif endpoint in ("getRecordByDate", "getRecordByNo"):
            result = REGISTRATIONS
        elif endpoint == "regDevice":
            assert params["No"] == ["D-01"]
            REGISTRATIONS.extend({"No": "D-01", "UseDate": day, "RegTime": DAY} for day in params["UseDates"][0].split(","))
            result = []
        else:
            self.send_error(404)
            return
        payload = json.dumps(result, ensure_ascii=False).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def log_message(self, *args):
        pass


opener=build_opener(HTTPCookieProcessor(CookieJar()))
def request(path, data=None, client=None):
    payload = json.dumps(data).encode() if data is not None else None
    req = Request(BASE + path, data=payload, headers={"Content-Type": "application/json"})
    with (client or opener).open(req, timeout=15) as res:
        return json.loads(res.read())


def run():
    # Binding fails immediately if a real teacher service is running. Never replace it.
    fixture = ThreadingHTTPServer(("127.0.0.1", 12345), CourseFixture)
    thread = Thread(target=fixture.serve_forever, daemon=True)
    thread.start()
    temp=TemporaryDirectory()
    env=dict(os.environ,CAMPUS_WORKSPACE_FILE=str(Path(temp.name)/"workspace.json"),CAMPUS_ACCOUNT_DIR=temp.name)
    server = subprocess.Popen([sys.executable, "dev-server.py", "--demo-accounts"], cwd=ROOT, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        time.sleep(0.7)
        assert server.poll() is None, "Frontend port is already occupied."
        accounts = request("/local-auth/demo-accounts")["accounts"]
        assert len(accounts) == 5
        for account in accounts:
            result = request("/local-auth/login", {"account": account["account"], "password": account["password"]})
            assert result["id"] == account["id"]
        def fails(path,data,status):
            try:request(path,data)
            except HTTPError as e:assert e.code==status,(e.code,e.read())
            else:raise AssertionError("Request should fail")
        request("/local-auth/logout",{})
        fails("/local-booking",{},401)
        fails("/course-api/getDevices?page=1&pageSize=5",None,401)
        admin=next(a for a in accounts if a["role"]=="admin")
        request("/local-auth/login",admin)
        def rule(body):return request("/local-domain",dict(table="equipment",method="PATCH",query={"device_no":"eq.D-01"},body=body))
        rule(dict(open_hours="每天 09:00—18:00",max_duration_minutes=90,status="disabled"))
        request("/local-auth/signup",dict(account="newstudent",name="新用户",password="test-only-123"))
        assert request("/local-auth/me")["user"]["displayName"]=="新用户"
        data=dict(deviceId="D-01",dates=[DAY],startTime="10:00",endTime="11:00")
        fails("/local-booking",data,400)
        fails("/local-domain",dict(table="equipment",method="PATCH",query={"device_no":"eq.D-01"},body={"status":"available"}),403)
        request("/local-auth/login",admin);rule(dict(status="available"))
        request("/local-domain",dict(table="maintenance_windows",method="POST",body=dict(device_no="D-01",date=OTHER,note="例行维护")))
        request("/local-auth/login",dict(account="newstudent",password="test-only-123"))
        fails("/local-booking",dict(data,endTime="12:00"),400)
        fails("/local-booking",dict(data,startTime="08:00"),400)
        fails("/local-booking",dict(data,dates=[OTHER]),400)
        assert not REGISTRATIONS
        assert request("/course-api/getDevices?page=1&pageSize=1000")==DEVICES
        assert request("/course-api/getDeviceNo")==["D-01"]
        result=request("/local-booking",data)
        assert result["items"][0]["owner_name"]=="新用户"
        assert result["items"][0]["duration_minutes"]==60
        assert len(REGISTRATIONS)==1
        assert request("/course-api/getRecordByDate?date="+DAY+"&page=1&pageSize=5")==REGISTRATIONS
        assert request("/course-api/getRecordByNo?no=D-01&start="+DAY+"&end="+DAY)==REGISTRATIONS
        assert request("/local-domain",dict(table="booking_metadata",method="GET"))[0]["owner_name"]=="新用户"
        fails("/local-booking",data,409)
        fails("/course-api/regDevice?No=D-01&UseDates="+DAY,None,403)
        # Independent browser sessions: owner, requester and unrelated third account.
        owner=opener
        requester=build_opener(HTTPCookieProcessor(CookieJar()))
        outsider=build_opener(HTTPCookieProcessor(CookieJar()))
        student=next(a for a in accounts if a["id"]=="u2")
        third=next(a for a in accounts if a["id"]=="u3")
        request("/local-auth/login",student,requester)
        request("/local-auth/login",third,outsider)
        def chat(client,action,**args):
            return request("/local-messaging",dict(action=action,**args),client)
        rid=result["items"][0]["id"]
        chat(owner,"coordination",reservation_id=rid,allow=True)
        assert any(r["id"]==rid for r in chat(requester,"slots"))
        c=chat(requester,"start",reservation_id=rid)
        cid=c["id"]
        assert cid==chat(requester,"start",reservation_id=rid)["id"]
        chat(requester,"send",conversation_id=cid,body="可以调整预约吗？",sender_id="u3")
        assert chat(owner,"inbox")[0]["unread"]==1
        assert chat(outsider,"inbox")==[]
        try: chat(outsider,"thread",conversation_id=cid)
        except HTTPError as e: assert e.code==403
        else: raise AssertionError("Outsider must not see messages")
        try: chat(outsider,"send",conversation_id=cid,body="test")
        except HTTPError as e: assert e.code==403
        else: raise AssertionError("Outsider must not send")
        assert chat(owner,"thread",conversation_id=cid)["messages"][0]["sender_id"]=="u2"
        assert chat(owner,"inbox")[0]["unread"]==0
        chat(owner,"send",conversation_id=cid,body="可以，明天沟通。")
        assert chat(requester,"inbox")[0]["unread"]==1
        assert len(chat(requester,"thread",conversation_id=cid)["messages"])==2
        chat(owner,"coordination",reservation_id=rid,allow=False)
        assert not any(r["id"]==rid for r in chat(outsider,"slots"))
        # Demo slots are server-owned and do not change course registrations.
        demo=next(r for r in chat(outsider,"slots") if r["source"]=="demo_coordination")
        dc=chat(outsider,"start",reservation_id=demo["id"])
        chat(outsider,"send",conversation_id=dc["id"],body="演示协调测试")
        demo_owner=build_opener(HTTPCookieProcessor(CookieJar()))
        request("/local-auth/login",next(a for a in accounts if a["id"]==demo["owner_id"]),demo_owner)
        assert any(r["id"]==dc["id"] and r["unread"]==1 for r in chat(demo_owner,"inbox"))
        assert len(REGISTRATIONS)==1
        print("PASS: independent account messaging, unread/read, reply, participant isolation, shared demo slots")
        fixture.shutdown()
        fixture.server_close()
        try:
            request("/course-api/getDevices?page=1&pageSize=5")
        except HTTPError as error:
            assert error.code == 502
        else:
            raise AssertionError("Disconnected service must return 502.")
        print("PASS: mandatory login, signup, five accounts, admin permissions, actual booking, rules, maintenance, ownership, conflicts, offline")
    finally:
        server.terminate()
        server.wait(timeout=5)
        temp.cleanup()
        fixture.shutdown()
        fixture.server_close()


if __name__ == "__main__":
    run()
