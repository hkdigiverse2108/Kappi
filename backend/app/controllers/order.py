from fastapi import APIRouter, BackgroundTasks, Depends, Request, Response

from app.database.db import get_database
from app.schemas.delivery_settings import ManifestRequest, ShipOrderRequest
from app.schemas.order import CheckoutOrder, ManualOrder, OrdersReadUpdate, OrderUpdate, RazorpayVerifyOrder
from app.services import bill_pdf as bill_pdf_service
from app.services import delivery_settings as delivery_settings_service
from app.services import order as order_service
from app.repository import order as order_repo
from app.utils.dependencies import get_current_admin, get_current_user, get_optional_user
from app.utils.security import USER_COOKIE, cookie_options, create_token
from app.utils.site import site_base_url

router = APIRouter(prefix="/api/orders", tags=["Orders"])


def _attach_guest_session(response: Response, user: dict | None, order: dict) -> dict:
    if not user and order.get("userId"):
        response.set_cookie(USER_COOKIE, create_token(order["userId"], kind="user"), **cookie_options())
    return order


# Website: checkout (guests too; a signed-in customer's order is linked to their account)
@router.post("")
async def place_order(
    body: CheckoutOrder,
    request: Request,
    response: Response,
    background_tasks: BackgroundTasks,
    user=Depends(get_optional_user),
    db=Depends(get_database),
):
    order = await order_service.place_order(db, body.model_dump(), user, background_tasks, site_base_url(request))
    return _attach_guest_session(response, user, order)


@router.post("/razorpay/create")
async def create_razorpay_checkout(
    body: CheckoutOrder,
    user=Depends(get_optional_user),
    db=Depends(get_database),
):
    return await order_service.create_razorpay_checkout(db, body.model_dump(), user)


@router.post("/razorpay/verify")
async def verify_razorpay_checkout(
    body: RazorpayVerifyOrder,
    request: Request,
    response: Response,
    background_tasks: BackgroundTasks,
    user=Depends(get_optional_user),
    db=Depends(get_database),
):
    order = await order_service.verify_razorpay_checkout(db, body.model_dump(), user, background_tasks, site_base_url(request))
    return _attach_guest_session(response, user, order)


# Website: the signed-in customer's own orders (My Account)
@router.get("/mine")
async def my_orders(user=Depends(get_current_user), db=Depends(get_database)):
    return await order_service.list_my_orders(db, user)


@router.post("/{order_id}/cancel")
async def customer_cancel_order(order_id: str, user=Depends(get_current_user), db=Depends(get_database)):
    return await order_service.customer_cancel_order(db, order_id, user)


# Website: Track Order page and the order success page (owner only)
@router.get("/track/{order_number}")
async def track_order(order_number: str, user=Depends(get_optional_user), db=Depends(get_database)):
    return await order_service.track_order(db, order_number, user)


# Admin: Orders page
@router.get("", dependencies=[Depends(get_current_admin)])
async def list_orders(db=Depends(get_database)):
    return await order_service.list_orders(db)


@router.post("/manual", dependencies=[Depends(get_current_admin)])
async def create_manual_order(body: ManualOrder, request: Request, background_tasks: BackgroundTasks, db=Depends(get_database)):
    return await order_service.create_manual_order(db, body.model_dump(), background_tasks, site_base_url(request))


# Admin notifications: mark orders read / unread
@router.post("/read", dependencies=[Depends(get_current_admin)])
async def mark_orders_read(body: OrdersReadUpdate, db=Depends(get_database)):
    return await order_service.mark_orders_read(db, body.ids, body.read)


@router.post("/manifest", dependencies=[Depends(get_current_admin)])
async def generate_manifest(body: ManifestRequest, db=Depends(get_database)):
    return await order_service.generate_manifest_for_orders(db, body.orderIds)


@router.post("/sync-all-tracking", dependencies=[Depends(get_current_admin)])
async def sync_all_tracking(db=Depends(get_database)):
    return await order_service.sync_all_active_tracking(db)


@router.patch("/{order_id}", dependencies=[Depends(get_current_admin)])
async def update_order(order_id: str, body: OrderUpdate, request: Request, background_tasks: BackgroundTasks, db=Depends(get_database)):
    return await order_service.update_order(db, order_id, body.model_dump(), background_tasks, site_base_url(request))


@router.post("/{order_id}/ship", dependencies=[Depends(get_current_admin)])
async def ship_order(order_id: str, body: ShipOrderRequest | None = None, db=Depends(get_database)):
    return await order_service.ship_order_with_selloship(db, order_id, body.model_dump() if body else None)


@router.post("/{order_id}/sync-tracking", dependencies=[Depends(get_current_admin)])
async def sync_order_tracking(order_id: str, db=Depends(get_database)):
    return await order_service.sync_order_tracking(db, order_id)


@router.post("/{order_id}/cancel-shipment", dependencies=[Depends(get_current_admin)])
async def cancel_order_shipment(order_id: str, db=Depends(get_database)):
    return await order_service.cancel_order_shipment(db, order_id)


@router.post("/{order_id}/reverse-pickup", dependencies=[Depends(get_current_admin)])
async def reverse_pickup_order(order_id: str, body: ShipOrderRequest | None = None, db=Depends(get_database)):
    return await order_service.create_reverse_pickup(db, order_id, body.model_dump() if body else None)


@router.get("/{order_id}/selloship-label", dependencies=[Depends(get_current_admin)])
async def get_selloship_label_pdf(order_id: str, db=Depends(get_database)):
    import httpx
    from fastapi import HTTPException
    order = await order_repo.get_order(db, order_id)
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")
    fulfillment = order.get("fulfillment") or {}
    label_url = (fulfillment.get("shippingLabel") or fulfillment.get("reverseLabel") or "").strip()
    if not label_url:
        raise HTTPException(status_code=404, detail="No Selloship shipping label found for this order")
    async with httpx.AsyncClient(timeout=30.0, follow_redirects=True) as client:
        resp = await client.get(label_url)
    if resp.status_code >= 400:
        raise HTTPException(status_code=502, detail=f"Could not fetch Selloship label ({resp.status_code})")
    filename = f"{order.get('orderNumber', order_id)}-selloship-label.pdf"
    return Response(
        content=resp.content,
        media_type=resp.headers.get("content-type", "application/pdf"),
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get("/{order_id}/bill-pdf", dependencies=[Depends(get_current_admin)])
async def get_order_bill_pdf(order_id: str, db=Depends(get_database)):
    order = await order_repo.get_order(db, order_id)
    if not order:
        from fastapi import HTTPException
        raise HTTPException(status_code=404, detail="Order not found")
    ds = await delivery_settings_service.get_delivery_settings(db)
    pdf_bytes = bill_pdf_service.generate_order_bill_pdf(order, ds)
    filename = f"{order.get('orderNumber', order_id)}-bill.pdf"
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'inline; filename="{filename}"'},
    )


@router.delete("/{order_id}", dependencies=[Depends(get_current_admin)])
async def delete_order(order_id: str, db=Depends(get_database)):
    return await order_service.delete_order(db, order_id)
