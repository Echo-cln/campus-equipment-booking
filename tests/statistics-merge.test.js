const assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm"),path=require("node:path");
const fixture=[
  {id:"seed-1",device_no:"D-01",starts_at:"2026-12-10T09:00:00",status:"completed"},
  {id:"seed-2",device_no:"D-01",starts_at:"2026-11-01T09:00:00",status:"completed"},
  {id:"course-copy",device_no:"D-01",date:"2026-12-10",status:"confirmed",source:"course"},
  {id:"other",device_no:"D-02",starts_at:"2026-12-20T09:00:00",status:"completed"},
  {id:"future",device_no:"D-01",date:"2026-12-10",status:"confirmed",source:"demo_coordination"},
  {id:"cancelled",device_no:"D-02",date:"2026-12-20",status:"cancelled"}
];
const window={
  AuthService:{hasSession:true,rest:async table=>{assert.equal(table,"reservations");return fixture}},
  CourseApi:{
    stale:false,
    dateKey:value=>new Date(value).toISOString().slice(0,10),
    getDevices:async()=>({data:{items:[{No:"D-01",Name:"打印机",UseCount:3},{No:"D-02",Name:"工作站",UseCount:1}]},stale:false}),
    getRecordsByNo:async id=>id==="D-01"?[{No:"D-01",UseDate:"2026-12-10"},{No:"D-01",UseDate:"2026-12-11"}]:[]
  }
};
vm.runInNewContext(fs.readFileSync(path.join(__dirname,"../cloud-service.js"),"utf8"),{window,console,Date,Map,Set});
(async()=>{
  const total=(await window.CloudService.getStatistics({deviceIds:["D-01","D-02"]})).data;
  assert.deepEqual(Array.from(total,r=>[r.No,r.courseCount,r.localCount,r.UseCount]),[["D-01",3,2,5],["D-02",1,1,2]]);
  const range=(await window.CloudService.getRangeStatistics({deviceIds:["D-01","D-02"],start:"2026-12-01",end:"2026-12-31"})).data.items;
  assert.deepEqual(Array.from(range,r=>[r.No,r.courseCount,r.localCount,r.UseCount]),[["D-01",2,1,3],["D-02",0,1,1]]);
  window.CourseApi.stale=true;
  assert.equal((await window.CloudService.getRangeStatistics({deviceIds:["D-01"],start:"2026-12-01",end:"2026-12-31"})).stale,true);
  console.log("PASS: cumulative and date-range statistics include independent local records without counting course metadata twice");
})().catch(e=>{console.error(e);process.exitCode=1});
