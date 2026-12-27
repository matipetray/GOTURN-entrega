"""Exercise real frontend rendering in a fresh headless Microsoft Edge profile."""
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile

import pytest


def run_frontend(mock, check, expected, budget=5000):
    edge = shutil.which("msedge") or next((str(p) for p in (
        Path(os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)")) / "Microsoft/Edge/Application/msedge.exe",
        Path(os.environ.get("ProgramFiles", r"C:\Program Files")) / "Microsoft/Edge/Application/msedge.exe",
    ) if p.is_file()), None)
    if not edge:
        pytest.skip("Microsoft Edge is not installed; run the frontend smoke test on Windows with Edge.")
    frontend = Path(__file__).resolve().parents[2] / "frontend"
    html = (frontend / "index.html").read_text(encoding="utf-8")
    # Use actual DOM and application script, with no network calls or real accounts.
    html = re.sub(r"<link\b[^>]*>", "", html)
    source = (frontend / "static/js/app.js").read_text(encoding="utf-8")
    assert "</script" not in source.lower()
    html, n = re.subn(r'<script src="[^"]*app\.js[^"]*"></script>',
                      lambda _: mock + "<script>" + source + "</script>", html)
    assert n == 1
    html = html.replace("</body>", check + "</body>")
    with tempfile.TemporaryDirectory(prefix="goturn-frontend-") as directory:
        tmp = Path(directory)
        fixture = tmp / "security.html"
        fixture.write_text(html, encoding="utf-8")
        result = subprocess.run([edge, "--headless=new", "--disable-gpu",
            "--disable-extensions", "--disable-background-networking", "--disable-component-update",
            "--no-first-run", "--no-default-browser-check",
            "--user-data-dir=" + str(tmp / "profile"), f"--virtual-time-budget={budget}",
            "--dump-dom", fixture.as_uri()],
            capture_output=True, encoding="utf-8", errors="replace", timeout=45)
        assert result.returncode == 0, "Headless Edge failed to start"
        marker = re.search(r'<div id="t5-result">([^<]*)</div>', result.stdout)
        assert marker and marker.group(1) == expected, marker.group(1) if marker else "Frontend test did not initialize"


def test_frontend_literal_rendering():
    mock = """<script>
window.__xss = false;
window.alert = () => { window.__xss = true; };
window.fetch = async url => url.endsWith('/api/ping')
  ? {ok:true, status:200, json:async()=>({ok:true})}
  : {ok:false, status:401, json:async()=>({ok:false})};
</script>"""
    check = """<script>
(async () => {
  const marker = document.createElement('div');
  marker.id = 't5-result';
  document.body.append(marker);
  const assert = (ok, message) => { if (!ok) throw Error(message); };
  const payload = '<img src=x onerror=alert(1)>';
  const p = { id: 1, nombre: payload, apellido: "O'Brien", dni: '12345678',
              direccion: '" onfocus="alert(1)', obra_social: payload, historial_permitido: true };
  try {
    API.get = async path => path === '/pacientes' ? [p] : path === '/pacientes/1' ? p : [];
    window._session = {rol:'admin'};
    document.getElementById('content').innerHTML = '<table><tbody id="pac-tbody"></tbody></table>';
    await cargarPacientesTabla();
    const tbody = document.getElementById('pac-tbody');
    assert(tbody.textContent.includes(payload) && tbody.textContent.includes("O'Brien"), 'literal names');
    assert(!tbody.querySelector('img'), 'no injected image');
    let selected;
    window.verTurnosPaciente = (id, nombre) => { selected = [id, nombre]; };
    tbody.querySelector('[title="Ver turnos"]').click();
    assert(selected && selected[0] === 1 && selected[1] === "O'Brien, " + payload, 'name dataset click');
    await fichaModal(1);
    assert(document.getElementById('modal-title').textContent.includes(payload), 'literal modal title');
    assert(!document.getElementById('modal-body').querySelector('img'), 'safe modal');
    const form = document.createElement('div');
    form.innerHTML = await formPacienteHTML(p);
    assert(form.querySelector('#fp-nombre').value === payload, 'literal input value');
    assert(form.querySelector('#fp-dir').value === p.direccion && !form.querySelector('[onfocus="alert(1)"]'), 'attribute escaping');
    renderGSearchResults({pacientes:[p],turnos:[]}, 'img');
    assert(gsearchResults.textContent.includes(payload) && !gsearchResults.querySelector('img'), 'safe highlight');
    renderGSearchResults({pacientes:[],turnos:[]}, payload);
    assert(gsearchResults.textContent.includes(payload) && !gsearchResults.querySelector('img'), 'safe empty query');
    form.innerHTML = formHistorialHTML({titulo: p.direccion, contenido: '</textarea>' + payload});
    assert(!form.querySelector('img') && !form.querySelector('[onfocus="alert(1)"]'), 'safe history');
    await new Promise(resolve => setTimeout(resolve, 100));
    assert(!window.__xss, 'no script executed');
    aplicarNombreConsultorio('GOTURN!');
    assert(document.getElementById('login-brand-name').textContent === 'GOTURN!', 'login brand');
    assert(document.getElementById('sidebar-brand-name').textContent === 'GOTURN!', 'sidebar brand');
    assert(document.title.startsWith('GOTURN!') && !document.title.includes('MediTurno'), 'page title');
    // Production logs are kept in Render, not in a local file.
    _logsEnConsola = true;
    window._session = {rol:'admin'};
    API.get = async () => { throw Error('unexpected logs request'); };
    await pageLogs();
    assert(content().textContent.includes('panel de Render'), 'production logs instructions');
    window.fetch = async () => ({status:502, json:async()=>{throw Error('Unexpected end of JSON input');}});
    let apiError;
    try { await API.call('GET', '/stats'); } catch(e) { apiError = e.message; }
    assert(apiError?.includes('respuesta válida'), 'friendly error for non-JSON gateway response');
    marker.textContent = 'T5_BROWSER_OK';
  } catch(e) { marker.textContent = 'T5_BROWSER_FAIL: ' + e.message; }
})();
</script>"""
    run_frontend(mock, check, "T5_BROWSER_OK")


def test_frontend_waits_for_backend():
    mock = """<script>
window.__backendUp = false;
window.__calls = [];
window.fetch = async (url, options) => {
  window.__calls.push(url);
  if (url.endsWith('/api/ping')) {
    // A private hosting proxy requires same-origin credentials even for ping.
    if (options?.credentials !== 'same-origin') {
      return {ok:false, status:401, json:async()=>({ok:false})};
    }
    return {ok:window.__backendUp, status:window.__backendUp ? 200 : 503,
            json:async()=>({ok:window.__backendUp})};
  }
  return {ok:false, status:401, json:async()=>({ok:false})};
};
</script>"""
    check = """<script>
(async () => {
  const marker = document.createElement('div');
  marker.id = 't5-result';
  document.body.append(marker);
  const assert = (ok, msg) => { if (!ok) throw Error(msg); };
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  try {
    const startup = document.getElementById('startup-screen');
    const login = document.getElementById('login-screen');
    assert(startup.style.display !== 'none' && login.style.display === 'none', 'initial waiting screen');
    assert(document.getElementById('startup-message').textContent.includes('Iniciando el servidor'), 'waiting message');
    assert(document.getElementById('startup-retry').style.display === 'none', 'retry hidden while waiting');
    await sleep(100);
    assert(startup.style.display !== 'none', 'still waiting while backend is down');
    assert(window.__calls.length > 0 && window.__calls.every(url => url.endsWith('/api/ping')), 'only ping before readiness');
    window.__backendUp = true;
    for (let i = 0; i < 40 && startup.style.display !== 'none'; i++) await sleep(100);
    assert(startup.style.display === 'none' && login.style.display === 'flex', 'login after readiness');
    assert(window.__calls.filter(url => url.endsWith('/api/ping')).length >= 2, 'ping retried');
    assert(window.__calls.some(url => url.endsWith('/api/auth/me')), 'session checked after readiness');
    marker.textContent = 'T7_BROWSER_OK';
  } catch(e) { marker.textContent = 'T7_BROWSER_FAIL: ' + e.message; }
})();
</script>"""
    run_frontend(mock, check, "T7_BROWSER_OK")
