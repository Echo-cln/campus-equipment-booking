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
            root=ElementTree.fromstring(raw)
            tag=root.tag.split("}")[-1].lower()
            if tag=="boolean":
                if (root.text or "").strip().lower() in ("true","false"):
                    return root.text.strip().lower()=="true"
                raise ValueError("登记服务返回了无效布尔值。")
            if tag in ("string","arrayofstring"):
                return [n.text or "" for n in root.iter() if n.tag.split("}")[-1]=="string"]
            raise ValueError("登记服务返回了无法识别的 XML。")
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
        if table=="reservations" and method!="GET":
            raise PermissionError("课程登记不支持修改或撤销。")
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
    match=re.match(r"/Date\((-?\d+)([+-]\d{4})?\)/",raw)
    if match:
        from datetime import timezone
        offset=match.group(2)
        minutes=480
        if offset:
            minutes=(int(offset[1:3])*60+int(offset[3:5]))*(1 if offset[0]=="+" else -1)
        return datetime.fromtimestamp(int(match[1])/1000,timezone(timedelta(minutes=minutes))).date().isoformat()
    return raw[:10]


def book(body,user,base):
    """Submit natural-day registrations using the course service contract."""
    no=str(body.get("deviceId",""))
    days=body.get("dates")
    if not isinstance(days,list) or not 1<=len(days)<=5 or not all(isinstance(d,str) for d in days) or len(set(days))!=len(days):
        raise ValueError("请选择 1 至 5 个不重复的日期。")
    for day in days:
        d=date.fromisoformat(day)
        if d.isoformat()!=day or d<date.today():
            raise ValueError("预约日期已过期或无效。")
    with LOCK:
        if no not in [str(x) for x in upstream(base,"getDeviceNo")]:
            raise ValueError("此设备不在可预约清单中。")
        existing=upstream(base,"getRecordByNo",no=no,start=min(days),end=max(days))
        if not isinstance(existing,list) or any(not isinstance(r,dict) for r in existing):
            raise ValueError("无法读取设备登记记录，请稍后重试。")
        conflicts=[d for d in days if any(str(r.get("No",no))==no and course_day(r.get("UseDate"))==d for r in existing)]
        if conflicts:return dict(error="已有登记："+ "、".join(conflicts),conflicts=conflicts)
        try:
            result=upstream(base,"regDevice",No=no,UseDates=",".join(sorted(days)))
        except (OSError,ValueError):
            return dict(error="登记请求已发送，但未能收到完整回复。请先查看设备登记历史，避免重复提交。")
        reported=[d for d in days if isinstance(result,list) and any(course_day(x)==d for x in result)]
        if reported:
            return dict(error="以下日期已被占用："+ "、".join(reported)+"。请查看设备登记历史，确认其余日期的结果。",conflicts=reported)
        # Empty conflict list and true are successful responses in the adapter.
        acknowledged=result == [] or result is True or result == "true"
        confirmed=[]
        if not acknowledged:
            try:
                confirmed=upstream(base,"getRecordByNo",no=no,start=min(days),end=max(days))
                if not isinstance(confirmed,list):confirmed=[]
            except (OSError,ValueError):
                confirmed=[]
            if not all(any(isinstance(r,dict) and str(r.get("No",no))==no and course_day(r.get("UseDate"))==day for r in confirmed) for day in days):
                return dict(error="登记请求已提交，但服务端返回结果无法核实。请先查看设备登记历史，避免重复提交。")
        db=read()
        now=datetime.now().isoformat(timespec="seconds")
        rows=[]
        for day in days:
            record=next((r for r in confirmed if isinstance(r,dict) and str(r.get("No",no))==no and course_day(r.get("UseDate"))==day),{})
            row=dict(id=secrets.token_hex(16),owner_id=user["id"],owner_name=user["displayName"],device_no=no,date=day,
                start_time="",end_time="",duration_minutes=None,starts_at=day+"T00:00:00",ends_at=day+"T23:59:59",
                purpose="设备登记",source="course",status="confirmed",allow_coordination=False,created_at=now,
                registration_raw=str(record.get("RegTime","")))
            db["reservations"].append(row);rows.append(row)
        save(db)
        return dict(items=rows,message="登记成功。")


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
