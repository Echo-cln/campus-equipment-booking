/* Accounts and service records are stored in this browser for the offline course project.
   The course WCF service remains responsible for device registrations. */
(function(){
  "use strict";
  const key="wu-jin-qi-yong:local-workspace:v2", sessionKey=key+":session";
  const accounts=[
    {id:"u1",email:"student1",displayName:"林知远",role:"user"},
    {id:"u2",email:"student2",displayName:"陈雨桐",role:"user"},
    {id:"u3",email:"student3",displayName:"周明轩",role:"user"},
    {id:"a1",email:"admin",displayName:"设备管理员",role:"admin"},
    {id:"u4",email:"1801135991@qq.com",displayName:"校园用户",role:"user"}
  ];
  let identity=null, mode="login";
  const $=s=>document.querySelector(s);
  const fresh=()=>({accounts:[],reservations:[],issues:[],waitlist:[],maintenance_windows:[],announcements:[],equipment:[],messages:[],seeded:false});
  function read(){try{return {...fresh(),...JSON.parse(localStorage.getItem(key)||"{}")};}catch{return fresh();}}
  function write(db){localStorage.setItem(key,JSON.stringify(db));}
  function publicUser(a){if(!a)return null;const {password,...user}=a;return user;}
  function allAccounts(db){return [...accounts,...db.accounts];}
  async function init(){try{const r=await fetch("/local-auth/me",{cache:"no-store"});identity=r.ok?(await r.json()).user:null;}catch{identity=null;}return identity;}
  async function authRequest(path,body){
    const response=await fetch(path,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),cache:"no-store"});
    const result=await response.json();if(!response.ok)throw Object.assign(new Error(result.error||"操作失败。"),{conflicts:result.conflicts||[]});
    return result;
  }
  async function signIn(account,password,name){
    const result=await authRequest(name?"/local-auth/signup":"/local-auth/login",{account,password,name});
    identity=result.user;const db=read();if(!allAccounts(db).some(a=>a.id===identity.id)){db.accounts.push(identity);write(db);}return identity;
  }
  let quickRequest=0;
  async function showQuickAccounts(preferredRole=""){
    const request=++quickRequest;
    const section=$("#quickAccounts"),list=$("#quickAccountList");
    if(!section||!list)return;
    section.hidden=true;list.replaceChildren();
    try{
      const response=await fetch("/local-auth/demo-accounts",{cache:"no-store",credentials:"same-origin"});
      if(!response.ok)return;
      const result=await response.json();
      if(request!==quickRequest||$("#loginScreen").hidden||mode==="signup")return;
      const rows=Array.isArray(result.accounts)?result.accounts:[];
      if(!rows.length)return;
      const fill=row=>{$("#loginAccount").value=row.account;$("#loginPassword").value=row.password;};
      for(const row of rows){
        const card=document.createElement("article");
        card.className="quick-account"+(row.role===preferredRole?" is-preferred":"");
        const details=document.createElement("div");
        const name=document.createElement("strong");name.textContent=row.name+(row.role==="admin"?" · 管理端":" · 用户端");
        const account=document.createElement("small");account.textContent="账号 "+row.account;
        const password=document.createElement("code");password.textContent="密码 "+row.password;
        details.append(name,account,password);
        const button=document.createElement("button");button.type="button";button.className="secondary-button";button.textContent="直接登录";
        button.addEventListener("click",()=>{fill(row);$("#loginForm").requestSubmit();});
        card.append(details,button);list.append(card);
      }
      section.hidden=false;
      const preferred=rows.find(row=>row.role===preferredRole);
      if(preferred&&!$("#loginAccount").value)fill(preferred);
    }catch{/* Normal server mode has no public test credentials. */}
  }
  async function signOut(){await authRequest("/local-auth/logout",{});identity=null;localStorage.removeItem(sessionKey);}
  function setMode(next){
    mode=next==="signup"?"signup":"login";
    const signup=mode==="signup";
    for(const id of ["authDisplayName","authDisplayNameLabel","authRepeatPassword","authRepeatPasswordLabel"])$("#"+id).hidden=!signup;
    $("#authDisplayName").required=signup;$("#authRepeatPassword").required=signup;
    $("#authSubmit").textContent=signup?"创建账号":"登录";
    $("#loginTitle").textContent=signup?"创建账号":"账号登录";
    $("#authIntro").textContent=signup?"填写账号和密码，创建后即可登录使用。":"输入账号和密码，进入设备预约平台。";
    $("#quickAccounts").hidden=signup; if(!signup)showQuickAccounts();
    $("#authLinks").hidden=signup;$("#authSecondaryLinks").hidden=!signup;
    $("#loginError").textContent="";
  }
  function dispatch(user){document.dispatchEvent(new CustomEvent("auth:session",{detail:user}));}
  function seed(devices){
    const db=read();if(!devices.length||(db.seeded&&db.coordinationSeeded))return;
    const now=new Date(), day=now.getDate();
    const purposes=[["课程模型打印","结构件尺寸验证","课程方案展示"],["算法实验计算","项目数据分析","实验报告整理"],["影像采集","作品画面校验","项目素材整理"]];
    if(!db.seeded)for(let i=0;i<3;i++)for(let j=0;j<3;j++){
      const d=devices[(i*3+j)%devices.length];
      const date=new Date(now.getFullYear(),now.getMonth(),Math.max(1,day-1-i*3-j),9+j,0,0);
      const end=new Date(date.getTime()+3600000);
      db.reservations.push({id:"seed-"+i+"-"+j,owner_id:"u"+(i+1),device_no:String(d.No),starts_at:date.toISOString(),ends_at:end.toISOString(),purpose:purposes[i][j],status:"completed",allow_coordination:false,created_at:date.toISOString()});
    }
    // Add upcoming local account reservations once, including on existing installations.
    if(!db.coordinationSeeded){
      for(let i=0;i<2;i++){
        const d=devices[i%devices.length],start=new Date(now.getFullYear(),now.getMonth(),day+i+1,10+i*4,0,0);
        const end=new Date(start.getTime()+2*3600000);
        db.reservations.push({id:"coordination-"+i,owner_id:"u"+(i+1),device_no:String(d.No),starts_at:start.toISOString(),ends_at:end.toISOString(),purpose:["课程模型制作，可协商调整使用时段","项目实验，欢迎提前协调设备使用"][i],status:"confirmed",allow_coordination:true,created_at:now.toISOString()});
      }
      db.coordinationSeeded=true;
    }
    db.seeded=true;write(db);
  }
  const id=()=>crypto.randomUUID();
  async function rest(path,options={}){
    if(!identity)throw new Error("请先登录账号。");
    const db=read(),method=options.method||"GET",body=options.body||{},q=options.query||{};
    const admin=identity.role==="admin";
    if(["equipment","maintenance_windows","booking_metadata"].includes(path))return authRequest("/local-domain",{table:path,method,body,query:q});
    if(path==="reservations"&&method==="GET"){
      const records=await authRequest("/local-domain",{table:path,method,body,query:q});
      db.reservations=[...records,...db.reservations.filter(r=>r.source!=="course")];
    }
    if(path==="rpc/reservation_slots")return db.reservations.filter(r=>["confirmed","pending"].includes(r.status)&&(!body.p_from||r.ends_at>=body.p_from)&&(!body.p_to||r.starts_at<=body.p_to)).map(r=>({...r,reservation_id:r.id,is_mine:r.owner_id===identity.id,owner_name:allAccounts(db).find(a=>a.id===r.owner_id)?.displayName}));
    if(path==="rpc/start_reservation_conversation")return {id:body.target_reservation,conversation_id:body.target_reservation};
    if(!["reservations","issues","waitlist","maintenance_windows","announcements","equipment","messages"].includes(path))throw new Error("不支持的记录类型。");
    let rows=db[path];
    const matches=r=>Object.entries(q).every(([k,v])=>!String(v).startsWith("eq.")||String(r[k])===String(v).slice(3));
    if(method==="GET"){
      if(!admin&&["reservations","waitlist"].includes(path))rows=rows.filter(r=>r.owner_id===identity.id);
      if(!admin&&path==="issues")rows=rows.filter(r=>r.reported_by===identity.id);
      return rows.filter(matches).slice().sort((a,b)=>String(b.created_at||b.published_at||"").localeCompare(String(a.created_at||a.published_at||"")));
    }
    if(["equipment","maintenance_windows","announcements"].includes(path)&&!admin)throw new Error("需要管理端账号。");
    if(method==="POST"){
      if(path==="equipment"&&Array.isArray(body)){
        for(const item of body){const existing=rows.find(r=>r.device_no===item.device_no);if(existing)Object.assign(existing,item);else rows.push(item);}
        write(db);return body;
      }
      if(path==="waitlist"&&rows.some(r=>r.owner_id===identity.id&&r.device_no===body.device_no&&r.preferred_date===body.preferred_date))throw new Error("duplicate");
      const row={...body,id:id(),created_at:new Date().toISOString()};
      if(path==="announcements")row.published_at=row.created_at;
      if(path==="waitlist")row.status="waiting";
      if(path==="issues")row.status="open";
      rows.unshift(row);write(db);return [row];
    }
    if(path==="equipment"&&method==="PATCH"&&!rows.some(matches)){
      const row={device_no:String(q.device_no||"").replace(/^eq\./,""),...body};rows.push(row);write(db);return [row];
    }
    const found=rows.filter(matches);
    for(const r of found){
      if(!admin&&((path==="reservations"||path==="waitlist")&&r.owner_id!==identity.id||path==="issues"))throw new Error("无权修改该记录。");
      if(method==="PATCH")Object.assign(r,body);
    }
    if(method==="DELETE")db[path]=rows.filter(r=>!matches(r));
    write(db);return found;
  }
  async function submit(e){
    e.preventDefault();
    try{
      const account=$("#loginAccount").value.trim().toLowerCase(),password=$("#loginPassword").value;
      if(!account||password.length<8)throw new Error("请输入账号和至少 8 位密码。");
      const name=mode==="signup"?$("#authDisplayName").value.trim():undefined;
      if(mode==="signup"&&(!name||password!==$("#authRepeatPassword").value))throw new Error("请填写姓名并确认两次密码一致。");
      dispatch(await signIn(account,password,name));$("#loginPassword").value="";$("#loginError").textContent="";
    }catch(error){$("#loginError").textContent=error.message;}
  }
  document.addEventListener("DOMContentLoaded",()=>{
    $("#loginForm").addEventListener("submit",submit);
    document.querySelectorAll("[data-auth-action]").forEach(b=>b.addEventListener("click",()=>setMode(b.dataset.authAction)));
    $("#chatForm")?.addEventListener("submit",async e=>{e.preventDefault();const t=$("#chatMessage"),body=t.value.trim();if(!body||!window.currentConversationId)return;await rest("messages",{method:"POST",body:{conversation_id:window.currentConversationId,sender_id:identity.id,body}});t.value="";await renderMessages(window.currentConversationId);});
  });
  async function renderMessages(id){
    const rows=await rest("messages",{query:{conversation_id:"eq."+id}});
    const thread=$("#chatThread");thread.replaceChildren();
    if(!rows.length){thread.textContent="还没有消息，可以发送第一条。";return;}
    for(const r of rows.reverse()){const p=document.createElement("p");p.className="chat-message"+(r.sender_id===identity?.id?" mine":"");p.textContent=r.body;thread.append(p);}thread.scrollTop=thread.scrollHeight;
  }
  window.AuthService=Object.freeze({configured:true,init,getIdentity:async()=>init(),signOut,rest,setMode,seed,showQuickAccounts,authRequest,
    accountName(id){return allAccounts(read()).find(a=>a.id===id)?.displayName||"校园用户";},
    get hasSession(){return Boolean(identity);},
    async startChat(reservationId){window.currentConversationId=reservationId;await renderMessages(reservationId);return {id:reservationId};},refreshChat:renderMessages});
})();
