# Pendientes

## T0 — bloqueo de seguridad

- **Histórico:** el titular limpió las ramas activas. Backups, reflog y cachés no se han purgado. Si se reutilizaron claves demo, revocarlas o rotarlas antes de publicar.
- **Medio:** corregido el caso del último administrador activo. Las operaciones de desactivar/eliminar se rechazan cuando dejarían el sistema sin administrador. La recuperación local explícita permite reactivar exclusivamente una cuenta de administrador ya existente y desactivada, si no queda otro activo. Antes de reiniciar tras recuperar, rotar `SECRET_KEY` para invalidar sesiones anteriores. T3 aprobado por revisión independiente; pendiente commit local.
- **Proceso:** T0 aprobado por el revisor y commit local 02611ad. No publicar código hasta completar los controles de despliegue.

## Antes de publicar

- T3, T4 y T5 aprobados para desarrollo local; completar controles de despliegue según PLAN_CODEX.md.
- Completar T6–T9 y verificar dependencias; mientras tanto solo usar datos ficticios en una prueba local aislada.


## T1 — Observaciones para etapas posteriores

- El caso DNI ausente, vacío o nulo fue corregido en T1 y tiene comprobaciones de regresión; el titular confirmó la última ejecución y se guardó el commit local 929430a.
- T4: límites concurrentes revisados y aprobados. T3: permisos/sesiones revisados y aprobados. Queda verificar consistencia de reservas superpuestas concurrentes (el índice parcial protege el mismo inicio, no intervalos diferentes), fuera del alcance de permisos.
- T5: saneamiento de errores de entrada y detalles SQL en logs implementado y revisado; T6: alinear zona horaria de la sesión PostgreSQL con la aplicación.


## T3 - Observaciones de cierre

- Corregido hallazgo medio: una cookie anterior a la desactivación ya no se acepta al reactivar la cuenta. Se validó con prueba de regresión.
- T4: revocación de sesiones anteriores al cambiar o restablecer contraseñas implementada y probada. El cierre de sesión normal elimina la cookie del navegador actual.
- T3 interpreta turno válido para acceso clínico como turno no cancelado. Se conserva el acceso administrativo de médicos a datos básicos de pacientes para agendar, no al historial sin turno válido.


## T4 - Observaciones para despliegue

- Medio: verificar en T6/T8 la cadena de proxies confiables con Netlify/Render antes de publicar. TRUSTED_PROXY_HOPS=0 ignora cabeceras, pero puede agrupar IP de proxy y aplicar cuotas compartidas; no aumentar el valor por inferencia ni permitir una vía directa que eluda el proxy confiable. Probar cabeceras falsas en la infraestructura real.
- Medio: la respuesta HTTP de recuperación es idéntica exista o no el usuario, pero las escrituras PostgreSQL pueden producir una diferencia residual de latencia. Las cuotas limitan muestras; no se agregaron pausas artificiales ni se crean tokens de cuentas ficticias. Evaluar mediciones con datos ficticios antes de despliegue; no afirmar indistinguibilidad temporal.
- Bajo: T5 corrigió la validación de creación de usuarios (128 caracteres en username y máximo 72 bytes para contraseña bcrypt).


## T5 - Bloqueo de publicación y pruebas posteriores

- Alto preexistente de CSRF: corregido en T6 con SameSite=Lax, Secure, HttpOnly, CORS desactivado y verificación de Origin. Pruebas negativas y revisión independiente aprobadas; verificar comportamiento real del proxy en T8.
- El navegador de prueba usa DOM y JS reales pero una API ficticia. T7/T9 deben comprobar la integración frontend/backend real, incluyendo nombres especiales y permisos.


## T6 - Controles de despliegue

- T6 aprobado localmente (18 pruebas y smoke Gunicorn). Confirmar DSN pooled Neon, forwarding de Origin, cookie desde el dominio Netlify, cabeceras falsas e IP real/valor seguro de TRUSTED_PROXY_HOPS en T8 antes de habilitar uso.
- Las cuentas demo comparten la contraseña por requisito académico, configurada solo por entorno. No divulgarla en código, README público ni logs. Usar únicamente información ficticia.
- Los logs de producción se consultan en la consola de Render, no en disco ni en el panel de logs local.

## T7 - Validación de despliegue

- Medio: tras un ping válido, la pantalla espera también /api/health y /api/auth/me, sin timeout explícito. El plazo de 90 s limita el ping, no esas peticiones; Netlify acota las solicitudes al proxy. Verificar en T9 con infraestructura real, incluyendo servicio sin base disponible, y añadir timeout si la espera resulta excesiva.
- Bajo: comprobar agotamiento de los 90 segundos, botón Reintentar y arranque frío real en T9. La prueba automatizada verifica disponibilidad simulada.
- T8: reemplazar render-service.invalid en netlify.toml por la URL HTTPS real de Render antes de importar el sitio en Netlify.

## T9 - Observaciones de auditoría y cierre

- Las pruebas de integración y de aplicación privada están aprobadas. Auditoría final independiente no detectó Críticos ni Altos para el contexto de datos ficticios. Verificación de acceso en incógnito completada por el titular tras hacer público Netlify: ping correcto, pacientes sin sesión rechazados con 401 (confirmado por Render) y acceso autenticado exitoso. Los tres roles se verificaron asimismo en el entorno privado activo.
- Medio: se mantiene TRUSTED_PROXY_HOPS=0; no confiar en cabeceras de IP sin validar la cadena de proxies. Las cuotas pueden agregarse y bloquear temporalmente a visitantes legítimos. No se considera validada la separación real de IP de cliente.
- Medio: el permiso clínico por turno no cancelado del propio médico cumple el diseño de la demo, pero un médico puede crear un turno con un paciente ajeno. Revisar el modelo de autorización antes de siquiera considerar datos reales.
- Mantener las credenciales de demo en privado y rotarlas al finalizar la evaluación. No cargar datos médicos reales; no publicar el repositorio si no es requerido.
- La base activa demo está en Oregon con Render; se dejó la base previa de São Paulo intacta. No borrar respaldos sin decisión del titular.
