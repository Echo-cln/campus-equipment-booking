"""Verify the real loopback proxy and temporary login against an isolated course fixture."""
import json
import subprocess
import sys
import time
from datetime import date
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlsplit
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
BASE = "http://127.0.0.1:5500"
DAY = date.today().isoformat()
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


def request(path, data=None):
    payload = json.dumps(data).encode() if data is not None else None
    req = Request(BASE + path, data=payload, headers={"Content-Type": "application/json"})
    with urlopen(req, timeout=3) as res:
        return json.loads(res.read())


def run():
    # Binding fails immediately if a real teacher service is running. Never replace it.
    fixture = ThreadingHTTPServer(("127.0.0.1", 12345), CourseFixture)
    thread = Thread(target=fixture.serve_forever, daemon=True)
    thread.start()
    server = subprocess.Popen([sys.executable, "dev-server.py", "--demo-accounts"], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        time.sleep(0.7)
        assert server.poll() is None, "Frontend port is already occupied."
        accounts = request("/local-auth/demo-accounts")["accounts"]
        assert len(accounts) == 5
        for account in accounts:
            result = request("/local-auth/login", {"account": account["account"], "password": account["password"]})
            assert result["id"] == account["id"]
        assert request("/course-api/getDevices?page=1&pageSize=1000") == DEVICES
        assert request("/course-api/getDeviceNo") == ["D-01"]
        assert request("/course-api/regDevice?No=D-01&UseDates=" + DAY) == []
        assert request("/course-api/getRecordByDate?date=" + DAY + "&page=1&pageSize=5") == REGISTRATIONS
        assert request("/course-api/getRecordByNo?no=D-01&start=" + DAY + "&end=" + DAY) == REGISTRATIONS
        fixture.shutdown()
        fixture.server_close()
        try:
            request("/course-api/getDevices?page=1&pageSize=5")
        except HTTPError as error:
            assert error.code == 502
        else:
            raise AssertionError("Disconnected service must return 502.")
        print("PASS: five local logins, five teacher endpoints through actual HTTP proxy, offline error signaling")
    finally:
        server.terminate()
        server.wait(timeout=5)
        fixture.shutdown()
        fixture.server_close()


if __name__ == "__main__":
    run()
