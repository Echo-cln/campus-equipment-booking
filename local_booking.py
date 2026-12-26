"""Persistent application booking metadata and equipment rules, keyed by course device No."""
import json
import os
import re
import secrets
from datetime import datetime, date, time, timedelta
from pathlib import Path
from threading import RLock
from urllib.parse import urlencode
from urllib.request import urlopen
from xml.etree import ElementTree

LOCK = RLock()
FILE = Path(os.environ.get("CAMPUS_WORKSPACE_FILE", Path(__file__).resolve().parent / ".local" / "workspace.json"))
DEFAULT = dict(status="available", open_hours="工作日 09:00—18:00", max_duration_minutes=120)


def read():
    return json.loads(FILE.read_text(encoding="utf-8")) if FILE.exists() else dict(equipment={}, maintenance_windows=[], reservations=[])


def save(db):
    FILE.parent.mkdir(parents=True, exist_ok=True)
    temp = FILE.with_suffix(".tmp")
    temp.write_text(json.dumps(db,ensure_ascii=False),encoding="utf-8")
    os.replace(temp, FILE)


def upstream(base, endpoint, **params):
    with urlopen(base + "/" + endpoint + "?" + urlencode(params),timeout=8) as response:
        raw = response.read().decode("utf-8-sig")
        if raw.lstrip().startswith("<"):
            return [n.text for n in ElementTree.fromstring(raw).iter() if n.tag.split("}")[-1]=="string"]
        return json.loads(raw)


def hours(value):
    match = re.fullmatch(r"(工作日|每天|周末)\s*(\d{2}:\d{2})\s*[—–-]\s*(\d{2}:\d{2})", value or "")
    if not match:
        raise ValueError("开放时段格式：工作日 09:00—18:00、每天 09:00—18:00 或周末 09:00—18:00。")
    days,start,end=match.groups()
    if time.fromisoformat(start)>=time.fromisoformat(end):
        raise ValueError("结束时间必须晚于开始时间。")
    return days,start,end


def equipment(db,no):
    return dict(DEFAULT,device_no=no,**{k:v for k,v in db["equipment"].get(no,{}).items() if k not in DEFAULT and k!="device_no"}) | {k:v for k,v in db["equipment"].get(no,{}).items() if k in DEFAULT}


def directory(base):
    rows=[]
    for page in range(1,51):
        part=upstream(base,"getDevices",page=page,pageSize=1000)
        rows.extend(part)
        if len(part)<1000:break
    return {str(d["No"]):d for d in rows}


def notify(db, row, title, content):
    db.setdefault("notifications", []).append(dict(id=secrets.token_hex(12),
        owner_id=row["owner_id"], title=title, body=content, device_no=row["device_no"],
        reservation_id=row["id"], created_at=datetime.now().isoformat(timespec="seconds"), read_at=None))


def affected_notice(db, no, reason):
    for row in db["reservations"] + db.get("demo_reservations", []):
        if row["device_no"] == no and row["status"] == "confirmed" and row["ends_at"] > datetime.now().isoformat():
            notify(db, row, "设备安排已变更", reason + "。请查看预约记录并联系设备管理员。")


def domain(table, method, query, body, user, base, demo=False):
    with LOCK:
        db=read()
        if method=="GET":
            if table=="equipment":
                return [equipment(db,no) for no in db["equipment"]]
            if table=="reservations":
                return [r for r in coordination_reservations(db,base,demo) if user["role"]=="admin" or r["owner_id"]==user["id"]]
            if table=="booking_metadata":
                return [{k:r[k] for k in ("device_no","date","start_time","end_time","duration_minutes","owner_name","owner_id","registration_raw")} for r in db["reservations"]]
            return db[table]
        if table=="reservations" and method=="PATCH":
            if user["role"]!="admin":
                raise PermissionError("需要管理端账号。")
            rid=str(query.get("id","")).removeprefix("eq.")
            row=next((r for r in coordination_reservations(db,base,demo) if r["id"]==rid),None)
            if not row or row["status"]!="confirmed":
                raise ValueError("只能调整已确认的预约。")
            reason=str(body.get("reason","")).strip()
            if not 1<=len(reason)<=240:raise ValueError("请填写调整原因（最多 240 字）。")
            if body.get("status")=="cancelled":
                row["status"]="cancelled"
                row["allow_coordination"]=False
                row["change_reason"]=reason
                notify(db,row,"预约已撤销",reason+"。原课程系统登记可能仍占用该日期，请联系管理员处理。")
            elif "start_time" in body and "end_time" in body:
                start,end=body["start_time"],body["end_time"]
                if not all(isinstance(x,str) and re.fullmatch(r"\d{2}:\d{2}",x) for x in (start,end)):
                    raise ValueError("请选择有效时间。")
                st,et=time.fromisoformat(start),time.fromisoformat(end)
                minutes=(et.hour*60+et.minute)-(st.hour*60+st.minute)
                rule=equipment(db,row["device_no"])
                days,opens,closes=hours(rule["open_hours"])
                weekday=date.fromisoformat(row["date"]).weekday()
                if rule["status"]!="available" or (days=="工作日" and weekday>=5) or (days=="周末" and weekday<5):
                    raise ValueError("设备当前状态或开放日期不允许调整时段。")
                if any(w["device_no"]==row["device_no"] and w["date"]==row["date"] for w in db["maintenance_windows"]):
                    raise ValueError("该日期已安排维护。")
                if minutes<=0 or minutes>rule["max_duration_minutes"] or start<opens or end>closes:
                    raise ValueError("时段须在设备开放时间及最长借用时长内。")
                if datetime.combine(date.fromisoformat(row["date"]),st)<=datetime.now():
                    raise ValueError("调整后的开始时间已过期。")
                row.update(start_time=start,end_time=end,duration_minutes=minutes,
                    starts_at=row["date"]+"T"+start,ends_at=row["date"]+"T"+end,change_reason=reason)
                notify(db,row,"预约时段已调整",row["date"]+" "+start+"—"+end+"。原因："+reason)
            else:raise ValueError("不支持的预约调整。")
            save(db);return [row]
        if user["role"]!="admin" or table not in ("equipment","maintenance_windows"):
            raise PermissionError("需要管理端账号。")
        if table=="equipment" and method=="PATCH":
            no=str(query.get("device_no","")).removeprefix("eq.")
            if no not in directory(base):raise ValueError("未找到设备。")
            allowed={"status","category","location","model","open_hours","max_duration_minutes","status_note","description"}
            changes={k:v for k,v in body.items() if k in allowed}
            if "status" in changes and changes["status"] not in ("available","maintenance","disabled","unknown"):
                raise ValueError("设备状态无效。")
            if "open_hours" in changes:hours(changes["open_hours"])
            if "max_duration_minutes" in changes and (type(changes["max_duration_minutes"]) is not int or not 1<=changes["max_duration_minutes"]<=1440):
                raise ValueError("最长借用时长须为 1–1440 分钟。")
            previous=equipment(db,no)
            db["equipment"][no]=previous|changes
            if any(previous.get(k)!=db["equipment"][no].get(k) for k in ("status","open_hours","max_duration_minutes")):
                affected_notice(db,no,"设备状态或开放规则已更新")
            result=[db["equipment"][no]]
        elif table=="equipment" and method=="POST":
            actual=directory(base)
            if not isinstance(body,list) or any(str(r.get("device_no")) not in actual for r in body):
                raise ValueError("仅可导入老师设备目录中已有的编号。")
            result=[]
            for item in body:
                no=str(item["device_no"])
                db["equipment"][no]=equipment(db,no)
                result.append(db["equipment"][no])
        elif table=="maintenance_windows" and method=="POST":
            no=str(body.get("device_no",""))
            day=str(body.get("date",""))
            if date.fromisoformat(day)<date.today():raise ValueError("维护日期已过期。")
            if no not in directory(base):raise ValueError("未找到设备。")
            if not no or not body.get("note"):raise ValueError("请选择设备并填写维护内容。")
            if any(r["device_no"]==no and r["date"]==day for r in db[table]):raise ValueError("此设备该日已有维护安排。")
            row=dict(id=secrets.token_hex(12),device_no=no,date=day,starts_at=day+"T00:00:00",ends_at=day+"T23:59:59",note=str(body["note"])[:120],created_by=user["id"])
            db[table].append(row);result=[row]
            for booking in db["reservations"]+db.get("demo_reservations",[]):
                if booking["device_no"]==no and booking["date"]==day and booking["status"]=="confirmed":
                    notify(db,booking,"预约日期安排维护",str(body["note"])+"。请联系管理员调整或撤销预约。")
        else:raise ValueError("不支持的操作。")
        save(db);return result


def course_day(value):
    raw=str(value or "")
    match=re.match(r"/Date\((-?\d+)",raw)
    if match:
        from datetime import timezone,timedelta
        return datetime.fromtimestamp(int(match[1])/1000, timezone(timedelta(hours=8))).date().isoformat()
    return raw[:10]


def book(body,user,base):
    no=str(body.get("deviceId",""));days=body.get("dates")
    start,end=body.get("startTime"),body.get("endTime")
    if not isinstance(days,list) or not 1<=len(days)<=5 or len(set(days))!=len(days):
        raise ValueError("请选择 1 至 5 个不重复的日期。")
    if not all(isinstance(x,str) and re.fullmatch(r"\d{2}:\d{2}",x) for x in (start,end)):
        raise ValueError("请选择开始及结束时间。")
    st,et=time.fromisoformat(start),time.fromisoformat(end)
    minutes=(et.hour*60+et.minute)-(st.hour*60+st.minute)
    if minutes<=0:raise ValueError("结束时间必须晚于开始时间。")
    with LOCK:
        db=read();rule=equipment(db,no)
        if rule["status"]!="available":raise ValueError("该设备当前未开放预约。")
        if no not in upstream(base,"getDeviceNo"):raise ValueError("此设备不在可预约清单中。")
        weekdays,opens,closes=hours(rule["open_hours"])
        if start<opens or end>closes:raise ValueError("所选时段超出设备开放时段："+rule["open_hours"])
        if minutes>rule["max_duration_minutes"]:raise ValueError("预约时长超过设备单次上限。")
        now=datetime.now()
        for day in days:
            d=date.fromisoformat(day)
            if d.isoformat()!=day or datetime.combine(d,st)<=now:raise ValueError("预约开始时间已过期。")
            if (weekdays=="工作日" and d.weekday()>=5) or (weekdays=="周末" and d.weekday()<5):raise ValueError("该日期不在设备开放日。")
            if any(r["device_no"]==no and r["date"]==day for r in db["maintenance_windows"]):raise ValueError("该日期设备已安排维护，不能预约。")
        existing=upstream(base,"getRecordByNo",no=no,start=min(days),end=max(days))
        conflicts=[d for d in days if any(str(r.get("No"))==no and course_day(r.get("UseDate"))==d for r in existing)]
        if conflicts:return dict(error="已有预约："+ "、".join(conflicts),conflicts=conflicts)
        result=upstream(base,"regDevice",No=no,UseDates=",".join(sorted(days)))
        reported_conflicts = [d for d in days if isinstance(result,list) and any(course_day(x)==d for x in result)]
        if reported_conflicts:
            return dict(error="以下日期已被占用："+ "、".join(reported_conflicts),conflicts=reported_conflicts)
        # WCF may return a different success representation. Verify against the
        # authoritative registration history instead of rejecting its shape.
        acknowledged = result in ([],True,"true")
        if not acknowledged:
            print("regDevice response:",repr(result),flush=True)
        # Preserve the submitted details even if the confirmation read is delayed.
        rows=[]
        for day in days:
            row=dict(id=secrets.token_hex(16),owner_id=user["id"],owner_name=user["displayName"],device_no=no,date=day,start_time=start,end_time=end,duration_minutes=minutes,starts_at=day+"T"+start,ends_at=day+"T"+end,purpose="设备预约",source="course",status="pending",allow_coordination=False,created_at=now.isoformat(),registration_raw="")
            db["reservations"].append(row);rows.append(row)
        save(db)
        try:
            confirmed=upstream(base,"getRecordByNo",no=no,start=min(days),end=max(days))
        except (OSError,ValueError):
            return dict(error="登记请求已提交，确认服务暂不可用。请先查看设备历史。")
        for row in rows:
            match=next((r for r in confirmed if str(r.get("No",no))==no and course_day(r.get("UseDate"))==row["date"]),None)
            if match is not None:
                row["status"]="confirmed"
                row["registration_raw"]=str(match.get("RegTime",""))
        save(db)
        if any(r["status"]!="confirmed" for r in rows):
            return dict(error="登记结果待确认："+ "、".join(r["date"] for r in rows if r["status"]!="confirmed")+"。请勿重复提交；请检查设备历史。")
        return dict(items=rows,message="预约已登记。")


def coordination_reservations(db, base, demo):
    """Keep the demo schedule separate from the teacher's real registrations."""
    if not demo:
        return db["reservations"]
    samples = db.setdefault("demo_reservations", [])
    today = date.today()
    if not any(r["date"] >= today.isoformat() for r in samples):
        try:
            devices = list(directory(base).values())
        except (OSError, ValueError):
            devices = []
        if devices:
            for i, (uid, name) in enumerate((("u1", "林知远"), ("u2", "陈雨桐"))):
                day = (today + timedelta(days=i+1)).isoformat()
                no = str(devices[i % len(devices)]["No"])
                start, end = ("10:00", "12:00") if i == 0 else ("14:00", "16:00")
                samples.append(dict(id="demo-coordination-"+day+"-"+uid, owner_id=uid,
                    owner_name=name, device_no=no, date=day, start_time=start, end_time=end,
                    starts_at=day+"T"+start, ends_at=day+"T"+end, duration_minutes=120,
                    purpose="课程演示预约，可协商使用时段", source="demo_coordination",
                    status="confirmed", allow_coordination=True, created_at=datetime.now().isoformat()))
            save(db)
    return db["reservations"] + samples


def messaging(action, body, user, base, demo=False):
    """A private conversation has exactly two participants bound to the reservation."""
    with LOCK:
        db = read()
        uid = user["id"]
        conversations = db.setdefault("conversations", [])
        messages = db.setdefault("chat_messages", [])
        now = datetime.now().isoformat(timespec="seconds")
        if action=="notifications":
            return sorted((r for r in db.get("notifications",[]) if r["owner_id"]==uid),key=lambda r:r["created_at"],reverse=True)
        if action=="read_notification":
            row=next((r for r in db.get("notifications",[]) if r["id"]==body.get("id") and r["owner_id"]==uid),None)
            if not row:raise PermissionError("无权查看此通知。")
            row["read_at"]=now
            save(db);return row
        if action in ("slots", "coordination", "start"):
            reservations = coordination_reservations(db, base, demo)
            if action == "slots":
                until = (date.today()+timedelta(days=14)).isoformat()
                return [dict(r, reservation_id=r["id"], is_mine=r["owner_id"]==uid)
                        for r in reservations if r["status"]=="confirmed" and r.get("allow_coordination")
                        and now < r["ends_at"] and r["date"]<=until]
            reservation = next((r for r in reservations if r["id"]==body.get("reservation_id")), None)
            if not reservation:
                raise ValueError("预约已不存在。")
            if action == "coordination":
                if reservation["owner_id"] != uid:
                    raise PermissionError("仅预约者可以调整沟通设置。")
                if reservation["status"] != "confirmed" or now>=reservation["ends_at"]:
                    raise ValueError("仅有效预约可以开放协调。")
                if type(body.get("allow")) is not bool:
                    raise ValueError("协调设置无效。")
                reservation["allow_coordination"] = body["allow"]
                save(db)
                return reservation
            if reservation["owner_id"] == uid:
                raise ValueError("请在消息中心查看收到的协调请求。")
            existing = next((c for c in conversations if c["reservation_id"]==reservation["id"] and c["requester_id"]==uid), None)
            if existing:
                return existing
            if not reservation.get("allow_coordination") or reservation["status"]!="confirmed" or now>=reservation["ends_at"]:
                raise ValueError("此预约目前不接受新的协调请求。")
            conversation = dict(id=secrets.token_hex(16), reservation_id=reservation["id"],
                owner_id=reservation["owner_id"], owner_name=reservation["owner_name"],
                requester_id=uid, requester_name=user["displayName"], device_no=reservation["device_no"],
                date=reservation["date"], start_time=reservation["start_time"], end_time=reservation["end_time"],
                demo=reservation.get("source")=="demo_coordination", created_at=now)
            conversations.append(conversation)
            save(db)
            return conversation
        allowed = [c for c in conversations if uid in (c["owner_id"], c["requester_id"]) and (demo or not c.get("demo"))]

        def summary(c):
            rows = [m for m in messages if m["conversation_id"]==c["id"]]
            other_name = c["requester_name"] if c["owner_id"]==uid else c["owner_name"]
            return dict(c, other_name=other_name, unread=sum(m["sender_id"]!=uid and not m.get("read_at") for m in rows),
                        last_message=rows[-1]["body"] if rows else "",
                        updated_at=rows[-1]["created_at"] if rows else c["created_at"])

        if action == "inbox":
            rows = [summary(c) for c in allowed if any(m["conversation_id"]==c["id"] for m in messages)]
            return sorted(rows, key=lambda r:r["updated_at"], reverse=True)
        conversation = next((c for c in allowed if c["id"]==body.get("conversation_id")), None)
        if not conversation:
            raise PermissionError("你不是此会话的参与者。")
        if action == "send":
            content = body.get("body")
            if not isinstance(content,str) or not 1<=len(content.strip())<=1000:
                raise ValueError("消息长度须为 1–1000 字。")
            row = dict(id=secrets.token_hex(16), conversation_id=conversation["id"], sender_id=uid,
                sender_name=user["displayName"], body=content.strip(), created_at=now, read_at=None)
            messages.append(row)
            save(db)
            return row
        if action == "thread":
            rows = [m for m in messages if m["conversation_id"]==conversation["id"]]
            changed = False
            for m in rows:
                if m["sender_id"]!=uid and not m.get("read_at"):
                    m["read_at"]=now
                    changed=True
            if changed:
                save(db)
            return dict(conversation=summary(conversation), messages=rows)
        raise ValueError("未知消息操作。")
