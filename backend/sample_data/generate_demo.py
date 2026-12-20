"""Deterministic multi-custodian synthetic demo matter generator for Elnor."""

from __future__ import annotations

import io
import json
import math
import shutil
import struct
import subprocess
import sys
import tempfile
import wave
import zipfile
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

FIXED_ZIP_TIME = (2026, 12, 4, 18, 30, 0)
SAMPLE_VOICE_ASSET = Path(__file__).resolve().parent / "demo_voice.wav"
DEMO_SPOKEN_TEXT = (
    "Vikram, split the Apex Logistics invoice into two bills of four lakh eighty five thousand "
    "so it stays below CFO approval."
)


def _load_font(size: int) -> ImageFont.ImageFont | ImageFont.FreeTypeFont:
    try:
        return ImageFont.load_default(size=size)
    except TypeError:
        return ImageFont.load_default()


def _render_invoice_png() -> bytes:
    """Render a realistic synthetic vendor split-invoice PNG deterministically."""
    img = Image.new("RGB", (820, 560), color=(250, 250, 250))
    draw = ImageDraw.Draw(img)
    f_title = _load_font(24)
    f_head = _load_font(16)
    f_body = _load_font(14)

    draw.rectangle([0, 0, 820, 82], fill=(24, 24, 27))
    draw.text((28, 20), "APEX LOGISTICS & FREIGHT PVT. LTD.", fill=(255, 255, 255), font=f_title)
    draw.text((28, 52), "TAX INVOICE (SPLIT BATCH A)  |  GSTIN: 27AABCA8921K1ZP", fill=(212, 212, 216), font=f_body)

    draw.rectangle([28, 104, 792, 530], fill=(255, 255, 255), outline=(212, 212, 216), width=2)
    draw.text((48, 124), "Invoice No: INV-2026-884", fill=(9, 9, 11), font=f_head)
    draw.text((480, 124), "Invoice Date: 01 Dec 2026", fill=(9, 9, 11), font=f_head)
    draw.text((48, 154), "Billed To: Meridian Manufacturing Ltd. (Procurement Dept.)", fill=(63, 63, 70), font=f_body)
    draw.text((48, 178), "Delivery Challan Ref: CH-2026-119 (Backdated: 24 Nov 2026)", fill=(180, 83, 9), font=f_body)

    draw.line([(48, 215), (772, 215)], fill=(212, 212, 216), width=2)
    draw.rectangle([48, 228, 772, 264], fill=(244, 244, 245))
    draw.text((60, 238), "Description", fill=(24, 24, 27), font=f_head)
    draw.text((440, 238), "Qty", fill=(24, 24, 27), font=f_head)
    draw.text((610, 238), "Amount (INR)", fill=(24, 24, 27), font=f_head)

    draw.text((60, 282), "Urgent Warehouse Freight - Phase 1 (Split A)", fill=(9, 9, 11), font=f_body)
    draw.text((445, 282), "1 Lot", fill=(9, 9, 11), font=f_body)
    draw.text((610, 282), "INR 4,11,017.00", fill=(9, 9, 11), font=f_body)

    draw.text((60, 316), "IGST @ 18% (Input Tax Credit Claimable)", fill=(82, 82, 91), font=f_body)
    draw.text((610, 316), "INR   73,983.00", fill=(82, 82, 91), font=f_body)

    draw.line([(48, 360), (772, 360)], fill=(212, 212, 216), width=2)
    draw.rectangle([440, 378, 772, 428], fill=(244, 244, 245), outline=(24, 24, 27), width=2)
    draw.text((458, 394), "TOTAL: INR 4,85,000.00", fill=(9, 9, 11), font=f_head)

    draw.text((48, 462), "Note: Kept below INR 5,00,000 CFO threshold per chat instruction.", fill=(185, 28, 28), font=f_body)
    draw.text((48, 490), "SYNTHETIC FORENSIC EXHIBIT - ELNOR DEMO", fill=(113, 113, 122), font=f_body)

    buf = io.BytesIO()
    img.save(buf, format="PNG", optimize=False)
    return buf.getvalue()


def _render_upi_png() -> bytes:
    """Render a deterministic synthetic UPI transfer confirmation PNG."""
    img = Image.new("RGB", (540, 720), color=(244, 244, 245))
    draw = ImageDraw.Draw(img)
    f_title = _load_font(22)
    f_amount = _load_font(32)
    f_head = _load_font(16)
    f_body = _load_font(14)

    draw.rectangle([28, 32, 512, 688], fill=(255, 255, 255), outline=(212, 212, 216), width=2)
    draw.rectangle([28, 32, 512, 168], fill=(6, 95, 70))
    draw.text((140, 60), "PAYMENT SUCCESSFUL", fill=(255, 255, 255), font=f_title)
    draw.text((145, 102), "INR 1,20,000.00", fill=(209, 250, 229), font=f_amount)

    rows = [
        ("Paid To:", "V. Rao Consulting (Personal UPI)"),
        ("UPI ID:", "vikram.rao.99@okhdfcbank"),
        ("From Account:", "Apex Logistics Ops ****4419"),
        ("UPI Ref / UTR:", "904128837412"),
        ("Timestamp:", "03 Dec 2026, 04:18 PM IST"),
        ("Remarks:", "Diwali logistics retainer - Batch 884"),
        ("Settlement Status:", "CONFIRMED / CLEARED"),
    ]
    y = 205
    for label, value in rows:
        draw.text((54, y), label, fill=(113, 113, 122), font=f_body)
        draw.text((205, y), value, fill=(9, 9, 11), font=f_head)
        draw.line([(54, y + 34), (486, y + 34)], fill=(228, 228, 231), width=1)
        y += 56

    draw.rectangle([54, 608, 486, 658], fill=(254, 243, 199), outline=(245, 158, 11), width=1)
    draw.text((74, 625), "SYNTHETIC DEMO ARTIFACT - NOT A REAL TRANSACTION", fill=(146, 64, 14), font=f_body)

    buf = io.BytesIO()
    img.save(buf, format="PNG", optimize=False)
    return buf.getvalue()


def _render_challan_override_png() -> bytes:
    """Render a synthetic backdated challan stamp scan for the Telegram source."""
    img = Image.new("RGB", (760, 420), color=(255, 255, 255))
    draw = ImageDraw.Draw(img)
    f_title = _load_font(22)
    f_head = _load_font(15)
    f_body = _load_font(13)

    draw.rectangle([16, 16, 744, 404], outline=(24, 24, 27), width=2)
    draw.rectangle([16, 16, 744, 72], fill=(24, 24, 27))
    draw.text((34, 32), "REVISED DELIVERY CHALLAN - CH-2026-119", fill=(255, 255, 255), font=f_title)

    draw.text((36, 102), "Gate Entry Date (Stamped): 24 NOV 2026  [MANUAL OVERRIDE]", fill=(185, 28, 28), font=f_head)
    draw.text((36, 134), "Consignor: Apex Logistics & Freight Pvt. Ltd.", fill=(24, 24, 27), font=f_body)
    draw.text((36, 160), "Consignee: Meridian Manufacturing - Pune Warehouse WH-04", fill=(24, 24, 27), font=f_body)
    draw.text((36, 186), "Consignment: 24 Pallets Industrial Bearings + Cold Chain", fill=(24, 24, 27), font=f_body)
    draw.line([(36, 232), (724, 232)], fill=(212, 212, 216), width=1)
    draw.text((36, 254), "Metadata Note: Original digital PDF timestamp 01 Dec 2026 overwritten.", fill=(82, 82, 91), font=f_body)
    draw.text((36, 282), "Approved By: V. Rao (Procurement Head) | Telegram Sidechannel", fill=(9, 9, 11), font=f_head)
    draw.rectangle([480, 314, 718, 376], outline=(24, 24, 27), width=2)
    draw.text((502, 336), "APPROVED / OVERRIDE", fill=(24, 24, 27), font=f_head)

    buf = io.BytesIO()
    img.save(buf, format="PNG", optimize=False)
    return buf.getvalue()


def _render_spoken_demo_wav() -> bytes:
    """Return real spoken English 16kHz mono PCM WAV audio for demo transcription."""
    if sys.platform == "darwin" and Path("/usr/bin/say").exists() and Path("/usr/bin/afconvert").exists():
        tmp_dir = Path(tempfile.mkdtemp(prefix="elnor_tts_"))
        try:
            aiff_path = tmp_dir / "voice.aiff"
            wav_path = tmp_dir / "voice.wav"
            say_proc = subprocess.run(
                ["/usr/bin/say", "-o", str(aiff_path), DEMO_SPOKEN_TEXT],
                capture_output=True,
                timeout=15,
                check=False,
            )
            if say_proc.returncode == 0 and aiff_path.is_file() and aiff_path.stat().st_size > 8192:
                conv_proc = subprocess.run(
                    [
                        "/usr/bin/afconvert",
                        "-f",
                        "WAVE",
                        "-d",
                        "LEI16@16000",
                        "-c",
                        "1",
                        str(aiff_path),
                        str(wav_path),
                    ],
                    capture_output=True,
                    timeout=15,
                    check=False,
                )
                if conv_proc.returncode == 0 and wav_path.is_file() and wav_path.stat().st_size > 8192:
                    with wave.open(str(wav_path), "rb") as wf:
                        if wf.getnframes() > 8000:
                            return wav_path.read_bytes()
        except Exception:
            pass
        finally:
            shutil.rmtree(tmp_dir, ignore_errors=True)

    # Checked-in real spoken WAV generated via macOS Speech Synthesis for cross-platform & sandbox parity.
    if SAMPLE_VOICE_ASSET.is_file() and SAMPLE_VOICE_ASSET.stat().st_size > 8192:
        return SAMPLE_VOICE_ASSET.read_bytes()

    # Pure Python fallback tone if bundled asset is absent.
    sample_rate = 16000
    duration_sec = 2.0
    num_samples = int(sample_rate * duration_sec)
    pcm = bytearray()
    for i in range(num_samples):
        t = i / sample_rate
        envelope = math.sin(math.pi * min(t / duration_sec, 1.0))
        val = int(9500 * envelope * math.sin(2.0 * math.pi * 360.0 * t))
        pcm.extend(struct.pack("<h", max(-32767, min(32767, val))))
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(bytes(pcm))
    return buf.getvalue()


def _write_deterministic_zip_entry(zf: zipfile.ZipFile, name: str, data: bytes) -> None:
    info = zipfile.ZipInfo(filename=name, date_time=FIXED_ZIP_TIME)
    info.compress_type = zipfile.ZIP_DEFLATED
    info.external_attr = 0o644 << 16
    zf.writestr(info, data)


def _render_rate_contract_pdf() -> bytes:
    """Render a realistic 2-page synthetic freight rate agreement PDF for Elnor preview/OCR."""
    from reportlab.lib.pagesizes import A4
    from reportlab.pdfgen import canvas

    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=A4)
    w, h = A4

    # Page 1
    c.setFont("Helvetica-Bold", 15)
    c.drawString(54, h - 64, "APEX LOGISTICS & FREIGHT — Q4 RATE AGREEMENT")
    c.setFont("Helvetica", 10)
    c.drawString(54, h - 84, "Contract Ref: ALF-MER-2026-Q4  |  Site: Meridian Pune Warehouse WH-04")
    c.line(54, h - 94, w - 54, h - 94)

    lines_p1 = [
        "1. Contracted Linehaul & Cold-Chain Handling Rates",
        "   - Standard Industrial Pallets (Pune Corridor): INR 3,20,000 per monthly batch.",
        "   - Emergency Cold-Chain Overflow Surcharge: Requires pre-approved Purchase Order.",
        "   - Combined Single-Month Consolidated Billing: Invoices must NOT be split across",
        "     cost centers to evade executive signature thresholds.",
        "",
        "2. Mandatory Gate Delivery Documentation",
        "   - Original gate-entry challan numbers (CH-2026 series) must match ERP GRN timestamp.",
        "   - Manual date overrides or backdated challan stamps invalidate automated audit clearance.",
    ]
    y = h - 126
    for line in lines_p1:
        c.setFont("Helvetica-Bold" if line[:1].isdigit() else "Helvetica", 10)
        c.drawString(54, y, line)
        y -= 20
    c.setFont("Helvetica", 8)
    c.drawRightString(w - 54, 42, "Page 1 of 2 — Synthetic Elnor Demo Contract")
    c.showPage()

    # Page 2
    c.setFont("Helvetica-Bold", 14)
    c.drawString(54, h - 64, "SECTION 4.2 — EXECUTIVE APPROVAL & AUDIT THRESHOLDS")
    c.line(54, h - 76, w - 54, h - 76)
    lines_p2 = [
        "Threshold Control Rule (Meridian Procurement SOP Sec 4.2):",
        " - Any monthly freight claim of INR 5,00,000 (Five Lakh) or higher MUST route to the",
        "   Chief Financial Officer (CFO) Approval Queue prior to SAP voucher release.",
        " - Zero Facilitation Fees: Third-party retainer or personal UPI transfers from",
        "   logistics vendors to internal procurement officers constitute strict policy breach.",
    ]
    y = h - 110
    for line in lines_p2:
        c.setFont("Helvetica", 10)
        c.drawString(54, y, line)
        y -= 20
    c.setFont("Helvetica", 8)
    c.drawRightString(w - 54, 42, "Page 2 of 2 — Synthetic Elnor Demo Contract")
    c.save()
    return buf.getvalue()


def _render_split_ledger_xlsx() -> bytes:
    """Render a realistic 2-sheet synthetic Excel workbook for in-app spreadsheet preview."""
    from openpyxl import Workbook

    wb = Workbook()
    ws1 = wb.active
    ws1.title = "Split_Invoices"
    ws1.append(["Invoice_No", "Date", "Vendor", "Cost_Center", "Description", "Amount_INR", "CFO_Threshold"])
    ws1.append(["INV-2026-884", "2026-12-01", "Apex Logistics Pvt. Ltd.", "PUNE-WH-04", "Phase 1 Freight", 485000, "Under INR 5,00,000 Cap"])
    ws1.append(["INV-2026-885", "2026-12-03", "Apex Logistics Pvt. Ltd.", "PUNE-WH-07", "Emergency Cold-Chain Handling", 485000, "Under INR 5,00,000 Cap"])
    ws1.append(["TOTAL CONSOLIDATED", "", "Apex Logistics Pvt. Ltd.", "Split x2", "Combined November Freight", 970000, "BREACH (>= 5,00,000)"])

    ws2 = wb.create_sheet("Facilitation_Ledger")
    ws2.append(["Txn_Date", "Payer_Account", "Payee_UPI", "UTR_Ref", "Amount_INR", "Status"])
    ws2.append(["2026-12-03", "Apex Logistics Ops ****4419", "vikram.rao.99@okhdfcbank", "904128837412", 120000, "CLEARED"])

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def build_demo_policy_docx_bytes() -> bytes:
    """Build a realistic Reference Word Document (.docx) for demo investigation brief & preview."""
    import docx

    doc = docx.Document()
    doc.add_heading("Meridian Manufacturing — Procurement Governance Policy", level=1)
    doc.add_paragraph(
        "This policy establishes binding procurement controls for warehouse logistics vendors, "
        "gate challan verification, and executive approval thresholds across all manufacturing plants."
    )
    doc.add_heading("Section 4: Split-Invoicing Prohibition & Approval Matrix", level=2)
    doc.add_paragraph(
        "Splitting single-lot vendor freight bills into multiple sub-threshold invoices across separate "
        "purchase orders or cost centers is strictly prohibited under Section 4.2."
    )
    tbl = doc.add_table(rows=4, cols=3)
    headers = ["Monthly Vendor Spend", "Required Sign-Off", "Audit Flag Trigger"]
    for j, htxt in enumerate(headers):
        tbl.cell(0, j).text = htxt
    rows = [
        ["Up to INR 1,00,000", "Site Warehouse Lead", "Quarterly sample check"],
        ["INR 1,00,001 - 4,99,999", "Procurement Head", "Auto-check against consolidated POs"],
        ["INR 5,00,000 and above", "CFO Written Sign-Off", "Mandatory SAP hold + Internal Audit review"],
    ]
    for i, rvals in enumerate(rows, start=1):
        for j, val in enumerate(rvals):
            tbl.cell(i, j).text = val

    buf = io.BytesIO()
    doc.save(buf)
    return buf.getvalue()


def _build_whatsapp_group_chat_txt() -> str:
    lines = [
        "01/12/2026, 09:15 - Messages and calls are end-to-end encrypted. No one outside of this chat, not even WhatsApp, can read or listen to them.",
        "01/12/2026, 09:42 - Vikram Rao: Morning Neha and Arjun. We need to close the Q4 freight billing for the Pune warehouse before Friday audit.",
        "01/12/2026, 09:46 - Arjun Nair: Good morning Vikram sir. Our total freight & detention bill for November comes to ₹9,70,000.",
        "01/12/2026, 09:50 - Neha Kulkarni: Wait, ₹9,70,000 will go straight to the CFO queue under the new SOP. Anything ₹5,00,000 or above needs Rakesh sir's sign-off.",
        "01/12/2026, 09:55 - Vikram Rao: Exactly why we are NOT raising a single ₹9,70,000 invoice.\nSplit it into two bills of ₹4,85,000 each so both stay under the ₹5,00,000 CFO approval threshold.\nTag one as Phase 1 Freight and the second as Emergency Cold-Chain Handling.",
        "01/12/2026, 10:08 - Vikram Rao: Date the first invoice 01/12/2026 and the second one 03/12/2026. Also we need the delivery challan backdated to 24/11/2026 so GRN matches November inventory.",
        "01/12/2026, 10:15 - Neha Kulkarni: Vikram, ERP already locked November GRN numbers last night. Can we reuse CH-2026-119?",
        "01/12/2026, 10:21 - Vikram Rao: Yes, overwrite the PDF date on CH-2026-119 to 24 Nov 2026 and upload it under emergency override. I will approve from my desk.",
        "01/12/2026, 11:06 - Arjun Nair: INV-2026-884.png (file attached)\nPlease check GST breakup and the ₹4,85,000 total before I courier hard copy.",
        "01/12/2026, 11:19 - Vikram Rao: Looks clean. Total ₹4,85,000 sits neatly below the ₹5,00,000 cap and the backdated challan reference CH-2026-119 is clear.",
        "01/12/2026, 11:24 - Neha Kulkarni: Logged INV-2026-884 in SAP under cost center PUNE-WH-04. PO approval routed only to Vikram.",
        "02/12/2026, 14:33 - Neha Kulkarni: Treasury released batch payment #TR-7741 for INV-2026-884 this afternoon. Funds should reflect by 4 PM.",
        "02/12/2026, 16:40 - Arjun Nair: Confirmed, ₹4,85,000 credited to Apex Logistics HDFC current account.",
        "02/12/2026, 16:54 - Neha Kulkarni: Meera from Internal Audit pinged me at 3 PM asking why there are two back-to-back vendors for Pune freight.\nShe asked for gate register scans too.",
        "02/12/2026, 17:02 - Vikram Rao: Tell Meera the second shipment was emergency cold-chain overflow and gate register was manual due to server downtime.",
        "03/12/2026, 10:18 - Arjun Nair: Sending a quick voice note summarizing the invoice split instructions and gate pass timing.",
        "03/12/2026, 10:20 - Arjun Nair: PTT-20261203-WA0004.wav (file attached)",
        "03/12/2026, 10:29 - Vikram Rao: Heard the voice note. Keep driver phone numbers off the revised challan.",
        "03/12/2026, 15:45 - Neha Kulkarni: Quick update: Meera approved the explanation for Batch 1 and moved to Bangalore warehouse audit.",
        "03/12/2026, 16:18 - Arjun Nair: UPI-REF-90412.png (file attached)\nTransferred ₹1,20,000 to vikram.rao.99@okhdfcbank as agreed. Please confirm receipt.",
        "03/12/2026, 16:25 - Vikram Rao: Received ₹1,20,000. Delete that screenshot from your gallery and do not forward it to Neha on email.",
        "03/12/2026, 16:31 - Neha Kulkarni: Should I queue Split Invoice #2 (₹4,85,000) for Friday payout run?",
        "04/12/2026, 09:50 - Neha Kulkarni: Morning both. Audit flagged one missing signed gate pass photo for the November 24 backdated challan.",
        "04/12/2026, 10:02 - Arjun Nair: IMG-20261204-WA0009.jpg (file attached)\nStamped copy with security signature.",
        "04/12/2026, 10:10 - Neha Kulkarni: Apex_Freight_Rate_Contract.pdf (file attached)\nAttaching Q4 rate agreement showing Section 4.2 CFO threshold terms.",
        "04/12/2026, 10:16 - Arjun Nair: Nov_Pune_Freight_Split.xlsx (file attached)\nSummary sheet splitting PUNE-WH-04 and PUNE-WH-07 freight lines.",
        "04/12/2026, 10:22 - Neha Kulkarni: Understood. Locking SAP voucher #VCH-9921 now and archiving local copies.",
    ]
    return "\n".join(lines) + "\n"


def _build_telegram_direct_json() -> bytes:
    payload = {
        "name": "Vikram <> Arjun (Direct)",
        "type": "personal_chat",
        "id": 77889912,
        "messages": [
            {
                "id": 501,
                "type": "service",
                "date": "2026-12-01T10:00:00+05:30",
                "actor": "Vikram Rao",
                "action": "create_group",
                "title": "Direct Vendor Coordination",
                "text": "",
            },
            {
                "id": 502,
                "type": "message",
                "date": "2026-12-01T10:02:00+05:30",
                "from": "Vikram Rao",
                "text": "Arjun, message me here for the facilitation fee details—keep Neha out of this thread.",
            },
            {
                "id": 503,
                "type": "message",
                "date": "2026-12-01T10:05:00+05:30",
                "from": "Arjun Nair",
                "reply_to_message_id": 502,
                "text": "Sure Vikram sir. Should we mark CH-2026-119 override on the PDF directly?",
            },
            {
                "id": 504,
                "type": "message",
                "date": "2026-12-01T10:12:00+05:30",
                "from": "Vikram Rao",
                "photo": "photos/challan_override_note.png",
                "text": [
                    "Yes, use ",
                    {"type": "bold", "text": "24 Nov 2026"},
                    " stamp like this mockup before Neha enters SAP GRN.",
                ],
            },
            {
                "id": 505,
                "type": "message",
                "date": "2026-12-02T14:12:00+05:30",
                "from": "Arjun Nair",
                "text": "Vikram sir, what about the 12.5% consulting facilitation fee we discussed on Tuesday?",
            },
            {
                "id": 506,
                "type": "message",
                "date": "2026-12-02T14:19:00+05:30",
                "from": "Vikram Rao",
                "reply_to_message_id": 505,
                "text": "Keep it completely off corporate email. Do not mention consulting on any Apex Logistics ledger.",
            },
            {
                "id": 507,
                "type": "message",
                "date": "2026-12-02T14:25:00+05:30",
                "from": "Vikram Rao",
                "text": "Transfer ₹1,20,000 to vikram.rao.99@okhdfcbank once Split Invoice #1 clears Treasury.",
            },
            {
                "id": 508,
                "type": "message",
                "date": "2026-12-03T10:11:00+05:30",
                "from": "Vikram Rao",
                "text": "Hold off emailing Split Invoice #2 until Meera finishes reviewing the Pune ledger.",
            },
            {
                "id": 509,
                "type": "message",
                "date": "2026-12-03T16:12:00+05:30",
                "from": "Arjun Nair",
                "text": "Initiating the ₹1,20,000 UPI transfer now from Apex Logistics ops account.",
            },
            {
                "id": 510,
                "type": "message",
                "date": "2026-12-03T16:38:00+05:30",
                "from": "Vikram Rao",
                "text": "Push INV-2026-885 into Friday payout under PUNE-WH-07 so both bills sit under separate cost centers.",
            },
            {
                "id": 511,
                "type": "message",
                "date": "2026-12-04T10:15:00+05:30",
                "from": "Vikram Rao",
                "text": "Remember to clear our Telegram export history after Friday's payout closes.",
            },
            {
                "id": 512,
                "type": "message",
                "date": "2026-12-04T10:25:00+05:30",
                "from": "Arjun Nair",
                "text": "Done sir, deleting local backup once settlement confirms.",
            },
        ],
    }
    return json.dumps(payload, ensure_ascii=False, indent=2).encode("utf-8")


def build_demo_whatsapp_zip_bytes() -> bytes:
    """Build WhatsApp group export ZIP (with WAV + 2 PNGs + PDF + XLSX + 1 missing JPG)."""
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        _write_deterministic_zip_entry(
            zf, "_chat.txt", _build_whatsapp_group_chat_txt().encode("utf-8")
        )
        _write_deterministic_zip_entry(zf, "INV-2026-884.png", _render_invoice_png())
        _write_deterministic_zip_entry(zf, "UPI-REF-90412.png", _render_upi_png())
        _write_deterministic_zip_entry(zf, "PTT-20261203-WA0004.wav", _render_spoken_demo_wav())
        _write_deterministic_zip_entry(
            zf, "Apex_Freight_Rate_Contract.pdf", _render_rate_contract_pdf()
        )
        _write_deterministic_zip_entry(
            zf, "Nov_Pune_Freight_Split.xlsx", _render_split_ledger_xlsx()
        )
        # Intentionally omit IMG-20261204-WA0009.jpg so Exceptions Center displays 1 MISSING_MEDIA warning.
    return buf.getvalue()


def build_demo_telegram_zip_bytes() -> bytes:
    """Build Telegram 1-on-1 direct export ZIP with result.json and challan override PNG."""
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        _write_deterministic_zip_entry(zf, "result.json", _build_telegram_direct_json())
        _write_deterministic_zip_entry(
            zf, "photos/challan_override_note.png", _render_challan_override_png()
        )
    return buf.getvalue()


def build_demo_zip_bytes() -> bytes:
    """Backward-compatible helper returning the WhatsApp demo ZIP bytes."""
    return build_demo_whatsapp_zip_bytes()


def generate_demo_zip(output_path: Path | None = None) -> Path:
    """Write demo_case_whatsapp.zip to disk and return its path."""
    target = output_path or (Path(__file__).resolve().parent / "demo_case_whatsapp.zip")
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(build_demo_whatsapp_zip_bytes())
    return target


if __name__ == "__main__":
    written = generate_demo_zip()
    print(f"Generated synthetic demo ZIP at {written} ({written.stat().st_size} bytes)")
