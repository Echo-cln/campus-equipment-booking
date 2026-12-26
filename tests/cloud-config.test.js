const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname, "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");
const html = read("index.html");
const app = read("app.js");
const api = read("course-api.js");
const cloud = read("cloud-service.js");
const config = read("config.js");
const css = read("styles.css");

for (const endpoint of ["getDevices", "getRecordByNo", "getRecordByDate", "getDeviceNo", "regDevice"]) {
  assert(api.includes('"' + endpoint + '"'), "course API adapter includes " + endpoint);
}
assert(html.includes('src="course-api.js?v='), "course API adapter is loaded");
assert(!html.includes('id="guestEntry"'), "guest entry removed");
assert(html.includes("相同使用时段"), "booking UI explains multi-date time rules");
assert(html.includes('id="bookingStartTime"') && html.includes('id="bookingEndTime"'), "booking time fields shown");
assert(!html.includes('id="bookingPurpose"'), "unsupported purpose field is not shown");
assert(!app.includes("enterCourseGuest") && html.includes('data-auth-action="signup"'), "login required and registration restored");
assert(cloud.includes("CourseApi.getDevices") && cloud.includes("/local-booking"), "core data and writes route to teacher service");
assert(api.includes("UseDates") && api.includes("getRecordByDate"), "registration and date query parameters are mapped");
assert(api.includes("localStorage") && api.includes("staleMode"), "read-only offline snapshots are supported");
assert(cloud.includes("stale:result.stale") && cloud.includes("CourseApi.stale"), "offline state is propagated to UI");
assert(config.includes("http://127.0.0.1:5500/course-api"), "same-origin local proxy endpoint is configured");
assert(read("dev-server.py").includes("ALLOWED_ENDPOINTS"), "local proxy allow-lists documented course endpoints");
assert(!/service[_-]?role\s*[:=]/i.test(config), "browser config contains no privileged Supabase key");
console.log("Course API contract checks passed: endpoints, mandatory login, timed booking, data source and public-key hygiene.");

assert(cloud.includes("get online() { return reachable; }"), "service online state reflects successful requests");
assert(!api.includes('available:true,status:"available"'), "course API does not invent an equipment availability state");
assert(app.includes('$("#bookingStartTime")') && app.includes('$("#bookingEndTime")'), "timed booking handlers");
assert(app.includes("day.getFullYear()<calendarMinYear") && app.includes("day.getFullYear()>calendarMaxYear"), "calendar navigation respects configured year bounds");
console.log("Service-state and date-only workflow regression checks passed.");

assert(app.includes('["status", "Status"]'), "admin equipment status is interpreted by booking guards");
assert(app.includes('"maintenance", "disabled", "fault", "broken"'), "maintenance and fault states block booking");
console.log("Equipment availability regression checks passed.");

assert(app.includes('设备目录暂时不可用'), "device-load failures are reflected in the calendar state");
assert(app.includes('正在读取该设备的使用日期'), "calendar has an explicit loading state");
assert(app.includes('请先从设备索引选择一件设备'), "calendar does not imply dates are selectable without a device");
assert(app.includes('role="alert"'), "calendar request errors are announced accessibly");
assert(css.includes("grid-template-columns:repeat(7,minmax(0,1fr))"), "calendar weekdays are constrained to seven responsive columns");
assert(css.includes(".calendar-grid{display:block;width:100%;overflow:hidden}"), "calendar grid cannot force horizontal overflow");
console.log("Calendar initialization and responsive layout regression checks passed.");


assert(!/supabase/i.test(config), "configuration is offline/local only");
assert(!/https?:\/\//.test(read("auth-service.js")), "account login uses same-origin local service");
assert(!/fetch\(/.test(read("cloud-workflow.js")), "workflow has no direct network dependency");
console.log("Local service dependency checks passed.");

// Exercise the local account data, including upgrade from the previous seed.
(async () => {
  const vm = require("node:vm");
  const data = new Map();
  const context = {
    window: {},
    fetch:async(path)=>({ok:true,json:async()=>path==="/local-messaging"?[{id:"shared",reservation_id:"shared",owner_id:"u1",is_mine:false,allow_coordination:true}]:({user:{id:"u3",role:"user",displayName:"周明轩"}})}),
    document: { addEventListener() {} },
    localStorage: { getItem: k => data.get(k) ?? null, setItem: (k,v) => data.set(k,v), removeItem: k => data.delete(k) },
  };
  vm.runInNewContext(read("auth-service.js"), context);
  const service = context.window.AuthService;
  const key = "wu-jin-qi-yong:local-workspace:v2";
  const devices = Array.from({length: 3}, (_, i) => ({No: "D-0"+(i+1)}));
  service.seed(devices);
  service.seed(devices);
  const rows = JSON.parse(data.get(key)).reservations;
  assert.equal(rows.length,9);
  assert.equal(rows.filter(r => r.status === "completed").length,9);
  assert.equal(rows.filter(r => r.allow_coordination).length,0);
  // Login state is local in this isolated fixture; no production account is used.
  data.set(key+":session","u3");
  await service.init();
  const slots = await service.rest("rpc/reservation_slots", {method:"POST",body:{p_from:new Date().toISOString(),p_to:new Date(Date.now()+14*86400000).toISOString()}});
  assert.equal(slots.length,1);
  assert(slots.every(r => r.reservation_id === r.id && !r.is_mine));
  const old = JSON.parse(data.get(key));
  delete old.coordinationSeeded;
  old.reservations = old.reservations.filter(r => r.status==="completed");
  data.set(key,JSON.stringify(old));
  service.seed(devices);
  assert.equal(JSON.parse(data.get(key)).reservations.length,9);
  console.log("Local account history and coordination seed checks passed.");
})().catch(err => { console.error(err); process.exitCode = 1; });

assert(app.includes('state.route === "devices"') && app.includes('$("#devicePagination").hidden = fullCatalog'), "complete catalog is independent of home pagination");
assert(html.includes('id="quickAccounts"') && read("auth-service.js").includes('$("#loginForm").requestSubmit()'), "local test login cards submit the regular login form");
assert(read("dev-server.py").includes('if "--demo-accounts" in sys.argv:') && read("dev-server.py").includes('DEMO_ACCOUNTS is None or not self.local_request()'), "temporary credentials require explicit local test mode");
console.log("Full catalog and local quick-login checks passed.");

assert(html.includes('id="messageBell"') && html.includes('id="messageInbox"') && html.includes('id="equipmentEditDialog"') && html.includes('id="adminOperationsPane"'), "message and equipment management views");
