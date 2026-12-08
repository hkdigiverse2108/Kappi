from copy import deepcopy
from datetime import datetime, timezone

from fastapi import HTTPException

from app.models.delivery_settings import DEFAULT_ADDRESS, DEFAULT_DELIVERY_SETTINGS
from app.repository import delivery_settings as delivery_settings_repo
from app.services import selloship as selloship_service


def _merge_defaults(stored: dict | None) -> dict:
    merged = deepcopy(DEFAULT_DELIVERY_SETTINGS)
    if not stored:
        return merged
    for key, val in stored.items():
        if key in ("pickupAddress", "returnAddress") and isinstance(val, dict):
            merged[key] = {**DEFAULT_ADDRESS, **val}
        else:
            merged[key] = val
    return merged


async def get_delivery_settings(db) -> dict:
    return _merge_defaults(await delivery_settings_repo.get_delivery_settings(db))


async def save_delivery_settings(db, payload: dict) -> dict:
    current = await get_delivery_settings(db)
    # Keep existing password if admin left it blank or sent masked placeholder
    password = payload.get("password", "")
    if not password or password == "••••••••":
        payload["password"] = current.get("password", "")

    if payload.get("returnSameAsPickup"):
        payload["returnAddress"] = deepcopy(payload.get("pickupAddress") or DEFAULT_ADDRESS)

    updated = {
        **current,
        **payload,
        "provider": "selloship",
    }
    await delivery_settings_repo.save_delivery_settings(db, updated)
    return updated


async def test_delivery_connection(db) -> dict:
    settings = await get_delivery_settings(db)
    now = datetime.now(timezone.utc).isoformat()
    try:
        token = await selloship_service.authenticate(settings, force_refresh=True, db=db, log_on_call=True)
        updated = {
            **settings,
            "status": "Connected",
            "lastTestedAt": now,
            "lastError": "",
        }
        await delivery_settings_repo.save_delivery_settings(db, updated)
        return {
            "connected": True,
            "status": "Connected",
            "message": "Successfully authenticated with Selloship 2.0.",
            "tokenPreview": f"{token[:6]}...{token[-4:]}" if len(token) > 10 else "****",
            "settings": updated,
        }
    except HTTPException as exc:
        updated = {
            **settings,
            "status": "Error",
            "lastTestedAt": now,
            "lastError": str(exc.detail),
        }
        await delivery_settings_repo.save_delivery_settings(db, updated)
        raise
