"""Local static server + allow-listed reverse proxy for the instructor WCF service.

This proxy contains no business logic and stores no data. It forwards only the five
documented v0.1 endpoints to 127.0.0.1:12345, avoiding browser CORS restrictions.
Run with: py dev-server.py
"""
import json
import sys
import secrets
import hmac
from local_auth import initialize, verify, USERS
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import Request, urlopen

HOST = "127.0.0.1"
PORT = 5500
COURSE_SERVICE = "http://127.0.0.1:12345"
ALLOWED_ENDPOINTS = {
    "getDevices",
    "getRecordByNo",
    "getRecordByDate",
    "getDeviceNo",
    "regDevice",
}


# Explicit, loopback-only course demonstration mode. These temporary passwords
# are independent of existing local account passwords and vanish at shutdown.
DEMO_ACCOUNTS = None

def make_demo_accounts():
    return [{"id": user_id, "account": account, "name": name, "role": role,
             "password": secrets.token_urlsafe(9)} for user_id, account, name, role in USERS]

def verify_login(account, password):
    if DEMO_ACCOUNTS is None:
        return verify(account, password)
    if not isinstance(account, str) or not isinstance(password, str):
        return None
    return next((row["id"] for row in DEMO_ACCOUNTS
                 if row["account"] == account.strip().lower()
                 and hmac.compare_digest(row["password"].encode(), password.encode())), None)

class AppHandler(SimpleHTTPRequestHandler):
    def local_request(self):
        return (self.client_address[0] == HOST
                and self.headers.get("Host") in ("127.0.0.1:5500", "localhost:5500")
                and self.headers.get("Origin") in (None, "http://127.0.0.1:5500", "http://localhost:5500")
                and self.headers.get("Sec-Fetch-Site") not in ("cross-site", "same-site"))

    def send_json(self, data, status=200):
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        if self.path != "/local-auth/login":
            self.send_error(404)
            return
        if not self.local_request():
            self.send_error(403)
            return
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= 2048:
                raise ValueError("invalid request size")
            data = json.loads(self.rfile.read(size))
            user_id = verify_login(data.get("account"), data.get("password"))
        except (ValueError, OSError, AttributeError):
            user_id = None
        body = json.dumps({"id": user_id} if user_id else {"error": "账号或密码错误。"}, ensure_ascii=False).encode("utf-8")
        self.send_response(200 if user_id else 401)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def protected_path(self):
        from urllib.parse import unquote
        from pathlib import Path
        path = Path(self.translate_path(self.path)).resolve()
        root = Path(__file__).resolve().parent
        return path == root / ".local" or root / ".local" in path.parents

    def do_HEAD(self):
        if self.protected_path():
            self.send_error(403)
            return
        super().do_HEAD()

    def do_GET(self):
        if self.protected_path():
            self.send_error(403)
            return
        parsed = urlsplit(self.path)
        if parsed.path == "/local-auth/demo-accounts":
            if DEMO_ACCOUNTS is None or not self.local_request():
                self.send_error(404)
                return
            self.send_json({"accounts": DEMO_ACCOUNTS})
            return
        if parsed.path.startswith("/course-api/"):
            endpoint = parsed.path.removeprefix("/course-api/").strip("/")
            # A bare /course-api/ is a read-only health check.
            if not endpoint:
                endpoint = "getDevices"
                parsed_query = "page=1&pageSize=1"
            else:
                parsed_query = parsed.query
            if endpoint not in ALLOWED_ENDPOINTS:
                self.send_error(404, "Unsupported course API endpoint")
                return
            target = f"{COURSE_SERVICE}/{endpoint}"
            if parsed_query:
                target += "?" + parsed_query
            request = Request(
                target,
                headers={"Accept": self.headers.get("Accept", "application/json, application/xml, */*")},
                method="GET",
            )
            try:
                with urlopen(request, timeout=8) as response:
                    body = response.read()
                    content_type = response.headers.get("Content-Type", "application/json; charset=utf-8")
                    status = response.status
            except HTTPError as error:
                body = error.read()
                content_type = error.headers.get("Content-Type", "text/plain; charset=utf-8")
                status = error.code
            except (URLError, TimeoutError) as error:
                message = f"Course service unavailable: {error}".encode("utf-8")
                self.send_response(502)
                self.send_header("Content-Type", "text/plain; charset=utf-8")
                self.send_header("Content-Length", str(len(message)))
                self.end_headers()
                self.wfile.write(message)
                return

            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)
            return

        super().do_GET()


if __name__ == "__main__":
    if "--demo-accounts" in sys.argv:
        DEMO_ACCOUNTS = make_demo_accounts()
        print("Local course demonstration: temporary passwords are shown on the login page.")
    else:
        initialize(reset="--reset-accounts" in sys.argv)
    print(f"Frontend: http://{HOST}:{PORT}")
    print(f"Course service proxy: http://{HOST}:{PORT}/course-api/")
    print("Proxy ready. Health check: http://127.0.0.1:5500/course-api/")
    print("Instructor service target: http://127.0.0.1:12345/getDevices?page=1&pageSize=1")
    ThreadingHTTPServer((HOST, PORT), AppHandler).serve_forever()

