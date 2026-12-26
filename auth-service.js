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
    const db=read();if(!devices.length||db.seeded)return;
    const now=new Date(), day=now.getDate();
    const purposes=[["课程模型打印","结构件尺寸验证","课程方案展示"],["算法实验计算","项目数据分析","实验报告整理"],["影像采集","作品画面校验","项目素材整理"]];
    if(!db.seeded)for(let i=0;i<3;i++)for(let j=0;j<3;j++){
      const d=devices[(i*3+j)%devices.length];
      const date=new Date(now.getFullYear(),now.getMonth(),Math.max(1,day-1-i*3-j),9+j,0,0);
      const end=new Date(date.getTime()+3600000);
      db.reservations.push({id:"seed-"+i+"-"+j,owner_id:"u"+(i+1),device_no:String(d.No),starts_at:date.toISOString(),ends_at:end.toISOString(),purpose:purposes[i][j],status:"completed",allow_coordination:false,created_at:date.toISOString()});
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
      db.reservations=[...records,...db.reservations.filter(r=>r.source!=="course"&&r.source!=="demo_coordination"&&!String(r.id).startsWith("coordination-"))];
    }
    if(path==="rpc/reservation_slots")return authRequest("/local-messaging",{action:"slots"});
    if(path==="reservations"&&method==="PATCH"&&!Object.hasOwn(body,"allow_coordination"))
      return authRequest("/local-domain",{table:path,method,body,query:q});
    if(path==="reservations"&&method==="PATCH"&&Object.hasOwn(body,"allow_coordination"))
      return authRequest("/local-messaging",{action:"coordination",reservation_id:String(q.id||"").replace(/^eq\./,""),allow:body.allow_coordination});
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
    $("#messageBell").addEventListener("click",showInbox);
    $("#chatBackToInbox").addEventListener("click",()=>{$("#contactDialog").close();showInbox();});
    $("#contactDialog").addEventListener("close",()=>{currentConversation=null;window.currentConversationId=null;});
    $("#chatForm").addEventListener("submit",async e=>{
      e.preventDefault();
      const input=$("#chatMessage"),body=input.value.trim(),conversation=currentConversation;
      if(!body||!conversation)return;
      const button=e.currentTarget.querySelector("button[type=submit]");
      button.disabled=true;
      try{
        await messaging("send",{conversation_id:conversation,body});
        if(currentConversation===conversation){input.value="";await renderMessages(conversation);}
        await refreshInbox();
      }catch(error){$("#contactStatusText").textContent="发送失败："+error.message;}
      finally{button.disabled=false;}
    });
  });
  let currentConversation=null, messageTimer=null, messageEpoch=0, polling=false;
  const messaging=(action,args={})=>authRequest("/local-messaging",{action,...args});
  function deviceLabel(no){return window.CloudWorkflow?.deviceName?.(no)||no;}
  function dateLabel(value){return value?new Date(value).toLocaleString("zh-CN",{hour12:false}):"";}
  function setUnread(rows){
    const count=rows.reduce((n,r)=>n+Number(r.unread||0),0),badge=$("#messageUnread"),bell=$("#messageBell");
    badge.hidden=!count;badge.textContent=count>99?"99+":String(count);
    bell.setAttribute("aria-label",count?"消息中心，"+count+" 条未读":"消息中心");
  }
  async function refreshInbox(){
    if(!identity)return;
    const epoch=messageEpoch,[rows,notices]=await Promise.all([messaging("inbox"),messaging("notifications")]);
    if(epoch!==messageEpoch||!identity)return;
    setUnread([...rows,...notices.map(n=>({unread:n.read_at?0:1}))]);
    if(!$("#messageInbox").open)return;
    const list=$("#messageInboxList");list.replaceChildren();
    for(const notice of notices){
      const item=document.createElement("article");item.className="inbox-row"+(notice.read_at?"":" is-unread");
      const details=document.createElement("div"),title=document.createElement("strong"),body=document.createElement("p"),time=document.createElement("small");
      title.textContent=notice.title+" · "+deviceLabel(notice.device_no);body.textContent=notice.body;body.style.whiteSpace="pre-wrap";time.textContent=dateLabel(notice.created_at);
      details.append(title,body,time);item.append(details);
      if(!notice.read_at){const button=document.createElement("button");button.type="button";button.className="secondary-button";button.textContent="标为已读";button.onclick=async()=>{try{await messaging("read_notification",{id:notice.id});await refreshInbox();}catch(error){button.textContent="读取失败，请重试";}};item.append(button);}
      list.append(item);
    }
    if(!rows.length&&!notices.length){const p=document.createElement("p");p.className="workflow-empty";p.textContent="暂无消息。预约协调中的新消息会显示在这里。";list.append(p);return;}
    for(const row of rows){
      const item=document.createElement("article");item.className="inbox-row"+(row.unread?" is-unread":"");
      const details=document.createElement("div"), heading=document.createElement("strong"), booking=document.createElement("small"), preview=document.createElement("p"), time=document.createElement("small");
      heading.textContent=row.other_name+(row.unread?" · "+row.unread+" 条未读":"");
      booking.textContent=deviceLabel(row.device_no)+" · "+row.date+" "+row.start_time+"—"+row.end_time+(row.demo?" · 演示预约":"");
      preview.textContent=row.last_message;time.textContent=dateLabel(row.updated_at);
      details.append(heading,booking,preview,time);
      const button=document.createElement("button");button.type="button";button.className="secondary-button";button.textContent="查看 / 回复";button.addEventListener("click",()=>openConversation(row.id));
      item.append(details,button);list.append(item);
    }
  }
  function showInbox(){
    if(!identity)return;
    const dialog=$("#messageInbox");
    if(!dialog.open)dialog.showModal();
    refreshInbox().catch(error=>{$("#messageInboxList").textContent="暂时无法读取消息："+error.message;});
  }
  async function renderMessages(id){
    const epoch=messageEpoch,result=await messaging("thread",{conversation_id:id});
    if(epoch!==messageEpoch||id!==currentConversation||!$("#contactDialog").open)return;
    const info=result.conversation,thread=$("#chatThread");
    $("#contactTitle").textContent="与 "+info.other_name+" 沟通";
    $("#contactStatusText").textContent=deviceLabel(info.device_no)+" · "+info.date+" "+info.start_time+"—"+info.end_time+(info.demo?" · 演示预约":"");
    const nearBottom=thread.scrollHeight-thread.scrollTop-thread.clientHeight<50;
    thread.replaceChildren();
    if(!result.messages.length){const p=document.createElement("p");p.className="chat-empty";p.textContent="还没有消息，发送第一条协调请求吧。";thread.append(p);}
    for(const r of result.messages){
      const mine=r.sender_id===identity?.id, bubble=document.createElement("div"),meta=document.createElement("small"),p=document.createElement("p");
      bubble.className="message-item"+(mine?" mine":"");meta.textContent=(mine?"我":r.sender_name)+" · "+dateLabel(r.created_at);
      p.className="chat-message"+(mine?" mine":"");p.textContent=r.body;bubble.append(meta,p);thread.append(bubble);
    }
    if(nearBottom)thread.scrollTop=thread.scrollHeight;
  }
  async function openConversation(id){
    if($("#messageInbox").open)$("#messageInbox").close();
    const dialog=$("#contactDialog");currentConversation=id;window.currentConversationId=id;
    $("#contactTitle").textContent="预约协调";$("#contactStatusText").textContent="正在读取消息…";$("#chatThread").textContent="";
    $("#chatMessage").value="";
    if(!dialog.open)dialog.showModal();
    try{await renderMessages(id);await refreshInbox();}catch(error){$("#contactStatusText").textContent=error.message;}
  }
  async function startChat(reservationId){
    const epoch=messageEpoch,result=await messaging("start",{reservation_id:reservationId});
    if(epoch!==messageEpoch||!identity)return;
    await openConversation(result.id);return result;
  }
  function setMessageContext(user){
    messageEpoch++;clearInterval(messageTimer);currentConversation=null;window.currentConversationId=null;polling=false;
    for(const id of ["messageInbox","contactDialog"]){const d=$("#"+id);if(d?.open)d.close();}
    $("#messageInboxList").replaceChildren();$("#chatThread").replaceChildren();$("#chatMessage").value="";
    $("#messageBell").hidden=!user?.id;setUnread([]);
    if(!user?.id)return;
    const poll=async()=>{
      if(polling||!identity)return;const epoch=messageEpoch;polling=true;
      try{if(currentConversation&&$("#contactDialog").open&&!document.hidden)await renderMessages(currentConversation);await refreshInbox();}catch{/* Keep last known badge during a temporary interruption. */}
      finally{if(epoch===messageEpoch)polling=false;}
    };
    poll();messageTimer=setInterval(poll,4000);
  }
  window.AuthService=Object.freeze({configured:true,init,getIdentity:async()=>init(),signOut,rest,setMode,seed,showQuickAccounts,authRequest,setMessageContext,
    accountName(id){return allAccounts(read()).find(a=>a.id===id)?.displayName||"校园用户";},
    get hasSession(){return Boolean(identity);},
    startChat,refreshChat:renderMessages});
})();
