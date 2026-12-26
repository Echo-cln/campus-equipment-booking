"""Local course account verification. Credentials are generated outside Git."""
import hashlib
import hmac
import json
import os
import secrets
from pathlib import Path

DIRECTORY = Path(__file__).resolve().parent / ".local"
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
    if ACCOUNTS.exists() and not reset:
        rows = json.loads(ACCOUNTS.read_text(encoding="utf-8"))
        if any(r["id"] == "u4" for r in rows):
            return
        password = secrets.token_urlsafe(15)
        salt = secrets.token_hex(16)
        rows.append({"id": "u4", "account": "1801135991@qq.com", "salt": salt, "hash": digest(password, salt)})
        ACCOUNTS.write_text(json.dumps(rows), encoding="utf-8")
        print("新增账号 1801135991@qq.com  " + password, flush=True)
        return
    rows = []
    credentials = []
    for user_id, account, name, role in USERS:
        password = secrets.token_urlsafe(15)
        salt = secrets.token_hex(16)
        rows.append({"id": user_id, "account": account, "salt": salt, "hash": digest(password, salt)})
        credentials.append((account, password))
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
        if hmac.compare_digest(row["account"], account.strip().lower()):
            if hmac.compare_digest(row["hash"], digest(password, row["salt"])):
                return row["id"]
    return None
