"""
Punto de entrada para Gunicorn en producción.

Uso:
  gunicorn wsgi:app -w 4 -b 0.0.0.0:5000 --timeout 60 --access-logfile -
"""
from app import app, init_db

init_db()

if __name__ == "__main__":
    app.run()
