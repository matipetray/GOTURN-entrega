"""Isolated PostgreSQL integration tests. Explicit test connection required."""
import importlib.util
import os
import pathlib
import secrets
import shutil
import sys
import tempfile

import psycopg
from psycopg import sql
from psycopg.conninfo import make_conninfo
import pytest
from flask.testing import FlaskClient


class OriginClient(FlaskClient):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.environ_base["HTTP_ORIGIN"] = "https://goturn.example.invalid"


@pytest.fixture
def db_app(monkeypatch):
    dsn = os.environ.get("TEST_DATABASE_URL")
    if not dsn:
        pytest.fail("Configure TEST_DATABASE_URL with a disposable local/test PostgreSQL instance.")
    schema = "goturn_test_" + secrets.token_hex(10)
    with tempfile.TemporaryDirectory(prefix='goturn-t1-') as directory, psycopg.connect(dsn, autocommit=True) as admin:
        tmp_path = pathlib.Path(directory)
        admin.execute(sql.SQL("CREATE SCHEMA {}").format(sql.Identifier(schema)))
        try:
            backend = pathlib.Path(__file__).resolve().parents[1]
            (tmp_path / "backend").mkdir()
            shutil.copy2(backend / "app.py", tmp_path / "backend" / "app.py")
            shutil.copytree(backend.parent / "frontend", tmp_path / "frontend")
            password = secrets.token_urlsafe(24)
            monkeypatch.setenv("FLASK_ENV", "production")
            monkeypatch.setenv("APP_ORIGIN", "https://goturn.example.invalid")
            monkeypatch.setenv("SEED_DEMO", "false")
            monkeypatch.setenv("TRUSTED_PROXY_HOPS", "0")
            monkeypatch.setenv("SECRET_KEY", secrets.token_hex(32))
            monkeypatch.setenv("ADMIN_INITIAL_PASSWORD", password)
            monkeypatch.setenv("DATABASE_URL", make_conninfo(dsn, options="-c search_path=" + schema))
            monkeypatch.setenv("PYTHON_DOTENV_DISABLED", "1")
            module_spec = importlib.util.spec_from_file_location(schema, tmp_path / "backend" / "app.py")
            module = importlib.util.module_from_spec(module_spec)
            monkeypatch.setitem(sys.modules, schema, module)
            module_spec.loader.exec_module(module)
            module.app.test_client_class = OriginClient
            try:
                module.init_db()
                yield module, password
            finally:
                for handler in list(module.logger.handlers):
                    module.logger.removeHandler(handler)
                    handler.close()
        finally:
            admin.execute(sql.SQL("DROP SCHEMA {} CASCADE").format(sql.Identifier(schema)))


@pytest.fixture
def client(db_app):
    module, password = db_app
    client = module.app.test_client()
    response = client.post("/api/auth/login", json={"username": "admin", "password": password})
    assert response.status_code == 200
    return client
