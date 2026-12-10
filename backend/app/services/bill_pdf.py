from datetime import datetime, timedelta, timezone
from io import BytesIO

from reportlab.graphics.barcode import code128
from reportlab.lib import colors
from reportlab.lib.pagesizes import A6
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import Paragraph, SimpleDocTemplate, Table, TableStyle

IST = timezone(timedelta(hours=5, minutes=30))


def _ist_date_only(iso_str: str | None) -> str:
    if not iso_str:
        return datetime.now(IST).strftime("%Y-%m-%d")
    try:
        dt = datetime.fromisoformat(iso_str.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(IST).strftime("%Y-%m-%d")
    except Exception:
        return str(iso_str)[:10]


def _num_str(val) -> str:
    try:
        num = float(val or 0)
        return str(int(num)) if num.is_integer() else f"{num:.2f}"
    except Exception:
        return str(val or 0)


def _esc(text) -> str:
    return (
        str(text or "")
        .replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
    )


def _barcode_block(code_value: str, target_width: float = 38 * mm, bar_height: float = 9 * mm) -> Table:
    val = str(code_value or "KAPEE").strip() or "KAPEE"
    bc = code128.Code128(val, barHeight=bar_height, barWidth=0.72, humanReadable=False)
    if bc.width > target_width:
        scale = target_width / bc.width
        bc = code128.Code128(val, barHeight=bar_height, barWidth=max(0.45, 0.72 * scale), humanReadable=False)
    lbl = Paragraph(
        _esc(val),
        ParagraphStyle("BCLabel", fontName="Helvetica", fontSize=6.8, leading=8, alignment=1),
    )
    tbl = Table([[bc], [lbl]], colWidths=[max(bc.width, target_width * 0.8)])
    tbl.setStyle(TableStyle([
        ("ALIGN", (0, 0), (-1, -1), "CENTER"),
        ("TOPPADDING", (0, 0), (-1, -1), 0),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
        ("LEFTPADDING", (0, 0), (-1, -1), 0),
        ("RIGHTPADDING", (0, 0), (-1, -1), 0),
    ]))
    return tbl


def generate_order_bill_pdf(order: dict, delivery_settings: dict | None = None) -> bytes:
    """Generates a compact 1/4 A4 (A6: 105 x 148 mm) shipping label & parcel bill with Code128 barcode."""
    buf = BytesIO()
    margin = 4 * mm
    doc = SimpleDocTemplate(
        buf,
        pagesize=A6,
        leftMargin=margin,
        rightMargin=margin,
        topMargin=margin,
        bottomMargin=margin,
        title=f"Shipping Bill - {order.get('orderNumber', '')}",
    )

    styles = getSampleStyleSheet()
    s_courier = ParagraphStyle("Courier", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=9.5, leading=11, alignment=1, textColor=colors.HexColor("#1C1917"))
    s_powered = ParagraphStyle("Powered", parent=styles["Normal"], fontName="Helvetica", fontSize=6.5, leading=8.5, alignment=1, textColor=colors.HexColor("#44403C"))
    s_pin = ParagraphStyle("Pin", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=9, leading=11, alignment=1)
    s_addr = ParagraphStyle("Addr", parent=styles["Normal"], fontName="Helvetica", fontSize=6.8, leading=8.8, textColor=colors.HexColor("#1C1917"))
    s_pay = ParagraphStyle("Pay", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=8.5, leading=11, alignment=1)
    s_meta = ParagraphStyle("Meta", parent=styles["Normal"], fontName="Helvetica", fontSize=6.6, leading=8.8, textColor=colors.HexColor("#1C1917"))
    s_th = ParagraphStyle("TH", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=6.8, leading=8.5)
    s_th_c = ParagraphStyle("THC", parent=s_th, alignment=1)
    s_td = ParagraphStyle("TD", parent=styles["Normal"], fontName="Helvetica", fontSize=6.6, leading=8.5)
    s_td_c = ParagraphStyle("TDC", parent=s_td, alignment=1)

    page_w = A6[0] - (margin * 2)  # 97 mm
    fulfillment = order.get("fulfillment") or {}
    payment = order.get("payment") or {}
    pricing = order.get("pricing") or {}
    cust = order.get("customer") or {}
    addr = order.get("shippingAddress") or {}
    pickup = (delivery_settings or {}).get("pickupAddress") or {}

    courier_name = fulfillment.get("courier") or "KAPEE ENTERPRISE"
    barcode_val = fulfillment.get("awb") or order.get("orderNumber") or "KAPEE"

    is_cod = "COD" in str(payment.get("method", "")).upper()
    is_paid = payment.get("status") == "Paid"
    pay_label = "COD" if (is_cod and not is_paid) else "PREPAID"
    pay_amount = _num_str(pricing.get("total", 0))

    # Row 1: Courier | Powered By Selloship
    r1 = Table(
        [[
            Paragraph(_esc(courier_name.upper()), s_courier),
            Paragraph("Powered By<br/><b><font size='8' color='#0A5C55'>SELLOSHIP</font></b>", s_powered),
        ]],
        colWidths=[page_w * 0.72, page_w * 0.28],
    )
    r1.setStyle(TableStyle([
        ("BOX", (0, 0), (-1, -1), 0.7, colors.black),
        ("LINEBEFORE", (1, 0), (1, 0), 0.7, colors.black),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("TOPPADDING", (0, 0), (-1, -1), 4),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
    ]))

    # Row 2: Top Barcode | Delivery Pincode
    r2 = Table(
        [[
            _barcode_block(barcode_val, target_width=page_w * 0.48, bar_height=9 * mm),
            Paragraph(_esc(addr.get("pincode", "")), s_pin),
        ]],
        colWidths=[page_w * 0.68, page_w * 0.32],
    )
    r2.setStyle(TableStyle([
        ("BOX", (0, 0), (-1, -1), 0.7, colors.black),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("LEFTPADDING", (0, 0), (0, 0), 4),
        ("TOPPADDING", (0, 0), (-1, -1), 3),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
    ]))

    # Row 3: Shipping Address | PREPAID/COD + Amount
    ship_addr_line = ", ".join(p for p in [addr.get("line1"), addr.get("line2"), addr.get("city"), addr.get("state"), addr.get("country", "India")] if p)
    ship_to_html = (
        f"<b>Shipping Address:</b><br/>"
        f"<b><font size='7.8'>{_esc(cust.get('name'))}</font></b><br/>"
        f"<b>Phone:</b> {_esc(cust.get('phone'))}<br/>"
        f"Attn: {_esc(ship_addr_line)}<br/>"
        f"<b>PIN: {_esc(addr.get('pincode'))}</b>"
    )
    r3 = Table(
        [[
            Paragraph(ship_to_html, s_addr),
            Paragraph(f"{pay_label}<br/><br/><b>{pay_amount}</b>", s_pay),
        ]],
        colWidths=[page_w * 0.72, page_w * 0.28],
    )
    r3.setStyle(TableStyle([
        ("BOX", (0, 0), (-1, -1), 0.7, colors.black),
        ("LINEBEFORE", (1, 0), (1, 0), 0.7, colors.black),
        ("VALIGN", (0, 0), (0, 0), "TOP"),
        ("VALIGN", (1, 0), (1, 0), "MIDDLE"),
        ("TOPPADDING", (0, 0), (-1, -1), 4),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
        ("LEFTPADDING", (0, 0), (-1, -1), 4),
        ("RIGHTPADDING", (0, 0), (-1, -1), 4),
    ]))

    # Row 4: Shipped By | Invoice / Date / Order ID
    wh_name = pickup.get("name") or "KAPEE ENTERPRISE"
    wh_phone = pickup.get("phone") or ""
    wh_addr = ", ".join(p for p in [pickup.get("address1"), pickup.get("address2"), pickup.get("city"), pickup.get("state"), pickup.get("country", "India"), pickup.get("pincode")] if p) or "Surat, Gujarat, India"
    shipped_by_html = (
        f"<b>Shipped by (If undelivered, return to)</b><br/>"
        f"<b>{_esc(wh_name)}</b><br/>"
        f"Seller: {_esc(wh_name)}<br/>"
        f"{'Phone: ' + _esc(wh_phone) + '<br/>' if wh_phone else ''}"
        f"Address: {_esc(wh_addr)}"
    )
    inv_no = str(order.get("orderNumber") or order.get("id") or "").replace("KAP-", "")
    meta_html = (
        f"<b>Invoice No:</b> {_esc(inv_no)}<br/>"
        f"<b>Dt:</b> {_esc(_ist_date_only(order.get('createdAt')))}<br/>"
        f"<b>Order ID:</b> {_esc(order.get('orderNumber'))}"
    )
    r4 = Table(
        [[Paragraph(shipped_by_html, s_meta), Paragraph(meta_html, s_meta)]],
        colWidths=[page_w * 0.62, page_w * 0.38],
    )
    r4.setStyle(TableStyle([
        ("BOX", (0, 0), (-1, -1), 0.7, colors.black),
        ("LINEBEFORE", (1, 0), (1, 0), 0.7, colors.black),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("TOPPADDING", (0, 0), (-1, -1), 4),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
        ("LEFTPADDING", (0, 0), (-1, -1), 4),
        ("RIGHTPADDING", (0, 0), (-1, -1), 4),
    ]))

    # Row 5: Product Table
    item_rows = [[
        Paragraph("Product", s_th),
        Paragraph("Price", s_th_c),
        Paragraph("Total", s_th_c),
    ]]
    for it in order.get("items") or []:
        title = _esc(it.get("title", "Item"))
        variant = f" {_esc(it.get('variant'))}" if it.get("variant") else ""
        sku = it.get("variantId") or it.get("productId") or ""
        qty = int(it.get("quantity") or 1)
        is_gift = bool(it.get("isFreeGift"))
        rate = 0 if is_gift else float(it.get("price") or 0)
        line_total = rate * qty
        desc = f"{title}{variant} ({'SKU: ' + _esc(sku) + ', ' if sku else ''}Qty: {qty})"
        item_rows.append([
            Paragraph(desc, s_td),
            Paragraph("FREE" if is_gift else _num_str(rate), s_td_c),
            Paragraph("FREE" if is_gift else _num_str(line_total), s_td_c),
        ])
    item_rows.append([
        Paragraph("<b>Total</b>", s_th),
        Paragraph(f"<b>{pay_amount}</b>", s_th_c),
        Paragraph(f"<b>{pay_amount}</b>", s_th_c),
    ])

    r5 = Table(item_rows, colWidths=[page_w * 0.64, page_w * 0.18, page_w * 0.18])
    r5.setStyle(TableStyle([
        ("BOX", (0, 0), (-1, -1), 0.7, colors.black),
        ("INNERGRID", (0, 0), (-1, -1), 0.6, colors.black),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("TOPPADDING", (0, 0), (-1, -1), 3),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
        ("LEFTPADDING", (0, 0), (-1, -1), 4),
        ("RIGHTPADDING", (0, 0), (-1, -1), 4),
    ]))

    doc.build([r1, r2, r3, r4, r5])
    return buf.getvalue()
