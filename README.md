# GOTURN! — Sistema de gestión médica

Agenda médica académica para gestionar turnos, profesionales, pacientes y adjuntos ficticios. Exclusivamente demostración académica: no apta para datos reales ni uso clínico.

**Aplicación:** https://goturn.netlify.app/ (sitio público; los datos y funciones requieren autenticación y permisos).

## Arquitectura y estado

- Frontend estático (HTML, CSS y JavaScript) en Netlify.
- API Flask con Gunicorn en Render.
- PostgreSQL en Neon, región Oregon, mediante conexión pooled cifrada.
- Proxy del frontend `/api/*` hacia el backend Render. GitHub permanece privado.
- La primera carga puede demorar cerca de un minuto si el backend gratuito está suspendido. La pantalla de espera realiza reintentos y permite volver a intentar.

El titular confirmó las 19 pruebas automatizadas y los flujos de producción privada con los tres roles, creación y cancelación de turnos, adjuntos ficticios y exportación XLSX. Con Render y Neon en la misma región, muestras del Dashboard (API stats) pasaron de 4.3 s a 0.09 s; los tiempos no son una garantía de disponibilidad. La validación final desde incógnito fue confirmada por el titular tras habilitar acceso público, con ping correcto, rechazo 401 de pacientes sin sesión e inicio de sesión exitoso. Auditoría independiente final aprobada para demostración ficticia, sin hallazgos críticos ni altos identificados.

Las cuentas de demostración son `admin`, `recepcion` y `medico1`. La contraseña se entrega al evaluador por un canal privado; no está en el código ni en esta documentación.

## Prueba local (Windows, PowerShell)

Desde la raíz de esta copia de trabajo:

```powershell
cd backend
python -m pip install -r requirements.txt
Copy-Item .env.example .env
```

Editar `backend/.env` localmente: `FLASK_ENV=development`, una `SECRET_KEY` aleatoria y una `DEMO_PASSWORD` propia, de al menos 12 caracteres y no más de 72 bytes. Configurar también `DATABASE_URL` con una base PostgreSQL de desarrollo vacía y propia (nunca datos reales). No copiar claves al chat, al README ni a Git. No utilizar el mismo archivo `.env` para producción.

```powershell
python -c "from app import app, init_db; init_db(); app.run(host='127.0.0.1', debug=False)"
```

Abrir `http://127.0.0.1:5000`. En una base nueva de desarrollo se crean cuentas ficticias `admin`, `recepcion` y `medico1` (también otros médicos demo), con la clave de entorno. El modo local no debe exponerse a Internet.

## Administrador inicial de producción

En una base nueva de producción se exige `SECRET_KEY` válida (al menos 32 caracteres) y `ADMIN_INITIAL_PASSWORD` (12 caracteres como mínimo, 72 bytes como máximo). Se crea una cuenta `admin` con hash bcrypt, sin datos demo. Tras autenticarla, completar el onboarding y cambiar su clave; retirar la variable inicial cuando ya exista un administrador activo. No borrar la base para recuperar acceso. Si una base existente queda sin administrador activo, el arranque se detiene con un mensaje explícito. La creación inicial no modifica usuarios existentes. La aplicación impide desactivar o eliminar al último administrador activo.

Para recuperar una cuenta de administrador desactivada en una base propia, detener el servicio, confirmar la conexión a la base de datos y disponer de un respaldo. Desde `backend/`, ejecutar `python recover_admin.py` en una consola interactiva; solicitará el usuario y una nueva clave sin mostrarla. El comando solo permite recuperar un administrador ya existente y desactivado cuando no hay otro activo. Si la base antigua no contiene ninguna cuenta de administrador, restaurar un respaldo autorizado; no se crea otra cuenta automáticamente. Antes de reiniciar, reemplazar la SECRET_KEY por una nueva clave aleatoria para invalidar las sesiones anteriores. No exponer la recuperación por CLI ni compartir credenciales.

## Pruebas locales

Instalar dependencias de desarrollo: `python -m pip install -r backend/requirements-dev.txt`.
Configurar `TEST_DATABASE_URL` en el entorno con una base PostgreSQL exclusiva de prueba (local o rama de desarrollo), nunca producción. No compartir ni guardar la URL en Git.

```powershell
python -B -m pytest backend/tests -q --tb=short -p no:cacheprovider
```

Las pruebas crean y eliminan esquemas únicos. Los backups de archivos SQLite ya no existen en la interfaz; PostgreSQL gestiona sus respaldos fuera de la aplicación. Fechas y timestamps permanecen como texto en el formato anterior; la zona horaria de los timestamps es la de la sesión PostgreSQL.

## Adjuntos (T2)

Los adjuntos nuevos se almacenan en una columna BYTEA de PostgreSQL, no en el disco del servidor. Se admiten PDF, JPG, PNG y WEBP mediante validación por firma. El límite de 4 MiB se aplica a la solicitud HTTP completa, incluido el multipart, por lo que el tamaño máximo efectivo del archivo es ligeramente inferior. Las descargas no se incluyen en las respuestas JSON ni se deben almacenar en caché.

La migración añade la columna sin borrar registros ni tocar archivos antiguos. Si existiera un adjunto de T1 referenciado por ruta, conservar su archivo y volver a cargarlo desde un respaldo autorizado; la aplicación no intenta abrir rutas antiguas. La eliminación del adjunto conserva la entrada clínica y está disponible a administradores y médicos autorizados, según T3.

Las pruebas de T0 utilizaron bases temporales y claves aleatorias; no se iniciaron servicios públicos.


## Permisos (T3)

- Administrador: acceso a historial y adjuntos de todos los pacientes.
- Médico: acceso clínico solo a pacientes con los que tiene un turno no cancelado; gestión de turnos, disponibilidad y notificaciones propios.
- Recepción: gestión administrativa y eliminación de pacientes sin dependencias, sin acceso a historial y adjuntos.
- La sesión se valida en cada solicitud. Desactivar, reactivar o eliminar un usuario revoca sus sesiones previas; tras actualizar desde T2, los usuarios deberán autenticarse nuevamente. La migración es automática durante la inicialización del backend. Ejecutarla antes de usar la recuperación por consola en una base anterior.


## Protección del acceso (T4)

Las cuotas se guardan en PostgreSQL y cuentan intentos exitosos y fallidos en ventanas de 15 minutos. Login, restablecimiento y cambio autenticado: hasta 5 por usuario y 30 por IP en cada operación; solicitud de recuperación: 3 por usuario y 20 por IP. El bloqueo devuelve 429 con tiempo restante. Las cuotas independientes no se reinician al acertar una contraseña ni al modificar cabeceras del cliente.

La respuesta de solicitud de recuperación es genérica; los códigos vencen a los 15 minutos, son de un solo uso, se consultan exclusivamente desde administración y no aparecen en logs. Cambiar/restablecer una contraseña invalida versiones de sesión previas.

TRUSTED_PROXY_HOPS=0 es el valor seguro por defecto (no confiar en X-Forwarded-For). Antes del despliegue se debe confirmar la topología real del proxy, asegurar el camino confiable y verificar las cuotas desde clientes distintos.


## Entradas y salidas (T5)

Los valores de usuario se muestran escapados en HTML/atributos, incluidos nombres con apóstrofos. Las rutas que consumen JSON rechazan objetos y tipos inválidos con 400; las exportaciones XLSX guardan texto como texto incluso cuando comienza por un signo de fórmula. Los errores internos no exponen detalles SQL.

La suite T5 incluía 16 pruebas, entre ellas un navegador Edge headless en perfil temporal y API ficticia, además de integración PostgreSQL. Si Edge no está instalado, la prueba de navegador se omite y debe verificarse por separado. T6 agregó cookies seguras y protección CSRF; los flujos autorizados fueron comprobados en T9.


## Backend Render (T6)

El Blueprint `render.yaml` utiliza Gunicorn con dos workers, preload y `/api/ping` como health check sin acceso a PostgreSQL. La aplicación mantiene horarios Argentina y utiliza cookies Secure/HttpOnly/SameSite=Lax en producción; CORS está desactivado. APP_ORIGIN debe ser el origen HTTPS exacto del sitio Netlify (sin ruta); las operaciones de escritura requieren Origin coincidente. El valor TRUSTED_PROXY_HOPS=0 permanece hasta comprobar la infraestructura real.

Configurar DATABASE_URL, APP_ORIGIN y DEMO_PASSWORD en el panel de Render; SECRET_KEY se genera por el proveedor. SEED_DEMO=true carga únicamente datos ficticios en una base vacía y marca el onboarding terminado. Cambiar a false para una base no demo y definir ADMIN_INITIAL_PASSWORD cuando deba crearse el administrador inicial. Nunca cargar datos reales. No publicar credenciales ni URL de conexión. Los logs de producción se consultan en Render.

Pruebas T6: 18 aprobadas y smoke Gunicorn Linux con esquema PostgreSQL aislado. Despliegue externo verificado durante T8 y T9.

## Frontend Netlify (T7)

El directorio `frontend/` se publica como sitio estático. La API se solicita al mismo origen mediante el proxy de `netlify.toml`. El destino se configuró como `https://goturn-api.onrender.com/api/:splat` en T8. Mantener MEDITURNO_API_URL vacío.

La primera carga puede demorar cerca de un minuto si Render está suspendido. La pantalla de espera reintenta /api/ping durante hasta 90 segundos y permite reintentar manualmente. La suite tiene 19 pruebas, incluyendo dos pruebas Edge con API simulada. La integración real fue confirmada en el entorno privado durante T8/T9.
