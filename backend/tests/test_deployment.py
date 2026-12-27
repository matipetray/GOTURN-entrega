"""T6: production cookie/origin, ping, timezone and explicit demo seed."""
import logging
import secrets

import pytest


def test_production_origin_and_ping(db_app, client, monkeypatch):
    app, password = db_app
    assert app.app.config["SESSION_COOKIE_SECURE"]
    assert app.app.config["SESSION_COOKIE_HTTPONLY"]
    assert app.app.config["SESSION_COOKIE_SAMESITE"] == "Lax"
    assert all(not isinstance(h, logging.FileHandler) for h in app.logger.handlers)
    for origin in ("https://other.example.invalid", "null", "", "https://goturn.example.invalid.evil.invalid"):
        response = client.post("/api/pacientes", json={"nombre": "Demo", "apellido": "Demo", "dni": "12345678"},
                               environ_overrides={"HTTP_ORIGIN": origin})
        assert response.status_code == 403
        assert "Access-Control-Allow-Origin" not in response.headers
    assert client.get("/api/pacientes").get_json()["data"] == []
    preflight = client.options("/api/pacientes", headers={
        "Origin": "https://other.example.invalid", "Access-Control-Request-Method": "POST",
    })
    assert "Access-Control-Allow-Origin" not in preflight.headers
    login = app.app.test_client().post("/api/auth/login", json={"username": "admin", "password": password})
    assert login.status_code == 200
    cookie = login.headers.get("Set-Cookie", "")
    assert "Secure" in cookie and "HttpOnly" in cookie and "SameSite=Lax" in cookie
    with app.get_db() as conn:
        assert conn.execute("SHOW TIME ZONE").fetchone()["TimeZone"] == app.APP_TZ
    def db_unavailable():
        pytest.fail("ping must not access the database")
    monkeypatch.setattr(app, "get_db", db_unavailable)
    assert client.get("/api/ping").status_code == 200
    assert client.get("/api/ping").get_json() == {"ok": True}
    assert client.get("/api/ping").headers["Cache-Control"] == "no-store"


def test_demo_seed_is_explicit_and_idempotent(db_app, monkeypatch):
    app, _ = db_app
    # This fixture has only the initial administrator; no existing patients or real data.
    with app.get_db() as conn:
        conn.execute("DELETE FROM usuarios")
    monkeypatch.setattr(app, "SEED_DEMO", True)
    demo_password = secrets.token_urlsafe(24)
    monkeypatch.setenv("DEMO_PASSWORD", demo_password)
    app.init_db()
    assert app.onboarding_completado()
    assert app.config_get('nombre_consultorio') == 'GOTURN!'
    expected = {"admin": "admin", "recepcion": "recepcionista", "medico1": "medico"}
    for name, role in expected.items():
        assert app.AgenteAuth().login(name, demo_password)["rol"] == role
    with app.get_db() as conn:
        counts = [conn.execute(f"SELECT COUNT(*) AS n FROM {table}").fetchone()["n"]
                  for table in ("usuarios", "medicos", "pacientes")]
    assert counts == [5, 8, 3]
    monkeypatch.delenv("DEMO_PASSWORD")
    app.init_db()
    with app.get_db() as conn:
        assert [conn.execute(f"SELECT COUNT(*) AS n FROM {table}").fetchone()["n"]
                for table in ("usuarios", "medicos", "pacientes")] == counts
    assert app.AgenteAuth().login("admin", demo_password)["rol"] == "admin"
