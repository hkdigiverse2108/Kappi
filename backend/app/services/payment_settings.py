from fastapi import HTTPException

from app.models.payment_settings import DEFAULT_PAYMENT_SETTINGS
from app.repository import payment_settings as payment_settings_repo
from app.services import razorpay as razorpay_service


async def get_payment_settings(db) -> dict:
    return {**DEFAULT_PAYMENT_SETTINGS, **(await payment_settings_repo.get_payment_settings(db) or {})}


def public_payment_settings(settings: dict) -> dict:
    """Safe subset for checkout (never exposes razorpayKeySecret)."""
    return {
        "codEnabled": bool(settings.get("codEnabled", True)),
        "razorpayEnabled": bool(settings.get("razorpayEnabled", False)),
        "razorpayMode": settings.get("razorpayMode", "Test"),
        "razorpayKeyId": settings.get("razorpayKeyId", ""),
        "codCharge": settings.get("codCharge", DEFAULT_PAYMENT_SETTINGS["codCharge"]),
        "prepaidDiscount": settings.get("prepaidDiscount", DEFAULT_PAYMENT_SETTINGS["prepaidDiscount"]),
    }


def masked_admin_payment_settings(settings: dict) -> dict:
    return {
        **settings,
        "razorpayKeySecret": "••••••••" if settings.get("razorpayKeySecret") else "",
    }


async def save_payment_settings(db, settings: dict) -> dict:
    current = await get_payment_settings(db)
    secret = (settings.get("razorpayKeySecret") or "").strip()
    if not secret or secret == "••••••••":
        settings["razorpayKeySecret"] = current.get("razorpayKeySecret", "")
    settings["razorpayKeyId"] = (settings.get("razorpayKeyId") or "").strip()
    updated = {**current, **settings}
    await payment_settings_repo.save_payment_settings(db, updated)
    return updated


async def test_razorpay_connection(db) -> dict:
    settings = await get_payment_settings(db)
    try:
        res = await razorpay_service.test_razorpay_credentials(settings)
        updated = {**settings, "razorpayStatus": "Active"}
        await payment_settings_repo.save_payment_settings(db, updated)
        return {**res, "settings": masked_admin_payment_settings(updated)}
    except HTTPException:
        updated = {**settings, "razorpayStatus": "Error"}
        await payment_settings_repo.save_payment_settings(db, updated)
        raise


def enabled_payment_methods(settings: dict) -> set[str]:
    """Checkout payment method keys ("cod", "razorpay") that are switched on."""
    return {key for key, on in (("cod", settings["codEnabled"]), ("razorpay", settings["razorpayEnabled"])) if on}


def _adjustment(rule: dict, amount: int) -> int:
    if not rule.get("enabled") or amount <= 0:
        return 0
    # Same rounding as the website cart (JavaScript Math.round)
    value = amount * rule["value"] / 100 if rule["type"] == "percent" else rule["value"]
    return int(value + 0.5)


def payment_adjustments(settings: dict, method: str, amount: int) -> tuple[int, int]:
    """(COD charge, prepaid discount) for the chosen payment method on the cart amount after other discounts."""
    if method == "cod":
        return _adjustment(settings["codCharge"], amount), 0
    return 0, min(amount, _adjustment(settings["prepaidDiscount"], amount))
