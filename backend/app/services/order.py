import re
import logging
import secrets
import uuid
from datetime import datetime, timezone

from fastapi import BackgroundTasks, HTTPException
from pymongo.errors import DuplicateKeyError

from app.models.order import GST_PERCENT
from app.repository import coupon as coupon_repo
from app.repository import order as order_repo
from app.repository import product as product_repo
from app.services.cart_offers import get_cart_offers
from app.services.contact import get_contact_page
from app.models.order_category import DEFAULT_ORDER_CATEGORY_ID
from app.services import stock as stock_service
from app.services import auth as auth_service
from app.services import delivery_settings as delivery_settings_service
from app.services import razorpay as razorpay_service
from app.services import selloship as selloship_service
from app.services.order_category import check_category
from app.services.stock import NOT_SHIPPED_STATUSES, STOCK_RETURNED_STATUSES, pieces_of
from app.services.payment_settings import enabled_payment_methods, get_payment_settings, payment_adjustments
from app.utils.email import send_email
from app.utils.email_templates import order_confirmation

logger = logging.getLogger(__name__)

PAYMENT_LABELS = {
    "upi": "UPI",
    "card": "Credit/Debit Card",
    "cod": "Cash on Delivery (COD)",
    "razorpay": "Razorpay (Online)",
}


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _round(value: float) -> int:
    # Same rounding as the website cart (JavaScript Math.round), not Python's round-half-to-even
    return int(value + 0.5)


def _shipping_fee(offers: dict, subtotal: int) -> int:
    """Shipping for a cart: free from the free-shipping amount (when that reward is on), else the shipping fee."""
    free = offers["freeShipping"]
    if subtotal == 0 or (free["enabled"] and subtotal >= free["threshold"]):
        return 0
    return offers["shippingFee"]


def _gst_included(total: float) -> int:
    """GST already inside a GST-inclusive price."""
    return _round(total * GST_PERCENT / (100 + GST_PERCENT))


async def _priced_items(db, items: list[dict]) -> list[dict]:
    """Cart lines with title, pack and price taken from the product in the database."""
    products = {p["id"]: p for p in await product_repo.get_products_by_ids(db, list({i["productId"] for i in items}))}
    priced = []
    for item in items:
        product = products.get(item["productId"])
        if not product:
            raise HTTPException(status_code=400, detail="A product in your cart is no longer available. Please remove it and try again.")
        variants = product.get("variants") or []
        variant = next((v for v in variants if v.get("id") == item.get("variantId")), None)
        if variants and not variant:
            raise HTTPException(status_code=400, detail=f"The selected pack of '{product['title']}' is no longer available.")
        price = (variant or {}).get("price", product.get("basePrice", product.get("price", 0)))
        mrp = (variant or {}).get("mrp", product.get("baseMrp", product.get("mrp", price)))
        priced.append({
            "id": f"item-{uuid.uuid4().hex[:8]}",
            "productId": product["id"],
            "variantId": (variant or {}).get("id"),
            "title": product["title"],
            "variant": (variant or {}).get("name", "Standard"),
            "price": price,
            "mrp": mrp,
            "quantity": item["quantity"],
            # Units of stock one pack uses (a pack of 3 = 3)
            "pieces": pieces_of(variant),
            "image": (product.get("images") or [""])[0],
            "isFreeGift": False,
        })
    return priced


async def _coupon_discount(db, code: str | None, items: list[dict], subtotal: int, shipping_fee: int) -> tuple[str | None, int]:
    """Discount for the coupon, worked out like the website cart does."""
    if not code:
        return None, 0
    code = code.strip().upper()
    coupon = await coupon_repo.get_active_coupon_by_code(db, code)
    if not coupon:
        raise HTTPException(status_code=400, detail=f"Coupon {code} is invalid or has expired. Please remove it from your cart.")
    min_cart = float(coupon.get("minCart") or 0)
    if subtotal < min_cart:
        raise HTTPException(status_code=400, detail=f"Minimum order value for {code} is ₹{min_cart:g}")
    product_ids = coupon.get("productIds") or []
    eligible = sum(i["price"] * i["quantity"] for i in items if not product_ids or i["productId"] in product_ids)
    if not eligible:
        raise HTTPException(status_code=400, detail=f"{code} is not valid for the products in your cart")

    value = float(coupon.get("value") or 0)
    if coupon.get("type") == "percentage":
        discount = _round(eligible * value / 100)
        if coupon.get("maxDiscount"):
            discount = min(discount, int(coupon["maxDiscount"]))
    elif coupon.get("type") == "free_shipping":
        discount = shipping_fee
    else:
        discount = min(int(value), eligible)
    return code, discount


async def _new_order_number(db) -> str:
    for _ in range(10):
        # KAP- followed by 6 digits, e.g. KAP-745327
        number = f"KAP-{secrets.randbelow(900000) + 100000}"
        if not await order_repo.get_order_by_number(db, number):
            return number
    raise HTTPException(status_code=500, detail="Could not create an order number, please try again")


async def _save_new_order(db, order: dict) -> dict:
    # Two orders getting the same number at the same moment is very unlikely; retry once if it happens
    for _ in range(2):
        order["orderNumber"] = await _new_order_number(db)
        try:
            await order_repo.insert_order(db, order)
            return order
        except DuplicateKeyError:
            continue
    raise HTTPException(status_code=500, detail="Could not save the order, please try again")


async def _contact_details(db) -> dict:
    """Phone, WhatsApp and email from Admin > CMS: Contact Us Page, for the "need help?" line in order emails."""
    page = await get_contact_page(db)
    details = {}
    for card in page.get("cards", []):
        if card.get("active", True) and card.get("type") in ("phone", "whatsapp", "email") and card.get("primaryText"):
            details.setdefault(card["type"], card["primaryText"].strip())
    return details


async def _send_confirmation(order: dict, confirmed: bool = False, contact: dict | None = None):
    # Runs after the response: a mail problem must not undo the order
    if not order["customer"].get("email"):
        return
    subject = f"Order {order['orderNumber']} {'confirmed' if confirmed else 'received'} - KAPEE Enterprise"
    try:
        text, html = order_confirmation(order, confirmed, contact)
        await send_email(order["customer"]["email"], subject, text, html)
    except HTTPException:
        logger.error(f"Order email ({subject}) was not sent")


async def _maybe_auto_ship(db, order: dict) -> dict:
    """Automatically books a Selloship waybill when enabled + autoCreateWaybill + pickup address are ready."""
    try:
        ds = await delivery_settings_service.get_delivery_settings(db)
        if not ds.get("enabled") or not ds.get("autoCreateWaybill"):
            return order
        pickup = ds.get("pickupAddress") or {}
        if not (pickup.get("phone") and pickup.get("address1") and pickup.get("pincode")):
            return order
        return await ship_order_with_selloship(db, order["id"], action="Auto-Book Waybill")
    except HTTPException as exc:
        logger.warning("Auto-ship skipped for order %s: %s", order.get("orderNumber"), exc.detail)
        await order_repo.update_order(db, order["id"], {"fulfillment.autoShipError": str(exc.detail)})
        return await order_repo.get_order(db, order["id"]) or order
    except Exception as exc:
        logger.warning("Auto-ship error for order %s: %s", order.get("orderNumber"), exc)
        return order


async def _prepare_checkout(db, data: dict, user: dict | None, site: str | None = None, *, payment_override: dict | None = None) -> tuple[dict, str | None, dict]:
    payment_settings = await get_payment_settings(db)
    if data["paymentMethod"] not in enabled_payment_methods(payment_settings):
        raise HTTPException(status_code=400, detail="This payment option is not available right now. Please choose another one.")
    items = await _priced_items(db, [i for i in data["items"] if not i["isFreeGift"]])
    if not items:
        raise HTTPException(status_code=400, detail="Your cart is empty")

    offers = await get_cart_offers(db)
    subtotal = sum(i["price"] * i["quantity"] for i in items)
    gift = offers["freeGift"]
    if gift["enabled"] and subtotal >= gift["threshold"]:
        for gift_item in gift["items"]:
            items.append({
                "id": f"item-{uuid.uuid4().hex[:8]}",
                "price": 0,
                "quantity": 1,
                "isFreeGift": True,
                **{k: gift_item[k] for k in ("productId", "variantId", "title", "variant", "mrp", "image")},
            })
    shipping_fee = _shipping_fee(offers, subtotal)
    coupon_code, coupon_discount = await _coupon_discount(db, data.get("couponCode"), items, subtotal, shipping_fee)
    extra = offers["extraDiscount"]
    tier_discount = _round(subtotal * extra["percent"] / 100) if extra["enabled"] and subtotal >= extra["threshold"] else 0
    cod_charge, prepaid_discount = payment_adjustments(
        payment_settings, data["paymentMethod"], max(0, subtotal - coupon_discount - tier_discount)
    )
    total = max(0, subtotal - coupon_discount - tier_discount - prepaid_discount + shipping_fee + cod_charge)

    now = _now()
    payment_doc = payment_override or {
        "method": PAYMENT_LABELS[data["paymentMethod"]],
        "status": "Pending",
        "transactionId": None,
        "paidAt": None,
    }
    initial_status = "Confirmed" if payment_doc.get("status") == "Paid" else "Pending"
    order = {
        "id": f"ord-{uuid.uuid4().hex[:12]}",
        "orderNumber": "",
        "source": "Website",
        "categoryId": DEFAULT_ORDER_CATEGORY_ID,
        "userId": user["id"] if user else None,
        "customer": data["customer"],
        "shippingAddress": data["shippingAddress"],
        "items": items,
        "pricing": {
            "subtotal": subtotal,
            "couponCode": coupon_code,
            "couponDiscount": coupon_discount,
            "tierDiscount": tier_discount,
            "prepaidDiscount": prepaid_discount,
            "discount": coupon_discount + tier_discount + prepaid_discount,
            "shippingFee": shipping_fee,
            "codCharge": cod_charge,
            "tax": _gst_included(total),
            "total": total,
        },
        "payment": payment_doc,
        "fulfillment": {"courier": "", "awb": "", "trackingUrl": "", "shippedAt": None, "deliveredAt": None},
        "status": initial_status,
        "statusHistory": [{"status": initial_status, "at": now}],
        "customerNote": data.get("notes", "").strip(),
        "notes": "",
        "adminRead": False,
        "siteUrl": site,
        "stockDeducted": True,
        "createdAt": now,
    }
    return order, coupon_code, payment_settings


async def _finalize_checkout_order(db, order: dict, coupon_code: str | None, background_tasks: BackgroundTasks, confirmed: bool = False) -> dict:
    if not order.get("userId"):
        ensured = await auth_service.ensure_checkout_user(db, order["customer"], order["shippingAddress"])
        if ensured:
            order["userId"] = ensured["id"]
    await stock_service.reserve(db, order["items"])
    try:
        order = await _save_new_order(db, order)
    except Exception:
        await stock_service.release(db, order["items"])
        raise
    if coupon_code:
        await coupon_repo.increment_coupon_use(db, coupon_code)
    order = await _maybe_auto_ship(db, order)
    background_tasks.add_task(_send_confirmation, order, confirmed, await _contact_details(db))
    return order


async def place_order(db, data: dict, user: dict | None, background_tasks: BackgroundTasks, site: str | None = None) -> dict:
    """Order placed from the website checkout. Prices and the total are worked out here, not taken from the browser."""
    order, coupon_code, _ = await _prepare_checkout(db, data, user, site)
    return await _finalize_checkout_order(db, order, coupon_code, background_tasks, confirmed=False)


async def create_razorpay_checkout(db, data: dict, user: dict | None) -> dict:
    """Creates a Razorpay order for the computed checkout total before opening Razorpay modal."""
    data = {**data, "paymentMethod": "razorpay"}
    order, _, payment_settings = await _prepare_checkout(db, data, user, None)
    await stock_service.check_available(db, order["items"])
    receipt = f"kap_{uuid.uuid4().hex[:12]}"
    rzp = await razorpay_service.create_razorpay_order(payment_settings, order["pricing"]["total"], receipt)
    return {
        **rzp,
        "customer": order["customer"],
    }


async def verify_razorpay_checkout(db, data: dict, user: dict | None, background_tasks: BackgroundTasks, site: str | None = None) -> dict:
    """Verifies Razorpay signature and saves the paid order."""
    payment_settings = await get_payment_settings(db)
    secret = (payment_settings.get("razorpayKeySecret") or "").strip()
    if not razorpay_service.verify_razorpay_signature(
        data["razorpayOrderId"],
        data["razorpayPaymentId"],
        data["razorpaySignature"],
        secret,
    ):
        raise HTTPException(status_code=400, detail="Payment signature verification failed. Please contact support if amount was deducted.")

    now = _now()
    checkout_data = {**data, "paymentMethod": "razorpay"}
    payment_doc = {
        "method": PAYMENT_LABELS["razorpay"],
        "status": "Paid",
        "transactionId": data["razorpayPaymentId"],
        "razorpayOrderId": data["razorpayOrderId"],
        "paidAt": now,
    }
    order, coupon_code, _ = await _prepare_checkout(db, checkout_data, user, site, payment_override=payment_doc)
    return await _finalize_checkout_order(db, order, coupon_code, background_tasks, confirmed=True)


async def create_manual_order(db, data: dict, background_tasks: BackgroundTasks, site: str | None = None) -> dict:
    """Order booked by an admin; the admin sets the prices."""
    category_id = await check_category(db, data.get("categoryId"))
    items = [{"id": f"item-{uuid.uuid4().hex[:8]}", "isFreeGift": False, **i} for i in data["items"]]
    products = {p["id"]: p for p in await product_repo.get_products_by_ids(db, list({i["productId"] for i in items if i.get("productId")}))}
    for item in items:
        variants = (products.get(item.get("productId")) or {}).get("variants") or []
        item["pieces"] = pieces_of(next((v for v in variants if v.get("name") == item.get("variant")), None))
    subtotal = _round(sum(i["price"] * i["quantity"] for i in items))
    shipping_fee = _shipping_fee(await get_cart_offers(db), subtotal)
    total = subtotal + shipping_fee
    method_upper = str(data["paymentMethod"]).upper()
    is_cod = bool(re.search(r"\bCOD\b", method_upper)) or "CASH ON DELIVERY" in method_upper
    now = _now()
    order = {
        "id": f"ord-{uuid.uuid4().hex[:12]}",
        "orderNumber": "",
        "source": "Admin",
        "categoryId": category_id,
        "userId": None,
        "customer": data["customer"],
        "shippingAddress": data["shippingAddress"],
        "items": items,
        "pricing": {
            "subtotal": subtotal,
            "couponCode": None,
            "couponDiscount": 0,
            "tierDiscount": 0,
            "discount": 0,
            "shippingFee": shipping_fee,
            "tax": _gst_included(total),
            "total": total,
        },
        "payment": {
            "method": data["paymentMethod"],
            "status": "Pending" if is_cod else "Paid",
            "transactionId": None,
            "paidAt": None if is_cod else now,
        },
        "fulfillment": {"courier": "", "awb": "", "trackingUrl": "", "shippedAt": None, "deliveredAt": None},
        "status": "Confirmed",
        "statusHistory": [{"status": "Confirmed", "at": now}],
        "notes": data.get("notes", ""),
        "adminRead": True,
        "siteUrl": site,
        "stockDeducted": True,
        "createdAt": now,
    }
    order = await _save_new_order(db, order)
    # The admin sells what is physically there, so a short stock does not block the order (it stops at 0)
    await stock_service.take(db, items)
    order = await _maybe_auto_ship(db, order)
    # Booked by the admin = already confirmed
    background_tasks.add_task(_send_confirmation, order, True, await _contact_details(db))
    return order


async def list_orders(db) -> list[dict]:
    return await order_repo.get_all_orders(db)


async def list_my_orders(db, user: dict) -> list[dict]:
    return await order_repo.get_orders_for_user(db, user["id"])


async def track_order(db, order_number: str, user: dict | None = None) -> dict:
    """Only the signed-in owner of an order may track it."""
    if not user:
        raise HTTPException(status_code=401, detail="Please sign in to track your order")
    # "kap745327" or "KAP 745327" also find KAP-745327
    digits = re.sub(r"\D", "", order_number)
    number = f"KAP-{digits}"
    order = await order_repo.get_order_by_number(db, number)
    if not order or order.get("userId") != user["id"]:
        raise HTTPException(status_code=404, detail="No order found with this order ID")
    return {
        "orderNumber": order["orderNumber"],
        "status": order["status"],
        "cancelledBy": order.get("cancelledBy"),
        "cancelledAt": order.get("cancelledAt"),
        "statusHistory": order.get("statusHistory", []),
        "createdAt": order["createdAt"],
        "items": [
            {k: i.get(k) for k in ("title", "variant", "price", "quantity", "image", "isFreeGift")}
            for i in order["items"]
        ],
        "pricing": {
            k: order["pricing"].get(k)
            for k in ("subtotal", "couponCode", "couponDiscount", "tierDiscount", "prepaidDiscount", "shippingFee", "codCharge", "total")
        },
        "payment": {"method": order["payment"]["method"]},
        "fulfillment": {
            k: order["fulfillment"].get(k)
            for k in (
                "courier",
                "awb",
                "trackingUrl",
                "lastCarrierStatus",
                "lastLocation",
                "lastSyncedAt",
                "shippedAt",
                "deliveredAt",
            )
        },
    }


async def mark_orders_read(db, order_ids: list[str] | None, read: bool) -> dict:
    """Read / unread in the admin notifications; no ids = every order."""
    count = await order_repo.set_orders_read(db, order_ids, read)
    return {"updated": count}


async def _apply_status_transition(
    db,
    order: dict,
    status: str,
    now: str,
    *,
    allow_cod_paid: bool = True,
    cancelled_by: str | None = None,
) -> dict:
    """Builds MongoDB $set changes for an order status change (history, stock, timestamps, COD payment)."""
    changes: dict = {}
    if not status or status == order["status"]:
        return changes

    changes["status"] = status
    entry = {"status": status, "at": now}
    if status == "Cancelled" and cancelled_by:
        entry["by"] = cancelled_by
        changes["cancelledBy"] = cancelled_by
        changes["cancelledAt"] = now
    elif status != "Cancelled" and order.get("cancelledBy"):
        changes["cancelledBy"] = None
        changes["cancelledAt"] = None
    changes["statusHistory"] = order.get("statusHistory", []) + [entry]
    if order.get("stockDeducted"):
        was_returned = order["status"] in STOCK_RETURNED_STATUSES
        if status in STOCK_RETURNED_STATUSES and not was_returned:
            await stock_service.release(db, order["items"])
        elif was_returned and status not in STOCK_RETURNED_STATUSES:
            await stock_service.take(db, order["items"])
    if status == "Shipped" and not order["fulfillment"].get("shippedAt"):
        changes["fulfillment.shippedAt"] = now
    if status == "Delivered":
        changes["fulfillment.deliveredAt"] = now
        if allow_cod_paid and order["payment"]["status"] == "Pending":
            changes["payment.status"] = "Paid"
            changes["payment.paidAt"] = now
    return changes


async def update_order(db, order_id: str, data: dict, background_tasks: BackgroundTasks, site: str | None = None) -> dict:
    order = await order_repo.get_order(db, order_id)
    if not order:
        raise HTTPException(status_code=404, detail=f"Order '{order_id}' not found")

    now = _now()
    changes = {}
    if data.get("notes") is not None:
        changes["notes"] = data["notes"]
    if data.get("categoryId") is not None and data["categoryId"] != order.get("categoryId"):
        changes["categoryId"] = await check_category(db, data["categoryId"])
    for field in ("courier", "awb", "trackingUrl"):
        if data.get(field) is not None:
            changes[f"fulfillment.{field}"] = data[field].strip()
    if data.get("carrierStatus") is not None:
        cs = data["carrierStatus"].strip()
        changes["fulfillment.lastCarrierStatus"] = cs
        changes["fulfillment.lastSyncedAt"] = now
    if data.get("paymentStatus"):
        changes["payment.status"] = data["paymentStatus"]
        if data["paymentStatus"] == "Paid" and not order["payment"].get("paidAt"):
            changes["payment.paidAt"] = now

    status = data.get("status")
    if data.get("carrierStatus"):
        mapped_from_carrier = selloship_service.map_selloship_status(data["carrierStatus"])
        if mapped_from_carrier and (not status or status == order["status"]):
            status = mapped_from_carrier
    changes.update(
        await _apply_status_transition(
            db,
            order,
            status,
            now,
            allow_cod_paid=not data.get("paymentStatus"),
            cancelled_by=data.get("cancelledBy") or "Kapee Admin",
        )
    )

    if not changes:
        return order
    # Orders saved before siteUrl existed take the admin's site
    if not order.get("siteUrl") and site:
        changes["siteUrl"] = site
    updated = await order_repo.update_order(db, order_id, changes)
    # The customer gets an email when the admin confirms the order
    if changes.get("status") == "Confirmed":
        background_tasks.add_task(_send_confirmation, updated, True, await _contact_details(db))
    return updated


async def ship_order_with_selloship(db, order_id: str, overrides: dict | None = None, *, action: str = "Book Waybill") -> dict:
    order = await order_repo.get_order(db, order_id)
    if not order:
        raise HTTPException(status_code=404, detail=f"Order '{order_id}' not found")
    if order["status"] in ("Cancelled", "Delivered"):
        raise HTTPException(status_code=400, detail=f"Cannot book shipment for a {order['status']} order")
    if order.get("fulfillment", {}).get("awb"):
        raise HTTPException(status_code=400, detail=f"Order already has AWB {order['fulfillment']['awb']}")

    delivery_settings = await delivery_settings_service.get_delivery_settings(db)
    res = await selloship_service.create_waybill(delivery_settings, order, overrides, reverse=False, db=db, action=action)
    now = _now()
    changes = {
        "fulfillment.courier": res["courierName"] or "Selloship",
        "fulfillment.awb": res["waybill"],
        "fulfillment.shippingLabel": res["shippingLabel"],
        "fulfillment.routingCode": res["routingCode"],
        "fulfillment.lastCarrierStatus": "MANIFESTED",
        "fulfillment.lastSyncedAt": now,
    }
    if order["status"] in ("Pending", "Confirmed"):
        changes.update(await _apply_status_transition(db, order, "Packed", now))
    return await order_repo.update_order(db, order_id, changes)


async def apply_selloship_tracking_update(
    db,
    *,
    waybill: str,
    carrier_status: str | None,
    status_date: str | None = None,
    current_location: str | None = None,
) -> dict:
    order = await order_repo.get_order_by_awb(db, waybill)
    if not order:
        return {"outcome": "ignored_unknown_awb", "waybill": waybill}

    now = _now()
    changes: dict = {"fulfillment.lastSyncedAt": now}
    if carrier_status:
        changes["fulfillment.lastCarrierStatus"] = str(carrier_status).strip()
    if current_location:
        changes["fulfillment.lastLocation"] = str(current_location).strip()
    if status_date:
        changes["fulfillment.lastCarrierStatusDate"] = str(status_date).strip()

    mapped = selloship_service.map_selloship_status(carrier_status)
    if mapped and mapped != order["status"]:
        changes.update(await _apply_status_transition(db, order, mapped, now, cancelled_by="Selloship"))

    updated = await order_repo.update_order(db, order["id"], changes)
    return {
        "outcome": "updated" if "status" in changes else "synced",
        "orderId": updated["id"],
        "orderNumber": updated["orderNumber"],
        "order": updated,
    }


async def sync_order_tracking(db, order_id: str) -> dict:
    order = await order_repo.get_order(db, order_id)
    if not order:
        raise HTTPException(status_code=404, detail=f"Order '{order_id}' not found")
    awb = (order.get("fulfillment") or {}).get("awb")
    if not awb:
        raise HTTPException(status_code=400, detail="No AWB number is attached to this order")

    delivery_settings = await delivery_settings_service.get_delivery_settings(db)
    details = await selloship_service.get_waybill_details(
        delivery_settings,
        [awb],
        db=db,
        log_meta={"action": "Sync Tracking", "orderId": order["id"], "orderNumber": order["orderNumber"], "awb": awb},
    )
    if not details:
        raise HTTPException(status_code=404, detail=f"No tracking details returned by Selloship for AWB {awb}")

    info = details[0]
    res = await apply_selloship_tracking_update(
        db,
        waybill=awb,
        carrier_status=info.get("currentStatus"),
        status_date=info.get("statusDate"),
        current_location=info.get("current_location"),
    )
    return res.get("order") or await order_repo.get_order(db, order_id)


async def sync_all_active_tracking(db) -> dict:
    """Syncs tracking for all active orders that have an AWB (batched up to 50 AWBs per Selloship call)."""
    all_orders = await order_repo.get_all_orders(db)
    terminal = {"Delivered", "Cancelled", "RTO/Returned"}
    active_awbs: list[str] = []
    seen: set[str] = set()
    for o in all_orders:
        awb = str((o.get("fulfillment") or {}).get("awb") or "").strip()
        if awb and o.get("status") not in terminal and awb not in seen:
            seen.add(awb)
            active_awbs.append(awb)

    if not active_awbs:
        return {"totalAwbs": 0, "syncedCount": 0, "updatedCount": 0}

    delivery_settings = await delivery_settings_service.get_delivery_settings(db)
    details = await selloship_service.get_waybill_details(
        delivery_settings,
        active_awbs,
        db=db,
        log_meta={"action": "Bulk Sync Tracking"},
    )

    synced_count = 0
    updated_count = 0
    for info in details:
        wb = str(info.get("waybill") or "").strip()
        if not wb:
            continue
        res = await apply_selloship_tracking_update(
            db,
            waybill=wb,
            carrier_status=info.get("currentStatus"),
            status_date=info.get("statusDate"),
            current_location=info.get("current_location"),
        )
        if res.get("outcome") in ("synced", "updated"):
            synced_count += 1
        if res.get("outcome") == "updated":
            updated_count += 1

    return {"totalAwbs": len(active_awbs), "syncedCount": synced_count, "updatedCount": updated_count}


async def cancel_order_shipment(db, order_id: str) -> dict:
    order = await order_repo.get_order(db, order_id)
    if not order:
        raise HTTPException(status_code=404, detail=f"Order '{order_id}' not found")
    awb = (order.get("fulfillment") or {}).get("awb")
    if not awb:
        raise HTTPException(status_code=400, detail="No AWB number is attached to this order")
    if order["status"] in ("Delivered", "RTO/Returned"):
        raise HTTPException(status_code=400, detail=f"Cannot cancel AWB for a {order['status']} order")

    delivery_settings = await delivery_settings_service.get_delivery_settings(db)
    await selloship_service.cancel_waybill(
        delivery_settings,
        awb,
        db=db,
        log_meta={"action": "Cancel Waybill", "orderId": order["id"], "orderNumber": order["orderNumber"], "awb": awb},
    )
    now = _now()
    changes = {
        "fulfillment.cancelledAwb": awb,
        "fulfillment.awb": "",
        "fulfillment.shippingLabel": "",
        "fulfillment.routingCode": "",
        "fulfillment.lastCarrierStatus": "CANCELLED",
        "fulfillment.lastSyncedAt": now,
    }
    return await order_repo.update_order(db, order_id, changes)


async def create_reverse_pickup(db, order_id: str, overrides: dict | None = None) -> dict:
    order = await order_repo.get_order(db, order_id)
    if not order:
        raise HTTPException(status_code=404, detail=f"Order '{order_id}' not found")
    if order["status"] not in ("Delivered", "RTO/Returned"):
        raise HTTPException(status_code=400, detail="Reverse pickup can only be created for Delivered or RTO/Returned orders")

    delivery_settings = await delivery_settings_service.get_delivery_settings(db)
    res = await selloship_service.create_waybill(delivery_settings, order, overrides, reverse=True, db=db, action="Reverse Pickup")
    now = _now()
    changes = {
        "fulfillment.reverseAwb": res["waybill"],
        "fulfillment.reverseLabel": res["shippingLabel"],
        "fulfillment.lastCarrierStatus": "RVP_CREATED",
        "fulfillment.lastSyncedAt": now,
    }
    return await order_repo.update_order(db, order_id, changes)


async def customer_cancel_order(db, order_id: str, user: dict) -> dict:
    order = await order_repo.get_order(db, order_id)
    if not order or order.get("userId") != user["id"]:
        raise HTTPException(status_code=404, detail="Order not found")
    if order["status"] not in ("Pending", "Confirmed"):
        raise HTTPException(status_code=400, detail=f"Cannot cancel an order that is already {order['status']}")
    now = _now()
    changes = await _apply_status_transition(db, order, "Cancelled", now, cancelled_by="Customer")
    return await order_repo.update_order(db, order_id, changes)


async def generate_manifest_for_orders(db, order_ids: list[str]) -> dict:
    orders = []
    for oid in order_ids:
        o = await order_repo.get_order(db, oid)
        if o and (o.get("fulfillment") or {}).get("awb"):
            orders.append(o)
    if not orders:
        raise HTTPException(status_code=400, detail="None of the selected orders have an AWB number")

    awbs = [o["fulfillment"]["awb"] for o in orders]
    delivery_settings = await delivery_settings_service.get_delivery_settings(db)
    res = await selloship_service.generate_manifest(
        delivery_settings,
        awbs,
        db=db,
        log_meta={
            "action": "Generate Manifest",
            "orderId": orders[0]["id"],
            "orderNumber": orders[0]["orderNumber"],
            "awb": ",".join(awbs),
        },
    )
    manifest_num = res.get("manifestNumber")
    manifest_url = res.get("manifestDownloadUrl") or ""

    now = _now()
    for o in orders:
        changes = {
            "fulfillment.manifestNumber": manifest_num,
            "fulfillment.manifestUrl": manifest_url,
            "fulfillment.lastSyncedAt": now,
        }
        cur_cs = str((o.get("fulfillment") or {}).get("lastCarrierStatus") or "").upper()
        if not cur_cs or cur_cs == "MANIFESTED":
            changes["fulfillment.lastCarrierStatus"] = "PICKUP_SCHEDULED"
        await order_repo.update_order(db, o["id"], changes)
    return {
        "manifestNumber": manifest_num,
        "manifestDownloadUrl": manifest_url,
        "awbNumbers": awbs,
        "orderIds": [o["id"] for o in orders],
    }


async def delete_order(db, order_id: str):
    order = await order_repo.get_order(db, order_id)
    if not await order_repo.delete_order(db, order_id):
        raise HTTPException(status_code=404, detail=f"Order '{order_id}' not found")
    # An order that never left the warehouse gives its stock back when it is deleted
    if order and order.get("stockDeducted") and order["status"] in NOT_SHIPPED_STATUSES:
        await stock_service.release(db, order["items"])
    return {"deleted": order_id}
