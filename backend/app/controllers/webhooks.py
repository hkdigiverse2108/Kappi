import logging

from fastapi import APIRouter, Depends, Header, HTTPException, Request

from app.config import settings
from app.database.db import get_database
from app.services import order as order_service
from app.services import selloship as selloship_service

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/webhooks", tags=["Webhooks"])


@router.post("/selloship/order-status")
async def selloship_order_status_webhook(
    request: Request,
    x_webhook_secret: str | None = Header(default=None),
    db=Depends(get_database),
):
    """Receives outgoing order status updates from Selloship 2.0."""
    if settings.SELLOSHIP_WEBHOOK_SECRET and x_webhook_secret != settings.SELLOSHIP_WEBHOOK_SECRET:
        raise HTTPException(status_code=401, detail="Invalid webhook secret")

    try:
        payload = await request.json()
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid JSON payload")

    details = payload.get("waybillDetails") if isinstance(payload, dict) else None
    if not isinstance(details, dict) or not details.get("waybill"):
        raise HTTPException(status_code=400, detail="Missing waybillDetails.waybill")

    result = await order_service.apply_selloship_tracking_update(
        db,
        waybill=str(details["waybill"]).strip(),
        carrier_status=details.get("currentStatus"),
        status_date=details.get("statusDate"),
        current_location=details.get("current_location"),
    )
    await selloship_service.record_log(
        db,
        action="Webhook",
        endpoint="/api/webhooks/selloship/order-status",
        method="POST",
        status="SUCCESS",
        http_status=200,
        order_id=result.get("orderId"),
        order_number=result.get("orderNumber"),
        awb=str(details["waybill"]).strip(),
        request_payload=payload,
        response_body={"outcome": result.get("outcome")},
    )
    logger.info("Selloship webhook processed for AWB %s -> %s", details.get("waybill"), result.get("outcome"))
    return {"status": "SUCCESS", **result}
