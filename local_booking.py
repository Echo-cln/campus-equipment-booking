"""Persistent application booking metadata and equipment rules, keyed by course device No."""
import json
import os
import re
import secrets
from datetime import datetime, date, time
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


def domain(table, method, query, body, user, base):
    with LOCK:
        db=read()
        if method=="GET":
            if table=="equipment":
                return [equipment(db,no) for no in db["equipment"]]
            if table=="reservations":
                return [r for r in db[table] if user["role"]=="admin" or r["owner_id"]==user["id"]]
            if table=="booking_metadata":
                return [{k:r[k] for k in ("device_no","date","start_time","end_time","duration_minutes","owner_name","owner_id","registration_raw")} for r in db["reservations"]]
            return db[table]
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
            db["equipment"][no]=equipment(db,no)|changes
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
            # Do not silently invalidate an already registered date.
            existing=upstream(base,"getRecordByNo",no=no,start=day,end=day)
            if any(str(r.get("No"))==no and course_day(r.get("UseDate"))==day for r in existing):
                raise ValueError("该日期已有登记，请协调后安排其他日期。")
            if any(r["device_no"]==no and r["date"]==day for r in db[table]):raise ValueError("此设备该日已有维护安排。")
            row=dict(id=secrets.token_hex(12),device_no=no,date=day,starts_at=day+"T00:00:00",ends_at=day+"T23:59:59",note=str(body["note"])[:120],created_by=user["id"])
            db[table].append(row);result=[row]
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
        if result not in ([],True,"true"):
            return dict(error="登记未完全确认，请查看设备历史后再试。",conflicts=[course_day(x) for x in result] if isinstance(result,list) else [])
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
            return dict(error="部分登记尚未确认，请查看设备历史。")
        return dict(items=rows,message="预约已登记。")
