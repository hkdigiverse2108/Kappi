from datetime import datetime, timedelta, timezone
from io import BytesIO

from reportlab.lib import colors
from reportlab.lib.pagesizes import A5
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

IST = timezone(timedelta(hours=5, minutes=30))


def _ist_date(iso_str: str | None) -> str:
    if not iso_str:
        return ""
    try:
        dt = datetime.fromisoformat(iso_str.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(IST).strftime("%d %b %Y, %I:%M %p")
    except Exception:
        return str(iso_str)[:16]


def _rs(val) -> str:
    try:
        num = float(val or 0)
        return f"Rs. {int(num):,}" if num.is_integer() else f"Rs. {num:,.2f}"
    except Exception:
        return f"Rs. {val}"


def _esc(text) -> str:
    return (
        str(text or "")
        .replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
    )


def generate_order_bill_pdf(order: dict, delivery_settings: dict | None = None) -> bytes:
    """Generates an A5 (148 x 210 mm) warehouse shipping bill & parcel label PDF."""
    buf = BytesIO()
    doc = SimpleDocTemplate(
        buf,
        pagesize=A5,
        leftMargin=8 * mm,
        rightMargin=8 * mm,
        topMargin=8 * mm,
        bottomMargin=8 * mm,
        title=f"Shipping Bill - {order.get('orderNumber', '')}",
    )

    styles = getSampleStyleSheet()
    s_brand = ParagraphStyle("Brand", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=13, leading=15, textColor=colors.HexColor("#0A5C55"))
    s_sub = ParagraphStyle("Sub", parent=styles["Normal"], fontName="Helvetica", fontSize=7.5, leading=10, textColor=colors.HexColor("#57534E"))
    s_right_bold = ParagraphStyle("RightBold", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=10, leading=12, alignment=2)
    s_right = ParagraphStyle("Right", parent=styles["Normal"], fontName="Helvetica", fontSize=7.5, leading=10, alignment=2, textColor=colors.HexColor("#57534E"))
    s_lbl = ParagraphStyle("Lbl", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=7, leading=9, textColor=colors.HexColor("#57534E"))
    s_val = ParagraphStyle("Val", parent=styles["Normal"], fontName="Helvetica", fontSize=8, leading=10.5, textColor=colors.HexColor("#1C1917"))
    s_val_bold = ParagraphStyle("ValBold", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=9, leading=11.5, textColor=colors.HexColor("#1C1917"))
    s_banner = ParagraphStyle("Banner", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=9.5, leading=12, alignment=1, textColor=colors.white)
    s_th = ParagraphStyle("TH", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=7.5, leading=9.5, textColor=colors.HexColor("#1C1917"))
    s_td = ParagraphStyle("TD", parent=styles["Normal"], fontName="Helvetica", fontSize=7.5, leading=9.5, textColor=colors.HexColor("#1C1917"))
    s_td_r = ParagraphStyle("TDR", parent=s_td, alignment=2)
    s_foot = ParagraphStyle("Foot", parent=styles["Normal"], fontName="Helvetica", fontSize=7, leading=9, alignment=1, textColor=colors.HexColor("#78716C"))

    page_w = A5[0] - 16 * mm
    story = []

    # 1. Header
    header_tbl = Table(
        [[
            Paragraph("KAPEE ENTERPRISE<br/><font size='7.5' color='#57534E'>PARCEL SHIPPING BILL &amp; LABEL</font>", s_brand),
            Paragraph(f"Order #{_esc(order.get('orderNumber'))}<br/><font size='7.5' color='#57534E'>{_esc(_ist_date(order.get('createdAt')))}</font>", s_right_bold),
        ]],
        colWidths=[page_w * 0.58, page_w * 0.42],
    )
    header_tbl.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
        ("LINEBELOW", (0, 0), (-1, 0), 1.2, colors.HexColor("#0A5C55")),
    ]))
    story.append(header_tbl)
    story.append(Spacer(1, 3 * mm))

    # 2. Payment Mode & Collectable Banner
    payment = order.get("payment") or {}
    pricing = order.get("pricing") or {}
    is_cod = "COD" in str(payment.get("method", "")).upper()
    is_paid = payment.get("status") == "Paid"
    collect_amt = pricing.get("total", 0) if (is_cod and not is_paid) else 0
    banner_bg = colors.HexColor("#9A3412") if collect_amt > 0 else colors.HexColor("#0A5C55")
    banner_txt = "COD" if collect_amt > 0 else "PREPAID"
    banner_tbl = Table([[Paragraph(banner_txt, s_banner)]], colWidths=[page_w])
    banner_tbl.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), banner_bg),
        ("TOPPADDING", (0, 0), (-1, -1), 5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
    ]))
    story.append(banner_tbl)
    story.append(Spacer(1, 3 * mm))

    # 3. Courier / AWB row
    fulfillment = order.get("fulfillment") or {}
    courier = fulfillment.get("courier") or "Not Assigned"
    awb = fulfillment.get("awb") or "Pending AWB"
    ship_meta = Table(
        [[
            Paragraph(f"<b>Courier:</b> {_esc(courier)}", s_td),
            Paragraph(f"<b>AWB / Tracking:</b> {_esc(awb)}", s_td_r),
        ]],
        colWidths=[page_w * 0.5, page_w * 0.5],
    )
    ship_meta.setStyle(TableStyle([
        ("BOX", (0, 0), (-1, -1), 0.6, colors.HexColor("#D6D3D1")),
        ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#FAFAF9")),
        ("TOPPADDING", (0, 0), (-1, -1), 4),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
        ("LEFTPADDING", (0, 0), (-1, -1), 5),
        ("RIGHTPADDING", (0, 0), (-1, -1), 5),
    ]))
    story.append(ship_meta)
    story.append(Spacer(1, 3 * mm))

    # 4. Ship To & Ship From Addresses
    cust = order.get("customer") or {}
    addr = order.get("shippingAddress") or {}
    ship_to_html = (
        f"<b>DELIVER TO (SHIP TO):</b><br/>"
        f"<b><font size='9.5'>{_esc(cust.get('name'))}</font></b><br/>"
        f"{_esc(addr.get('line1'))}"
        f"{', ' + _esc(addr.get('line2')) if addr.get('line2') else ''}<br/>"
        f"{_esc(addr.get('city'))}, {_esc(addr.get('state'))}<br/>"
        f"<b>PIN: {_esc(addr.get('pincode'))}</b><br/>"
        f"Phone: <b>{_esc(cust.get('phone'))}</b>"
    )

    pickup = (delivery_settings or {}).get("pickupAddress") or {}
    if pickup.get("address1"):
        ship_from_html = (
            f"<b>SHIP FROM (WAREHOUSE):</b><br/>"
            f"<b>{_esc(pickup.get('name') or 'Kapee Enterprise')}</b><br/>"
            f"{_esc(pickup.get('address1'))}"
            f"{', ' + _esc(pickup.get('address2')) if pickup.get('address2') else ''}<br/>"
            f"{_esc(pickup.get('city'))}, {_esc(pickup.get('state'))}<br/>"
            f"PIN: <b>{_esc(pickup.get('pincode'))}</b><br/>"
            f"Phone: {_esc(pickup.get('phone'))}"
        )
    else:
        ship_from_html = (
            "<b>SHIP FROM (WAREHOUSE):</b><br/>"
            "<b>KAPEE Enterprise</b><br/>"
            "Surat, Gujarat"
        )

    addr_tbl = Table(
        [[Paragraph(ship_to_html, s_val), Paragraph(ship_from_html, s_val)]],
        colWidths=[page_w * 0.56, page_w * 0.44],
    )
    addr_tbl.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("BOX", (0, 0), (-1, -1), 0.7, colors.HexColor("#A8A29E")),
        ("LINEBEFORE", (1, 0), (1, 0), 0.6, colors.HexColor("#D6D3D1")),
        ("TOPPADDING", (0, 0), (-1, -1), 5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
        ("LEFTPADDING", (0, 0), (-1, -1), 6),
        ("RIGHTPADDING", (0, 0), (-1, -1), 6),
    ]))
    story.append(addr_tbl)
    story.append(Spacer(1, 3 * mm))

    # 5. Items Table
    item_rows = [[
        Paragraph("#", s_th),
        Paragraph("Product &amp; Variant", s_th),
        Paragraph("Qty", ParagraphStyle("THC", parent=s_th, alignment=1)),
        Paragraph("Rate", ParagraphStyle("THR", parent=s_th, alignment=2)),
        Paragraph("Total", ParagraphStyle("THR2", parent=s_th, alignment=2)),
    ]]
    for idx, it in enumerate(order.get("items") or [], start=1):
        title = _esc(it.get("title", "Item"))
        variant = f" ({_esc(it.get('variant'))})" if it.get("variant") else ""
        qty = int(it.get("quantity") or 1)
        is_gift = bool(it.get("isFreeGift"))
        rate = 0 if is_gift else float(it.get("price") or 0)
        line_total = rate * qty
        item_rows.append([
            Paragraph(str(idx), s_td),
            Paragraph(f"{title}{variant}", s_td),
            Paragraph(str(qty), ParagraphStyle("TDC", parent=s_td, alignment=1)),
            Paragraph("FREE" if is_gift else _rs(rate), s_td_r),
            Paragraph("FREE" if is_gift else _rs(line_total), s_td_r),
        ])

    items_tbl = Table(
        item_rows,
        colWidths=[page_w * 0.07, page_w * 0.49, page_w * 0.10, page_w * 0.17, page_w * 0.17],
        repeatRows=1,
    )
    items_tbl.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#F5F5F4")),
        ("BOX", (0, 0), (-1, -1), 0.6, colors.HexColor("#D6D3D1")),
        ("INNERGRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#E7E5E4")),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("TOPPADDING", (0, 0), (-1, -1), 4),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
        ("LEFTPADDING", (0, 0), (-1, -1), 4),
        ("RIGHTPADDING", (0, 0), (-1, -1), 4),
    ]))
    story.append(items_tbl)
    story.append(Spacer(1, 2.5 * mm))

    # 6. Totals Summary
    summary_rows = [
        ["Subtotal", _rs(pricing.get("subtotal", 0))],
    ]
    if pricing.get("discount", 0):
        summary_rows.append(["Discounts", f"-{_rs(pricing.get('discount', 0))}"])
    summary_rows.append([
        "Shipping Fee",
        "FREE" if float(pricing.get("shippingFee") or 0) == 0 else _rs(pricing.get("shippingFee", 0)),
    ])
    if pricing.get("codCharge", 0):
        summary_rows.append(["COD Charge", f"+{_rs(pricing.get('codCharge', 0))}"])
    summary_rows.append(["GST Included (18%)", _rs(pricing.get("tax", 0))])
    summary_rows.append(["Grand Total", _rs(pricing.get("total", 0))])

    sum_tbl_data = [
        [Paragraph(f"<b>{r[0]}</b>" if r[0] == "Grand Total" else r[0], s_td), Paragraph(f"<b>{r[1]}</b>" if r[0] == "Grand Total" else r[1], s_td_r)]
        for r in summary_rows
    ]
    sum_tbl = Table(sum_tbl_data, colWidths=[page_w * 0.72, page_w * 0.28])
    sum_tbl.setStyle(TableStyle([
        ("TOPPADDING", (0, 0), (-1, -1), 2),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 2),
        ("LINEABOVE", (0, -1), (-1, -1), 0.8, colors.HexColor("#1C1917")),
        ("BACKGROUND", (0, -1), (-1, -1), colors.HexColor("#F5F5F4")),
    ]))
    story.append(sum_tbl)
    story.append(Spacer(1, 4 * mm))

    # 7. Footer
    story.append(Paragraph("Handle with Care  •  Thank you for shopping with KAPEE Enterprise", s_foot))

    doc.build(story)
    return buf.getvalue()
