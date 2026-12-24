/* Core equipment workflows use the instructor's v0.1 WCF service.
   Supabase remains an optional extension for accounts and workflow records. */
(function () {
  "use strict";
  const deviceMap = row => ({
    ...row, No:String(row.No), Name:String(row.Name), UseCount:Number(row.UseCount)||0,
    category:"共享设备", available:true, status:"available",
    condition:"登记状态由课程模拟服务端实时校验"
  });
  const service = {
    get online() { return Boolean(window.CourseApi); },
    get lastError() { return ""; },
    cloud:false,
    routes:{},
    async checkHealth() {
      await window.CourseApi.getDevices();
      return {data:true,stale:false};
    },
    async getDevices() {
      const result=await window.CourseApi.getDevices();
      return {data:{items:result.data.items.map(deviceMap),total:result.data.total},stale:result.stale};
    },
    async getDeviceNos() { return window.CourseApi.getDeviceNos(); },
    async getCalendar(args) { return window.CourseApi.getCalendar(args); },
    async getDailyUsage(args) { return window.CourseApi.getDailyUsage(args); },
    async getDeviceHistory(id,options) { return window.CourseApi.getDeviceHistory(id,options); },
    async getStatistics({deviceIds}) {
      const result=await window.CourseApi.getDevices(); const rows=result.data.items;
      return {data:rows.filter(r=>deviceIds.includes(String(r.No))).map(r=>({No:r.No,Name:r.Name,UseCount:Number(r.UseCount)||0})),stale:result.stale};
    },
    async getRangeStatistics({deviceIds,start,end}) {
      if(!start||!end||start>end) throw new Error("请填写有效的统计日期范围。");
      const rows=await Promise.all(deviceIds.map(async id=>{
        const records=await window.CourseApi.getRecordsByNo(id,start,end);
        return {No:id,UseCount:records.length};
      }));
      return {data:{items:rows},stale:window.CourseApi.stale};
    },
    async createReservation({deviceId,dates}) {
      return window.CourseApi.registerDevice({deviceId,dates});
    },
    formatDate(value) { return String(value||"").slice(0,10); },
    formatDateTime(value) {
      const date=window.CourseApi.parseDotNetDate(value);
      return date?date.toLocaleString("zh-CN",{hour12:false}):"—";
    },
    async importCourseDevices(devices) {
      const rows=devices.map(d=>({device_no:String(d.No),name:String(d.Name),use_count:Number(d.UseCount)||0}));
      return window.AuthService.rest("equipment",{method:"POST",query:{on_conflict:"device_no"},body:rows,prefer:"resolution=merge-duplicates,return=representation"});
    }
  };
  window.CloudService=Object.freeze(service);
})();