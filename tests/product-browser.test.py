"""Browser integration test using a controlled API fixture, never production data.
Run: python tests/product-browser.test.py (requires Playwright and Chromium).
"""
from datetime import date, timedelta
from pathlib import Path
from subprocess import Popen
from urllib.parse import urlparse, parse_qs
import json, time, os
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
today = date.today()
future = (today + timedelta(days=2)).isoformat()
past = (today - timedelta(days=1)).isoformat()
devices = [{"No": f"D-{i:02}", "Name": f"共享设备 {i}", "UseCount": i} for i in range(1, 9)]
registered = [{"No": "D-01", "UseDate": today.isoformat(), "RegTime": today.isoformat()+"T09:00:00"}]
writes = []
user = {"id":"u1","email":"student1","displayName":"林知远","role":"user"}
admin = {"id":"a1","email":"admin","displayName":"设备管理员","role":"admin"}
session = None
metadata=[]
offline = False
conflict = False

def fixture(route):
    global conflict
    parsed = urlparse(route.request.url)
    qs = parse_qs(parsed.query)
    endpoint = parsed.path.split("/")[-1]
    if offline:
        route.fulfill(status=502, body="offline")
        return
    if endpoint == "getDevices": data = devices if qs.get("page",["1"])[0]=="1" else []
    elif endpoint == "getRecordByNo": data = [r for r in registered if r["No"]==qs["no"][0]]
    elif endpoint == "getRecordByDate": data = [r for r in registered if r["UseDate"]==qs["date"][0]]
    elif endpoint == "getDeviceNo": data = [d["No"] for d in devices]
    elif endpoint == "regDevice":
        writes.append(qs)
        if conflict:
            data = [future]
        else:
            registered.extend({"No": qs["No"][0], "UseDate": day, "RegTime":today.isoformat()+"T10:00:00"} for day in qs["UseDates"][0].split(","))
            data = []
    else: raise AssertionError(endpoint)
    route.fulfill(content_type="application/json",body=json.dumps(data))

server = Popen(["python","dev-server.py"],cwd=ROOT)
try:
    time.sleep(.6)
    with sync_playwright() as p:
        chromium=os.environ.get("CHROMIUM_PATH","/usr/bin/chromium")
        browser=p.chromium.launch(executable_path=chromium,headless=True,args=["--no-sandbox"])
        page=browser.new_page(viewport={"width":1440,"height":960})
        errors=[]
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.route("**/course-api/**",fixture)
        page.route("https://**/*",lambda route: route.abort())
        # HTTP integration test covers the real backend; here isolate layout and interactions.
        def local(route):
            global session
            path=urlparse(route.request.url).path
            body=route.request.post_data_json if route.request.method=="POST" else {}
            status=200
            if path.endswith("/me"):
                data={"user":session};status=200 if session else 401
            elif path.endswith("/demo-accounts"):
                data={"accounts":[{"account":"admin","name":"设备管理员","role":"admin","password":"fixture-only"}]}
            elif path.endswith("/login"):
                session=admin if body["account"]=="admin" else user;data={"id":session["id"],"user":session}
            elif path.endswith("/logout"):
                session=None;data={}
            elif path.endswith("/local-domain"):
                data=metadata if body["table"]=="booking_metadata" else []
            elif path.endswith("/local-booking"):
                if conflict:
                    data={"error":"日期已被占用","conflicts":[future]};status=409
                else:
                    writes.append(body)
                    for day in body["dates"]:
                        reg=today.isoformat()+"T10:00:00"
                        registered.append({"No":body["deviceId"],"UseDate":day,"RegTime":reg})
                        metadata.append({"device_no":body["deviceId"],"date":day,"registration_raw":reg,"start_time":body["startTime"],"end_time":body["endTime"],"duration_minutes":60,"owner_name":session["displayName"]})
                    data={"items":[]}
            else:raise AssertionError(path)
            route.fulfill(status=status,content_type="application/json",body=json.dumps(data))
        for pattern in ("**/local-auth/**","**/local-domain","**/local-booking"):page.route(pattern,local)
        page.goto("http://127.0.0.1:5500")
        expect(page.locator("#loginScreen")).to_be_visible()
        expect(page.locator("#guestEntry")).to_have_count(0)
        page.locator('[data-auth-action="signup"]').click()
        expect(page.locator("#authDisplayName")).to_be_visible()
        page.locator('[data-auth-action="login"]').click()
        page.locator("#loginAccount").fill("student1")
        page.locator("#loginPassword").fill("fixture-only")
        page.locator("#authSubmit").click()
        expect(page.locator("#deviceCount")).to_have_text("8 件设备")
        expect(page.locator("#usageRows")).to_contain_text("D-01")
        expect(page.locator("#loginScreen")).to_be_hidden()
        expect(page.locator(".calendar-day.has-booking")).to_have_count(1)
        page.locator('[data-view="week"]').click()
        expect(page.locator(".calendar-day")).to_have_count(7)
        page.locator('[data-view="day"]').click()
        expect(page.locator(".calendar-day")).to_have_count(1)
        page.locator('[data-view="month"]').click()
        expect(page.locator(".calendar-day")).to_have_count(42)
        page.locator('[data-history="D-01"]').click()
        expect(page.locator("#usageTitle")).to_have_text("设备登记历史")
        expect(page.locator("#usageRows")).to_contain_text("登记时间")
        page.locator("#backToDaily").click()
        expect(page.locator("#usageTitle")).to_have_text("当日使用登记")
        page.locator('[data-usage="idle"]').click()
        expect(page.locator("#usageRows")).to_contain_text("D-02")
        expect(page.locator("#usageNext")).to_be_enabled()
        page.locator("#usageNext").click()
        expect(page.locator("#usageRows")).to_contain_text("D-08")
        page.locator('[data-usage="used"]').click()
        expect(page.locator("#usageRows")).to_contain_text("D-01")
        page.locator('a[href="#devices"]').click()
        expect(page.locator(".main-panel")).to_be_hidden()
        expect(page.locator("#devices")).to_be_visible()
        expect(page.locator("#deviceList .device-card")).to_have_count(8)
        expect(page.locator("#devicePagination")).to_be_hidden()
        page.locator("#deviceSearch").fill("D-08")
        expect(page.locator("#deviceCount")).to_have_text("1 件设备")
        page.locator("#deviceSearch").fill("")
        expect(page.locator("#deviceCount")).to_have_text("8 件设备")
        page.locator("#adminViewButton").click()
        expect(page.locator("#loginScreen")).to_be_visible()
        expect(page.locator("#quickAccounts")).to_be_visible()
        expect(page.locator("#loginAccount")).to_have_value("admin")
        page.locator("#quickAccountList button").click()
        expect(page.locator("#adminPanel")).to_be_visible()
        expect(page.locator("#selectedDeviceTotal")).to_have_text("8")
        expect(page.locator("#selectedUsageTotal")).to_have_text("36")
        expect(page.locator("#exportStats")).to_be_enabled()
        expect(page.locator("#adminAccountButton")).to_have_count(0)
        expect(page.locator("#adminAccountRecords .compact-record")).to_have_count(11)
        page.locator("#clearSelection").click()
        page.locator(".admin-device-row input").first.check()
        page.locator("#statsNext").click()
        page.locator(".admin-device-row input").first.check()
        expect(page.locator("#selectedDeviceTotal")).to_have_text("2")
        page.locator("#userViewButton").click()
        expect(page.locator("#adminPanel")).to_be_hidden()
        # Use date picker validation even if a past date is injected directly.
        page.locator("#reserveButton").click()
        expect(page.locator("#submitBooking")).to_be_enabled()
        expect(page.locator("#bookingRegistrant")).to_have_text("设备管理员")
        expect(page.locator("#bookingDuration")).to_have_text("60 分钟")
        expect(page.locator("#bookingDatePicker")).to_have_attribute("min",today.isoformat())
        page.locator("#bookingDatePicker").fill(past)
        page.locator("#addBookingDate").click()
        expect(page.locator("#bookingMessage")).to_contain_text("过期")
        assert not writes
        page.locator("#selectedDates button").first.click()
        page.locator("#bookingDatePicker").fill(future)
        page.locator("#addBookingDate").click()
        page.locator("#addBookingDate").click()
        expect(page.locator("#selectedDates button")).to_have_count(1)
        conflict=True
        page.locator("#submitBooking").click()
        expect(page.locator("#bookingMessage")).to_contain_text("已被占用")
        expect(page.locator(".date-chip.is-conflict")).to_have_count(1)
        conflict=False
        page.locator("#submitBooking").click()
        expect(page.locator("#bookingDialog")).to_be_hidden()
        expect(page.locator("#toast")).to_contain_text("预约成功")
        page.locator('a[href="#serviceDesk"]').click()
        expect(page.locator("#localReceipts")).to_contain_text(future)
        expect(page.locator("#publicNoticeList .notice-card")).to_have_count(4)
        page.locator('a[href="#notices"]').click()
        expect(page.locator("#noticeGrid .notice-card")).to_have_count(4)
        page.set_viewport_size({"width":390,"height":844})
        page.locator('a[href="#devices"]').click()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"),"mobile overflow"
        # Load a verified cache, then simulate loss of service.
        page.locator("#logoutButton").click()
        page.locator("#loginAccount").fill("student1")
        page.locator("#loginPassword").fill("fixture-only")
        page.locator("#authSubmit").click()
        expect(page.locator("#deviceCount")).to_have_text("8 件设备")
        offline=True
        page.reload()
        expect(page.locator("#serverStatus")).to_contain_text("离线",timeout=10000)
        expect(page.locator("#reserveButton")).to_be_disabled()
        assert not errors, errors
        print("PASS: mandatory login, signup entry, catalog/search, roles, cross-page selection, expired/duplicate dates, conflict, successful booking receipt, announcements, mobile width, offline read-only")
        browser.close()
finally:
    server.terminate()
    server.wait(timeout=5)
