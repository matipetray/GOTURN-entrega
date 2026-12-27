"""T5 regressions for validation and formula-safe Excel output."""
from datetime import date, timedelta
from io import BytesIO

import openpyxl

from test_postgres import create


def test_invalid_json_and_types_return_400(db_app, client, monkeypatch, caplog):
    for method, url, payload in (
        ("POST", "/api/pacientes", []),
        ("POST", "/api/pacientes", {"nombre": 1, "apellido": "Demo", "dni": "12345678"}),
        ("POST", "/api/pacientes", {"nombre": "Demo", "apellido": "Demo", "dni": "12345678", "email": []}),
        ("POST", "/api/pacientes", {"nombre": "Demo\x00", "apellido": "Demo", "dni": "12345678"}),
        ("POST", "/api/medicos", {"nombre": {}, "apellido": "Demo"}),
        ("POST", "/api/turnos", {"medico_id": True, "paciente_id": 1}),
        ("POST", "/api/turnos", {"medico_id": 2147483648}),
        ("PUT", "/api/turnos/1/nota", {"notas": []}),
        ("POST", "/api/consultorios", {"nombre": ["Demo"]}),
        ("POST", "/api/usuarios", {"nombre": "Demo", "username": "x"*129, "password": "valid-demo-password", "rol": "recepcionista"}),
        ("POST", "/api/usuarios", {"nombre": "Demo", "username": "demo", "password": "x"*73, "rol": "recepcionista"}),
        ("POST", "/api/pacientes/1/historial", {"titulo": {}, "tipo": "nota"}),
        ("PUT", "/api/medicos/1/horarios", {"dias": [{"dia_semana": 0, "activo": True, "hora_inicio": "99:99", "hora_fin": "23:00"}]}),
        ("POST", "/api/auth/login", {"username": [], "password": "demo"}),
        ("POST", "/api/auth/recuperar", {"username": []}),
        ("POST", "/api/auth/reset-password", {"username": "demo", "codigo": 123456}),
    ):
        response = client.open(url, method=method, json=payload)
        assert response.status_code == 400, (method, url, response.status_code)
        assert response.is_json
    assert client.post("/api/pacientes", data="{", content_type="application/json").status_code == 400
    assert client.get("/api/disponibilidad?medico_id=1&fecha=invalida").status_code == 400
    assert client.get("/api/buscar?q=abc%00").status_code == 400
    app, _ = db_app
    from pathlib import Path
    sentinel = "FICTICIO_DETALLE_SQL_QUE_NO_DEBE_REGISTRARSE"
    def error_ficticio(*args):
        raise RuntimeError(sentinel)
    monkeypatch.setattr(app.orquestador, "listar_pacientes", error_ficticio)
    response = client.get("/api/pacientes")
    assert response.status_code == 500 and sentinel not in response.get_data(as_text=True)
    logs = "".join(p.read_text(encoding="utf-8") for p in Path(app.LOG_DIR).glob("*.log"))
    if sentinel in logs or sentinel in caplog.text:
        raise AssertionError("A sensitive exception detail was logged.")


def test_literal_names_and_excel_text(client):
    payload = "<img src=x onerror=alert(1)>"
    pid = create(client, "/api/pacientes", {
        "nombre": payload, "apellido": "O'Brien", "dni": "12345678",
    })
    paciente = client.get(f"/api/pacientes/{pid}").get_json()["data"]
    assert paciente["nombre"] == payload and paciente["apellido"] == "O'Brien"
    mid = create(client, "/api/medicos", {
        "nombre": "Demo", "apellido": "Medico", "especialidad": "+2+2", "matricula": "TEST",
    })
    tid = create(client, "/api/turnos", {
        "paciente_id": pid, "medico_id": mid, "fecha": (date.today() + timedelta(days=1)).isoformat(),
        "hora": "09:00", "consultorio": "-2+2", "motivo": "=1+1",
    })
    assert client.put(f"/api/turnos/{tid}/nota", json={"notas": "@SUM(1,2)"}).status_code == 200
    response = client.get("/api/turnos/exportar")
    assert response.status_code == 200
    wb = openpyxl.load_workbook(BytesIO(response.data), data_only=False)
    sheet = wb.active
    assert sheet['A1'].value.startswith('GOTURN!')
    assert 'goturn_turnos_' in response.headers['Content-Disposition']
    for col, expected in (("G", "+2+2"), ("H", "-2+2"), ("I", "=1+1"), ("J", "@SUM(1,2)")):
        cell = sheet[f"{col}4"]
        assert cell.value == expected and cell.data_type == "s"
    assert all(c.data_type != "f" for row in sheet.iter_rows() for c in row)
