# MediTurno — Capacitor Mobile · Paso 1: Backend para producción

> Nota T1: PostgreSQL reemplaza SQLite. Consultar el README de la raíz para el arranque y las pruebas vigentes; esta sección describe el diseño previo de Capacitor.
## Qué se hizo en este paso

### 1. Configuración por entorno (`.env`)
El backend ya no tiene valores hardcodeados. Todo se configura
desde variables de entorno, cargadas automáticamente desde `.env`:

| Variable | Descripción | Ejemplo |
|---|---|---|
| `SECRET_KEY` | Clave para firmar cookies de sesión | `ab3f9...` (32 bytes hex) |
| `DATABASE_URL` | Conexión a PostgreSQL | Configurar localmente, sin publicar credenciales |
| `ALLOWED_ORIGINS` | Orígenes CORS permitidos (separados por coma) | `https://api.tudominio.com,capacitor://localhost` |
| `FLASK_ENV` | `development` o `production` | `production` |
| `PORT` | Puerto del servidor | `5000` |

**Para empezar:**
```bash
cp .env.example .env
# Editar .env con tus valores reales
```

### 2. CORS configurado para Capacitor
Capacitor genera requests desde el origen `capacitor://localhost` en iOS/Android.
El backend ahora acepta explícitamente ese origen en `ALLOWED_ORIGINS`.

**Importante:** nunca uses `*` como origen en producción. Lista los orígenes exactos.

### 3. Cookies de sesión compatibles con apps móviles
En producción (`FLASK_ENV=production`), las cookies se configuran con:
- `Secure=True` → solo se envían por HTTPS
- `SameSite=None` → permite que Capacitor las envíe entre dominios
- `HttpOnly=True` → no accesibles desde JavaScript (seguridad)

### 4. Frontend con URL de API configurable
El archivo `frontend/index.html` tiene al final un bloque de configuración:

```html
<script>
  window.MEDITURNO_API_URL = '';  // ← cambiar en producción
</script>
```

Valores posibles:
- `''` → rutas relativas (desarrollo local con Flask)
- `'https://api.tudominio.com'` → servidor en la nube
- `'http://192.168.1.50:5000'` → tu PC en la red local (para testear desde el celular)

Todas las llamadas al API ya incluyen `credentials: 'include'` para enviar las cookies.

### 5. Health check
Nuevo endpoint `GET /api/health` — retorna el estado del servidor:
```json
{ "ok": true, "status": "ok", "version": "1.0.0", "env": "production" }
```
Capacitor (y cualquier proxy) puede usarlo para verificar conectividad antes de mostrar la app.

### 6. Gunicorn para producción
Ya no se usa el servidor de desarrollo de Flask. En producción se usa Gunicorn:

```bash
# Linux / Mac
./iniciar_produccion.sh

# Windows
iniciar_produccion.bat

# Manual
gunicorn wsgi:app --workers 4 --bind 0.0.0.0:5000 --timeout 60
```

---

## Cómo testear desde el celular (sin servidor en la nube)

1. Conectar el celular a la misma red WiFi que tu PC
2. Buscar la IP local de tu PC:
   - Windows: `ipconfig` → buscar "IPv4"
   - Mac/Linux: `ifconfig` o `ip addr`
   - Ejemplo: `192.168.1.50`
3. Levantar Flask: `python app.py` (en desarrollo, PORT=5000)
4. En `frontend/index.html`, cambiar:
   ```js
   window.MEDITURNO_API_URL = 'http://192.168.1.50:5000';
   ```
5. Abrir `http://192.168.1.50:5000` en el browser del celular → ya funciona

---

## Próximos pasos

### Paso 2 — Proyecto Capacitor
Crear el proyecto Node.js que empaqueta el frontend como app nativa:
```
mediturno-app/          ← proyecto Capacitor
├── capacitor.config.ts ← apunta a tu servidor
├── android/            ← generado automáticamente
├── ios/                ← generado automáticamente
└── www/                ← copia del frontend (HTML/CSS/JS)
```

### Paso 3 — Build Android
Generar el `.apk` para instalar en Android sin necesitar Play Store (modo debug),
o el `.aab` firmado para publicar en Google Play.

### Paso 4 — Build iOS (requiere Mac + Xcode)
Generar el `.ipa` para TestFlight o App Store.
En Windows/Linux podés usar un servicio como AppCircle o Expo EAS.

---

