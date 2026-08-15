#!/usr/bin/env python3
import getpass
import hashlib
import os


password = getpass.getpass("Nueva contraseña: ")
confirmation = getpass.getpass("Repite la contraseña: ")
if password != confirmation:
    raise SystemExit("Las contraseñas no coinciden")
if len(password) < 10:
    raise SystemExit("Usa al menos 10 caracteres")

salt = os.urandom(16)
iterations = 310_000
digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, iterations)
print(f"pbkdf2_sha256:{iterations}:{salt.hex()}:{digest.hex()}")
