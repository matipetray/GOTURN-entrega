"""Run only against an explicit disposable test DB, from Linux with Gunicorn."""
import json
import os
from pathlib import Path
import secrets
import socket
import subprocess
import sys
import time
from urllib.request import Request, urlopen

import psycopg
from psycopg import sql
from psycopg.conninfo import make_conninfo


def smoke():
    dsn = os.environ["GOTURN_GUNICORN_TEST_URL"]
    schema = "goturn_smoke_" + secrets.token_hex(10)
    password = secrets.token_urlsafe(24)
    origin = "https://goturn.example.invalid"
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    with psycopg.connect(dsn, autocommit=True) as db:
        db.execute(sql.SQL("CREATE SCHEMA {}").format(sql.Identifier(schema)))
        try:
            env = dict(os.environ, FLASK_ENV="production", SECRET_KEY=secrets.token_hex(32),
                       APP_ORIGIN=origin, SEED_DEMO="true", DEMO_PASSWORD=password,
                       TRUSTED_PROXY_HOPS="0", PYTHON_DOTENV_DISABLED="1",
                       DATABASE_URL=make_conninfo(dsn, options="-c search_path=" + schema),
                       PYTHONDONTWRITEBYTECODE="1", TZ="America/Argentina/Buenos_Aires")
            backend = Path(__file__).resolve().parents[1]
            process = subprocess.Popen(
                [sys.executable, "-m", "gunicorn", "wsgi:app", "--workers", "2",
                 "--preload", "--timeout", "60", "--bind", f"127.0.0.1:{port}"],
                cwd=backend, env=env)
            try:
                base = f"http://127.0.0.1:{port}"
                deadline = time.monotonic() + 60
                while time.monotonic() < deadline:
                    if process.poll() is not None:
                        raise RuntimeError("Gunicorn exited before ping")
                    try:
                        with urlopen(base + "/api/ping", timeout=2) as res:
                            if json.load(res) == {"ok": True}:
                                break
                    except OSError:
                        time.sleep(0.5)
                else:
                    raise RuntimeError("Gunicorn ping timeout")
                for username, role in (("admin", "admin"), ("recepcion", "recepcionista"), ("medico1", "medico")):
                    req = Request(base + "/api/auth/login",
                                  data=json.dumps({"username": username, "password": password}).encode(),
                                  headers={"Content-Type": "application/json", "Origin": origin}, method="POST")
                    with urlopen(req, timeout=10) as res:
                        assert json.load(res)["data"]["rol"] == role
                print("GUNICORN_SMOKE_OK: ping y los tres roles en esquema aislado.")
            finally:
                process.terminate()
                try:
                    process.wait(timeout=15)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait()
        finally:
            db.execute(sql.SQL("DROP SCHEMA {} CASCADE").format(sql.Identifier(schema)))


if __name__ == "__main__":
    smoke()
