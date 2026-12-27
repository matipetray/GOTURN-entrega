# Revisiones de seguridad de GOTURN!

## T0 — Segunda auditoría independiente (26/12/2026)

**Resultado: NO APROBADO.** T0 continúa abierto. No publicar.

- Primera auditoría y correcciones: informadas por el responsable del proyecto; no se dispone del informe original en esta copia.
- Segunda auditoría: ejecutada por el subagente `revisor`, de forma independiente y sin modificar el proyecto. Inspeccionó los archivos nuevos y el ZIP versionado. No se pudo preparar `git add -N .` porque `.git` está protegido contra escritura; los archivos nuevos se revisaron directamente.
- Base Git local: `a1c40efb05dd4dad72d6880bd4d250f5e8934ebc`, rama `main`. Graphify confirma ese commit, pero solo indexa tres nodos y no cubre el código nuevo sin seguimiento. No sustituye esta auditoría.

### Evidencia de pruebas

Pruebas del agente principal en copia temporal aislada de `backend/` y `frontend/`, usando bases SQLite vacías, contraseñas generadas aleatoriamente y sin imprimirlas. El revisor corroboró de forma independiente el arranque en producción con una base aislada.

| Verificación | Resultado |
|---|---|
| `.gitignore`: excluye `.env`, bases, logs, backups y uploads | OK |
| Producción sin clave inicial o con clave corta: rechaza y no crea usuarios | OK |
| Creación de un único admin activo, bcrypt, sin médicos ni pacientes demo | OK |
| GET `/` y `/api/health` | 200 |
| Onboarding anónimo | 401 |
| Login del administrador inicial | 200 |
| Reinicio sin clave inicial: conserva el administrador y permite el login | OK |
| Desarrollo: login admin, recepción y médico; emails ficticios | OK |
| Búsqueda de claves generadas en salida y logs de prueba | Sin coincidencias |

### Hallazgos de la segunda auditoría

| Severidad | Hallazgo | Estado |
|---|---|---|
| Alto T0 | El ZIP `mediturno_comercial_v3.zip`, presente en HEAD `a1c40ef`, contiene cinco contraseñas literales de demostración en `mediturno_capacitor/app.py:575–579` y referencias a credenciales en `README_CAPACITOR.md:11,114,122` del ZIP. | Abierto: retirar del seguimiento y resolver el historial con autorización del propietario. Revocar o rotar cualquier credencial que se hubiera reutilizado. |
| Medio T0 | Si `admin` existe desactivado, el intento de creación choca con la unicidad del nombre (`backend/app.py:622–636`) y se interrumpe el arranque. No reactiva automáticamente la cuenta. | Pendiente; recuperación segura por definir. |
| Medio T0 | Faltaban archivos auxiliares WAL/SHM y variantes de journal de SQLite, además de patrones de llaves. | Patrones añadidos a `.gitignore`; el ZIP se agregó como exclusión preventiva, pero sigue versionado. |
| Alto T3 | Permisos de historial y adjuntos y revalidación de cuenta/sesión insuficientes (`backend/app.py:1572–1591,1710–1729,2528–2586`). | Planificado en T3; bloquea publicación. |
| Alto T4 | Recuperación y reset sin controles suficientes; enumeración de usuarios e IP confiada desde cabecera (`backend/app.py:48–52,1275–1328,1983–2004`). | Planificado en T4; bloquea publicación. |
| Alto T5 | Datos interpolados sin escapar en `innerHTML` (`frontend/static/js/app.js:255–260`). | Planificado en T5; bloquea publicación. |

No se realizó una auditoría de dependencias contra un lockfile ni una prueba de despliegue; no existe lockfile en esta copia. No se certifica seguridad integral. No se hizo commit, push ni reescritura de historial. La carpeta original quedó intacta.

**Criterio de cierre T0:** la app local responde, pero no se cumple todavía la ausencia de credenciales versionadas. Tras resolver el histórico, repetir revisión independiente sobre el diff completo y recién entonces evaluar el commit local.


## T0 — Tercera revisión independiente (26/12/2026)

- El titular autorizó el saneamiento y confirmó que conserva respaldos. Se retiró el ZIP de la copia de trabajo. El índice y HEAD continúan referenciándolo; no se modificó el historial, ya que `.git` no permite escritura en este entorno.
- Se impide desactivar o eliminar al último administrador activo mediante una transacción SQLite. La inicialización no crea ni reactiva usuarios en una base existente sin administrador activo. Se incorporó recuperación explícita por consola, limitada a administradores previamente desactivados cuando no hay otros activos; sin ruta HTTP ni registro de contraseñas.
- RED: la prueba falló al intentar desactivar al único administrador; GREEN: `python -B backend/tests/test_admin_bootstrap.py` pasó. Se verificaron recuperación, rechazo de claves inválidas, login, reinicio, ausencia de secretos en logs y acceso a la raíz y health check; con dos administradores se puede retirar uno.
- El subagente `revisor_t0_3` aprobó la corrección en alcance local sin nuevos hallazgos altos o críticos. Corroboró rechazo de recuperación de recepcionista inactivo y conservación de su rol, hash y estado. Confirmó que queda pendiente la revocación de sesiones T3.
- Si una base antigua tiene usuarios pero ningún registro administrador, el sistema falla de forma segura. La recuperación local no crea una cuenta; requiere restaurar un respaldo autorizado. Tras una recuperación, rotar `SECRET_KEY` con el servicio detenido antes de reiniciar.
- **T0 continúa NO APROBADO** por el ZIP histórico. No fue posible preparar el índice, hacer commit ni limpiar el historial. No hubo push. Deben rotarse las claves antiguas si fueron reutilizadas; no se accedió a cuentas ni datos reales.


## T0 ? Verificaci?n de cierre del hallazgo Alto (26/12/2026)

El propietario conserv? la copia de trabajo y restableci? `main` al commit inicial `00c881c`. La captura de PowerShell confirma la actualizaci?n forzada protegida por lease de GitHub, desde `a1c40ef` hasta `00c881c`; no se public? el c?digo nuevo. Las referencias locales `main`, `origin/main` y `origin/HEAD` coinciden. `git log --all -- mediturno_comercial_v3.zip` no presenta resultados y el diff real de 16 archivos no incluye el ZIP.
 
El revisor independiente confirm? que el hallazgo Alto del ZIP est? cerrado en las referencias activas locales, no detect? credenciales en el diff y pas? la prueba de administrador con `python -B -m unittest discover -s backend/tests -v`. No pudo consultar directamente el remoto por la pol?tica de red. El objeto antiguo sigue en el reflog local y podr?a persistir en copias, backups o cach?s: no certificamos purga f?sica. Todo valor que haya sido reutilizado deber? revocarse o rotarse. Tres espacios/l?neas al final de archivos no bloquean T0.
 
**Dictamen de cierre:** aprobado en las referencias activas y diff local; pendiente commit manual por el propietario. La publicaci?n de c?digo contin?a prohibida hasta cerrar T3?T5 y dem?s controles de entrega. No se cambi? la carpeta original.


## T1 — Migración a PostgreSQL (26/12/2026)

Base: commit local T0 `02611ad`. Se migró Flask a psycopg 3, conexión `DATABASE_URL`, parámetros `%s`, filas por nombre, columnas identity, `RETURNING id`, migraciones de columnas, búsquedas ILIKE y fechas como texto. El índice parcial permite reservar de nuevo un horario cancelado. Borrados con claves foráneas devuelven 400 y se protege el historial asociado. Se eliminaron BackupManager, rutas y pantalla de backups.

Las pruebas pytest usan esquemas únicos aislados en PostgreSQL 16 de prueba. El titular informó **3 pruebas aprobadas** y preparó el diff completo. Se verificaron sintaxis, ausencia de sqlite3 en archivos Python, exclusión de la conexión privada por Git y `git diff --check`. El agente no puede conectar a Docker ni al puerto local por política de permisos; la evidencia de ejecución de integración procede del titular.

Revisor independiente `revisor_t1`: aprobado para desarrollo local, sin hallazgos críticos ni altos nuevos. Hallazgo medio: actualizar paciente sin DNI podía provocar NotNullViolation y respuesta 500. Se corrigió con validación previa y se ampliaron las pruebas existentes para DNI ausente, vacío y nulo; falta confirmar la repetición contra PostgreSQL. Los riesgos preexistentes de permisos, sesiones, rate limiting y XSS siguen pendientes en T3–T5. Configurar zona horaria coherente en T6 y evitar detalles sensibles en errores de producción.

**Cierre:** pendiente última ejecución de la suite tras la corrección del DNI y commit local del titular. No publicar código.


**Cierre T1:** el titular confirmó las tres pruebas aprobadas después de la corrección y realizó el commit local `929430a`. No se publicó código.


## T2 — Adjuntos en PostgreSQL (26/12/2026)

Base: commit local T1 `929430a`. Implementado `archivo_datos BYTEA` mediante migración aditiva; eliminación de lectura/escritura de adjuntos en disco. Carga/reemplazo atómicos, firmas permitidas, límite HTTP de 4 MiB incluido multipart y rechazo 413 JSON. Descarga mediante bytes con `Cache-Control: no-store`. Los metadatos JSON no contienen bytes ni rutas. El administrador puede quitar el adjunto sin borrar la entrada clínica.

El titular confirmó **6 pruebas PostgreSQL aprobadas**: regresiones T0/T1, persistencia en nueva instancia Flask, reemplazo, rechazo de archivo vacío/inválido/excesivo, eliminación y migración aditiva con referencias históricas conservadas. La comprobación de reinicio fue una nueva instancia Flask con el mismo esquema, no un proceso del servidor reiniciado. El entorno del agente no permite conexiones TCP locales.

Revisor independiente `revisor_t2`: **APROBADO para desarrollo local**, sin hallazgos críticos, altos ni medios nuevos bloqueantes. Revisó el diff real y `git diff --check` limpio. Las firmas no sustituyen análisis de malware; las rutas históricas requieren volver a cargar desde respaldo. T3 completará permisos y pruebas negativas por rol de todas las operaciones.

Pendiente commit local del titular. No se publicó código.


**Cierre T2:** commit local `6355826`; seis pruebas aprobadas. No se publicó código.

## T3 - Permisos y sesiones (26/12/2026)

Base: commit T2 `6355826`. Se restringieron todas las operaciones del historial y adjuntos a administradores o médicos con al menos un turno no cancelado con el paciente. Recepción no tiene acceso clínico; solo administración y recepción pueden eliminar pacientes. El médico solo gestiona sus propios turnos y disponibilidad; búsqueda global y notificaciones filtradas. Los datos administrativos de pacientes siguen disponibles para agendar. La interfaz oculta acciones no autorizadas y maneja respuestas 401 y 403.

Primera revisión independiente `revisor_t3`: sin hallazgos críticos ni altos; hallazgo medio por reutilización de cookies al reactivar una cuenta. Corregido mediante migración aditiva `version_sesion` y validación de usuario activo y versión en cada request. Activar/desactivar y recuperación incrementan la versión; borrar usuario invalida la sesión. Cookies de versiones anteriores al cambio requieren iniciar sesión nuevamente.

Segunda revisión independiente `revisor_t3_2`: APROBADO, sin hallazgos críticos, altos ni medios nuevos en T3. Revisó diff completo y regresión de cookie guardada antes de desactivación y reproducida tras reactivación (401). El titular confirmó nueve pruebas PostgreSQL aprobadas antes y después de la corrección. Se verificaron colección y `git diff --check`. El agente no dispone de conexión local a PostgreSQL; pruebas de integración ejecutadas por el titular. Pendiente revisión de revocación por cambio/reset de contraseña en T4 y escape de datos en T5. Antes de recuperar por CLI una base anterior, ejecutar la migración de la versión T3.

**Cierre:** revisión aprobada, pendiente commit local del titular. No se publicó código.


**Cierre T3:** commit local `1b5fbf3`. No se publicó código.

## T4 - Login y recuperación de contraseñas (26/12/2026)

Base: T3 `1b5fbf3`. Se reemplazó el limitador por cuotas PostgreSQL de 15 minutos, persistentes, atómicas y separadas por operación y por usuario/IP. Se cuentan solicitudes exitosas y fallidas. Login, reset y cambio autenticado: 5 por usuario y 30 por IP; solicitud de recuperación: 3 por usuario y 20 por IP. Respuesta 429 con Retry-After, sin confiar en X-Forwarded-For por defecto. Configuración TRUSTED_PROXY_HOPS=0 hasta verificar la cadena en despliegue.

La recuperación tiene cuerpo y estado iguales para cuentas existentes/no existentes; códigos de un solo uso, serialización por fila de usuario y revocación de sesiones anteriores tras cambio/reset de contraseña. El flujo de cambio mantiene solo la sesión actual mediante versión nueva. El código de recuperación no se cachea. Se evita sobrescribir una contraseña modificada concurrentemente al migrar hashes legacy.

Primera revisión independiente `revisor_t4`: sin críticos ni altos; hallazgos medios: cambio autenticado sin cuota, diferencia temporal de login/recuperación y riesgo operativo de IP compartida por proxy. Se corrigió la cuota autenticada y se agregó bcrypt ficticio para igualar el coste de login inexistente/inactivo o legacy. Las diferencias residuales de tiempo en recuperación y validación de proxies están en PENDIENTES.md.

Segunda revisión independiente `revisor_t4_2`: APROBADO para desarrollo local, sin críticos ni altos ni nuevos medios bloqueantes. El titular confirmó 13 pruebas PostgreSQL aprobadas antes y después de las correcciones, con concurrencia, bloqueo pese a cabecera IP manipulada, límites por usuario/IP, respuesta genérica, uso único de código y revocación. Se verificaron colección y `git diff --check`. La ejecución de integración fue realizada por el titular.

**Cierre:** pendiente commit local del titular. No se publicó código.


**Cierre T4:** commit local `b4b3d02`. No se publicó código.

## T5 - Entradas y salidas (26/12/2026)

Base: T4 `b4b3d02`. Se aplicó escape HTML de texto, ampersands y ambas comillas en valores de formularios, tablas, agenda, historial, búsqueda, notificaciones, usuarios, consultorios, mensajes y exportación PDF. Los nombres ya no se interpolan en código JavaScript de onclick: se transmiten como datos del DOM. La búsqueda resalta coincidencias escapando partes antes de construir las etiquetas mark.

Se validan objetos JSON, tipos de campos conocidos, IDs, fechas, horarios, caracteres de control y límites de credenciales en rutas que reciben JSON; las rutas de autenticación conservan las cuotas. Las rutas sin cuerpo no interpretan JSON. Los errores inesperados devuelven 500 genérico sin registrar detalles SQL o parámetros de excepciones; esta regresión fue probada. La exportación XLSX marca las celdas de datos de texto explícitamente como string, incluyendo prefijos =, +, - y @, sin alterar el valor visible.

El titular confirmó 16 pruebas aprobadas: 15 con PostgreSQL y una en Edge headless con el DOM y JavaScript reales y API ficticia (nombre con etiqueta HTML literal, apóstrofe, atributos, clic, búsqueda e historial). El agente verificó colección y diff limpio; su navegador local no inició por restricción GPU. No se realizó prueba end-to-end con infraestructura de producción.

Revisor independiente `revisor_t5`: APROBADO para desarrollo local, sin críticos ni altos nuevos. Detectó riesgo Alto preexistente de producción por cookie SameSite=None y operaciones con sesión sin control CSRF. Queda como bloqueo expreso de publicación, a corregir en T6 según el plan (SameSite=Lax/Secure, CORS desactivado y prueba de solicitudes cruzadas). Las rutas sin cuerpo no interpretan JSON; el criterio de validación se aplica a las rutas que reciben JSON.

**Cierre:** pendiente commit local del titular. No se publicó código.


**Cierre T5:** commit local `9457aad`. No se publicó código.

## T6 - Backend listo para Render (27/12/2026)

Base: T5 `9457aad`. Blueprint render.yaml con rootDir backend, dos workers Gunicorn, preload, health check /api/ping y variables de entorno. Se eligió una versión Python completa (3.14.10) y rango Gunicorn compatible con ramas soportadas según documentación del proveedor consultada. No se guardaron secretos: Render genera SECRET_KEY y solicita DATABASE_URL, APP_ORIGIN y DEMO_PASSWORD.

SEED_DEMO explícito solo inicializa datos ficticios en esquema vacío, con bloqueo de usuarios, contraseña recibida por entorno, roles y onboarding completado; nunca sobrescribe cuentas. Zona horaria Argentina en Python y transacción PostgreSQL, compatible conceptualmente con un pool transaccional. Logs a consola en producción. Ping no consulta la base incluso con cookie presente. Producción utiliza Secure, HttpOnly, SameSite=Lax, sin CORS y valida Origin exacto para mutaciones; Cache-Control: no-store en API.

El titular confirmó 18 pruebas aprobadas (17 PostgreSQL y una Edge) y smoke Gunicorn Linux en Docker contra esquema aislado y vacío con login de los tres roles. Se verificó colección y diff limpio. No se probó aún infraestructura externa.

Revisor independiente `revisor_t6`: APROBADO, cero críticos y altos. El riesgo CSRF preexistente de T5 queda corregido y probado localmente. Hallazgo medio operativo: validar en T8 forwarding, cookies, DSN pooled e IP de clientes a través del proxy real; por defecto TRUSTED_PROXY_HOPS=0 evita confianza ciega pero puede compartir cuota. Mantener contraseña demo en privado y solo datos ficticios.

**Cierre:** pendiente commit local del titular. No se publicó código.

**Cierre T6:** commit local `5132242`; 18 pruebas y smoke Gunicorn aprobados.

## T7 - Frontend listo para Netlify (27/12/2026)

Base: T6 `5132242`. Rutas estáticas sin Jinja, API relativa al sitio, proxy forzado de Netlify en `netlify.toml`. La URL reservada `render-service.invalid` es intencional y debe reemplazarse por la URL HTTPS real de Render durante T8. No se publicaron servicios ni secretos.

La pantalla de arranque espera una respuesta válida de /api/ping durante hasta 90 segundos, con peticiones individuales abortables, sin caché y sin credenciales. Si se agota el plazo, permite reintentar. Tras la disponibilidad del backend se comprueba la sesión y se muestra la interfaz habitual.

El titular confirmó 19 pruebas aprobadas y ejecutó git add -N. La prueba adicional de Edge usa el DOM y JS reales con API simulada, verifica el estado inicial, reintento tras 503 y desaparición de la espera al recibir una respuesta positiva; la comprobación con infraestructura real queda en T9. Verificada sintaxis JS, TOML y diff limpio.

Revisor independiente `revisor_t7`: APROBADO, sin Críticos ni Altos. Medio: /api/health y /api/auth/me posteriores al ping no tienen timeout explícito, por lo que pueden extender la espera; registrado para T9, dado que el plazo de T7 corresponde al ping y el proxy Netlify aplica un límite. Bajo: probar agotamiento del plazo y reintento manual durante T9.

**Cierre:** pendiente commit local del titular. T8 es una tarea humana; no se publicó código.

**Cierre T7:** commit local 24ef9b1, titular confirmó 19 pruebas y realizó push a su repositorio privado.

## T8 - Despliegue: corrección de arranque (27/12/2026)

Titular configuró Neon, Render y Netlify desde su repositorio privado por seguridad (el código no necesita ser público para servir la aplicación). Render pasó a estado live al corregir la cadena PostgreSQL completa con contraseña y SSL. URL Render incorporada en commit 3e38385. El titular confirmó /api/ping a través de Netlify, pero la interfaz privada agotó la espera.

Se cambió credentials de omit a same-origin únicamente en la solicitud GET /api/ping para permitir cookies del acceso al mismo origen sin enviarlas a destinos cruzados. El ping no utiliza sesión ni PostgreSQL y conserva no-store y timeout. La prueba de navegador simula un proxy privado que rechaza la solicitud sin esa configuración. Titular confirmó 19 pruebas aprobadas.

Revisor independiente revisor_t8: APROBADO; cero Críticos, Altos y Medios. La explicación por cookie es plausible y pendiente de validación en Netlify real; la prueba mock no garantiza la resolución en producción. Diff limpio. Pendiente commit, push y confirmación de funcionamiento del titular.

**Cierre T8:** commit 1dd435f publicado en GitHub privado. El titular confirmó ping vía Netlify, pantalla de inicio y login de los tres roles en producción privada. URL de la aplicación: https://goturn.netlify.app/. Queda pendiente la validación pública en T9.

## T9 - Corrección de Logs y latencia observada (27/12/2026)

El titular verificó login administrador, recepción y médico; reportó lentitud y error de JSON en la pantalla Logs. Render MCP confirmó GET de 3,5 a 4,3 s y login de 7,2 a 8,8 s en las muestras; Render está en Oregon y Neon en São Paulo, además cada consulta abre una conexión nueva. Causa de latencia probablemente multifactorial; no se realizaron mediciones comparativas tras co-ubicar servicios.

En producción la aplicación informa que los logs están en la consola Render, sin consultar el archivo local. La interfaz muestra un mensaje comprensible si el proxy devuelve una respuesta no JSON. El titular confirmó las 19 pruebas. Revisor independiente revisor_t9_logs: APROBADO, cero Críticos, Altos y Medios. Pendiente despliegue y validación real. La base actual no se modificó.

## T9 - Auditoría final y entrega (27/12/2026)

Corrección de Logs publicada (9445335). Titular creó un proyecto Neon vacío en Oregon, conservando São Paulo como respaldo y cambiando DATABASE_URL en Render, sin publicar credenciales. Render MCP confirmó estado live y mejora en muestras de /api/stats de 4326 a 92 ms, /api/turnos/hoy de 3529 a 67 ms y login de 8821 a 1722 ms (muestras de operaciones, no promedio ni garantía). Titular confirmó mejora perceptible, consultorio ficticio, creación/cancelación de turno, carga de adjunto ficticio, exportación XLSX y login de los tres roles en la nueva base.

Revisor independiente revisor_final_t9: APROBADO exclusivamente para demostración académica ficticia. Cero Críticos y Altos identificados. Revisó proyecto completo, autenticación, cookies, Origin/CSRF, roles, XSS, validación de adjuntos, límites, historial Git y archivos ignorados. Confirmó 19 pruebas recolectadas, sintaxis JS y diff limpio; ejecución exitosa y pruebas de aplicación confirmadas por titular. No identificó secretos versionados en referencias activas ni ZIP histórico.

Medios: TRUSTED_PROXY_HOPS=0 mantiene defensa frente a cabeceras manipuladas, pero puede compartir cuota por IP; no ampliar confianza sin comprobar cadena. La relación médico/paciente por turno no cancelado cumple el diseño T3, pero el médico puede crear un turno propio con paciente ajeno; no se garantiza privacidad clínica real. Contraseña demo compartida solo por canal privado, rotar después de la evaluación. Observaciones en PENDIENTES.md.

README y plan actualizados; GitHub queda privado. Aprobada la habilitación del sitio Netlify para evaluación, con datos ficticios. Pendiente verificación incógnito sin sesión de Netlify: ping público, 401 de datos sin sesión, acceso y comprobación de los tres roles. Titular habilita acceso público; no se considera entrega cerrada hasta verificarlo.

**Cierre definitivo T9 (27/12/2026):** titular habilitó acceso público en Netlify y confirmó desde incógnito pantalla de login, ping, rechazo de consulta sin autenticación y acceso normal. Render MCP confirmó GET /api/pacientes 401 sin sesión, POST /api/auth/login 200 y GET /api/pacientes autenticado 200. Auditoría final y documentación registradas en commit 64ae3c7. No se hizo público el código fuente. Proyecto completo T0–T9 para evaluación académica con datos ficticios; conservar las observaciones y no emplear para datos clínicos reales.

## Post-T9 - Marca GOTURN! (27/12/2026)

Se actualizó el nombre visible en login, recuperación, menú, título, onboarding, privacidad, reportes de impresión y XLSX, nombre del archivo XLSX, documentación y configuración inicial de nuevas bases demo. Se conservan los identificadores internos, permisos, rutas y claves de configuración. La pantalla Configuración consulta el endpoint que devuelve el nombre como dato. El nombre persistido de una instalación existente se actualiza manualmente desde Configuración con rol admin; no se modifican pacientes ni turnos.

Titular confirmó 19 pruebas, incluyendo marca en navegador, XLSX y semilla. Revisor independiente revisor_marca: APROBADO; cero Críticos, Altos y Medios. Sintaxis JS y diff limpios. Pendiente despliegue, comprobación del nombre persistido y actualización de la copia pública auditada sin importar historial privado.
