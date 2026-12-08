from fastapi import APIRouter, Depends, Query

from app.database.db import get_database
from app.repository import selloship_log as selloship_log_repo
from app.schemas.delivery_settings import DeliverySettingsUpdate
from app.services import delivery_settings as delivery_settings_service
from app.utils.dependencies import get_current_admin

router = APIRouter(prefix="/api/delivery-settings", tags=["Delivery Settings"])


@router.get("", dependencies=[Depends(get_current_admin)])
async def get_delivery_settings(db=Depends(get_database)):
    settings = await delivery_settings_service.get_delivery_settings(db)
    # Mask password before sending to browser
    return {**settings, "password": "••••••••" if settings.get("password") else ""}


@router.put("", dependencies=[Depends(get_current_admin)])
async def save_delivery_settings(body: DeliverySettingsUpdate, db=Depends(get_database)):
    saved = await delivery_settings_service.save_delivery_settings(db, body.model_dump())
    return {**saved, "password": "••••••••" if saved.get("password") else ""}


@router.post("/test", dependencies=[Depends(get_current_admin)])
async def test_delivery_connection(db=Depends(get_database)):
    result = await delivery_settings_service.test_delivery_connection(db)
    settings = result["settings"]
    return {
        **result,
        "settings": {**settings, "password": "••••••••" if settings.get("password") else ""},
    }


@router.get("/logs", dependencies=[Depends(get_current_admin)])
async def list_selloship_logs(
    status: str | None = Query(default=None),
    action: str | None = Query(default=None),
    orderNumber: str | None = Query(default=None),
    limit: int = Query(default=200, ge=1, le=500),
    db=Depends(get_database),
):
    return await selloship_log_repo.list_selloship_logs(
        db,
        limit=limit,
        status=status or None,
        action=action or None,
        order_number=orderNumber or None,
    )
