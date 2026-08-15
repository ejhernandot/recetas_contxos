# A fuego lento

Recetario privado y ligero para móvil y escritorio. Permite guardar recetas, ingredientes, pasos y una fotografía en cada paso.

## Arquitectura

La aplicación tiene tres contenedores propios:

- `web`: Nginx local y gateway HTTPS de la API en el VPS.
- `recipe-api`: autenticación, recetas y SQLite.
- `media-service`: conversión y almacenamiento de fotografías.

No necesita PostgreSQL ni Redis. Los datos se guardan en los volúmenes Docker `recetario_recipe_data` y `recetario_media_data`.

## Uso local en WSL

```bash
cp .env.example .env
docker compose up --build -d
```

Abre [http://localhost:8080](http://localhost:8080).

Las credenciales de desarrollo definidas en `.env.example` son:

| Usuario | Contraseña |
| --- | --- |
| `Andrea` | `andrea-local` |
| `eduardo` | `eduardo-local` |

No ejecutes `docker compose down -v` salvo que quieras borrar recetas y fotos.

## Usuarios y contraseñas

Los usuarios son `Andrea` y `eduardo`. Las contraseñas no se guardan en texto plano: se guardan como hashes PBKDF2 en el archivo `.env`.

Antes del VPS, genera una contraseña para cada usuario:

```bash
python3 scripts/hash_password.py
```

Pega los resultados en `ANDREA_PASSWORD_HASH` y `EDUARDO_PASSWORD_HASH`. Genera también la clave de sesiones:

```bash
openssl rand -hex 32
```

Pega el resultado en `AUTH_SECRET`. No subas `.env` a GitHub.

## Frontend en GitHub Pages

El frontend se publica únicamente desde el repositorio de GitHub, nunca desde el VPS. El workflow [pages.yml](.github/workflows/pages.yml) publica `web/public` al hacer push a `main`.

En GitHub:

1. Activa **Settings → Pages → GitHub Actions**.
2. En **Settings → Secrets and variables → Actions → Variables**, crea `BACKEND_URL`.
3. Usa este valor exacto:

```text
https://contapersotifonzgz.duckdns.org:18443
```

La URL del frontend será normalmente `https://ejhernandot.github.io/recetas_contxos/`.

## VPS aislado de `piensa_solutions`

Este modo no modifica `piensa_solutions`, no comparte redes Docker, no comparte Nginx y no reutiliza sus rutas `/api/`. El recetario ejecuta su propio Nginx HTTPS en el puerto público `18443`.

```text
Internet :443   → piensa_solutions (sin cambios)
Internet :18443 → gateway API/fotos del recetario y sus dos servicios internos
```

El puerto `18443` se eligió para evitar los puertos que usa `piensa_solutions`: `80`, `443`, `5000` y `5500`.

### 1. Preparar `.env`

En el VPS:

```bash
cp .env.vps.example .env
nano .env
chmod 600 .env
```

Completa `AUTH_SECRET` y los dos hashes de contraseña. La plantilla ya configura:

```env
APP_PORT=18443
WEB_INTERNAL_PORT=443
BIND_ADDRESS=0.0.0.0
```

El certificado de `contapersotifonzgz.duckdns.org` ya existente en el VPS puede montarse solo en lectura, porque un certificado HTTPS es válido para el nombre de dominio independientemente del puerto. Sus rutas se indican en `TLS_CERT_PATH` y `TLS_KEY_PATH`.

### 2. Arrancar el recetario aislado

```bash
docker compose -f compose.yaml -f compose.independent-vps.yml up --build -d
docker compose ps
```

El segundo archivo activa un Nginx HTTPS propio que solo entrega `/api` y `/media`. No contiene ni publica el frontend; no altera ningún contenedor ni archivo de `piensa_solutions`.

### 3. Abrir el firewall

En este modo sí debes permitir solamente TCP `18443` en el firewall del VPS. No necesitas abrir `5000`, `5500`, `18080` ni ningún puerto interno del recetario.

Comprueba desde fuera del VPS:

```bash
curl https://contapersotifonzgz.duckdns.org:18443/api/health
curl https://contapersotifonzgz.duckdns.org:18443/media/health
```

Al renovarse el certificado de Let's Encrypt, recarga solo el Nginx del recetario para que lea el certificado nuevo:

```bash
docker compose -f compose.yaml -f compose.independent-vps.yml restart web
```

En el `.env` del VPS configura el origen de Pages, sin la ruta del repositorio:

```env
CORS_ORIGINS=https://ejhernandot.github.io
```

Safari puede añadir la web de GitHub Pages a la pantalla de inicio desde Compartir.

## Configuración

- `APP_PORT`: puerto público del recetario.
- `WEB_INTERNAL_PORT`: puerto del Nginx dentro del contenedor (`80` local, `443` en VPS aislado).
- `BIND_ADDRESS`: `0.0.0.0` para recibir tráfico externo.
- `MAX_UPLOAD_MB`, `MAX_IMAGE_EDGE`, `JPEG_QUALITY`: límites de fotos.
- `TOKEN_TTL_HOURS`: duración de sesión, por defecto 24 horas.
- `CORS_ORIGINS`: origen permitido de GitHub Pages.

## API

- `POST /api/auth/login` y `GET /api/auth/me`
- `GET`, `POST`, `PUT` y `DELETE /api/recipes`
- `POST /media/upload` y `GET /media/files/{imagen}.jpg`

Los endpoints de recetas e imágenes requieren una sesión válida.
