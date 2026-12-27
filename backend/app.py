"""
MediTurno — Sistema de Gestión de Turnos Médicos
Arquitectura Multiagente con Python Flask + PostgreSQL

Paso 1 Capacitor: backend preparado para producción y apps móviles.
"""

import os
import psycopg
from psycopg.rows import dict_row
from psycopg import sql
import re
import bcrypt
import secrets
import logging
import io
import openpyxl
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.utils import get_column_letter
from logging.handlers import RotatingFileHandler
from datetime import datetime, date, timedelta
from zoneinfo import ZoneInfo
from urllib.parse import urlsplit
from functools import wraps

from dotenv import load_dotenv
from flask import Flask, jsonify, request, render_template, session, send_file
from flask_cors import CORS
from werkzeug.utils import secure_filename
from werkzeug.exceptions import HTTPException

# ── Cargar variables de entorno (.env o entorno real del sistema) ──────────
load_dotenv()

app = Flask(
    __name__,
    template_folder="../frontend",
    static_folder="../frontend/static",
    static_url_path="/static"
)

# ── Rate limiter persistente en PostgreSQL ─────────────────────────────────────
# Cuotas independientes por operación, usuario e IP durante 15 minutos.
# Se cuentan solicitudes exitosas y fallidas para no abrir vías de evasión.

class RateLimiter:
    """Cuotas persistentes por operación, IP y usuario; reserva atómica."""
    BLOQUEO_SEG = 15 * 60
    LIMITES = {"login": (5, 30), "recuperar": (3, 20), "reset": (5, 30),
               "cambiar": (5, 30)}

    def consumir(self, operacion, username):
        limite_usuario, limite_ip = self.LIMITES[operacion]
        ip = request.remote_addr or "unknown"
        with get_db() as conn:
            # Borrar filas vencidas en lotes, sin esperar bloqueos de otros requests.
            conn.execute("""
                DELETE FROM auth_intentos WHERE clave IN (
                    SELECT clave FROM auth_intentos WHERE vence <= clock_timestamp()
                    ORDER BY vence LIMIT 100 FOR UPDATE SKIP LOCKED
                )
            """)
        with get_db() as conn:
            # IP siempre primero: una IP agotada no puede crear claves de usuario.
            restantes, segundos = self._consumir(conn, f"{operacion}:ip:{ip}", limite_ip)
            if restantes < 0:
                return -1, segundos
            por_usuario, segundos_usuario = self._consumir(
                conn, f"{operacion}:usuario:{username}", limite_usuario
            )
            return min(restantes, por_usuario), max(segundos, segundos_usuario)

    def _consumir(self, conn, clave, limite):
        fila = conn.execute("""
            INSERT INTO auth_intentos (clave, intentos, vence)
            VALUES (%s, 1, clock_timestamp() + %s * interval '1 second')
            ON CONFLICT (clave) DO UPDATE SET
                intentos = CASE WHEN auth_intentos.vence <= clock_timestamp() THEN 1
                                ELSE LEAST(auth_intentos.intentos + 1, %s) END,
                vence = CASE WHEN auth_intentos.vence <= clock_timestamp()
                             THEN clock_timestamp() + %s * interval '1 second'
                             ELSE auth_intentos.vence END
            RETURNING intentos, GREATEST(1, CEIL(EXTRACT(EPOCH FROM
                (vence - clock_timestamp()))))::integer AS segundos
        """, (clave, self.BLOQUEO_SEG, limite + 1, self.BLOQUEO_SEG)).fetchone()
        return limite - fila["intentos"], fila["segundos"]


_rate_limiter = RateLimiter()

# ── Configuración por entorno ──────────────────────────────────────────────
FLASK_ENV = os.environ.get("FLASK_ENV", "development")
IS_PROD   = FLASK_ENV == "production"
_seed_flag = os.environ.get("SEED_DEMO", "false" if IS_PROD else "true").lower()
if _seed_flag not in ("true", "false"):
    raise RuntimeError("SEED_DEMO debe ser true o false.")
SEED_DEMO = _seed_flag == "true"
APP_ORIGIN = os.environ.get("APP_ORIGIN", "").rstrip("/")
if IS_PROD:
    origen = urlsplit(APP_ORIGIN)
    if (origen.scheme != "https" or not origen.hostname or origen.username or origen.password
            or origen.path or origen.query or origen.fragment):
        raise RuntimeError("Configurar APP_ORIGIN con el origen HTTPS exacto del frontend.")
APP_TZ = "America/Argentina/Buenos_Aires"
_ZONA = ZoneInfo(APP_TZ)


def _ahora():
    return datetime.now(_ZONA).replace(tzinfo=None)


def _hoy():
    return _ahora().date()
# Solo configurar cuando se conoce y controla la cadena de proxies.
# Por defecto no se confía en ninguna cabecera suministrada por el cliente.
TRUSTED_PROXY_HOPS = int(os.environ.get("TRUSTED_PROXY_HOPS", "0"))
if not 0 <= TRUSTED_PROXY_HOPS <= 5:
    raise RuntimeError("TRUSTED_PROXY_HOPS debe estar entre 0 y 5.")
if TRUSTED_PROXY_HOPS:
    from werkzeug.middleware.proxy_fix import ProxyFix
    app.wsgi_app = ProxyFix(app.wsgi_app, x_for=TRUSTED_PROXY_HOPS)

# ── Versión y soporte ──────────────────────────────────────────────────────
APP_VERSION    = os.environ.get("APP_VERSION", "1.0.0")
SOPORTE_EMAIL = os.environ.get("SOPORTE_EMAIL", "")
SOPORTE_WEB = os.environ.get("SOPORTE_WEB", "")

_secret_key = os.environ.get("SECRET_KEY") or (secrets.token_hex(32) if not IS_PROD else "")
_VALORES_INSEGUROS = {"", "cambiar-esto-por-una-clave-secreta-real", "mediturno-dev-insecure-key"}
if IS_PROD and (len(_secret_key) < 32 or _secret_key in _VALORES_INSEGUROS):
    raise RuntimeError(
        "\n\n"
        "  ══════════════════════════════════════════════════════\n"
        "  ERROR: SECRET_KEY no está configurada.\n"
        "  El servidor no puede iniciarse en producción sin una\n"
        "  clave secreta real.\n\n"
        "  Generá una con:\n"
        "    python -c \"import secrets; print(secrets.token_hex(32))\"\n"
        "  y pegala en tu archivo .env como SECRET_KEY=...\n"
        "  ══════════════════════════════════════════════════════\n"
    )
app.secret_key = _secret_key

# Cookies para navegador y API bajo el mismo origen.
app.config.update(
    SESSION_COOKIE_SECURE=IS_PROD,
    SESSION_COOKIE_SAMESITE="Lax",
    SESSION_COOKIE_HTTPONLY=True,
    SESSION_COOKIE_PATH="/",
    PERMANENT_SESSION_LIFETIME=timedelta(days=7),
)
if not IS_PROD:
    CORS(app, origins=["http://127.0.0.1:5000", "http://localhost:5000"],
         supports_credentials=True, allow_headers=["Content-Type"],
         methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"])

# ── Logger ────────────────────────────────────────────────────────────────────
# En desarrollo: consola con nivel DEBUG.
# En producción: consola de Render, sin archivos de log.
# El logger se llama "mediturno" para distinguirlo del logger de Flask/Werkzeug.

LOG_DIR  = os.path.join(os.path.dirname(__file__), "logs")
LOG_FILE = os.path.join(LOG_DIR, "mediturno.log")

logger = logging.getLogger("mediturno")

def _configurar_logger():
    """Consola en Render; archivo rotativo solo en desarrollo."""
    logger.setLevel(logging.INFO if IS_PROD else logging.DEBUG)
    fmt = logging.Formatter("[%(asctime)s] %(levelname)-8s %(message)s",
                            datefmt="%Y-%m-%d %H:%M:%S")
    ch = logging.StreamHandler()
    ch.setFormatter(fmt)
    logger.addHandler(ch)
    if not IS_PROD:
        os.makedirs(LOG_DIR, exist_ok=True)
        fh = RotatingFileHandler(LOG_FILE, maxBytes=5*1024*1024, backupCount=3, encoding="utf-8")
        fh.setFormatter(fmt)
        logger.addHandler(fh)

_configurar_logger()

# ── Base de datos ──────────────────────────────────────────────────────────
DATABASE_URL = os.environ.get("DATABASE_URL", "")
if not DATABASE_URL.strip():
    raise RuntimeError("Configurar DATABASE_URL para PostgreSQL.")

# ── Archivos del historial clínico ─────────────────────────────────────────
UPLOAD_MAX_MB = 4
UPLOAD_MAX_BYTES = UPLOAD_MAX_MB * 1024 * 1024
app.config['MAX_CONTENT_LENGTH'] = UPLOAD_MAX_BYTES
UPLOAD_TIPOS_PERMITIDOS = {
    "application/pdf":  ".pdf",
    "image/jpeg":       ".jpg",
    "image/png":        ".png",
    "image/webp":       ".webp",
}
# Firmas mágicas para validar el contenido real del archivo (no solo la extensión)
UPLOAD_MAGIC = {
    b"\x25\x50\x44\x46": "application/pdf",   # %PDF
    b"\xFF\xD8\xFF":      "image/jpeg",         # JPEG
    b"\x89\x50\x4E\x47": "image/png",           # PNG
    b"\x52\x49\x46\x46": "image/webp",          # WEBP (RIFF)
}


# ══════════════════════════════════════════════
#  DATABASE
# ══════════════════════════════════════════════

def get_db():
    conn = psycopg.connect(DATABASE_URL, row_factory=dict_row, connect_timeout=10)
    try:
        conn.execute("SELECT set_config('TimeZone', %s, true)", (APP_TZ,))
    except Exception:
        conn.close()
        raise
    return conn


def init_db():
    with get_db() as conn:
        conn.execute("""
        CREATE TABLE IF NOT EXISTS medicos (
            id        INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
            nombre    TEXT NOT NULL,
            apellido  TEXT NOT NULL,
            especialidad TEXT NOT NULL,
            matricula TEXT UNIQUE NOT NULL,
            email     TEXT,
            created_at TEXT DEFAULT (to_char(LOCALTIMESTAMP, 'YYYY-MM-DD HH24:MI:SS'))
        );
        CREATE TABLE IF NOT EXISTS pacientes (
            id             INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
            nombre         TEXT NOT NULL,
            apellido       TEXT NOT NULL,
            dni            TEXT UNIQUE NOT NULL,
            email          TEXT,
            telefono       TEXT,
            fecha_nacimiento TEXT,
            direccion      TEXT,
            obra_social    TEXT,
            created_at     TEXT DEFAULT (to_char(LOCALTIMESTAMP, 'YYYY-MM-DD HH24:MI:SS'))
        );
        CREATE TABLE IF NOT EXISTS turnos (
            id           INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
            paciente_id  INTEGER NOT NULL REFERENCES pacientes(id),
            medico_id    INTEGER NOT NULL REFERENCES medicos(id),
            fecha        TEXT NOT NULL,
            hora         TEXT NOT NULL,
            motivo       TEXT,
            notas        TEXT,
            estado       TEXT DEFAULT 'pendiente',
            created_at   TEXT DEFAULT (to_char(LOCALTIMESTAMP, 'YYYY-MM-DD HH24:MI:SS'))
        );
        CREATE UNIQUE INDEX IF NOT EXISTS turnos_horario_activo
            ON turnos (medico_id, fecha, hora) WHERE estado <> 'cancelado';
        CREATE TABLE IF NOT EXISTS notificaciones (
            id        INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
            turno_id  INTEGER REFERENCES turnos(id),
            tipo      TEXT NOT NULL,
            mensaje   TEXT NOT NULL,
            enviado_at TEXT DEFAULT (to_char(LOCALTIMESTAMP, 'YYYY-MM-DD HH24:MI:SS'))
        );
        CREATE TABLE IF NOT EXISTS usuarios (
            id            INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
            username      TEXT UNIQUE NOT NULL,
            password_hash TEXT NOT NULL,
            rol           TEXT NOT NULL CHECK(rol IN ('admin','recepcionista','medico')),
            nombre        TEXT NOT NULL,
            medico_id     INTEGER REFERENCES medicos(id),
            activo        INTEGER DEFAULT 1,
            created_at    TEXT DEFAULT (to_char(LOCALTIMESTAMP, 'YYYY-MM-DD HH24:MI:SS'))
        );
        CREATE TABLE IF NOT EXISTS configuracion (
            clave TEXT PRIMARY KEY,
            valor TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS horarios_medico (
            id            INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
            medico_id     INTEGER NOT NULL REFERENCES medicos(id),
            dia_semana    INTEGER NOT NULL,
            hora_inicio   TEXT NOT NULL,
            hora_fin      TEXT NOT NULL,
            activo        INTEGER DEFAULT 1,
            intervalo_min INTEGER DEFAULT 30,
            UNIQUE(medico_id, dia_semana)
        );
        CREATE TABLE IF NOT EXISTS auth_intentos (
            clave TEXT PRIMARY KEY,
            intentos INTEGER NOT NULL,
            vence TIMESTAMPTZ NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_auth_intentos_vence ON auth_intentos(vence);
        CREATE TABLE IF NOT EXISTS reset_tokens (
            id          INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
            usuario_id  INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
            token       TEXT NOT NULL UNIQUE,
            expira_en   TEXT NOT NULL,
            usado       INTEGER DEFAULT 0,
            created_at  TEXT DEFAULT (to_char(LOCALTIMESTAMP, 'YYYY-MM-DD HH24:MI:SS'))
        );
        CREATE TABLE IF NOT EXISTS historial_clinico (
            id              INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
            paciente_id     INTEGER NOT NULL REFERENCES pacientes(id),
            medico_id       INTEGER REFERENCES medicos(id),
            usuario_id      INTEGER REFERENCES usuarios(id),
            fecha           TEXT NOT NULL,
            tipo            TEXT NOT NULL CHECK(tipo IN ('nota','estudio','prescripcion','diagnostico')),
            titulo          TEXT NOT NULL,
            contenido       TEXT,
            archivo_nombre  TEXT,
            archivo_path    TEXT,  -- referencia heredada; no se abre desde disco
            archivo_datos   BYTEA,
            archivo_mime    TEXT,
            created_at      TEXT DEFAULT (to_char(LOCALTIMESTAMP, 'YYYY-MM-DD HH24:MI:SS')),
            updated_at      TEXT DEFAULT (to_char(LOCALTIMESTAMP, 'YYYY-MM-DD HH24:MI:SS'))
        );
        CREATE TABLE IF NOT EXISTS consultorios (
            id        INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
            nombre    TEXT NOT NULL UNIQUE,
            direccion TEXT,
            telefono  TEXT,
            activo    INTEGER DEFAULT 1,
            created_at TEXT DEFAULT (to_char(LOCALTIMESTAMP, 'YYYY-MM-DD HH24:MI:SS'))
        );
        """)

    # Migraciones seguras (no rompen DB existentes)
    _migrar_columnas()

    # Datos de demostración — solo en entorno de desarrollo
    if SEED_DEMO:
        _seed()
    else:
        _crear_admin_inicial()


def _migrar_columnas():
    """Agrega columnas y tablas nuevas a BD existentes sin perder datos."""
    migraciones = {
        "pacientes": [
            ("fecha_nacimiento", "TEXT"),
            ("direccion",        "TEXT"),
            ("obra_social",      "TEXT"),
        ],
        "turnos": [
            ("notas",         "TEXT"),
            ("consultorio",   "TEXT"),
            ("duracion_min",  "INTEGER DEFAULT 30"),
        ],
        "horarios_medico": [
            ("intervalo_min", "INTEGER DEFAULT 30"),
        ],
        "historial_clinico": [
            ("archivo_datos", "BYTEA"),
        ],
        "usuarios": [
            ("version_sesion", "BIGINT NOT NULL DEFAULT 0"),
        ],
    }
    with get_db() as conn:
        for tabla, cols in migraciones.items():
            for col, tipo in cols:
                conn.execute(sql.SQL("ALTER TABLE {} ADD COLUMN IF NOT EXISTS {} {}").format(
                    sql.Identifier(tabla), sql.Identifier(col), sql.SQL(tipo)
                ))

        # Migración: tabla configuracion (puede no existir en BDs anteriores)
        conn.execute("""
            CREATE TABLE IF NOT EXISTS configuracion (
                clave TEXT PRIMARY KEY,
                valor TEXT NOT NULL
            )
        """)


def _hash_password(password: str) -> str:
    """Genera un hash bcrypt seguro. Cada llamada produce un hash distinto (salt incluido)."""
    return bcrypt.hashpw(password.encode(), bcrypt.gensalt(rounds=12)).decode()


# Hash ficticio, generado por proceso; no corresponde a ninguna cuenta.
# Iguala el coste bcrypt de comprobar una cuenta inexistente.
_HASH_FICTICIO = _hash_password(secrets.token_urlsafe(32))


def _verificar_password(password: str, stored_hash: str) -> bool:
    """Verifica una contraseña contra un hash almacenado (bcrypt o SHA-256 legacy)."""
    try:
        # Hash bcrypt: empieza con $2b$ o $2a$
        if stored_hash.startswith("$2"):
            return bcrypt.checkpw(password.encode(), stored_hash.encode())
        # Hash SHA-256 legacy (64 chars hex): migrar automáticamente
        import hashlib
        return hashlib.sha256(password.encode()).hexdigest() == stored_hash
    except Exception:
        return False


def _password_de_entorno(nombre):
    return _validar_password_inicial(os.environ.get(nombre, ""), nombre)


def _validar_password_inicial(password, nombre):
    if not password.strip() or len(password) < 12 or len(password.encode()) > 72:
        raise RuntimeError(
            f"Configurar {nombre} con una clave de al menos 12 caracteres "
            "y un maximo de 72 bytes."
        )
    return password


def _seed():
    """Carga datos ficticios exclusivamente en una base vacía."""
    especialidades = [
        "Cardiolog\u00eda", "Pediatr\u00eda",
        "Cl\u00ednica General", "Dermatolog\u00eda",
        "Traumatolog\u00eda", "Psicopedagog\u00eda",
        "Neurolog\u00eda", "Psicolog\u00eda"
    ]

    with get_db() as conn:
        conn.execute("LOCK TABLE usuarios IN SHARE ROW EXCLUSIVE MODE")
        if conn.execute("SELECT 1 FROM usuarios LIMIT 1").fetchone():
            if not conn.execute("SELECT 1 FROM usuarios WHERE rol='admin' AND activo=1").fetchone():
                raise RuntimeError("No hay un administrador activo. Use el procedimiento local para recuperar un administrador existente.")
            return
        for tabla in ("medicos", "pacientes", "turnos", "historial_clinico", "consultorios", "configuracion"):
            if conn.execute(sql.SQL("SELECT 1 FROM {} LIMIT 1").format(sql.Identifier(tabla))).fetchone():
                raise RuntimeError("SEED_DEMO requiere una base vacía; no se mezclan datos existentes.")
        password = _password_de_entorno("DEMO_PASSWORD")

        medicos_ids = []

        for i, especialidad in enumerate(especialidades, 1):
            cursor = conn.execute(
                """INSERT INTO medicos
                   (nombre, apellido, especialidad, matricula, email)
                   VALUES (%s,%s,%s,%s,%s) RETURNING id""",
                ("Profesional", f"Demo {i}", especialidad,
                 f"DEMO-{i:03d}", f"medico{i}@example.invalid")
            )
            medicos_ids.append(cursor.fetchone()["id"])

        for i, obra_social in enumerate(
            ["OSDE", "Swiss Medical", "PAMI"], 1
        ):
            conn.execute(
                """INSERT INTO pacientes
                   (nombre, apellido, dni, email, telefono,
                    fecha_nacimiento, direccion, obra_social)
                   VALUES (%s,%s,%s,%s,%s,%s,%s,%s)""",
                ("Paciente", f"Demo {i}", f"{i:08d}",
                 f"paciente{i}@example.invalid",
                 None, None, None, obra_social)
            )

        usuarios = [
            ("admin", "admin", "Administrador Demo", None),
            ("recepcion", "recepcionista", "Recepcion Demo", None)
        ]

        usuarios.extend(
            (f"medico{i}", "medico", f"Profesional Demo {i}", mid)
            for i, mid in enumerate(medicos_ids[:3], 1)
        )

        for username, rol, nombre, mid in usuarios:
            conn.execute(
                """INSERT INTO usuarios
                   (username, password_hash, rol, nombre, medico_id)
                   VALUES (%s,%s,%s,%s,%s)""",
                (username, _hash_password(password), rol, nombre, mid)
            )
        conn.execute("INSERT INTO configuracion (clave, valor) VALUES (%s,%s),(%s,%s)",
                     ("nombre_consultorio", "MediTurno Demo", "onboarding_completado", "1"))


def _crear_admin_inicial():
    """Crea el administrador inicial sin registrar su password."""
    with get_db() as conn:
        conn.execute("LOCK TABLE usuarios IN SHARE ROW EXCLUSIVE MODE")
        hay_admin = conn.execute(
            "SELECT COUNT(*) AS total FROM usuarios WHERE rol='admin' AND activo=1"
        ).fetchone()["total"]

        if hay_admin:
            return
        if conn.execute("SELECT 1 FROM usuarios LIMIT 1").fetchone():
            raise RuntimeError(
                "No hay un administrador activo. Use el procedimiento local "
                "para recuperar un administrador existente."
            )

        password = _password_de_entorno("ADMIN_INITIAL_PASSWORD")

        conn.execute(
            """INSERT INTO usuarios
               (username, password_hash, rol, nombre, medico_id)
               VALUES (%s,%s,%s,%s,%s)""",
            ("admin", _hash_password(password), "admin",
             "Administrador", None)
        )

    logger.info("Administrador inicial creado correctamente.")


def recuperar_admin(username, password):
    """Recuperacion explicita desde consola, nunca desde una ruta HTTP."""
    password = _validar_password_inicial(password, "Nueva clave")
    with get_db() as conn:
        conn.execute("LOCK TABLE usuarios IN SHARE ROW EXCLUSIVE MODE")
        if conn.execute("SELECT 1 FROM usuarios WHERE rol='admin' AND activo=1").fetchone():
            raise ValueError("Ya existe un administrador activo.")
        cursor = conn.execute(
            """UPDATE usuarios SET activo=1, password_hash=%s, version_sesion=version_sesion+1
               WHERE username=%s AND rol='admin' AND activo=0""",
            (_hash_password(password), username.strip().lower()),
        )
        if cursor.rowcount != 1:
            raise ValueError("No existe un administrador desactivado con ese usuario.")
        conn.execute("DELETE FROM reset_tokens WHERE usuario_id=(SELECT id FROM usuarios WHERE username=%s)",
                     (username.strip().lower(),))
    logger.info("Administrador recuperado por consola local.")



# ══════════════════════════════════════════════
#  CONFIGURACIÓN DEL SISTEMA
# ══════════════════════════════════════════════

def config_get(clave: str, default: str = "") -> str:
    """Lee un valor de la tabla configuracion."""
    with get_db() as conn:
        row = conn.execute(
            "SELECT valor FROM configuracion WHERE clave=%s", (clave,)
        ).fetchone()
    return row["valor"] if row else default


def config_set(clave: str, valor: str) -> None:
    """Guarda o actualiza un valor en la tabla configuracion."""
    with get_db() as conn:
        conn.execute(
            "INSERT INTO configuracion (clave, valor) VALUES (%s,%s) "
            "ON CONFLICT(clave) DO UPDATE SET valor=excluded.valor",
            (clave, valor)
        )


def onboarding_completado() -> bool:
    """True si el wizard de primer uso ya fue completado."""
    return config_get("onboarding_completado") == "1"


# ══════════════════════════════════════════════
#  AGENTES
# ══════════════════════════════════════════════

class AgentePaciente:
    OBRAS_SOCIALES = [
        "OSDE","Swiss Medical","Galeno","Medifé","PAMI","IOMA","Sancor Salud",
        "Omint","Accord Salud","Federada Salud","Luis Pasteur","Premedic",
        "Particular / Sin obra social","Otra",
    ]

    @staticmethod
    def _calcular_edad(fecha_nac_str):
        if not fecha_nac_str:
            return None
        try:
            nac = datetime.strptime(fecha_nac_str, "%Y-%m-%d").date()
            hoy = _hoy()
            return hoy.year - nac.year - ((hoy.month, hoy.day) < (nac.month, nac.day))
        except ValueError:
            return None

    @staticmethod
    def _validar_dni(dni_str):
        dni = dni_str.strip().replace(".", "").replace(" ", "")
        if not dni.isdigit():
            raise ValueError("El DNI debe contener solo números.")
        if not (7 <= len(dni) <= 8):
            raise ValueError(f"El DNI debe tener 7 u 8 dígitos (ingresaste {len(dni)}).")
        return dni

    @staticmethod
    def _validar_fecha_nac(fecha_str):
        if not fecha_str:
            return None
        try:
            nac = datetime.strptime(fecha_str, "%Y-%m-%d").date()
        except ValueError:
            raise ValueError("Formato de fecha inválido. Use YYYY-MM-DD.")
        if nac >= _hoy():
            raise ValueError("La fecha de nacimiento no puede ser futura.")
        if nac.year < 1900:
            raise ValueError("Fecha de nacimiento demasiado antigua.")
        return fecha_str

    def _enriquecer(self, rows):
        result = []
        for r in rows:
            d = dict(r)
            d["edad"] = self._calcular_edad(d.get("fecha_nacimiento"))
            result.append(d)
        return result

    def listar(self):
        with get_db() as conn:
            rows = conn.execute("SELECT * FROM pacientes ORDER BY apellido, nombre").fetchall()
        return self._enriquecer(rows)

    def buscar(self, query):
        q = f"%{query}%"
        with get_db() as conn:
            rows = conn.execute(
                """SELECT * FROM pacientes
                   WHERE nombre ILIKE %s OR apellido ILIKE %s OR dni ILIKE %s OR obra_social ILIKE %s
                   ORDER BY apellido, nombre""",
                (q, q, q, q)
            ).fetchall()
        return self._enriquecer(rows)

    def obtener(self, pid):
        with get_db() as conn:
            row = conn.execute("SELECT * FROM pacientes WHERE id=%s", (pid,)).fetchone()
        if not row:
            raise ValueError("Paciente no encontrado.")
        d = dict(row)
        d["edad"] = self._calcular_edad(d.get("fecha_nacimiento"))
        return d

    def crear(self, data):
        for f in ["nombre", "apellido", "dni"]:
            if not data.get(f, "").strip():
                raise ValueError(f"El campo '{f}' es obligatorio.")
        dni_limpio = self._validar_dni(data["dni"])
        fecha_nac  = self._validar_fecha_nac(data.get("fecha_nacimiento", ""))
        with get_db() as conn:
            try:
                cur = conn.execute(
                    """INSERT INTO pacientes
                       (nombre, apellido, dni, email, telefono, fecha_nacimiento, direccion, obra_social)
                       VALUES (%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
                    (data["nombre"].strip(), data["apellido"].strip(), dni_limpio,
                     data.get("email","").strip(), data.get("telefono","").strip(),
                     fecha_nac, data.get("direccion","").strip(), data.get("obra_social","").strip())
                )
                return {"id": cur.fetchone()["id"], "mensaje": "Paciente registrado correctamente."}
            except psycopg.errors.UniqueViolation:
                raise ValueError(f"Ya existe un paciente con el DNI {dni_limpio}.")

    def actualizar(self, pid, data):
        self.obtener(pid)
        if not isinstance(data.get("dni"), str) or not data["dni"].strip():
            raise ValueError("El DNI es obligatorio.")
        dni_limpio = self._validar_dni(data["dni"])
        fecha_nac  = self._validar_fecha_nac(data.get("fecha_nacimiento", ""))
        with get_db() as conn:
            try:
                conn.execute(
                    """UPDATE pacientes SET
                       nombre=%s, apellido=%s, dni=%s, email=%s, telefono=%s,
                       fecha_nacimiento=%s, direccion=%s, obra_social=%s
                       WHERE id=%s""",
                    (data.get("nombre","").strip(), data.get("apellido","").strip(), dni_limpio,
                     data.get("email","").strip(), data.get("telefono","").strip(),
                     fecha_nac, data.get("direccion","").strip(), data.get("obra_social","").strip(), pid)
                )
            except psycopg.errors.UniqueViolation:
                raise ValueError(f"Ya existe otro paciente con el DNI {dni_limpio}.")
        return {"mensaje": "Paciente actualizado correctamente."}

    def eliminar(self, pid):
        with get_db() as conn:
            turnos = conn.execute(
                "SELECT COUNT(*) AS total FROM turnos WHERE paciente_id=%s AND estado='pendiente'", (pid,)
            ).fetchone()["total"]
            if turnos > 0:
                raise ValueError("El paciente tiene turnos pendientes. Cancelalos primero.")
            try:
                conn.execute("DELETE FROM pacientes WHERE id=%s", (pid,))
            except psycopg.errors.ForeignKeyViolation:
                raise ValueError("El paciente tiene registros asociados. No se puede eliminar.") from None
        return {"mensaje": "Paciente eliminado."}

    def obras_sociales(self):
        return self.OBRAS_SOCIALES


class AgenteMedico:
    def listar(self, especialidad=None):
        with get_db() as conn:
            if especialidad:
                rows = conn.execute(
                    "SELECT * FROM medicos WHERE especialidad=%s ORDER BY apellido", (especialidad,)
                ).fetchall()
            else:
                rows = conn.execute("SELECT * FROM medicos ORDER BY especialidad, apellido").fetchall()
        return [dict(r) for r in rows]

    def especialidades(self):
        with get_db() as conn:
            rows = conn.execute(
                "SELECT DISTINCT especialidad FROM medicos ORDER BY especialidad"
            ).fetchall()
        return [r["especialidad"] for r in rows]

    def crear(self, data):
        for f in ["nombre","apellido","especialidad","matricula"]:
            if not data.get(f,"").strip():
                raise ValueError(f"El campo '{f}' es obligatorio.")
        with get_db() as conn:
            try:
                cur = conn.execute(
                    "INSERT INTO medicos (nombre,apellido,especialidad,matricula,email) VALUES (%s,%s,%s,%s,%s) RETURNING id",
                    (data["nombre"].strip(), data["apellido"].strip(),
                     data["especialidad"].strip(), data["matricula"].strip(), data.get("email",""))
                )
                return {"id": cur.fetchone()["id"], "mensaje": "Médico registrado correctamente."}
            except psycopg.errors.UniqueViolation:
                raise ValueError("Ya existe un médico con esa matrícula.")

    def eliminar(self, mid):
        with get_db() as conn:
            turnos = conn.execute(
                "SELECT COUNT(*) AS total FROM turnos WHERE medico_id=%s AND estado='pendiente'", (mid,)
            ).fetchone()["total"]
            if turnos > 0:
                raise ValueError("El médico tiene turnos pendientes asignados.")
            try:
                conn.execute("DELETE FROM medicos WHERE id=%s", (mid,))
            except psycopg.errors.ForeignKeyViolation:
                raise ValueError("El profesional tiene registros asociados. No se puede eliminar.") from None
        return {"mensaje": "Médico eliminado."}


class AgenteHorariosMedico:
    DIAS = ["Lunes","Martes","Miércoles","Jueves","Viernes","Sábado","Domingo"]
    INTERVALOS_VALIDOS = [10, 15, 20, 30, 45, 60, 90, 120]

    @staticmethod
    def _hm(s):
        h, m = map(int, s.split(":"))
        return h * 60 + m

    @staticmethod
    def _str(mins):
        return f"{mins // 60:02d}:{mins % 60:02d}"

    def _generar_slots(self, hora_inicio, hora_fin, intervalo_min):
        """Genera slots cada intervalo_min minutos entre hora_inicio y hora_fin."""
        ini = self._hm(hora_inicio)
        fin = self._hm(hora_fin)
        slots = []
        cur = ini
        while cur < fin:
            slots.append(self._str(cur))
            cur += intervalo_min
        return slots

    def obtener(self, medico_id):
        with get_db() as conn:
            rows = conn.execute(
                "SELECT * FROM horarios_medico WHERE medico_id=%s ORDER BY dia_semana", (medico_id,)
            ).fetchall()
        por_dia = {r["dia_semana"]: dict(r) for r in rows}
        return [
            {
                "dia_semana":    i,
                "dia_nombre":    self.DIAS[i],
                "hora_inicio":   por_dia[i]["hora_inicio"]   if i in por_dia else None,
                "hora_fin":      por_dia[i]["hora_fin"]      if i in por_dia else None,
                "activo":        bool(por_dia[i]["activo"])  if i in por_dia else False,
                "intervalo_min": por_dia[i]["intervalo_min"] if i in por_dia else 30,
                "id":            por_dia[i]["id"]            if i in por_dia else None,
            }
            for i in range(7)
        ]

    def guardar(self, medico_id, dias):
        with get_db() as conn:
            if not conn.execute("SELECT id FROM medicos WHERE id=%s", (medico_id,)).fetchone():
                raise ValueError("Médico no encontrado.")
        for d in dias:
            dia      = int(d["dia_semana"])
            activo   = bool(d.get("activo", False))
            hi       = d.get("hora_inicio") or ""
            hf       = d.get("hora_fin")    or ""
            intervalo = int(d.get("intervalo_min", 30))
            if not (0 <= dia <= 6):
                raise ValueError(f"Día inválido: {dia}")
            if intervalo not in self.INTERVALOS_VALIDOS:
                raise ValueError(f"Intervalo inválido: {intervalo}. Opciones: {self.INTERVALOS_VALIDOS}")
            if activo:
                if not hi or not hf:
                    raise ValueError("Día activo debe tener hora inicio y fin.")
                if self._hm(hi) >= self._hm(hf):
                    raise ValueError(f"Hora inicio debe ser anterior a hora fin ({self.DIAS[dia]}).")
            with get_db() as conn:
                conn.execute(
                    """INSERT INTO horarios_medico
                           (medico_id, dia_semana, hora_inicio, hora_fin, activo, intervalo_min)
                       VALUES (%s, %s, %s, %s, %s, %s)
                       ON CONFLICT(medico_id, dia_semana) DO UPDATE SET
                           hora_inicio   = excluded.hora_inicio,
                           hora_fin      = excluded.hora_fin,
                           activo        = excluded.activo,
                           intervalo_min = excluded.intervalo_min""",
                    (medico_id, dia, hi, hf, 1 if activo else 0, intervalo)
                )
        return {"mensaje": "Horarios guardados correctamente."}

    def slots_habilitados(self, medico_id, fecha):
        """Siempre genera slots cada 15 min — la duración del turno se elige al reservar."""
        dt = datetime.strptime(fecha, "%Y-%m-%d")
        dia_semana = dt.weekday()
        with get_db() as conn:
            row = conn.execute(
                "SELECT hora_inicio, hora_fin, activo FROM horarios_medico "
                "WHERE medico_id=%s AND dia_semana=%s",
                (medico_id, dia_semana)
            ).fetchone()
        if not row:
            return self._generar_slots("07:00", "20:00", 15)
        if not row["activo"]:
            return []
        return self._generar_slots(row["hora_inicio"], row["hora_fin"], 15)

    def tiene_configuracion(self, medico_id):
        with get_db() as conn:
            n = conn.execute(
                "SELECT COUNT(*) AS total FROM horarios_medico WHERE medico_id=%s AND activo=1", (medico_id,)
            ).fetchone()["total"]
        return n > 0


class AgenteDisponibilidad:
    def __init__(self):
        self.horarios = AgenteHorariosMedico()

    def _slots_bloqueados(self, hora_inicio, duracion_min, habilitados):
        """Todos los slots de 15 min que cubre un turno desde hora_inicio."""
        hm  = AgenteHorariosMedico._hm
        ini = hm(hora_inicio)
        fin = ini + duracion_min
        return {s for s in habilitados if ini <= hm(s) < fin}

    def consultar(self, medico_id, fecha):
        habilitados = self.horarios.slots_habilitados(medico_id, fecha)
        with get_db() as conn:
            turnos_dia = conn.execute(
                "SELECT hora, duracion_min FROM turnos "
                "WHERE medico_id=%s AND fecha=%s AND estado != 'cancelado'",
                (medico_id, fecha)
            ).fetchall()
        bloqueados = set()
        for t in turnos_dia:
            dur = t["duracion_min"] or 30
            bloqueados |= self._slots_bloqueados(t["hora"], dur, habilitados)
        return {
            "medico_id":    medico_id,
            "fecha":        fecha,
            "disponibles":  [h for h in habilitados if h not in bloqueados],
            "ocupados":     [h for h in habilitados if h in bloqueados],
            "habilitados":  habilitados,
            "tiene_config": self.horarios.tiene_configuracion(medico_id),
        }

    def agenda_semana(self, medico_id):
        hoy_d = _hoy()
        result = []
        for i in range(7):
            d    = (hoy_d + timedelta(days=i)).isoformat()
            info = self.consultar(medico_id, d)
            result.append({
                "fecha":   d,
                "libres":  len(info["disponibles"]),
                "total":   len(info["habilitados"]),
                "laboral": len(info["habilitados"]) > 0,
            })
        return result


class AgenteGestionTurnos:
    def _validar_fecha(self, fecha):
        try:
            d = datetime.strptime(fecha, "%Y-%m-%d").date()
        except ValueError:
            raise ValueError("Formato de fecha inválido. Use YYYY-MM-DD.")
        if d < _hoy():
            raise ValueError("No se pueden reservar turnos en fechas pasadas.")
        return True

    def solicitar(self, data, agente_disp, agente_notif):
        for f in ["paciente_id","medico_id","fecha","hora"]:
            if not data.get(f):
                raise ValueError(f"El campo '{f}' es obligatorio.")
        self._validar_fecha(data["fecha"])

        duracion = int(data.get("duracion_min", 30))
        if duracion not in (15, 30, 45, 60, 90):
            raise ValueError("Duración inválida. Opciones: 15, 30, 45, 60 o 90 minutos.")

        disp = agente_disp.consultar(data["medico_id"], data["fecha"])

        if data["hora"] not in disp["disponibles"]:
            raise ValueError(f"El horario {data['hora']} no está disponible para esa fecha.")

        # Verificar que todos los slots que cubre el turno estén libres
        bloqueados_nuevo = agente_disp._slots_bloqueados(
            data["hora"], duracion, disp["habilitados"]
        )
        conflictos = bloqueados_nuevo & set(disp["ocupados"])
        if conflictos:
            raise ValueError(
                f"El turno de {duracion} min desde {data['hora']} se superpone con otro turno."
            )

        with get_db() as conn:
            try:
                cur = conn.execute(
                    "INSERT INTO turnos (paciente_id,medico_id,fecha,hora,duracion_min,motivo,estado,consultorio) "
                    "VALUES (%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id",
                    (data["paciente_id"], data["medico_id"], data["fecha"],
                     data["hora"], duracion, data.get("motivo",""), "pendiente", data.get("consultorio",""))
                )
                turno_id = cur.fetchone()["id"]
            except psycopg.errors.UniqueViolation:
                raise ValueError("Ese horario acaba de ser ocupado por otro turno.") from None
            except psycopg.errors.ForeignKeyViolation:
                raise ValueError("El paciente o profesional ya no existe.") from None
        agente_notif.enviar(turno_id, "confirmacion")
        return {"id": turno_id, "mensaje": "Turno reservado correctamente."}

    def cancelar(self, turno_id, agente_notif):
        with get_db() as conn:
            t = conn.execute("SELECT * FROM turnos WHERE id=%s", (turno_id,)).fetchone()
            if not t:
                raise ValueError("Turno no encontrado.")
            if t["estado"] == "cancelado":
                raise ValueError("El turno ya está cancelado.")
            conn.execute("UPDATE turnos SET estado='cancelado' WHERE id=%s", (turno_id,))
        agente_notif.enviar(turno_id, "cancelacion")
        return {"mensaje": "Turno cancelado correctamente."}

    def confirmar(self, turno_id):
        with get_db() as conn:
            t = conn.execute("SELECT * FROM turnos WHERE id=%s", (turno_id,)).fetchone()
            if not t:
                raise ValueError("Turno no encontrado.")
            try:
                conn.execute("UPDATE turnos SET estado='confirmado' WHERE id=%s", (turno_id,))
            except psycopg.errors.UniqueViolation:
                raise ValueError("El horario ya está ocupado por otro turno.") from None
        return {"mensaje": "Turno confirmado."}

    def listar(self, fecha=None, medico_id=None, estado=None, paciente_id=None, especialidad=None, consultorio=None):
        q = """
            SELECT t.id, t.fecha, t.hora, t.motivo, t.notas, t.estado, t.created_at,
                   t.paciente_id, t.medico_id, t.consultorio, t.duracion_min,
                   p.nombre||' '||p.apellido AS paciente, p.dni, p.telefono, p.email AS paciente_email,
                   m.nombre||' '||m.apellido AS medico, m.especialidad, m.email AS medico_email
            FROM turnos t
            JOIN pacientes p ON t.paciente_id = p.id
            JOIN medicos   m ON t.medico_id   = m.id
            WHERE 1=1
        """
        params = []
        if fecha:        q += " AND t.fecha=%s";           params.append(fecha)
        if medico_id:    q += " AND t.medico_id=%s";       params.append(medico_id)
        if estado:       q += " AND t.estado=%s";          params.append(estado)
        if paciente_id:  q += " AND t.paciente_id=%s";     params.append(paciente_id)
        if especialidad: q += " AND m.especialidad=%s";    params.append(especialidad)
        if consultorio:  q += " AND t.consultorio=%s";     params.append(consultorio)
        q += " ORDER BY t.fecha, t.hora"
        with get_db() as conn:
            rows = conn.execute(q, params).fetchall()
        return [dict(r) for r in rows]

    def agenda_hoy(self):
        return self.listar(fecha=_hoy().isoformat())

    def obtener(self, turno_id):
        q = """
            SELECT t.id, t.fecha, t.hora, t.motivo, t.notas, t.estado, t.created_at,
                   t.paciente_id, t.medico_id, t.consultorio, t.duracion_min,
                   p.nombre||' '||p.apellido AS paciente, p.dni, p.telefono, p.email AS paciente_email,
                   m.nombre||' '||m.apellido AS medico, m.especialidad, m.email AS medico_email
            FROM turnos t
            JOIN pacientes p ON t.paciente_id = p.id
            JOIN medicos   m ON t.medico_id   = m.id
            WHERE t.id = %s
        """
        with get_db() as conn:
            row = conn.execute(q, (turno_id,)).fetchone()
        if not row:
            raise ValueError("Turno no encontrado.")
        return dict(row)

    def guardar_nota(self, turno_id, notas):
        with get_db() as conn:
            if not conn.execute("SELECT id FROM turnos WHERE id=%s", (turno_id,)).fetchone():
                raise ValueError("Turno no encontrado.")
            conn.execute("UPDATE turnos SET notas=%s WHERE id=%s", (notas, turno_id))
        return {"mensaje": "Nota guardada correctamente."}


class AgenteNotificaciones:
    PLANTILLAS = {
        "confirmacion": "✅ Su turno ha sido confirmado.",
        "cancelacion":  "❌ Su turno ha sido cancelado.",
        "recordatorio": "🔔 Recordatorio: tiene un turno programado.",
    }

    def enviar(self, turno_id, tipo):
        mensaje = self.PLANTILLAS.get(tipo, "Notificación del sistema.")
        with get_db() as conn:
            conn.execute(
                "INSERT INTO notificaciones (turno_id, tipo, mensaje) VALUES (%s,%s,%s)",
                (turno_id, tipo, mensaje)
            )
        return {"turno_id": turno_id, "tipo": tipo, "mensaje": mensaje}

    def historial(self, limit=50, medico_id=None):
        filtro = "WHERE t.medico_id=%s" if medico_id is not None else ""
        params = (medico_id, limit) if medico_id is not None else (limit,)
        with get_db() as conn:
            rows = conn.execute(
                f"""SELECT n.*, t.fecha, t.hora,
                          p.nombre||' '||p.apellido AS paciente
                   FROM notificaciones n
                   LEFT JOIN turnos t ON n.turno_id = t.id
                   LEFT JOIN pacientes p ON t.paciente_id = p.id
                   {filtro} ORDER BY n.id DESC LIMIT %s""",
                params
            ).fetchall()
        return [dict(r) for r in rows]


class AgenteAuth:
    ROLES = ("admin", "recepcionista", "medico")

    @staticmethod
    def _hash(password: str) -> str:
        return bcrypt.hashpw(password.encode(), bcrypt.gensalt(rounds=12)).decode()

    @staticmethod
    def _verificar(password: str, stored_hash: str) -> bool:
        return _verificar_password(password, stored_hash)

    def login(self, username: str, password: str) -> dict:
        if not username or not password:
            raise ValueError("Usuario y contraseña son obligatorios.")
        with get_db() as conn:
            row = conn.execute(
                """SELECT id, username, password_hash, rol, nombre, medico_id, activo, version_sesion
                   FROM usuarios WHERE username=%s""",
                (username.strip().lower(),)
            ).fetchone()
        if not row or not row["activo"]:
            self._verificar(password, _HASH_FICTICIO)
            raise ValueError("Usuario o contraseña incorrectos.")

        # Verificar contraseña (soporta bcrypt y SHA-256 legacy)
        if not row["password_hash"].startswith("$2"):
            self._verificar(password, _HASH_FICTICIO)
        if not self._verificar(password, row["password_hash"]):
            raise ValueError("Usuario o contraseña incorrectos.")

        # Migración automática: si el hash era SHA-256, actualizarlo a bcrypt
        if not row["password_hash"].startswith("$2"):
            nuevo_hash = self._hash(password)
            with get_db() as conn:
                updated = conn.execute(
                    "UPDATE usuarios SET password_hash=%s WHERE id=%s AND password_hash=%s AND activo=1",
                    (nuevo_hash, row["id"], row["password_hash"])
                )
                if updated.rowcount != 1:
                    raise ValueError("Credenciales modificadas. Volvé a iniciar sesión.")

        return {
            "id":        row["id"],
            "username":  row["username"],
            "rol":       row["rol"],
            "nombre":    row["nombre"],
            "medico_id": row["medico_id"],
            "version_sesion": row["version_sesion"],
        }

    def listar_usuarios(self):
        with get_db() as conn:
            rows = conn.execute(
                """SELECT u.id, u.username, u.rol, u.nombre, u.activo, u.created_at,
                          m.nombre||' '||m.apellido AS medico_nombre, m.especialidad
                   FROM usuarios u
                   LEFT JOIN medicos m ON u.medico_id = m.id
                   ORDER BY u.rol, u.username"""
            ).fetchall()
        return [dict(r) for r in rows]

    def crear_usuario(self, data):
        for f in ["username","password","rol","nombre"]:
            if not data.get(f,"").strip():
                raise ValueError(f"El campo '{f}' es obligatorio.")
        if not _username(data) or not _password_valida(data["password"], minimo=6):
            raise ValueError("Usuario inválido (máximo 128 caracteres) o contraseña inválida (6 caracteres, máximo 72 bytes).")
        if data["rol"] not in self.ROLES:
            raise ValueError(f"Rol inválido. Opciones: {', '.join(self.ROLES)}")
        if len(data["password"]) < 6:
            raise ValueError("La contraseña debe tener al menos 6 caracteres.")
        if data["rol"] == "medico" and not data.get("medico_id"):
            raise ValueError("Un usuario médico debe estar asociado a un profesional.")
        with get_db() as conn:
            try:
                cur = conn.execute(
                    "INSERT INTO usuarios (username, password_hash, rol, nombre, medico_id) VALUES (%s,%s,%s,%s,%s) RETURNING id",
                    (data["username"].strip().lower(), self._hash(data["password"]),
                     data["rol"], data["nombre"].strip(), data.get("medico_id") or None)
                )
                return {"id": cur.fetchone()["id"], "mensaje": "Usuario creado correctamente."}
            except psycopg.errors.UniqueViolation:
                raise ValueError(f"El usuario '{data['username']}' ya existe.") from None
            except psycopg.errors.ForeignKeyViolation:
                raise ValueError("El profesional asociado no existe.") from None

    def cambiar_password(self, uid, password_actual, password_nuevo):
        if not _password_valida(password_nuevo, minimo=6) or not _password_valida(password_actual):
            raise ValueError("La nueva contraseña debe tener al menos 6 caracteres.")
        with get_db() as conn:
            row = conn.execute(
                "SELECT id, password_hash FROM usuarios WHERE id=%s AND activo=1 FOR UPDATE", (uid,)
            ).fetchone()
            if not row or not self._verificar(password_actual, row["password_hash"]):
                raise ValueError("Contraseña actual incorrecta.")
            version = conn.execute(
                "UPDATE usuarios SET password_hash=%s, version_sesion=version_sesion+1 WHERE id=%s RETURNING version_sesion",
                (self._hash(password_nuevo), uid)
            ).fetchone()["version_sesion"]
            conn.execute("DELETE FROM reset_tokens WHERE usuario_id=%s", (uid,))
        return {"mensaje": "Contraseña actualizada correctamente.", "version_sesion": version}

    @staticmethod
    def _proteger_ultimo_admin(conn, uid):
        if conn.execute(
            """SELECT 1 FROM usuarios WHERE id=%s AND rol='admin' AND activo=1
               AND (SELECT COUNT(*) AS total FROM usuarios WHERE rol='admin' AND activo=1)=1""",
            (uid,),
        ).fetchone():
            raise ValueError("No se puede desactivar ni eliminar el ultimo administrador activo.")

    def toggle_activo(self, uid):
        with get_db() as conn:
            conn.execute("LOCK TABLE usuarios IN SHARE ROW EXCLUSIVE MODE")
            self._proteger_ultimo_admin(conn, uid)
            row = conn.execute("SELECT activo FROM usuarios WHERE id=%s", (uid,)).fetchone()
            if not row:
                raise ValueError("Usuario no encontrado.")
            nuevo = 0 if row["activo"] else 1
            conn.execute("UPDATE usuarios SET activo=%s, version_sesion=version_sesion+1 WHERE id=%s", (nuevo, uid))
            conn.execute("DELETE FROM reset_tokens WHERE usuario_id=%s", (uid,))
        return {"mensaje": f"Usuario {'activado' if nuevo else 'desactivado'}."}

    def eliminar(self, uid):
        with get_db() as conn:
            conn.execute("LOCK TABLE usuarios IN SHARE ROW EXCLUSIVE MODE")
            self._proteger_ultimo_admin(conn, uid)
            try:
                conn.execute("DELETE FROM usuarios WHERE id=%s", (uid,))
            except psycopg.errors.ForeignKeyViolation:
                raise ValueError("El usuario tiene registros asociados. No se puede eliminar.") from None
        return {"mensaje": "Usuario eliminado."}


class AgenteResetPassword:
    """Gestiona los códigos de recuperación de contraseña de 6 dígitos."""
    EXPIRACION_MIN = 15
    DIGITOS        = 6

    def _limpiar(self, conn):
        """Elimina tokens ya usados o expirados."""
        conn.execute(
            "DELETE FROM reset_tokens WHERE usado=1 OR expira_en < %s",
            (_ahora().isoformat(),)
        )

    def generar(self, username: str) -> dict:
        """
        Genera un código de 6 dígitos para el usuario indicado.
        Invalida cualquier código previo de ese usuario.
        Respuesta siempre genérica para no revelar si el usuario existe.
        """
        with get_db() as conn:
            self._limpiar(conn)
        with get_db() as conn:
            row = conn.execute(
                "SELECT id FROM usuarios WHERE username=%s AND activo=1 FOR UPDATE",
                (username.strip().lower(),)
            ).fetchone()
            if not row:
                # Respuesta idéntica a la exitosa — no revelar si el usuario existe
                return {"mensaje": "Si el usuario existe, un código fue generado. Consultá al administrador."}
            uid = row["id"]
            # Invalidar tokens previos de este usuario
            conn.execute("DELETE FROM reset_tokens WHERE usuario_id=%s", (uid,))
            expira = (_ahora() + timedelta(minutes=self.EXPIRACION_MIN)).isoformat()
            for _ in range(10):
                codigo = str(secrets.randbelow(10 ** self.DIGITOS)).zfill(self.DIGITOS)
                insertado = conn.execute(
                    "INSERT INTO reset_tokens (usuario_id, token, expira_en) VALUES (%s,%s,%s) "
                    "ON CONFLICT (token) DO NOTHING RETURNING id",
                    (uid, codigo, expira)
                ).fetchone()
                if insertado:
                    break
        return {"mensaje": "Si el usuario existe, un código fue generado. Consultá al administrador."}

    def tokens_activos(self) -> list:
        """Lista los tokens activos. Solo para el admin."""
        with get_db() as conn:
            self._limpiar(conn)
            rows = conn.execute(
                """SELECT r.token, r.expira_en, u.username, u.nombre, u.rol
                   FROM reset_tokens r
                   JOIN usuarios u ON r.usuario_id = u.id
                   WHERE r.usado=0 AND r.expira_en > %s AND u.activo=1
                   ORDER BY r.expira_en""",
                (_ahora().isoformat(),)
            ).fetchall()
        return [dict(r) for r in rows]

    def resetear(self, username: str, codigo: str, nueva_password: str) -> dict:
        """Verifica el código y actualiza la contraseña."""
        if not username or not codigo or not nueva_password:
            raise ValueError("Todos los campos son obligatorios.")
        if len(nueva_password) < 6:
            raise ValueError("La nueva contraseña debe tener al menos 6 caracteres.")
        codigo = codigo.strip()
        if not codigo.isascii() or not codigo.isdigit() or len(codigo) != self.DIGITOS:
            raise ValueError("El código debe tener 6 dígitos numéricos.")
        with get_db() as conn:
            usuario = conn.execute(
                "SELECT id FROM usuarios WHERE username=%s AND activo=1 FOR UPDATE",
                (username.strip().lower(),)
            ).fetchone()
            row = conn.execute(
                """SELECT id FROM reset_tokens
                   WHERE usuario_id=%s AND token=%s AND usado=0 AND expira_en > %s""",
                (usuario["id"], codigo, _ahora().isoformat())
            ).fetchone() if usuario else None
            if not row:
                raise ValueError("Código incorrecto o expirado.")
            # Marcar usado y actualizar contraseña
            conn.execute(
                "UPDATE usuarios SET password_hash=%s, version_sesion=version_sesion+1 WHERE id=%s",
                (_hash_password(nueva_password), usuario["id"])
            )
            conn.execute("DELETE FROM reset_tokens WHERE usuario_id=%s", (usuario["id"],))
        return {"mensaje": "Contraseña actualizada. Ya podés iniciar sesión."}


class AgenteHistorial:
    """Gestiona el historial clínico de los pacientes."""

    TIPOS = ("nota", "estudio", "prescripcion", "diagnostico")

    # ── Helpers ──────────────────────────────────────────────────────────
    @staticmethod
    def _detectar_mime(data: bytes):
        for magic, mime in UPLOAD_MAGIC.items():
            if data[:len(magic)] == magic:
                if mime == "image/webp" and data[8:12] != b"WEBP":
                    continue
                return mime
        return None

    def _validar_archivo(self, archivo):
        datos = archivo.read(UPLOAD_MAX_BYTES + 1)
        if len(datos) == 0:
            raise ValueError("El archivo está vacío.")
        if len(datos) > UPLOAD_MAX_BYTES:
            raise ValueError(f"El archivo supera el límite de {UPLOAD_MAX_MB} MB.")
        mime = self._detectar_mime(datos)
        if mime not in UPLOAD_TIPOS_PERMITIDOS:
            raise ValueError("Tipo no permitido. Solo PDF, JPG, PNG y WEBP.")
        return datos, mime, UPLOAD_TIPOS_PERMITIDOS[mime]

    def listar(self, paciente_id: int) -> list:
        with get_db() as conn:
            if not conn.execute("SELECT id FROM pacientes WHERE id=%s", (paciente_id,)).fetchone():
                raise ValueError("Paciente no encontrado.")
            rows = conn.execute(
                """SELECT h.id, h.fecha, h.tipo, h.titulo, h.contenido,
                          h.archivo_nombre, h.archivo_mime, h.created_at, h.updated_at,
                          h.medico_id, h.usuario_id,
                          m.nombre||' '||m.apellido AS medico_nombre,
                          u.nombre AS usuario_nombre, u.rol AS usuario_rol
                   FROM historial_clinico h
                   LEFT JOIN medicos  m ON h.medico_id  = m.id
                   LEFT JOIN usuarios u ON h.usuario_id = u.id
                   WHERE h.paciente_id = %s
                   ORDER BY h.fecha DESC, h.created_at DESC""",
                (paciente_id,)
            ).fetchall()
        return [dict(r) for r in rows]

    def obtener(self, entrada_id: int) -> dict:
        with get_db() as conn:
            row = conn.execute(
                """SELECT h.id, h.paciente_id, h.medico_id, h.usuario_id,
                          h.fecha, h.tipo, h.titulo, h.contenido,
                          h.archivo_nombre, h.archivo_mime, h.created_at, h.updated_at,
                          m.nombre||' '||m.apellido AS medico_nombre,
                          u.nombre AS usuario_nombre, u.rol AS usuario_rol
                   FROM historial_clinico h
                   LEFT JOIN medicos  m ON h.medico_id  = m.id
                   LEFT JOIN usuarios u ON h.usuario_id = u.id
                   WHERE h.id = %s""",
                (entrada_id,)
            ).fetchone()
        if not row:
            raise ValueError("Entrada no encontrada.")
        return dict(row)

    def crear(self, paciente_id: int, data: dict, usuario: dict) -> dict:
        tipo   = (data.get("tipo") or "").strip()
        titulo = (data.get("titulo") or "").strip()
        if tipo not in self.TIPOS:
            raise ValueError(f"Tipo inválido. Opciones: {', '.join(self.TIPOS)}")
        if not titulo:
            raise ValueError("El título es obligatorio.")
        fecha = (data.get("fecha") or _ahora().strftime("%Y-%m-%d")).strip()
        with get_db() as conn:
            if not conn.execute("SELECT id FROM pacientes WHERE id=%s", (paciente_id,)).fetchone():
                raise ValueError("Paciente no encontrado.")
            cur = conn.execute(
                """INSERT INTO historial_clinico
                   (paciente_id, medico_id, usuario_id, fecha, tipo, titulo, contenido)
                   VALUES (%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
                (paciente_id, usuario.get("medico_id"), usuario.get("id"),
                 fecha, tipo, titulo, (data.get("contenido") or "").strip())
            )
            return {"id": cur.fetchone()["id"], "mensaje": "Entrada creada correctamente."}

    def editar(self, entrada_id: int, data: dict) -> dict:
        titulo = (data.get("titulo") or "").strip()
        if not titulo:
            raise ValueError("El título es obligatorio.")
        with get_db() as conn:
            if not conn.execute("SELECT id FROM historial_clinico WHERE id=%s", (entrada_id,)).fetchone():
                raise ValueError("Entrada no encontrada.")
            conn.execute(
                """UPDATE historial_clinico
                   SET titulo=%s, contenido=%s, fecha=%s, updated_at=%s
                   WHERE id=%s""",
                (titulo, (data.get("contenido") or "").strip(),
                 data.get("fecha") or _ahora().strftime("%Y-%m-%d"),
                 _ahora().isoformat(), entrada_id)
            )
        return {"mensaje": "Entrada actualizada correctamente."}

    def eliminar(self, entrada_id: int) -> dict:
        with get_db() as conn:
            cursor = conn.execute("DELETE FROM historial_clinico WHERE id=%s", (entrada_id,))
            if cursor.rowcount != 1:
                raise ValueError("Entrada no encontrada.")
        return {"mensaje": "Entrada eliminada."}

    def subir_archivo(self, entrada_id: int, archivo) -> dict:
        datos, mime, ext = self._validar_archivo(archivo)
        nombre = secure_filename(archivo.filename or "") or f"archivo{ext}"
        with get_db() as conn:
            cursor = conn.execute(
                """UPDATE historial_clinico
                   SET archivo_nombre=%s, archivo_datos=%s, archivo_mime=%s,
                       archivo_path=NULL, updated_at=%s
                   WHERE id=%s""",
                (nombre, datos, mime, _ahora().isoformat(), entrada_id),
            )
            if cursor.rowcount != 1:
                raise ValueError("Entrada no encontrada.")
        return {"mensaje": "Archivo subido.", "archivo_nombre": nombre}

    def descargar_archivo(self, entrada_id: int) -> tuple:
        """Retorna (datos, nombre, mime) desde PostgreSQL."""
        with get_db() as conn:
            row = conn.execute(
                "SELECT archivo_datos, archivo_path, archivo_nombre, archivo_mime FROM historial_clinico WHERE id=%s",
                (entrada_id,),
            ).fetchone()
        if not row or row["archivo_datos"] is None:
            if row and row["archivo_path"]:
                raise ValueError("El archivo anterior requiere migración o una nueva carga.")
            raise ValueError("Esta entrada no tiene archivo adjunto.")
        return bytes(row["archivo_datos"]), row["archivo_nombre"], row["archivo_mime"]

    def eliminar_archivo(self, entrada_id: int) -> dict:
        with get_db() as conn:
            cursor = conn.execute(
                """UPDATE historial_clinico
                   SET archivo_nombre=NULL, archivo_datos=NULL, archivo_mime=NULL,
                       archivo_path=NULL, updated_at=%s
                   WHERE id=%s""",
                (_ahora().isoformat(), entrada_id),
            )
            if cursor.rowcount != 1:
                raise ValueError("Entrada no encontrada.")
        return {"mensaje": "Archivo eliminado."}


class AgenteConsultorios:
    """Gestiona los consultorios del sistema — configurable por cada cliente."""

    def listar(self, solo_activos=True) -> list:
        with get_db() as conn:
            if solo_activos:
                rows = conn.execute(
                    "SELECT * FROM consultorios WHERE activo=1 ORDER BY nombre"
                ).fetchall()
            else:
                rows = conn.execute(
                    "SELECT * FROM consultorios ORDER BY activo DESC, nombre"
                ).fetchall()
        return [dict(r) for r in rows]

    def obtener(self, cid: int) -> dict:
        with get_db() as conn:
            row = conn.execute(
                "SELECT * FROM consultorios WHERE id=%s", (cid,)
            ).fetchone()
        if not row:
            raise ValueError("Consultorio no encontrado.")
        return dict(row)

    def crear(self, data: dict) -> dict:
        nombre = (data.get("nombre") or "").strip()
        if not nombre:
            raise ValueError("El nombre del consultorio es obligatorio.")
        with get_db() as conn:
            try:
                cur = conn.execute(
                    "INSERT INTO consultorios (nombre, direccion, telefono) VALUES (%s,%s,%s) RETURNING id",
                    (nombre,
                     (data.get("direccion") or "").strip(),
                     (data.get("telefono") or "").strip())
                )
                return {"id": cur.fetchone()["id"], "mensaje": "Consultorio creado correctamente."}
            except psycopg.errors.UniqueViolation:
                raise ValueError(f"Ya existe un consultorio con el nombre '{nombre}'.")

    def editar(self, cid: int, data: dict) -> dict:
        nombre = (data.get("nombre") or "").strip()
        if not nombre:
            raise ValueError("El nombre del consultorio es obligatorio.")
        with get_db() as conn:
            if not conn.execute("SELECT id FROM consultorios WHERE id=%s", (cid,)).fetchone():
                raise ValueError("Consultorio no encontrado.")
            try:
                conn.execute(
                    "UPDATE consultorios SET nombre=%s, direccion=%s, telefono=%s WHERE id=%s",
                    (nombre,
                     (data.get("direccion") or "").strip(),
                     (data.get("telefono") or "").strip(),
                     cid)
                )
            except psycopg.errors.UniqueViolation:
                raise ValueError(f"Ya existe un consultorio con el nombre '{nombre}'.")
        return {"mensaje": "Consultorio actualizado correctamente."}

    def toggle_activo(self, cid: int) -> dict:
        with get_db() as conn:
            row = conn.execute("SELECT activo FROM consultorios WHERE id=%s", (cid,)).fetchone()
            if not row:
                raise ValueError("Consultorio no encontrado.")
            nuevo = 0 if row["activo"] else 1
            conn.execute("UPDATE consultorios SET activo=%s WHERE id=%s", (nuevo, cid))
        return {"mensaje": f"Consultorio {'activado' if nuevo else 'desactivado'}."}

    def eliminar(self, cid: int) -> dict:
        with get_db() as conn:
            # Verificar si tiene turnos asociados
            n = conn.execute(
                "SELECT COUNT(*) AS total FROM turnos WHERE consultorio=(SELECT nombre FROM consultorios WHERE id=%s)",
                (cid,)
            ).fetchone()["total"]
            if n > 0:
                raise ValueError(f"No se puede eliminar — tiene {n} turno(s) asociado(s). Desactivalo en su lugar.")
            conn.execute("DELETE FROM consultorios WHERE id=%s", (cid,))
        return {"mensaje": "Consultorio eliminado."}


# ══════════════════════════════════════════════
#  DECORADORES DE AUTENTICACIÓN
# ══════════════════════════════════════════════

def login_required(f):
    @wraps(f)
    def decorated(*args, **kwargs):
        if "usuario" not in session:
            return jsonify({"ok": False, "error": "No autenticado.", "code": 401}), 401
        return f(*args, **kwargs)
    return decorated


def roles_required(*roles):
    def decorator(f):
        @wraps(f)
        def decorated(*args, **kwargs):
            if "usuario" not in session:
                return jsonify({"ok": False, "error": "No autenticado.", "code": 401}), 401
            if session["usuario"]["rol"] not in roles:
                return jsonify({"ok": False, "error": "Sin permisos para esta acción.", "code": 403}), 403
            return f(*args, **kwargs)
        return decorated
    return decorator


def usuario_actual():
    return session.get("usuario", {})


def historial_permitido(pid=None, hid=None):
    u = usuario_actual()
    if u.get("rol") == "admin":
        return True
    if u.get("rol") != "medico" or not u.get("medico_id"):
        return False
    with get_db() as conn:
        if hid is not None:
            paciente = "SELECT paciente_id FROM historial_clinico WHERE id=%s"
            referencia = hid
        else:
            paciente = "SELECT %s"
            referencia = pid
        return conn.execute(
            f"""SELECT 1 FROM turnos
                WHERE medico_id=%s AND paciente_id=({paciente})
                  AND estado<>'cancelado' LIMIT 1""",
            (u["medico_id"], referencia)
        ).fetchone() is not None


def historial_required(f):
    @roles_required("admin", "medico")
    @wraps(f)
    def decorated(**kwargs):
        if not historial_permitido(**kwargs):
            return err("Sin acceso al historial de este paciente.", 403)
        return f(**kwargs)
    return decorated


# ══════════════════════════════════════════════
#  ORQUESTADOR
# ══════════════════════════════════════════════

class Orquestador:
    def __init__(self):
        self.agente_paciente       = AgentePaciente()
        self.agente_medico         = AgenteMedico()
        self.agente_horarios       = AgenteHorariosMedico()
        self.agente_disponibilidad = AgenteDisponibilidad()
        self.agente_turnos         = AgenteGestionTurnos()
        self.agente_notificaciones = AgenteNotificaciones()
        self.agente_auth           = AgenteAuth()
        self.agente_reset          = AgenteResetPassword()
        self.agente_historial      = AgenteHistorial()
        self.agente_consultorios   = AgenteConsultorios()

    def listar_pacientes(self, q=None):
        return self.agente_paciente.buscar(q) if q else self.agente_paciente.listar()

    def obtener_paciente(self, pid):
        return self.agente_paciente.obtener(pid)

    def crear_paciente(self, data):
        return self.agente_paciente.crear(data)

    def actualizar_paciente(self, pid, data):
        return self.agente_paciente.actualizar(pid, data)

    def eliminar_paciente(self, pid):
        return self.agente_paciente.eliminar(pid)

    def obras_sociales(self):
        return self.agente_paciente.obras_sociales()

    def listar_medicos(self, especialidad=None):
        return self.agente_medico.listar(especialidad)

    def especialidades(self):
        return self.agente_medico.especialidades()

    def crear_medico(self, data):
        return self.agente_medico.crear(data)

    def eliminar_medico(self, mid):
        return self.agente_medico.eliminar(mid)

    def obtener_horarios_medico(self, medico_id):
        return self.agente_horarios.obtener(medico_id)

    def guardar_horarios_medico(self, medico_id, dias):
        return self.agente_horarios.guardar(medico_id, dias)

    def consultar_disponibilidad(self, medico_id, fecha):
        return self.agente_disponibilidad.consultar(medico_id, fecha)

    def agenda_semana(self, medico_id):
        return self.agente_disponibilidad.agenda_semana(medico_id)

    def solicitar_turno(self, data):
        return self.agente_turnos.solicitar(
            data, self.agente_disponibilidad, self.agente_notificaciones
        )

    def cancelar_turno(self, turno_id):
        return self.agente_turnos.cancelar(turno_id, self.agente_notificaciones)

    def confirmar_turno(self, turno_id):
        return self.agente_turnos.confirmar(turno_id)

    def listar_turnos(self, **kwargs):
        return self.agente_turnos.listar(**kwargs)
    def agenda_hoy(self):
        return self.agente_turnos.agenda_hoy()

    def obtener_turno(self, turno_id):
        return self.agente_turnos.obtener(turno_id)

    def guardar_nota_turno(self, turno_id, notas):
        return self.agente_turnos.guardar_nota(turno_id, notas)

    def historial_notificaciones(self, medico_id=None):
        return self.agente_notificaciones.historial(medico_id=medico_id)

    def login(self, username, password):
        return self.agente_auth.login(username, password)

    def listar_usuarios(self):
        return self.agente_auth.listar_usuarios()

    def crear_usuario(self, data):
        return self.agente_auth.crear_usuario(data)

    def cambiar_password(self, uid, actual, nuevo):
        return self.agente_auth.cambiar_password(uid, actual, nuevo)

    def toggle_usuario(self, uid):
        return self.agente_auth.toggle_activo(uid)

    def eliminar_usuario(self, uid):
        return self.agente_auth.eliminar(uid)

    def generar_reset(self, username):
        return self.agente_reset.generar(username)

    def tokens_activos(self):
        return self.agente_reset.tokens_activos()

    def resetear_password(self, username, codigo, nueva):
        return self.agente_reset.resetear(username, codigo, nueva)

    # ── Historial clínico ─────────────────────────────────────────────────
    def listar_historial(self, paciente_id):
        return self.agente_historial.listar(paciente_id)

    def obtener_historial(self, entrada_id):
        return self.agente_historial.obtener(entrada_id)

    def crear_historial(self, paciente_id, data, usuario):
        return self.agente_historial.crear(paciente_id, data, usuario)

    def editar_historial(self, entrada_id, data):
        return self.agente_historial.editar(entrada_id, data)

    def eliminar_historial(self, entrada_id):
        return self.agente_historial.eliminar(entrada_id)

    def subir_archivo_historial(self, entrada_id, archivo):
        return self.agente_historial.subir_archivo(entrada_id, archivo)

    def descargar_archivo_historial(self, entrada_id):
        return self.agente_historial.descargar_archivo(entrada_id)

    def eliminar_archivo_historial(self, entrada_id):
        return self.agente_historial.eliminar_archivo(entrada_id)

    # ── Consultorios ──────────────────────────────────────────────────────
    def listar_consultorios(self, solo_activos=True):
        return self.agente_consultorios.listar(solo_activos)

    def obtener_consultorio(self, cid):
        return self.agente_consultorios.obtener(cid)

    def crear_consultorio(self, data):
        return self.agente_consultorios.crear(data)

    def editar_consultorio(self, cid, data):
        return self.agente_consultorios.editar(cid, data)

    def toggle_consultorio(self, cid):
        return self.agente_consultorios.toggle_activo(cid)

    def eliminar_consultorio(self, cid):
        return self.agente_consultorios.eliminar(cid)

    def stats_para_usuario(self, medico_id=None):
        with get_db() as conn:
            hoy    = _hoy().isoformat()
            filtro = " AND medico_id=%s" if medico_id else ""
            p_hoy  = (hoy, medico_id) if medico_id else (hoy,)
            p_pend = (medico_id,)      if medico_id else ()
            p_canc = (hoy, medico_id) if medico_id else (hoy,)
            return {
                "turnos_hoy":      conn.execute(f"SELECT COUNT(*) AS total FROM turnos WHERE fecha=%s AND estado!='cancelado'{filtro}", p_hoy).fetchone()["total"],
                "pendientes":      conn.execute(f"SELECT COUNT(*) AS total FROM turnos WHERE estado='pendiente'{filtro}", p_pend).fetchone()["total"],
                "cancelados_hoy":  conn.execute(f"SELECT COUNT(*) AS total FROM turnos WHERE fecha=%s AND estado='cancelado'{filtro}", p_canc).fetchone()["total"],
                "total_pacientes": conn.execute("SELECT COUNT(*) AS total FROM pacientes").fetchone()["total"],
                "total_medicos":   conn.execute("SELECT COUNT(*) AS total FROM medicos").fetchone()["total"],
            }


orquestador = Orquestador()


# ══════════════════════════════════════════════
#  RUTAS
# ══════════════════════════════════════════════

def ok(data):
    return jsonify({"ok": True, "data": data})

def err(msg, code=400):
    if code >= 500:
        logger.error("ERROR %d | %s %s", code, request.method, request.endpoint)
        msg = "Error interno del servidor."
    return jsonify({"ok": False, "error": str(msg)}), code


# ── Logging de requests ───────────────────────────────────────────────────────
import time as _time

# Tipos de los cuerpos JSON aceptados por las rutas de escritura.
_PACIENTE_CAMPOS = {k: str for k in ("nombre", "apellido", "dni", "email", "telefono",
                                         "direccion", "obra_social")}
_PACIENTE_CAMPOS["fecha_nacimiento"] = (str, type(None))
_CONSULTORIO_CAMPOS = {k: str for k in ("nombre", "direccion", "telefono")}
_HISTORIAL_CAMPOS = {k: str for k in ("tipo", "titulo", "contenido", "fecha")}
_JSON_CAMPOS = {
    "api_onboarding_completar": {"nombre_consultorio": str, "password_nueva": str},
    "api_set_nombre_consultorio": {"nombre": str},
    "api_usuarios_post": {"username": str, "nombre": str, "password": str,
                          "rol": str, "medico_id": (int, str, type(None))},
    "api_usuario_reset_password": {"password": str},
    "api_pacientes_post": _PACIENTE_CAMPOS,
    "api_paciente_put": _PACIENTE_CAMPOS,
    "api_medicos_post": {k: str for k in ("nombre", "apellido", "especialidad", "matricula", "email")},
    "api_horarios_put": {"dias": list},
    "api_turnos_post": {"paciente_id": (int, str), "medico_id": (int, str),
                         "fecha": str, "hora": str, "duracion_min": int,
                         "motivo": str, "consultorio": str},
    "api_turno_nota": {"notas": str},
    "api_historial_crear": _HISTORIAL_CAMPOS,
    "api_historial_editar": _HISTORIAL_CAMPOS,
    "api_consultorios_post": _CONSULTORIO_CAMPOS,
    "api_consultorio_put": _CONSULTORIO_CAMPOS,
}


def _texto_valido(value):
    if len(value) > 32767 or re.search(r"[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]", value):
        return False
    try:
        value.encode("utf-8")
    except UnicodeEncodeError:
        return False
    return True


def _id_valido(value):
    if type(value) is str and value.isascii() and value.isdigit() and len(value) <= 10:
        value = int(value)
    return type(value) is int and 0 < value <= 2147483647


def _fecha_valida(value):
    try:
        return date.fromisoformat(value).isoformat() == value
    except (TypeError, ValueError):
        return False


def _hora_valida(value):
    return isinstance(value, str) and re.fullmatch(r"(?:[01][0-9]|2[0-3]):[0-5][0-9]", value) is not None


def _validar_campos(data, campos):
    if not isinstance(data, dict):
        return False
    for key, value in data.items():
        # Los campos desconocidos no se persisten; validar los reconocidos.
        if key not in campos:
            continue
        tipos = campos[key] if isinstance(campos[key], tuple) else (campos[key],)
        if type(value) not in tipos or (isinstance(value, str) and not _texto_valido(value)):
            return False
        if key in ("medico_id", "paciente_id") and value is not None and not _id_valido(value):
            return False
        if key in ("fecha", "fecha_nacimiento") and value and not _fecha_valida(value):
            return False
        if key == "hora" and not _hora_valida(value):
            return False
    return True


def _validar_horarios(dias):
    if not isinstance(dias, list) or len(dias) > 7:
        return False
    vistos = set()
    for d in dias:
        if not isinstance(d, dict) or type(d.get("dia_semana")) is not int:
            return False
        dia = d["dia_semana"]
        activo = d.get("activo", False)
        intervalo = d.get("intervalo_min", 30)
        hi, hf = d.get("hora_inicio", ""), d.get("hora_fin", "")
        if (not 0 <= dia <= 6 or dia in vistos or type(activo) is not bool
                or type(intervalo) is not int or intervalo not in AgenteHorariosMedico.INTERVALOS_VALIDOS
                or not isinstance(hi, str) or not isinstance(hf, str)
                or (hi and not _hora_valida(hi)) or (hf and not _hora_valida(hf))
                or (activo and (not hi or not hf or hi >= hf))):
            return False
        vistos.add(dia)
    return True


def _validar_peticion():
    for key, value in request.args.items(multi=True):
        if not _texto_valido(value):
            return err("Parámetro inválido.")
        if key in ("paciente_id", "medico_id") and not _id_valido(value):
            return err("Identificador inválido.")
        if key == "fecha" and value and not _fecha_valida(value):
            return err("Fecha inválida.")
    campos = _JSON_CAMPOS.get(request.endpoint)
    if campos is not None:
        data = request.get_json(silent=True)
        if not _validar_campos(data, campos):
            return err("JSON inválido o tipos de campos incorrectos.")
        if request.endpoint == "api_horarios_put" and not _validar_horarios(data.get("dias")):
            return err("Horarios inválidos.")
    return None


@app.before_request
def _antes_de_request():
    request._start_time = _time.monotonic()
    if request.endpoint == "api_ping":
        return None
    if IS_PROD and request.path.startswith("/api/") and request.method not in ("GET", "HEAD", "OPTIONS"):
        if request.headers.get("Origin") != APP_ORIGIN:
            return err("Origen no autorizado.", 403)
    u = usuario_actual()
    if u:
        with get_db() as conn:
            row = conn.execute(
                "SELECT id, username, rol, nombre, medico_id, version_sesion FROM usuarios WHERE id=%s AND activo=1",
                (u.get("id"),)
            ).fetchone()
        if (not row or row["version_sesion"] != session.get("version_sesion")
                or (row["rol"] == "medico" and not row["medico_id"])):
            session.clear()
        else:
            actual = dict(row)
            actual.pop("version_sesion")
            if actual != u:
                session["usuario"] = actual
    return _validar_peticion()

@app.after_request
def _despues_de_request(response):
    """Loguea cada request con método, ruta, status y duración."""
    if request.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    if request.endpoint == "api_ping":
        return response
    duracion_ms = int((_time.monotonic() - getattr(request, '_start_time', _time.monotonic())) * 1000)
    u = session.get("usuario", {})
    usuario_str = u.get("username", "anon")

    # WARNING para errores de cliente/servidor, INFO para el resto
    nivel = logging.WARNING if response.status_code >= 400 else logging.INFO
    logger.log(
        nivel,
        "%s %s → %d (%dms) [%s]",
        request.method, repr(request.path), response.status_code, duracion_ms, repr(usuario_str)
    )
    return response


# ── Manejadores de error globales ─────────────────────────────────────────────
@app.errorhandler(404)
def error_404(e):
    logger.info("404 | %s %r", request.method, request.path)
    return jsonify({"ok": False, "error": "Ruta no encontrada."}), 404

@app.errorhandler(405)
def error_405(e):
    logger.warning("405 | %s %r", request.method, request.path)
    return jsonify({"ok": False, "error": "Método no permitido."}), 405

@app.errorhandler(413)
def error_413(e):
    return jsonify({"ok": False, "error": "La solicitud supera el límite de 4 MB."}), 413


@app.errorhandler(Exception)
def error_no_manejado(e):
    """No registrar parámetros SQL, mensajes de excepción ni datos de pacientes."""
    if isinstance(e, HTTPException):
        return jsonify({"ok": False, "error": e.name}), e.code
    logger.critical("EXCEPCIÓN NO MANEJADA | %s %s | %s",
                    request.method, request.endpoint, type(e).__name__)
    return jsonify({"ok": False, "error": "Error interno del servidor."}), 500



@app.route("/")
def index():
    return render_template("index.html")


# ── Health check ─────────────────────────────────────────────────────────────
# Capacitor (y cualquier proxy/load balancer) puede llamar a este endpoint
# para saber si el servidor está vivo antes de mostrar la app.
@app.route("/api/ping")
def api_ping():
    return jsonify({"ok": True})


@app.route("/api/health")
def api_health():
    return jsonify({
        "ok":      True,
        "status":  "ok",
        "version": APP_VERSION,
        "soporte": SOPORTE_EMAIL,
        "web":     SOPORTE_WEB,
        "env":     FLASK_ENV,
        "nombre_consultorio": config_get("nombre_consultorio", "MediTurno"),
        "onboarding_completado": onboarding_completado(),
    })


@app.route("/api/onboarding/estado")
def api_onboarding_estado():
    """Devuelve si el wizard fue completado. No requiere autenticación."""
    return ok({
        "completado": onboarding_completado(),
        "nombre_consultorio": config_get("nombre_consultorio", ""),
    })


@app.route("/api/onboarding/completar", methods=["POST"])
@roles_required("admin")
def api_onboarding_completar():
    """
    Recibe los datos del wizard y los persiste.
    Marca el onboarding como completado.
    Campos esperados:
      - nombre_consultorio: str (obligatorio)
      - password_nueva: str (obligatorio, min 8 chars)
    """
    data = request.json or {}
    nombre = (data.get("nombre_consultorio") or "").strip()
    pwd    = (data.get("password_nueva")     or "").strip()

    if not nombre:
        return err("El nombre del consultorio es obligatorio.")
    if len(nombre) > 80:
        return err("El nombre del consultorio no puede superar 80 caracteres.")
    if not pwd:
        return err("La nueva contraseña es obligatoria.")
    if not _password_valida(pwd, minimo=8):
        return err("La contraseña debe tener al menos 8 caracteres.")

    # Guardar nombre del consultorio
    config_set("nombre_consultorio", nombre)

    # Cambiar contraseña del admin actual
    uid = session["usuario"]["id"]
    with get_db() as conn:
        version = conn.execute(
            "UPDATE usuarios SET password_hash=%s, version_sesion=version_sesion+1 WHERE id=%s RETURNING version_sesion",
            (_hash_password(pwd), uid)
        ).fetchone()["version_sesion"]
        conn.execute("DELETE FROM reset_tokens WHERE usuario_id=%s", (uid,))
    session["version_sesion"] = version

    # Marcar onboarding como completado
    config_set("onboarding_completado", "1")

    logger.info("Onboarding completado.")
    return ok({"mensaje": f"Configuración guardada. Bienvenido/a a {nombre}."})


@app.route("/api/configuracion/nombre_consultorio", methods=["PUT"])
@roles_required("admin")
def api_set_nombre_consultorio():
    """Permite cambiar el nombre del consultorio después del onboarding."""
    nombre = ((request.json or {}).get("nombre") or "").strip()
    if not nombre:
        return err("El nombre es obligatorio.")
    if len(nombre) > 80:
        return err("El nombre no puede superar 80 caracteres.")
    config_set("nombre_consultorio", nombre)
    return ok({"mensaje": "Nombre actualizado.", "nombre": nombre})


# ── Auth ──────────────────────────────────────────────────────────────────────
def _credenciales_json():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return {}
    return data


def _auth_json_valido(campos):
    return _validar_campos(request.get_json(silent=True), {k: str for k in campos})



def _username(data):
    value = data.get("username")
    if not isinstance(value, str):
        return ""
    value = value.strip().lower()
    try:
        value.encode()
    except UnicodeEncodeError:
        return ""
    return value if len(value) <= 128 and "\x00" not in value else ""


def _password_valida(value, minimo=1):
    if not isinstance(value, str) or len(value) < minimo:
        return False
    try:
        return len(value.encode()) <= 72
    except UnicodeEncodeError:
        return False


def _respuesta_bloqueo(segundos):
    return jsonify({"ok": False, "error": "Demasiados intentos. Intentá más tarde.",
                    "bloqueado": True, "segundos_bloqueo": segundos}), 429, {
        "Retry-After": str(segundos)
    }


@app.route("/api/auth/login", methods=["POST"])
def api_login():
    data = _credenciales_json()
    username = _username(data)
    restantes, segundos = _rate_limiter.consumir("login", username)
    if restantes < 0:
        return _respuesta_bloqueo(segundos)
    if not _auth_json_valido(("username", "password")):
        return err("JSON inválido o tipos de campos incorrectos.")
    try:
        password = data.get("password")
        if not username or not _password_valida(password):
            raise ValueError("Credenciales incorrectas.")
        usuario = orquestador.login(username, password)
    except ValueError:
        if restantes == 0:
            return _respuesta_bloqueo(segundos)
        return jsonify({"ok": False, "error": "Usuario o contraseña incorrectos.",
                        "bloqueado": False, "intentos_restantes": restantes}), 401
    session.clear()
    session["version_sesion"] = usuario.pop("version_sesion")
    session["usuario"] = usuario
    session.permanent = True
    return ok(usuario)

@app.route("/api/auth/logout", methods=["POST"])
def api_logout():
    session.clear()
    return ok({"mensaje": "Sesión cerrada."})

@app.route("/api/auth/me")
def api_me():
    u = usuario_actual()
    if not u:
        return jsonify({"ok": False, "error": "No autenticado.", "code": 401}), 401
    return ok(u)


# ── Recuperación de contraseña ────────────────────────────────────────────────

@app.route("/api/auth/recuperar", methods=["POST"])
def api_recuperar():
    username = _username(_credenciales_json())
    restantes, segundos = _rate_limiter.consumir("recuperar", username)
    if restantes < 0:
        return _respuesta_bloqueo(segundos)
    if not _auth_json_valido(("username",)):
        return err("JSON inválido o tipos de campos incorrectos.")
    if not username:
        return err("Ingresá tu nombre de usuario.")
    return ok(orquestador.generar_reset(username))


@app.route("/api/auth/reset-password", methods=["POST"])
def api_reset_password():
    data = _credenciales_json()
    username = _username(data)
    restantes, segundos = _rate_limiter.consumir("reset", username)
    if restantes < 0:
        return _respuesta_bloqueo(segundos)
    if not _auth_json_valido(("username", "codigo", "nueva_password")):
        return err("JSON inválido o tipos de campos incorrectos.")
    try:
        codigo, nueva = data.get("codigo"), data.get("nueva_password")
        if not username or not isinstance(codigo, str) or not _password_valida(nueva, minimo=6):
            raise ValueError("Datos inválidos. Revisá el código y la nueva contraseña.")
        return ok(orquestador.resetear_password(username, codigo, nueva))
    except ValueError as e:
        if restantes == 0:
            return _respuesta_bloqueo(segundos)
        return err(e)

@app.route("/api/auth/tokens-activos")
@roles_required("admin")
def api_tokens_activos():
    """Solo para admin: ver los códigos de recuperación vigentes."""
    response = ok(orquestador.tokens_activos())
    response.headers["Cache-Control"] = "no-store"
    return response


# ── Usuarios (solo admin) ─────────────────────────────────────────────────────
@app.route("/api/usuarios", methods=["GET"])
@roles_required("admin")
def api_usuarios_get():
    return ok(orquestador.listar_usuarios())

@app.route("/api/usuarios", methods=["POST"])
@roles_required("admin")
def api_usuarios_post():
    try:
        return ok(orquestador.crear_usuario(request.json)), 201
    except ValueError as e:
        return err(e)

@app.route("/api/usuarios/<int:uid>/toggle", methods=["POST"])
@roles_required("admin")
def api_usuario_toggle(uid):
    try:
        return ok(orquestador.toggle_usuario(uid))
    except ValueError as e:
        return err(e)

@app.route("/api/usuarios/<int:uid>", methods=["DELETE"])
@roles_required("admin")
def api_usuario_delete(uid):
    if session["usuario"]["id"] == uid:
        return err("No podés eliminar tu propio usuario.")
    try:
        return ok(orquestador.eliminar_usuario(uid))
    except ValueError as e:
        return err(e)

@app.route("/api/usuarios/<int:uid>/reset-password", methods=["PUT"])
@roles_required("admin")
def api_usuario_reset_password(uid):
    """El admin resetea la contraseña de cualquier usuario sin necesitar la actual."""
    password = _credenciales_json().get("password")
    if not _password_valida(password, minimo=8):
        return err("La contraseña debe tener al menos 8 caracteres.")
    # No puede resetearse la propia contraseña por esta vía (tiene su propio endpoint)
    if session["usuario"]["id"] == uid:
        return err("Para cambiar tu propia contraseña usá la opción en tu perfil.")
    with get_db() as conn:
        row = conn.execute("SELECT id FROM usuarios WHERE id=%s FOR UPDATE", (uid,)).fetchone()
        if not row:
            return err("Usuario no encontrado.", 404)
        conn.execute(
            "UPDATE usuarios SET password_hash=%s, version_sesion=version_sesion+1 WHERE id=%s",
            (_hash_password(password), uid)
        )
        conn.execute("DELETE FROM reset_tokens WHERE usuario_id=%s", (uid,))
    logger.info("Admin %r reseteó la contraseña del usuario id=%s",
                session["usuario"]["username"], uid)
    return ok({"mensaje": "Contraseña actualizada correctamente."})

@app.route("/api/auth/cambiar-password", methods=["PUT"])
@login_required
def api_cambiar_password():
    restantes, segundos = _rate_limiter.consumir("cambiar", session["usuario"]["username"])
    if restantes < 0:
        return _respuesta_bloqueo(segundos)
    if not _auth_json_valido(("actual", "nuevo")):
        return err("JSON inválido o tipos de campos incorrectos.")
    try:
        data = _credenciales_json()
        uid = session["usuario"]["id"]
        resultado = orquestador.cambiar_password(uid, data.get("actual"), data.get("nuevo"))
        session["version_sesion"] = resultado.pop("version_sesion")
        return ok(resultado)
    except ValueError as e:
        if restantes == 0:
            return _respuesta_bloqueo(segundos)
        return err(e)


# ── Stats ─────────────────────────────────────────────────────────────────────
@app.route("/api/stats")
@login_required
def api_stats():
    u   = usuario_actual()
    mid = u.get("medico_id") if u.get("rol") == "medico" else None
    return ok(orquestador.stats_para_usuario(mid))


# ── Pacientes ────────────────────────────────────────────────────────────────
@app.route("/api/pacientes", methods=["GET"])
@login_required
def api_pacientes_get():
    return ok(orquestador.listar_pacientes(request.args.get("q")))

@app.route("/api/pacientes", methods=["POST"])
@roles_required("admin", "recepcionista", "medico")
def api_pacientes_post():
    try:
        return ok(orquestador.crear_paciente(request.json)), 201
    except ValueError as e:
        return err(e)

@app.route("/api/pacientes/<int:pid>", methods=["GET"])
@login_required
def api_paciente_get(pid):
    try:
        paciente = orquestador.obtener_paciente(pid)
        paciente["historial_permitido"] = historial_permitido(pid=pid)
        return ok(paciente)
    except ValueError as e:
        return err(e, 404)

@app.route("/api/pacientes/<int:pid>", methods=["PUT"])
@roles_required("admin", "recepcionista", "medico")
def api_paciente_put(pid):
    try:
        return ok(orquestador.actualizar_paciente(pid, request.json))
    except ValueError as e:
        return err(e)

@app.route("/api/pacientes/<int:pid>", methods=["DELETE"])
@roles_required("admin", "recepcionista")
def api_pacientes_delete(pid):
    try:
        return ok(orquestador.eliminar_paciente(pid))
    except ValueError as e:
        return err(e)

@app.route("/api/obras_sociales")
@login_required
def api_obras_sociales():
    return ok(orquestador.obras_sociales())


# ── Médicos ───────────────────────────────────────────────────────────────────
@app.route("/api/medicos", methods=["GET"])
@login_required
def api_medicos_get():
    return ok(orquestador.listar_medicos(request.args.get("especialidad")))

@app.route("/api/medicos", methods=["POST"])
@roles_required("admin")
def api_medicos_post():
    try:
        return ok(orquestador.crear_medico(request.json)), 201
    except ValueError as e:
        return err(e)

@app.route("/api/medicos/<int:mid>", methods=["DELETE"])
@roles_required("admin")
def api_medicos_delete(mid):
    try:
        return ok(orquestador.eliminar_medico(mid))
    except ValueError as e:
        return err(e)

@app.route("/api/especialidades")
@login_required
def api_especialidades():
    return ok(orquestador.especialidades())


# ── Horarios ─────────────────────────────────────────────────────────────────
@app.route("/api/medicos/<int:mid>/horarios", methods=["GET"])
@login_required
def api_horarios_get(mid):
    u = usuario_actual()
    if u["rol"] == "medico" and u["medico_id"] != mid:
        return err("Solo podés ver tus propios horarios.", 403)
    try:
        return ok(orquestador.obtener_horarios_medico(mid))
    except ValueError as e:
        return err(e, 404)

@app.route("/api/medicos/<int:mid>/horarios", methods=["PUT"])
@login_required
def api_horarios_put(mid):
    u = usuario_actual()
    if u["rol"] == "medico" and u["medico_id"] != mid:
        return err("Solo podés editar tus propios horarios.", 403)
    try:
        dias = (request.json or {}).get("dias", [])
        return ok(orquestador.guardar_horarios_medico(mid, dias))
    except ValueError as e:
        return err(e)

# ── Disponibilidad ────────────────────────────────────────────────────────────
@app.route("/api/disponibilidad")
@login_required
def api_disponibilidad():
    mid   = request.args.get("medico_id", type=int)
    fecha = request.args.get("fecha")
    if not mid or not fecha:
        return err("Se requiere medico_id y fecha.")
    if usuario_actual()["rol"] == "medico" and usuario_actual()["medico_id"] != mid:
        return err("Solo podés consultar tu propia disponibilidad.", 403)
    return ok(orquestador.consultar_disponibilidad(mid, fecha))

@app.route("/api/disponibilidad/semana")
@login_required
def api_disp_semana():
    mid = request.args.get("medico_id", type=int)
    if not mid:
        return err("Se requiere medico_id.")
    if usuario_actual()["rol"] == "medico" and usuario_actual()["medico_id"] != mid:
        return err("Solo podés consultar tu propia disponibilidad.", 403)
    return ok(orquestador.agenda_semana(mid))


# ── Turnos ────────────────────────────────────────────────────────────────────
@app.route("/api/turnos", methods=["GET"])
@login_required
def api_turnos_get():
    u           = usuario_actual()
    medico_id   = request.args.get("medico_id", type=int)
    if u["rol"] == "medico":
        medico_id = u["medico_id"]
    return ok(orquestador.listar_turnos(
        fecha       = request.args.get("fecha"),
        medico_id   = medico_id,
        estado      = request.args.get("estado"),
        paciente_id = request.args.get("paciente_id", type=int),
        especialidad= request.args.get("especialidad"),
        consultorio = request.args.get("consultorio"),
    ))

@app.route("/api/turnos/hoy", methods=["GET"])
@login_required
def api_turnos_hoy():
    u   = usuario_actual()
    mid = u.get("medico_id") if u.get("rol") == "medico" else None
    if mid:
        return ok(orquestador.listar_turnos(fecha=_hoy().isoformat(), medico_id=mid))
    return ok(orquestador.agenda_hoy())


@app.route("/api/turnos/exportar")
@login_required
def api_turnos_exportar():
    """Genera y descarga un archivo Excel con los turnos filtrados."""
    u            = usuario_actual()
    medico_id    = request.args.get("medico_id", type=int)
    fecha        = request.args.get("fecha")
    estado       = request.args.get("estado")
    especialidad = request.args.get("especialidad")
    consultorio  = request.args.get("consultorio")

    # El médico solo puede exportar sus propios turnos
    if u["rol"] == "medico":
        medico_id = u["medico_id"]

    turnos = orquestador.listar_turnos(
        fecha=fecha, medico_id=medico_id, estado=estado,
        especialidad=especialidad, consultorio=consultorio
    )

    # ── Construir el Excel ────────────────────────────────────────────────
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Turnos"

    # Colores
    AZUL_HEADER = "1A56DB"
    AZUL_CLARO  = "EFF4FF"
    GRIS_FILA   = "F7F6FA"
    VERDE       = "047857"
    VERDE_BG    = "ECFDF5"
    ROJO        = "B91C1C"
    ROJO_BG     = "FEF2F2"
    AMBER       = "92400E"
    AMBER_BG    = "FFFBEB"

    # Borde fino
    borde = Border(
        left=Side(style="thin", color="E5E7EB"),
        right=Side(style="thin", color="E5E7EB"),
        top=Side(style="thin", color="E5E7EB"),
        bottom=Side(style="thin", color="E5E7EB"),
    )

    # ── Título del reporte ───────────────────────────────────────────────
    ws.merge_cells("A1:K1")
    titulo = ws["A1"]
    titulo.value         = "MediTurno — Reporte de Turnos"
    titulo.font          = Font(name="Calibri", size=14, bold=True, color="FFFFFF")
    titulo.fill          = PatternFill("solid", fgColor=AZUL_HEADER)
    titulo.alignment     = Alignment(horizontal="center", vertical="center")
    ws.row_dimensions[1].height = 28

    # Subtítulo con filtros aplicados
    ws.merge_cells("A2:K2")
    filtros_txt = []
    if fecha:        filtros_txt.append(f"Fecha: {fecha}")
    if estado:       filtros_txt.append(f"Estado: {estado.capitalize()}")
    if especialidad: filtros_txt.append(f"Especialidad: {especialidad}")
    if consultorio:  filtros_txt.append(f"Consultorio: {consultorio}")
    if medico_id:    filtros_txt.append(f"Médico ID: {medico_id}")
    sub_txt = "  |  ".join(filtros_txt) if filtros_txt else "Todos los turnos"
    sub = ws["A2"]
    sub.value      = f"Generado: {_ahora().strftime('%d/%m/%Y %H:%M')}   —   Filtros: {sub_txt}"
    sub.font       = Font(name="Calibri", size=9, italic=True, color="6B7280")
    sub.fill       = PatternFill("solid", fgColor=AZUL_CLARO)
    sub.alignment  = Alignment(horizontal="left", vertical="center", indent=1)
    ws.row_dimensions[2].height = 16

    # ── Encabezados ──────────────────────────────────────────────────────
    COLS = [
        ("Fecha",        14),
        ("Hora",         10),
        ("Duración",     11),
        ("Paciente",     25),
        ("DNI",          13),
        ("Médico",       25),
        ("Especialidad", 20),
        ("Consultorio",  15),
        ("Motivo",       28),
        ("Notas",        35),
        ("Estado",       13),
    ]

    for col_idx, (nombre, ancho) in enumerate(COLS, start=1):
        cell = ws.cell(row=3, column=col_idx)
        cell.value     = nombre
        cell.font      = Font(name="Calibri", size=10, bold=True, color="FFFFFF")
        cell.fill      = PatternFill("solid", fgColor=AZUL_HEADER)
        cell.alignment = Alignment(horizontal="center", vertical="center")
        cell.border    = borde
        ws.column_dimensions[get_column_letter(col_idx)].width = ancho
    ws.row_dimensions[3].height = 20

    # ── Datos ────────────────────────────────────────────────────────────
    MESES = ["","Ene","Feb","Mar","Abr","May","Jun","Jul","Ago","Sep","Oct","Nov","Dic"]

    def fmt_fecha(f):
        if not f: return ""
        try:
            y, m, d = f.split("-")
            return f"{d} {MESES[int(m)]} {y}"
        except Exception:
            return f

    ESTADO_ESTILOS = {
        "confirmado": (VERDE,    VERDE_BG),
        "cancelado":  (ROJO,     ROJO_BG),
        "pendiente":  (AMBER,    AMBER_BG),
    }

    for row_idx, t in enumerate(turnos, start=4):
        fila_bg = "FFFFFF" if row_idx % 2 == 0 else GRIS_FILA
        valores = [
            fmt_fecha(t.get("fecha", "")),
            t.get("hora", ""),
            f"{t.get('duracion_min', 30)} min",
            t.get("paciente", ""),
            t.get("dni", ""),
            f"Dr/a. {t.get('medico', '')}",
            t.get("especialidad", ""),
            t.get("consultorio", "") or "",
            t.get("motivo", "") or "",
            t.get("notas", "") or "",
            (t.get("estado", "") or "").capitalize(),
        ]
        for col_idx, valor in enumerate(valores, start=1):
            # El formato XLSX permite guardar texto literal sin interpretar fórmulas.
            # Eliminar controles XML inválidos de registros anteriores a esta validación.
            if isinstance(valor, str):
                valor = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]", "", valor)
            cell = ws.cell(row=row_idx, column=col_idx, value=valor)
            if isinstance(valor, str):
                cell.data_type = "s"
            cell.font      = Font(name="Calibri", size=10)
            cell.alignment = Alignment(vertical="center", wrap_text=(col_idx in (9, 10)))
            cell.border    = borde

            # Estado con color
            if col_idx == 11:
                estado_key = (t.get("estado") or "").lower()
                color_txt, color_bg = ESTADO_ESTILOS.get(estado_key, ("374151", "F9FAFB"))
                cell.font = Font(name="Calibri", size=10, bold=True, color=color_txt)
                cell.fill = PatternFill("solid", fgColor=color_bg)
                cell.alignment = Alignment(horizontal="center", vertical="center")
            else:
                cell.fill = PatternFill("solid", fgColor=fila_bg)

        ws.row_dimensions[row_idx].height = 18

    # ── Fila de totales ───────────────────────────────────────────────────
    total_row = len(turnos) + 4
    ws.merge_cells(f"A{total_row}:J{total_row}")
    tot_label = ws[f"A{total_row}"]
    tot_label.value     = f"Total de turnos exportados: {len(turnos)}"
    tot_label.font      = Font(name="Calibri", size=10, bold=True, color="374151")
    tot_label.fill      = PatternFill("solid", fgColor=AZUL_CLARO)
    tot_label.alignment = Alignment(horizontal="right", vertical="center", indent=1)
    tot_label.border    = borde
    ws.row_dimensions[total_row].height = 18

    # Freezar la fila de encabezados
    ws.freeze_panes = "A4"

    # ── Serializar y enviar ───────────────────────────────────────────────
    buffer = io.BytesIO()
    wb.save(buffer)
    buffer.seek(0)

    nombre_archivo = f"mediturno_turnos_{_ahora().strftime('%Y%m%d_%H%M')}.xlsx"
    return send_file(
        buffer,
        mimetype    = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        as_attachment = True,
        download_name = nombre_archivo,
    )


@app.route("/api/turnos/<int:tid>", methods=["GET"])
@login_required
def api_turno_get(tid):
    try:
        t = orquestador.obtener_turno(tid)
        u = usuario_actual()
        if u["rol"] == "medico" and t["medico_id"] != u["medico_id"]:
            return err("Sin acceso a ese turno.", 403)
        return ok(t)
    except ValueError as e:
        return err(e, 404)

@app.route("/api/turnos", methods=["POST"])
@roles_required("admin", "recepcionista", "medico")
def api_turnos_post():
    try:
        data = request.json or {}
        u = usuario_actual()
        if u["rol"] == "medico":
            mid = data.get("medico_id")
            if type(mid) not in (int, str) or str(mid) != str(u["medico_id"]):
                return err("Solo podés reservar tus propios turnos.", 403)
            data["medico_id"] = u["medico_id"]
        return ok(orquestador.solicitar_turno(data)), 201
    except ValueError as e:
        return err(e)

@app.route("/api/turnos/<int:tid>/cancelar", methods=["POST"])
@roles_required("admin", "recepcionista", "medico")
def api_cancelar(tid):
    try:
        u = usuario_actual()
        if u["rol"] == "medico":
            t = orquestador.obtener_turno(tid)
            if t["medico_id"] != u["medico_id"]:
                return err("Sin acceso a ese turno.", 403)
        return ok(orquestador.cancelar_turno(tid))
    except ValueError as e:
        return err(e)

@app.route("/api/turnos/<int:tid>/confirmar", methods=["POST"])
@login_required
def api_confirmar(tid):
    try:
        u = usuario_actual()
        if u["rol"] == "medico":
            t = orquestador.obtener_turno(tid)
            if t["medico_id"] != u["medico_id"]:
                return err("Sin acceso a ese turno.", 403)
        return ok(orquestador.confirmar_turno(tid))
    except ValueError as e:
        return err(e)

@app.route("/api/turnos/<int:tid>/nota", methods=["PUT"])
@login_required
def api_turno_nota(tid):
    try:
        u = usuario_actual()
        if u["rol"] == "medico":
            t = orquestador.obtener_turno(tid)
            if t["medico_id"] != u["medico_id"]:
                return err("Sin acceso a ese turno.", 403)
        notas = (request.json or {}).get("notas", "")
        return ok(orquestador.guardar_nota_turno(tid, notas))
    except ValueError as e:
        return err(e)


# ── Notificaciones ────────────────────────────────────────────────────────────
@app.route("/api/notificaciones")
@roles_required("admin", "recepcionista", "medico")
def api_notificaciones():
    u = usuario_actual()
    return ok(orquestador.historial_notificaciones(u["medico_id"] if u["rol"] == "medico" else None))


@app.route("/api/admin/logs")
@roles_required("admin")
def api_logs_ver():
    """
    Devuelve las últimas N líneas del log.
    Parámetros: ?lineas=100 (default 100, máx 500)
    """
    if IS_PROD:
        return ok({"lineas": [], "archivo": "consola Render", "existe": False, "total": 0})
    try:
        n = min(int(request.args.get("lineas", 100)), 500)
    except ValueError:
        n = 100

    if not os.path.exists(LOG_FILE):
        return ok({"lineas": [], "archivo": LOG_FILE, "existe": False})

    with open(LOG_FILE, "r", encoding="utf-8", errors="replace") as f:
        todas = f.readlines()

    ultimas = todas[-n:] if len(todas) > n else todas
    return ok({
        "lineas":  [l.rstrip("\n") for l in ultimas],
        "total":   len(todas),
        "archivo": os.path.basename(LOG_FILE),
        "existe":  True,
    })



# ── Historial clínico ─────────────────────────────────────────────────────────

@app.route("/api/pacientes/<int:pid>/historial", methods=["GET"])
@historial_required
def api_historial_listar(pid):
    try:
        return ok(orquestador.listar_historial(pid))
    except ValueError as e:
        return err(e, 404)

@app.route("/api/pacientes/<int:pid>/historial", methods=["POST"])
@historial_required
def api_historial_crear(pid):
    try:
        u = usuario_actual()
        return ok(orquestador.crear_historial(pid, request.json or {}, u)), 201
    except ValueError as e:
        return err(e)

@app.route("/api/historial/<int:hid>", methods=["GET"])
@historial_required
def api_historial_obtener(hid):
    try:
        return ok(orquestador.obtener_historial(hid))
    except ValueError as e:
        return err(e, 404)

@app.route("/api/historial/<int:hid>", methods=["PUT"])
@historial_required
def api_historial_editar(hid):
    try:
        return ok(orquestador.editar_historial(hid, request.json or {}))
    except ValueError as e:
        return err(e)

@app.route("/api/historial/<int:hid>", methods=["DELETE"])
@historial_required
def api_historial_eliminar(hid):
    try:
        return ok(orquestador.eliminar_historial(hid))
    except ValueError as e:
        return err(e)

@app.route("/api/historial/<int:hid>/archivo", methods=["POST"])
@historial_required
def api_historial_subir(hid):
    """Sube o reemplaza el archivo adjunto de una entrada del historial."""
    if "archivo" not in request.files:
        return err("No se envió ningún archivo.")
    try:
        return ok(orquestador.subir_archivo_historial(hid, request.files["archivo"]))
    except ValueError as e:
        return err(e)

@app.route("/api/historial/<int:hid>/archivo", methods=["GET"])
@historial_required
def api_historial_descargar(hid):
    """Descarga el archivo adjunto de una entrada."""
    try:
        datos, nombre, mime = orquestador.descargar_archivo_historial(hid)
        response = send_file(io.BytesIO(datos), mimetype=mime, as_attachment=True, download_name=nombre)
        response.headers["Cache-Control"] = "no-store"
        return response
    except ValueError as e:
        return err(e, 404)


# ── Consultorios ──────────────────────────────────────────────────────────────

@app.route("/api/historial/<int:hid>/archivo", methods=["DELETE"])
@historial_required
def api_historial_archivo_eliminar(hid):
    try:
        return ok(orquestador.eliminar_archivo_historial(hid))
    except ValueError as e:
        return err(e, 404)


@app.route("/api/consultorios", methods=["GET"])
@login_required
def api_consultorios_get():
    solo_activos = request.args.get("todos") != "1"
    return ok(orquestador.listar_consultorios(solo_activos))

@app.route("/api/consultorios", methods=["POST"])
@roles_required("admin")
def api_consultorios_post():
    try:
        return ok(orquestador.crear_consultorio(request.json or {})), 201
    except ValueError as e:
        return err(e)

@app.route("/api/consultorios/<int:cid>", methods=["GET"])
@login_required
def api_consultorio_get(cid):
    try:
        return ok(orquestador.obtener_consultorio(cid))
    except ValueError as e:
        return err(e, 404)

@app.route("/api/consultorios/<int:cid>", methods=["PUT"])
@roles_required("admin")
def api_consultorio_put(cid):
    try:
        return ok(orquestador.editar_consultorio(cid, request.json or {}))
    except ValueError as e:
        return err(e)

@app.route("/api/consultorios/<int:cid>/toggle", methods=["POST"])
@roles_required("admin")
def api_consultorio_toggle(cid):
    try:
        return ok(orquestador.toggle_consultorio(cid))
    except ValueError as e:
        return err(e)

@app.route("/api/consultorios/<int:cid>", methods=["DELETE"])
@roles_required("admin")
def api_consultorio_delete(cid):
    try:
        return ok(orquestador.eliminar_consultorio(cid))
    except ValueError as e:
        return err(e)


# ── Búsqueda global ───────────────────────────────────────────────────────────
@app.route("/api/buscar")
@login_required
def api_buscar():
    u           = usuario_actual()
    q           = request.args.get("q", "").strip()
    consultorio = request.args.get("consultorio", "").strip()
    if not q or len(q) < 2:
        return ok({"pacientes": [], "turnos": []})
    like = f"%{q}%"
    with get_db() as conn:
        filtro_pac = """AND EXISTS (SELECT 1 FROM turnos t
            WHERE t.paciente_id=pacientes.id AND t.medico_id=%s AND t.estado<>'cancelado')""" if u["rol"] == "medico" else ""
        params_pac = [like, like, like]
        if u["rol"] == "medico":
            params_pac.append(u["medico_id"])
        pacs = conn.execute(
            f"""SELECT id, nombre, apellido, dni, telefono, obra_social
               FROM pacientes
               WHERE (nombre ILIKE %s OR apellido ILIKE %s OR dni ILIKE %s) {filtro_pac}
               ORDER BY apellido, nombre LIMIT 8""",
            params_pac
        ).fetchall()
        filtro_med  = " AND t.medico_id=%s"  if u["rol"] == "medico" else ""
        filtro_cons = " AND t.consultorio=%s" if consultorio else ""
        params_t = [like, like, like, like, like]
        if u["rol"] == "medico": params_t.append(u["medico_id"])
        if consultorio:          params_t.append(consultorio)
        turnos = conn.execute(
            f"""SELECT t.id, t.fecha, t.hora, t.estado, t.motivo, t.notas, t.consultorio,
                      p.nombre||' '||p.apellido AS paciente, p.dni,
                      m.nombre||' '||m.apellido AS medico, m.especialidad
               FROM turnos t
               JOIN pacientes p ON t.paciente_id = p.id
               JOIN medicos   m ON t.medico_id   = m.id
               WHERE (p.nombre ILIKE %s OR p.apellido ILIKE %s OR p.dni ILIKE %s
                  OR t.motivo ILIKE %s OR t.notas ILIKE %s){filtro_med}{filtro_cons}
               ORDER BY t.fecha DESC, t.hora LIMIT 12""",
            params_t
        ).fetchall()
    return ok({
        "pacientes": [dict(r) for r in pacs],
        "turnos":    [dict(r) for r in turnos],
    })


# ══════════════════════════════════════════════
if __name__ == "__main__":
    init_db()



    port  = int(os.environ.get("PORT", 5000))
    debug = not IS_PROD
    print(f"\n{'='*45}")
    print(f"  MediTurno corriendo en http://localhost:{port}")
    print(f"  Entorno: {FLASK_ENV}")
    if not IS_PROD:
        print(f"\n  Para acceso externo con ngrok:")
        print(f"  1. Abrí otra terminal en esta carpeta")
        print(f"  2. Ejecutá: ngrok http {port}")
        print(f"  3. Usá la URL https://....ngrok-free.app")
    print(f"{'='*45}\n")
    app.run(debug=debug, host="0.0.0.0", port=port)
