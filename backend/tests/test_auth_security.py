"""T4 security regression tests, using isolated PostgreSQL schemas."""
from concurrent.futures import ThreadPoolExecutor
import secrets

from test_postgres import create


def post_at(app, path, data, ip="192.0.2.1", fake="198.51.100.1"):
    return app.app.test_client().post(path, json=data,
        environ_overrides={"REMOTE_ADDR": ip}, headers={"X-Forwarded-For": fake})


def new_account(client):
    username = "demo" + secrets.token_hex(4)
    password = secrets.token_urlsafe(24)
    uid = create(client, "/api/usuarios", {
        "username": username, "password": password, "rol": "recepcionista", "nombre": "Ficticio",
    })
    return username, password, uid


def test_login_limits_by_username_and_peer_ip(db_app, client):
    app, _ = db_app
    username, password, _ = new_account(client)
    for i in range(5):
        response = post_at(app, "/api/auth/login", {
            "username": " " + username.upper() + " ", "password": "incorrecta",
        }, ip=f"192.0.2.{i+1}", fake=f"198.51.100.{i+1}")
        assert response.status_code == (429 if i == 4 else 401)
    blocked = post_at(app, "/api/auth/login", {"username": username, "password": password},
                       ip="192.0.2.99")
    assert blocked.status_code == 429
    assert 0 < int(blocked.headers["Retry-After"]) <= 900
    for i in range(30):
        response = post_at(app, "/api/auth/login", {"username": f"missing{i}", "password": "invalid"},
                           ip="192.0.2.200", fake=f"198.51.100.{i+1}")
        assert response.status_code == (429 if i == 29 else 401)
    assert post_at(app, "/api/auth/login", {"username": "another", "password": "invalid"},
                  ip="192.0.2.200", fake="203.0.113.1").status_code == 429
    # Independent peer still works; expired buckets no longer block the original account.
    with app.get_db() as conn:
        conn.execute("UPDATE auth_intentos SET vence=clock_timestamp()-interval '1 second'")
    assert post_at(app, "/api/auth/login", {"username": username, "password": password}).status_code == 200


def test_recovery_generic_and_both_limits(db_app, client):
    app, _ = db_app
    username, _, _ = new_account(client)
    a = post_at(app, "/api/auth/recuperar", {"username": username})
    b = post_at(app, "/api/auth/recuperar", {"username": "missing"})
    assert a.status_code == b.status_code == 200
    assert a.get_json() == b.get_json()
    for i in range(2):
        assert post_at(app, "/api/auth/recuperar", {"username": username.upper()},
                       ip=f"192.0.2.{i+2}").status_code == 200
    assert post_at(app, "/api/auth/recuperar", {"username": username},
                   ip="192.0.2.10").status_code == 429
    for i in range(20):
        assert post_at(app, "/api/auth/recuperar", {"username": f"missing{i}"},
                       ip="192.0.2.201", fake=f"198.51.100.{i+1}").status_code == 200
    assert post_at(app, "/api/auth/recuperar", {"username": "other"},
                   ip="192.0.2.201", fake="203.0.113.1").status_code == 429


def test_reset_limits_and_replay(db_app, client):
    app, _ = db_app
    username, password, _ = new_account(client)
    other = app.app.test_client()
    assert other.post("/api/auth/login", json={"username": username, "password": password}).status_code == 200
    assert post_at(app, "/api/auth/recuperar", {"username": username}).status_code == 200
    tokens = client.get("/api/auth/tokens-activos")
    assert tokens.status_code == 200
    token = next(t["token"] for t in tokens.get_json()["data"] if t["username"] == username)
    wrong = "000000" if token != "000000" else "111111"
    new_password = secrets.token_urlsafe(24)
    for i in range(5):
        response = post_at(app, "/api/auth/reset-password", {
            "username": username.upper(), "codigo": wrong, "nueva_password": new_password,
        }, ip=f"192.0.2.{i+1}", fake=f"198.51.100.{i+1}")
        assert response.status_code == (429 if i == 4 else 400)
    payload = {"username": username, "codigo": token, "nueva_password": new_password}
    assert post_at(app, "/api/auth/reset-password", payload, ip="192.0.2.99").status_code == 429
    for i in range(30):
        response = post_at(app, "/api/auth/reset-password", {
            "username": f"missing{i}", "codigo": wrong, "nueva_password": new_password,
        }, ip="192.0.2.202", fake=f"198.51.100.{i+1}")
        assert response.status_code == (429 if i == 29 else 400)
    assert post_at(app, "/api/auth/reset-password", payload, ip="192.0.2.202").status_code == 429
    # Expire only quota rows, not the valid token.
    with app.get_db() as conn:
        conn.execute("UPDATE auth_intentos SET vence=clock_timestamp()-interval '1 second'")
    def reset(_):
        return post_at(app, "/api/auth/reset-password", payload).status_code
    with ThreadPoolExecutor(max_workers=2) as pool:
        assert sorted(pool.map(reset, range(2))) == [200, 400]
    assert other.get("/api/auth/me").status_code == 401
    assert post_at(app, "/api/auth/login", {"username": username, "password": new_password}).status_code == 200
    assert post_at(app, "/api/auth/reset-password", payload).status_code == 400


def test_concurrent_attempts_and_password_revocation(db_app, client):
    app, _ = db_app
    def attempt(i):
        return post_at(app, "/api/auth/login", {"username": "missing", "password": "invalid"},
                       ip=f"192.0.2.{i+1}").status_code
    with ThreadPoolExecutor(max_workers=8) as pool:
        codes = list(pool.map(attempt, range(8)))
    assert codes.count(401) == 4 and codes.count(429) == 4
    username, password, uid = new_account(client)
    a, b = app.app.test_client(), app.app.test_client()
    for c in (a, b):
        assert c.post("/api/auth/login", json={"username": username, "password": password}).status_code == 200
    new_password = secrets.token_urlsafe(24)
    assert a.put("/api/auth/cambiar-password", json={"actual": password, "nuevo": new_password}).status_code == 200
    assert a.get("/api/auth/me").status_code == 200
    assert b.get("/api/auth/me").status_code == 401
    for i in range(4):
        response = a.put("/api/auth/cambiar-password", json={
            "actual": "incorrecta", "nuevo": secrets.token_urlsafe(24),
        }, headers={"X-Forwarded-For": f"198.51.100.{i+1}"},
           environ_overrides={"REMOTE_ADDR": f"192.0.2.{i+1}"})
        assert response.status_code == (429 if i == 3 else 400)
    assert a.put("/api/auth/cambiar-password", json={
        "actual": new_password, "nuevo": secrets.token_urlsafe(24),
    }).status_code == 429
    assert client.put(f"/api/usuarios/{uid}/reset-password", json={
        "password": secrets.token_urlsafe(24),
    }).status_code == 200
    assert a.get("/api/auth/me").status_code == 401
