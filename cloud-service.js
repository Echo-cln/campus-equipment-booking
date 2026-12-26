/* Course service is authoritative for equipment and date registration.
   Local account storage contributes optional equipment metadata. */
(function () {
  "use strict";
  let reachable = false;
  const deviceMap = row => ({
    ...row, No:String(row.No), Name:String(row.Name), UseCount:Number(row.UseCount)||0,
    category:row.category||"共享设备",
    available:row.available===true?true:row.available===false?false:(row.status==="available"?true:["maintenance","disabled","fault","broken"].includes(row.status)?false:null),
    status:row.status||"unknown", condition:row.condition||""
  });
  async function enrichWithLocalMetadata(rows) {
    if (!window.AuthService?.configured || !window.AuthService.hasSession) return rows;
    try {
      const [metadata,maintenance]=await Promise.all([window.AuthService.rest("equipment",{query:{select:"*"}}),window.AuthService.rest("maintenance_windows")]);
      const byNo=new Map((metadata||[]).map(item=>[String(item.device_no),item]));
      return rows.map(row=>{
        const extra=byNo.get(String(row.No))||{status:"available",open_hours:"工作日 09:00—18:00",max_duration_minutes:120};
        return deviceMap({...row,maintenanceDates:maintenance.filter(m=>m.device_no===String(row.No)).map(m=>m.date),category:extra.category||(/打印/.test(row.Name)?"打印设备":/工作站|计算/.test(row.Name)?"计算设备":row.category),location:extra.location||"未登记",
          model:extra.model||"未登记",availableTime:extra.open_hours||"",maxDurationMinutes:extra.max_duration_minutes||"",
          status:extra.status||"unknown",condition:extra.status_note||"",statusNote:extra.status_note||"",description:extra.description||"共享设备，使用前请检查设备状态。"});
      });
    } catch(error) { console.warn("Optional equipment metadata unavailable:",error.message); return rows; }
  }
  async function enrichRecords(result){
    if(!window.AuthService?.hasSession)return result;
    const metadata=await window.AuthService.rest("booking_metadata");
    const rows=result.data.items;
    result.data.items=rows.map(r=>{
      const m=metadata.find(x=>x.device_no===String(r.No)&&x.date===window.CourseApi.dateKey(r.UseDate)&&(x.registration_raw===String(r.RegTime??"")||!x.registration_raw));
      return m?{...r,userName:m.owner_name}:r;
    });return result;
  }
  // Course registrations and their account metadata describe one event. Only
  // separate local history is added to the course counts.
  async function localHistoryCounts(deviceIds,start,end){
    const counts=new Map(deviceIds.map(id=>[String(id),0]));
    if(!window.AuthService?.hasSession)return counts;
    const records=await window.AuthService.rest("reservations");
    for(const row of records){
      const id=String(row.device_no);
      if(!counts.has(id)||row.source==="course"||row.source==="demo_coordination"||
         !["completed","confirmed"].includes(row.status))continue;
      const day=row.date||window.CourseApi.dateKey(new Date(row.starts_at));
      if(!day||(start&&day<start)||(end&&day>end))continue;
      counts.set(id,counts.get(id)+1);
    }
    return counts;
  }
  const service={
    get online() { return reachable; },
    get lastError() { return reachable?"":"课程模拟服务端尚未完成连接检查"; },
    cloud:false,routes:{},
    async checkHealth(){
      try{const r=await window.CourseApi.getDevices();reachable=!r.stale;return{data:reachable,stale:r.stale};}
      catch(error){reachable=false;throw error;}
    },
    async getDevices(){
      try{
        const result=await window.CourseApi.getDevices();
        const rows=await enrichWithLocalMetadata(result.data.items);
        reachable=!result.stale;
        return{data:{items:rows.map(deviceMap),total:result.data.total},stale:result.stale};
      }catch(error){reachable=false;throw error;}
    },
    async getDeviceNos(){return window.CourseApi.getDeviceNos();},
    async getCalendar(args){const r=await window.CourseApi.getCalendar(args);reachable=!r.stale;return r;},
    async getDailyUsage(args){const r=await window.CourseApi.getDailyUsage(args);reachable=!r.stale;return enrichRecords(r);},
    async getDeviceHistory(id,options){const r=await window.CourseApi.getDeviceHistory(id,options);reachable=!r.stale;return enrichRecords(r);},
    async getStatistics({deviceIds}){
      const result=await window.CourseApi.getDevices();
      const local=await localHistoryCounts(deviceIds);
      reachable=!result.stale;
      return{data:result.data.items.filter(r=>deviceIds.includes(String(r.No))).map(r=>{
        const courseCount=Number(r.UseCount)||0,localCount=local.get(String(r.No))||0;
        return {No:r.No,Name:r.Name,courseCount,localCount,UseCount:courseCount+localCount};
      }),stale:result.stale};
    },
    async getRangeStatistics({deviceIds,start,end}){
      if(!start||!end||start>end)throw new Error("请填写有效的统计日期范围。");
      const local=await localHistoryCounts(deviceIds,start,end);
      const rows=[];let stale=false;
      for(const id of deviceIds){
        const records=await window.CourseApi.getRecordsByNo(id,start,end);
        stale=stale||window.CourseApi.stale;
        const courseCount=records.length,localCount=local.get(String(id))||0;
        rows.push({No:id,courseCount,localCount,UseCount:courseCount+localCount});
      }
      reachable=!stale;
      return{data:{items:rows},stale};
    },
    async createReservation({deviceId,dates}){
      const data=await window.AuthService.authRequest("/local-booking",{deviceId,dates});reachable=true;return {data,stale:false};
    },
    formatDate(value){return String(value||"").slice(0,10);},
    formatDateTime(value){const date=window.CourseApi.parseDotNetDate(value);return date?date.toLocaleString("zh-CN",{hour12:false}):"—";},
    async importCourseDevices(devices){
      const rows=devices.map(d=>({device_no:String(d.No),name:String(d.Name),use_count:Number(d.UseCount)||0}));
      return window.AuthService.rest("equipment",{method:"POST",query:{on_conflict:"device_no"},body:rows,prefer:"resolution=merge-duplicates,return=representation"});
    }
  };
  window.CloudService=Object.freeze(service);
})();

