import base64
import hashlib
import re
import uuid
from pathlib import Path
from fastapi import HTTPException, UploadFile
from app.config import BACKEND_DIR

UPLOADS_DIR = BACKEND_DIR / "uploads"
UPLOADS_DIR.mkdir(parents=True, exist_ok=True)

ALLOWED_IMAGE_TYPES = {
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
    "image/gif": ".gif",
    "image/svg+xml": ".svg",
}
ALLOWED_VIDEO_TYPES = {
    "video/mp4": ".mp4",
    "video/webm": ".webm",
    "video/quicktime": ".mov",
}
MAX_IMAGE_SIZE = 5 * 1024 * 1024  # 5 MB
MAX_VIDEO_SIZE = 25 * 1024 * 1024  # 25 MB


async def save_image(file: UploadFile) -> str:
    """Saves an uploaded image to backend/uploads and returns its public URL path."""
    extension = ALLOWED_IMAGE_TYPES.get(file.content_type)
    if not extension:
        raise HTTPException(status_code=400, detail="Only JPG, PNG, WebP, GIF or SVG images are allowed")

    data = await file.read()
    if len(data) > MAX_IMAGE_SIZE:
        raise HTTPException(status_code=400, detail="Image must be 5 MB or smaller")

    file_name = f"{uuid.uuid4().hex}{extension}"
    Path(UPLOADS_DIR / file_name).write_bytes(data)
    return f"/uploads/{file_name}"


_DATA_URL_RE = re.compile(r"^data:(image/[a-zA-Z0-9.+-]+);base64,(.+)$", re.DOTALL)


def save_data_url_image(data_url: str) -> str:
    """If data_url is a base64 image, saves it to backend/uploads and returns /uploads/... URL."""
    match = _DATA_URL_RE.match(data_url.strip())
    if not match:
        return data_url
    mime, b64_payload = match.group(1).lower(), match.group(2)
    extension = ALLOWED_IMAGE_TYPES.get(mime, ".jpg")
    try:
        raw = base64.b64decode(b64_payload, validate=False)
    except Exception:
        return data_url
    digest = hashlib.sha256(raw).hexdigest()[:24]
    file_name = f"{digest}{extension}"
    dest = UPLOADS_DIR / file_name
    if not dest.exists():
        dest.write_bytes(raw)
    return f"/uploads/{file_name}"


def materialize_data_urls(value):
    """Recursively converts any base64 data:image/... strings into /uploads/... files."""
    if isinstance(value, str):
        return save_data_url_image(value) if value.startswith("data:image/") else value
    if isinstance(value, list):
        return [materialize_data_urls(v) for v in value]
    if isinstance(value, dict):
        return {k: materialize_data_urls(v) for k, v in value.items()}
    return value


async def migrate_base64_images(db) -> None:
    """Extracts legacy base64 images stored in MongoDB products/cart_offers into backend/uploads."""
    for collection_name in ("products", "cart_offers"):
        docs = await db[collection_name].find({}).to_list(length=None)
        for doc in docs:
            cleaned = materialize_data_urls(doc)
            if cleaned != doc:
                doc_id = doc.get("_id")
                cleaned.pop("_id", None)
                await db[collection_name].replace_one({"_id": doc_id}, cleaned)


async def save_media(file: UploadFile) -> str:
    """Saves an uploaded image or MP4/WebM/MOV video to backend/uploads and returns its public URL path."""
    if file.content_type in ALLOWED_IMAGE_TYPES:
        return await save_image(file)
    extension = ALLOWED_VIDEO_TYPES.get(file.content_type)
    if not extension:
        raise HTTPException(status_code=400, detail="Only JPG, PNG, WebP, GIF, SVG, MP4, WebM or MOV files are allowed")

    data = await file.read()
    if len(data) > MAX_VIDEO_SIZE:
        raise HTTPException(status_code=400, detail="Video must be 25 MB or smaller")

    file_name = f"{uuid.uuid4().hex}{extension}"
    Path(UPLOADS_DIR / file_name).write_bytes(data)
    return f"/uploads/{file_name}"


_DATA_URL_RE = re.compile(r"^data:(image/[a-zA-Z0-9.+-]+);base64,(.+)$", re.DOTALL)


def save_data_url_image(data_url: str) -> str:
    """If data_url is a base64 image, saves it to backend/uploads and returns /uploads/... URL."""
    match = _DATA_URL_RE.match(data_url.strip())
    if not match:
        return data_url
    mime, b64_payload = match.group(1).lower(), match.group(2)
    extension = ALLOWED_IMAGE_TYPES.get(mime, ".jpg")
    try:
        raw = base64.b64decode(b64_payload, validate=False)
    except Exception:
        return data_url
    digest = hashlib.sha256(raw).hexdigest()[:24]
    file_name = f"{digest}{extension}"
    dest = UPLOADS_DIR / file_name
    if not dest.exists():
        dest.write_bytes(raw)
    return f"/uploads/{file_name}"


def materialize_data_urls(value):
    """Recursively converts any base64 data:image/... strings into /uploads/... files."""
    if isinstance(value, str):
        return save_data_url_image(value) if value.startswith("data:image/") else value
    if isinstance(value, list):
        return [materialize_data_urls(v) for v in value]
    if isinstance(value, dict):
        return {k: materialize_data_urls(v) for k, v in value.items()}
    return value


async def migrate_base64_images(db) -> None:
    """Extracts legacy base64 images stored in MongoDB products/cart_offers into backend/uploads."""
    for collection_name in ("products", "cart_offers"):
        docs = await db[collection_name].find({}).to_list(length=None)
        for doc in docs:
            cleaned = materialize_data_urls(doc)
            if cleaned != doc:
                doc_id = doc.get("_id")
                cleaned.pop("_id", None)
                await db[collection_name].replace_one({"_id": doc_id}, cleaned)
