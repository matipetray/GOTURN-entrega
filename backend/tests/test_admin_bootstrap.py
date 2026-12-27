"""T0 administrator regression checks, migrated to PostgreSQL."""
import secrets
import pytest


def test_bootstrap_and_recovery(db_app, monkeypatch):
    app, password = db_app
    auth = app.AgenteAuth()
    with app.get_db() as conn:
        uid = conn.execute("SELECT id FROM usuarios WHERE username='admin'").fetchone()["id"]
        assert conn.execute("SELECT COUNT(*) AS total FROM pacientes").fetchone()["total"] == 0
        assert conn.execute("SELECT COUNT(*) AS total FROM medicos").fetchone()["total"] == 0
    assert auth.login("admin", password)["rol"] == "admin"
    for operation in (auth.toggle_activo, auth.eliminar):
        with pytest.raises(ValueError):
            operation(uid)
    with app.get_db() as conn:
        conn.execute("UPDATE usuarios SET activo=0 WHERE id=%s", (uid,))
    with pytest.raises(RuntimeError, match="recuperar"):
        app.init_db()
    new_password = secrets.token_urlsafe(24)
    for username, pwd in (("missing", new_password), ("admin", "short")):
        with pytest.raises((RuntimeError, ValueError)):
            app.recuperar_admin(username, pwd)
    with app.get_db() as conn:
        assert conn.execute("SELECT activo FROM usuarios WHERE id=%s", (uid,)).fetchone()["activo"] == 0
    app.recuperar_admin("admin", new_password)
    assert auth.login("admin", new_password)["rol"] == "admin"
    monkeypatch.delenv("ADMIN_INITIAL_PASSWORD")
    app.init_db()
    with app.get_db() as conn:
        assert conn.execute("SELECT COUNT(*) AS total FROM usuarios").fetchone()["total"] == 1
    with pytest.raises(ValueError):
        app.recuperar_admin("admin", secrets.token_urlsafe(24))
    assert auth.login("admin", new_password)["rol"] == "admin"
    assert app.app.test_client().get("/api/health").status_code == 200
    assert app.app.test_client().get("/").status_code == 200
    second = auth.crear_usuario({"username": "other_admin", "password": secrets.token_urlsafe(24),
                                "rol": "admin", "nombre": "Ficticio"})["id"]
    auth.toggle_activo(uid)
    auth.eliminar(uid)
    with app.get_db() as conn:
        assert conn.execute("SELECT id FROM usuarios WHERE rol='admin' AND activo=1").fetchone()["id"] == second
    from pathlib import Path
    logs = "".join(p.read_text(encoding="utf-8") for p in Path(app.LOG_DIR).glob("*.log"))
    if password in logs or new_password in logs:
        pytest.fail("A password appeared in logs")
