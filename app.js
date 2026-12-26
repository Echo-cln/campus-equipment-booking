(function () {
  "use strict";
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
  const pageSize = Number((window.SITE_CONFIG || {}).pageSize) || 5;
  const today = new Date();
  const calendarMinYear = Number((window.SITE_CONFIG || {}).calendarMinYear) || 2000;
  const calendarMaxYear = Number((window.SITE_CONFIG || {}).calendarMaxYear) || 2100;
  window.Service = window.CloudService;
  const state = {
    role: "user", account: "student", adminView: false, route: "home", sort: "default",
    page: 1, category: "全部", search: "", devices: [], allDevices: [], totalDevices: 0,
    selectedDeviceId: "", selectedDate: "", currentYear: today.getFullYear(),
    currentMonth: today.getMonth() + 1, calendarEvents: [], calendarReady: false, calendarDeviceId: "",
    usageStatus: "used", usagePage: 1, usageTotal: 0, bookingMode: false, bookingDates: [], statsSelection: [],
    statsPeriod: "all", statsRange: null, statsRows: [], statsRequestId: 0, currentHistoryDevice: null, detailDevice: null, stale: false, searchTimer: null
  };

  const escapeHtml = (value) => String(value == null ? "" : value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);
  const unwrap = (value) => value && value.data !== undefined ? value.data : value;
  const listFrom = (value, keys) => {
    const data = unwrap(value);
    if (Array.isArray(data)) return data;
    for (const key of keys || ["items", "list", "results", "records", "devices", "rows", "days"]) {
      if (data && Array.isArray(data[key])) return data[key];
    }
    return [];
  };
  const field = (obj, keys, fallback = "") => {
    for (const key of keys) if (obj && obj[key] !== undefined && obj[key] !== null) return obj[key];
    return fallback;
  };
  const dateKey = (date) => {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, "0");
    const d = String(date.getDate()).padStart(2, "0");
    return y + "-" + m + "-" + d;
  };
  const prettyDate = (value) => {
    if (!value) return "请选择日期";
    const d = new Date(value + "T00:00:00");
    if (Number.isNaN(d.getTime())) return value;
    return (d.getMonth() + 1) + "月" + d.getDate() + "日 · 使用登记";
  };
  const num = (value) => Number.isFinite(Number(value)) ? Number(value) : 0;
  function deviceCondition(device) {
    const raw = field(device, ["condition", "Condition", "health", "Health", "deviceStatus", "DeviceStatus", "maintenanceStatus", "MaintenanceStatus", "repairStatus", "RepairStatus", "statusNote", "status_note"], "");
    const status = String(field(device, ["status", "Status"], "")).toLowerCase();
    const available = field(device, ["available", "isAvailable", "is_available"], null);
    const text = String(raw || "").trim();
    const faultFlag = ["isBroken", "IsBroken", "underMaintenance", "UnderMaintenance", "isDisabled", "IsDisabled"].some((key) => device && (device[key] === true || device[key] === 1));
    if (faultFlag || ["maintenance", "disabled", "fault", "broken"].includes(status) || available === false || available === 0 || /故障|维修|检修|停用|损坏|不可用|报废/.test(text)) {
      const label = text || (status === "maintenance" ? "维护中" : status === "fault" || status === "broken" ? "故障停用" : "暂停预约");
      return { label, unavailable: true };
    }
    if (status === "available" || available === true || available === 1) return { label: text || "开放预约", unavailable: false };
    return { label: text || "状态未登记", unavailable: false };
  }
  function displayField(value, fallback = "—") {
    return value === undefined || value === null || String(value).trim() === "" ? fallback : String(value);
  }
  function initCalendarPicker() {
    const yearSelect = $("#calendarYear");
    const monthSelect = $("#calendarMonth");
    for (let year = calendarMaxYear; year >= calendarMinYear; year--) {
      yearSelect.add(new Option(year + " 年", String(year)));
    }
    for (let month = 1; month <= 12; month++) {
      monthSelect.add(new Option(month + " 月", String(month)));
    }
    const minDate = calendarMinYear + "-01-01";
    const maxDate = calendarMaxYear + "-12-31";
    $("#statsStartDate").min = minDate;
    $("#statsStartDate").max = maxDate;
    $("#statsEndDate").min = minDate;
    $("#statsEndDate").max = maxDate;
    $("#calendarYear").value = String(state.currentYear);
    $("#calendarMonth").value = String(state.currentMonth);
  }
  function showLogin(preferredRole = "") {
    document.body.classList.remove("is-authenticated");
    $("#loginScreen").hidden = false;
    window.AuthService?.showQuickAccounts(preferredRole);
  }
  function clearLoadedServiceData() {
    state.devices = [];
    state.allDevices = [];
    state.totalDevices = 0;
    state.selectedDeviceId = "";
    state.calendarEvents = [];
    state.calendarReady = false;
    state.calendarDeviceId = "";
    state.currentHistoryDevice = null;
    state.statsSelection = [];
    state.statsRows = [];
    state.statsRequestId++;state.usageRequestId=(state.usageRequestId||0)+1;state.calendarRequestId=(state.calendarRequestId||0)+1;
    state.page=1;state.search="";state.category="全部";$("#deviceSearch").value="";
    state.stale = false;
    state.usagePage = 1;
    state.usageTotal = 0;
  }
  async function enterAuthenticatedSession(identity) {
    if (!identity) { showLogin(); return; }
    state.role = identity.role === "admin" ? "admin" : "user";
    state.account = identity.email;
    state.identity = identity;
    state.adminView = state.role === "admin";
    state.route = state.adminView ? "adminPanel" : "home";
    window.Service = window.CloudService;
    clearLoadedServiceData();
    document.body.classList.add("is-authenticated");
    $("#loginScreen").hidden = true;
    $("#identityChip").textContent = (identity.displayName || identity.email) + (state.role === "admin" ? " · 管理员" : "");
    $("#logoutButton").textContent = "切换账号";
    setStatus("连接中", "", "正在连接");
    setRoleView();
    window.CloudWorkflow?.setContext(identity);
    renderReceipts();
    await loadDevices();
    if (state.identity?.id) window.CloudWorkflow?.refresh();
  }
  async function logoutDemo() {
    if (state.identity?.id) await window.AuthService?.signOut();
    window.CloudWorkflow?.setContext(null);
    window.AuthService?.setMode("login");
    $("#loginTitle").textContent = "账号登录";
    clearLoadedServiceData();
    window.Service = window.CloudService;
    state.role = "user";
    state.adminView = false;
    state.identity = null;
    showLogin();
  }
  function notify(message) {
    const dialog=document.querySelector("dialog[open]");
    if(dialog?.id==="bookingDialog"){
      const note=$("#bookingMessage");note.textContent=message;note.classList.remove("success");return;
    }
    const toast = $("#toast");
    toast.textContent = message;
    toast.classList.add("show");
    clearTimeout(notify.timer);
    notify.timer = setTimeout(() => toast.classList.remove("show"), 2800);
  }
  function setStatus(label, kind, detail) {
    const node = $("#serverStatus");
    node.className = "server-status " + (kind || "");
    $(".status-label", node).textContent = label;
    node.title = detail || label;
    $("#offlineNote").textContent = kind === "offline" ? "离线 · 只读" : "";
  }
  function showError(message) {
    state.stale = true;
    setStatus("离线 · 只读", "offline", "暂时无法连接");
    $("#reserveButton").disabled = true;
    $$("[data-row-book]").forEach(button=>button.disabled=true);
    $("#bookingHint").textContent = "连接中断，暂不能预约。";
  }
  function updateConnection(result) {
    if (result && result.stale) {
      state.stale = true;
      setStatus("离线 · 只读", "offline", "当前显示的是上次读取的缓存数据");
    } else if (result && window.Service.online) {
      state.stale = false;
      setStatus("已连接", "online", "登记服务正常");
    }
    $("#reserveButton").disabled = state.stale || !window.Service.online || !state.selectedDeviceId || !state.selectedDate || state.selectedDate < dateKey(new Date());
    $$("[data-row-book]").forEach(button=>button.disabled=state.stale||!window.Service.online);
    $("#bookingHint").textContent = state.stale
      ? "连接中断，暂不能预约"
      : (!state.selectedDeviceId || !state.selectedDate ? "请选择设备和日期" : state.selectedDate < dateKey(new Date()) ? "该日期已过期，无法预约" : "");
  }
  const deviceId = (device) => String(field(device, ["No", "id", "deviceId", "device_id", "code", "deviceCode"]));
  const deviceName = (device) => String(field(device, ["Name", "name", "deviceName", "device_name", "title"], "未命名设备"));
  const deviceCode = (device) => String(field(device, ["No", "code", "deviceCode", "device_id", "deviceId", "id"], "—"));
  const deviceCategory = (device) => { const explicit=String(field(device, ["category", "type", "kind", "categoryName"], "")); if(explicit && explicit !== "共享设备") return explicit; const name=deviceName(device); return /3D|打印/.test(name) ? "打印设备" : /工作站|电脑|计算机/.test(name) ? "计算设备" : /相机|摄影|摄像/.test(name) ? "影像设备" : /工具|电工|示波器/.test(name) ? "实验工具" : "共享设备"; };
  const deviceCount = (device) => num(field(device, ["UseCount", "usageCount", "useCount", "usage_count", "usedCount", "count"], 0));
  const deviceDescription = (device) => String(field(device, ["description", "purpose", "intro", "remark"], ""));
  const isAvailable = (device) => field(device, ["available", "isAvailable", "is_available"], null);

  function deviceIllustration(category, index) {
    const kind = /相机|影像|摄像|摄影/i.test(category) ? "camera" : /电工|工具|电子/i.test(category) ? "tools" : "printer";
    if (kind === "camera") return '<svg viewBox="0 0 180 120" aria-hidden="true"><path fill="#c5a684" d="M25 43h28l9-13h50l10 13h27a8 8 0 0 1 8 8v47a9 9 0 0 1-9 9H28a9 9 0 0 1-9-9V51a8 8 0 0 1 6-8Z"/><path fill="#41433d" d="M27 47h27l9-12h49l10 12h27v50H27Z"/><circle cx="90" cy="71" r="28" fill="#252822"/><circle cx="90" cy="71" r="21" fill="#66899a"/><circle cx="90" cy="71" r="13" fill="#1d2427"/><circle cx="84" cy="65" r="5" fill="#bad1cd"/><rect x="34" y="52" width="21" height="7" rx="2" fill="#eed39e"/><circle cx="143" cy="54" r="3" fill="#d98d60"/></svg>';
    if (kind === "tools") return '<svg viewBox="0 0 180 120" aria-hidden="true"><path fill="#799487" d="M25 44h130l-9 57a10 10 0 0 1-10 8H44a10 10 0 0 1-10-8Z"/><path fill="#465b55" d="M19 39h142v15H19z"/><path d="M69 39v-9a9 9 0 0 1 9-9h25a9 9 0 0 1 9 9v9" fill="none" stroke="#465b55" stroke-width="7"/><path d="m51 61 12 21m0-21L51 82m40-23v29m28-27-11 22m0-22 11 22" fill="none" stroke="#f3d18a" stroke-width="5" stroke-linecap="round"/><path fill="#d27653" d="M71 60h10v28H71z"/><circle cx="135" cy="68" r="7" fill="#e6d4b3"/><path d="M61 89h59" stroke="#d9c69d" stroke-width="3"/></svg>';
    return '<svg viewBox="0 0 180 120" aria-hidden="true"><path d="M39 25h102v76H39z" fill="#596c65"/><path d="M49 34h82v56H49z" fill="#d9d0bb"/><path d="M57 40h66v44H57z" fill="#b9d4cf"/><path d="M68 48h44v5H68zm0 12h44v5H68zm0 12h25v5H68z" fill="#879c8d"/><path d="M30 101h120l-12 9H42z" fill="#796b56"/><circle cx="133" cy="96" r="2" fill="#ffd47f"/><path d="M87 89v12" stroke="#6a665c" stroke-width="4"/><path d="M71 24v-8h39v8" fill="none" stroke="#9b7959" stroke-width="5"/></svg>';
  }

  function filteredDevices() {
    const query = state.search.toLocaleLowerCase();
    const rows = state.allDevices.filter((device) => {
      const haystack = [device.No, device.Name, deviceCategory(device)].join(" ").toLocaleLowerCase();
      return haystack.includes(query) && (state.category === "全部" || deviceCategory(device) === state.category);
    });
    if (state.sort === "name") rows.sort((a,b)=>deviceName(a).localeCompare(deviceName(b),"zh-CN",{numeric:true}));
    if (state.sort === "count") rows.sort((a,b)=>deviceCount(b)-deviceCount(a));
    return rows;
  }
  function renderDevices() {
    const container = $("#deviceList");
    const filtered = filteredDevices();
    state.totalDevices = filtered.length;
    const fullCatalog = state.route === "devices";
    const displayPageSize = fullCatalog ? Math.max(1, filtered.length) : pageSize;
    state.page = Math.min(state.page, Math.max(1, Math.ceil(filtered.length/displayPageSize)));
    const visible = filtered.slice((state.page - 1) * displayPageSize, state.page * displayPageSize);
    $("#devicePagination").hidden = fullCatalog;
    $("#deviceCount").textContent = state.totalDevices + " 件设备";
    if (!visible.length) {
      container.innerHTML = '<div class="empty-state"><span class="empty-illustration">⌕</span><span>' +
        (state.stale ? "没有可用的缓存设备记录" : "未找到设备") + "</span></div>";
      $("#pageLabel").textContent = "第 1 / 1 页"; $("#prevPage").disabled = $("#nextPage").disabled = true;
      renderStatsDeviceOptions();
      return;
    }
    container.innerHTML = visible.map((device, index) => {
      const id = deviceId(device);
      const available = isAvailable(device);
      const condition = deviceCondition(device);
      const demoBlocked = false;
      const status = demoBlocked ? "暂停预约" : (condition.label || (available === null ? "开放状态待确认" : (available ? "可预约" : "当天已有预约")));
      const statusClass = demoBlocked || condition.unavailable ? "busy" : (available === null ? "unknown" : (available ? "" : "busy"));
      const palette = ["#e6ede4", "#f6e5d8", "#f4e8bc", "#dce9e8", "#e8e3d5"];
      return '<article class="device-card ' + (id === state.selectedDeviceId ? "selected" : "") + '" data-device="' + escapeHtml(id) + '" tabindex="0" role="button" aria-pressed="' + (id === state.selectedDeviceId) + '">' +
        '<div class="device-visual" style="--visual-bg:' + palette[((state.page - 1) * displayPageSize + index) % palette.length] + '"><span class="device-number">' + String((state.page - 1) * displayPageSize + index + 1).padStart(2, "0") + "</span>" + deviceIllustration(deviceCategory(device), index) + "</div>" +
        '<div class="device-info"><span class="device-kind">' + escapeHtml(deviceCategory(device)) + '</span><div class="device-title-row"><h3 class="device-title">' + escapeHtml(deviceName(device)) + '</h3><span class="device-code">' + escapeHtml(deviceCode(device)) + '</span></div>' +
        '<p class="device-description">' + escapeHtml(deviceDescription(device)) + '</p><div class="device-meta"><span class="usage-count">' + deviceCount(device) + " 次使用</span><span class=\"availability " + statusClass + '">' + escapeHtml(status) + '</span></div><div class="device-card-actions"><button type="button" class="device-history" data-detail="' + escapeHtml(id) + '">设备详情</button><button type="button" class="device-history" data-history="' + escapeHtml(id) + '">查看登记历史</button></div></div></article>';
    }).join("");
    $$(".device-card").forEach((card) => {
      const select = () => selectDevice(card.dataset.device);
      card.addEventListener("click", (event) => {
        if (!event.target.closest("[data-history], [data-detail]")) select();
      });
      card.addEventListener("keydown", (event) => { if ((event.key === "Enter" || event.key === " ") && !event.target.closest("button")) { event.preventDefault(); select(); } });
    });
    $$("[data-history]").forEach((button) => button.addEventListener("click", (event) => {
      event.stopPropagation();
      const device = state.allDevices.find((item) => deviceId(item) === button.dataset.history);
      if (device) { navigate("home"); loadHistory(device); }
    }));
    $$('[data-detail]').forEach((button) => button.addEventListener("click", (event) => {
      event.stopPropagation();
      const device = state.allDevices.find((item) => deviceId(item) === button.dataset.detail);
      if (device) openDeviceDetail(device);
    }));
    $("#pageLabel").textContent = "第 " + state.page + " / " + Math.max(1,Math.ceil(filtered.length/displayPageSize)) + " 页";
    $("#prevPage").disabled = state.page <= 1;
    $("#nextPage").disabled = fullCatalog || state.page * displayPageSize >= state.totalDevices;
    populateBookingDevices();
    renderStatsDeviceOptions();
  }

  async function loadDevices() {
    try {
      const result = await window.Service.getDevices();
      const payload = unwrap(result.data);
      state.allDevices = listFrom(payload, ["items", "devices", "list", "results", "rows"]);
      window.CloudWorkflow?.setDevices(state.allDevices);
      const categorySelect = $("#deviceCategory");
      categorySelect.innerHTML = '<option value="">全部类别</option>' + [...new Set(state.allDevices.map(deviceCategory))].map(c=>'<option value="'+escapeHtml(c)+'">'+escapeHtml(c)+'</option>').join("");
      categorySelect.value = state.category === "全部" ? "" : state.category;
      
      state.statsSelection = state.statsSelection.filter((id) => state.allDevices.some((device) => deviceId(device) === id));
      state.devices = state.allDevices;
      state.totalDevices = filteredDevices().length;
      state.stale = !!result.stale;
      updateConnection(result);
      if (state.selectedDeviceId && !state.allDevices.some((d) => deviceId(d) === state.selectedDeviceId)) {
        state.selectedDeviceId = "";
      }
      renderDevices();
      if (!state.selectedDeviceId && state.devices.length) {
        state.selectedDeviceId = deviceId(state.devices[0]);
        $("#selectedDeviceLabel").textContent = deviceName(state.devices[0]) + " · " + state.selectedDeviceId;
        
        renderDevices();
      }
      if (state.selectedDeviceId) { await loadCalendar(); await loadDailyUsage(); }
      else renderCalendar();
      if (state.adminView) {
        if (!state.statsSelection.length) state.statsSelection = state.allDevices.map(deviceId);
        renderStatsDeviceOptions();
        loadStatistics();
      }
    } catch (error) {
      state.devices = [];
      state.allDevices = [];
      state.totalDevices = 0;
      state.selectedDeviceId = "";
      state.calendarEvents = [];
      state.calendarReady = false;
      state.calendarDeviceId = "";
      $("#selectedDeviceLabel").textContent = "设备目录暂时不可用";
      renderDevices();
      renderCalendar(error.message || "设备目录加载失败，请检查课程服务端连接。");
      showError(error.message);
    }
  }

  async function selectDevice(id) {
    if (state.route === "devices") navigate("home");
    state.selectedDeviceId = id;
    
    state.currentHistoryDevice = null;
    state.usagePage = 1;
    renderDevices();
    const selected = state.allDevices.find((device) => deviceId(device) === id);
    $("#selectedDeviceLabel").textContent = selected ? deviceName(selected) + " · " + deviceCode(selected) : "选择设备查看使用日期";
    await loadCalendar();
    await loadDailyUsage();
  }

  function normalizeEvents(result) {
    const payload = unwrap(result);
    const list = listFrom(payload, ["items", "events", "days", "records", "reservations", "dates"]);
    if (list.length) return list.map((item) => ({
      date: String(field(item, ["date", "day", "useDate", "usageDate", "startDate"], "" )).slice(0, 10),
      mine: !!field(item, ["mine", "isMine", "myReservation", "is_mine"], false),
      booked: !!field(item, ["booked", "isBooked", "reserved", "hasBooking", "busy"], true),
      raw: item
    })).filter((item) => item.date);
    if (payload && payload.dates && typeof payload.dates === "object") {
      return Object.entries(payload.dates).map(([date, value]) => ({
        date, mine: !!(value && (value.mine || value.isMine)),
        booked: !!(value && (value.booked || value.isBooked || value.count)),
        raw: value
      }));
    }
    return [];
  }

  async function loadCalendar() {
    if (!state.selectedDeviceId) { state.calendarEvents = []; state.calendarReady = true; state.calendarDeviceId = ""; renderCalendar(); return; }
    const requestedDeviceId = state.selectedDeviceId;
    const requestedYear = state.currentYear;
    const requestedMonth = state.currentMonth;
    const requestId = state.calendarRequestId = (state.calendarRequestId||0)+1;
    const range=calendarRange();
    state.calendarReady = false;
    state.calendarDeviceId = requestedDeviceId;
    state.calendarEvents = [];
    renderCalendar();
    try {
      const result = await window.Service.getCalendar({
        year: requestedYear, month: requestedMonth, deviceId: requestedDeviceId, ...range
      });
      if (requestId !== state.calendarRequestId || requestedDeviceId !== state.selectedDeviceId || requestedYear !== state.currentYear || requestedMonth !== state.currentMonth) return;
      const receiptDates=new Set(readReceipts().filter(r=>r.id===requestedDeviceId).flatMap(r=>r.dates));
      state.calendarEvents = normalizeEvents(result.data).map(e=>({...e,mine:e.booked&&receiptDates.has(e.date)}));
      state.calendarReady = true;
      state.calendarDeviceId = requestedDeviceId;
      updateConnection(result);
      renderCalendar();
    } catch (error) {
      if (requestId !== state.calendarRequestId || requestedDeviceId !== state.selectedDeviceId || requestedYear !== state.currentYear || requestedMonth !== state.currentMonth) return;
      state.calendarEvents = [];
      state.calendarReady = false;
      state.calendarDeviceId = requestedDeviceId;
      renderCalendar(error.message);
      showError(error.message);
    }
  }

  function calendarRange(){
    if(state.currentView==="month"||!state.selectedDate)return {};
    const first=new Date(state.selectedDate+"T00:00:00"),last=new Date(first);
    if(state.currentView==="week"){
      first.setDate(first.getDate()-(first.getDay()+6)%7);
      last.setTime(first.getTime());last.setDate(first.getDate()+6);
    }
    return {rangeStart:dateKey(first),rangeEnd:dateKey(last)};
  }
  function renderCalendar(error) {
    const span=calendarRange();
    $("#monthTitle").textContent = state.currentView==="day" ? state.selectedDate : state.currentView==="week" ? span.rangeStart+" — "+span.rangeEnd : state.currentYear + "年" + String(state.currentMonth).padStart(2, "0") + "月";
    const step=state.currentView==="day"?"一天":state.currentView==="week"?"一周":"个月";
    $("#prevMonth").setAttribute("aria-label","上"+step);$("#nextMonth").setAttribute("aria-label","下"+step);
    $("#calendarYear").value = String(state.currentYear);
    $("#calendarMonth").value = String(state.currentMonth);
    document.dispatchEvent(new Event("select:sync"));
    const grid = $("#calendarDays");
    if (!state.selectedDeviceId) {
      grid.classList.remove("is-day-view");
      grid.innerHTML = '<div class="empty-calendar calendar-state-message" role="status">' +
        (error ? escapeHtml(error) : "请先从设备索引选择一件设备，再查看使用日期。") +
        "</div>";
      return;
    }
    const first = new Date(state.currentYear, state.currentMonth - 1, 1);
    const firstOffset = (first.getDay() + 6) % 7;
    let start = new Date(state.currentYear, state.currentMonth - 1, 1 - firstOffset);
    const events = new Map(state.calendarEvents.map((event) => [event.date, event]));
    const shown = [];
    let dayCount = 42;
    if ((state.currentView === "week" || state.currentView === "day") && state.selectedDate) {
      const selected = new Date(state.selectedDate + "T00:00:00");
      if (state.currentView === "week") {
        start = new Date(selected);
        start.setDate(selected.getDate() - ((selected.getDay() + 6) % 7));
        dayCount = 7;
      } else {
        start = selected;
        dayCount = 1;
      }
    }
    $("#calendarGrid").classList.toggle("is-day-view", state.currentView === "day");
    grid.classList.toggle("is-day-view", state.currentView === "day");
    for (let i = 0; i < dayCount; i++) {
      const date = new Date(start);
      date.setDate(start.getDate() + i);
      const key = dateKey(date);
      const event = events.get(key);
      const maintenance=state.allDevices.find(d=>deviceId(d)===state.selectedDeviceId)?.maintenanceDates?.includes(key);
      const inMonth = date.getMonth() === state.currentMonth - 1;
      const classes = ["calendar-day"];
      if (!inMonth) classes.push("other-month");
      if (key === dateKey(new Date())) classes.push("is-today");
      if (key < dateKey(new Date())) classes.push("is-past");
      if (key === state.selectedDate) classes.push("is-selected");
      if(maintenance)classes.push("has-maintenance");
      if (event && event.booked) classes.push("has-booking");
      if (event && event.mine) classes.push("is-mine");
      if (event && !event.booked) classes.push("is-idle");
      const disabled = !inMonth && state.currentView === "month";
      shown.push('<button class="' + classes.join(" ") + '" data-date="' + key + '" ' + (disabled ? "disabled" : "") + ' aria-label="' + key + (maintenance ? "，设备维护" : event && event.mine ? "，我的预约" : event && event.booked ? "，已有预约" : "，暂无预约") + '">' +
        '<span class="day-number">' + date.getDate() + "</span>"+(maintenance?'<small class="calendar-maintenance-label">维护</small>':'')+"</button>");
    }
    if (error) grid.innerHTML = '<div class="empty-calendar calendar-state-message is-error" role="alert">' + escapeHtml(error) + "</div>";
    else if (!state.calendarReady) grid.innerHTML = '<div class="empty-calendar calendar-state-message" role="status"><span class="spinner" aria-hidden="true"></span><span>正在读取该设备的使用日期…</span></div>';
    else {
      grid.innerHTML = shown.join("");
      $$(".calendar-day", grid).forEach((button) => button.addEventListener("click", () => handleDateSelection(button.dataset.date)));
    }
  }

  async function handleDateSelection(date) {
    state.selectedDate = date;
    if(state.currentView!=="month"){state.currentYear=Number(date.slice(0,4));state.currentMonth=Number(date.slice(5,7));}
    state.usagePage = 1;
    state.currentView = state.currentView || "month";
    $("#usageDate").textContent = prettyDate(date);
    renderCalendar();
    updateConnection(null);
    if (state.currentHistoryDevice) state.currentHistoryDevice = null;
    await loadDailyUsage();
  }

  function recordFields(record) {
    const explicitTime = field(record, ["timeRange", "TimeRange", "useTime", "UseTime", "period", "Period", "slot"], "");
    const startTime = field(record, ["startTime", "StartTime", "beginTime", "BeginTime"], "");
    const endTime = field(record, ["endTime", "EndTime", "finishTime", "FinishTime"], "");
    return {
      time: String(explicitTime || (startTime && endTime ? startTime + "—" + endTime : startTime || field(record, ["time"], ""))),
      duration: String(field(record, ["duration", "Duration", "useDuration", "UseDuration", "expectedDuration", "ExpectedDuration"], "")),
      device: String(field(record, ["deviceName", "Name", "name", "device_name"], "设备")),
      id: String(field(record, ["deviceCode", "No", "deviceId", "device_id", "code"], "—")),
      user: String(field(record, ["userName", "UserName", "user", "borrower", "Borrower", "operator", "Operator"], "")),
      purpose: String(field(record, ["purpose", "usage", "description", "remark"], "—")),
      status: String(field(record, ["statusText", "status", "state"], "")),
      registration: String(field(record, ["registration", "RegTime", "registeredAt", "registrationTime", "createdAt", "registerTime"], ""))
    };
  }
  function renderUsage(records, mode, total) {
    const tbody = $("#usageRows");
    $("#usageTitle").textContent = mode === "history" ? "设备登记历史" : "当日使用登记";
    $("#backToDaily").hidden=mode!=="history";
    $("#usageDataNote").textContent = "";
    state.usageTotal = Number.isFinite(Number(total)) ? Number(total) : records.length;
    const maxPages = Math.max(1, Math.ceil(state.usageTotal / pageSize));
    $("#usagePageLabel").textContent = "共 "+state.usageTotal+" 条 · 第 " + state.usagePage + " / " + maxPages + " 页";
    $("#usagePrev").disabled = state.usagePage <= 1;
    $("#usageNext").disabled = state.usagePage >= maxPages;
    if (!records.length) {
      tbody.innerHTML = '<tr><td colspan="6" class="table-empty">' + (state.stale ? "缓存中没有这组记录" : (mode === "idle" ? "未找到当天可预约的设备" : "该日期暂无预约")) + "</td></tr>";
      return;
    }
    let entries = records.slice();
    
    let previousRegistration = "";
    tbody.innerHTML = entries.map((record) => {
      const row = recordFields(record);
      const useDate = String(field(record, ["date", "useDate", "UseDate", "usageDate", "startDate"], state.selectedDate || "—")).slice(0, 10);
      const catalogDevice=state.allDevices.find(d=>deviceId(d)===row.id);
      const condition = catalogDevice?.maintenanceDates?.includes(useDate)?{label:"设备维护",unavailable:true}:deviceCondition(catalogDevice || record);
      const status = mode === "idle"
        ? (condition.unavailable ? condition.label : "暂无预约")
        : (row.status || "已登记");
      const statusClass = condition.unavailable ? "unavailable" : (mode === "idle" ? "idle" : "");
      let group = "";
      if (mode === "history" && row.registration && row.registration !== previousRegistration) {
        previousRegistration = row.registration;
        group = '<tr class="history-group"><td colspan="6">登记时间 · ' + escapeHtml(row.registration) + "</td></tr>";
      }
      const contact = mode === "idle" && !state.stale && window.Service.online && !condition.unavailable && useDate >= dateKey(new Date())
        ? '<button type="button" class="table-contact" data-row-book="'+escapeHtml(row.id)+'">预约</button>' : '—';
      return group + '<tr><td class="usage-device-cell"><strong>'+escapeHtml(useDate)+'</strong><span class="usage-device-name">'+escapeHtml(row.device)+' · '+escapeHtml(row.id)+'</span></td><td>'+escapeHtml(displayField(row.time, mode==="idle"?"—":"按自然日登记"))+'</td><td>'+escapeHtml(displayField(row.duration, mode==="idle"?"—":"未记录"))+'</td><td>'+escapeHtml(displayField(row.user, mode==="idle"?"—":"历史登记未记录"))+'</td><td><span class="table-status '+statusClass+'">'+escapeHtml(status)+'</span></td><td>'+contact+'</td></tr>';
    }).join("");
    $$("[data-row-book]").forEach((button) => button.addEventListener("click", () => { openBooking(button.dataset.rowBook); }));
  }
  async function loadDailyUsage() {
    if (!state.selectedDate) { renderUsage([], "used"); return; }
    $("#usageDate").textContent=prettyDate(state.selectedDate);
    const requestId=state.usageRequestId=(state.usageRequestId||0)+1;
    try {
      const result = await window.Service.getDailyUsage({
        date: state.selectedDate,
        status: state.usageStatus,
        page: state.usagePage,
        pageSize
      });
      if(requestId!==state.usageRequestId)return;
      updateConnection(result);
      const payload = unwrap(result.data);
      renderUsage(listFrom(payload), state.usageStatus, field(payload, ["total", "totalCount", "count"], undefined));
    } catch (error) {
      if(requestId!==state.usageRequestId)return;
      renderUsage([], state.usageStatus);
      $("#usageRows").innerHTML='<tr><td colspan="6" class="table-empty">暂无法读取该日登记记录，请重试。</td></tr>';
      showError(error.message);
    }
  }
  async function loadHistory(device = state.currentHistoryDevice) {
    if (!device) return;
    if (state.route === "devices") navigate("home");
    if (state.currentHistoryDevice !== device) state.usagePage = 1;
    state.currentHistoryDevice = device;
    const requestId=state.usageRequestId=(state.usageRequestId||0)+1;
    state.usagePage = Math.max(1, state.usagePage);
    state.selectedDeviceId = deviceId(device);
    renderDevices();
    if (state.calendarDeviceId !== state.selectedDeviceId) await loadCalendar();
    $("#selectedDeviceLabel").textContent = deviceName(device) + " · " + deviceCode(device);
    $("#usageDate").textContent = "按登记时间排列";
    try {
      const result = await window.Service.getDeviceHistory(deviceId(device), { page: state.usagePage, pageSize });
      if(requestId!==state.usageRequestId)return;
      updateConnection(result);
      const payload = unwrap(result.data);
      renderUsage(listFrom(payload), "history", field(payload, ["total", "totalCount", "count"], undefined));
      $("#usagePanel").scrollIntoView({ behavior: "smooth", block: "nearest" });
    } catch (error) {
      if(requestId!==state.usageRequestId)return;
      renderUsage([], "history");
      $("#usageRows").innerHTML='<tr><td colspan="6" class="table-empty">暂无法读取设备历史，请重试。</td></tr>';
      showError(error.message);
    }
  }

  function openDeviceDetail(device) {
    state.detailDevice = device;
    const id = deviceId(device);
    const condition = deviceCondition(device);
    const demoBlocked = false;
    const currentDay = state.calendarDeviceId === id ? state.calendarEvents.find((event) => event.date === state.selectedDate) : null;
    const localSubmitted = Boolean(currentDay && currentDay.mine);
    const details = [
      ["设备名称", deviceName(device)], ["设备编号", id], ["设备类别", field(device, ["category", "type", "kind", "categoryName"], "")],
      ["累计使用次数", deviceCount(device) + " 次"],
      ["设备状态", demoBlocked ? "暂停预约" : condition.label],
      ["所在位置", field(device, ["location", "Location", "site", "Site", "room", "Room"], "")],
      ["品牌 / 型号", field(device, ["model", "Model", "brand", "Brand", "specification", "Specification"], "")],
      ["可借时段", field(device, ["availableTime", "AvailableTime", "timeRange", "TimeRange", "openingHours", "OpeningHours"], "")],
      ["单次可借时长", device.maxDurationMinutes?device.maxDurationMinutes+" 分钟":"未登记"],
      ["当前日期登记", localSubmitted ? "我的预约" : ((!state.calendarReady || state.calendarDeviceId !== id) ? "未查询" : (currentDay && currentDay.booked ? "已有预约" : "无预约记录"))],
      ["已安排维护", (device.maintenanceDates||[]).join("、")||"暂无"],
      ["设备说明", deviceDescription(device)]
    ].filter(([label, value]) => value !== undefined && value !== null && String(value).trim() !== "" || label === "设备名称" || label === "设备编号" || label === "累计使用次数");
    $("#deviceDetailTitle").textContent = deviceName(device);
    $("#deviceDetailIntro").textContent = "设备编号 " + id;
    $("#deviceDetailGrid").innerHTML = details.map(([label, value]) => '<div class="detail-item"><span>' + escapeHtml(label) + '</span><strong>' + escapeHtml(displayField(value)) + '</strong></div>').join("");
    $("#deviceDetailNote").textContent = demoBlocked
      ? "管理员已暂停此设备的预约。"
      : condition.unavailable
      ? "管理员已将此设备标记为故障或停用，暂不能预约。"
      : "";
    $("#detailReserveButton").disabled = demoBlocked || condition.unavailable || !window.Service.online || state.stale || state.selectedDate < dateKey(new Date());
    $("#deviceDetailDialog").showModal();
  }
  async function openContactDialog(borrower = "", reservationId = "") {
    $("#contactTitle").textContent = borrower ? "预约沟通 · " + borrower : "预约沟通";
    $("#contactStatusText").textContent = "正在打开安全会话…";
    $("#chatThread").innerHTML = '<p class="chat-empty">正在读取消息…</p>';
    if ($("#deviceDetailDialog").open) $("#deviceDetailDialog").close();
    $("#contactDialog").showModal();
    try {
      if (!reservationId) throw new Error("这条旧登记没有预约平台会话，无法私信。请从账号预约记录发起沟通。");
      await window.AuthService.startChat(reservationId);
      $("#contactStatusText").textContent = "此对话仅对该预约的参与者开放。";
      clearInterval(openContactDialog.refreshTimer);
      openContactDialog.refreshTimer = setInterval(() => window.AuthService.refreshChat(window.currentConversationId), 4000);
    } catch (error) { $("#chatThread").innerHTML = '<p class="chat-empty">' + escapeHtml(error.message) + '</p>'; }
  }

  function populateBookingDevices(preferredId=state.selectedDeviceId) {
    const select = $("#bookingDevice");
    if (!select) return;
    if($("#bookingDialog").open) return;
    select.innerHTML = state.allDevices.map((device) => '<option value="' + escapeHtml(deviceId(device)) + '">' +
      escapeHtml(deviceName(device) + " · " + deviceCode(device)) + "</option>").join("");
    if (preferredId) select.value = preferredId;
  }
  function renderBookingDates() {
    $("#bookingDateCount").textContent=state.bookingDates.length+" / 5 天";
    $("#selectedDates").innerHTML = state.bookingDates.map((date) => '<button class="date-chip '+((state.bookingConflicts||[]).includes(date)?'is-conflict':'')+'" type="button" data-remove-date="' + escapeHtml(date) + '" title="移除日期">' + escapeHtml(date) + " ×</button>").join("");
    $$("[data-remove-date]").forEach((button) => button.addEventListener("click", () => {
      state.bookingDates = state.bookingDates.filter((date) => date !== button.dataset.removeDate);
      $("#bookingMessage").textContent="";
      renderBookingDates();
    }));
  }
  async function openBooking(preferredId) {
    const targetId=typeof preferredId==="string"?preferredId:state.selectedDeviceId;
    if ($("#bookingDialog").open)return;
    if(!state.identity?.id){showLogin();return;}
    if (!window.Service.online || state.stale) { notify("连接中断，不能提交预约"); return; }
    if (!targetId || !state.selectedDate) { notify("请先选择设备和日期"); return; }
    const selected = state.allDevices.find((device) => deviceId(device) === targetId);
    if (selected && deviceCondition(selected).unavailable) { notify("该设备在管理员已将此设备标记为故障或停用，暂不能预约"); return; }

    if (state.selectedDate < dateKey(new Date())) { notify("该日期已过期，无法预约"); return; }
    if(selected?.maintenanceDates?.includes(state.selectedDate)){notify("该日期设备正在维护，请选择其他日期。");return;}
    state.bookingConflicts = [];
    state.bookingDates = [state.selectedDate];
    $("#bookingDatePicker").min = dateKey(new Date());
    populateBookingDevices(targetId);
    renderBookingDates();
    $("#bookingDatePicker").value = state.selectedDate;
    $("#bookingRegistrant").textContent=state.identity.displayName||state.identity.email;
    updateBookingRule(true);
    $("#slotSuggestions").innerHTML = "";
    $("#bookingMessage").textContent = "";
    $("#bookingMessage").className = "form-message";
    $("#bookingDialog").showModal();
    // Validate selectable devices using the instructor's dedicated endpoint.
    const submit=$("#submitBooking");submit.disabled=true;
    const bookingOpenId=state.bookingOpenId=(state.bookingOpenId||0)+1;
    try{
      const result=await window.Service.getDeviceNos();
      if(!$("#bookingDialog").open||bookingOpenId!==state.bookingOpenId)return;
      const allowed=new Set(listFrom(result.data).map(String));
      if(!allowed.size){$("#bookingMessage").textContent="当前没有可预约设备。";return;}
      const select=$("#bookingDevice");
      for(const option of select.options){
        const device=state.allDevices.find(d=>deviceId(d)===option.value);
        option.disabled=!allowed.has(option.value)||(device&&deviceCondition(device).unavailable);
      }
      if(!select.value||select.selectedOptions[0]?.disabled){select.value=Array.from(select.options).find(o=>!o.disabled)?.value||"";}
      document.dispatchEvent(new Event("select:sync"));
      if(!select.value){$("#bookingMessage").textContent="当前没有可预约设备。";return;}
      updateBookingRule(true);
      submit.disabled=false;
    }catch(error){
      if(bookingOpenId===state.bookingOpenId)$("#bookingMessage").textContent="暂无法获取可预约设备，请关闭窗口后重试。";
    }
  }
  function renderBookingAlternatives(deviceId, dates, startTime, endTime, message) {
    $("#bookingMessage").textContent = message;
    const slots = [];
    const devices = [];
    const slotHtml = slots.map((slot) => '<button type="button" class="slot-suggestion" data-slot-start="' + slot.start + '" data-slot-end="' + slot.end + '">' + slot.start + '—' + slot.end + '</button>').join("");
    const deviceHtml = devices.map((device) => '<button type="button" class="slot-suggestion" data-alt-device="' + escapeHtml(device.id) + '">' + escapeHtml(device.name) + ' · ' + escapeHtml(device.id) + '</button>').join("");
    $("#slotSuggestions").innerHTML = (slotHtml ? '<p>可查看开放中的其他时段：</p>' + slotHtml : "") + (deviceHtml ? '<p>也可以查看其他候选设备：</p>' + deviceHtml : "") + (!slotHtml && !deviceHtml ? '' : "");
  }
  function updateBookingRule(reset=false){
    const device=state.allDevices.find(d=>deviceId(d)===$("#bookingDevice").value);
    const start=$("#bookingStartTime"),end=$("#bookingEndTime");
    const rule=device?.availableTime||"工作日 09:00—18:00";
    const max=Number(device?.maxDurationMinutes)||120;
    const match=rule.match(/(\d{2}:\d{2}).*?(\d{2}:\d{2})/);
    $("#bookingRule").textContent=rule+" · 单次最多 "+max+" 分钟";
    if(match){start.min=end.min=match[1];start.max=end.max=match[2];if(reset){start.value=match[1];const [h,m]=match[1].split(":").map(Number);const [eh,em]=match[2].split(":").map(Number);const n=Math.min(h*60+m+Math.min(max,60),eh*60+em);end.value=String(Math.floor(n/60)).padStart(2,"0")+":"+String(n%60).padStart(2,"0");}}
    const mins=v=>{const [h,m]=v.split(":").map(Number);return h*60+m;};
    const duration=mins(end.value)-mins(start.value);
    $("#bookingDuration").textContent=duration>0?duration+" 分钟":"—";
    return duration;
  }
  async function submitBooking(event) {
    event.preventDefault();
    if ($("#submitBooking").disabled)return;
    if (!state.bookingDates.length || !$("#bookingDevice").value) {
      $("#bookingMessage").textContent = "请选择设备和至少一个日期。";
      return;
    }
    if (!window.Service.online || state.stale) {
      $("#bookingMessage").textContent = "连接中断，不能提交。";
      return;
    }
    const requestedDeviceId = $("#bookingDevice").value;
    const requestedDates = state.bookingDates.slice();
    const requestedStart=$("#bookingStartTime").value,requestedEnd=$("#bookingEndTime").value;
    if(!state.identity?.id||updateBookingRule()<=0){$("#bookingMessage").textContent="请登录并选择有效使用时段。";return;}
    if (requestedDates.some(date => date < dateKey(new Date())) || requestedDates.length > 5 || new Set(requestedDates).size !== requestedDates.length) { $("#bookingMessage").textContent = "日期已过期或无效，请重新选择。"; return; }
    const requestedDevice = state.allDevices.find((device) => deviceId(device) === requestedDeviceId);
    if(requestedDates.some(d=>requestedDevice?.maintenanceDates?.includes(d))){$("#bookingMessage").textContent="所选日期有设备维护安排，请更换日期。";return;}
    if (requestedDevice && deviceCondition(requestedDevice).unavailable) {
      $("#bookingMessage").textContent = "该设备已被标记为故障或停用，请选择其他设备。";
      return;
    }

    $("#slotSuggestions").innerHTML = "";
    const button = $("#submitBooking");
    if(button.disabled)return;
    button.disabled = true;
    button.textContent = "正在提交…";
    try {
      const result = await window.Service.createReservation({
        deviceId: requestedDeviceId,
        dates: requestedDates,startTime:requestedStart,endTime:requestedEnd,
      });
      const payload = unwrap(result.data);
      const message = field(payload, ["message", "msg"], "预约成功。");
      saveReceipt(requestedDeviceId, requestedDevice ? deviceName(requestedDevice) : requestedDeviceId, requestedDates,requestedStart,requestedEnd,state.identity.displayName,updateBookingRule());
      $("#bookingMessage").textContent = "提交成功：" + (requestedDevice ? deviceName(requestedDevice) : requestedDeviceId) + "，" + requestedDates.join("、") + "。" + message;
      $("#bookingMessage").classList.add("success");
      if (state.identity?.id) window.CloudWorkflow?.refresh();
      state.selectedDeviceId = requestedDeviceId;
      state.selectedDate = requestedDates[0];
      state.currentYear=Number(state.selectedDate.slice(0,4)); state.currentMonth=Number(state.selectedDate.slice(5,7));
      
      $("#selectedDeviceLabel").textContent = (requestedDevice ? deviceName(requestedDevice) : requestedDeviceId) + " · " + requestedDeviceId;
      $("#usageDate").textContent = prettyDate(state.selectedDate);
      state.bookingMode = false;
      $("#bookingDialog").close();
      notify("预约成功");
      renderDevices();
      await loadDevices();
    } catch (error) {
      state.bookingConflicts = error.conflicts || [];
      renderBookingDates();
      const errorMessage = error.payload && (error.payload.message || error.payload.error)
        ? error.payload.message || error.payload.error
        : error.message;
      renderBookingAlternatives(requestedDeviceId, requestedDates, "", "", errorMessage + " 请调整日期后重试。");
      $("#bookingMessage").classList.remove("success");
      updateConnection(null);
    } finally {
      button.disabled = false;
      button.textContent = "提交预约";
    }
  }

  function selectedStatDevices() {
    return state.allDevices.filter((device) => state.statsSelection.includes(deviceId(device)));
  }
  function currentStatRows() {
    if (state.statsPeriod === "all") return selectedStatDevices().map((device) => ({
      No: deviceId(device), Name: deviceName(device), UseCount: deviceCount(device)
    }));
    return state.statsRows;
  }
  function renderStatsSummary(rows = currentStatRows()) {
    const counts = rows.map((row) => num(row.UseCount));
    const total = counts.reduce((sum, count) => sum + count, 0);
    const average = rows.length ? total / rows.length : null;
    const topIndex = counts.length ? counts.indexOf(Math.max(...counts)) : -1;
    const formatCount = (value) => new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 1 }).format(value);
    $("#selectedDeviceTotal").textContent = formatCount(state.statsSelection.length);
    $("#selectedUsageTotal").textContent = formatCount(total);
    $("#selectedUsageAverage").textContent = average === null ? "—" : formatCount(average);
    $("#mostUsedDevice").textContent = topIndex < 0 ? "—" : rows[topIndex].Name;
    $("#mostUsedDevice").title = topIndex < 0 ? "" : rows[topIndex].Name + " · " + formatCount(counts[topIndex]) + " 次";
    $("#mostUsedCount").textContent = topIndex < 0 ? "使用最多设备" : formatCount(counts[topIndex]) + (state.statsPeriod === "all" ? " 次使用" : " 次登记");
  }
  function updateCurrentPageSelect() {
    const visible = filteredDevices().slice((state.page - 1) * pageSize, state.page * pageSize);
    const checkbox = $("#selectCurrentPage");
    if (!checkbox) return;
    const selected = visible.filter((device) => state.statsSelection.includes(deviceId(device))).length;
    checkbox.checked = visible.length > 0 && selected === visible.length;
    checkbox.indeterminate = selected > 0 && selected < visible.length;
  }
  function renderStatsDeviceOptions() {
    const node = $("#statsDeviceList");
    if (!node) return;
    const visible = filteredDevices().slice((state.page - 1) * pageSize, state.page * pageSize);
    if (!state.allDevices.length) {
      node.innerHTML = '<p class="table-empty">暂无设备数据</p>';
      $("#statsPageLabel").textContent = "第 1 页";
      $("#statsPrev").disabled = true;
      $("#statsNext").disabled = true;
      updateCurrentPageSelect();
      renderStatsSummary([]);
      return;
    }
    node.innerHTML = visible.map((device) => {
      const id = deviceId(device);
      const condition = deviceCondition(device);
      const current = ["available", "maintenance", "disabled", "unknown"].includes(device.status) ? device.status : "unknown";
      const statusOptions = [["available","开放预约"],["maintenance","维护中"],["disabled","暂停使用"],["unknown","待设置"]]
        .map(([value,label]) => '<option value="' + value + '" ' + (current === value ? "selected" : "") + '>' + label + '</option>').join("");
      return '<div class="admin-device-row"><input type="checkbox" aria-label="选择' + escapeHtml(deviceName(device)) + '" value="' + escapeHtml(id) + '" ' + (state.statsSelection.includes(id) ? "checked" : "") + '><span class="admin-device-name">' + escapeHtml(deviceName(device)) + '</span><span class="admin-device-code">' + escapeHtml(id) + '</span><span class="admin-device-count">' + deviceCount(device) + ' 次</span><select aria-label="' + escapeHtml(deviceName(device)) + '的开放状态" class="admin-device-state ' + (condition.unavailable ? "unavailable" : "") + '" data-equipment-status="' + escapeHtml(id) + '" ' + (state.role !== "admin" ? "disabled hidden" : "") + '>' + statusOptions + '</select></div>';
    }).join("");
    $$('[data-equipment-status]', node).forEach((select) => select.addEventListener("change", async () => {
      if (state.role !== "admin" || !state.identity?.id) return;
      select.disabled = true;
      try {
        await window.AuthService.rest("equipment", { method: "PATCH", query: { device_no: "eq." + select.dataset.equipmentStatus }, body: { status: select.value }, prefer: "return=representation" });
        const device = state.allDevices.find((item) => deviceId(item) === select.dataset.equipmentStatus);
        if (device) { device.status = select.value; device.condition = select.value === "available" ? "开放预约" : select.value === "maintenance" ? "维护中" : select.value === "disabled" ? "暂停使用" : ""; device.available = select.value === "unknown" ? null : select.value === "available"; }
        renderDevices();
        window.CloudWorkflow?.refresh();
      } catch (error) { notify("设备状态更新失败：" + error.message); }
      finally { select.disabled = false; }
    }));
    $$('.admin-device-row input', node).forEach((input) => input.addEventListener("change", () => {
      if (input.checked && !state.statsSelection.includes(input.value)) state.statsSelection.push(input.value);
      if (!input.checked) state.statsSelection = state.statsSelection.filter((id) => id !== input.value);
      updateCurrentPageSelect();
      renderStatsSummary();
      loadStatistics();
    }));
    const pages = Math.max(1, Math.ceil(filteredDevices().length / pageSize));
    $("#statsPageLabel").textContent = "第 " + state.page + " / " + pages + " 页";
    $("#statsPrev").disabled = state.page <= 1;
    $("#statsNext").disabled = state.page >= pages;
    updateCurrentPageSelect();
    renderStatsSummary();
  }
  function setStatsHeading(range) {
    const isCumulative = state.statsPeriod === "all";
    const isPendingCustom = state.statsPeriod === "custom" && !range;
    $("#statsChartTitle").textContent = isCumulative ? "设备累计使用次数对比" : "设备区间登记次数对比";
    $("#exportStats").disabled=true;
    $("#statsRange").textContent = isCumulative ? "累计使用" : (range ? range.start + " 至 " + range.end : "待选区间");
    $("#selectedUsageTotalLabel").textContent = isCumulative ? "使用次数合计" : "区间登记次数合计";
    $("#selectedUsageAverageLabel").textContent = isCumulative ? "平均使用次数" : "平均区间登记次数";
    $("#statsPeriodNote").textContent = "";
    $("#statsChartCaption").textContent = "";
    if (isPendingCustom) $("#statsChart").innerHTML = '<p class="table-empty">请选择开始日期和结束日期，再点击“应用区间”。</p>';
  }
  function resolveStatsRange(period) {
    if (period === "all") return null;
    if (period === "custom") return state.statsRange;
    const end = dateKey(today);
    if (period === "month") return { start: end.slice(0, 7) + "-01", end };
    const startDate = new Date(today);
    startDate.setDate(today.getDate() - 29);
    return { start: dateKey(startDate), end };
  }
  function renderStatsChart(rows, range) {
    const node = $("#statsChart");
    if (!rows.length) {
      node.innerHTML = '<p class="table-empty">' + (state.stale ? "缓存中没有该范围的设备登记记录" : "暂未取得统计数据") + "</p>";
      return;
    }
    const sorted = rows.slice().sort((a, b) => num(b.UseCount) - num(a.UseCount));
    const maximum = Math.max(1, ...sorted.map((row) => num(row.UseCount)));
    node.innerHTML = sorted.map((row) => {
      const count = num(row.UseCount);
      return '<div class="bar-row"><span class="bar-name" title="' + escapeHtml(row.Name) + '">' + escapeHtml(row.Name) + '</span><div class="bar-track"><div class="bar-fill" style="--bar-width:' + Math.round(count / maximum * 100) + '%"></div></div><span class="bar-value">' + new Intl.NumberFormat("zh-CN").format(count) + "</span></div>";
    }).join("");
    setStatsHeading(range);
  }
  async function loadStatistics() {
    const node = $("#statsChart");
    const requestId = ++state.statsRequestId;
    const range = resolveStatsRange(state.statsPeriod);
    setStatsHeading(range);
    if (!state.statsSelection.length) {
      state.statsRows = [];
      renderStatsSummary([]);
      node.innerHTML = '<p class="table-empty">请在左侧勾选设备，查看累计次数或所选日期范围内的登记次数。</p>';
      return;
    }
    if (state.statsPeriod === "custom" && !range) {
      state.statsRows = [];
      renderStatsSummary([]);
      return;
    }
    renderStatsSummary();
    node.innerHTML = '<p class="table-empty"><span class="spinner"></span>正在读取统计数据…</p>';
    try {
      const result = state.statsPeriod === "all"
        ? await window.Service.getStatistics({ deviceIds: state.statsSelection })
        : await window.Service.getRangeStatistics({ deviceIds: state.statsSelection, start: range.start, end: range.end });
      if (requestId !== state.statsRequestId) return;
      updateConnection(result);
      const returned = listFrom(result.data, ["items", "statistics", "stats", "devices", "rows"]);
      const rows = returned.map((item) => {
        const id = String(field(item, ["No", "deviceId", "id", "code"], ""));
        const device = state.allDevices.find((entry) => deviceId(entry) === id);
        return {
          No: id,
          Name: String(field(item, ["Name", "deviceName", "name", "label"], device ? deviceName(device) : id)),
          UseCount: num(field(item, ["UseCount", "count", "usageCount", "useCount", "total", "value"], 0))
        };
      });
      state.statsRows = rows;
      renderStatsSummary(rows);
      renderStatsChart(rows, range);
      $("#exportStats").disabled=!rows.length;
    } catch (error) {
      if (requestId !== state.statsRequestId) return;
      state.statsRows = [];
      renderStatsSummary([]);
      node.innerHTML = '<p class="table-empty">' + escapeHtml(error.message) + "</p>";
      showError(error.message);
    }
  }
  // Role switching changes presentation only; authenticated role remains unchanged.
  function navigate(route) {
    if(["adminPanel","adminServices"].includes(route) && state.role!=="admin")return;
    const routeChanged = state.route !== route;
    state.route = route;
    state.adminView = ["adminPanel","adminServices"].includes(route);
    document.body.dataset.page = route;
    document.body.dataset.adminAccess = state.role === "admin" && state.identity?.id ? "true" : "false";
    $(".workspace").hidden = !["home","devices"].includes(route);
    $("#adminPanel").hidden = route !== "adminPanel";
    $("#adminNavLink").hidden = !state.adminView;
    $("#adminServicesNav").hidden = !state.adminView;
    $$(".main-nav a:not(.admin-nav-link)").forEach(a=>a.hidden=state.adminView);
    $("#userViewButton").setAttribute("aria-pressed", String(!state.adminView));
    $("#adminViewButton").setAttribute("aria-pressed", String(state.adminView));
    $$(".nav-link").forEach(link=>link.classList.toggle("active",link.getAttribute("href")==="#"+route));
    if (state.adminView) {
      state.search="";state.category="全部";state.page=1;$("#deviceSearch").value="";$("#deviceCategory").value="";
      if (state.allDevices.length && !state.statsSelection.length) state.statsSelection=state.allDevices.map(deviceId);
      renderStatsDeviceOptions(); if (state.allDevices.length) loadStatistics();
    }
    if (routeChanged && ["home","devices"].includes(route)) { state.page=1; if(state.allDevices.length) renderDevices(); }
    if (location.hash !== "#"+route) history.replaceState(null,"","#"+route);
    window.scrollTo(0,0);
  }
  function setRoleView(){ navigate(state.adminView ? "adminPanel" : "home"); }
  // Receipts are local evidence of successful registrations, not account-owned server records.
  function receiptKey(){return "campus:receipts:"+ (state.identity?.id || "local");}
  function readReceipts(){try{return JSON.parse(localStorage.getItem(receiptKey())||"[]");}catch{return [];}}
  function saveReceipt(id,name,dates,start,end,owner,duration){try{localStorage.setItem(receiptKey(),JSON.stringify([{id,name,dates,start,end,owner,duration,registered:new Date().toISOString()},...readReceipts()].slice(0,100)));}catch{} renderReceipts();}
  function renderReceipts(){
    const rows=readReceipts();
    $("#localReceipts").innerHTML='<h4>本机预约回执</h4>'+ (rows.length ? rows.map(r=>'<article class="compact-record"><div><strong>'+escapeHtml(r.name)+'</strong><span>'+escapeHtml(r.id)+'</span></div><p>'+escapeHtml(r.dates.join("、"))+(r.start?' · '+escapeHtml(r.start+'—'+r.end+' · '+r.duration+' 分钟 · '+r.owner):'')+'</p><small>'+escapeHtml(new Date(r.registered).toLocaleString("zh-CN"))+' · 提交成功</small></article>').join(""):'<p class="workflow-empty">暂无本机预约回执。</p>');
  }
  function applyCalendarMonth() {
    const year = Number($("#calendarYear").value);
    const month = Number($("#calendarMonth").value);
    if (year < calendarMinYear || year > calendarMaxYear || month < 1 || month > 12) return;
    state.currentView = "month";
    $$(".view-button").forEach((button) => button.classList.toggle("is-active", button.dataset.view === "month"));
    $("#monthYearPicker").hidden = true;
    $("#monthPickerToggle").setAttribute("aria-expanded", "false");
    moveCalendar(new Date(year,month-1,1));
  }
  function setStatsPeriod(period) {
    state.statsPeriod = period;
    $("#customStatsRange").hidden = period !== "custom";
    $("#statsRangeError").textContent = "";
    if (period === "custom") {
      const end = dateKey(today);
      $("#statsStartDate").value = state.statsRange?.start || end.slice(0, 7) + "-01";
      $("#statsEndDate").value = state.statsRange?.end || end;
      state.statsRange = null;
    } else {
      state.statsRange = resolveStatsRange(period);
    }
    loadStatistics();
  }
  function applyCustomStatsRange() {
    const start = $("#statsStartDate").value;
    const end = $("#statsEndDate").value;
    const startYear = Number(start.slice(0, 4));
    const endYear = Number(end.slice(0, 4));
    if (!start || !end || start > end || startYear < calendarMinYear || endYear > calendarMaxYear) {
      $("#statsRangeError").textContent = "请选择有效范围：开始日期不得晚于结束日期，年份需在 " + calendarMinYear + "—" + calendarMaxYear + " 之间。";
      return;
    }
    state.statsRange = { start, end };
    $("#statsRangeError").textContent = "";
    loadStatistics();
  }
  function changeMonth(offset) {
    let day=new Date(state.selectedDate+"T00:00:00");
    if(state.currentView==="month"){
      day=new Date(state.currentYear,state.currentMonth-1+offset,1);
    }else day.setDate(day.getDate()+offset*(state.currentView==="week"?7:1));
    if(day.getFullYear()<calendarMinYear||day.getFullYear()>calendarMaxYear)return;
    moveCalendar(day);
  }
  function moveCalendar(day){
    state.currentYear=day.getFullYear();state.currentMonth=day.getMonth()+1;
    state.selectedDate=dateKey(day);state.usagePage=1;state.currentHistoryDevice=null;
    $("#usageDate").textContent=prettyDate(state.selectedDate);
    updateConnection(null);loadCalendar();loadDailyUsage();
  }
  function exportStatistics(){
    if(!state.statsRows.length){notify("暂无可导出的统计记录");return;}
    const cell=value=>{const raw=String(value??"");return '"'+(/^[=+@-]/.test(raw)?"'"+raw:raw).replace(/"/g,'""')+'"';};
    const rows=[["设备编号","设备名称","使用次数","统计范围"],...state.statsRows.map(r=>[r.No,r.Name,r.UseCount,$("#statsRange").textContent])];
    const url=URL.createObjectURL(new Blob(["\ufeff"+rows.map(r=>r.map(cell).join(",")).join("\r\n")],{type:"text/csv;charset=utf-8"}));
    const link=document.createElement("a");link.href=url;link.download="设备使用统计-"+dateKey(new Date())+".csv";link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  function bindEvents() {
    document.addEventListener("device:history",e=>{const d=state.allDevices.find(x=>deviceId(x)===e.detail);if(d){navigate("home");loadHistory(d);}});
    document.addEventListener("workflow:update", () => loadDevices());
    document.addEventListener("auth:session", (event) => enterAuthenticatedSession(event.detail));
    $("#logoutButton").addEventListener("click", logoutDemo);
    $("#detailContactButton").addEventListener("click", () => { $("#deviceDetailDialog").close(); navigate("serviceDesk"); $("#openCoordinationList").scrollIntoView({block:"center"}); });
    $("#detailHistoryButton").addEventListener("click", () => {
      const device = state.detailDevice;
      if (device) { $("#deviceDetailDialog").close(); navigate("home"); loadHistory(device); }
    });
    $("#detailReserveButton").addEventListener("click", async () => {
      if (!state.detailDevice) return;
      const id=deviceId(state.detailDevice);
      $("#deviceDetailDialog").close();
      openBooking(id);
    });
    $("#closeContactDialog").addEventListener("click", () => $("#contactDialog").close());
    $$('a[href^="#"]').filter(a=>["#home","#devices","#serviceDesk","#guide","#notices","#adminPanel","#adminServices"].includes(a.getAttribute("href"))).forEach(link=>link.addEventListener("click",event=>{event.preventDefault();navigate(link.getAttribute("href").slice(1));}));
    $("#userViewButton").addEventListener("click",()=>navigate("home"));
    $("#adminViewButton").addEventListener("click",async()=>{
      if(state.role!=="admin" || !state.identity?.id){
        await window.AuthService.signOut();window.CloudWorkflow?.setContext(null);state.identity=null;state.role="user";state.adminView=false;window.AuthService.setMode("login");$("#loginAccount").value="";$("#loginPassword").value="";showLogin("admin");
        $("#loginError").textContent="请选择管理端账号登录。";$("#loginAccount").focus();return;
      }
      navigate("adminPanel");
    });
    $("#deviceCategory").addEventListener("change",e=>{state.category=e.target.value||"全部";state.page=1;renderDevices();});
    $("#deviceSort").addEventListener("change",e=>{state.sort=e.target.value;state.page=1;renderDevices();});

    $("#contactDialog").addEventListener("close",()=>{clearInterval(openContactDialog.refreshTimer);clearInterval(window.chatRefreshTimer);});
    $("#prevPage").addEventListener("click", () => { if (state.page > 1) { state.page--; renderDevices(); } });
    $("#nextPage").addEventListener("click", () => { if (state.page * pageSize < filteredDevices().length) { state.page++; renderDevices(); } });
    $("#statsPrev").addEventListener("click", () => { if (state.page > 1) { state.page--; renderStatsDeviceOptions(); } });
    $("#statsNext").addEventListener("click", () => { if (state.page * pageSize < filteredDevices().length) { state.page++; renderStatsDeviceOptions(); } });
    $("#selectCurrentPage").addEventListener("change", (event) => {
      const ids = filteredDevices().slice((state.page - 1) * pageSize, state.page * pageSize).map(deviceId);
      state.statsSelection = event.target.checked
        ? Array.from(new Set(state.statsSelection.concat(ids)))
        : state.statsSelection.filter((id) => !ids.includes(id));
      renderStatsDeviceOptions(); loadStatistics();
    });
    $("#deviceImportFile")?.addEventListener("change", async (event) => {
      const file = event.currentTarget.files?.[0]; if (!file) return;
      try {
        const data = JSON.parse(await file.text());
        const rows = listFrom(data, ["items", "devices", "rows", "list", "results"]);
        if (!rows.length || rows.some((item) => !item.No && !item.device_no || !item.Name && !item.name)) throw new Error("文件必须包含含有 No/Name 字段的设备数组。");
        const normalized = rows.map((item) => ({ No: item.No ?? item.device_no, Name: item.Name ?? item.name, UseCount: item.UseCount ?? item.use_count ?? 0 }));
        await window.CloudService.importCourseDevices(normalized);
        notify("已导入 " + normalized.length + " 件设备。请在后台维护设备状态和档案后开放预约。");
        await loadDevices();
      } catch (error) { notify("导入失败：" + error.message); }
      finally { event.currentTarget.value = ""; }
    });
    $("#selectAllDevices").addEventListener("click", () => {
      state.statsSelection = state.allDevices.map(deviceId);
      renderStatsDeviceOptions(); loadStatistics();
    });
    $("#clearSelection").addEventListener("click", () => {
      state.statsSelection = [];
      renderStatsDeviceOptions(); loadStatistics();
    });
    $("#deviceSearch").addEventListener("input", (event) => {
      clearTimeout(state.searchTimer);
      state.search = event.target.value.trim();
      state.searchTimer = setTimeout(() => { state.page = 1; renderDevices(); }, 180);
    });
    $("#calendarToday").addEventListener("click",()=>moveCalendar(new Date()));
    $("#backToDaily").addEventListener("click",()=>{state.currentHistoryDevice=null;state.usagePage=1;$("#usageDate").textContent=prettyDate(state.selectedDate);loadDailyUsage();});
    $("#exportStats").addEventListener("click",exportStatistics);
    $("#prevMonth").addEventListener("click", () => changeMonth(-1));
    $("#nextMonth").addEventListener("click", () => changeMonth(1));
    $("#monthPickerToggle").addEventListener("click", () => {
      const picker = $("#monthYearPicker");
      picker.hidden = !picker.hidden;
      $("#monthPickerToggle").setAttribute("aria-expanded", String(!picker.hidden));
      if (!picker.hidden) {
        $("#calendarYear").value = String(state.currentYear);
        $("#calendarMonth").value = String(state.currentMonth);
        $("#calendarYear").focus();
      }
    });
    $("#applyCalendarMonth").addEventListener("click", applyCalendarMonth);
    document.addEventListener("click", (event) => {
      if (!event.target.closest(".calendar-title-wrap") && !$("#monthYearPicker").hidden) {
        $("#monthYearPicker").hidden = true;
        $("#monthPickerToggle").setAttribute("aria-expanded", "false");
      }
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !$("#monthYearPicker").hidden) {
        $("#monthYearPicker").hidden = true;
        $("#monthPickerToggle").setAttribute("aria-expanded", "false");
      }
    });
    $("#statsPeriod").addEventListener("change", (event) => setStatsPeriod(event.target.value));
    $("#applyStatsRange").addEventListener("click", applyCustomStatsRange);
    $$(".view-button").forEach((button) => button.addEventListener("click", () => {
      state.currentView = button.dataset.view;
      $$(".view-button").forEach((item) => item.classList.toggle("is-active", item === button));
      loadCalendar();
    }));
    $$(".segmented button").forEach((button) => button.addEventListener("click", () => {
      state.usageStatus = button.dataset.usage;
      state.usagePage = 1;
      state.currentHistoryDevice = null;
      $$(".segmented button").forEach((item) => item.classList.toggle("is-active", item === button));
      loadDailyUsage();
    }));
    $("#reserveButton").addEventListener("click", openBooking);
    $("#usagePrev").addEventListener("click", () => {
      if (state.usagePage > 1) {
        state.usagePage--;
        if (state.currentHistoryDevice) loadHistory(); else loadDailyUsage();
      }
    });
    $("#usageNext").addEventListener("click", () => {
      if (state.usagePage * pageSize < state.usageTotal) {
        state.usagePage++;
        if (state.currentHistoryDevice) loadHistory(); else loadDailyUsage();
      }
    });
    $("#bookingForm").addEventListener("submit", submitBooking);
    $("#cancelBooking").addEventListener("click", () => $("#bookingDialog").close());
    $("#bookingDialog").addEventListener("close", () => { state.bookingMode = false; renderCalendar(); });
    $("#bookingStartTime").addEventListener("input",()=>updateBookingRule());
    $("#bookingEndTime").addEventListener("input",()=>updateBookingRule());
    $("#bookingDevice").addEventListener("change", (event) => { updateBookingRule(true);state.bookingConflicts=[];renderBookingDates();$("#bookingMessage").textContent=""; });
    $("#addBookingDate").addEventListener("click", () => {
      const date = $("#bookingDatePicker").value;
      if (!date) { notify("先选择一个日期"); return; }
      if (date < dateKey(new Date())) { notify("该日期已过期，无法预约"); return; }
      if (state.bookingDates.includes(date)) { notify("这个日期已经添加"); return; }
      if (state.bookingDates.length >= 5) { notify("一次最多选择五个日期"); return; }
      state.bookingDates.push(date);
      state.bookingDates.sort();
      renderBookingDates();
      $("#bookingMessage").textContent="已添加 "+date+"，共 "+state.bookingDates.length+" / 5 天。";
      $("#bookingMessage").classList.add("success");
    });

    $("#serverStatus").addEventListener("click", async () => {
      setStatus("连接中","","正在刷新");await loadDevices();
      notify(window.Service.online&&!state.stale?"连接正常":"暂未恢复连接");
    });
  }
  async function start() {
    bindEvents();
    $("#waitlistDate").min=dateKey(new Date());
    $("#maintenanceDate").min=dateKey(new Date());
    initCalendarPicker();
    state.selectedDate = dateKey(today);
    state.currentView = "month";
    $("#usageDate").textContent = prettyDate(state.selectedDate);
    try {const identity=await window.AuthService.init();if(identity)await enterAuthenticatedSession(identity);else showLogin();}
    catch(error){showLogin();$("#loginError").textContent="无法连接登录服务，请启动本地服务。";}
    if (!state.selectedDeviceId && document.body.classList.contains("is-authenticated")) renderCalendar();
    setInterval(async()=>{ if (!document.body.classList.contains("is-authenticated")) return; const wasOffline=state.stale || !window.Service.online; try { const result=await window.Service.checkHealth(); if (result.stale) { updateConnection(result); return; } if(wasOffline) await loadDevices(); } catch { showError("连接中断"); } },15000);
  }
  start().catch(error => { console.error("Application startup failed", error); notify("页面初始化失败，请刷新重试"); });
})();

