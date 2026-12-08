import hashlib
import hmac
import logging

import httpx
from fastapi import HTTPException

logger = logging.getLogger(__name__)
RAZORPAY_API_BASE = "https://api.razorpay.com/v1"


def _require_razorpay_keys(settings: dict) -> tuple[str, str]:
    key_id = (settings.get("razorpayKeyId") or "").strip()
    key_secret = (settings.get("razorpayKeySecret") or "").strip()
    if not key_id or not key_secret:
        raise HTTPException(
            status_code=400,
            detail="Razorpay Key ID and Key Secret are not configured. Set them in Admin > Delivery & Payments.",
        )
    return key_id, key_secret


async def test_razorpay_credentials(settings: dict) -> dict:
    key_id, key_secret = _require_razorpay_keys(settings)
    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.get(f"{RAZORPAY_API_BASE}/orders?count=1", auth=(key_id, key_secret))
    except httpx.RequestError as exc:
        raise HTTPException(status_code=502, detail=f"Could not reach Razorpay API: {exc}")

    if resp.status_code == 401:
        raise HTTPException(status_code=400, detail="Invalid Razorpay Key ID or Key Secret")
    if resp.status_code >= 400:
        raise HTTPException(status_code=400, detail=f"Razorpay verification failed (HTTP {resp.status_code})")
    return {"connected": True, "status": "Active", "message": "Razorpay Key ID and Key Secret verified."}


async def create_razorpay_order(settings: dict, amount_rupees: int, receipt: str) -> dict:
    key_id, key_secret = _require_razorpay_keys(settings)
    amount_paise = max(100, int(round(float(amount_rupees) * 100)))
    payload = {
        "amount": amount_paise,
        "currency": "INR",
        "receipt": receipt[:40],
        "payment_capture": 1,
    }
    try:
        async with httpx.AsyncClient(timeout=20.0) as client:
            resp = await client.post(f"{RAZORPAY_API_BASE}/orders", json=payload, auth=(key_id, key_secret))
    except httpx.RequestError as exc:
        logger.warning("Razorpay order creation error: %s", exc)
        raise HTTPException(status_code=502, detail=f"Could not reach Razorpay API: {exc}")

    try:
        data = resp.json()
    except ValueError:
        raise HTTPException(status_code=502, detail="Razorpay returned invalid response")

    if resp.status_code >= 400 or not data.get("id"):
        err = (data.get("error") or {}).get("description") or f"Razorpay order creation failed (HTTP {resp.status_code})"
        raise HTTPException(status_code=400, detail=err)

    return {
        "razorpayOrderId": data["id"],
        "amount": data["amount"],
        "currency": data.get("currency", "INR"),
        "keyId": key_id,
    }


def verify_razorpay_signature(order_id: str, payment_id: str, signature: str, key_secret: str) -> bool:
    if not order_id or not payment_id or not signature or not key_secret:
        return False
    expected = hmac.new(
        key_secret.encode("utf-8"),
        f"{order_id}|{payment_id}".encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()
    return hmac.compare_digest(expected, signature.strip())
