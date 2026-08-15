import os
import uuid
from contextlib import asynccontextmanager
from io import BytesIO
from pathlib import Path

from typing import Annotated

from fastapi import Depends, FastAPI, File, HTTPException, UploadFile, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from PIL import Image, ImageOps, UnidentifiedImageError
from pillow_heif import register_heif_opener

from common.auth import require_user


MEDIA_ROOT = Path(os.getenv("MEDIA_ROOT", "/data/images"))
MAX_UPLOAD_BYTES = int(os.getenv("MAX_UPLOAD_MB", "15")) * 1024 * 1024
MAX_IMAGE_EDGE = int(os.getenv("MAX_IMAGE_EDGE", "1800"))
JPEG_QUALITY = int(os.getenv("JPEG_QUALITY", "84"))
CORS_ORIGINS = [origin.strip() for origin in os.getenv("CORS_ORIGINS", "").split(",") if origin.strip()]
CurrentUser = Annotated[str, Depends(require_user)]
ALLOWED_CONTENT_TYPES = {
    "image/jpeg",
    "image/png",
    "image/webp",
    "image/heic",
    "image/heif",
    "image/heic-sequence",
    "image/heif-sequence",
}

register_heif_opener()


@asynccontextmanager
async def lifespan(_: FastAPI):
    MEDIA_ROOT.mkdir(parents=True, exist_ok=True)
    yield


app = FastAPI(title="Recetario Media Service", version="1.0.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/upload", status_code=status.HTTP_201_CREATED)
async def upload_image(_user: CurrentUser, file: UploadFile = File(...)) -> dict[str, object]:
    if file.content_type not in ALLOWED_CONTENT_TYPES:
        raise HTTPException(status_code=415, detail="Formato de imagen no admitido")

    content = await file.read(MAX_UPLOAD_BYTES + 1)
    await file.close()
    if len(content) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="La imagen supera el tamaño permitido")

    try:
        with Image.open(BytesIO(content)) as source:
            image = ImageOps.exif_transpose(source)
            image.thumbnail((MAX_IMAGE_EDGE, MAX_IMAGE_EDGE), Image.Resampling.LANCZOS)
            if image.mode not in ("RGB", "L"):
                background = Image.new("RGB", image.size, "white")
                if "A" in image.getbands():
                    background.paste(image, mask=image.getchannel("A"))
                else:
                    background.paste(image)
                image = background
            elif image.mode == "L":
                image = image.convert("RGB")

            image_id = uuid.uuid4().hex
            destination = MEDIA_ROOT / f"{image_id}.jpg"
            image.save(destination, "JPEG", quality=JPEG_QUALITY, optimize=True)
            width, height = image.size
    except (UnidentifiedImageError, OSError, ValueError):
        raise HTTPException(status_code=422, detail="El archivo no es una imagen válida") from None

    return {
        "url": f"/media/files/{image_id}.jpg",
        "width": width,
        "height": height,
    }


@app.get("/files/{filename}")
def get_image(filename: str, _user: CurrentUser) -> FileResponse:
    if not filename.endswith(".jpg") or len(filename) != 36:
        raise HTTPException(status_code=404, detail="Imagen no encontrada")
    path = MEDIA_ROOT / filename
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Imagen no encontrada")
    return FileResponse(path, media_type="image/jpeg", headers={"Cache-Control": "public, max-age=31536000, immutable"})
