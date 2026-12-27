# Plan de despliegue de MediTurno

Arquitectura: navegador → Netlify (HTML/CSS/JS) → proxy `/api/*` → Render (Flask) → Neon (PostgreSQL).

El proxy hace que todo salga del mismo dominio, así el login no depende de cookies de terceros.

Antes de cada tarea rigen las reglas de `AGENTS.md`: **toda implementación pasa por el subagente `revisor` antes del commit.**

## T0. Preparar el repositorio
- Partí del contenido de `mediturno_capacitor/`. Separalo en `backend/` (Python) y `frontend/` (HTML, CSS, JS).
- Antes del primer commit, sacá las contraseñas de `README_CAPACITOR.md` y revisá que `.gitignore` excluya `.env`, bases, logs, backups y uploads.
- `git init` y commit inicial.
- Pedile al `revisor` una auditoría de `backend/app.py` y `frontend/`, y guardala en REVISIONES.md.

**Listo cuando:** la app arranca localmente y no hay secretos versionados.

**Estado al 26/12/2026: T0 completado.** Commit local 02611ad tras aprobación independiente de las referencias activas y las pruebas locales. No se publicó el código; las claves reutilizadas deben rotarse.

## T1. Migrar de SQLite a PostgreSQL
- Usá `psycopg[binary]` (v3) y `DATABASE_URL`. Para probar, usá un Postgres local o una rama de desarrollo de Neon.
- Cambiá `?` por `%s`, `AUTOINCREMENT` por identity, `lastrowid` por `RETURNING id`, `PRAGMA` por `ADD COLUMN IF NOT EXISTS`, `LIKE` de búsqueda por `ILIKE` y `datetime('now','localtime')` por el equivalente de Postgres.
- Reemplazá todos los accesos por posición (`fetchone()[0]`, `r[1]`) y las excepciones `sqlite3.*`.
- Mantené las fechas como TEXT, con el mismo formato.
- Reemplazá `UNIQUE(medico_id,fecha,hora)` por un índice único parcial `WHERE estado <> 'cancelado'` (hoy un turno cancelado impide volver a reservar ese horario).
- Al borrar médicos, pacientes o usuarios con registros asociados, devolvé un error claro en vez de un 500.
- Eliminá `BackupManager`, sus endpoints y su parte de la interfaz.
- Agregá tests con pytest: login, crear, cancelar y volver a reservar un turno, y borrados con dependencias.

**Listo cuando:** los tests pasan contra PostgreSQL y no queda `sqlite3` en el código.

**Estado:** T1 completado. Revisor independiente aprobó la migración; el titular confirmó las tres pruebas tras corregir DNI y realizó el commit local 929430a.

## T2. Guardar los adjuntos en la base
- El disco de Render gratis se borra en cada reinicio: guardá los archivos en una columna `BYTEA`.
- Límite de 4 MB, aplicado también con `MAX_CONTENT_LENGTH`. Conservá la validación por firma del archivo.

**Listo cuando:** se puede subir, descargar y borrar un PDF, y sigue disponible tras reiniciar.

**Estado:** T2 completado. Seis pruebas PostgreSQL aprobadas, revisión independiente y commit local 6355826.

## T3. Permisos del historial y los turnos
- Historial clínico y adjuntos: `admin` accede a todo; `medico` solo a pacientes con los que tiene un turno; `recepcionista` no accede.
- Borrar pacientes: solo `admin` y `recepcionista`.
- Un `medico` solo crea, cancela y modifica sus propios turnos, y la búsqueda y las notificaciones respetan ese límite.
- Un usuario desactivado o borrado pierde la sesión en el siguiente request.
- La interfaz oculta lo que el rol no puede usar y muestra bien los errores 403.

**Listo cuando:** hay un test por rol que comprueba los accesos denegados.

**Estado:** T3 completado. Dos revisiones independientes y nueve pruebas PostgreSQL aprobadas. Commit local 1b5fbf3.

## T4. Login y recuperación de contraseña
- Limitá intentos por usuario y por IP en login, `/recuperar` y `/reset-password` (hoy el código de 6 dígitos se puede probar sin límite).
- No confíes en el primer valor de `X-Forwarded-For`, que lo controla el cliente.
- `/recuperar` responde siempre lo mismo, exista o no el usuario.

**Listo cuando:** los tests muestran el bloqueo aunque cambie la cabecera de IP.

**Estado:** T4 completado. Dos revisiones independientes y 13 pruebas PostgreSQL aprobadas. Commit local b4b3d02. Validar cadena de proxies antes del despliegue (T6/T8).

## T5. Entradas y salidas
- En `app.js`, escapá todo dato de usuario antes de usar `innerHTML`, incluidas comillas, y sacá los `onclick` que interpolan nombres.
- En la exportación a Excel, evitá que un texto que empieza con `=`, `+`, `-` o `@` se interprete como fórmula.
- JSON inválido o con tipos incorrectos devuelve 400, no 500.

**Listo cuando:** un paciente llamado `<img src=x onerror=alert(1)>` se ve como texto y uno llamado `O'Brien` funciona.

**Estado:** T5 completado. 16 pruebas y revisión independiente aprobadas. Commit local 9457aad.

## T6. Backend listo para Render
- `render.yaml`: `rootDir: backend`, plan free, build `pip install -r requirements.txt`, start `gunicorn wsgi:app --workers 2 --preload --timeout 60 --bind 0.0.0.0:$PORT`.
- Variables: `FLASK_ENV=production`, `SECRET_KEY`, `DATABASE_URL`, `TZ=America/Argentina/Buenos_Aires`, `PYTHON_VERSION`, `SEED_DEMO`, `DEMO_PASSWORD`.
- Con `SEED_DEMO=true`, cargá datos ficticios y cuentas admin, recepción y médico con `DEMO_PASSWORD`, sin contraseñas fijas en el código, y marcá el onboarding como completado.
- Agregá `/api/ping` sin consulta a la base y usalo como health check.
- `ProxyFix` se aplica a nivel de módulo (hoy solo corre con `python app.py`). Logs a consola. Cookie `SameSite=Lax` y `Secure`. CORS desactivado en producción.

**Listo cuando:** arranca con gunicorn en modo producción contra una base vacía.

**Estado:** T6 aprobado por el revisor independiente. 18 pruebas y arranque Gunicorn en Docker contra esquema vacío confirmados por el titular. Commit local 5132242. T8 debe verificar configuración de proxy real.

## T7. Frontend listo para Netlify
- `frontend/index.html` sin `url_for` ni Jinja. `MEDITURNO_API_URL` queda vacío.
- `netlify.toml`: `publish = "frontend"` y redirect `/api/*` → `https://SERVICIO.onrender.com/api/:splat`, status 200, force.
- Render gratis tarda cerca de un minuto en despertar y el proxy de Netlify corta a los 26 segundos: al cargar, reintentá `/api/ping` hasta 90 segundos mostrando "Iniciando el servidor…".

**Listo cuando:** la pantalla de espera aparece con el backend apagado y desaparece al encenderlo.

**Estado:** T7 aprobado por el revisor independiente, sin Críticos ni Altos. El titular confirmó 19 pruebas; disponibilidad simulada en Edge. Commit 24ef9b1. Validación de arranque real confirmada en T8, con corrección en 1dd435f.

## T8. [HUMANO] Publicar
1. GitHub: conservar el repositorio **privado** (no es necesario exponer código para desplegar); hacer push.
2. Neon: crear el proyecto y copiar la conexión *pooled*.
3. Render: crear un Blueprint desde el repo y cargar las variables.
4. Poner la URL real de Render en `netlify.toml`, commit y push.
5. Netlify: importar el repo.

Codex me guía en cada paso. No le paso secretos por el chat.

**Listo cuando:** funciona `https://MI-SITIO.netlify.app/api/ping`.

**Estado:** T8 completado (3e38385 y 1dd435f), proxy, arranque y login verificados en Netlify privado. Conexión pooled Neon y APP_ORIGIN configurados.

## T9. Verificación y entrega
- En una ventana de incógnito: login con los tres roles, crear y cancelar un turno, subir un adjunto y exportar a Excel.
- `README.md`: enlace a la app, qué hace, arquitectura, aviso de que la primera carga tarda cerca de un minuto y cómo correrlo localmente.
- Última pasada del `revisor` sobre todo el proyecto, sin Críticos ni Altos abiertos.

**Listo cuando:** la app funciona desde una computadora que nunca la abrió.

**Estado:** 19 pruebas automatizadas aprobadas; titular confirmó los flujos completos en el entorno privado tras trasladar la base demo a Oregon, conservando la anterior. Auditoría independiente final aprobada para demo ficticia, sin Críticos ni Altos. COMPLETADO: titular habilitó el sitio público y confirmó la verificación en incógnito (pantalla de login, ping y acceso autenticado). Render confirmó GET /api/pacientes sin sesión 401 y login 200. GitHub permanece privado. Aprobado exclusivamente para demo académica con datos ficticios.
