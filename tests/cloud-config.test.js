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
assert(html.includes('id="guestEntry"'), "course-only guest entry exists");
assert(html.includes("按日期登记"), "booking UI explains date-only service contract");
assert(!html.includes('id="bookingStartTime"') && !html.includes('id="bookingEndTime"'), "unsupported time fields are not shown");
assert(!html.includes('id="bookingPurpose"'), "unsupported purpose field is not shown");
assert(app.includes("enterCourseGuest"), "course guest mode can enter without optional auth");
assert(cloud.includes("CourseApi.getDevices") && cloud.includes("CourseApi.registerDevice"), "core data and writes route to teacher service");
assert(api.includes("UseDates") && api.includes("getRecordByDate"), "registration and date query parameters are mapped");
assert(api.includes("localStorage") && api.includes("staleMode"), "read-only offline snapshots are supported");
assert(cloud.includes("stale:result.stale") && cloud.includes("CourseApi.stale"), "offline state is propagated to UI");
assert(config.includes("http://127.0.0.1:5500/course-api"), "same-origin local proxy endpoint is configured");
assert(read("dev-server.py").includes("ALLOWED_ENDPOINTS"), "local proxy allow-lists documented course endpoints");
assert(!/service[_-]?role\s*[:=]/i.test(config), "browser config contains no privileged Supabase key");
console.log("Course API contract checks passed: endpoints, guest entry, date-only booking, data source and public-key hygiene.");

assert(cloud.includes("get online() { return reachable; }"), "service online state reflects successful requests");
assert(!api.includes('available:true,status:"available"'), "course API does not invent an equipment availability state");
assert(!app.includes('$("#bookingStartTime")') && !app.includes('$("#bookingEndTime")'), "date-only booking has no dead time-slot handlers");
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
