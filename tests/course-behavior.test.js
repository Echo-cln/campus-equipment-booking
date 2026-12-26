const assert = require("node:assert/strict");
const fs = require("node:fs"), vm = require("node:vm");
const data = new Map();
const requests=[];
let fail = false, conflicts = false;
const window = {SITE_CONFIG:{courseApiBaseUrl:"http://localhost/course-api"}};
const devices=[{No:"D-1",Name:"工作站",UseCount:3},{No:"D-2",Name:"打印机",UseCount:1}];
const context={window,URL,Date,AbortController,setTimeout,clearTimeout,console,localStorage:{
  getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k),
  get length(){return data.size},key:i=>Array.from(data.keys())[i]
}, fetch:async raw=>{
  const u=new URL(raw), endpoint=u.pathname.split("/").pop();
  requests.push({endpoint,params:Object.fromEntries(u.searchParams)});
  if(fail) throw new TypeError("offline");
  let result;
  if(endpoint==="getDevices") result=devices;
  else if(endpoint==="getRecordByDate") result=[{No:"D-1",UseDate:"2026-12-25",RegTime:"2026-12-25T10:00:00"}];
  else if(endpoint==="getRecordByNo") result=[{No:"D-1",UseDate:"2026-12-25",RegTime:"2026-12-25T09:00:00"},{No:"D-1",UseDate:"2026-12-24",RegTime:"2026-12-26T09:00:00"}];
  else if(endpoint==="regDevice") result=conflicts?[u.searchParams.get("UseDates")]:[];
  else throw Error(endpoint);
  return {ok:true,headers:{get:()=>"application/json"},text:async()=>JSON.stringify(result)};
}};
vm.runInNewContext(fs.readFileSync(require("node:path").join(__dirname,"../course-api.js"),"utf8"),context);
vm.runInNewContext(fs.readFileSync(require("node:path").join(__dirname,"../cloud-service.js"),"utf8"),context);
(async()=>{
  const api=window.CourseApi, service=window.CloudService;
  const tomorrow=new Date();tomorrow.setDate(tomorrow.getDate()+1);
  const future=api.dateKey(tomorrow);
  await assert.rejects(api.registerDevice({deviceId:"D-1",dates:["2000-01-01"]}),/过期/);
  await assert.rejects(api.registerDevice({deviceId:"D-1",dates:[future,future]}),/不重复/);
  assert.equal(requests.length,0);
  const devicesResult=await service.getDevices();assert.equal(devicesResult.data.total,2);assert.equal(service.online,true);
  const idle=await api.getDailyUsage({date:"2026-12-25",status:"idle"});assert.equal(idle.data.items[0].No,"D-2");
  const history=await api.getDeviceHistory("D-1",{page:1,pageSize:1});assert.equal(history.data.items[0].UseDate,"2026-12-24");
  fail=true;const offline=await service.checkHealth();assert.equal(offline.stale,true);assert.equal(service.online,false);
  fail=false;assert.equal((await service.checkHealth()).stale,false);
  conflicts=true;await assert.rejects(api.registerDevice({deviceId:"D-1",dates:[future]}),e=>e.conflicts[0]===future);
  conflicts=false;await api.registerDevice({deviceId:"D-1",dates:[future]});
  assert.equal(requests.at(-1).params.UseDates,future);
  fail=true;
  assert.equal((await service.getDevices()).stale,true,"successful booking retains verified offline snapshots");
  const cachedCalendar=await api.getCalendar({year:2026,month:12,deviceId:"D-1",rangeStart:"2026-12-24",rangeEnd:"2026-12-25"});
  assert.equal(cachedCalendar.stale,true);
  assert.equal(cachedCalendar.data.length,2);
  fail=false;
  console.log("PASS: expired, duplicate, real request contract, conflicts, history ordering, idle difference, offline health, recovery");
})().catch(e=>{console.error(e);process.exitCode=1;});
