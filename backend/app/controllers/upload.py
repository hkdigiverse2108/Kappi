from fastapi import APIRouter, File, UploadFile, Depends
from app.utils.dependencies import get_current_admin
from app.utils.file_storage import save_image, save_media

router = APIRouter(prefix="/api/uploads", tags=["Uploads"])


@router.post("", dependencies=[Depends(get_current_admin)])
async def upload_image(file: UploadFile = File(...)):
    url = await save_image(file)
    return {"url": url}


@router.post("/media", dependencies=[Depends(get_current_admin)])
async def upload_media(file: UploadFile = File(...)):
    url = await save_media(file)
    return {"url": url}
