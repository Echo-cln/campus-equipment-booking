/* Course service is authoritative for equipment and date registration.
   Supabase contributes optional equipment metadata only for authenticated users. */
(function () {
  "use strict";
  let reachable = false;
  const deviceMap = row => ({
    ...row, No:String(row.No), Name:String(row.Name), UseCount:Number(row.UseCount)||0,
    category:row.category||"共享设备",
    available:row.available===true?true:row.available===false?false:(row.status==="available"?true:["maintenance","disabled","fault","broken"].includes(row.status)?false:null),
    status:row.status||"unknown", condition:row.condition||""
  });
  async function enrichWithCloudMetadata(rows) {
    if (!window.AuthService?.configured || !window.AuthService.hasSession) return rows;
    try {
      const metadata=await window.AuthService.rest("equipment",{query:{select:"device_no,category,location,model,open_hours,max_duration_minutes,status,status_note,description"}});
      const byNo=new Map((metadata||[]).map(item=>[String(item.device_no),item]));
      return rows.map(row=>{
        const extra=byNo.get(String(row.No));
        if(!extra)return row;
        return deviceMap({...row,category:extra.category||row.category,location:extra.location||"",
          model:extra.model||"",availableTime:extra.open_hours||"",maxDurationMinutes:extra.max_duration_minutes||"",
          status:extra.status||"unknown",condition:extra.status_note||"",description:extra.description||""});
      });
    } catch(error) { console.warn("Optional equipment metadata unavailable:",error.message); return rows; }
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
        const rows=await enrichWithCloudMetadata(result.data.items);
        reachable=!result.stale;
        return{data:{items:rows.map(deviceMap),total:result.data.total},stale:result.stale};
      }catch(error){reachable=false;throw error;}
    },
    async getDeviceNos(){return window.CourseApi.getDeviceNos();},
    async getCalendar(args){const r=await window.CourseApi.getCalendar(args);reachable=!r.stale;return r;},
    async getDailyUsage(args){const r=await window.CourseApi.getDailyUsage(args);reachable=!r.stale;return r;},
    async getDeviceHistory(id,options){const r=await window.CourseApi.getDeviceHistory(id,options);reachable=!r.stale;return r;},
    async getStatistics({deviceIds}){
      const result=await window.CourseApi.getDevices();reachable=!result.stale;
      return{data:result.data.items.filter(r=>deviceIds.includes(String(r.No))).map(r=>({No:r.No,Name:r.Name,UseCount:Number(r.UseCount)||0})),stale:result.stale};
    },
    async getRangeStatistics({deviceIds,start,end}){
      if(!start||!end||start>end)throw new Error("请填写有效的统计日期范围。");
      const rows=[]; let stale=false;
      for(const id of deviceIds){const records=await window.CourseApi.getRecordsByNo(id,start,end);stale=stale||window.CourseApi.stale;rows.push({No:id,UseCount:records.length});}
      reachable=!stale;
      return{data:{items:rows},stale:stale||window.CourseApi.stale};
    },
    async createReservation({deviceId,dates}){
      const result=await window.CourseApi.registerDevice({deviceId,dates});reachable=true;return result;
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

