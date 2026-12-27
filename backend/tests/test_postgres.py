"""T1 integration tests: PostgreSQL API, bookings and foreign keys."""
from datetime import date, timedelta
import secrets


def create(client, endpoint, data):
    response = client.post(endpoint, json=data)
    assert response.status_code == 201, (endpoint, response.status_code)
    return response.get_json()["data"]["id"]


def test_roles_and_search(db_app, client):
    app, _ = db_app
    mid = create(client, "/api/medicos", {"nombre": "Profesional", "apellido": "Demo",
                 "especialidad": "Clinica", "matricula": "TEST-1"})
    pid = create(client, "/api/pacientes", {"nombre": "Paciente", "apellido": "Prueba", "dni": "12345678"})
    assert client.get("/api/pacientes?q=prUEba").get_json()["data"][0]["id"] == pid
    for invalid_dni in ({}, {"dni": ""}, {"dni": None}):
        response = client.put(f"/api/pacientes/{pid}", json={"nombre": "Paciente", "apellido": "Prueba", **invalid_dni})
        assert response.status_code == 400
    assert client.get(f"/api/pacientes/{pid}").get_json()["data"]["dni"] == "12345678"
    for role in ("recepcionista", "medico"):
        password = secrets.token_urlsafe(24)
        create(client, "/api/usuarios", {"username": role, "password": password,
               "rol": role, "nombre": "Ficticio", "medico_id": mid if role == "medico" else None})
        with app.app.test_client() as other:
            response = other.post("/api/auth/login", json={"username": role, "password": password})
            assert response.status_code == 200
            assert response.get_json()["data"]["rol"] == role


def test_cancel_rebook_and_delete_constraints(db_app, client):
    pid = create(client, "/api/pacientes", {"nombre": "Paciente", "apellido": "Demo", "dni": "12345678"})
    mid = create(client, "/api/medicos", {"nombre": "Profesional", "apellido": "Demo",
                 "especialidad": "Clinica", "matricula": "TEST-1"})
    booking = {"paciente_id": pid, "medico_id": mid,
               "fecha": (date.today() + timedelta(days=1)).isoformat(), "hora": "09:00"}
    tid = create(client, "/api/turnos", booking)
    assert client.post("/api/turnos", json=booking).status_code == 400
    assert client.post(f"/api/turnos/{tid}/cancelar").status_code == 200
    tid2 = create(client, "/api/turnos", booking)
    assert tid2 != tid
    assert client.post(f"/api/turnos/{tid2}/cancelar").status_code == 200
    for endpoint in (f"/api/pacientes/{pid}", f"/api/medicos/{mid}"):
        response = client.delete(endpoint)
        assert response.status_code == 400
        assert response.get_json()["ok"] is False
    # A user referenced by a clinical entry cannot be removed.
    uid = create(client, "/api/usuarios", {"username": "other", "password": secrets.token_urlsafe(24),
                 "rol": "recepcionista", "nombre": "Demo"})
    app, _ = db_app
    with app.get_db() as conn:
        conn.execute(
            "INSERT INTO historial_clinico (paciente_id, usuario_id, fecha, tipo, titulo) VALUES (%s,%s,%s,%s,%s)",
            (pid, uid, booking["fecha"], "nota", "Ficticio"),
        )
    assert client.delete(f"/api/usuarios/{uid}").status_code == 400
