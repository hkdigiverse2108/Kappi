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

    raw_details = payload.get("waybillDetails") if isinstance(payload, dict) else None
    items = raw_details if isinstance(raw_details, list) else ([raw_details] if isinstance(raw_details, dict) else [])
    valid_items = [d for d in items if isinstance(d, dict) and d.get("waybill")]
    if not valid_items:
        raise HTTPException(status_code=400, detail="Missing waybillDetails.waybill")

    last_result: dict = {}
    for details in valid_items:
        wb = str(details["waybill"]).strip()
        last_result = await order_service.apply_selloship_tracking_update(
            db,
            waybill=wb,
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
            order_id=last_result.get("orderId"),
            order_number=last_result.get("orderNumber"),
            awb=wb,
            request_payload=payload,
            response_body={"outcome": last_result.get("outcome")},
        )
        logger.info("Selloship webhook processed for AWB %s -> %s", wb, last_result.get("outcome"))

    return {"status": "SUCCESS", **last_result}
