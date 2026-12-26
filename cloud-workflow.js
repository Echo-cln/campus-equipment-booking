/* Offline course account workflows. AuthService uses same-origin local login and
   browser-local account records. Device registrations remain on the teacher WCF service. */
(function(){
  "use strict";
  const $=s=>document.querySelector(s), $$=s=>Array.from(document.querySelectorAll(s));
  const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  let identity=null, devices=[];
  const labels={pending:"登记待核实",confirmed:"已登记",cancel_requested:"申请取消",completed:"已完成",cancelled:"已撤销"};
  const category={"设备维护":"maintenance","设备故障":"fault","使用提醒":"notice","项目更新":"update"};
  // Permanent platform notices are editorial content, not fabricated booking records.
  const presetNotices=[
    ["使用规范","共享设备预约须知","请按实际使用日期预约，使用完毕后整理设备及配件。"],
    ["安全提醒","3D 打印设备使用安全","使用前检查耗材和工作台，打印期间注意高温部件。发现异常请暂停使用并报修。"],
    ["使用提醒","公共工作站使用规范","离开前保存个人文件、退出个人账号，并清理工作区域。"],
    ["项目公告","预约与登记平台","设备目录、日期日历、使用记录及数据统计现已统一至平台。"]
  ];
  function presetHTML(){return presetNotices.map(([tag,title,body])=>'<article class="notice-card"><span class="notice-tag">'+esc(tag)+'</span><h3>'+esc(title)+'</h3><p>'+esc(body)+'</p></article>').join("");}
  function resetGuest(){
    $("#workflowReservations").innerHTML="";
    $("#reservationCount").textContent="";
    for(const id of ["myIssueList","myWaitlist","adminIssueList","maintenanceList","adminNoticeList"]) $("#"+id).innerHTML="";
    $("#publicNoticeList").innerHTML=presetHTML();
    $("#noticeGrid").innerHTML=presetHTML();
    $("#openCoordinationList").innerHTML='<article class="open-slot-card"><div><h4>日期调整与共享使用</h4><p>如所需设备已登记，可登录后登记候补，或与开放协调的预约者沟通。</p></div><button class="secondary-button" type="button" data-account-entry>账号登录</button></article><article class="open-slot-card"><div><h4>设备开放时间协调</h4><p>如需在设备日常开放时间之外使用，请提前联系管理员，确认安全检查和使用安排。</p></div></article>';
    $("#publicMaintenanceList").innerHTML='<p class="workflow-empty">暂无已发布维护安排。</p>';
  }
  function setContext(user){ identity=user?.id?user:null; window.AuthService.setMessageContext(identity); $("#adminService").hidden=identity?.role!=="admin"; document.body.dataset.signedIn=String(Boolean(identity)); if(!identity)resetGuest(); }
  function deviceOptions(){
    window.AuthService?.seed(devices);
    for(const id of ["issueDevice","maintenanceDevice","waitlistDevice","equipmentEditDevice"]){
      const select=$("#"+id); if(!select) continue;
      const old=select.value;
      select.innerHTML='<option value="">选择设备</option>'+devices.map(d=>'<option value="'+esc(d.No)+'">'+esc(d.Name+' · '+d.No)+'</option>').join("");
      if(devices.some(d=>d.No===old)) select.value=old;
    }
    renderEquipmentManagement().catch(e=>feedback("设备记录读取失败："+e.message,true));
    const edit=$("#equipmentEditDevice"); if(edit) edit.onchange=()=>{
      const d=devices.find(x=>x.No===edit.value);if(!d)return;
      $("#equipmentCategory").value=d.category||"";$("#equipmentLocation").value=d.location==="未登记"?"":d.location||"";$("#equipmentModel").value=d.model==="未登记"?"":d.model||"";const match=(d.availableTime||"工作日 09:00—18:00").match(/(工作日|每天|周末)\s*(\d{2}:\d{2})[—–-](\d{2}:\d{2})/);$("#equipmentDays").value=match?.[1]||"工作日";$("#equipmentStart").value=match?.[2]||"09:00";$("#equipmentEnd").value=match?.[3]||"18:00";$("#equipmentStatus").value=d.status||"unknown";const duration=$("#equipmentDuration");if(!Array.from(duration.options).some(o=>o.value===String(d.maxDurationMinutes)))duration.add(new Option(d.maxDurationMinutes+" 分钟",d.maxDurationMinutes));duration.value=d.maxDurationMinutes||120;$("#equipmentStatusNote").value=d.statusNote||"";$("#equipmentDescription").value=d.description||"";document.dispatchEvent(new Event("select:sync"));
    };
  }
  let managementData={maintenance:[],reservations:[]},adminPage=1,managementRequest=0;
  function switchAdminTab(tab){
    const catalog=tab==="catalog";
    $("#adminCatalogPane").hidden=!catalog;$("#adminOperationsPane").hidden=catalog;
    $$("[data-admin-tab]").forEach(b=>b.setAttribute("aria-selected",String(b.dataset.adminTab===tab)));
  }
  function renderManagementCards(){
    const node=$("#adminEquipmentList");if(!node||identity?.role!=="admin")return;
    const query=$("#adminEquipmentSearch").value.trim().toLowerCase();
    const category=d=>window.DevicePresentation?.category(d)||d.category||"共享设备";
    const filtered=devices.filter(d=>[d.No,d.Name,category(d)].join(" ").toLowerCase().includes(query));
    const maxPage=Math.max(1,Math.ceil(filtered.length/8));adminPage=Math.min(adminPage,maxPage);
    const visible=filtered.slice((adminPage-1)*8,adminPage*8);
    $("#adminEquipmentCount").textContent=filtered.length+" 件设备";$("#adminEquipmentPage").textContent=adminPage+" / "+maxPage;
    $("#adminEquipmentPrev").disabled=adminPage<=1;$("#adminEquipmentNext").disabled=adminPage>=maxPage;
    const status={available:"开放预约",maintenance:"维护中",disabled:"暂停使用",unknown:"待确认"},palette=["#e6ede4","#f6e5d8","#f4e8bc","#dce9e8","#e8e3d5"];
    node.innerHTML=visible.map((d,index)=>{
      const i=(adminPage-1)*8+index;
      return '<article class="device-card admin-catalog-card"><div class="device-visual" style="--visual-bg:'+palette[i%palette.length]+'">'+(window.DevicePresentation?.illustration(category(d),i)||"")+'</div><div class="device-info"><span class="device-kind">'+esc(category(d))+'</span><div class="device-title-row"><h3 class="device-title">'+esc(d.Name)+'</h3><span class="device-code">'+esc(d.No)+'</span></div><p class="device-description">'+esc(d.description||"")+'</p><div class="device-meta"><span class="usage-count">'+esc(d.UseCount||0)+' 次使用</span><span class="availability '+(d.status==="available"?"":"busy")+'">'+esc(status[d.status]||"待确认")+'</span></div><div class="admin-card-hours"><span>'+esc(d.availableTime||"未设置")+'</span><span>最长 '+esc(d.maxDurationMinutes||"—")+' 分钟</span></div>'+((d.location&&d.location!=="未登记")||(d.model&&d.model!=="未登记")?'<small class="admin-card-location">'+esc([d.location,d.model].filter(v=>v&&v!=="未登记").join(" · "))+'</small>':"")+'<div class="device-card-actions"><button type="button" class="device-history" data-edit-device="'+esc(d.No)+'">调整档案</button><button type="button" class="device-history" data-device-records="'+esc(d.No)+'">查看记录</button></div></div></article>';
    }).join("")||'<p class="workflow-empty">未找到符合条件的设备。</p>';
    node.querySelectorAll("[data-edit-device]").forEach(b=>b.onclick=()=>{
      const select=$("#equipmentEditDevice");select.value=b.dataset.editDevice;select.dispatchEvent(new Event("change"));
      $("#equipmentEditFeedback").textContent="";$("#equipmentEditDialog").showModal();
    });
    node.querySelectorAll("[data-device-records]").forEach(b=>b.onclick=()=>openDeviceRecords(b.dataset.deviceRecords));
  }
  function openDeviceRecords(no){
    const d=devices.find(x=>x.No===no);
    $("#equipmentRecordsTitle").textContent=(d?.Name||no)+" · 设备记录";
    const bookings=managementData.reservations.filter(r=>r.device_no===no),windows=managementData.maintenance.filter(r=>r.device_no===no);
    const html=bookings.map(r=>'<article class="compact-record"><div><strong>'+esc(r.owner_name||window.AuthService.accountName(r.owner_id))+'</strong><span>'+esc(labels[r.status]||r.status)+'</span></div><p>'+esc(dateTime(r.starts_at)+' — '+dateTime(r.ends_at))+'</p><small>'+esc(r.purpose||"设备预约")+'</small></article>').concat(windows.map(r=>'<article class="compact-record"><div><strong>维护安排</strong><span>'+esc(r.date)+'</span></div><p>'+esc(r.note)+'</p></article>'));
    $("#equipmentRecordsList").innerHTML=html.join("")||'<p class="workflow-empty">暂无预约或维护记录。</p>';
    $("#equipmentCourseHistory").onclick=()=>{$("#equipmentRecordsDialog").close();document.dispatchEvent(new CustomEvent("device:history",{detail:no}));};
    $("#equipmentRecordsDialog").showModal();
  }
  async function renderEquipmentManagement(){
    if(identity?.role!=="admin")return;
    const request=++managementRequest,uid=identity.id;
    renderManagementCards();
    const [maintenance,reservations]=await Promise.all([window.AuthService.rest("maintenance_windows"),window.AuthService.rest("reservations")]);
    if(request!==managementRequest||identity?.id!==uid)return;
    managementData={maintenance,reservations};
  }
  async function rows(table,query={}){return window.AuthService.rest(table,{query:{select:"*",order:"created_at.desc",...query}});}
  function dateTime(value){return new Date(value).toLocaleString("zh-CN",{hour12:false});}
  function feedback(message,error=false){const n=$("#workflowFeedback");if(n){n.textContent=message;n.classList.toggle("is-error",error);n.classList.toggle("is-visible",Boolean(message));}}
  async function loadReservations(){
    const node=$("#workflowReservations"); if(!node||!identity?.id)return;
    try{
      const data=await rows("reservations",{...(identity.role==="admin"?{}:{owner_id:"eq."+identity.id}),select:"id,owner_id,device_no,starts_at,ends_at,purpose,status,allow_coordination,created_at",order:"starts_at.desc"});
      $("#reservationCount").textContent=data.length+" 条";
      const adminRecords=$("#adminAccountRecords");
      if(adminRecords&&identity.role==="admin"){
        const render=()=>{
          const query=$("#adminRecordSearch").value.trim().toLowerCase(), status=$("#adminRecordStatus").value;
          const filtered=data.filter(r=>(status==="all"||r.status===status)&&[r.owner_name,r.owner_id,devices.find(d=>String(d.No)===String(r.device_no))?.Name,r.device_no].join(" ").toLowerCase().includes(query));
          adminRecords.innerHTML=filtered.map(r=>{
            const name=devices.find(d=>String(d.No)===String(r.device_no))?.Name||r.device_no;
            return '<article class="compact-record"><div><strong>'+esc(r.owner_name||window.AuthService.accountName(r.owner_id))+' · '+esc(name)+'</strong><span>'+esc(labels[r.status]||r.status)+'</span></div><p>'+esc(dateTime(r.starts_at))+' — '+esc(dateTime(r.ends_at))+(r.duration_minutes?" · "+esc(r.duration_minutes)+" 分钟":"")+'</p><small>'+esc(r.device_no)+' · '+esc(r.purpose||"设备预约")+'</small>'+(r.change_reason?'<p>调整原因：'+esc(r.change_reason)+'</p>':"")+(r.status==="confirmed"?'<button type="button" class="secondary-button" data-manage-reservation="'+esc(r.id)+'">调整 / 撤销</button>':"")+'</article>';
          }).join("")||'<p class="workflow-empty">没有符合条件的记录。</p>';
          adminRecords.querySelectorAll("[data-manage-reservation]").forEach(b=>b.onclick=()=>openReservationManager(data.find(r=>r.id===b.dataset.manageReservation)));
        };
        $("#adminRecordSearch").oninput=render;$("#adminRecordStatus").onchange=render;render();
      }
      node.innerHTML=data.length?data.map(r=>{
        const d=devices.find(x=>x.No===r.device_no); const own=r.owner_id===identity.id;
        const device=d?d.Name:r.device_no;
        const coordination=own&&r.status==="confirmed"&&["course","demo_coordination"].includes(r.source)&&new Date(r.ends_at)>new Date()?'<button type="button" class="text-button" data-coordination="'+esc(r.id)+'" data-allow="'+String(!r.allow_coordination)+'">'+(r.allow_coordination?"关闭协调":"开放协调")+'</button>':"";
        const buttons="";
        return '<article class="workflow-reservation"><div class="workflow-reservation-top"><span class="workflow-status">'+esc(labels[r.status]||r.status)+'</span><time>'+esc(dateTime(r.created_at))+'</time></div><div class="workflow-reservation-main"><h4>'+esc(device)+'</h4><span>'+esc(r.device_no)+'</span></div><div class="workflow-reservation-meta"><span>'+esc(dateTime(r.starts_at))+ (' — '+esc(dateTime(r.ends_at))+(r.duration_minutes?" · "+r.duration_minutes+" 分钟":""))+'</span><strong>'+esc(own?"我的预约":(r.owner_name||window.AuthService.accountName(r.owner_id)))+'</strong></div><p class="reservation-purpose">用途：'+esc(r.purpose)+'</p><div class="reservation-actions">'+buttons+coordination+'</div></article>';
      }).join(""):'<p class="workflow-empty">暂无预约记录。</p>';
      $$("[data-coordination]").forEach(b=>b.addEventListener("click",async()=>{try{await window.AuthService.rest("reservations",{method:"PATCH",query:{id:"eq."+b.dataset.coordination},body:{allow_coordination:b.dataset.allow==="true"},prefer:"return=representation"});await refresh();}catch(e){feedback("设置失败，请重试。",true);}}));
      $$('[data-reservation-state]').forEach(b=>b.addEventListener("click",()=>updateReservation(b.dataset.reservation,b.dataset.reservationState)));
    }catch(e){node.innerHTML='<p class="workflow-empty">读取预约失败：'+esc(e.message)+'</p>';}
  }
  let managing=null;
  function openReservationManager(row){
    if(!row||identity?.role!=="admin")return;
    managing=row;$("#reservationManageInfo").textContent=(row.owner_name||row.owner_id)+" · "+(devices.find(d=>String(d.No)===String(row.device_no))?.Name||row.device_no)+" · "+row.date;
    $("#reservationManageAction").value="cancel";$("#reservationManageTimes").hidden=true;
    $("#manageStart").value=row.start_time||"";$("#manageEnd").value=row.end_time||"";
    $("#manageReason").value="";$("#manageFeedback").textContent="撤销仅更新本平台记录，课程系统原登记可能仍占用日期。";
    $("#reservationManageDialog").showModal();
  }
  async function updateReservation(id,status){
    try{await window.AuthService.rest("reservations",{method:"PATCH",query:{id:"eq."+id},body:{status},prefer:"return=representation"}); await refresh();}
    catch(e){feedback("更新失败："+e.message,true);}
  }
  async function loadIssues(){
    const mine=$("#myIssueList"), admin=$("#adminIssueList"); if(!identity?.id)return;
    try{
      const data=await rows("issues",{select:"id,device_no,reported_by,description,status,created_at",order:"created_at.desc"});
      const html=data.map(r=>'<article class="compact-record"><div><strong>'+esc(devices.find(d=>d.No===r.device_no)?.Name||r.device_no)+'</strong><span>'+esc(({open:"待处理",in_progress:"处理中",resolved:"已解决"})[r.status]||r.status)+'</span></div><p>'+esc(r.description)+'</p><small>'+esc(dateTime(r.created_at))+'</small>'+(identity.role==="admin"&&r.status!=="resolved"?'<button type="button" class="text-button" data-issue="'+r.id+'" data-status="'+(r.status==="open"?"in_progress":"resolved")+'">'+(r.status==="open"?"接手处理":"标记解决")+'</button>':"")+'</article>').join("")||'<p class="workflow-empty">暂无问题记录。</p>';
      if(mine) mine.innerHTML=html; if(admin) admin.innerHTML=identity.role==="admin"?html:'<p class="workflow-empty">管理员可在此查看并处理全站报修。</p>';
      $$('[data-issue]').forEach(b=>b.addEventListener("click",async()=>{try{await window.AuthService.rest("issues",{method:"PATCH",query:{id:"eq."+b.dataset.issue},body:{status:b.dataset.status},prefer:"return=representation"});await refresh();}catch(e){feedback("处理失败："+e.message,true);}}));
    }catch(e){if(mine)mine.innerHTML='<p class="workflow-empty">报修记录暂不可用：'+esc(e.message)+'</p>';}
  }
  async function loadMaintenance(){
    const mine=$("#maintenanceList"),pub=$("#publicMaintenanceList");if(!identity?.id)return;
    try{const data=await rows("maintenance_windows",{select:"id,device_no,starts_at,ends_at,note,created_at",starts_at:"gte."+new Date().toISOString(),order:"starts_at.asc"});
      const html=data.map(r=>'<article class="compact-record"><div><strong>'+esc(devices.find(d=>d.No===r.device_no)?.Name||r.device_no)+'</strong><span>'+esc(dateTime(r.starts_at))+'</span></div><p>'+esc(r.note)+'</p></article>').join("")||'<p class="workflow-empty">近期没有维护安排。</p>';
      if(mine)mine.innerHTML=identity.role==="admin"?html:"<p class=\"workflow-empty\">维护安排由管理员发布。</p>";if(pub)pub.innerHTML=html;
    }catch(e){if(pub)pub.innerHTML='<p class="workflow-empty">维护安排暂不可用：'+esc(e.message)+'</p>';}
  }
  async function loadAnnouncements(){
    if(!identity?.id)return;
    try{const data=await rows("announcements",{select:"id,title,body,category,device_no,published_at",order:"published_at.desc",limit:"20"});
      const label={maintenance:"设备维护",fault:"设备故障",notice:"使用提醒",update:"项目更新"};
      const html=data.map(r=>'<article class="notice-card"><span class="notice-tag">'+esc(label[r.category]||r.category)+' · '+esc(new Date(r.published_at).toLocaleDateString("zh-CN"))+'</span><h3>'+esc(r.title)+'</h3><p>'+esc(r.body)+'</p>'+(r.device_no?'<small>'+esc(r.device_no)+'</small>':"")+'</article>').join("")||'<p class="workflow-empty">暂无已发布公告。</p>';
      for(const id of ["publicNoticeList","adminNoticeList"]){const n=$("#"+id);if(n)n.innerHTML=(id==="publicNoticeList"?presetHTML():"")+html;}
      const section=$("#noticeGrid");if(section)section.innerHTML=presetHTML()+html;
    }catch(e){const node=$("#publicNoticeList");if(node)node.innerHTML=presetHTML();}
  }
  async function loadWaitlist(){
    const node=$("#myWaitlist");if(!node||!identity?.id)return;
    try{const data=await rows("waitlist",{select:"id,device_no,preferred_date,status,created_at",owner_id:"eq."+identity.id,order:"preferred_date.asc"});
      node.innerHTML=data.map(r=>'<article class="compact-record"><div><strong>候补 · '+esc(devices.find(d=>d.No===r.device_no)?.Name||r.device_no)+'</strong><span>'+esc(r.status==="waiting"?"等待空档":"已更新")+'</span></div><small>'+esc(r.preferred_date)+'</small><button type="button" class="text-button" data-waitlist-cancel="'+r.id+'">取消候补</button></article>').join("")||"";
      $$('[data-waitlist-cancel]').forEach(b=>b.addEventListener("click",async()=>{try{await window.AuthService.rest("waitlist",{method:"DELETE",query:{id:"eq."+b.dataset.waitlistCancel}});await loadWaitlist();feedback("已取消候补登记。");}catch(e){feedback("取消失败："+e.message,true);}}));
    }catch(e){node.innerHTML='<p class="workflow-empty">候补暂不可用：'+esc(e.message)+'</p>';}
  }
  async function loadCoordination(){
    const node=$("#openCoordinationList");if(!node||!identity?.id)return;
    try{const from=new Date().toISOString(),to=new Date(Date.now()+14*86400000).toISOString();const data=await window.AuthService.rest("rpc/reservation_slots",{method:"POST",body:{p_from:from,p_to:to}});
      const rows=(data||[]).filter(r=>r.allow_coordination&&!r.is_mine);
      node.innerHTML=rows.slice(0,8).map(r=>'<article class="open-slot-card"><div><span class="workflow-status status-confirmed">可沟通</span><h4>'+esc(devices.find(d=>d.No===r.device_no)?.Name||r.device_no)+'</h4><p>'+esc(dateTime(r.starts_at))+' · '+esc(new Date(r.starts_at).toLocaleTimeString("zh-CN",{hour:"2-digit",minute:"2-digit",hour12:false})+'—'+new Date(r.ends_at).toLocaleTimeString("zh-CN",{hour:"2-digit",minute:"2-digit",hour12:false}))+'</p><small>'+esc((r.owner_name||"校园用户")+(r.source==="demo_coordination"?" · 演示预约":""))+'</small></div><button type="button" class="secondary-button" data-open-chat="'+esc(r.reservation_id)+'">联系预约者</button></article>').join("")||'<p class="workflow-empty">未来两周没有开放沟通的预约。</p>';
      $$('[data-open-chat]').forEach(b=>b.addEventListener("click",async()=>{b.disabled=true;try{await window.AuthService.startChat(b.dataset.openChat);}catch(e){feedback("打开会话失败："+e.message,true);}finally{b.disabled=false;}}));
    }catch(e){node.innerHTML='<p class="workflow-empty">预约沟通暂不可用：'+esc(e.message)+'</p>';}
  }
  async function refresh(){if(!identity?.id)return; await Promise.all([loadReservations(),loadIssues(),loadMaintenance(),loadAnnouncements(),loadWaitlist(),loadCoordination(),renderEquipmentManagement().catch(e=>feedback("设备记录读取失败："+e.message,true))]);}
  function bind(){
    $("#reservationManageAction").onchange=()=>{
      const time=$("#reservationManageAction").value==="time";$("#reservationManageTimes").hidden=!time;
      $("#manageFeedback").textContent=time?"调整仅更新本平台当日使用时段。":"撤销仅更新本平台记录，课程系统原登记可能仍占用日期。";
    };
    $("#reservationManageForm").onsubmit=async e=>{
      e.preventDefault();if(!managing||identity?.role!=="admin")return;
      const reason=$("#manageReason").value.trim(),time=$("#reservationManageAction").value==="time";
      const body=time?{start_time:$("#manageStart").value,end_time:$("#manageEnd").value,reason}:{status:"cancelled",reason};
      try{await window.AuthService.rest("reservations",{method:"PATCH",query:{id:"eq."+managing.id},body});$("#reservationManageDialog").close();managing=null;await refresh();feedback("记录已更新，已通知原预约人。");}
      catch(err){$("#manageFeedback").textContent=err.message;}
    };
    $$("[data-admin-tab]").forEach(b=>b.addEventListener("click",()=>switchAdminTab(b.dataset.adminTab)));
    $("#adminEquipmentSearch").addEventListener("input",()=>{adminPage=1;renderManagementCards();});
    $("#adminEquipmentPrev").addEventListener("click",()=>{adminPage=Math.max(1,adminPage-1);renderManagementCards();});
    $("#adminEquipmentNext").addEventListener("click",()=>{adminPage++;renderManagementCards();});
    $$("[data-close-dialog]").forEach(b=>b.addEventListener("click",()=>$("#"+b.dataset.closeDialog).close()));

    $("#issueForm")?.addEventListener("submit",async e=>{e.preventDefault();if(!identity?.id){feedback("请先登录。",true);return;}const button=e.currentTarget.querySelector("button[type=submit]");button.disabled=true;try{await window.AuthService.rest("issues",{method:"POST",body:{device_no:$("#issueDevice").value,reported_by:identity.id,description:"["+$("#issueType").value+"] "+$("#issueDescription").value.trim()},prefer:"return=representation"});$("#issueDescription").value="";await refresh();feedback("报修已提交，管理员可以查看并跟进。");}catch(err){feedback("提交失败："+err.message,true);}finally{button.disabled=false;}});
    $("#equipmentEditForm")?.addEventListener("submit",async e=>{e.preventDefault();if(identity?.role!=="admin")return;const id=$("#equipmentEditDevice").value;const duration=$("#equipmentDuration").value;const start=$("#equipmentStart").value,end=$("#equipmentEnd").value;if(!start||!end||start>=end){$("#equipmentEditFeedback").textContent="关闭时间必须晚于开放时间。";return;}try{await window.AuthService.rest("equipment",{method:"PATCH",query:{device_no:"eq."+id},body:{category:$("#equipmentCategory").value.trim()||null,location:$("#equipmentLocation").value.trim()||null,model:$("#equipmentModel").value.trim()||null,status:$("#equipmentStatus").value,open_hours:$("#equipmentDays").value+" "+start+"—"+end,max_duration_minutes:duration?Number(duration):null,status_note:$("#equipmentStatusNote").value.trim()||null,description:$("#equipmentDescription").value.trim()||null},prefer:"return=representation"});$("#equipmentEditDialog").close();feedback("设备档案已保存。");document.dispatchEvent(new Event("workflow:update"));await refresh();}catch(err){$("#equipmentEditFeedback").textContent="保存失败："+err.message;}});
    $("#maintenanceForm")?.addEventListener("submit",async e=>{e.preventDefault();if(identity?.role!=="admin")return;const day=$("#maintenanceDate").value;const start=new Date(day+"T00:00:00");const end=new Date(day+"T23:59:59");try{await window.AuthService.rest("maintenance_windows",{method:"POST",body:{device_no:$("#maintenanceDevice").value,date:day,starts_at:start.toISOString(),ends_at:end.toISOString(),note:$("#maintenanceNote").value.trim(),created_by:identity.id}});$("#maintenanceNote").value="";await refresh();feedback("维护安排已发布。");document.dispatchEvent(new Event("workflow:update"));}catch(err){feedback("发布失败："+err.message,true);}});
    $("#noticeForm")?.addEventListener("submit",async e=>{e.preventDefault();if(identity?.role!=="admin")return;const select=$("#noticeCategory");const type=category[select.value]||select.value;try{await window.AuthService.rest("announcements",{method:"POST",body:{title:$("#noticeTitle").value.trim(),body:$("#noticeBody").value.trim(),category:type,created_by:identity.id}});e.currentTarget.reset();await refresh();feedback("公告已发布。");}catch(err){feedback("发布失败："+err.message,true);}});
    $("#joinWaitlist")?.addEventListener("click",async()=>{const device=$("#waitlistDevice").value,day=$("#waitlistDate").value;if(!identity?.id){feedback("请先登录。",true);return;}if(!device||!day){feedback("请选择设备和日期。",true);return;}if(day<window.CourseApi.dateKey(new Date())){feedback("该日期已过期。",true);return;}try{await window.AuthService.rest("waitlist",{method:"POST",body:{owner_id:identity.id,device_no:device,preferred_date:day},prefer:"return=representation"});await loadWaitlist();feedback("已加入候补名单。");}catch(e){feedback(e.message.includes("duplicate")?"该设备和日期已经在候补名单中。":"加入失败："+e.message,true);}});
    $$("[data-reservation-filter]").forEach(b=>b.addEventListener("click",()=>{ $$("[data-reservation-filter]").forEach(x=>x.classList.toggle("is-active",x===b)); const active=b.dataset.reservationFilter; $$("#workflowReservations .workflow-reservation").forEach(card=>{const done=["已完成","已取消"].includes(card.querySelector(".workflow-status")?.textContent);card.hidden=active==="active"?done:active==="done"?!done:false;});}));
  }
  document.addEventListener("DOMContentLoaded",()=>{bind();resetGuest();document.addEventListener("click",e=>{if(e.target.closest("[data-account-entry]")){$("#logoutButton").click();e.stopPropagation();}});});
  window.CloudWorkflow=Object.freeze({deviceName(no){return devices.find(d=>String(d.No)===String(no))?.Name||no;},setContext(user){setContext(user);managementRequest++;managementData={maintenance:[],reservations:[]};adminPage=1;$("#adminEquipmentSearch").value="";switchAdminTab("catalog");if(user?.role==="admin")renderEquipmentManagement().catch(e=>feedback(e.message,true));},setDevices(value){devices=value||[];deviceOptions();},refresh});
})();

