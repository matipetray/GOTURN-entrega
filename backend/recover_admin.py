"""Recuperacion local de un administrador desactivado (no es un endpoint)."""
import getpass
import sys

from app import recuperar_admin


if __name__ == "__main__":
    if not sys.stdin.isatty():
        sys.exit("Ejecute este comando desde una consola interactiva local.")
    username = input("Usuario administrador desactivado: ")
    password = getpass.getpass("Nueva clave: ")
    if password != getpass.getpass("Confirmar nueva clave: "):
        sys.exit("Las claves no coinciden.")
    try:
        recuperar_admin(username, password)
    except (ValueError, RuntimeError) as exc:
        sys.exit(str(exc))
    print("Administrador recuperado.")
