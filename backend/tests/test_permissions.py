"""T3: server-side role boundaries and session revocation."""
from datetime import date, timedelta
import io
import secrets

from test_postgres import create


def login_as(db_app, admin, role, mid=None):
    app, _ = db_app
    password = secrets.token_urlsafe(24)
    username = role + secrets.token_hex(4)
    uid = create(admin, "/api/usuarios", {
        "username": username, "password": password, "rol": role,
        "nombre": "Ficticio", "medico_id": mid,
    })
    other = app.app.test_client()
    assert other.post("/api/auth/login", json={
        "username": username, "password": password,
    }).status_code == 200
    return uid, other


def demo(admin, n):
    mid = create(admin, "/api/medicos", {
        "nombre": "Profesional", "apellido": f"Demo{n}",
        "especialidad": "Clinica", "matricula": f"TEST-{n}",
    })
    pid = create(admin, "/api/pacientes", {
        "nombre": "Paciente", "apellido": f"Demo{n}", "dni": f"1234567{n}",
    })
    booking = {"paciente_id": pid, "medico_id": mid,
               "fecha": (date.today() + timedelta(days=1)).isoformat(), "hora": "09:00"}
    tid = create(admin, "/api/turnos", booking)
    hid = create(admin, f"/api/pacientes/{pid}/historial", {
        "tipo": "nota", "titulo": "Nota ficticia",
    })
    return mid, pid, tid, hid, booking


def upload(client, hid):
    return client.post(f"/api/historial/{hid}/archivo",
                       data={"archivo": (io.BytesIO(b"%PDF-1.4\n%%EOF\n"), "demo.pdf")})


def assert_history_denied(client, pid, hid):
    for method, url, data in (
        ("GET", f"/api/pacientes/{pid}/historial", None),
        ("POST", f"/api/pacientes/{pid}/historial", {"tipo": "nota", "titulo": "Demo"}),
        ("GET", f"/api/historial/{hid}", None),
        ("PUT", f"/api/historial/{hid}", {"tipo": "nota", "titulo": "Demo"}),
        ("DELETE", f"/api/historial/{hid}", None),
        ("GET", f"/api/historial/{hid}/archivo", None),
        ("DELETE", f"/api/historial/{hid}/archivo", None),
    ):
        assert client.open(url, method=method, json=data).status_code == 403, (method, url)
    assert upload(client, hid).status_code == 403
    assert client.get(f"/api/pacientes/{pid}").get_json()["data"]["historial_permitido"] is False


def test_reception_cannot_access_clinical_history(db_app, client):
    _, pid, _, hid, _ = demo(client, 1)
    assert upload(client, hid).status_code == 200
    _, recep = login_as(db_app, client, "recepcionista")
    assert_history_denied(recep, pid, hid)
    assert recep.get("/api/usuarios").status_code == 403
    disposable = create(client, "/api/pacientes", {
        "nombre": "Paciente", "apellido": "Demo", "dni": "12345679",
    })
    assert recep.delete(f"/api/pacientes/{disposable}").status_code == 200
    assert client.get(f"/api/historial/{hid}/archivo").status_code == 200


def test_doctor_only_own_appointments_and_history(db_app, client):
    mid, pid, tid, hid, booking = demo(client, 1)
    other_mid, other_pid, other_tid, other_hid, other_booking = demo(client, 2)
    _, medico = login_as(db_app, client, "medico", mid)
    assert upload(client, other_hid).status_code == 200
    assert_history_denied(medico, other_pid, other_hid)
    assert medico.get(f"/api/pacientes/{pid}").get_json()["data"]["historial_permitido"] is True
    assert medico.get(f"/api/pacientes/{pid}/historial").status_code == 200
    assert medico.get(f"/api/historial/{hid}").status_code == 200
    assert medico.put(f"/api/historial/{hid}", json={"tipo": "nota", "titulo": "Actualizada"}).status_code == 200
    assert upload(medico, hid).status_code == 200
    assert medico.get(f"/api/historial/{hid}/archivo").status_code == 200
    assert medico.delete(f"/api/historial/{hid}/archivo").status_code == 200
    new_hid = create(medico, f"/api/pacientes/{pid}/historial", {"tipo": "nota", "titulo": "Otra"})
    assert medico.delete(f"/api/historial/{new_hid}").status_code == 200
    assert medico.delete(f"/api/pacientes/{pid}").status_code == 403
    assert medico.get(f"/api/turnos/{other_tid}").status_code == 403
    assert medico.post(f"/api/turnos/{other_tid}/cancelar").status_code == 403
    assert medico.post(f"/api/turnos/{other_tid}/confirmar").status_code == 403
    assert medico.put(f"/api/turnos/{other_tid}/nota", json={"notas": "No"}).status_code == 403
    assert medico.post("/api/turnos", json={**other_booking, "hora": "10:00"}).status_code == 403
    assert medico.get(f"/api/disponibilidad/semana?medico_id={other_mid}").status_code == 403
    assert medico.get(f"/api/disponibilidad?medico_id={other_mid}&fecha={booking['fecha']}").status_code == 403
    data = medico.get(f"/api/turnos?medico_id={other_mid}").get_json()["data"]
    assert {t["id"] for t in data} == {tid}
    search = medico.get("/api/buscar?q=Demo").get_json()["data"]
    assert {t["id"] for t in search["turnos"]} == {tid}
    assert {p["id"] for p in search["pacientes"]} == {pid}
    assert {n["turno_id"] for n in medico.get("/api/notificaciones").get_json()["data"]} == {tid}
    assert medico.post(f"/api/turnos/{tid}/confirmar").status_code == 200
    assert medico.put(f"/api/turnos/{tid}/nota", json={"notas": "Demo"}).status_code == 200
    own = create(medico, "/api/turnos", {**booking, "hora": "10:00"})
    assert medico.post(f"/api/turnos/{own}/cancelar").status_code == 200
    assert medico.post(f"/api/turnos/{tid}/cancelar").status_code == 200
    assert_history_denied(medico, pid, hid)


def test_admin_access_and_revoked_sessions(db_app, client):
    _, pid, _, hid, _ = demo(client, 1)
    assert client.get(f"/api/pacientes/{pid}/historial").status_code == 200
    assert upload(client, hid).status_code == 200
    assert client.get(f"/api/historial/{hid}/archivo").status_code == 200
    me = client.get("/api/auth/me").get_json()["data"]
    assert client.delete(f"/api/usuarios/{me['id']}").status_code == 400
    uid, disabled = login_as(db_app, client, "recepcionista")
    app, _ = db_app
    cookie_name = app.app.config["SESSION_COOKIE_NAME"]
    old_cookie = disabled.get_cookie(cookie_name).value
    assert client.post(f"/api/usuarios/{uid}/toggle").status_code == 200
    assert disabled.get("/api/auth/me").status_code == 401
    assert disabled.get("/api/pacientes").status_code == 401
    assert client.post(f"/api/usuarios/{uid}/toggle").status_code == 200
    # Replay a cookie saved before deactivation, after the account is active again.
    disabled.set_cookie(cookie_name, old_cookie)
    assert disabled.get("/api/auth/me").status_code == 401
    uid, deleted = login_as(db_app, client, "recepcionista")
    assert client.delete(f"/api/usuarios/{uid}").status_code == 200
    assert deleted.get("/api/pacientes").status_code == 401
    assert deleted.get("/api/auth/me").status_code == 401
