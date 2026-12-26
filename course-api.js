/* Course v0.1 WCF adapter. The teacher's service is the source of truth
   for equipment, date records and registration. It is intentionally date-based:
   the protocol does not accept time slots, purpose text or user identity. */
(function () {
  "use strict";
  const config = window.SITE_CONFIG || {};
  const base = String(config.courseApiBaseUrl || "http://127.0.0.1:12345").replace(/\/+$/, "");
  const timeout = Number(config.courseApiTimeoutMs) || 8000;
  const cache = new Map();
  let staleMode = false;
  const storagePrefix = "wu-jin-qi-yong:course-cache:v1:";
  function readStored(key) {
    try { const raw=localStorage.getItem(storagePrefix+key); return raw?JSON.parse(raw):null; } catch { return null; }
  }
  function writeStored(key,value) {
    try { localStorage.setItem(storagePrefix+key,JSON.stringify({savedAt:Date.now(),value})); } catch { /* optional cache */ }
  }
  function getStored(key) { const item=readStored(key); return item&&item.value!==undefined?item.value:null; }
  function clearStored() {
    try {
      for(let i=localStorage.length-1;i>=0;i--) {
        const key=localStorage.key(i);
        if(key&&key.startsWith(storagePrefix)) localStorage.removeItem(key);
      }
    } catch { /* optional cache */ }
  }
  function parseDotNetDate(value) {
    if (value instanceof Date) return value;
    if (typeof value === "number") return new Date(value);
    const match = String(value || "").match(/\/Date\((-?\d+)/);
    if (match) return new Date(Number(match[1]));
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  function dateKey(value) {
    const raw=String(value||"");
    if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}(?:$|T| )/.test(raw)) return raw.slice(0,10);
    const dotnet=raw.match(/\/Date\((-?\d+)([+-]\d{4})?\)\//);
    let date;
    if(dotnet) {
      const offset=dotnet[2] ? (Number(dotnet[2].slice(1,3))*60+Number(dotnet[2].slice(3,5)))*(dotnet[2][0]==="-"?-1:1) : 480;
      date=new Date(Number(dotnet[1])+offset*60000);
      return [date.getUTCFullYear(),String(date.getUTCMonth()+1).padStart(2,"0"),String(date.getUTCDate()).padStart(2,"0")].join("-");
    }
    date=parseDotNetDate(value);
    if(!date) return "";
    return [date.getFullYear(),String(date.getMonth()+1).padStart(2,"0"),String(date.getDate()).padStart(2,"0")].join("-");
  }
  async function request(path, params = {}) {
    const url = new URL(base + "/" + path);
    Object.entries(params).forEach(([key,value]) => url.searchParams.set(key, String(value)));
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      const response = await fetch(url.toString(), { method:"GET", mode:"cors", cache:"no-store", signal:controller.signal, headers:{Accept:"application/json, application/xml, text/xml, */*"} });
      if (!response.ok) throw new Error("课程模拟服务端返回 HTTP " + response.status);
      const text = await response.text();
      const type = response.headers.get("content-type") || "";
      if (/xml/i.test(type) || /^\s*</.test(text)) {
        const doc = new DOMParser().parseFromString(text, "application/xml");
        if (doc.querySelector("parsererror")) throw new Error("课程服务端返回的 XML 无法解析。");
        return Array.from(doc.querySelectorAll("string")).map(node => node.textContent.trim());
      }
      if (!text.trim()) return null;
      try { return JSON.parse(text); } catch { return text.trim(); }
    } catch (error) {
      if (error.name === "AbortError") throw new Error("连接课程模拟服务端超时，请确认 127.0.0.1:12345 服务已启动。");
      if (error instanceof TypeError) throw new Error("无法连接课程模拟服务端。请启动模拟服务端，并确认浏览器允许本地 HTTP 请求及 CORS。");
      throw error;
    } finally { clearTimeout(timer); }
  }
  async function allDevices() {
    // Always revalidate the device directory so cached data never implies connectivity.
    try {
      const rows = [];
      for (let page=1; page<=50; page++) {
        const part = await request("getDevices", {page,pageSize:1000});
        if (!Array.isArray(part)) throw new Error("getDevices 未返回设备数组，请检查课程服务端版本。");
        rows.push(...part);
        if (part.length < 1000) break;
      }
      cache.set("devices", rows); writeStored("devices",rows); staleMode=false;
      return rows;
    } catch(error) {
      const saved=getStored("devices");
      if(Array.isArray(saved)) { cache.set("devices",saved); staleMode=true; return saved; }
      throw error;
    }
  }
  const api = {
    get stale() { return staleMode; },
    request, parseDotNetDate, dateKey,
    async getDevices() { const rows=await allDevices(); return {data:{items:rows.map(d=>({...d,category:"共享设备",available:null,status:"unknown",condition:""})),total:rows.length},stale:staleMode}; },
    async getDeviceNos() { return {data:await request("getDeviceNo"),stale:false}; },
    async getRecordsByNo(no,start,end) {
      const key="records:"+no+":"+start+":"+end;
      try {
        const rows=await request("getRecordByNo",{no,start,end});
        if (!Array.isArray(rows)) throw new Error("getRecordByNo 未返回登记记录数组。");
        // Keep the query boundaries explicit even if the service returns a wider set.
        const scoped=rows.filter(r=>dateKey(r.UseDate)>=start&&dateKey(r.UseDate)<=end);
        writeStored(key,scoped); staleMode=false; return scoped;
      } catch(error) {
        const saved=getStored(key);
        if(Array.isArray(saved)) { staleMode=true; return saved; }
        // A previously cached complete history also covers narrower date ranges.
        const full=getStored("records:"+no+":2000-01-01:2100-12-31");
        if(Array.isArray(full)&&start>="2000-01-01"&&end<="2100-12-31"){
          staleMode=true;return full.filter(r=>dateKey(r.UseDate)>=start&&dateKey(r.UseDate)<=end);
        }
        throw error;
      }
    },
    async getCalendar({year,month,deviceId,rangeStart,rangeEnd}) {
      const start=rangeStart||year+"-"+String(month).padStart(2,"0")+"-01";
      const last=new Date(Number(year),Number(month),0);
      const end=rangeEnd||year+"-"+String(month).padStart(2,"0")+"-"+String(last.getDate()).padStart(2,"0");
      const rows=await this.getRecordsByNo(deviceId,start,end);
      return {data:rows.map(r=>({ ...r, date:dateKey(r.UseDate), booked:true, mine:false })),stale:staleMode};
    },
    async getDailyUsage({date,status,page=1,pageSize=5}) {
      const records=[];
      const dailyKey="daily:"+date;
      try {
        for(let p=1;p<=100;p++) {
          const batch=await request("getRecordByDate",{date,page:p,pageSize:1000});
          if(!Array.isArray(batch)) throw new Error("getRecordByDate 未返回登记记录数组。");
          records.push(...batch);
          if(batch.length<1000) break;
        }
        writeStored(dailyKey,records); staleMode=false;
      } catch(error) {
        const saved=getStored(dailyKey);
        if(!Array.isArray(saved)) throw error;
        records.length=0; records.push(...saved); staleMode=true;
      }
      const dailyStale=staleMode;
      const devices=await allDevices();
      staleMode=staleMode||dailyStale;
      const byNo=new Map(devices.map(d=>[String(d.No),d]));
      const booked=new Set(records.map(r=>String(r.No)));
      let items=status==="idle"
        ? devices.filter(d=>!booked.has(String(d.No))).map(d=>({...d,UseDate:date,isNoRegistration:true,statusText:"暂无登记"}))
        : records.map(r=>({...r,...(byNo.get(String(r.No))||{}),UseDate:dateKey(r.UseDate)||date,RegTime:r.RegTime,registration:parseDotNetDate(r.RegTime)?.toLocaleString("zh-CN")||"—",registrationTime:parseDotNetDate(r.RegTime)?.toLocaleString("zh-CN")||"—",timeRange:"按自然日登记",purpose:"—",statusText:"已登记",reservationStatus:"confirmed",startTime:"按自然日登记",endTime:"",duration:"未记录",userName:"历史登记未记录"}));
      const offset=(Math.max(1,Number(page)||1)-1)*Number(pageSize||5);
      return {data:{items:items.slice(offset,offset+pageSize),total:items.length},stale:staleMode};
    },
    async getDeviceHistory(id,{page=1,pageSize=5}={}) {
      const rows=await this.getRecordsByNo(id,"2000-01-01","2100-12-31");
      const historyStale=staleMode;
      const devices=await allDevices(); staleMode=staleMode||historyStale; const device=devices.find(d=>String(d.No)===String(id))||{};
      const mapped=rows.map(r=>({...r,...device,UseDate:dateKey(r.UseDate),registration:parseDotNetDate(r.RegTime)?.toLocaleString("zh-CN")||"—",timeRange:"按自然日登记",purpose:"—",startTime:"按自然日登记",endTime:"",duration:"未记录",statusText:"已登记",userName:"历史登记未记录"})).sort((a,b)=>(parseDotNetDate(b.RegTime)?.getTime()||0)-(parseDotNetDate(a.RegTime)?.getTime()||0) || String(b.UseDate).localeCompare(String(a.UseDate)));
      const offset=(page-1)*pageSize;
      return {data:{items:mapped.slice(offset,offset+pageSize),total:mapped.length},stale:staleMode};
    },
    async registerDevice({deviceId,dates}) {
      const ordered=[...new Set(dates)].sort();
      if (!ordered.length || ordered.length > 5 || ordered.length !== dates.length) throw new Error("请选择 1 至 5 个不重复的日期。");
      const day = dateKey(new Date());
      if (ordered.some(d => !/^\d{4}-\d{2}-\d{2}$/.test(d) || d < day || new Date(d+"T00:00:00").toString() === "Invalid Date" || dateKey(new Date(d+"T00:00:00")) !== d)) throw new Error("预约日期已过期或无效。");
      const result=await request("regDevice",{No:deviceId,UseDates:ordered.join(",")});
      if (!Array.isArray(result) && result !== true && result !== "true") throw new Error("登记结果无法确认，请先查看登记记录，避免重复提交。");
      if (Array.isArray(result)&&result.length) {
        const conflicts=result.map(dateKey).filter(Boolean);
        if(conflicts.length) { const error = new Error("以下日期已被占用："+conflicts.join("、")+"。请移除冲突日期后重新提交。"); error.conflicts=conflicts; throw error; }
        throw new Error("登记结果无法确认，请先查看登记记录。");
      }
      // Retain previously verified snapshots for offline viewing; subsequent reads revalidate.
      cache.clear(); staleMode=false;
      return {data:{items:[],message:"课程模拟服务端已处理登记请求。"},stale:false};
    },
    clearCache(){cache.clear();}
  };
  window.CourseApi=Object.freeze(api);
})();
