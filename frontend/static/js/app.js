/* GOTURN! — Frontend App */
'use strict';

// ── Configuración de URL base del API ────────────────────
//
// En desarrollo (browser + Flask en localhost) se usan rutas relativas.
// En producción / Capacitor se lee window.MEDITURNO_API_URL, que se puede
// inyectar desde el archivo capacitor.config.ts o desde un script inline
// en index.html. Si no está definida, cae a rutas relativas (funciona
// cuando el frontend y el backend corren en el mismo origen).
//
// Ejemplos:
//   window.MEDITURNO_API_URL = 'https://api.tudominio.com';   // producción
//   window.MEDITURNO_API_URL = 'http://192.168.1.50:5000';    // dev móvil LAN
//   window.MEDITURNO_API_URL = '';                             // relativo (default)
//
const _API_BASE = (window.MEDITURNO_API_URL || '').replace(/\/$/, '');
let _logsEnConsola = false;

// ── API ─────────────────────────────────────────────────
const API = {
  async call(method, path, body) {
    const url  = _API_BASE + '/api' + path;
    const opts = {
      method,
      headers:     { 'Content-Type': 'application/json' },
      credentials: 'include',   // necesario para enviar cookies en Capacitor
    };
    if (body) opts.body = JSON.stringify(body);
    let res;
    try {
      res = await fetch(url, opts);
    } catch (networkErr) {
      throw new Error('Sin conexión con el servidor. Verificá tu red.');
    }
    // 401 → sesión expirada → mostrar login
    if (res.status === 401) {
      mostrarLogin();
      throw new Error('Sesión expirada. Iniciá sesión nuevamente.');
    }
    if (res.status === 403) throw new Error('No tenés permisos para esta acción.');
    let json;
    try {
      json = await res.json();
    } catch (_) {
      throw new Error('El servidor no devolvió una respuesta válida. Volvé a intentarlo.');
    }
    if (!json || typeof json !== 'object') {
      throw new Error('El servidor no devolvió una respuesta válida.');
    }
    if (!json.ok) throw new Error(json.error || 'Error desconocido');
    return json.data;
  },
  get:    (p)    => API.call('GET',    p),
  post:   (p, b) => API.call('POST',   p, b),
  put:    (p, b) => API.call('PUT',    p, b),
  delete: (p)    => API.call('DELETE', p),
};

// ── Toast ────────────────────────────────────────────────
function toast(msg, type = 'info') {
  const icons = { success: 'ti-circle-check', error: 'ti-alert-circle', info: 'ti-info-circle' };
  const t = document.createElement('div');
  t.className = `toast ${type}`;
  t.innerHTML = `<i class="ti ${icons[type]}" style="font-size:17px"></i> ${escHtml(msg)}`;
  document.getElementById('toasts').appendChild(t);
  setTimeout(() => { t.style.animation = 'toastOut .3s forwards'; setTimeout(() => t.remove(), 300); }, 3000);
}

// ── Modal ────────────────────────────────────────────────
function openModal(title, html, size) {
  document.getElementById('modal-title').textContent = title;
  document.getElementById('modal-body').innerHTML = html;
  const modalEl = document.getElementById('modal');
  modalEl.classList.toggle('modal-lg', size === 'lg');
  document.getElementById('modal-overlay').classList.add('open');
}
function closeModal() {
  document.getElementById('modal-overlay').classList.remove('open');
}
document.getElementById('modal-close').onclick = closeModal;
document.getElementById('modal-overlay').onclick = e => { if (e.target === e.currentTarget) closeModal(); };

/**
 * Modal de confirmación elegante — reemplaza confirm() nativo.
 * Uso: await confirmar({ titulo, mensaje, detalle?, btnLabel?, tipo? })
 * tipo: 'danger' (rojo, default) | 'warning' (amarillo)
 * Devuelve Promise<boolean>
 */
function confirmar({ titulo, mensaje, detalle = '', btnLabel = 'Confirmar', tipo = 'danger' } = {}) {
  return new Promise(resolve => {
    const colorMap = {
      danger:  { btn: 'btn-danger',  icon: 'ti-alert-triangle', iconColor: 'var(--c-red)'   },
      warning: { btn: 'btn-warning', icon: 'ti-alert-circle',   iconColor: 'var(--c-amber)'  },
    };
    const cfg = colorMap[tipo] || colorMap.danger;
    openModal('', `
      <div style="text-align:center;padding:8px 0 4px">
        <i class="ti ${cfg.icon}" style="font-size:36px;color:${cfg.iconColor};display:block;margin-bottom:12px"></i>
        <div style="font-size:16px;font-weight:600;margin-bottom:8px">${escHtml(titulo)}</div>
        <div style="font-size:13px;color:var(--c-muted);line-height:1.6;margin-bottom:${detalle?'8px':'0'}">${escHtml(mensaje)}</div>
        ${detalle ? `<div style="font-size:12px;color:var(--c-hint);margin-top:4px">${escHtml(detalle)}</div>` : ''}
      </div>
      <div class="form-actions" style="margin-top:20px">
        <button class="btn btn-secondary" id="conf-no">Cancelar</button>
        <button class="btn ${escHtml(cfg.btn)}" id="conf-si">${escHtml(btnLabel)}</button>
      </div>`);
    // Ocultar el header del modal (sin título propio)
    document.getElementById('modal-title').style.display = 'none';
    const cleanup = (result) => {
      document.getElementById('modal-title').style.display = '';
      closeModal();
      resolve(result);
    };
    document.getElementById('conf-si').onclick = () => cleanup(true);
    document.getElementById('conf-no').onclick = () => cleanup(false);
  });
}

// ── Agent dots ───────────────────────────────────────────
function pulse(dotId, ms = 1200) {
  const d = document.getElementById('dot-' + dotId);
  if (!d) return;
  d.classList.add('on');
  setTimeout(() => d.classList.remove('on'), ms);
}

// ── Navigation ───────────────────────────────────────────
const pages = {
  dashboard: pageDashboard,
  turnos:    pageTurnos,
  'nuevo-turno': pageNuevoTurno,
  pacientes: pagePacientes,
  medicos:   pageMedicos,
  disponibilidad: pageDisponibilidad,
  notificaciones: pageNotificaciones,
  usuarios:  pageUsuarios,
  consultorios: pageConsultorios,

  logs:      pageLogs,
  configuracion: pageConfiguracion,
};

const titles = {
  dashboard: 'Dashboard', turnos: 'Gestión de Turnos',
  'nuevo-turno': 'Nuevo Turno', pacientes: 'Pacientes',
  medicos: 'Médicos', disponibilidad: 'Disponibilidad',
  notificaciones: 'Notificaciones', usuarios: 'Usuarios',
  consultorios: 'Consultorios',

  logs:   'Logs del sistema',
  configuracion: 'Configuración del sistema',
};

function loadPage(name) {
  document.querySelectorAll('.nav-item').forEach(el => {
    el.classList.toggle('active', el.dataset.page === name);
  });
  document.getElementById('topbar-title').textContent = titles[name] || name;
  const fn = pages[name];
  if (fn) fn();
}

document.querySelectorAll('.nav-item').forEach(el => {
  el.addEventListener('click', e => { e.preventDefault(); loadPage(el.dataset.page); });
});

document.getElementById('sidebar-toggle').onclick = () => {
  document.getElementById('sidebar').classList.toggle('collapsed');
};

// Topbar date
function updateDate() {
  const d = new Date();
  document.getElementById('topbar-date').textContent = d.toLocaleDateString('es-AR', {
    weekday: 'long', year: 'numeric', month: 'long', day: 'numeric'
  });
}
updateDate();

// ── Helpers ──────────────────────────────────────────────
function fmtFecha(s) {
  if (!s) return '';
  const [y, m, d] = s.split('-');
  return `${d}/${m}/${y}`;
}
function estadoBadge(e) {
  return `<span class="badge ${escHtml(e)}">${escHtml(e.charAt(0).toUpperCase()+e.slice(1))}</span>`;
}
function hoy() { return new Date().toISOString().split('T')[0]; }

const content = () => document.getElementById('content');

// ══════════════════════════════════════════════════════════
//  DASHBOARD
// ══════════════════════════════════════════════════════════
async function pageDashboard() {
  pulse('orch');
  content().innerHTML = `
    <div class="page-header">
      <h2>Dashboard</h2>
      <p>Resumen del día — ${new Date().toLocaleDateString('es-AR',{weekday:'long',day:'numeric',month:'long'})}</p>
    </div>
    <div class="stats-grid" id="stats-grid">
      ${[...Array(5)].map(() => `<div class="stat-card"><div class="stat-label">Cargando…</div><div class="stat-value">—</div></div>`).join('')}
    </div>
    <div class="grid-2">
      <div class="card">
        <div class="card-header">
          <div class="card-title"><i class="ti ti-calendar-event" style="vertical-align:-2px;margin-right:5px"></i>Agenda de hoy</div>
          <button class="btn btn-secondary btn-sm" onclick="loadPage('nuevo-turno')"><i class="ti ti-plus"></i> Agregar</button>
        </div>
        <div class="card-body" id="agenda-hoy-list"><div style="color:var(--c-hint);font-size:13px">Cargando…</div></div>
      </div>
      <div class="card">
        <div class="card-header">
          <div class="card-title"><i class="ti ti-bell" style="vertical-align:-2px;margin-right:5px"></i>Últimas notificaciones</div>
        </div>
        <div class="card-body" id="notif-list"><div style="color:var(--c-hint);font-size:13px">Cargando…</div></div>
      </div>
    </div>`;

  try {
    pulse('orch');
    const u = window._session || {};
    const isMedico = u.rol === 'medico';
    const [stats, agenda, notifs] = await Promise.all([
      API.get('/stats'),
      API.get('/turnos/hoy'),
      isMedico ? Promise.resolve([]) : API.get('/notificaciones')
    ]);

    document.getElementById('stats-grid').innerHTML = `
      <div class="stat-card blue">
        <div class="stat-label">${isMedico?'Mis turnos hoy':'Turnos hoy'}</div>
        <div class="stat-value">${escHtml(stats.turnos_hoy)}</div>
        <div class="stat-sub">programados</div>
      </div>
      <div class="stat-card amber">
        <div class="stat-label">${isMedico?'Mis pendientes':'Pendientes'}</div>
        <div class="stat-value">${escHtml(stats.pendientes)}</div>
        <div class="stat-sub">sin confirmar</div>
      </div>
      ${!isMedico ? `
      <div class="stat-card teal">
        <div class="stat-label">Pacientes</div>
        <div class="stat-value">${escHtml(stats.total_pacientes)}</div>
        <div class="stat-sub">registrados</div>
      </div>
      <div class="stat-card purple">
        <div class="stat-label">Médicos</div>
        <div class="stat-value">${escHtml(stats.total_medicos)}</div>
        <div class="stat-sub">activos</div>
      </div>` : ''}
      <div class="stat-card red">
        <div class="stat-label">Cancelados hoy</div>
        <div class="stat-value">${escHtml(stats.cancelados_hoy)}</div>
        <div class="stat-sub">hoy</div>
      </div>`;

    const agendaEl = document.getElementById('agenda-hoy-list');
    if (!agenda.length) {
      agendaEl.innerHTML = `<div class="empty-state"><i class="ti ti-calendar-off"></i><p>Sin turnos programados para hoy</p></div>`;
    } else {
      agendaEl.innerHTML = agenda.map(t => `
        <div class="agenda-item" data-esp="${escHtml(t.especialidad||'')}">
          <div class="agenda-hora">${escHtml(t.hora)}</div>
          <div class="agenda-info">
            <div class="agenda-paciente">${escHtml(t.paciente)}</div>
            <div class="agenda-detail">Dr/a. ${escHtml(t.medico)} · ${espTag(t.especialidad)}</div>
          </div>
          ${estadoBadge(t.estado)}
          <div class="agenda-actions">
            ${t.estado === 'pendiente' ? `<button class="btn-icon" title="Confirmar" onclick="confirmarTurno(${t.id})"><i class="ti ti-check"></i></button>` : ''}
            ${t.estado !== 'cancelado' ? `<button class="btn-icon" title="Cancelar" onclick="cancelarTurno(${t.id})"><i class="ti ti-x"></i></button>` : ''}
          </div>
        </div>`).join('');
    }

    const notifEl = document.getElementById('notif-list');
    const iconMap = { confirmacion: '✅', cancelacion: '❌', recordatorio: '🔔' };
    if (!notifs.length) {
      notifEl.innerHTML = `<div class="empty-state"><i class="ti ti-bell-off"></i><p>Sin notificaciones</p></div>`;
    } else {
      notifEl.innerHTML = notifs.slice(0,6).map(n => `
        <div class="notif-item">
          <div class="notif-icon">${iconMap[n.tipo] || '📩'}</div>
          <div class="notif-text">
            <strong>${escHtml(n.paciente || 'Sistema')}</strong> — ${escHtml(n.mensaje)}
            ${n.fecha ? `<div style="font-size:11px;color:var(--c-hint)">${escHtml(fmtFecha(n.fecha))} ${escHtml(n.hora||'')}</div>` : ''}
          </div>
          <div class="notif-time">${escHtml((n.enviado_at||'').split(' ')[1]?.slice(0,5)||'')}</div>
        </div>`).join('');
    }
  } catch(e) { toast(e.message, 'error'); }
}

// ══════════════════════════════════════════════════════════
//  TURNOS
// ══════════════════════════════════════════════════════════
async function pageTurnos() {
  pulse('orch'); pulse('med');
  await cargarConsultoriosCache();
  content().innerHTML = `
    <div class="page-header">
      <h2>Gestión de Turnos</h2>
      <p>Consultá, filtrá y gestioná todos los turnos del sistema.</p>
    </div>
    <div class="filter-row" style="flex-wrap:wrap;gap:8px">
      <input type="date" class="form-input" id="f-fecha" value="${hoy()}" style="max-width:160px"/>
      <select class="form-select" id="f-estado" style="max-width:160px">
        <option value="">Todos los estados</option>
        <option value="pendiente">Pendiente</option>
        <option value="confirmado">Confirmado</option>
        <option value="cancelado">Cancelado</option>
      </select>
      <select class="form-select" id="f-especialidad" style="max-width:200px">
        <option value="">Todas las especialidades</option>
      </select>
      <select class="form-select" id="f-consultorio" style="max-width:160px">
        ${opcionesConsultorios()}
      </select>
      <button class="btn btn-secondary" onclick="cargarTurnos()"><i class="ti ti-refresh"></i> Filtrar</button>
      <button class="btn btn-secondary" onclick="exportarExcel()" title="Exportar los turnos filtrados a Excel">
        <i class="ti ti-file-spreadsheet"></i> Exportar Excel
      </button>
      <button class="btn btn-secondary" onclick="exportarPDFAgenda()" title="Exportar agenda a PDF">
        <i class="ti ti-file-type-pdf"></i> Exportar PDF
      </button>
      <button class="btn btn-primary" onclick="loadPage('nuevo-turno')" style="margin-left:auto"><i class="ti ti-plus"></i> Nuevo turno</button>
    </div>
    <div class="card">
      <div class="table-wrap">
        <table>
          <thead><tr>
            <th>Hora</th><th>Duración</th><th>Fecha</th><th>Paciente</th><th>Médico</th><th>Especialidad</th><th>Consultorio</th><th>Motivo</th><th>Notas</th><th>Estado</th><th>Acciones</th>
          </tr></thead>
          <tbody id="turnos-tbody"><tr><td colspan="9" style="text-align:center;padding:20px;color:var(--c-hint)">Cargando…</td></tr></tbody>
        </table>
      </div>
    </div>`;

  // Poblar especialidades
  try {
    const esps = await API.get('/especialidades');
    const sel = document.getElementById('f-especialidad');
    if (sel) esps.forEach(e => {
      const o = document.createElement('option'); o.value = e; o.textContent = e; sel.appendChild(o);
    });
  } catch(e) {}

  document.getElementById('f-fecha').onchange = cargarTurnos;
  document.getElementById('f-estado').onchange = cargarTurnos;
  document.getElementById('f-especialidad').onchange = cargarTurnos;
  cargarTurnos();
}

async function cargarTurnos() {
  const fecha       = document.getElementById('f-fecha')?.value || '';
  const estado      = document.getElementById('f-estado')?.value || '';
  const especialidad= document.getElementById('f-especialidad')?.value || '';
  const consultorio = document.getElementById('f-consultorio')?.value || '';
  const tbody = document.getElementById('turnos-tbody');
  if (!tbody) return;
  tbody.innerHTML = `<tr><td colspan="11" style="text-align:center;padding:20px;color:var(--c-hint)">Cargando…</td></tr>`;
  try {
    pulse('orch');
    const params = new URLSearchParams();
    if (fecha)        params.set('fecha', fecha);
    if (estado)       params.set('estado', estado);
    if (especialidad) params.set('especialidad', especialidad);
    if (consultorio)  params.set('consultorio', consultorio);
    const data = await API.get('/turnos?' + params.toString());
    if (!data.length) {
      tbody.innerHTML = `<tr><td colspan="11"><div class="empty-state"><i class="ti ti-calendar-off"></i><p>No se encontraron turnos con esos filtros</p></div></td></tr>`;
      return;
    }
    tbody.innerHTML = data.map(t => {
      const tieneNota = t.notas && t.notas.trim();
      return `
      <tr>
        <td><strong style="font-family:'DM Mono',monospace">${escHtml(t.hora)}</strong></td>
        <td><span style="font-size:11px;background:var(--c-purple-bg);color:var(--c-purple);padding:2px 7px;border-radius:20px">${escHtml(t.duracion_min||30)} min</span></td>
        <td>${escHtml(fmtFecha(t.fecha))}</td>
        <td>${escHtml(t.paciente)}<div style="font-size:11px;color:var(--c-hint)">DNI ${escHtml(t.dni)}</div></td>
        <td>Dr/a. ${escHtml(t.medico)}</td>
        <td>${espTag(t.especialidad)}</td>
        <td><span style="font-size:11px;background:var(--c-surface2);padding:2px 7px;border-radius:20px;white-space:nowrap">${escHtml(t.consultorio||'—')}</span></td>
        <td style="max-width:120px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escHtml(t.motivo||'—')}</td>
        <td style="max-width:120px">
          ${tieneNota
            ? `<span style="font-size:11px;color:var(--c-teal);cursor:pointer" onclick="modalNota(${t.id})">
                <i class="ti ti-notes" style="vertical-align:-2px"></i> Ver nota
               </span>`
            : `<span style="font-size:11px;color:var(--c-hint);cursor:pointer" onclick="modalNota(${t.id})">
                <i class="ti ti-notes" style="vertical-align:-2px"></i> Sin nota
               </span>`}
        </td>
        <td>${estadoBadge(t.estado)}</td>
        <td>
          <div style="display:flex;gap:4px">
            ${t.estado==='pendiente' ? `<button class="btn-icon" title="Confirmar" onclick="confirmarTurno(${t.id})"><i class="ti ti-check"></i></button>` : ''}
            ${t.estado!=='cancelado' ? `<button class="btn-icon" title="Cancelar" onclick="cancelarTurno(${t.id})"><i class="ti ti-x"></i></button>` : ''}
            <button class="btn-icon" title="Nota de consulta" onclick="modalNota(${t.id})"><i class="ti ti-pencil"></i></button>
          </div>
        </td>
      </tr>`;
    }).join('');
  } catch(e) { toast(e.message, 'error'); }
}

window.exportarExcel = () => {
  const fecha        = document.getElementById('f-fecha')?.value || '';
  const estado       = document.getElementById('f-estado')?.value || '';
  const especialidad = document.getElementById('f-especialidad')?.value || '';
  const consultorio  = document.getElementById('f-consultorio')?.value || '';

  const params = new URLSearchParams();
  if (fecha)        params.set('fecha', fecha);
  if (estado)       params.set('estado', estado);
  if (especialidad) params.set('especialidad', especialidad);
  if (consultorio)  params.set('consultorio', consultorio);

  // Crear un link temporal y hacer click — descarga el archivo directamente
  const url = (_API_BASE || '') + '/api/turnos/exportar?' + params.toString();
  const a   = document.createElement('a');
  a.href    = url;
  a.download = '';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  toast('Generando Excel…', 'info');
};

window.confirmarTurno = async (id) => {
  pulse('orch'); pulse('notif');
  try {
    await API.post(`/turnos/${id}/confirmar`);
    toast('Turno confirmado', 'success');
    cargarTurnos();
    if (document.getElementById('stats-grid')) pageDashboard();
  } catch(e) { toast(e.message, 'error'); }
};

window.cancelarTurno = async (id) => {
  const ok = await confirmar({
    titulo:   'Cancelar turno',
    mensaje:  '¿Confirmás que querés cancelar este turno?',
    detalle:  'El horario quedará disponible nuevamente.',
    btnLabel: 'Sí, cancelar',
  });
  if (!ok) return;
  pulse('orch'); pulse('notif');
  try {
    await API.post(`/turnos/${id}/cancelar`);
    toast('Turno cancelado', 'info');
    cargarTurnos();
    if (document.getElementById('stats-grid')) pageDashboard();
  } catch(e) { toast(e.message, 'error'); }
};

// ── Modal de nota de consulta ─────────────────────────────
window.modalNota = async (id) => {
  try {
    pulse('orch');
    const t = await API.call('GET', `/turnos/${id}`);
    const encabezado = `
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px 16px;font-size:12px;
                  background:var(--c-surface-2,#f5f5f5);padding:10px 12px;border-radius:8px;margin-bottom:14px">
        <div><span style="color:var(--c-muted)">Paciente:</span> <strong>${escHtml(t.paciente)}</strong></div>
        <div><span style="color:var(--c-muted)">Médico:</span> <strong>Dr/a. ${escHtml(t.medico)}</strong></div>
        <div><span style="color:var(--c-muted)">Fecha:</span> <strong>${escHtml(fmtFecha(t.fecha))} ${escHtml(t.hora)}</strong></div>
        <div><span style="color:var(--c-muted)">Especialidad:</span> <strong>${escHtml(t.especialidad)}</strong></div>
        ${t.motivo ? `<div style="grid-column:1/-1"><span style="color:var(--c-muted)">Motivo:</span> ${escHtml(t.motivo)}</div>` : ''}
      </div>`;
    openModal(`Nota de consulta`, encabezado + `
      <div class="form-group">
        <label class="form-label">Notas del profesional</label>
        <textarea class="form-input" id="nota-text" rows="7"
          placeholder="Diagnóstico, indicaciones, medicación, observaciones…"
          style="resize:vertical;font-size:13px;line-height:1.5">${escHtml(t.notas || '')}</textarea>
        <small style="font-size:11px;color:var(--c-hint)">Podés editar esta nota en cualquier momento después de la consulta.</small>
      </div>
      <div class="form-actions">
        <button class="btn btn-secondary" onclick="closeModal()">Cancelar</button>
        <button class="btn btn-primary" onclick="guardarNota(${id})">
          <i class="ti ti-device-floppy"></i> Guardar nota
        </button>
      </div>`);
  } catch(e) { toast(e.message, 'error'); }
};

window.guardarNota = async (id) => {
  const notas = document.getElementById('nota-text')?.value || '';
  try {
    pulse('orch');
    await API.put(`/turnos/${id}/nota`, { notas });
    toast('Nota guardada correctamente', 'success');
    closeModal();
    // Refrescar tabla si está abierta
    if (document.getElementById('turnos-tbody')) cargarTurnos();
  } catch(e) { toast(e.message, 'error'); }
};

// ══════════════════════════════════════════════════════════
//  NUEVO TURNO
// ══════════════════════════════════════════════════════════
async function pageNuevoTurno() {
  pulse('orch'); pulse('pac'); pulse('disp');
  await cargarConsultoriosCache();
  content().innerHTML = `
    <div class="page-header">
      <h2>Solicitar Nuevo Turno</h2>
      <p>Completá los datos para reservar un turno. El sistema verificará la disponibilidad automáticamente.</p>
    </div>
    <div class="grid-2" style="align-items:start">
      <div class="card">
        <div class="card-header"><div class="card-title">Datos del turno</div></div>
        <div class="card-body">
          <div class="form-group">
            <label class="form-label">Paciente *</label>
            <select class="form-select" id="nt-paciente"><option value="">Seleccioná un paciente…</option></select>
          </div>
          <div class="form-group">
            <label class="form-label">Especialidad *</label>
            <select class="form-select" id="nt-especialidad" onchange="cargarMedicosNT()">
              <option value="">Seleccioná especialidad…</option>
            </select>
          </div>
          <div class="form-group">
            <label class="form-label">Médico *</label>
            <select class="form-select" id="nt-medico" onchange="cargarHorariosNT()">
              <option value="">Primero elegí especialidad</option>
            </select>
          </div>
          <div class="form-group">
            <label class="form-label">Fecha *</label>
            <input type="date" class="form-input" id="nt-fecha" min="${hoy()}" value="${hoy()}" onchange="cargarHorariosNT()"/>
          </div>
          <div class="form-group">
            <label class="form-label">Consultorio *</label>
            <select class="form-select" id="nt-consultorio">
              ${opcionesConsultorios('Seleccioná consultorio…')}
            </select>
          </div>
          <div class="form-group">
            <label class="form-label">Duración del turno *</label>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              ${[30,45,60].map(d => `
                <label style="display:flex;align-items:center;gap:6px;cursor:pointer;
                              padding:8px 14px;border-radius:8px;border:1px solid var(--c-border2);
                              font-size:13px;transition:all .13s" class="dur-option" data-dur="${d}">
                  <input type="radio" name="nt-duracion" value="${d}" ${d===30?'checked':''}
                         style="accent-color:var(--c-blue)" onchange="actualizarDuracion(${d})"/>
                  ${d} min
                </label>`).join('')}
            </div>
            <div id="nt-hora-fin-preview" style="font-size:11px;color:var(--c-teal);margin-top:6px;display:none">
              <i class="ti ti-clock-check" style="vertical-align:-2px"></i> El turno termina a las <strong id="nt-hora-fin-val"></strong>
            </div>
          </div>
          <div class="form-group">
            <label class="form-label">Motivo de consulta</label>
            <input type="text" class="form-input" id="nt-motivo" placeholder="Ej: Control de rutina, Dolor de cabeza…"/>
          </div>
          <div class="form-actions">
            <button class="btn btn-secondary" onclick="loadPage('turnos')">Cancelar</button>
            <button class="btn btn-primary" onclick="submitNuevoTurno()"><i class="ti ti-calendar-plus"></i> Reservar turno</button>
          </div>
        </div>
      </div>
      <div class="card">
        <div class="card-header"><div class="card-title">Horarios disponibles</div></div>
        <div class="card-body">
          <div id="nt-horarios"><div class="empty-state"><i class="ti ti-clock"></i><p>Seleccioná médico y fecha para ver disponibilidad</p></div></div>
        </div>
      </div>
    </div>`;

  try {
    const [pacientes, especialidades] = await Promise.all([
      API.get('/pacientes'), API.get('/especialidades')
    ]);
    const selPac = document.getElementById('nt-paciente');
    pacientes.forEach(p => {
      const o = document.createElement('option');
      o.value = p.id; o.textContent = `${p.apellido}, ${p.nombre} — DNI ${p.dni}`;
      selPac.appendChild(o);
    });
    const selEsp = document.getElementById('nt-especialidad');
    const u = window._session || {};
    const propio = u.rol === 'medico' ? (await API.get('/medicos')).find(m => m.id === u.medico_id) : null;
    (u.rol === 'medico' ? (propio ? [propio.especialidad] : []) : especialidades).forEach(e => {
      const o = document.createElement('option');
      o.value = e; o.textContent = e;
      selEsp.appendChild(o);
    });
  } catch(e) { toast(e.message, 'error'); }
}

window.cargarMedicosNT = async () => {
  const esp = document.getElementById('nt-especialidad').value;
  const sel = document.getElementById('nt-medico');
  sel.innerHTML = '<option value="">Cargando…</option>';
  if (!esp) { sel.innerHTML = '<option value="">Primero elegí especialidad</option>'; return; }
  try {
    pulse('med');
    const u = window._session || {};
    const todos = await API.get('/medicos?especialidad=' + encodeURIComponent(esp));
    const medicos = u.rol === 'medico' ? todos.filter(m => m.id === u.medico_id) : todos;
    sel.innerHTML = '<option value="">Seleccioná un médico…</option>';
    medicos.forEach(m => {
      const o = document.createElement('option');
      o.value = m.id; o.textContent = `Dr/a. ${m.apellido}, ${m.nombre} — Mat. ${m.matricula}`;
      sel.appendChild(o);
    });
  } catch(e) { toast(e.message, 'error'); }
};

window.cargarHorariosNT = async () => {
  const mid   = document.getElementById('nt-medico').value;
  const fecha = document.getElementById('nt-fecha').value;
  const cont  = document.getElementById('nt-horarios');
  if (!mid || !fecha) return;
  cont.innerHTML = `<div style="color:var(--c-hint);font-size:13px;padding:8px">
    <i class="ti ti-loader-2" style="display:inline-block;vertical-align:-2px"></i>
    Consultando disponibilidad…</div>`;
  try {
    pulse('disp');
    const data = await API.get(`/disponibilidad?medico_id=${mid}&fecha=${fecha}`);
    window._horaSeleccionada = null;

    const hab  = data.habilitados  || [];
    const disp = data.disponibles  || [];
    const ocup = data.ocupados     || [];

    // Día sin horario laboral configurado
    if (hab.length === 0 && data.tiene_config) {
      cont.innerHTML = `<div class="empty-state">
        <i class="ti ti-moon-off"></i>
        <p>El médico no trabaja ese día según su configuración de horarios.</p>
      </div>`;
      return;
    }

    if (disp.length === 0 && hab.length > 0) {
      cont.innerHTML = `<div class="empty-state">
        <i class="ti ti-calendar-off"></i>
        <p>Todos los horarios de ese día ya están ocupados.</p>
      </div>`;
      return;
    }

    const msgConf = data.tiene_config
      ? `<span style="font-size:11px;color:var(--c-teal);margin-left:8px">
           <i class="ti ti-calendar-check" style="vertical-align:-2px"></i> Horario configurado</span>`
      : `<span style="font-size:11px;color:var(--c-amber);margin-left:8px">
           <i class="ti ti-alert-triangle" style="vertical-align:-2px"></i> Sin config — mostrando todos</span>`;

    cont.innerHTML = `
      <p style="font-size:12px;color:var(--c-muted);margin-bottom:12px">
        ${disp.length} disponibles · ${ocup.length} ocupados ${msgConf}
      </p>
      <div class="horarios-grid-full">
        ${hab.map(h => {
          const libre = disp.includes(h);
          const cls   = libre ? 'slot-btn libre' : 'slot-btn ocupado';
          return `<button class="${cls}" data-hora="${escHtml(h)}"
            ${libre ? 'onclick="selectHoraNT(this)"' : 'disabled'}
            title="${libre ? 'Disponible — clic para seleccionar' : 'Bloqueado por turno en curso'}">
            ${escHtml(h)}${!libre ? '<br><span style="font-size:9px;opacity:.7">Bloq.</span>' : ''}
          </button>`;
        }).join('')}
      </div>`;
  } catch(e) { toast(e.message, 'error'); }
};

window.selectHoraNT = (btn) => {
  document.querySelectorAll('.slot-btn.selected').forEach(b => b.classList.remove('selected'));
  btn.classList.add('selected');
  window._horaSeleccionada = btn.dataset.hora;
  actualizarPreviewHoraFin();
};

window.actualizarDuracion = (dur) => {
  window._duracionSeleccionada = dur;
  // Resaltar la opción seleccionada
  document.querySelectorAll('.dur-option').forEach(el => {
    el.style.background    = el.dataset.dur == dur ? 'var(--c-blue-bg)' : '';
    el.style.borderColor   = el.dataset.dur == dur ? 'var(--c-blue)'    : '';
    el.style.color         = el.dataset.dur == dur ? 'var(--c-blue)'    : '';
  });
  actualizarPreviewHoraFin();
};

function actualizarPreviewHoraFin() {
  const hora = window._horaSeleccionada;
  const durEl = document.querySelector('input[name="nt-duracion"]:checked');
  const dur   = durEl ? +durEl.value : 30;
  const preview = document.getElementById('nt-hora-fin-preview');
  const valEl   = document.getElementById('nt-hora-fin-val');
  if (!hora || !preview || !valEl) return;
  const [h, m] = hora.split(':').map(Number);
  const fin = h * 60 + m + dur;
  valEl.textContent = `${String(Math.floor(fin/60)).padStart(2,'0')}:${String(fin%60).padStart(2,'0')}`;
  preview.style.display = 'block';
}

window.selectHora = (btn) => {
  document.querySelectorAll('.horario-btn.selected, .slot-btn.selected').forEach(b => b.classList.remove('selected'));
  btn.classList.add('selected');
  window._horaSeleccionada = btn.dataset.hora;
};

window.submitNuevoTurno = async () => {
  const paciente_id = document.getElementById('nt-paciente').value;
  const medico_id   = document.getElementById('nt-medico').value;
  const fecha       = document.getElementById('nt-fecha').value;
  const motivo      = document.getElementById('nt-motivo').value;
  const consultorio = document.getElementById('nt-consultorio').value;
  const hora        = window._horaSeleccionada;
  const durInput    = document.querySelector('input[name="nt-duracion"]:checked');
  const duracion_min= durInput ? +durInput.value : 30;

  if (!paciente_id) { toast('Seleccioná un paciente', 'error'); return; }
  if (!medico_id)   { toast('Seleccioná un médico', 'error'); return; }
  if (!consultorio) { toast('Seleccioná un consultorio', 'error'); return; }
  if (!hora)        { toast('Seleccioná un horario disponible', 'error'); return; }

  try {
    pulse('orch'); pulse('pac'); pulse('disp'); pulse('notif');
    await API.post('/turnos', { paciente_id: +paciente_id, medico_id: +medico_id, fecha, hora, motivo, consultorio, duracion_min });
    toast('¡Turno reservado correctamente!', 'success');
    loadPage('turnos');
  } catch(e) { toast(e.message, 'error'); }
};

// ══════════════════════════════════════════════════════════
//  PACIENTES
// ══════════════════════════════════════════════════════════

// ── Validación de DNI en el cliente ──────────────────────
function validarDNIInput(val) {
  const limpio = val.replace(/\D/g, '');
  if (!limpio) return { ok: false, msg: 'El DNI es obligatorio.' };
  if (limpio.length < 7) return { ok: false, msg: `DNI muy corto (${limpio.length} dígitos, mínimo 7).` };
  if (limpio.length > 8) return { ok: false, msg: `DNI muy largo (${limpio.length} dígitos, máximo 8).` };
  return { ok: true, valor: limpio };
}

function dniInputHandler(input) {
  // Solo deja pasar dígitos mientras tipea
  input.value = input.value.replace(/\D/g, '');
  const hint = document.getElementById('dni-hint');
  if (!hint) return;
  const r = validarDNIInput(input.value);
  if (input.value.length === 0) {
    hint.textContent = ''; hint.style.color = '';
  } else if (!r.ok) {
    hint.textContent = r.msg; hint.style.color = 'var(--c-red)';
  } else {
    hint.textContent = '✓ DNI válido'; hint.style.color = 'var(--c-teal)';
  }
}

// ── Helpers de edad ───────────────────────────────────────
function calcularEdad(fechaNac) {
  if (!fechaNac) return null;
  const hoy  = new Date();
  const nac  = new Date(fechaNac + 'T00:00:00');
  let edad = hoy.getFullYear() - nac.getFullYear();
  const m = hoy.getMonth() - nac.getMonth();
  if (m < 0 || (m === 0 && hoy.getDate() < nac.getDate())) edad--;
  return edad;
}

function edadLabel(p) {
  if (p.edad !== null && p.edad !== undefined) return `${p.edad} años`;
  if (p.fecha_nacimiento) return `${calcularEdad(p.fecha_nacimiento)} años`;
  return '—';
}

// ── Formulario HTML reutilizable ──────────────────────────
async function formPacienteHTML(pac = null) {
  let obras = [];
  try { obras = await API.get('/obras_sociales'); } catch(e) {}

  const v = (campo) => pac ? (pac[campo] || '') : '';
  const hoyStr = new Date().toISOString().split('T')[0];

  return `
    <div class="form-row">
      <div class="form-group">
        <label class="form-label">Nombre *</label>
        <input class="form-input" id="fp-nombre" placeholder="Juan" value="${escHtml(v('nombre'))}"/>
      </div>
      <div class="form-group">
        <label class="form-label">Apellido *</label>
        <input class="form-input" id="fp-apellido" placeholder="García" value="${escHtml(v('apellido'))}"/>
      </div>
    </div>

    <div class="form-row">
      <div class="form-group">
        <label class="form-label">DNI * <span style="font-weight:400;color:var(--c-hint)">(7 u 8 dígitos)</span></label>
        <input class="form-input" id="fp-dni" placeholder="28441203"
               value="${escHtml(v('dni'))}" maxlength="8"
               oninput="dniInputHandler(this)"
               inputmode="numeric"/>
        <small id="dni-hint" style="font-size:11px;margin-top:3px;display:block"></small>
      </div>
      <div class="form-group">
        <label class="form-label">Fecha de nacimiento</label>
        <input class="form-input" id="fp-fnac" type="date"
               max="${escHtml(hoyStr)}" value="${escHtml(v('fecha_nacimiento'))}"/>
      </div>
    </div>

    <div class="form-row">
      <div class="form-group">
        <label class="form-label">Teléfono</label>
        <input class="form-input" id="fp-tel" placeholder="11-4521-3342" value="${escHtml(v('telefono'))}"/>
      </div>
      <div class="form-group">
        <label class="form-label">Email</label>
        <input class="form-input" id="fp-email" type="email" placeholder="juan@mail.com" value="${escHtml(v('email'))}"/>
      </div>
    </div>

    <div class="form-group">
      <label class="form-label">Dirección</label>
      <input class="form-input" id="fp-dir" placeholder="Av. Corrientes 1234, CABA" value="${escHtml(v('direccion'))}"/>
    </div>

    <div class="form-group">
      <label class="form-label">Obra social / Prepaga</label>
      <input class="form-input" id="fp-os" list="os-list"
             placeholder="OSDE, Swiss Medical, PAMI…" value="${escHtml(v('obra_social'))}"/>
      <datalist id="os-list">
        ${obras.map(o => `<option value="${escHtml(o)}">`).join('')}
      </datalist>
    </div>`;
}

function recogerFormPaciente() {
  return {
    nombre:           document.getElementById('fp-nombre')?.value.trim(),
    apellido:         document.getElementById('fp-apellido')?.value.trim(),
    dni:              document.getElementById('fp-dni')?.value.trim(),
    fecha_nacimiento: document.getElementById('fp-fnac')?.value || null,
    telefono:         document.getElementById('fp-tel')?.value.trim(),
    email:            document.getElementById('fp-email')?.value.trim(),
    direccion:        document.getElementById('fp-dir')?.value.trim(),
    obra_social:      document.getElementById('fp-os')?.value.trim(),
  };
}

// ── Página ────────────────────────────────────────────────
async function pagePacientes() {
  pulse('orch'); pulse('pac');
  await cargarConsultoriosCache();
  content().innerHTML = `
    <div class="page-header">
      <h2>Pacientes</h2>
      <p>Registros de pacientes del sistema.</p>
    </div>
    <div class="filter-row">
      <div class="search-bar">
        <i class="ti ti-search"></i>
        <input type="text" id="pac-search" placeholder="Buscar por nombre, DNI u obra social…"
               oninput="buscarPacientes(this.value)"/>
      </div>
      <select class="form-select" id="pac-consultorio" style="max-width:170px"
              onchange="filtrarPacientesPorConsultorio()">
        ${opcionesConsultorios()}
      </select>
      <button class="btn btn-primary" style="margin-left:auto" onclick="modalNuevoPaciente()">
        <i class="ti ti-user-plus"></i> Registrar paciente
      </button>
    </div>
    <div class="card">
      <div class="table-wrap">
        <table>
          <thead><tr>
            <th>Nombre</th><th>DNI</th><th>Edad</th>
            <th>Teléfono</th><th>Obra social</th><th>Consultorio</th><th>Acciones</th>
          </tr></thead>
          <tbody id="pac-tbody">
            <tr><td colspan="6" style="text-align:center;padding:20px;color:var(--c-hint)">Cargando…</td></tr>
          </tbody>
        </table>
      </div>
    </div>`;
  cargarPacientesTabla();
}

async function cargarPacientesTabla(q = '') {
  const tbody = document.getElementById('pac-tbody');
  if (!tbody) return;
  try {
    pulse('pac');
    const data = await API.get('/pacientes' + (q ? `?q=${encodeURIComponent(q)}` : ''));
    if (!data.length) {
      tbody.innerHTML = `<tr><td colspan="7"><div class="empty-state">
        <i class="ti ti-users"></i><p>No se encontraron pacientes</p>
      </div></td></tr>`;
      return;
    }
    tbody.innerHTML = data.map(p => {
      const edad = edadLabel(p);
      const os   = p.obra_social || '—';
      return `
      <tr>
        <td>
          <strong>${escHtml(p.apellido)}, ${escHtml(p.nombre)}</strong>
          ${p.direccion ? `<div style="font-size:11px;color:var(--c-hint)">${escHtml(p.direccion)}</div>` : ''}
        </td>
        <td style="font-family:'DM Mono',monospace">${escHtml(p.dni)}</td>
        <td style="font-variant-numeric:tabular-nums">
          ${escHtml(edad)}
          ${p.fecha_nacimiento ? `<div style="font-size:11px;color:var(--c-hint)">${escHtml(fmtFecha(p.fecha_nacimiento))}</div>` : ''}
        </td>
        <td>${escHtml(p.telefono || '—')}</td>
        <td>
          <span style="font-size:12px;background:var(--c-blue-bg);color:var(--c-blue);
                       padding:2px 7px;border-radius:20px;white-space:nowrap">${escHtml(os)}</span>
        </td>
        <td id="cons-pac-${p.id}" style="font-size:12px;color:var(--c-muted)">—</td>
        <td>
          <div style="display:flex;gap:4px">
            <button class="btn-icon" title="Ver ficha completa" onclick="fichaModal(${p.id})">
              <i class="ti ti-id-badge"></i>
            </button>
            <button class="btn-icon" title="Editar" onclick="modalEditarPaciente(${p.id})">
              <i class="ti ti-pencil"></i>
            </button>
            <button class="btn-icon" title="Ver turnos" data-nombre="${escHtml(p.apellido + ', ' + p.nombre)}" onclick="verTurnosPaciente(${p.id},this.dataset.nombre)">
              <i class="ti ti-calendar"></i>
            </button>
            ${['admin','recepcionista'].includes(window._session?.rol) ? `<button class="btn-icon" title="Eliminar" onclick="eliminarPaciente(${p.id})">
              <i class="ti ti-trash"></i>
            </button>` : ''}
          </div>
        </td>
      </tr>`;
    }).join('');
    // Carga el consultorio del próximo turno para cada paciente
    data.forEach(async p => {
      try {
        const turnos = await API.get(`/turnos?paciente_id=${p.id}`);
        const hoy_str = new Date().toISOString().slice(0,10);
        const futuros = turnos.filter(t => t.fecha >= hoy_str && t.estado !== 'cancelado' && t.consultorio);
        const pasados = turnos.filter(t => t.consultorio).sort((a,b) => b.fecha.localeCompare(a.fecha));
        const cons = futuros.length
          ? futuros.sort((a,b) => a.fecha.localeCompare(b.fecha))[0].consultorio
          : (pasados[0]?.consultorio || '—');
        const cell = document.getElementById(`cons-pac-${p.id}`);
        if (cell) cell.textContent = cons;
      } catch(_) {}
    });
  } catch(e) { toast(e.message, 'error'); }
}

window.buscarPacientes = (q) => cargarPacientesTabla(q);

window.filtrarPacientesPorConsultorio = async () => {
  const cons  = document.getElementById('pac-consultorio')?.value || '';
  const q     = document.getElementById('pac-search')?.value || '';
  if (!cons) { cargarPacientesTabla(q); return; }
  const tbody = document.getElementById('pac-tbody');
  if (!tbody) return;
  tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;padding:20px;color:var(--c-hint)">Filtrando…</td></tr>`;
  try {
    pulse('pac');
    const turnos = await API.get(`/turnos?consultorio=${encodeURIComponent(cons)}`);
    const idsUnicos = [...new Set(turnos.map(t => t.paciente_id))];
    if (!idsUnicos.length) {
      tbody.innerHTML = `<tr><td colspan="7"><div class="empty-state"><i class="ti ti-map-pin-off"></i><p>No hay pacientes para el consultorio ${escHtml(cons)}</p></div></td></tr>`;
      return;
    }
    const todos = await API.get('/pacientes' + (q ? `?q=${encodeURIComponent(q)}` : ''));
    const filtrados = todos.filter(p => idsUnicos.includes(p.id));
    if (!filtrados.length) {
      tbody.innerHTML = `<tr><td colspan="7"><div class="empty-state"><i class="ti ti-users"></i><p>No se encontraron pacientes</p></div></td></tr>`;
      return;
    }
    tbody.innerHTML = filtrados.map(p => {
      const edad = edadLabel(p);
      const os   = p.obra_social || '—';
      return `<tr>
        <td><strong>${escHtml(p.apellido)}, ${escHtml(p.nombre)}</strong></td>
        <td style="font-family:'DM Mono',monospace">${escHtml(p.dni)}</td>
        <td>${escHtml(edad)}</td>
        <td>${escHtml(p.telefono || '—')}</td>
        <td><span style="font-size:12px;background:var(--c-blue-bg);color:var(--c-blue);padding:2px 7px;border-radius:20px">${escHtml(os)}</span></td>
        <td style="font-size:12px;font-weight:500;color:var(--c-teal)">${escHtml(cons)}</td>
        <td><div style="display:flex;gap:4px">
          <button class="btn-icon" onclick="fichaModal(${p.id})"><i class="ti ti-id-badge"></i></button>
          <button class="btn-icon" onclick="modalEditarPaciente(${p.id})"><i class="ti ti-pencil"></i></button>
          <button class="btn-icon" data-nombre="${escHtml(p.apellido + ', ' + p.nombre)}" onclick="verTurnosPaciente(${p.id},this.dataset.nombre)"><i class="ti ti-calendar"></i></button>
          <button class="btn-icon" title="Exportar ficha PDF" onclick="exportarPDFFicha(${p.id})"><i class="ti ti-file-type-pdf"></i></button>
          ${['admin','recepcionista'].includes(window._session?.rol) ? `<button class="btn-icon" onclick="eliminarPaciente(${p.id})"><i class="ti ti-trash"></i></button>` : ''}
        </div></td>
      </tr>`;
    }).join('');
  } catch(e) { toast(e.message,'error'); }
};

// ── Modal nuevo paciente ──────────────────────────────────
window.modalNuevoPaciente = async () => {
  const html = await formPacienteHTML(null);
  openModal('Registrar Paciente', html + `
    <div class="form-actions">
      <button class="btn btn-secondary" onclick="closeModal()">Cancelar</button>
      <button class="btn btn-primary" onclick="submitNuevoPaciente()">
        <i class="ti ti-user-plus"></i> Registrar
      </button>
    </div>`);
};

window.submitNuevoPaciente = async () => {
  const data = recogerFormPaciente();
  // Validación DNI en cliente antes de enviar
  const dniCheck = validarDNIInput(data.dni || '');
  if (!dniCheck.ok) { toast(dniCheck.msg, 'error'); return; }
  try {
    pulse('pac');
    await API.post('/pacientes', data);
    toast('Paciente registrado correctamente', 'success');
    closeModal(); cargarPacientesTabla();
  } catch(e) { toast(e.message, 'error'); }
};

// ── Modal editar paciente ─────────────────────────────────
window.modalEditarPaciente = async (id) => {
  try {
    pulse('pac');
    const pac  = await API.get(`/pacientes/${id}`);
    const html = await formPacienteHTML(pac);
    openModal(`Editar — ${pac.apellido}, ${pac.nombre}`, html + `
      <div class="form-actions">
        <button class="btn btn-secondary" onclick="closeModal()">Cancelar</button>
        <button class="btn btn-primary" onclick="submitEditarPaciente(${id})">
          <i class="ti ti-device-floppy"></i> Guardar cambios
        </button>
      </div>`);
  } catch(e) { toast(e.message, 'error'); }
};

window.submitEditarPaciente = async (id) => {
  const data = recogerFormPaciente();
  const dniCheck = validarDNIInput(data.dni || '');
  if (!dniCheck.ok) { toast(dniCheck.msg, 'error'); return; }
  try {
    pulse('pac');
    await API.call('PUT', `/pacientes/${id}`, data);
    toast('Datos actualizados correctamente', 'success');
    closeModal(); cargarPacientesTabla();
  } catch(e) { toast(e.message, 'error'); }
};

// ── Ficha completa (modal solo lectura) ───────────────────
// ── Íconos y etiquetas por tipo de entrada ───────────────
const HIST_ICONOS = {
  nota:         { icon: 'ti-notes',          label: 'Nota de evolución' },
  estudio:      { icon: 'ti-microscope',     label: 'Estudio / Análisis' },
  prescripcion: { icon: 'ti-pill',           label: 'Prescripción' },
  diagnostico:  { icon: 'ti-stethoscope',   label: 'Diagnóstico' },
};

window.fichaModal = async (id) => {
  try {
    pulse('pac');
    const p = await API.get(`/pacientes/${id}`);
    const edad = edadLabel(p);

    // ── Panel: Datos del paciente ──────────────────────────
    const panelDatos = `
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px 20px;font-size:13px">
        <div><div style="font-size:11px;color:var(--c-muted);margin-bottom:2px">DNI</div>
          <strong style="font-family:'DM Mono',monospace">${escHtml(p.dni)}</strong></div>
        <div><div style="font-size:11px;color:var(--c-muted);margin-bottom:2px">Edad</div>
          <strong>${escHtml(edad)}</strong></div>
        <div><div style="font-size:11px;color:var(--c-muted);margin-bottom:2px">Fecha de nacimiento</div>
          <strong>${escHtml(p.fecha_nacimiento ? fmtFecha(p.fecha_nacimiento) : '—')}</strong></div>
        <div><div style="font-size:11px;color:var(--c-muted);margin-bottom:2px">Obra social</div>
          <strong>${escHtml(p.obra_social || '—')}</strong></div>
        <div><div style="font-size:11px;color:var(--c-muted);margin-bottom:2px">Teléfono</div>
          <strong>${escHtml(p.telefono || '—')}</strong></div>
        <div><div style="font-size:11px;color:var(--c-muted);margin-bottom:2px">Email</div>
          <strong>${escHtml(p.email || '—')}</strong></div>
        <div style="grid-column:1/-1">
          <div style="font-size:11px;color:var(--c-muted);margin-bottom:2px">Dirección</div>
          <strong>${escHtml(p.direccion || '—')}</strong></div>
        <div style="grid-column:1/-1">
          <div style="font-size:11px;color:var(--c-muted);margin-bottom:2px">Registrado el</div>
          <strong>${escHtml(fmtFecha((p.created_at||'').split(' ')[0]))}</strong></div>
      </div>
      <div class="form-actions" style="margin-top:16px">
        <button class="btn btn-secondary" onclick="closeModal()">Cerrar</button>
        <button class="btn btn-primary" onclick="closeModal();modalEditarPaciente(${p.id})">
          <i class="ti ti-pencil"></i> Editar
        </button>
      </div>`;

    // ── Armar modal con pestañas ───────────────────────────
    openModal(`${p.apellido}, ${p.nombre}`, `
      <div class="ficha-tabs">
        <button class="ficha-tab active" onclick="fichaTab('datos',this)">
          <i class="ti ti-id-badge"></i> Datos personales
        </button>
        ${p.historial_permitido ? `<button class="ficha-tab" onclick="fichaTab('historial',this)">
          <i class="ti ti-clipboard-heart"></i> Historial clínico
        </button>` : ''}
      </div>
      <div class="ficha-panel active" id="ficha-panel-datos">
        ${panelDatos}
      </div>
      <div class="ficha-panel" id="ficha-panel-historial">
        <div id="hist-loading" style="text-align:center;padding:30px;color:var(--c-hint)">
          <i class="ti ti-loader-2" style="font-size:24px;display:block;margin-bottom:8px"></i>
          Cargando historial…
        </div>
      </div>`, 'lg');

    // Guardar el id del paciente en el DOM para usarlo al cargar el historial
    document.getElementById('ficha-panel-historial').dataset.pacienteId = id;
    document.getElementById('ficha-panel-historial').dataset.pacienteNombre = `${p.apellido}, ${p.nombre}`;

  } catch(e) { toast(e.message, 'error'); }
};

// ── Cambiar pestaña en la ficha del paciente ──────────────
window.fichaTab = async (tab, btn) => {
  document.querySelectorAll('.ficha-tab').forEach(b => b.classList.remove('active'));
  document.querySelectorAll('.ficha-panel').forEach(p => p.classList.remove('active'));
  btn.classList.add('active');
  document.getElementById(`ficha-panel-${tab}`).classList.add('active');

  // Cargar historial la primera vez que se abre esa pestaña
  if (tab === 'historial') {
    const panel = document.getElementById('ficha-panel-historial');
    if (panel.dataset.cargado) return;  // ya cargado
    panel.dataset.cargado = '1';
    await cargarHistorialPanel(
      parseInt(panel.dataset.pacienteId)
    );
  }
};

// ── Renderizar panel de historial (con escritura) ─────────
async function cargarHistorialPanel(pacienteId) {
  const panel = document.getElementById('ficha-panel-historial');
  if (!panel) return;
  try {
    pulse('pac');
    const entradas = await API.get(`/pacientes/${pacienteId}/historial`);

    const btnAgregar = `
      <button class="btn btn-primary btn-sm" onclick="modalAgregarHistorial(${pacienteId})">
        <i class="ti ti-plus"></i> Agregar entrada
      </button>`;

    if (!entradas.length) {
      panel.innerHTML = `
        <div style="display:flex;justify-content:flex-end;margin-bottom:12px">${btnAgregar}</div>
        <div class="empty-state" style="padding:30px 0">
          <i class="ti ti-clipboard-heart" style="font-size:36px;display:block;margin-bottom:10px;color:var(--c-hint)"></i>
          <p>Sin entradas en el historial clínico</p>
          <p style="font-size:12px;margin-top:4px;color:var(--c-hint)">Usá el botón para registrar la primera entrada.</p>
        </div>`;
      return;
    }

    panel.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px">
        <div style="font-size:12px;color:var(--c-muted)">${entradas.length} entrada(s) registrada(s)</div>
        ${btnAgregar}
      </div>
      <div id="hist-lista">
        ${entradas.map(e => renderEntradaHistorial(e, pacienteId)).join('')}
      </div>`;
  } catch(e) {
    panel.innerHTML = `<div class="empty-state"><i class="ti ti-alert-circle"></i><p>${escHtml(e.message)}</p></div>`;
  }
}

// ── Renderizar una entrada del historial ──────────────────
function renderEntradaHistorial(e, pacienteId) {
  const tipo = e.tipo || 'nota';
  const info = HIST_ICONOS[tipo] || HIST_ICONOS.nota;
  const fecha = e.fecha ? fmtFecha(e.fecha) : '—';
  const autor = e.medico_nombre
    ? `Dr/a. ${e.medico_nombre}`
    : (e.usuario_nombre || 'Sistema');

  const contenidoHTML = e.contenido
    ? `<div class="hist-contenido">${escHtml(e.contenido)}</div>`
    : '';

  const adjuntoHTML = e.archivo_nombre
    ? `<a class="hist-adjunto" href="${escHtml((_API_BASE||''))}/api/historial/${e.id}/archivo"
          onclick="descargarAdjuntoHistorial(event, this)">
         <i class="ti ti-paperclip"></i> ${escHtml(e.archivo_nombre)}
       </a>`
    : `<span class="hist-adjunto" style="cursor:pointer;color:var(--c-muted)"
          onclick="modalSubirArchivo(${e.id},${pacienteId})">
         <i class="ti ti-upload"></i> Adjuntar archivo
       </span>`;

  return `
    <div class="hist-entry" id="hist-entry-${e.id}">
      <div class="hist-icono ${escHtml(tipo)}">
        <i class="ti ${info.icon}"></i>
      </div>
      <div class="hist-body">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:3px">
          <span class="hist-titulo">${escHtml(e.titulo)}</span>
          <span class="hist-tipo-badge ${escHtml(tipo)}">${escHtml(info.label)}</span>
          <div style="margin-left:auto;display:flex;gap:4px">
            <button class="btn-icon" title="Editar entrada"
                    onclick="modalEditarHistorial(${e.id},${pacienteId})">
              <i class="ti ti-pencil"></i>
            </button>
            <button class="btn-icon" title="Eliminar entrada"
                    onclick="eliminarHistorial(${e.id},${pacienteId})"
                    style="color:var(--c-red)">
              <i class="ti ti-trash"></i>
            </button>
          </div>
        </div>
        <div class="hist-meta">
          <span><i class="ti ti-calendar" style="vertical-align:-2px"></i> ${escHtml(fecha)}</span>
          <span><i class="ti ti-user" style="vertical-align:-2px"></i> ${escHtml(autor)}</span>
        </div>
        ${contenidoHTML}
        <div style="margin-top:6px;display:flex;gap:8px;flex-wrap:wrap;align-items:center">
          ${adjuntoHTML}
          ${e.archivo_nombre ? `
            <span class="hist-adjunto" style="cursor:pointer;color:var(--c-muted)"
                  onclick="modalSubirArchivo(${e.id},${pacienteId})">
              <i class="ti ti-refresh"></i> Reemplazar archivo
            </span>
            ${['admin','medico'].includes(window._session?.rol) ? `
              <button class="btn-icon" title="Eliminar archivo" onclick="eliminarArchivoHistorial(${e.id},${pacienteId})">
                <i class="ti ti-trash"></i>
              </button>` : ''}` : ''}
        </div>
      </div>
    </div>`;
}

// ── Helper: recarga el panel sin cerrar el modal ──────────
async function recargarHistorial(pacienteId) {
  const panel = document.getElementById('ficha-panel-historial');
  if (panel) {
    delete panel.dataset.cargado;
    await cargarHistorialPanel(pacienteId);
  }
}

// ── Formulario compartido para crear/editar ───────────────
function formHistorialHTML(datos = {}) {
  const tipos = [
    { val: 'nota',         label: 'Nota de evolución',   icon: 'ti-notes' },
    { val: 'estudio',      label: 'Estudio / Análisis',  icon: 'ti-microscope' },
    { val: 'prescripcion', label: 'Prescripción',        icon: 'ti-pill' },
    { val: 'diagnostico',  label: 'Diagnóstico',         icon: 'ti-stethoscope' },
  ];
  return `
    <div class="form-group">
      <label class="form-label">Tipo *</label>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        ${tipos.map(t => `
          <label style="display:flex;align-items:center;gap:6px;cursor:pointer;
                        padding:7px 12px;border-radius:8px;
                        border:1px solid var(--c-border2);font-size:12px;
                        transition:all .13s" class="hist-tipo-radio">
            <input type="radio" name="hist-tipo" value="${t.val}"
                   ${(datos.tipo||'nota')===t.val?'checked':''}
                   style="accent-color:var(--c-blue)"
                   onchange="document.querySelectorAll('.hist-tipo-radio').forEach(el=>{
                     el.style.background=el.querySelector('input').checked?'var(--c-blue-bg)':'';
                     el.style.borderColor=el.querySelector('input').checked?'var(--c-blue)':'';
                     el.style.color=el.querySelector('input').checked?'var(--c-blue)':'';
                   })"/>
            <i class="ti ${t.icon}"></i> ${t.label}
          </label>`).join('')}
      </div>
    </div>
    <div class="form-group">
      <label class="form-label">Fecha *</label>
      <input type="date" class="form-input" id="hist-fecha"
             value="${escHtml(datos.fecha || new Date().toISOString().slice(0,10))}"
             style="max-width:180px"/>
    </div>
    <div class="form-group">
      <label class="form-label">Título *</label>
      <input type="text" class="form-input" id="hist-titulo"
             placeholder="Ej: Hemograma completo, Diagnóstico inicial…"
             value="${escHtml(datos.titulo)}"/>
    </div>
    <div class="form-group">
      <label class="form-label">Contenido / Descripción</label>
      <textarea class="form-input" id="hist-contenido" rows="4"
                placeholder="Detalle de la entrada, observaciones, indicaciones…"
                style="resize:vertical;font-size:13px;line-height:1.5">${escHtml(datos.contenido||'')}</textarea>
    </div>`;
}

// ── Modal: agregar entrada ────────────────────────────────
window.modalAgregarHistorial = (pacienteId) => {
  openModal('Nueva entrada de historial', `
    ${formHistorialHTML()}
    <div class="form-actions">
      <button class="btn btn-secondary" onclick="closeModal()">Cancelar</button>
      <button class="btn btn-primary" onclick="guardarNuevaEntrada(${pacienteId})">
        <i class="ti ti-device-floppy"></i> Guardar entrada
      </button>
    </div>`, 'lg');
  // Resaltar el radio seleccionado por defecto
  setTimeout(() => {
    document.querySelectorAll('.hist-tipo-radio').forEach(el => {
      const inp = el.querySelector('input');
      if (inp && inp.checked) {
        el.style.background   = 'var(--c-blue-bg)';
        el.style.borderColor  = 'var(--c-blue)';
        el.style.color        = 'var(--c-blue)';
      }
    });
  }, 50);
};

window.guardarNuevaEntrada = async (pacienteId) => {
  const tipo     = document.querySelector('input[name="hist-tipo"]:checked')?.value || 'nota';
  const titulo   = document.getElementById('hist-titulo')?.value.trim() || '';
  const contenido= document.getElementById('hist-contenido')?.value.trim() || '';
  const fecha    = document.getElementById('hist-fecha')?.value || '';
  if (!titulo) { toast('El título es obligatorio.', 'error'); return; }
  try {
    pulse('pac');
    await API.post(`/pacientes/${pacienteId}/historial`, { tipo, titulo, contenido, fecha });
    toast('Entrada registrada correctamente.', 'success');
    closeModal();
    await recargarHistorial(pacienteId);
    // Reabrir ficha en pestaña historial
    setTimeout(() => {
      const panel = document.getElementById('ficha-panel-historial');
      if (panel) panel.classList.add('active');
    }, 100);
  } catch(e) { toast(e.message, 'error'); }
};

// ── Modal: editar entrada ─────────────────────────────────
window.modalEditarHistorial = async (entradaId, pacienteId) => {
  try {
    const e = await API.get(`/historial/${entradaId}`);
    openModal('Editar entrada', `
      ${formHistorialHTML(e)}
      <div class="form-actions">
        <button class="btn btn-secondary" onclick="closeModal()">Cancelar</button>
        <button class="btn btn-primary" onclick="guardarEdicionHistorial(${entradaId},${pacienteId})">
          <i class="ti ti-device-floppy"></i> Guardar cambios
        </button>
      </div>`, 'lg');
    setTimeout(() => {
      document.querySelectorAll('.hist-tipo-radio').forEach(el => {
        const inp = el.querySelector('input');
        if (inp && inp.checked) {
          el.style.background  = 'var(--c-blue-bg)';
          el.style.borderColor = 'var(--c-blue)';
          el.style.color       = 'var(--c-blue)';
        }
      });
    }, 50);
  } catch(e) { toast(e.message, 'error'); }
};

window.guardarEdicionHistorial = async (entradaId, pacienteId) => {
  const tipo     = document.querySelector('input[name="hist-tipo"]:checked')?.value || 'nota';
  const titulo   = document.getElementById('hist-titulo')?.value.trim() || '';
  const contenido= document.getElementById('hist-contenido')?.value.trim() || '';
  const fecha    = document.getElementById('hist-fecha')?.value || '';
  if (!titulo) { toast('El título es obligatorio.', 'error'); return; }
  try {
    pulse('pac');
    await API.put(`/historial/${entradaId}`, { tipo, titulo, contenido, fecha });
    toast('Entrada actualizada.', 'success');
    closeModal();
    await recargarHistorial(pacienteId);
  } catch(e) { toast(e.message, 'error'); }
};

// ── Eliminar entrada ──────────────────────────────────────
window.eliminarHistorial = async (entradaId, pacienteId) => {
  const ok = await confirmar({
    titulo:   'Eliminar nota del historial',
    mensaje:  '¿Eliminás esta entrada del historial clínico?',
    detalle:  'Esta acción no se puede deshacer.',
    btnLabel: 'Eliminar',
  });
  if (!ok) return;
  try {
    pulse('pac');
    await API.delete(`/historial/${entradaId}`);
    toast('Entrada eliminada.', 'info');
    await recargarHistorial(pacienteId);
  } catch(e) { toast(e.message, 'error'); }
};

// ── Modal: subir / reemplazar archivo ────────────────────
window.eliminarArchivoHistorial = async (entradaId, pacienteId) => {
  const ok = await confirmar({
    titulo: 'Eliminar archivo adjunto',
    mensaje: '¿Eliminar el archivo sin borrar la entrada del historial?',
    detalle: 'Esta acción no se puede deshacer.',
    btnLabel: 'Eliminar',
  });
  if (!ok) return;
  try {
    await API.delete(`/historial/${entradaId}/archivo`);
    toast('Archivo eliminado.', 'info');
    await recargarHistorial(pacienteId);
  } catch(e) { toast(e.message, 'error'); }
};

window.modalSubirArchivo = (entradaId, pacienteId) => {
  openModal('Adjuntar archivo', `
    <p style="font-size:13px;color:var(--c-muted);margin-bottom:16px">
      Formatos permitidos: <strong>PDF, JPG, PNG, WEBP</strong> · Máximo <strong>4 MB por solicitud</strong>
    </p>
    <div class="form-group">
      <label class="form-label">Seleccionar archivo</label>
      <input type="file" id="hist-archivo-input"
             accept=".pdf,.jpg,.jpeg,.png,.webp"
             class="form-input" style="padding:8px"
             onchange="previewArchivoHistorial(this)"/>
    </div>
    <div id="hist-archivo-preview" style="display:none;margin-top:8px;padding:10px;
         background:var(--c-surface2);border-radius:8px;font-size:12px">
    </div>
    <div class="form-actions">
      <button class="btn btn-secondary" onclick="closeModal()">Cancelar</button>
      <button class="btn btn-primary" id="hist-upload-btn"
              onclick="subirArchivoHistorial(${entradaId},${pacienteId})" disabled>
        <i class="ti ti-upload"></i> Subir archivo
      </button>
    </div>`);
};

window.previewArchivoHistorial = (input) => {
  const file    = input.files[0];
  const preview = document.getElementById('hist-archivo-preview');
  const btn     = document.getElementById('hist-upload-btn');
  if (!file) { preview.style.display = 'none'; btn.disabled = true; return; }
  const mb = (file.size / 1024 / 1024).toFixed(2);
  preview.style.display = '';
  preview.innerHTML = `
    <i class="ti ti-file" style="vertical-align:-2px"></i>
    <strong>${escHtml(file.name)}</strong> — ${mb} MB
    ${file.size > 4*1024*1024
      ? '<span style="color:var(--c-red);margin-left:8px">⚠ Excede el límite de 4 MB por solicitud</span>'
      : '<span style="color:var(--c-teal);margin-left:8px">✓ Tamaño OK</span>'}`;
  btn.disabled = file.size > 4*1024*1024;
};

window.descargarAdjuntoHistorial = async (event, link) => {
  event.preventDefault();
  try {
    const res = await fetch(link.href, { credentials: 'include' });
    if (res.status === 401) {
      mostrarLogin();
      throw new Error('Sesión expirada. Iniciá sesión nuevamente.');
    }
    if (res.status === 403) throw new Error('No tenés permisos para esta acción.');
    if (!res.ok) throw new Error('No se pudo descargar el archivo.');
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement('a');
    a.href = url;
    a.download = link.textContent.trim() || 'adjunto';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch(e) { toast(e.message, 'error'); }
};

window.subirArchivoHistorial = async (entradaId, pacienteId) => {
  const input = document.getElementById('hist-archivo-input');
  if (!input?.files[0]) { toast('Seleccioná un archivo.', 'error'); return; }
  const btn = document.getElementById('hist-upload-btn');
  btn.disabled = true;
  btn.innerHTML = '<i class="ti ti-loader-2"></i> Subiendo…';
  try {
    const formData = new FormData();
    formData.append('archivo', input.files[0]);
    const url = (_API_BASE || '') + `/api/historial/${entradaId}/archivo`;
    const res = await fetch(url, {
      method: 'POST', credentials: 'include', body: formData
    });
    if (res.status === 401) {
      mostrarLogin();
      throw new Error('Sesión expirada. Iniciá sesión nuevamente.');
    }
    if (res.status === 403) throw new Error('No tenés permisos para esta acción.');
    const json = await res.json();
    if (!json.ok) throw new Error(json.error || 'Error al subir el archivo.');
    toast('Archivo subido correctamente.', 'success');
    closeModal();
    await recargarHistorial(pacienteId);
  } catch(e) {
    toast(e.message, 'error');
    btn.disabled = false;
    btn.innerHTML = '<i class="ti ti-upload"></i> Subir archivo';
  }
};

window.eliminarPaciente = async (id) => {
  const ok = await confirmar({
    titulo:   'Eliminar paciente',
    mensaje:  '¿Eliminás este paciente del sistema?',
    detalle:  'Se perderán todos sus datos. Los turnos pendientes deben cancelarse primero.',
    btnLabel: 'Eliminar paciente',
  });
  if (!ok) return;
  try {
    pulse('pac');
    await API.delete(`/pacientes/${id}`);
    toast('Paciente eliminado', 'info');
    cargarPacientesTabla();
  } catch(e) { toast(e.message, 'error'); }
};

window.verTurnosPaciente = async (id, nombre) => {
  try {
    pulse('orch');
    const turnos = await API.get(`/turnos?paciente_id=${id}`);
    openModal(`Turnos — ${nombre}`,
      turnos.length
        ? turnos.map(t => `
          <div class="agenda-item" style="flex-wrap:wrap;gap:6px">
            <div class="agenda-hora">${escHtml(t.hora)}</div>
            <div class="agenda-info" style="flex:1;min-width:160px">
              <div class="agenda-paciente">${escHtml(fmtFecha(t.fecha))}</div>
              <div class="agenda-detail">Dr/a. ${escHtml(t.medico)} · ${escHtml(t.especialidad)}</div>
              ${t.motivo ? `<div class="agenda-detail">${escHtml(t.motivo)}</div>` : ''}
              ${t.notas ? `<div style="font-size:11px;color:var(--c-teal);margin-top:3px"><i class="ti ti-notes" style="vertical-align:-2px"></i> Tiene nota de consulta</div>` : ''}
            </div>
            <div style="display:flex;gap:4px;align-items:center">
              ${estadoBadge(t.estado)}
              <button class="btn-icon" title="Ver/editar nota" onclick="modalNota(${t.id})"><i class="ti ti-pencil"></i></button>
            </div>
          </div>`).join('')
        : '<div class="empty-state"><i class="ti ti-calendar-off"></i><p>Sin turnos registrados</p></div>'
    );
  } catch(e) { toast(e.message, 'error'); }
};

// ══════════════════════════════════════════════════════════
//  MÉDICOS
// ══════════════════════════════════════════════════════════
async function pageMedicos() {
  pulse('orch'); pulse('med');
  content().innerHTML = `
    <div class="page-header">
      <h2>Médicos</h2>
      <p>Profesionales registrados en el sistema.</p>
    </div>
    <div class="filter-row">
      <select class="form-select" id="med-esp-filter" style="max-width:220px" onchange="cargarMedicosTabla(this.value)">
        <option value="">Todas las especialidades</option>
      </select>
      <button class="btn btn-primary" style="margin-left:auto" onclick="modalNuevoMedico()">
        <i class="ti ti-user-plus"></i> Registrar médico
      </button>
    </div>
    <div class="card">
      <div class="table-wrap">
        <table>
          <thead><tr><th>Nombre</th><th>Especialidad</th><th>Matrícula</th><th>Email</th><th>Horarios</th><th>Acciones</th></tr></thead>
          <tbody id="med-tbody"></tbody>
        </table>
      </div>
    </div>`;

  try {
    const esps = await API.get('/especialidades');
    const sel = document.getElementById('med-esp-filter');
    esps.forEach(e => { const o = document.createElement('option'); o.value = e; o.textContent = e; sel.appendChild(o); });
  } catch(e) {}
  cargarMedicosTabla();
}

async function cargarMedicosTabla(esp='') {
  const tbody = document.getElementById('med-tbody');
  if (!tbody) return;
  try {
    pulse('med');
    const data = await API.get('/medicos' + (esp ? `?especialidad=${encodeURIComponent(esp)}` : ''));
    if (!data.length) {
      tbody.innerHTML = `<tr><td colspan="5"><div class="empty-state"><i class="ti ti-stethoscope"></i><p>No hay médicos registrados</p></div></td></tr>`;
      return;
    }
    tbody.innerHTML = data.map(m => `
      <tr>
        <td><strong>Dr/a. ${escHtml(m.apellido)}, ${escHtml(m.nombre)}</strong></td>
        <td>${espTag(m.especialidad)}</td>
        <td style="font-family:'DM Mono',monospace">${escHtml(m.matricula)}</td>
        <td>${escHtml(m.email||'—')}</td>
        <td id="confbadge-${m.id}">
          <span class="config-badge warn"><i class="ti ti-clock-exclamation"></i> Sin config</span>
        </td>
        <td>
          <div style="display:flex;gap:4px">
            <button class="btn-icon" title="Configurar horarios" data-nombre="${escHtml(m.apellido + ', ' + m.nombre)}" onclick="modalHorarios(${m.id},this.dataset.nombre)">
              <i class="ti ti-clock-edit"></i>
            </button>
            <button class="btn-icon" title="Ver disponibilidad" onclick="loadPage('disponibilidad')">
              <i class="ti ti-calendar-search"></i>
            </button>
            <button class="btn-icon" title="Eliminar" onclick="eliminarMedico(${m.id})">
              <i class="ti ti-trash"></i>
            </button>
          </div>
        </td>
      </tr>`).join('');
  // Cargar badges de config en background
  data.forEach(m => cargarConfigBadge(m.id));
  } catch(e) { toast(e.message,'error'); }
}

window.modalNuevoMedico = async () => {
  let esps = [];
  try { esps = await API.get('/especialidades'); } catch(e){}
  openModal('Registrar Médico', `
    <div class="form-row">
      <div class="form-group"><label class="form-label">Nombre *</label><input class="form-input" id="nm-nombre" placeholder="Roberto"/></div>
      <div class="form-group"><label class="form-label">Apellido *</label><input class="form-input" id="nm-apellido" placeholder="Sánchez"/></div>
    </div>
    <div class="form-group">
      <label class="form-label">Especialidad *</label>
      <input class="form-input" id="nm-especialidad" placeholder="Ej: Cardiología" list="esp-list"/>
      <datalist id="esp-list">${esps.map(e=>`<option value="${escHtml(e)}">`).join('')}<option value="Neurología"><option value="Oncología"><option value="Ginecología"><option value="Oftalmología"><option value="Psicopedagogía"><option value="Psicología"><option value="Fonoaudiología"><option value="Psiquiatría"><option value="Endocrinología"><option value="Reumatología"></datalist>
    </div>
    <div class="form-group"><label class="form-label">Matrícula *</label><input class="form-input" id="nm-matricula" placeholder="MP-12345"/></div>
    <div class="form-group"><label class="form-label">Email</label><input class="form-input" id="nm-email" type="email"/></div>
    <div class="form-actions">
      <button class="btn btn-secondary" onclick="closeModal()">Cancelar</button>
      <button class="btn btn-primary" onclick="submitNuevoMedico()"><i class="ti ti-user-plus"></i> Registrar</button>
    </div>`);
};

window.submitNuevoMedico = async () => {
  try {
    pulse('med');
    await API.post('/medicos', {
      nombre:       document.getElementById('nm-nombre').value,
      apellido:     document.getElementById('nm-apellido').value,
      especialidad: document.getElementById('nm-especialidad').value,
      matricula:    document.getElementById('nm-matricula').value,
      email:        document.getElementById('nm-email').value,
    });
    toast('Médico registrado', 'success');
    closeModal(); cargarMedicosTabla();
  } catch(e) { toast(e.message,'error'); }
};

window.eliminarMedico = async (id) => {
  const ok = await confirmar({
    titulo:   'Eliminar médico',
    mensaje:  '¿Eliminás este médico del sistema?',
    detalle:  'No se puede eliminar si tiene turnos pendientes asignados.',
    btnLabel: 'Eliminar médico',
  });
  if (!ok) return;
  try {
    pulse('med');
    await API.delete(`/medicos/${id}`);
    toast('Médico eliminado','info');
    cargarMedicosTabla();
  } catch(e) { toast(e.message,'error'); }
};

// ══════════════════════════════════════════════════════════
//  HORARIOS DE MÉDICOS
// ══════════════════════════════════════════════════════════

// TODOS_SLOTS eliminado — el médico escribe el horario libremente
const DIAS_NOMBRES = ["Lunes","Martes","Miércoles","Jueves","Viernes","Sábado","Domingo"];

// Consultorios: se cargan desde la API en lugar de estar hardcodeados
let _consultorios = [];  // cache en memoria, se actualiza al cargar cada página que los necesite

async function cargarConsultoriosCache() {
  try {
    _consultorios = await API.get('/consultorios');
  } catch(e) {
    _consultorios = [];
  }
}

function opcionesConsultorios(placeholderTexto = 'Todos los consultorios', valorVacio = '') {
  const placeholder = `<option value="${escHtml(valorVacio)}">${escHtml(placeholderTexto)}</option>`;
  return placeholder + _consultorios.map(c =>
    `<option value="${escHtml(c.nombre)}">${escHtml(c.nombre)}</option>`
  ).join('');
}

// Badge de configuración en la tabla
async function cargarConfigBadge(mid) {
  try {
    const dias = await API.get(`/medicos/${mid}/horarios`);
    const activos = dias.filter(d => d.activo).length;
    const el = document.getElementById(`confbadge-${mid}`);
    if (!el) return;
    if (activos > 0) {
      el.innerHTML = `<span class="config-badge ok">
        <i class="ti ti-check"></i> ${activos} día${activos>1?'s':''} activo${activos>1?'s':''}
      </span>`;
    } else {
      el.innerHTML = `<span class="config-badge warn">
        <i class="ti ti-clock-exclamation"></i> Sin config
      </span>`;
    }
  } catch(e) {}
}

// ── Modal editor de horarios ──────────────────────────────
window.modalHorarios = async (mid, nombre) => {
  openModal(`Horarios — Dr/a. ${nombre}`,
    `<div style="color:var(--c-hint);font-size:13px;padding:20px;text-align:center">Cargando…</div>`);
  try {
    const dias = await API.get(`/medicos/${mid}/horarios`);
    renderEditorHorarios(mid, nombre, dias);
  } catch(e) { toast(e.message, 'error'); }
};

function renderEditorHorarios(mid, nombre, dias) {
  const rowsHTML = dias.map(d => `
    <div class="dia-row ${d.activo ? 'activo' : 'cerrado'}" id="dia-row-${d.dia_semana}">
      <label class="dia-label">
        <input type="checkbox" id="dia-chk-${d.dia_semana}"
               ${d.activo ? 'checked' : ''}
               onchange="toggleDiaRow(${d.dia_semana})"/>
        <span>${escHtml(d.dia_nombre)}</span>
      </label>
      <div class="dia-slots" id="dia-slots-${d.dia_semana}" style="${d.activo ? '' : 'display:none'}">
        <label>Desde</label>
        <input type="text" class="form-input hora-input" id="dia-ini-${d.dia_semana}"
               value="${escHtml(d.hora_inicio || '08:00')}" placeholder="HH:MM" maxlength="5"
               oninput="formatearHoraInput(this)" onblur="validarHoraInput(this)"
               style="width:80px;text-align:center;font-family:'DM Mono',monospace;font-size:14px"/>
        <label>Hasta</label>
        <input type="text" class="form-input hora-input" id="dia-fin-${d.dia_semana}"
               value="${escHtml(d.hora_fin || '17:00')}" placeholder="HH:MM" maxlength="5"
               oninput="formatearHoraInput(this)" onblur="validarHoraInput(this)"
               style="width:80px;text-align:center;font-family:'DM Mono',monospace;font-size:14px"/>
      </div>
      <div class="dia-cerrado-label" id="dia-closed-${d.dia_semana}" style="${d.activo ? 'display:none' : ''}">
        No laboral
      </div>
    </div>`).join('');

  document.getElementById('modal-body').innerHTML = `
    <p style="font-size:12px;color:var(--c-muted);margin-bottom:14px">
      Definí los días y horarios en que Dr/a. ${escHtml(nombre)} atiende.
      Solo se podrán reservar turnos dentro de estos rangos.
    </p>
    <div class="horarios-editor">${rowsHTML}</div>
    <div class="form-actions">
      <button class="btn btn-secondary" onclick="closeModal()">Cancelar</button>
      <button class="btn btn-primary" onclick="guardarHorarios(${mid})">
        <i class="ti ti-device-floppy"></i> Guardar horarios
      </button>
    </div>`;

  // Valores ya seteados via value= en el input type="time"
}

window.toggleDiaRow = (dia) => {
  const chk    = document.getElementById(`dia-chk-${dia}`);
  const row    = document.getElementById(`dia-row-${dia}`);
  const slots  = document.getElementById(`dia-slots-${dia}`);
  const closed = document.getElementById(`dia-closed-${dia}`);
  if (!chk) return;
  const activo = chk.checked;
  row.className    = `dia-row ${activo ? 'activo' : 'cerrado'}`;
  slots.style.display  = activo ? '' : 'none';
  closed.style.display = activo ? 'none' : '';
};

// Auto-inserta el ":" mientras el usuario escribe (ej: "1625" → "16:25")
window.formatearHoraInput = (input) => {
  let v = input.value.replace(/[^0-9]/g, '');   // solo dígitos
  if (v.length >= 3) v = v.slice(0,2) + ':' + v.slice(2,4);
  input.value = v;
  validarHoraInput(input);
};

// Valida el formato HH:MM y pinta el borde
window.validarHoraInput = (input) => {
  const v = input.value.trim();
  const ok = /^([01]?[0-9]|2[0-3]):[0-5][0-9]$/.test(v);
  input.style.borderColor = v === '' ? '' : (ok ? 'var(--c-teal)' : 'var(--c-red)');
  input.style.outline = 'none';
  return ok;
};

window.guardarHorarios = async (mid) => {
  const dias = DIAS_NOMBRES.map((_, i) => {
    const chk = document.getElementById(`dia-chk-${i}`);
    const ini = document.getElementById(`dia-ini-${i}`);
    const fin = document.getElementById(`dia-fin-${i}`);
    return {
      dia_semana:  i,
      activo:      chk ? chk.checked : false,
      hora_inicio: ini ? ini.value : "08:00",
      hora_fin:    fin ? fin.value : "17:00",
    };
  });

  // Validar formato y rango
  for (const d of dias) {
    if (!d.activo) continue;
    const iniEl = document.getElementById(`dia-ini-${d.dia_semana}`);
    const finEl = document.getElementById(`dia-fin-${d.dia_semana}`);
    if (!validarHoraInput(iniEl) || !validarHoraInput(finEl)) {
      toast(`${DIAS_NOMBRES[d.dia_semana]}: formato de hora inválido. Usá HH:MM (ej: 08:30, 16:25).`, 'error');
      return;
    }
    const hi = d.hora_inicio.split(':').map(Number);
    const hf = d.hora_fin.split(':').map(Number);
    const mi = hi[0]*60+hi[1], mf = hf[0]*60+hf[1];
    if (mi >= mf) {
      toast(`${DIAS_NOMBRES[d.dia_semana]}: la hora de inicio debe ser anterior a la de fin.`, 'error');
      return;
    }
  }

  try {
    pulse('med'); pulse('disp');
    await API.put(`/medicos/${mid}/horarios`, { dias });
    toast('Horarios guardados correctamente', 'success');
    closeModal();
    cargarConfigBadge(mid);
  } catch(e) { toast(e.message, 'error'); }
};

// ══════════════════════════════════════════════════════════
//  DISPONIBILIDAD
// ══════════════════════════════════════════════════════════
async function pageDisponibilidad() {
  pulse('orch'); pulse('disp');
  const u   = window._session || {};
  const esMedico = u.rol === 'medico';

  content().innerHTML = `
    <div class="page-header" style="display:flex;align-items:flex-start;justify-content:space-between;flex-wrap:wrap;gap:10px">
      <div>
        <h2>Disponibilidad Médica</h2>
        <p>Consultá la agenda semanal y los horarios libres de cada profesional.</p>
      </div>
      ${esMedico ? `
        <button class="btn btn-secondary" data-nombre="${escHtml(u.nombre)}" onclick="modalHorarios(${u.medico_id},this.dataset.nombre)">
          <i class="ti ti-clock-edit"></i> Configurar mis horarios
        </button>` : ''}
    </div>
    <div class="card" style="margin-bottom:16px">
      <div class="card-body">
        <div class="form-row">
          <div class="form-group" style="margin:0">
            <label class="form-label">Médico</label>
            <select class="form-select" id="disp-medico" onchange="cargarDisponibilidad()">
              <option value="">Seleccioná un médico…</option>
            </select>
          </div>
          <div class="form-group" style="margin:0">
            <label class="form-label">Fecha específica</label>
            <input type="date" class="form-input" id="disp-fecha" value="${hoy()}"
                   onchange="actualizarSeleccionSemana(this.value);cargarHorariosDisp()"/>
          </div>
        </div>
      </div>
    </div>
    <div id="disp-semana" style="margin-bottom:16px"></div>
    <div id="disp-horarios"></div>`;

  try {
    const medicos = await API.get('/medicos');
    const sel = document.getElementById('disp-medico');
    (esMedico ? medicos.filter(m => m.id === u.medico_id) : medicos).forEach(m => {
      const o = document.createElement('option');
      o.value = m.id; o.textContent = `Dr/a. ${m.apellido}, ${m.nombre} — ${m.especialidad}`;
      sel.appendChild(o);
    });
    // Si es médico, pre-seleccionar su propio perfil y cargar de una
    if (esMedico && u.medico_id) {
      sel.value = u.medico_id;
      sel.disabled = true;
      cargarDisponibilidad();
    }
  } catch(e) { toast(e.message,'error'); }
}

window.cargarDisponibilidad = async () => {
  const mid = document.getElementById('disp-medico').value;
  if (!mid) return;
  await cargarSemanaDisp(mid);
  await cargarHorariosDisp();
};

async function cargarSemanaDisp(mid) {
  const cont = document.getElementById('disp-semana');
  try {
    pulse('disp');
    const [semana, horConf] = await Promise.all([
      API.get(`/disponibilidad/semana?medico_id=${mid}`),
      API.get(`/medicos/${mid}/horarios`),
    ]);
    const tieneConfig = horConf.some(h => h.activo);
    const dias = ['Dom','Lun','Mar','Mié','Jue','Vie','Sáb'];
    cont.innerHTML = `
      <div class="card">
        <div class="card-header">
          <div class="card-title">Vista semanal</div>
          ${tieneConfig
            ? '<span class="config-badge ok"><i class="ti ti-check"></i> Horario configurado</span>'
            : '<span class="config-badge warn"><i class="ti ti-alert-triangle"></i> Sin horario — config pendiente</span>'}
        </div>
        <div class="card-body">
          <div class="semana-grid">
            ${semana.map(d => {
              const dt = new Date(d.fecha + 'T00:00:00');
              const esHoy    = d.fecha === hoy();
              const noLaboral= tieneConfig && !d.laboral;
              const fechaActual = document.getElementById('disp-fecha')?.value || hoy();
              const esSeleccionado = d.fecha === fechaActual;
              return `<div class="semana-day ${esHoy?'today':''} ${esSeleccionado?'selected':''}"
                id="semana-day-${escHtml(d.fecha)}"
                style="cursor:pointer;${noLaboral?'opacity:.45;border-style:dashed':''}"
                data-fecha="${escHtml(d.fecha)}" onclick="seleccionarDiaSemana(this.dataset.fecha)"
                title="${noLaboral?'Día no laboral':''}">
                <div class="day-name">${dias[dt.getDay()]}</div>
                <div class="day-num">${dt.getDate()}</div>
                <div class="day-slots" style="color:${noLaboral?'var(--c-hint)':''}">
                  ${escHtml(noLaboral ? 'Cerrado' : d.libres+' libres')}
                </div>
              </div>`;
            }).join('')}
          </div>
        </div>
      </div>`;
  } catch(e) { toast(e.message,'error'); }
}

// Mueve la clase 'selected' a la card del día elegido sin re-renderizar la semana
function actualizarSeleccionSemana(fecha) {
  document.querySelectorAll('.semana-day').forEach(el => el.classList.remove('selected'));
  const target = document.getElementById(`semana-day-${fecha}`);
  if (target) target.classList.add('selected');
}

// Llamado al hacer click en una card o al cambiar el input de fecha manualmente
window.seleccionarDiaSemana = (fecha) => {
  document.getElementById('disp-fecha').value = fecha;
  actualizarSeleccionSemana(fecha);
  cargarHorariosDisp();
};

window.cargarHorariosDisp = async () => {
  const mid   = document.getElementById('disp-medico').value;
  const fecha = document.getElementById('disp-fecha').value;
  const cont  = document.getElementById('disp-horarios');
  if (!mid) return;
  try {
    pulse('disp');
    const data = await API.get(`/disponibilidad?medico_id=${mid}&fecha=${fecha}`);
    const hab  = data.habilitados  || [];
    const disp = data.disponibles  || [];
    const ocup = data.ocupados     || [];

    const confMsg = data.tiene_config
      ? `<span class="config-badge ok" style="margin-left:8px">
           <i class="ti ti-check"></i> Horario configurado</span>`
      : `<span class="config-badge warn" style="margin-left:8px">
           <i class="ti ti-alert-triangle"></i> Sin config</span>`;

    if (hab.length === 0 && data.tiene_config) {
      cont.innerHTML = `<div class="card"><div class="card-body">
        <div class="empty-state">
          <i class="ti ti-moon-off"></i>
          <p>El médico no trabaja ese día según su configuración.</p>
          <button class="btn btn-secondary btn-sm" style="margin-top:10px"
            onclick="modalHorarios(${mid},'')">
            <i class="ti ti-clock-edit"></i> Editar horarios
          </button>
        </div>
      </div></div>`;
      return;
    }

    cont.innerHTML = `
      <div class="card">
        <div class="card-header">
          <div class="card-title">Horarios — ${escHtml(fmtFecha(fecha))}</div>
          <div style="display:flex;align-items:center;gap:6px;font-size:12px;color:var(--c-muted)">
            ${disp.length} libres · ${ocup.length} ocupados ${confMsg}
          </div>
        </div>
        <div class="card-body">
          <div class="horarios-grid-full">
            ${hab.map(h => {
              const libre = disp.includes(h);
              return `<div class="slot-btn ${libre?'libre':'ocupado'}" style="cursor:default">
                ${escHtml(h)}<br><span style="font-size:10px;color:${escHtml(libre?'var(--c-teal)':'var(--c-red)')}">
                  ${libre?'Libre':'Ocup.'}
                </span>
              </div>`;
            }).join('')}
          </div>
        </div>
      </div>`;
  } catch(e) { toast(e.message,'error'); }
};

// ══════════════════════════════════════════════════════════
//  NOTIFICACIONES
// ══════════════════════════════════════════════════════════
async function pageNotificaciones() {
  pulse('notif');
  content().innerHTML = `
    <div class="page-header">
      <h2>Notificaciones</h2>
      <p>Historial de todas las notificaciones enviadas por el sistema.</p>
    </div>
    <div class="card">
      <div class="table-wrap">
        <table>
          <thead><tr><th>Tipo</th><th>Paciente</th><th>Turno</th><th>Mensaje</th><th>Enviado</th></tr></thead>
          <tbody id="notif-tbody"><tr><td colspan="5" style="text-align:center;padding:20px;color:var(--c-hint)">Cargando…</td></tr></tbody>
        </table>
      </div>
    </div>`;
  try {
    const data = await API.get('/notificaciones');
    const iconMap = { confirmacion: '✅', cancelacion: '❌', recordatorio: '🔔' };
    const tbody = document.getElementById('notif-tbody');
    if (!data.length) {
      tbody.innerHTML = `<tr><td colspan="5"><div class="empty-state"><i class="ti ti-bell-off"></i><p>Sin notificaciones registradas</p></div></td></tr>`;
      return;
    }
    tbody.innerHTML = data.map(n => `
      <tr>
        <td>${escHtml(iconMap[n.tipo]||'📩')} ${escHtml(n.tipo)}</td>
        <td>${escHtml(n.paciente||'—')}</td>
        <td style="font-size:12px;color:var(--c-muted)">${n.fecha?`${escHtml(fmtFecha(n.fecha))} ${escHtml(n.hora||'')}`:'—'}</td>
        <td>${escHtml(n.mensaje)}</td>
        <td style="font-size:12px;color:var(--c-hint);font-family:'DM Mono',monospace">${escHtml((n.enviado_at||'').replace('T',' ').slice(0,16))}</td>
      </tr>`).join('');
  } catch(e) { toast(e.message,'error'); }
}

// ── Boot ─────────────────────────────────────────────────

// ── Dark Mode ────────────────────────────────────────────
(function initDarkMode() {
  const saved = localStorage.getItem('mediturno-theme') || 'light';
  applyTheme(saved);
})();

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme === 'dark' ? 'dark' : '');
  const icon = document.getElementById('dark-icon');
  if (icon) icon.className = theme === 'dark' ? 'ti ti-sun' : 'ti ti-moon';
  localStorage.setItem('mediturno-theme', theme);
}

document.getElementById('dark-toggle').addEventListener('click', () => {
  const current = localStorage.getItem('mediturno-theme') || 'light';
  applyTheme(current === 'dark' ? 'light' : 'dark');
});

// ── Specialty Tag Helper ──────────────────────────────────
function espTag(esp) {
  if (!esp) return '';
  const cls = 'esp-' + esp.replace(/\s+/g, '-');
  return `<span class="esp-tag ${escHtml(cls)}">${escHtml(esp)}</span>`;
}

// ── Global Search ─────────────────────────────────────────
const gsearchOverlay = document.getElementById('gsearch-overlay');
const gsearchInput   = document.getElementById('gsearch-input');
const gsearchResults = document.getElementById('gsearch-results');

function openGSearch() {
  gsearchOverlay.classList.add('open');
  gsearchInput.value = '';
  gsearchResults.innerHTML = '<div class="gsearch-empty">Escribí al menos 2 caracteres para buscar</div>';
  setTimeout(() => gsearchInput.focus(), 50);
}

function closeGSearch() {
  gsearchOverlay.classList.remove('open');
}

document.getElementById('gsearch-trigger').addEventListener('click', openGSearch);
gsearchOverlay.addEventListener('click', e => { if (e.target === gsearchOverlay) closeGSearch(); });

document.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key === 'k') { e.preventDefault(); openGSearch(); }
  if (e.key === 'Escape' && gsearchOverlay.classList.contains('open')) closeGSearch();
});

let gsearchTimer = null;
gsearchInput.addEventListener('input', () => {
  clearTimeout(gsearchTimer);
  const q = gsearchInput.value.trim();
  if (q.length < 2) {
    gsearchResults.innerHTML = '<div class="gsearch-empty">Escribí al menos 2 caracteres para buscar</div>';
    return;
  }
  gsearchResults.innerHTML = '<div class="gsearch-empty" style="padding:16px"><i class="ti ti-loader" style="animation:spin 1s linear infinite;display:inline-block"></i> Buscando…</div>';
  gsearchTimer = setTimeout(() => runGSearch(q), 220);
});

async function runGSearch(q) {
  try {
    const cons  = document.getElementById('gs-consultorio')?.value || '';
    const extra = cons ? `&consultorio=${encodeURIComponent(cons)}` : '';
    const data  = await API.get(`/buscar?q=${encodeURIComponent(q)}${extra}`);
    renderGSearchResults(data, q);
  } catch(e) {
    gsearchResults.innerHTML = `<div class="gsearch-empty">Error: ${escHtml(e.message)}</div>`;
  }
}

function highlight(text, q) {
  if (!text || !q) return escHtml(text);
  const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return String(text).split(new RegExp(`(${escaped})`, 'gi')).map((part, i) =>
    i % 2 ? `<mark style="background:rgba(79,142,247,.25);color:inherit;border-radius:2px">${escHtml(part)}</mark>`
          : escHtml(part)).join('');
}

function renderGSearchResults(data, q) {
  const { pacientes, turnos } = data;
  if (!pacientes.length && !turnos.length) {
    gsearchResults.innerHTML = `<div class="gsearch-empty">Sin resultados para "<strong>${escHtml(q)}</strong>"</div>`;
    return;
  }
  let html = '';

  if (pacientes.length) {
    html += `<div class="gsearch-section-label"><i class="ti ti-users" style="vertical-align:-2px;margin-right:4px"></i>Pacientes</div>`;
    html += pacientes.map(p => `
      <div class="gsearch-item" onclick="gSearchSelectPaciente(${p.id})">
        <div class="gsearch-item-icon pac"><i class="ti ti-user"></i></div>
        <div class="gsearch-item-body">
          <div class="gsearch-item-title">${highlight(p.apellido + ', ' + p.nombre, q)}</div>
          <div class="gsearch-item-sub">
            DNI ${highlight(p.dni, q)}
            ${p.obra_social ? ` · ${escHtml(p.obra_social)}` : ''}
            ${p.telefono ? ` · ${escHtml(p.telefono)}` : ''}
          </div>
        </div>
        <i class="ti ti-chevron-right" style="color:var(--c-hint);font-size:14px;margin-top:6px"></i>
      </div>`).join('');
  }

  if (turnos.length) {
    html += `<div class="gsearch-section-label" style="margin-top:6px"><i class="ti ti-calendar" style="vertical-align:-2px;margin-right:4px"></i>Turnos</div>`;
    html += turnos.map(t => {
      const hasNota = t.notas && t.notas.trim();
      const notaPreview = hasNota
        ? `<span style="color:var(--c-teal);font-size:10px"><i class="ti ti-notes" style="vertical-align:-2px"></i> ${highlight(t.notas.slice(0,60) + (t.notas.length > 60 ? '…' : ''), q)}</span>`
        : '';
      return `
      <div class="gsearch-item" onclick="gSearchSelectTurno(${t.id})">
        <div class="gsearch-item-icon turno"><i class="ti ti-calendar-event"></i></div>
        <div class="gsearch-item-body">
          <div class="gsearch-item-title">${highlight(t.paciente, q)} ${estadoBadge(t.estado)}</div>
          <div class="gsearch-item-sub">
            ${escHtml(fmtFecha(t.fecha))} ${escHtml(t.hora)} · Dr/a. ${escHtml(t.medico)} · ${espTag(t.especialidad)}
            ${t.consultorio ? ` · <span style="font-size:10px;background:var(--c-surface2);padding:1px 6px;border-radius:10px">${escHtml(t.consultorio)}</span>` : ''}
            ${t.motivo ? ` · ${highlight(t.motivo, q)}` : ''}
          </div>
          ${notaPreview ? `<div class="gsearch-item-sub" style="margin-top:2px">${notaPreview}</div>` : ''}
        </div>
        <i class="ti ti-chevron-right" style="color:var(--c-hint);font-size:14px;margin-top:6px"></i>
      </div>`;
    }).join('');
  }

  gsearchResults.innerHTML = html;
}

window.gSearchSelectPaciente = (id, nombre) => {
  closeGSearch();
  loadPage('pacientes');
  // After page loads, open ficha
  setTimeout(() => fichaModal(id), 300);
};

window.gSearchSelectTurno = (id) => {
  closeGSearch();
  loadPage('turnos');
  setTimeout(() => modalNota(id), 300);
};

// Spin animation for loader
const style = document.createElement('style');
style.textContent = '@keyframes spin { to { transform: rotate(360deg); } }';
document.head.appendChild(style);


/* ══════════════════════════════════════════════
   AUTH MODULE
══════════════════════════════════════════════ */

// ── Estado global de sesión ───────────────────
window._session = null;  // { id, username, rol, nombre, medico_id }

const ROL_LABELS = {
  admin:          'Admin',
  recepcionista:  'Recepción',
  medico:         'Médico',
};
const ROL_COLORS = {
  admin:          '#534AB7',
  recepcionista:  '#0F6E56',
  medico:         '#185FA5',
};

// ── Login / Logout ────────────────────────────
function resetLoginPasswordVisibility() {
  const input = document.getElementById('li-pass');
  const icon  = document.getElementById('li-pass-toggle-icon');
  const btn   = document.getElementById('li-pass-toggle');
  if (!input) return;
  input.type = 'password';
  if (icon) icon.className = 'ti ti-eye';
  if (btn) {
    btn.setAttribute('aria-label', 'Mostrar contraseña');
    btn.title = 'Mostrar contraseña';
  }
}

window.toggleLoginPassword = () => {
  const input = document.getElementById('li-pass');
  const icon  = document.getElementById('li-pass-toggle-icon');
  const btn   = document.getElementById('li-pass-toggle');
  if (!input || !icon) return;

  const visible = input.type === 'text';
  input.type = visible ? 'password' : 'text';
  icon.className = visible ? 'ti ti-eye' : 'ti ti-eye-off';
  if (btn) {
    btn.setAttribute('aria-label', visible ? 'Mostrar contraseña' : 'Ocultar contraseña');
    btn.title = visible ? 'Mostrar contraseña' : 'Ocultar contraseña';
  }
};

// ── Countdown de bloqueo ─────────────────────────────
let _lockoutInterval = null;

function iniciarCountdownBloqueo(segundos, errEl, btn) {
  clearInterval(_lockoutInterval);
  let restantes = segundos;

  const actualizar = () => {
    const m = Math.floor(restantes / 60);
    const s = restantes % 60;
    const tiempo = m > 0
      ? `${m}:${String(s).padStart(2,'0')} minutos`
      : `${s} segundos`;
    errEl.innerHTML = `
      <div style="display:flex;align-items:center;gap:8px">
        <i class="ti ti-lock" style="font-size:18px;flex-shrink:0"></i>
        <div>
          <strong>Cuenta bloqueada temporalmente</strong><br>
          <span style="font-size:12px">Demasiados intentos fallidos. Podés intentar de nuevo en <strong>${tiempo}</strong>.</span>
        </div>
      </div>`;
    errEl.style.borderLeft = '3px solid var(--c-red)';
    errEl.style.display    = 'block';
    btn.disabled = true;
    btn.innerHTML = `<i class="ti ti-lock"></i> Bloqueado (${tiempo})`;
    if (restantes <= 0) {
      clearInterval(_lockoutInterval);
      _lockoutInterval = null;
      errEl.style.display = 'none';
      btn.disabled  = false;
      btn.innerHTML = '<i class="ti ti-login"></i> Ingresar';
      document.getElementById('li-user').focus();
    }
    restantes--;
  };

  actualizar();
  _lockoutInterval = setInterval(actualizar, 1000);
}

window.doLogin = async () => {
  const btn  = document.getElementById('li-btn');
  const errEl= document.getElementById('login-error');
  const user = document.getElementById('li-user').value.trim();
  const pass = document.getElementById('li-pass').value;

  errEl.style.display    = 'none';
  errEl.style.borderLeft = '';

  if (!user || !pass) {
    errEl.textContent   = 'Ingresá usuario y contraseña.';
    errEl.style.display = 'block';
    return;
  }

  btn.disabled = true;
  btn.innerHTML = '<i class="ti ti-loader-2"></i> Verificando…';

  try {
    const url  = (_API_BASE || '') + '/api/auth/login';
    const res  = await fetch(url, {
      method:      'POST',
      headers:     { 'Content-Type': 'application/json' },
      credentials: 'include',
      body:        JSON.stringify({ username: user, password: pass }),
    });
    const json = await res.json();

    if (json.ok) {
      // Login exitoso
      clearInterval(_lockoutInterval);
      errEl.style.display = 'none';
      applySession(json.data);
      document.getElementById('login-screen').style.display = 'none';
      await chequearOnboarding(json.data);
      return;
    }

    // ── Error: cuenta bloqueada ──────────────────────────
    if (json.bloqueado && json.segundos_bloqueo) {
      iniciarCountdownBloqueo(json.segundos_bloqueo, errEl, btn);
      return;
    }

    // ── Error: contraseña incorrecta con intentos restantes ──
    const restantes = json.intentos_restantes;
    if (typeof restantes === 'number') {
      if (restantes === 1) {
        errEl.innerHTML = `
          <div style="display:flex;align-items:center;gap:8px">
            <i class="ti ti-alert-triangle" style="font-size:18px;color:var(--c-red);flex-shrink:0"></i>
            <div>
              <strong>Contraseña incorrecta</strong><br>
              <span style="font-size:12px;color:var(--c-red)">⚠️ Te queda <strong>1 intento</strong>. El siguiente bloquea la cuenta por 15 minutos.</span>
            </div>
          </div>`;
      } else {
        errEl.innerHTML = `
          <div style="display:flex;align-items:center;gap:8px">
            <i class="ti ti-lock-open" style="font-size:18px;flex-shrink:0"></i>
            <div>
              Contraseña incorrecta.<br>
              <span style="font-size:12px">Te quedan <strong>${restantes} intento(s)</strong> antes del bloqueo.</span>
            </div>
          </div>`;
      }
    } else {
      errEl.textContent = json.error || 'Error de autenticación.';
    }
    errEl.style.display = 'block';

  } catch(e) {
    errEl.textContent   = 'No se pudo conectar al servidor.';
    errEl.style.display = 'block';
  } finally {
    // Solo rehabilitar el botón si NO estamos en modo countdown
    if (!_lockoutInterval) {
      btn.disabled  = false;
      btn.innerHTML = '<i class="ti ti-login"></i> Ingresar';
    }
  }
};

window.doLogout = async () => {
  try { await API.post('/auth/logout'); } catch(e) {}
  window._session = null;
  document.getElementById('login-screen').style.display = 'flex';
  document.getElementById('user-chip').style.display  = 'none';
  document.getElementById('li-pass').value = '';
  resetLoginPasswordVisibility();
  document.getElementById('login-error').style.display = 'none';
  closeUserDropdown();
};

// ── Aplicar sesión a la UI ────────────────────
function applySession(u) {
  window._session = u;

  // Topbar chip
  const chip = document.getElementById('user-chip');
  chip.style.display = 'flex';
  const initials = (u.nombre || u.username).split(' ').map(w=>w[0]).join('').slice(0,2).toUpperCase();
  const av = document.getElementById('user-avatar');
  av.textContent = initials;
  av.style.background = ROL_COLORS[u.rol] || '#666';
  document.getElementById('user-chip-nombre').textContent = u.nombre || u.username;
  const badge = document.getElementById('user-role-badge');
  badge.textContent  = ROL_LABELS[u.rol] || u.rol;
  badge.className    = `user-role-badge role-${u.rol}`;
  document.getElementById('ud-username').textContent = '@' + u.username;
  document.getElementById('ud-rol').textContent      = ROL_LABELS[u.rol] || u.rol;

  // Sidebar nav — mostrar/ocultar por rol
  document.querySelectorAll('.nav-item[data-roles]').forEach(el => {
    const roles = el.dataset.roles.split(',');
    el.classList.toggle('hidden-role', !roles.includes(u.rol));
  });

  // Nuevo turno disponible para los tres roles autorizados
  const btnNT = document.getElementById('btn-nuevo-turno');
  if (btnNT) btnNT.style.display = ['admin','recepcionista','medico'].includes(u.rol) ? '' : 'none';

  // Sidebar footer info
  const footerEl = document.getElementById('sidebar-footer-user');
  if (footerEl) {
    footerEl.textContent = u.nombre || u.username;
  }
}

// ── User dropdown ─────────────────────────────
window.toggleUserDropdown = () => {
  document.getElementById('user-dropdown').classList.toggle('open');
};
function closeUserDropdown() {
  const dd = document.getElementById('user-dropdown');
  if (dd) dd.classList.remove('open');
}
document.addEventListener('click', e => {
  if (!e.target.closest('#user-chip')) closeUserDropdown();
});

// ── Cambiar contraseña ────────────────────────
window.modalCambiarPassword = () => {
  closeUserDropdown();
  openModal('Cambiar contraseña', `
    <div class="form-group">
      <label class="form-label">Contraseña actual</label>
      <input class="form-input" id="cp-actual" type="password" placeholder="••••••••"/>
    </div>
    <div class="form-group">
      <label class="form-label">Nueva contraseña</label>
      <input class="form-input" id="cp-nueva" type="password" placeholder="Mínimo 6 caracteres"/>
    </div>
    <div class="form-group">
      <label class="form-label">Repetir nueva contraseña</label>
      <input class="form-input" id="cp-rep" type="password" placeholder="Repetí la contraseña"/>
    </div>
    <div class="form-actions">
      <button class="btn btn-secondary" onclick="closeModal()">Cancelar</button>
      <button class="btn btn-primary" onclick="submitCambiarPassword()">
        <i class="ti ti-lock-check"></i> Cambiar
      </button>
    </div>`);
};

window.submitCambiarPassword = async () => {
  const actual = document.getElementById('cp-actual').value;
  const nueva  = document.getElementById('cp-nueva').value;
  const rep    = document.getElementById('cp-rep').value;
  if (nueva !== rep) { toast('Las contraseñas nuevas no coinciden.','error'); return; }
  try {
    await API.call('PUT','/auth/cambiar-password',{ actual, nuevo: nueva });
    toast('Contraseña actualizada', 'success');
    closeModal();
  } catch(e) { toast(e.message,'error'); }
};

// ── Guardia: verifica sesión al cargar y en cada llamada a la API ─────
API._origCall = API.call;
API.call = async (method, path, body) => {
  // No interceptar rutas de auth
  if (path.startsWith('/auth/')) return API._origCall(method, path, body);
  try {
    return await API._origCall(method, path, body);
  } catch(e) {
    if (e.message && (e.message.includes('autenticado') || e.message.includes('401'))) {
      window._session = null;
      document.getElementById('login-screen').style.display = 'flex';
    }
    throw e;
  }
};

// ── Página usuarios (solo admin) ──────────────
async function pageUsuarios() {
  if (!window._session || window._session.rol !== 'admin') {
    content().innerHTML = `<div class="empty-state" style="margin-top:60px">
      <i class="ti ti-shield-x"></i><p>Sin acceso a esta sección.</p></div>`;
    return;
  }
  pulse('orch');
  content().innerHTML = `
    <div class="page-header">
      <h2>Usuarios del sistema</h2>
      <p>Gestioná los accesos de admin, recepcionistas y médicos.</p>
    </div>
    <div class="filter-row">
      <button class="btn btn-primary" style="margin-left:auto" onclick="modalNuevoUsuario()">
        <i class="ti ti-user-plus"></i> Nuevo usuario
      </button>
    </div>

    <!-- Panel de códigos de recuperación activos -->
    <div class="card" id="tokens-panel" style="margin-bottom:16px;display:none">
      <div class="card-header" style="background:var(--c-amber-bg);border-bottom:1px solid var(--c-amber-bdr)">
        <div style="display:flex;align-items:center;gap:8px">
          <i class="ti ti-key" style="color:var(--c-amber);font-size:18px"></i>
          <span class="card-title" style="color:var(--c-amber)">Códigos de recuperación activos</span>
        </div>
        <button class="btn btn-sm btn-secondary" onclick="cargarTokens()">
          <i class="ti ti-refresh"></i> Actualizar
        </button>
      </div>
      <div class="card-body" id="tokens-body"></div>
    </div>

    <div class="card">
      <div class="table-wrap">
        <table>
          <thead><tr>
            <th>Usuario</th><th>Nombre</th><th>Rol</th>
            <th>Médico vinculado</th><th>Estado</th><th>Acciones</th>
          </tr></thead>
          <tbody id="usr-tbody">
            <tr><td colspan="6" style="text-align:center;padding:20px;color:var(--c-hint)">Cargando…</td></tr>
          </tbody>
        </table>
      </div>
    </div>`;
  cargarUsuarios();
  cargarTokens();
}

async function cargarTokens() {
  try {
    const tokens = await API.get('/auth/tokens-activos');
    const panel  = document.getElementById('tokens-panel');
    const body   = document.getElementById('tokens-body');
    if (!panel || !body) return;

    if (!tokens.length) {
      panel.style.display = 'none';
      clearTimeout(window._tokensTimer);
      return;
    }

    panel.style.display = '';
    body.innerHTML = tokens.map(t => {
      const expira   = new Date(t.expira_en);
      const minLeft  = Math.max(0, Math.round((expira - new Date()) / 60000));
      const ROL_LABEL = { admin: 'Administrador', recepcionista: 'Recepcionista', medico: 'Médico' };
      return `
        <div style="display:flex;align-items:center;gap:16px;padding:12px 0;
                    border-bottom:1px solid var(--c-border);flex-wrap:wrap">
          <div style="flex:1;min-width:160px">
            <div style="font-size:13px;font-weight:500">
              <i class="ti ti-user" style="vertical-align:-2px;color:var(--c-muted)"></i>
              @${escHtml(t.username)} — ${escHtml(t.nombre)}
            </div>
            <div style="font-size:11px;color:var(--c-muted);margin-top:2px">
              ${escHtml(ROL_LABEL[t.rol] || t.rol)}
            </div>
          </div>
          <div style="text-align:center">
            <div style="font-size:10px;color:var(--c-muted);margin-bottom:4px;text-transform:uppercase;letter-spacing:.05em">Código a comunicar</div>
            <div style="font-size:28px;font-weight:700;font-family:'DM Mono',monospace;
                        letter-spacing:8px;color:var(--c-amber);
                        background:var(--c-amber-bg);padding:8px 20px;border-radius:10px;
                        border:1px solid var(--c-amber-bdr)">${escHtml(t.token)}</div>
          </div>
          <div style="font-size:12px;color:var(--c-hint);min-width:100px;text-align:right">
            <i class="ti ti-clock" style="vertical-align:-2px"></i>
            Expira en ${minLeft} min
          </div>
        </div>`;
    }).join('');

    // Auto-refrescar cada 30s mientras hay tokens activos
    clearTimeout(window._tokensTimer);
    window._tokensTimer = setTimeout(cargarTokens, 30000);
  } catch(e) {
    // Sin acceso o sin tokens — ocultar el panel silenciosamente
    const panel = document.getElementById('tokens-panel');
    if (panel) panel.style.display = 'none';
  }
}

async function cargarUsuarios() {
  const tbody = document.getElementById('usr-tbody');
  if (!tbody) return;
  try {
    const data = await API.get('/usuarios');
    const meEl = window._session;
    tbody.innerHTML = data.map(u => {
      const esYo   = u.id === meEl.id;
      const rolCls = `role-pill role-${u.rol}`;
      const estBadge = u.activo
        ? `<span class="badge confirmado">Activo</span>`
        : `<span class="badge cancelado">Inactivo</span>`;
      return `<tr>
        <td><code style="font-size:12px">@${escHtml(u.username)}</code> ${esYo ? '<span style="font-size:11px;color:var(--c-blue)">(vos)</span>' : ''}</td>
        <td>${escHtml(u.nombre)}</td>
        <td><span class="${escHtml(rolCls)}">${escHtml(ROL_LABELS[u.rol]||u.rol)}</span></td>
        <td>${u.medico_nombre ? `Dr/a. ${escHtml(u.medico_nombre)}<div style="font-size:11px;color:var(--c-hint)">${escHtml(u.especialidad||'')}</div>` : '—'}</td>
        <td>${estBadge}</td>
        <td>
          <div style="display:flex;gap:4px">
            ${!esYo ? `
              <button class="btn-icon" title="${u.activo?'Desactivar':'Activar'}"
                onclick="toggleUsuario(${u.id})">
                <i class="ti ti-${u.activo?'user-off':'user-check'}"></i>
              </button>
              <button class="btn-icon" title="Resetear contraseña"
                data-nombre="${escHtml(u.username)}" onclick="modalResetPassword(${u.id},this.dataset.nombre)">
                <i class="ti ti-key"></i>
              </button>
              <button class="btn-icon" title="Eliminar" data-nombre="${escHtml(u.username)}" onclick="eliminarUsuario(${u.id},this.dataset.nombre)">
                <i class="ti ti-trash"></i>
              </button>` : '—'}
          </div>
        </td>
      </tr>`;
    }).join('');
  } catch(e) { toast(e.message,'error'); }
}

window.toggleUsuario = async (id) => {
  try {
    const r = await API.post(`/usuarios/${id}/toggle`);
    toast(r.mensaje, 'info');
    cargarUsuarios();
  } catch(e) { toast(e.message,'error'); }
};

window.modalResetPassword = (id, username) => {
  openModal(`Resetear contraseña — @${username}`, `
    <p style="font-size:13px;color:var(--c-muted);margin-bottom:16px;line-height:1.6">
      Ingresá la nueva contraseña para <strong>@${escHtml(username)}</strong>.
      No se requiere la contraseña actual.
    </p>
    <div class="form-group">
      <label class="form-label">Nueva contraseña <span style="font-weight:400;color:var(--c-muted)">(mín. 8 caracteres)</span></label>
      <input class="form-input" id="rp-pass1" type="password" placeholder="••••••••"
             onkeydown="if(event.key==='Enter') document.getElementById('rp-pass2').focus()"/>
    </div>
    <div class="form-group">
      <label class="form-label">Repetir contraseña</label>
      <input class="form-input" id="rp-pass2" type="password" placeholder="••••••••"
             onkeydown="if(event.key==='Enter') submitResetPassword(${id})"/>
    </div>
    <div class="form-actions">
      <button class="btn btn-secondary" onclick="closeModal()">Cancelar</button>
      <button class="btn btn-primary" onclick="submitResetPassword(${id})">
        <i class="ti ti-key"></i> Guardar contraseña
      </button>
    </div>`);
  setTimeout(() => document.getElementById('rp-pass1')?.focus(), 80);
};

window.submitResetPassword = async (id) => {
  const p1 = document.getElementById('rp-pass1')?.value || '';
  const p2 = document.getElementById('rp-pass2')?.value || '';
  if (p1.length < 8) { toast('La contraseña debe tener al menos 8 caracteres.', 'error'); return; }
  if (p1 !== p2)     { toast('Las contraseñas no coinciden.', 'error'); return; }
  try {
    await API.call('PUT', `/usuarios/${id}/reset-password`, { password: p1 });
    toast('Contraseña actualizada correctamente.', 'success');
    closeModal();
  } catch(e) { toast(e.message, 'error'); }
};

window.eliminarUsuario = async (id, username) => {
  const ok = await confirmar({
    titulo:   `Eliminar usuario`,
    mensaje:  `¿Eliminás al usuario @${username}?`,
    detalle:  'Esta acción no se puede deshacer.',
    btnLabel: 'Eliminar usuario',
  });
  if (!ok) return;
  try {
    await API.delete(`/usuarios/${id}`);
    toast('Usuario eliminado','info');
    cargarUsuarios();
  } catch(e) { toast(e.message,'error'); }
};

window.modalNuevoUsuario = async () => {
  let medicos = [];
  try { medicos = await API.get('/medicos'); } catch(e){}
  openModal('Nuevo usuario', `
    <div class="form-row">
      <div class="form-group">
        <label class="form-label">Usuario *</label>
        <input class="form-input" id="nu-user" placeholder="dr.garcia" autocomplete="off"/>
      </div>
      <div class="form-group">
        <label class="form-label">Nombre *</label>
        <input class="form-input" id="nu-nombre" placeholder="Dr. García"/>
      </div>
    </div>
    <div class="form-group">
      <label class="form-label">Contraseña * <span style="font-weight:400;color:var(--c-hint)">(mín. 6 caracteres)</span></label>
      <input class="form-input" id="nu-pass" type="password"/>
    </div>
    <div class="form-group">
      <label class="form-label">Rol *</label>
      <select class="form-select" id="nu-rol" onchange="toggleMedicoSelect()">
        <option value="">Seleccioná un rol…</option>
        <option value="admin">Administrador</option>
        <option value="recepcionista">Recepcionista</option>
        <option value="medico">Médico</option>
      </select>
    </div>
    <div class="form-group" id="nu-medico-group" style="display:none">
      <label class="form-label">Médico vinculado *</label>
      <select class="form-select" id="nu-medico">
        <option value="">Seleccioná el médico…</option>
        ${medicos.map(m=>`<option value="${m.id}">Dr/a. ${escHtml(m.apellido)}, ${escHtml(m.nombre)} — ${escHtml(m.especialidad)}</option>`).join('')}
      </select>
    </div>
    <div class="form-actions">
      <button class="btn btn-secondary" onclick="closeModal()">Cancelar</button>
      <button class="btn btn-primary" onclick="submitNuevoUsuario()">
        <i class="ti ti-user-plus"></i> Crear usuario
      </button>
    </div>`);
};

window.toggleMedicoSelect = () => {
  const rol = document.getElementById('nu-rol')?.value;
  const grp = document.getElementById('nu-medico-group');
  if (grp) grp.style.display = rol === 'medico' ? '' : 'none';
};

window.submitNuevoUsuario = async () => {
  const data = {
    username:  document.getElementById('nu-user')?.value.trim(),
    nombre:    document.getElementById('nu-nombre')?.value.trim(),
    password:  document.getElementById('nu-pass')?.value,
    rol:       document.getElementById('nu-rol')?.value,
    medico_id: document.getElementById('nu-medico')?.value || null,
  };
  try {
    await API.post('/usuarios', data);
    toast('Usuario creado correctamente','success');
    closeModal(); cargarUsuarios();
  } catch(e) { toast(e.message,'error'); }
};



// ── Recuperación de contraseña ────────────────────────────────
window.mostrarRecuperar = () => {
  document.getElementById('login-screen').style.display    = 'none';
  document.getElementById('recuperar-screen').style.display = 'flex';
  // Resetear todo al abrir
  document.getElementById('rec-paso1').style.display = 'block';
  document.getElementById('rec-paso2').style.display = 'none';
  document.getElementById('rec-error1').style.display = 'none';
  document.getElementById('rec-error2').style.display = 'none';
  document.getElementById('rec-user').value   = '';
  document.getElementById('rec-codigo').value = '';
  document.getElementById('rec-pass').value   = '';
  document.getElementById('rec-pass2').value  = '';
  setTimeout(() => document.getElementById('rec-user').focus(), 80);
};

window.volverAlLogin = () => {
  document.getElementById('recuperar-screen').style.display = 'none';
  document.getElementById('login-screen').style.display     = 'flex';
  document.getElementById('login-error').style.display = 'none';
  setTimeout(() => document.getElementById('li-user').focus(), 80);
};

window.toggleRecPass = (inputId, iconId) => {
  const input = document.getElementById(inputId);
  const icon  = document.getElementById(iconId);
  const show  = input.type === 'password';
  input.type     = show ? 'text' : 'password';
  icon.className = show ? 'ti ti-eye-off' : 'ti ti-eye';
};

window.solicitarCodigo = async () => {
  const username = document.getElementById('rec-user').value.trim();
  const errEl    = document.getElementById('rec-error1');
  const btn      = document.getElementById('rec-btn1');
  errEl.style.display = 'none';

  if (!username) {
    errEl.textContent   = 'Ingresá tu nombre de usuario.';
    errEl.style.display = 'block';
    return;
  }

  btn.disabled  = true;
  btn.innerHTML = '<i class="ti ti-loader-2"></i> Generando…';
  try {
    const url = (_API_BASE || '') + '/api/auth/recuperar';
    const res = await fetch(url, {
      method: 'POST', headers: {'Content-Type':'application/json'},
      credentials: 'include',
      body: JSON.stringify({ username }),
    });
    const json = await res.json();
    if (!res.ok || !json.ok) {
      errEl.textContent = json.error || 'No se pudo solicitar el código.';
      errEl.style.display = 'block';
      return;
    }
    // Siempre avanzar al paso 2 — no revelar si el usuario existe
    document.getElementById('rec-paso1').style.display = 'none';
    document.getElementById('rec-paso2').style.display = 'block';
    document.getElementById('rec-paso2').dataset.username = username;
    setTimeout(() => document.getElementById('rec-codigo').focus(), 80);
  } catch(e) {
    errEl.textContent   = 'No se pudo conectar al servidor.';
    errEl.style.display = 'block';
  } finally {
    btn.disabled  = false;
    btn.innerHTML = '<i class="ti ti-send"></i> Solicitar código';
  }
};

window.resetearPassword = async () => {
  const username = document.getElementById('rec-paso2').dataset.username || '';
  const codigo   = document.getElementById('rec-codigo').value.trim();
  const pass1    = document.getElementById('rec-pass').value;
  const pass2    = document.getElementById('rec-pass2').value;
  const errEl    = document.getElementById('rec-error2');
  const btn      = document.getElementById('rec-btn2');
  errEl.style.display = 'none';

  if (codigo.length !== 6 || !/^\d{6}$/.test(codigo)) {
    errEl.textContent   = 'El código debe tener exactamente 6 dígitos.';
    errEl.style.display = 'block'; return;
  }
  if (pass1.length < 6) {
    errEl.textContent   = 'La contraseña debe tener al menos 6 caracteres.';
    errEl.style.display = 'block'; return;
  }
  if (pass1 !== pass2) {
    errEl.textContent   = 'Las contraseñas no coinciden.';
    errEl.style.display = 'block'; return;
  }

  btn.disabled  = true;
  btn.innerHTML = '<i class="ti ti-loader-2"></i> Verificando…';
  try {
    const url = (_API_BASE || '') + '/api/auth/reset-password';
    const res  = await fetch(url, {
      method: 'POST', headers: {'Content-Type':'application/json'},
      credentials: 'include',
      body: JSON.stringify({ username, codigo, nueva_password: pass1 }),
    });
    const json = await res.json();

    if (json.ok) {
      // Éxito — volver al login con mensaje verde
      document.getElementById('recuperar-screen').style.display = 'none';
      document.getElementById('login-screen').style.display     = 'flex';
      const errLogin = document.getElementById('login-error');
      errLogin.innerHTML = `<i class="ti ti-check" style="vertical-align:-2px"></i> Contraseña actualizada correctamente. Ya podés iniciar sesión.`;
      errLogin.style.cssText = 'display:block;background:var(--c-teal-bg);border:1px solid var(--c-teal-bdr);color:var(--c-teal);padding:10px 12px;border-radius:8px;font-size:13px';
      document.getElementById('li-user').value = username;
      setTimeout(() => document.getElementById('li-pass').focus(), 100);
    } else {
      errEl.textContent   = json.error || 'Código incorrecto o expirado.';
      errEl.style.display = 'block';
    }
  } catch(e) {
    errEl.textContent   = 'No se pudo conectar al servidor.';
    errEl.style.display = 'block';
  } finally {
    btn.disabled  = false;
    btn.innerHTML = '<i class="ti ti-check"></i> Cambiar contraseña';
  }
};

// ── mostrarLogin (también llamado por API.call en 401) ───
function mostrarLogin() {
  window._session = null;
  document.getElementById('login-screen').style.display = 'flex';
  document.getElementById('user-chip').style.display    = 'none';
  const pass = document.getElementById('li-pass');
  if (pass) pass.value = '';
  resetLoginPasswordVisibility();
  const errEl = document.getElementById('login-error');
  if (errEl) errEl.style.display = 'none';
  setTimeout(() => document.getElementById('li-user')?.focus(), 80);
}

// ══════════════════════════════════════════════════════════
//  CONSULTORIOS (solo admin)
// ══════════════════════════════════════════════════════════
async function pageConsultorios() {
  if ((window._session || {}).rol !== 'admin') {
    content().innerHTML = `<div class="empty-state" style="margin-top:60px">
      <i class="ti ti-shield-x"></i><p>Solo los administradores pueden acceder a esta sección.</p>
    </div>`;
    return;
  }
  pulse('orch');
  content().innerHTML = `
    <div class="page-header" style="display:flex;align-items:flex-start;justify-content:space-between;flex-wrap:wrap;gap:10px">
      <div>
        <h2>Consultorios</h2>
        <p>Configurá las sedes donde se atiende. Los consultorios disponibles aparecerán en los formularios de turnos y pacientes.</p>
      </div>
      <button class="btn btn-primary" onclick="modalNuevoConsultorio()">
        <i class="ti ti-plus"></i> Nuevo consultorio
      </button>
    </div>
    <div class="card">
      <div class="table-wrap">
        <table>
          <thead><tr>
            <th>Nombre</th>
            <th>Dirección</th>
            <th>Teléfono</th>
            <th>Estado</th>
            <th>Acciones</th>
          </tr></thead>
          <tbody id="cons-tbody">
            <tr><td colspan="5" style="text-align:center;padding:20px;color:var(--c-hint)">Cargando…</td></tr>
          </tbody>
        </table>
      </div>
    </div>`;
  cargarConsultorios();
}

async function cargarConsultorios() {
  const tbody = document.getElementById('cons-tbody');
  if (!tbody) return;
  try {
    const data = await API.get('/consultorios?todos=1');
    if (!data.length) {
      tbody.innerHTML = `<tr><td colspan="5">
        <div class="empty-state">
          <i class="ti ti-building-hospital"></i>
          <p>No hay consultorios configurados</p>
          <p style="font-size:12px;color:var(--c-hint)">Agregá el primero con el botón "Nuevo consultorio".</p>
        </div>
      </td></tr>`;
      return;
    }
    tbody.innerHTML = data.map(c => `
      <tr style="${!c.activo ? 'opacity:.55' : ''}">
        <td>
          <strong>${escHtml(c.nombre)}</strong>
        </td>
        <td style="font-size:13px;color:var(--c-muted)">${escHtml(c.direccion || '—')}</td>
        <td style="font-size:13px;color:var(--c-muted)">${escHtml(c.telefono || '—')}</td>
        <td>
          <span class="badge ${c.activo ? 'confirmado' : 'cancelado'}">
            ${c.activo ? 'Activo' : 'Inactivo'}
          </span>
        </td>
        <td>
          <div style="display:flex;gap:4px">
            <button class="btn-icon" title="Editar" onclick="modalEditarConsultorio(${c.id})">
              <i class="ti ti-pencil"></i>
            </button>
            <button class="btn-icon" title="${c.activo ? 'Desactivar' : 'Activar'}"
                    onclick="toggleConsultorio(${c.id})"
                    style="color:${c.activo ? 'var(--c-amber)' : 'var(--c-teal)'}">
              <i class="ti ${c.activo ? 'ti-toggle-right' : 'ti-toggle-left'}"></i>
            </button>
            <button class="btn-icon" title="Eliminar" data-nombre="${escHtml(c.nombre)}" onclick="eliminarConsultorio(${c.id},this.dataset.nombre)"
                    style="color:var(--c-red)">
              <i class="ti ti-trash"></i>
            </button>
          </div>
        </td>
      </tr>`).join('');
  } catch(e) { toast(e.message, 'error'); }
}

// ── Formulario compartido ─────────────────────────────────
function formConsultorioHTML(datos = {}) {
  return `
    <div class="form-group">
      <label class="form-label">Nombre *</label>
      <input type="text" class="form-input" id="cons-nombre"
             placeholder="Ej: Morón Centro, Sede Hurlingham…"
             value="${escHtml(datos.nombre)}"/>
    </div>
    <div class="form-group">
      <label class="form-label">Dirección</label>
      <input type="text" class="form-input" id="cons-direccion"
             placeholder="Ej: Av. Rivadavia 1234, piso 2"
             value="${escHtml(datos.direccion)}"/>
    </div>
    <div class="form-group">
      <label class="form-label">Teléfono</label>
      <input type="text" class="form-input" id="cons-telefono"
             placeholder="Ej: 11-4444-1234"
             value="${escHtml(datos.telefono)}"/>
    </div>`;
}

// ── Crear ─────────────────────────────────────────────────
window.modalNuevoConsultorio = () => {
  openModal('Nuevo consultorio', `
    ${formConsultorioHTML()}
    <div class="form-actions">
      <button class="btn btn-secondary" onclick="closeModal()">Cancelar</button>
      <button class="btn btn-primary" onclick="guardarNuevoConsultorio()">
        <i class="ti ti-device-floppy"></i> Guardar
      </button>
    </div>`);
};

window.guardarNuevoConsultorio = async () => {
  const nombre    = document.getElementById('cons-nombre')?.value.trim() || '';
  const direccion = document.getElementById('cons-direccion')?.value.trim() || '';
  const telefono  = document.getElementById('cons-telefono')?.value.trim() || '';
  if (!nombre) { toast('El nombre es obligatorio.', 'error'); return; }
  try {
    pulse('orch');
    await API.post('/consultorios', { nombre, direccion, telefono });
    toast('Consultorio creado correctamente.', 'success');
    closeModal();
    cargarConsultorios();
    await cargarConsultoriosCache();  // actualizar cache global
  } catch(e) { toast(e.message, 'error'); }
};

// ── Editar ────────────────────────────────────────────────
window.modalEditarConsultorio = async (cid) => {
  try {
    const c = await API.get(`/consultorios/${cid}`);
    openModal('Editar consultorio', `
      ${formConsultorioHTML(c)}
      <div class="form-actions">
        <button class="btn btn-secondary" onclick="closeModal()">Cancelar</button>
        <button class="btn btn-primary" onclick="guardarEdicionConsultorio(${cid})">
          <i class="ti ti-device-floppy"></i> Guardar cambios
        </button>
      </div>`);
  } catch(e) { toast(e.message, 'error'); }
};

window.guardarEdicionConsultorio = async (cid) => {
  const nombre    = document.getElementById('cons-nombre')?.value.trim() || '';
  const direccion = document.getElementById('cons-direccion')?.value.trim() || '';
  const telefono  = document.getElementById('cons-telefono')?.value.trim() || '';
  if (!nombre) { toast('El nombre es obligatorio.', 'error'); return; }
  try {
    pulse('orch');
    await API.put(`/consultorios/${cid}`, { nombre, direccion, telefono });
    toast('Consultorio actualizado.', 'success');
    closeModal();
    cargarConsultorios();
    await cargarConsultoriosCache();
  } catch(e) { toast(e.message, 'error'); }
};

// ── Toggle activo/inactivo ────────────────────────────────
window.toggleConsultorio = async (cid) => {
  try {
    pulse('orch');
    const r = await API.post(`/consultorios/${cid}/toggle`);
    toast(r.mensaje, 'info');
    cargarConsultorios();
    await cargarConsultoriosCache();
  } catch(e) { toast(e.message, 'error'); }
};

// ── Eliminar ──────────────────────────────────────────────
window.eliminarConsultorio = async (cid, nombre) => {
  const ok = await confirmar({
    titulo:   'Eliminar consultorio',
    mensaje:  `¿Eliminás el consultorio ${nombre}?`,
    detalle:  'Solo se puede eliminar si no tiene turnos asociados.',
    btnLabel: 'Eliminar consultorio',
  });
  if (!ok) return;
  try {
    pulse('orch');
    await API.delete(`/consultorios/${cid}`);
    toast('Consultorio eliminado.', 'info');
    cargarConsultorios();
    await cargarConsultoriosCache();
  } catch(e) { toast(e.message, 'error'); }
};


// ══════════════════════════════════════════════════════════
//  LOGS DEL SISTEMA (solo admin)
// ══════════════════════════════════════════════════════════

// Colores y etiquetas por nivel de log
const LOG_NIVEL = {
  'CRITICAL': { color: '#b91c1c', bg: '#fef2f2', label: 'CRÍTICO' },
  'ERROR':    { color: '#c2410c', bg: '#fff7ed', label: 'ERROR'   },
  'WARNING':  { color: '#92400e', bg: '#fffbeb', label: 'AVISO'   },
  'INFO':     { color: '#1e40af', bg: '#eff6ff', label: 'INFO'    },
  'DEBUG':    { color: '#6b7280', bg: 'transparent', label: 'DEBUG' },
};

function parsearLineaLog(linea) {
  // Formato: [2026-06-14 16:50:10] LEVEL    mensaje
  const m = linea.match(/^\[(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})\]\s+(\w+)\s+(.+)$/);
  if (!m) return null;
  return { ts: m[1], nivel: m[2].trim(), msg: m[3] };
}

async function pageLogs() {
  if ((window._session || {}).rol !== 'admin') {
    content().innerHTML = `<div class="empty-state" style="margin-top:60px">
      <i class="ti ti-shield-x"></i><p>Solo los administradores pueden acceder a esta sección.</p>
    </div>`;
    return;
  }

  if (_logsEnConsola) {
    content().innerHTML = `
      <div class="page-header"><h2>Logs del sistema</h2>
        <p>Los registros de producción se consultan en el panel de Render.</p>
      </div>`;
    return;
  }

  content().innerHTML = `
    <div class="page-header">
      <h2>Logs del sistema</h2>
      <p>Registro de actividad, errores y advertencias del servidor.</p>
    </div>

    <div class="filter-row" style="margin-bottom:14px">
      <select class="form-select" id="log-nivel-filter" style="max-width:160px" onchange="aplicarFiltroLogs()">
        <option value="">Todos los niveles</option>
        <option value="CRITICAL">Crítico</option>
        <option value="ERROR">Error</option>
        <option value="WARNING">Aviso</option>
        <option value="INFO">Info</option>
        <option value="DEBUG">Debug</option>
      </select>
      <select class="form-select" id="log-cantidad" style="max-width:140px" onchange="cargarLogs()">
        <option value="100">Últimas 100</option>
        <option value="200">Últimas 200</option>
        <option value="500">Últimas 500</option>
      </select>
      <button class="btn btn-secondary" onclick="cargarLogs()">
        <i class="ti ti-refresh"></i> Actualizar
      </button>
      <div id="log-meta" style="font-size:12px;color:var(--color-text-secondary);margin-left:auto;align-self:center"></div>
    </div>

    <div class="card">
      <div class="card-body" style="padding:0">
        <div id="log-container"
             style="font-family:var(--font-mono,monospace);font-size:12px;
                    max-height:620px;overflow-y:auto;
                    background:var(--color-background-secondary);
                    border-radius:var(--border-radius-lg)">
          <div style="padding:20px;text-align:center;color:var(--color-text-secondary)">Cargando…</div>
        </div>
      </div>
    </div>`;

  cargarLogs();
}

// Líneas crudas guardadas para filtrar sin re-fetch
window._logLineas = [];

async function cargarLogs() {
  const container = document.getElementById('log-container');
  const meta      = document.getElementById('log-meta');
  const cantidad  = document.getElementById('log-cantidad')?.value || 100;
  if (!container) return;

  container.innerHTML = `<div style="padding:20px;text-align:center;color:var(--color-text-secondary)">
    <i class="ti ti-loader-2"></i> Cargando…</div>`;

  try {
    const data = await API.get(`/admin/logs?lineas=${cantidad}`);

    if (!data.existe) {
      container.innerHTML = `<div style="padding:24px;text-align:center;color:var(--color-text-secondary)">
        <i class="ti ti-file-off" style="font-size:28px;display:block;margin-bottom:8px"></i>
        ${data.archivo === 'consola Render'
          ? 'Los registros de producción se consultan en el panel de Render.'
          : 'No hay archivo de log todavía. Se creará cuando ocurra el primer evento.'}
      </div>`;
      return;
    }

    window._logLineas = data.lineas;
    if (meta) meta.textContent = `${data.lineas.length} de ${data.total} líneas · ${data.archivo}`;
    aplicarFiltroLogs();

  } catch(e) {
    container.innerHTML = `<div style="padding:20px;color:var(--color-text-danger)">${escHtml(e.message)}</div>`;
  }
}

function aplicarFiltroLogs() {
  const container = document.getElementById('log-container');
  const filtro    = document.getElementById('log-nivel-filter')?.value || '';
  if (!container) return;

  const lineas = window._logLineas || [];
  const filtradas = filtro
    ? lineas.filter(l => l.includes(filtro))
    : lineas;

  if (!filtradas.length) {
    container.innerHTML = `<div style="padding:24px;text-align:center;color:var(--color-text-secondary)">
      Sin entradas${escHtml(filtro ? ' para el nivel ' + filtro : '')}.
    </div>`;
    return;
  }

  // Renderizar de más reciente a más viejo (invertido)
  const html = [...filtradas].reverse().map(linea => {
    const p = parsearLineaLog(linea);
    if (!p) {
      // Línea de continuación (traceback, etc.) — gris, indentada
      return `<div style="padding:3px 14px 3px 28px;color:var(--color-text-secondary);
                          border-bottom:0.5px solid var(--color-border-tertiary);
                          word-break:break-all;white-space:pre-wrap">${escHtml(linea)}</div>`;
    }
    const cfg  = LOG_NIVEL[p.nivel] || LOG_NIVEL['DEBUG'];
    const esError = ['CRITICAL','ERROR'].includes(p.nivel);
    return `<div style="display:grid;grid-template-columns:140px 72px 1fr;
                        padding:5px 14px;gap:10px;align-items:baseline;
                        border-bottom:0.5px solid var(--color-border-tertiary);
                        background:${esError ? cfg.bg : 'transparent'};
                        transition:background .1s"
                 onmouseover="this.style.background='var(--color-background-secondary)'"
                 onmouseout="this.style.background='${esError ? cfg.bg : 'transparent'}'">
      <span style="color:var(--color-text-secondary);font-size:11px">${escHtml(p.ts)}</span>
      <span style="font-size:10px;font-weight:600;padding:1px 6px;border-radius:10px;
                   background:${cfg.bg};color:${cfg.color};text-align:center;
                   border:0.5px solid ${cfg.color}44">${cfg.label}</span>
      <span style="color:${esError ? cfg.color : 'var(--color-text-primary)'};
                   word-break:break-all;white-space:pre-wrap">${escHtml(p.msg)}</span>
    </div>`;
  }).join('');

  container.innerHTML = html;
  // No hacer scroll automático — el admin quiere ver los más recientes (ya están arriba)
}

function escHtml(s) {
  return String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
}

// ══════════════════════════════════════════════════════════
//  CONFIGURACIÓN DEL SISTEMA (solo admin)
// ══════════════════════════════════════════════════════════
async function pageConfiguracion() {
  if ((window._session || {}).rol !== 'admin') {
    content().innerHTML = `<div class="empty-state" style="margin-top:60px">
      <i class="ti ti-shield-x"></i><p>Solo los administradores pueden acceder.</p>
    </div>`;
    return;
  }

  // Cargar config actual
  let nombreActual = '';
  try {
    const h = await API.get('/onboarding/estado');
    nombreActual = h.nombre_consultorio || '';
  } catch(_) {}

  content().innerHTML = `
    <div class="page-header">
      <h2>Configuración del sistema</h2>
      <p>Ajustá los datos de tu consultorio.</p>
    </div>

    <div class="card" style="max-width:520px">
      <div class="card-header">
        <div class="card-title">
          <i class="ti ti-building-hospital" style="vertical-align:-2px;margin-right:6px"></i>
          Datos del consultorio
        </div>
      </div>
      <div class="card-body">
        <div class="form-group">
          <label class="form-label">Nombre del consultorio</label>
          <input class="form-input" id="cfg-nombre" maxlength="80"
                 value="${escHtml(nombreActual)}"
                 placeholder="Ej: Consultorio Dra. García"/>
          <div style="font-size:11px;color:var(--c-muted);margin-top:4px">
            Aparece en el login y en el menú lateral.
          </div>
        </div>
        <div class="form-actions">
          <button class="btn btn-primary" onclick="guardarNombreConsultorio()">
            <i class="ti ti-device-floppy"></i> Guardar cambios
          </button>
        </div>
      </div>
    </div>

    <div class="card" style="max-width:520px;margin-top:16px">
      <div class="card-header">
        <div class="card-title">
          <i class="ti ti-lock" style="vertical-align:-2px;margin-right:6px"></i>
          Cambiar contraseña
        </div>
      </div>
      <div class="card-body">
        <div class="form-group">
          <label class="form-label">Contraseña actual</label>
          <input class="form-input" type="password" id="cfg-pass-actual" placeholder="••••••••"/>
        </div>
        <div class="form-group">
          <label class="form-label">Nueva contraseña <span style="font-weight:400;color:var(--c-muted)">(mín. 8 caracteres)</span></label>
          <input class="form-input" type="password" id="cfg-pass-nueva" placeholder="••••••••"/>
        </div>
        <div class="form-group">
          <label class="form-label">Repetir nueva contraseña</label>
          <input class="form-input" type="password" id="cfg-pass-rep" placeholder="••••••••"/>
        </div>
        <div class="form-actions">
          <button class="btn btn-primary" onclick="guardarPasswordConfig()">
            <i class="ti ti-lock-check"></i> Cambiar contraseña
          </button>
        </div>
      </div>
    </div>`;
}

window.guardarNombreConsultorio = async () => {
  const nombre = (document.getElementById('cfg-nombre')?.value || '').trim();
  if (!nombre) { toast('El nombre no puede estar vacío.', 'error'); return; }
  try {
    await API.call('PUT', '/configuracion/nombre_consultorio', { nombre });
    aplicarNombreConsultorio(nombre);
    toast('Nombre actualizado correctamente.', 'success');
  } catch(e) { toast(e.message, 'error'); }
};

window.guardarPasswordConfig = async () => {
  const actual = document.getElementById('cfg-pass-actual')?.value || '';
  const nueva  = document.getElementById('cfg-pass-nueva')?.value  || '';
  const rep    = document.getElementById('cfg-pass-rep')?.value    || '';
  if (nueva.length < 8) { toast('La nueva contraseña debe tener al menos 8 caracteres.', 'error'); return; }
  if (nueva !== rep)    { toast('Las contraseñas nuevas no coinciden.', 'error'); return; }
  try {
    await API.call('PUT', '/auth/cambiar-password', { actual, nuevo: nueva });
    toast('Contraseña actualizada correctamente.', 'success');
    document.getElementById('cfg-pass-actual').value = '';
    document.getElementById('cfg-pass-nueva').value  = '';
    document.getElementById('cfg-pass-rep').value    = '';
  } catch(e) { toast(e.message, 'error'); }
};

// ══════════════════════════════════════════════════════════
//  POLÍTICA DE PRIVACIDAD
// ══════════════════════════════════════════════════════════
window.mostrarPrivacidad = () => {
  openModal('Política de privacidad', `
    <div style="font-size:13px;line-height:1.8;color:var(--c-text);max-height:65vh;overflow-y:auto;padding-right:4px">

      <p style="color:var(--c-muted);font-size:11px;margin-bottom:16px">
        Última actualización: julio 2025
      </p>

      <p style="margin-bottom:14px">
        Este sistema de gestión de turnos médicos (<strong>GOTURN!</strong>) es operado por el
        centro médico titular de esta instalación. Al utilizar el sistema, aceptás las condiciones
        descritas a continuación.
      </p>

      <div style="font-weight:600;margin:14px 0 6px">1. Datos que recopilamos</div>
      <p style="margin-bottom:10px">
        El sistema almacena los siguientes datos de pacientes: nombre y apellido, DNI, fecha de
        nacimiento, teléfono, email, dirección, obra social y el historial de turnos médicos
        (fecha, hora, médico, motivo y notas de consulta).
      </p>

      <div style="font-weight:600;margin:14px 0 6px">2. Finalidad del tratamiento</div>
      <p style="margin-bottom:10px">
        Los datos se utilizan exclusivamente para la gestión de turnos y la atención médica dentro
        del centro. No se comparten con terceros ni se utilizan con fines comerciales o publicitarios.
      </p>

      <div style="font-weight:600;margin:14px 0 6px">3. Almacenamiento y seguridad</div>
      <p style="margin-bottom:10px">
        Los datos se almacenan en una base de datos privada del centro médico, con acceso
        restringido por usuario y contraseña. Las contraseñas se guardan cifradas y nunca en
        texto plano. Se realizan copias de seguridad automáticas periódicas.
      </p>

      <div style="font-weight:600;margin:14px 0 6px">4. Derechos del paciente</div>
      <p style="margin-bottom:10px">
        De acuerdo con la <strong>Ley 25.326 de Protección de Datos Personales</strong> (Argentina),
        los pacientes tienen derecho a acceder, rectificar y suprimir sus datos personales.
        Para ejercer estos derechos, comunicarse directamente con el centro médico.
      </p>

      <div style="font-weight:600;margin:14px 0 6px">5. Acceso al sistema</div>
      <p style="margin-bottom:10px">
        Solo el personal autorizado del centro médico (administradores, recepcionistas y médicos)
        tiene acceso a los datos de los pacientes, según el nivel de permisos asignado por el
        administrador del sistema.
      </p>

      <div style="font-weight:600;margin:14px 0 6px">6. Contacto</div>
      <p>
        Para consultas sobre el tratamiento de datos personales, contactarse con el centro médico
        o con el soporte técnico del sistema a través del enlace de soporte en la pantalla de inicio.
      </p>

    </div>
    <div class="form-actions" style="margin-top:16px">
      <button class="btn btn-primary" onclick="closeModal()">Entendido</button>
    </div>
  `, 'lg');
};

// ══════════════════════════════════════════════════════════
//  EXPORTAR PDF
// ══════════════════════════════════════════════════════════

function _printArea() { return document.getElementById('print-area'); }

function _nombreConsultorio() {
  return document.getElementById('sidebar-brand-name')?.textContent || 'GOTURN!';
}

function _nowStr() {
  return new Date().toLocaleString('es-AR', {
    day:'2-digit', month:'2-digit', year:'numeric',
    hour:'2-digit', minute:'2-digit'
  });
}

function _printHeader(titulo, subtitulo = '') {
  return `
    <div class="print-header">
      <div class="print-header-left">
        <h1>${escHtml(_nombreConsultorio())}</h1>
        <p>${escHtml(titulo)}</p>
        ${subtitulo ? `<p>${escHtml(subtitulo)}</p>` : ''}
      </div>
      <div class="print-header-right">
        <div style="font-weight:600;font-size:13px">GOTURN!</div>
        <div>Generado el ${_nowStr()}</div>
      </div>
    </div>`;
}

function _printFooter() {
  return `<div class="print-footer">
    <span>${escHtml(_nombreConsultorio())} · Sistema GOTURN!</span>
    <span>Generado el ${_nowStr()}</span>
  </div>`;
}

// ── 1. PDF Agenda del día ─────────────────────────────────
window.exportarPDFAgenda = async () => {
  const fecha       = document.getElementById('f-fecha')?.value || hoy();
  const estado      = document.getElementById('f-estado')?.value || '';
  const especialidad= document.getElementById('f-especialidad')?.value || '';
  const consultorio = document.getElementById('f-consultorio')?.value || '';

  try {
    const params = new URLSearchParams();
    params.set('fecha', fecha);
    if (estado)        params.set('estado', estado);
    if (especialidad)  params.set('especialidad', especialidad);
    if (consultorio)   params.set('consultorio', consultorio);

    const data = await API.get('/turnos?' + params.toString());

    const filtrosStr = [
      especialidad ? `Especialidad: ${especialidad}` : '',
      consultorio  ? `Consultorio: ${consultorio}`  : '',
      estado       ? `Estado: ${estado}`             : '',
    ].filter(Boolean).join(' · ') || 'Todos los turnos';

    const filas = data.length
      ? data.map(t => `
          <tr>
            <td><strong>${escHtml(t.hora)}</strong></td>
            <td>${escHtml(t.duracion_min || 30)} min</td>
            <td>${escHtml(t.paciente)}<br><span style="color:#777;font-size:10px">DNI ${escHtml(t.dni)}</span></td>
            <td>${escHtml(t.obra_social || '—')}</td>
            <td>${escHtml(t.medico)}</td>
            <td>${escHtml(t.especialidad || '—')}</td>
            <td>${escHtml(t.consultorio || '—')}</td>
            <td>${escHtml(t.motivo || '—')}</td>
            <td>${escHtml(t.estado)}</td>
          </tr>`).join('')
      : `<tr><td colspan="9" style="text-align:center;padding:12px;color:#999">Sin turnos para los filtros seleccionados</td></tr>`;

    const area = _printArea();
    area.innerHTML = `
      ${_printHeader('Agenda de turnos', `Fecha: ${fmtFecha(fecha)} · ${filtrosStr}`)}
      <table class="print-table">
        <thead><tr>
          <th>Hora</th><th>Duración</th><th>Paciente</th>
          <th>Obra social</th><th>Médico</th><th>Especialidad</th>
          <th>Consultorio</th><th>Motivo</th><th>Estado</th>
        </tr></thead>
        <tbody>${filas}</tbody>
      </table>
      <div style="margin-top:8px;font-size:11px;color:#777">${data.length} turno(s)</div>
      ${_printFooter()}`;

    window.print();
  } catch(e) { toast('Error al generar PDF: ' + e.message, 'error'); }
};

// ── 2. PDF Ficha del paciente ─────────────────────────────
window.exportarPDFFicha = async (id) => {
  try {
    toast('Preparando PDF…', 'info');
    const [p, turnos] = await Promise.all([
      API.get(`/pacientes/${id}`),
      API.get(`/turnos?paciente_id=${id}`),
    ]);

    const edad = p.fecha_nacimiento
      ? calcularEdad(p.fecha_nacimiento) + ' años'
      : '—';

    const filasTurnos = turnos.length
      ? turnos.map(t => `
          <tr>
            <td>${escHtml(fmtFecha(t.fecha))}</td>
            <td>${escHtml(t.hora)}</td>
            <td>${escHtml(t.medico)}</td>
            <td>${escHtml(t.especialidad || '—')}</td>
            <td>${escHtml(t.consultorio || '—')}</td>
            <td>${escHtml(t.motivo || '—')}</td>
            <td>${escHtml(t.estado)}</td>
            <td style="max-width:140px;white-space:pre-wrap">${escHtml(t.notas || '—')}</td>
          </tr>`).join('')
      : `<tr><td colspan="8" style="text-align:center;padding:12px;color:#999">Sin turnos registrados</td></tr>`;

    const area = _printArea();
    area.innerHTML = `
      ${_printHeader('Ficha del paciente')}

      <div class="print-section-title">Datos personales</div>
      <div class="print-grid">
        <div class="print-field"><label>Apellido y nombre</label><span>${escHtml(p.apellido)}, ${escHtml(p.nombre)}</span></div>
        <div class="print-field"><label>DNI</label><span>${escHtml(p.dni)}</span></div>
        <div class="print-field"><label>Fecha de nacimiento</label><span>${escHtml(p.fecha_nacimiento ? fmtFecha(p.fecha_nacimiento) : '—')}</span></div>
        <div class="print-field"><label>Edad</label><span>${escHtml(edad)}</span></div>
        <div class="print-field"><label>Teléfono</label><span>${escHtml(p.telefono || '—')}</span></div>
        <div class="print-field"><label>Email</label><span>${escHtml(p.email || '—')}</span></div>
        <div class="print-field"><label>Obra social / Prepaga</label><span>${escHtml(p.obra_social || '—')}</span></div>
        <div class="print-field"><label>Dirección</label><span>${escHtml(p.direccion || '—')}</span></div>
      </div>

      <div class="print-section-title">Historial de turnos</div>
      <table class="print-table">
        <thead><tr>
          <th>Fecha</th><th>Hora</th><th>Médico</th><th>Especialidad</th>
          <th>Consultorio</th><th>Motivo</th><th>Estado</th><th>Notas de consulta</th>
        </tr></thead>
        <tbody>${filasTurnos}</tbody>
      </table>
      <div style="margin-top:8px;font-size:11px;color:#777">${turnos.length} turno(s) en el sistema</div>
      ${_printFooter()}`;

    window.print();
  } catch(e) { toast('Error al generar PDF: ' + e.message, 'error'); }
};

// ══════════════════════════════════════════════════════════
//  WIZARD DE PRIMER USO (ONBOARDING)
// ══════════════════════════════════════════════════════════

window._ob = { nombre: '', pass: '' };

async function chequearOnboarding(usuario) {
  // Solo el admin necesita el wizard
  if (usuario.rol !== 'admin') { loadPage('dashboard'); return; }
  try {
    const res  = await fetch((_API_BASE || '') + '/api/onboarding/estado');
    const json = await res.json();
    if (json.ok && !json.data.completado) {
      obMostrar();   // Mostrar wizard — NO cargar dashboard todavía
    } else {
      loadPage('dashboard');
    }
  } catch(_) {
    loadPage('dashboard');  // Si falla el chequeo, entrar igual
  }
}

function obMostrar() {
  const el = document.getElementById('onboarding-overlay');
  if (el) el.style.display = 'flex';
  obIrPaso(1);
}

function obIrPaso(n) {
  [1,2,3].forEach(i => {
    const el = document.getElementById(`ob-step-${i}`);
    if (el) el.style.display = i === n ? 'block' : 'none';
  });
  const progress = { 1: '33%', 2: '66%', 3: '100%' };
  const bar = document.getElementById('ob-progress');
  if (bar) bar.style.width = progress[n] || '33%';
  setTimeout(() => {
    const focusMap = { 1: 'ob-nombre', 2: 'ob-pass1' };
    const el = document.getElementById(focusMap[n]);
    if (el) el.focus();
  }, 80);
}

window.obSiguiente = (paso) => {
  if (paso === 1) {
    const nombre = (document.getElementById('ob-nombre')?.value || '').trim();
    if (!nombre) { toast('Ingresá el nombre del consultorio.', 'error'); return; }
    if (nombre.length > 80) { toast('El nombre no puede superar 80 caracteres.', 'error'); return; }
    window._ob.nombre = nombre;
    obIrPaso(2);
  } else if (paso === 2) {
    const p1    = document.getElementById('ob-pass1')?.value || '';
    const p2    = document.getElementById('ob-pass2')?.value || '';
    const errEl = document.getElementById('ob-pass-error');
    const hide  = () => { if (errEl) errEl.style.display = 'none'; };
    const show  = (m) => { if (errEl) { errEl.textContent = m; errEl.style.display = 'block'; } };
    hide();
    if (p1.length < 8) { show('La contraseña debe tener al menos 8 caracteres.'); return; }
    if (p1 !== p2)     { show('Las contraseñas no coinciden.'); return; }
    window._ob.pass = p1;
    const resNombre = document.getElementById('ob-resumen-nombre');
    if (resNombre) resNombre.textContent = window._ob.nombre;
    obIrPaso(3);
  }
};

window.obVolver  = (paso) => obIrPaso(paso - 1);

window.obGuardar = async () => {
  const btn   = document.getElementById('ob-btn-guardar');
  const errEl = document.getElementById('ob-final-error');
  if (errEl) errEl.style.display = 'none';
  if (btn) { btn.disabled = true; btn.innerHTML = '<i class="ti ti-loader-2"></i> Guardando…'; }
  try {
    await API.post('/onboarding/completar', {
      nombre_consultorio: window._ob.nombre,
      password_nueva:     window._ob.pass,
    });
    aplicarNombreConsultorio(window._ob.nombre);
    const el = document.getElementById('onboarding-overlay');
    if (el) el.style.display = 'none';
    toast(`¡Bienvenido/a a ${window._ob.nombre}!`, 'success');
    loadPage('dashboard');
  } catch(e) {
    if (errEl) { errEl.textContent = e.message; errEl.style.display = 'block'; }
  } finally {
    if (btn) { btn.disabled = false; btn.innerHTML = '<i class="ti ti-check"></i> Guardar y comenzar'; }
  }
};

function aplicarNombreConsultorio(nombre) {
  const loginName   = document.getElementById('login-brand-name');
  const sidebarName = document.getElementById('sidebar-brand-name');
  if (loginName)   loginName.textContent   = nombre;
  if (sidebarName) sidebarName.textContent = nombre;
  document.title = nombre === 'GOTURN!' ? 'GOTURN! — Sistema de Gestión Médica' : nombre + ' — GOTURN!';
}

// ── Init ──────────────────────────────────────────────────
async function esperarServidor() {
  const deadline = performance.now() + 90000;
  while (performance.now() < deadline) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.min(12000, deadline - performance.now()));
    try {
      const res = await fetch((_API_BASE || '') + '/api/ping', {
        // Netlify privado necesita su cookie de acceso en el mismo origen.
        signal: controller.signal, cache: 'no-store', credentials: 'same-origin'
      });
      if (res.ok && (await res.json()).ok === true && performance.now() < deadline) return true;
    } catch (_) {
      // El proxy puede devolver un error o todavía no estar disponible.
    } finally {
      clearTimeout(timer);
    }
    const remaining = deadline - performance.now();
    if (remaining > 0) await new Promise(resolve => setTimeout(resolve, Math.min(2500, remaining)));
  }
  return false;
}

async function iniciarAplicacion() {
  const screen = document.getElementById('startup-screen');
  const message = document.getElementById('startup-message');
  const retry = document.getElementById('startup-retry');
  retry.disabled = true;
  retry.style.display = 'none';
  message.textContent = 'Iniciando el servidor…';
  if (!await esperarServidor()) {
    message.textContent = 'No se pudo iniciar el servidor. Volvé a intentarlo.';
    retry.style.display = '';
    retry.disabled = false;
    return;
  }

  // 1. Cargar versión, soporte y nombre del consultorio
  try {
    const hRes  = await fetch((_API_BASE || '') + '/api/health');
    const hJson = await hRes.json();
    if (hJson.ok) {
      _logsEnConsola = hJson.env === 'production';
      const v = hJson.version || '—';
      const s = hJson.soporte || '';
      const w = hJson.web     || '#';
      const vLogin = document.getElementById('app-version-login');
      const sLogin = document.getElementById('app-soporte-login');
      const sLink  = document.getElementById('app-soporte-link');
      const vSide  = document.getElementById('app-version-sidebar');
      if (vLogin) vLogin.textContent = v;
      if (sLogin) sLogin.textContent = 'Soporte por WhatsApp';
      if (sLink)  sLink.href = w.startsWith('http') ? w : `mailto:${s}`;
      if (vSide)  vSide.textContent = v;
      const nombre = hJson.nombre_consultorio;
      if (nombre && nombre !== 'GOTURN!') aplicarNombreConsultorio(nombre);
    }
  } catch(_) {}

  // 2. Verificar sesión activa
  try {
    const res  = await fetch((_API_BASE || '') + '/api/auth/me', { credentials: 'include' });
    const json = await res.json();
    if (json.ok) {
      applySession(json.data);
      document.getElementById('login-screen').style.display = 'none';
      await chequearOnboarding(json.data);
    } else {
      mostrarLogin();
    }
  } catch(e) {
    mostrarLogin();
    const errEl = document.getElementById('login-error');
    if (errEl) { errEl.textContent = 'No se pudo conectar al servidor.'; errEl.style.display = 'block'; }
  }
  screen.style.display = 'none';
}

document.getElementById('startup-retry').addEventListener('click', iniciarAplicacion);
iniciarAplicacion();
