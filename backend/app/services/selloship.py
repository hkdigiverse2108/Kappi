import json
import logging
import re
import time
import uuid
from datetime import datetime, timezone
from typing import Any
from urllib.parse import urlencode

import httpx
from fastapi import HTTPException

from app.repository import selloship_log as selloship_log_repo

logger = logging.getLogger(__name__)

# In-memory token cache keyed by (base_url, username) -> (token, expires_at_monotonic)
_TOKEN_CACHE: dict[tuple[str, str], tuple[str, float]] = {}
_TOKEN_TTL_SECONDS = 50 * 60


def _mask_token(token: str) -> str:
    t = str(token or "").strip()
    if len(t) <= 14:
        return "***" if t else ""
    return f"{t[:10]}...{t[-4:]}"


def _build_full_url(url: str, params: dict | None = None) -> str:
    if not params:
        return url
    qs = urlencode(params)
    sep = "&" if "?" in url else "?"
    return f"{url}{sep}{qs}"


def _build_curl(method: str, full_url: str, headers: dict | None = None, json_body: Any = None) -> str:
    parts = [f"curl --location --request {method.upper()} '{full_url}'"]
    for k, v in (headers or {}).items():
        parts.append(f"--header '{k}: {v}'")
    if json_body is not None:
        body_str = json.dumps(json_body, indent=2, ensure_ascii=False).replace("'", "'\"'\"'")
        parts.append(f"--data-raw '{body_str}'")
    return " \\\n".join(parts)


async def record_log(
    db,
    *,
    action: str,
    endpoint: str,
    method: str,
    status: str,
    duration_ms: int = 0,
    http_status: int | None = None,
    order_id: str | None = None,
    order_number: str | None = None,
    awb: str | None = None,
    full_url: str | None = None,
    request_headers: dict | None = None,
    query_params: dict | None = None,
    curl_command: str | None = None,
    error_message: str = "",
    request_payload: Any = None,
    response_body: Any = None,
):
    if db is None:
        return
    try:
        now_dt = datetime.now(timezone.utc)
        doc = {
            "id": f"slog-{uuid.uuid4().hex[:12]}",
            "action": action,
            "endpoint": endpoint,
            "method": method,
            "fullUrl": full_url or endpoint,
            "requestHeaders": request_headers or {},
            "queryParams": query_params or {},
            "curlCommand": curl_command or "",
            "status": status,
            "httpStatus": http_status,
            "durationMs": duration_ms,
            "orderId": order_id,
            "orderNumber": order_number,
            "awb": awb,
            "errorMessage": error_message,
            "requestPayload": request_payload,
            "responseBody": response_body,
            "createdAt": now_dt.isoformat(),
            "createdAtDt": now_dt,
        }
        await selloship_log_repo.insert_selloship_log(db, doc)
    except Exception as exc:
        logger.warning("Could not write Selloship log: %s", exc)


def _base_url(settings: dict) -> str:
    url = (settings.get("baseUrl") or "https://selloship.in/api/lock_actvs/channels").strip().rstrip("/")
    if not url:
        raise HTTPException(status_code=400, detail="Selloship Base URL is not configured")
    return url


def _require_credentials(settings: dict) -> tuple[str, str, str]:
    base_url = _base_url(settings)
    username = (settings.get("username") or "").strip()
    password = settings.get("password") or ""
    if not username or not password:
        raise HTTPException(
            status_code=400,
            detail="Selloship username and password are required. Configure them in Admin > Delivery & Payments.",
        )
    return base_url, username, password


def _is_success(payload: dict) -> bool:
    status = str(payload.get("status") or payload.get("Status") or "").strip().upper()
    return status == "SUCCESS"


def _extract_error(payload: Any, fallback: str) -> str:
    if isinstance(payload, dict):
        msg = payload.get("message") or payload.get("errorMessage") or payload.get("error") or ""
        reason = payload.get("reason") or ""
        if msg and reason:
            return f"{msg} ({reason})"
        if msg:
            return str(msg)
    return fallback


async def authenticate(
    settings: dict,
    force_refresh: bool = False,
    *,
    db=None,
    log_on_call: bool = False,
    log_meta: dict | None = None,
) -> str:
    base_url, username, password = _require_credentials(settings)
    cache_key = (base_url, username)
    if not force_refresh:
        cached = _TOKEN_CACHE.get(cache_key)
        if cached and cached[1] > time.monotonic():
            return cached[0]

    url = f"{base_url}/authToken"
    req_headers = {"Content-Type": "application/json"}
    masked_req = {"username": username, "password": "***"}
    curl_cmd = _build_curl("POST", url, req_headers, masked_req)
    meta = log_meta or {}
    action = meta.get("action") or "Test Connection"
    t0 = time.monotonic()
    try:
        async with httpx.AsyncClient(timeout=20.0) as client:
            resp = await client.post(url, json={"username": username, "password": password})
    except httpx.RequestError as exc:
        dur = int((time.monotonic() - t0) * 1000)
        err = f"Could not reach Selloship API: {str(exc) or type(exc).__name__}"
        logger.warning("Selloship auth request error: %r", exc)
        await record_log(
            db,
            action=action,
            endpoint="/authToken",
            method="POST",
            status="ERROR",
            duration_ms=dur,
            order_id=meta.get("orderId"),
            order_number=meta.get("orderNumber"),
            awb=meta.get("awb"),
            full_url=url,
            request_headers=req_headers,
            curl_command=curl_cmd,
            error_message=err,
            request_payload=masked_req,
        )
        raise HTTPException(status_code=502, detail=err)

    dur = int((time.monotonic() - t0) * 1000)
    try:
        data = resp.json()
    except ValueError:
        err = f"Selloship auth returned invalid response (HTTP {resp.status_code})"
        await record_log(
            db,
            action=action,
            endpoint="/authToken",
            method="POST",
            status="ERROR",
            duration_ms=dur,
            http_status=resp.status_code,
            order_id=meta.get("orderId"),
            order_number=meta.get("orderNumber"),
            awb=meta.get("awb"),
            full_url=url,
            request_headers=req_headers,
            curl_command=curl_cmd,
            error_message=err,
            request_payload=masked_req,
            response_body=resp.text[:2000],
        )
        raise HTTPException(status_code=502, detail=err)

    if resp.status_code >= 400 or not _is_success(data) or not data.get("token"):
        detail = _extract_error(data, f"Selloship authentication failed (HTTP {resp.status_code})")
        await record_log(
            db,
            action=action,
            endpoint="/authToken",
            method="POST",
            status="FAILED",
            duration_ms=dur,
            http_status=resp.status_code,
            order_id=meta.get("orderId"),
            order_number=meta.get("orderNumber"),
            awb=meta.get("awb"),
            full_url=url,
            request_headers=req_headers,
            curl_command=curl_cmd,
            error_message=detail,
            request_payload=masked_req,
            response_body=data,
        )
        raise HTTPException(status_code=400, detail=detail)

    token = str(data["token"]).strip()
    _TOKEN_CACHE[cache_key] = (token, time.monotonic() + _TOKEN_TTL_SECONDS)
    if log_on_call:
        await record_log(
            db,
            action="Test Connection",
            endpoint="/authToken",
            method="POST",
            status="SUCCESS",
            duration_ms=dur,
            http_status=resp.status_code,
            full_url=url,
            request_headers=req_headers,
            curl_command=curl_cmd,
            request_payload=masked_req,
            response_body={"status": data.get("status"), "token": "***"},
        )
    return token


async def _authed_request(
    settings: dict,
    method: str,
    path: str,
    *,
    json_body: dict | None = None,
    form_data: dict | None = None,
    params: dict | None = None,
    allow_any_200: bool = False,
    db=None,
    log_meta: dict | None = None,
) -> dict:
    base_url = _base_url(settings)
    url = f"{base_url}{path}"
    full_url = _build_full_url(url, params)
    meta = log_meta or {}
    action = meta.get("action", path.strip("/"))
    logged_payload = form_data if form_data is not None else json_body

    for attempt in range(2):
        token = await authenticate(settings, force_refresh=(attempt > 0), db=db, log_meta=meta)
        headers = {"Authorization": token} if form_data is not None else {"Authorization": token, "Content-Type": "application/json"}
        curl_cmd = _build_curl(method, full_url, headers, logged_payload)
        t0 = time.monotonic()
        try:
            async with httpx.AsyncClient(timeout=httpx.Timeout(180.0, connect=15.0)) as client:
                if form_data is not None:
                    multipart = {k: (None, str(v)) for k, v in form_data.items()}
                    resp = await client.request(method, url, headers=headers, files=multipart, params=params)
                else:
                    resp = await client.request(method, url, headers=headers, json=json_body, params=params)
        except httpx.RequestError as exc:
            dur = int((time.monotonic() - t0) * 1000)
            err = f"Could not reach Selloship API: {str(exc) or type(exc).__name__}"
            logger.warning("Selloship %s %s failed: %r", method, path, exc)
            await record_log(
                db,
                action=action,
                endpoint=path,
                method=method,
                status="ERROR",
                duration_ms=dur,
                order_id=meta.get("orderId"),
                order_number=meta.get("orderNumber"),
                awb=meta.get("awb"),
                full_url=full_url,
                request_headers=headers,
                query_params=params,
                curl_command=curl_cmd,
                error_message=err,
                request_payload=json_body,
            )
            raise HTTPException(status_code=502, detail=err)

        dur = int((time.monotonic() - t0) * 1000)
        if resp.status_code in (401, 403) and attempt == 0:
            continue

        try:
            data = resp.json()
        except ValueError:
            err = f"Selloship {path} returned invalid response (HTTP {resp.status_code})"
            await record_log(
                db,
                action=action,
                endpoint=path,
                method=method,
                status="ERROR",
                duration_ms=dur,
                http_status=resp.status_code,
                order_id=meta.get("orderId"),
                order_number=meta.get("orderNumber"),
                awb=meta.get("awb"),
                full_url=full_url,
                request_headers=headers,
                query_params=params,
                curl_command=curl_cmd,
                error_message=err,
                request_payload=json_body,
                response_body=resp.text[:2000],
            )
            raise HTTPException(status_code=502, detail=err)

        if resp.status_code >= 400 or (isinstance(data, dict) and not allow_any_200 and not _is_success(data)):
            detail = _extract_error(data, f"Selloship request {path} failed (HTTP {resp.status_code})")
            if attempt == 0 and "token" in detail.lower():
                continue
            await record_log(
                db,
                action=action,
                endpoint=path,
                method=method,
                status="FAILED",
                duration_ms=dur,
                http_status=resp.status_code,
                order_id=meta.get("orderId"),
                order_number=meta.get("orderNumber"),
                awb=meta.get("awb"),
                full_url=full_url,
                request_headers=headers,
                query_params=params,
                curl_command=curl_cmd,
                error_message=detail,
                request_payload=json_body,
                response_body=data,
            )
            raise HTTPException(status_code=400, detail=detail)

        await record_log(
            db,
            action=action,
            endpoint=path,
            method=method,
            status="SUCCESS",
            duration_ms=dur,
            http_status=resp.status_code,
            order_id=meta.get("orderId"),
            order_number=meta.get("orderNumber"),
            awb=(data.get("waybill") if isinstance(data, dict) else None) or meta.get("awb"),
            full_url=full_url,
            request_headers=headers,
            query_params=params,
            curl_command=curl_cmd,
            request_payload=json_body,
            response_body=data,
        )
        return data

    raise HTTPException(status_code=502, detail="Selloship authentication retry exhausted")


def _address_payload(addr: dict, include_alternate: bool = False) -> dict:
    payload = {
        "name": (addr.get("name") or "").strip(),
        "email": (addr.get("email") or "").strip(),
        "phone": (addr.get("phone") or "").strip(),
        "address1": (addr.get("address1") or addr.get("line1") or "").strip(),
        "address2": (addr.get("address2") or addr.get("line2") or "").strip(),
        "city": (addr.get("city") or "").strip(),
        "state": (addr.get("state") or "").strip(),
        "pincode": (addr.get("pincode") or "").strip(),
        "country": (addr.get("country") or "India").strip(),
    }
    if include_alternate:
        payload["alternatePhone"] = (addr.get("alternatePhone") or "").strip()
    return payload


def build_waybill_payload(settings: dict, order: dict, overrides: dict | None = None) -> dict:
    overrides = overrides or {}
    pickup = settings.get("pickupAddress") or {}
    if not pickup.get("address1") or not pickup.get("pincode") or not pickup.get("phone"):
        raise HTTPException(
            status_code=400,
            detail="Warehouse pickup address (name, phone, address, pincode) must be configured in Admin > Delivery & Payments.",
        )

    ret = pickup if settings.get("returnSameAsPickup", True) else (settings.get("returnAddress") or pickup)
    customer = order.get("customer") or {}
    shipping = order.get("shippingAddress") or {}
    delivery_addr = {
        "name": customer.get("name", ""),
        "email": customer.get("email") or pickup.get("email") or "orders@kapeeenterprise.com",
        "phone": customer.get("phone", ""),
        "alternatePhone": shipping.get("alternatePhone", ""),
        "address1": shipping.get("line1", ""),
        "address2": shipping.get("line2", ""),
        "city": shipping.get("city", ""),
        "state": shipping.get("state", ""),
        "pincode": shipping.get("pincode", ""),
        "country": shipping.get("country", "India"),
    }

    method_upper = str(order.get("payment", {}).get("method", "")).upper()
    is_cod = bool(re.search(r"\bCOD\b", method_upper)) or "CASH ON DELIVERY" in method_upper
    is_paid = order.get("payment", {}).get("status") == "Paid"
    total_amount = float(order.get("pricing", {}).get("total") or 0)
    collectable = total_amount if (is_cod and not is_paid) else 0.0

    items = []
    for idx, it in enumerate(order.get("items") or [], start=1):
        variant = it.get("variant")
        item_name = f"{it.get('title', 'Item')} ({variant})" if variant else str(it.get("title", "Item"))
        items.append({
            "name": item_name,
            "skuCode": it.get("variantId") or it.get("productId") or f"SKU_{idx}",
            "category": "",
            "quantity": int(it.get("quantity") or 1),
            "itemPrice": f"{float(it.get('price') or 0):.2f}",
        })

    weight_val = float(overrides.get("weightGrams") or settings.get("defaultWeightGrams") or 500)
    weight = f"{weight_val:.4f}".rstrip("0").rstrip(".") or "500"
    length = overrides.get("lengthCm") or settings.get("defaultLengthCm") or 15
    breadth = overrides.get("breadthCm") or settings.get("defaultBreadthCm") or 15
    height = overrides.get("heightCm") or settings.get("defaultHeightCm") or 10

    order_code = str(overrides.get("orderCode") or order["orderNumber"]).strip()
    courier_id = overrides["courierId"] if "courierId" in overrides else (settings.get("defaultCourierId") or "")
    courier_name = overrides["courierName"] if "courierName" in overrides else (settings.get("defaultCourierName") or "")
    payload = {
        "Shipment": {
            "orderCode": order_code,
            "invoiceCode": order["orderNumber"],
            "items": items,
            "height": str(height),
            "length": str(length),
            "breadth": str(breadth),
            "weight": str(weight),
        },
        "isLablePdf": bool(settings.get("isLabelPdf", True)),
        "courierId": str(courier_id).strip(),
        "courierName": str(courier_name).strip(),
        "currencyCode": "INR",
        "paymentMode": "COD" if is_cod else "PREPAID",
        "serviceType": overrides.get("serviceType") or settings.get("serviceType") or "Air",
        "totalAmount": f"{total_amount:.2f}",
        "collectableAmount": f"{collectable:.2f}",
        "pickupAddressDetails": _address_payload(pickup),
        "returnAddressDetails": _address_payload(ret),
        "deliveryAddressDetails": _address_payload(delivery_addr, include_alternate=True),
    }
    if settings.get("pickupAddressId"):
        payload["pickupAddressId"] = settings["pickupAddressId"]
    if settings.get("returnAddressId"):
        payload["returnAddressId"] = settings["returnAddressId"]
    return payload


async def create_waybill(
    settings: dict,
    order: dict,
    overrides: dict | None = None,
    reverse: bool = False,
    *,
    db=None,
    action: str | None = None,
) -> dict:
    if not settings.get("enabled"):
        raise HTTPException(
            status_code=400,
            detail="Selloship integration is currently disabled. Enable it in Admin > Delivery & Payments.",
        )
    payload = build_waybill_payload(settings, order, overrides)
    endpoint = "/waybillRVP" if reverse else "/waybill"
    meta = {
        "action": action or ("Reverse Pickup" if reverse else "Book Waybill"),
        "orderId": order.get("id"),
        "orderNumber": order.get("orderNumber"),
    }
    data = await _authed_request(settings, "POST", endpoint, json_body=payload, db=db, log_meta=meta)
    waybill = str(data.get("waybill") or "").strip()
    if not waybill:
        raise HTTPException(status_code=502, detail="Selloship did not return a waybill number")
    return {
        "waybill": waybill,
        "shippingLabel": data.get("shippingLabel") or "",
        "courierName": data.get("courierName") or "Selloship",
        "routingCode": data.get("routingCode") or "",
    }


async def get_waybill_details(settings: dict, waybills: list[str], *, db=None, log_meta: dict | None = None) -> list[dict]:
    cleaned = [w.strip() for w in waybills if w and w.strip()]
    if not cleaned:
        return []

    results: list[dict] = []
    # Selloship allows max 50 AWBs per status call
    for i in range(0, len(cleaned), 50):
        batch = ",".join(cleaned[i : i + 50])
        try:
            data = await _authed_request(settings, "POST", "/waybillDetails", params={"waybills": batch}, db=db, log_meta=log_meta)
        except HTTPException as exc:
            # Docs show POST in CURL and GET in PDF; retry GET on HTTP 405
            if "405" in str(exc.detail):
                data = await _authed_request(settings, "GET", "/waybillDetails", params={"waybills": batch}, db=db, log_meta=log_meta)
            else:
                raise
        details = data.get("waybillDetails") or []
        if isinstance(details, dict):
            details = [details]
        results.extend(details)
    return results


async def cancel_waybill(settings: dict, waybill: str, *, db=None, log_meta: dict | None = None) -> dict:
    return await _authed_request(settings, "POST", "/cancel", json_body={"waybill": waybill.strip()}, db=db, log_meta=log_meta)


async def generate_manifest(settings: dict, awb_numbers: list[str], *, db=None, log_meta: dict | None = None) -> dict:
    cleaned = [a.strip() for a in awb_numbers if a and a.strip()]
    if not cleaned:
        raise HTTPException(status_code=400, detail="No AWB numbers provided for manifest generation")
    return await _authed_request(settings, "POST", "/manifest", json_body={"awbNumbers": cleaned}, db=db, log_meta=log_meta)


async def get_shipping_charges(
    settings: dict,
    *,
    shipment_wt: float,
    cod_value: float,
    payment_type: str,
    from_zipcode: str,
    to_zipcode: str,
    db=None,
    log_meta: dict | None = None,
):
    if not settings.get("enabled"):
        raise HTTPException(
            status_code=400,
            detail="Selloship integration is currently disabled. Enable it in Admin > Delivery & Payments.",
        )
    form_data = {
        "shipment_wt": f"{float(shipment_wt):.2f}".rstrip("0").rstrip(".") or "0.5",
        "cod_value": f"{float(cod_value):.2f}".rstrip("0").rstrip(".") or "0",
        "payment_type": str(payment_type),
        "from_zipcode": str(from_zipcode).strip(),
        "to_zipcode": str(to_zipcode).strip(),
    }
    return await _authed_request(
        settings,
        "POST",
        "/shipping_charges",
        form_data=form_data,
        allow_any_200=True,
        db=db,
        log_meta={"action": "Shipping Charges", **(log_meta or {})},
    )


def map_selloship_status(raw_status: str | None) -> str | None:
    if not raw_status:
        return None
    # Strip spaces, underscores, and hyphens so e.g. IN_TRANSIT, IN TRANSIT, and INTRANSIT all match
    compact = re.sub(r"[^A-Z0-9]", "", str(raw_status).upper())
    mapping = {
        "MANIFESTED": "Packed",
        "PROCESSING": "Packed",
        "READYTOSHIP": "Packed",
        "PICKUPSCHEDULED": "Packed",
        "PICKUPPENDING": "Packed",
        "OUTFORPICKUP": "Packed",
        "PICKUPS": "Packed",
        "PICKUP": "Packed",
        "PICKEDUP": "Shipped",
        "INTRANSIT": "Shipped",
        "TRANSIT": "Shipped",
        "DISPATCHED": "Shipped",
        "SHIPPED": "Shipped",
        "OUTFORDELIVERY": "Out for delivery",
        "OFD": "Out for delivery",
        "UNDELIVERED": "Out for delivery",
        "NDR": "Out for delivery",
        "NDRPENDING": "Out for delivery",
        "DELIVERED": "Delivered",
        "RTO": "RTO/Returned",
        "RTOINITIATED": "RTO/Returned",
        "RTOINTRANSIT": "RTO/Returned",
        "RTODELIVERED": "RTO/Returned",
        "RETURNRECEIVED": "RTO/Returned",
        "RECEIVED": "RTO/Returned",
        "RETURNED": "RTO/Returned",
        "CANCEL": "Cancelled",
        "CANCELLED": "Cancelled",
        "CANCELED": "Cancelled",
        "ORDERCANCELLED": "Cancelled",
        "PICKUPCANCELLED": "Cancelled",
    }
    if compact in mapping:
        return mapping[compact]
    # Keyword fallback for any other Selloship sub-status text
    if "DELIVERED" in compact and "UN" not in compact and "RTO" not in compact:
        return "Delivered"
    if "OUTFORDELIVERY" in compact or "OFD" in compact:
        return "Out for delivery"
    if "RTO" in compact or "RETURN" in compact:
        return "RTO/Returned"
    if "CANCEL" in compact:
        return "Cancelled"
    if "TRANSIT" in compact or "PICKED" in compact or "DISPATCH" in compact:
        return "Shipped"
    return None
