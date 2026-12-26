"""Local course account verification. Credentials are generated outside Git."""
import hashlib
import hmac
import json
import os
import secrets
from pathlib import Path

DIRECTORY = Path(os.environ.get("CAMPUS_ACCOUNT_DIR", Path(__file__).resolve().parent / ".local"))
ACCOUNTS = DIRECTORY / "accounts.json"
USERS = [
    ("u1", "student1", "林知远", "user"),
    ("u2", "student2", "陈雨桐", "user"),
    ("u3", "student3", "周明轩", "user"),
    ("a1", "admin", "设备管理员", "admin"),
    ("u4", "1801135991@qq.com", "校园用户", "user"),
]


def digest(password, salt):
    return hashlib.pbkdf2_hmac("sha256", password.encode(), bytes.fromhex(salt), 210000).hex()


def initialize(reset=False):
    DIRECTORY.mkdir(mode=0o700, exist_ok=True)
    rows = json.loads(ACCOUNTS.read_text(encoding="utf-8")) if ACCOUNTS.exists() else []
    if reset:rows=[r for r in rows if r["id"] not in {u[0] for u in USERS}]
    credentials = []
    for user_id, account, name, role in USERS:
        if any(r["id"]==user_id for r in rows):continue
        password = secrets.token_urlsafe(15)
        salt = secrets.token_hex(16)
        rows.append({"id": user_id, "account": account, "salt": salt, "hash": digest(password, salt)})
        credentials.append((account, password))
    if not credentials:return
    fd = os.open(ACCOUNTS, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump(rows, f)
    print("本机测试账号已生成，请保存以下密码。", flush=True)
    for account, password in credentials:
        print(f"{account}  {password}", flush=True)
    print("需要重新生成密码时运行 py dev-server.py --reset-accounts。", flush=True)


def verify(account, password):
    if not isinstance(account, str) or not isinstance(password, str) or len(password) > 256:
        return None
    rows = json.loads(ACCOUNTS.read_text(encoding="utf-8"))
    for row in rows:
        if hmac.compare_digest(row["account"].encode(), account.strip().lower().encode()):
            if hmac.compare_digest(row["hash"], digest(password, row["salt"])):
                return row["id"]
    return None

def profile(user_id):
    for uid, account, name, role in USERS:
        if uid == user_id:
            return dict(id=uid, email=account, displayName=name, role=role)
    if ACCOUNTS.exists():
        for row in json.loads(ACCOUNTS.read_text(encoding="utf-8")):
            if row["id"] == user_id:
                return dict(id=user_id, email=row["account"], displayName=row["name"], role="user")
    return None


def register(account, name, password):
    import re
    if not isinstance(account, str) or not re.fullmatch(r"[a-z0-9_.@+-]{3,80}", account):
        raise ValueError("账号需为 3–80 位字母、数字或常用账号符号。")
    if not isinstance(name, str) or not 1 <= len(name.strip()) <= 40:
        raise ValueError("请输入姓名。")
    if not isinstance(password, str) or not 8 <= len(password) <= 256:
        raise ValueError("密码需为 8–256 位。")
    DIRECTORY.mkdir(mode=0o700, exist_ok=True)
    rows = json.loads(ACCOUNTS.read_text(encoding="utf-8")) if ACCOUNTS.exists() else []
    if account in {r["account"] for r in rows} or account in {u[1] for u in USERS}:
        raise ValueError("该账号已注册。")
    uid, salt = secrets.token_hex(16), secrets.token_hex(16)
    rows.append(dict(id=uid, account=account, name=name.strip(), salt=salt, hash=digest(password,salt)))
    temp = ACCOUNTS.with_suffix(".tmp")
    temp.write_text(json.dumps(rows,ensure_ascii=False),encoding="utf-8")
    os.replace(temp, ACCOUNTS)
    return profile(uid)
