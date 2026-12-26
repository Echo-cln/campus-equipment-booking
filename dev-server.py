"""Local static server + allow-listed reverse proxy for the instructor WCF service.

This server verifies local accounts, stores booking rules and metadata, and forwards
the documented v0.1 requests to 127.0.0.1:12345.
Run with: py dev-server.py
"""
import json
import sys
import secrets
import hmac
from local_auth import initialize, verify, USERS, register, profile
from local_booking import LOCK, domain, book, messaging
from http.cookies import SimpleCookie
from urllib.error import URLError
SESSIONS = {}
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
    found = next((row["id"] for row in DEMO_ACCOUNTS
                 if row["account"] == account.strip().lower()
                 and hmac.compare_digest(row["password"].encode(), password.encode())), None)
    if found: return found
    from local_auth import ACCOUNTS
    if ACCOUNTS.exists() and account.strip().lower() not in {u[1] for u in USERS}: return verify(account,password)
    return None

class AppHandler(SimpleHTTPRequestHandler):
    def local_request(self):
        return (self.client_address[0] == HOST
                and self.headers.get("Host") in ("127.0.0.1:5500", "localhost:5500")
                and self.headers.get("Origin") in (None, "http://127.0.0.1:5500", "http://localhost:5500")
                and self.headers.get("Sec-Fetch-Site") not in ("cross-site", "same-site"))

    def send_json(self, data, status=200, cookie=None):
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        if cookie: self.send_header("Set-Cookie",cookie)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def token(self):
        try:
            cookie=SimpleCookie(self.headers.get("Cookie",""))
            return cookie["campus_session"].value if "campus_session" in cookie else ""
        except Exception: return ""

    def user(self):
        return SESSIONS.get(self.token())

    def do_POST(self):
        if not self.local_request():
            self.send_json({"error":"请求来源无效。"},403);return
        try:
            size=int(self.headers.get("Content-Length","0"))
            if not 0 < size <= 65536: raise ValueError("请求无效。")
            data=json.loads(self.rfile.read(size))
            if self.path in ("/local-auth/login","/local-auth/signup"):
                with LOCK:
                    if self.path.endswith("signup"):
                        user=register(str(data.get("account","")).strip().lower(),data.get("name"),data.get("password"))
                    else:
                        user=profile(verify_login(data.get("account"),data.get("password")))
                    if not user:self.send_json({"error":"账号或密码错误。"},401);return
                    SESSIONS.pop(self.token(),None)
                    token=secrets.token_urlsafe(32);SESSIONS[token]=user
                self.send_json({"id":user["id"],"user":user},cookie="campus_session="+token+"; Path=/; HttpOnly; SameSite=Strict");return
            if self.path=="/local-auth/logout":
                SESSIONS.pop(self.token(),None)
                self.send_json({},cookie="campus_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict");return
            user=self.user()
            if not user:self.send_json({"error":"请先登录。"},401);return
            if self.path=="/local-booking":
                result=book(data,user,COURSE_SERVICE)
                self.send_json(result,409 if "error" in result else 200);return
            if self.path=="/local-messaging":
                self.send_json(messaging(data.get("action"),data,user,COURSE_SERVICE,DEMO_ACCOUNTS is not None));return
            if self.path=="/local-domain":
                table=data.get("table")
                if table not in ("equipment","maintenance_windows","reservations","booking_metadata"):raise ValueError("记录类型无效。")
                self.send_json(domain(table,data.get("method"),data.get("query",{}),data.get("body",{}),user,COURSE_SERVICE,DEMO_ACCOUNTS is not None));return
            self.send_json({"error":"未找到接口。"},404)
        except PermissionError as error:self.send_json({"error":str(error)},403)
        except (ValueError,TypeError,KeyError,AttributeError) as error:self.send_json({"error":str(error)},400)
        except (URLError,TimeoutError,OSError) as error:self.send_json({"error":"设备服务或本地存储暂不可用，请检查记录后重试。"},502)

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
        if parsed.path == "/local-auth/me":
            user=self.user()
            self.send_json({"user":user},200 if user else 401);return
        if parsed.path.startswith("/course-api/"):
            endpoint = parsed.path.removeprefix("/course-api/").strip("/")
            if endpoint=="regDevice":
                self.send_json({"error":"请通过登录后的预约表单提交。"},403);return
            if endpoint and not self.user():
                self.send_json({"error":"请先登录。"},401);return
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

