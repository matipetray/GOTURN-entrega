"""T2: persisted attachments, limits and metadata."""
import importlib.util
import io
import sys
from datetime import date


def upload(client, hid, content, name="demo.pdf"):
    return client.post(
        f"/api/historial/{hid}/archivo",
        data={"archivo": (io.BytesIO(content), name)},
        content_type="multipart/form-data",
    )


def create_entry(client):
    response = client.post("/api/pacientes", json={
        "nombre": "Paciente", "apellido": "Demo", "dni": "12345678",
    })
    assert response.status_code == 201
    pid = response.get_json()["data"]["id"]
    response = client.post(f"/api/pacientes/{pid}/historial", json={
        "tipo": "estudio", "titulo": "Documento ficticio", "fecha": date.today().isoformat(),
    })
    assert response.status_code == 201
    return pid, response.get_json()["data"]["id"]


def test_attachment_persists_on_new_app_instance(db_app, client, monkeypatch):
    app, password = db_app
    pid, hid = create_entry(client)
    pdf = b"%PDF-1.4\n% fictitious test data\n%%EOF\n"
    assert upload(client, hid, pdf).status_code == 200
    assert client.get(f"/api/historial/{hid}/archivo").data == pdf
    detail = client.get(f"/api/historial/{hid}")
    assert detail.status_code == 200
    assert detail.get_json()["data"]["archivo_nombre"] == "demo.pdf"
    assert "archivo_datos" not in detail.get_json()["data"]
    listing = client.get(f"/api/pacientes/{pid}/historial").get_json()["data"]
    assert "archivo_datos" not in listing[0]
    # New application instance, same PostgreSQL schema.
    spec = importlib.util.spec_from_file_location(app.__name__ + "_restarted", app.__file__)
    fresh = importlib.util.module_from_spec(spec)
    monkeypatch.setitem(sys.modules, spec.name, fresh)
    spec.loader.exec_module(fresh)
    fresh.app.test_client_class = app.app.test_client_class
    fresh.init_db()
    with fresh.app.test_client() as other:
        assert other.post("/api/auth/login", json={"username": "admin", "password": password}).status_code == 200
        response = other.get(f"/api/historial/{hid}/archivo")
        assert response.status_code == 200 and response.data == pdf
        assert response.mimetype == "application/pdf"
        assert other.delete(f"/api/historial/{hid}/archivo").status_code == 200
        assert other.get(f"/api/historial/{hid}/archivo").status_code == 404
        assert other.get(f"/api/historial/{hid}").status_code == 200
    with fresh.get_db() as conn:
        row = conn.execute("SELECT archivo_datos, archivo_nombre FROM historial_clinico WHERE id=%s", (hid,)).fetchone()
        assert row["archivo_datos"] is None and row["archivo_nombre"] is None


def test_attachment_validation_and_failed_replacement(client):
    _, hid = create_entry(client)
    original = b"%PDF-1.4\n% test\n%%EOF\n"
    assert upload(client, hid, original).status_code == 200
    assert upload(client, hid, b"not a PDF").status_code == 400
    assert upload(client, hid, b"").status_code == 400
    response = upload(client, hid, b"%PDF-" + b"x" * (4 * 1024 * 1024))
    assert response.status_code == 413
    assert response.is_json
    assert client.get(f"/api/historial/{hid}/archivo").data == original
    new = b"%PDF-1.4\n% replaced\n%%EOF\n"
    assert upload(client, hid, new, "nuevo.pdf").status_code == 200
    assert client.get(f"/api/historial/{hid}/archivo").data == new
    assert client.delete(f"/api/historial/{hid}").status_code == 200
    assert client.get(f"/api/historial/{hid}/archivo").status_code == 404


def test_additive_attachment_migration(db_app, client):
    app, _ = db_app
    _, hid = create_entry(client)
    with app.get_db() as conn:
        conn.execute("ALTER TABLE historial_clinico DROP COLUMN archivo_datos")
        conn.execute("UPDATE historial_clinico SET archivo_nombre=%s, archivo_path=%s, archivo_mime=%s WHERE id=%s",
                     ("anterior.pdf", "historial_demo.pdf", "application/pdf", hid))
    app.init_db()
    with app.get_db() as conn:
        row = conn.execute("SELECT archivo_datos, archivo_path, archivo_nombre FROM historial_clinico WHERE id=%s", (hid,)).fetchone()
        assert row["archivo_datos"] is None
        assert row["archivo_path"] == "historial_demo.pdf"
        assert row["archivo_nombre"] == "anterior.pdf"
    assert client.get(f"/api/historial/{hid}/archivo").status_code == 404
