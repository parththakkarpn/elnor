"""Bates-stamped Court-Ready PDF Exhibit generator for Elnor."""

from __future__ import annotations

import io
import os
from datetime import datetime
from pathlib import Path
from typing import Any
from xml.sax.saxutils import escape

from PIL import Image as PILImage
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas
from reportlab.platypus import (
    Image,
    KeepTogether,
    PageBreak,
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)

from models import CaseSummary

IMAGE_EXTENSIONS = {".png", ".jpg", ".jpeg", ".webp", ".gif"}

ZINC_950 = colors.HexColor("#09090b")
ZINC_900 = colors.HexColor("#18181b")
ZINC_700 = colors.HexColor("#3f3f46")
ZINC_500 = colors.HexColor("#71717a")
ZINC_300 = colors.HexColor("#d4d4d8")
ZINC_200 = colors.HexColor("#e4e4e7")
ZINC_100 = colors.HexColor("#f4f4f5")
ZINC_50 = colors.HexColor("#fafafa")
AMBER_BG = colors.HexColor("#fffbeb")
AMBER_BORDER = colors.HexColor("#f59e0b")
AMBER_TEXT = colors.HexColor("#92400e")

_FONTS_REGISTERED = False
_FONT_REGULAR = "Helvetica"
_FONT_BOLD = "Helvetica-Bold"
_FONT_ITALIC = "Helvetica-Oblique"
_FONT_MONO = "Courier"
_SUPPORTS_RUPEE = False


def _try_register_ttf(font_name: str, path: str) -> tuple[bool, bool]:
    if not os.path.isfile(path):
        return False, False
    try:
        tt = TTFont(font_name, path)
        pdfmetrics.registerFont(tt)
        return True, (0x20B9 in tt.face.charToGlyph)
    except Exception:
        return False, False


def _ensure_fonts() -> None:
    global _FONTS_REGISTERED, _FONT_REGULAR, _FONT_BOLD, _FONT_ITALIC, _FONT_MONO, _SUPPORTS_RUPEE
    if _FONTS_REGISTERED:
        return

    sans_candidates = [
        (
            "/System/Library/Fonts/SFNS.ttf",
            "/System/Library/Fonts/SFNS.ttf",
            "/System/Library/Fonts/SFNSItalic.ttf",
            "/System/Library/Fonts/SFNSMono.ttf",
        ),
        (
            "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
            "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
            "/usr/share/fonts/truetype/dejavu/DejaVuSans-Oblique.ttf",
            "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf",
        ),
        (
            "C:\\Windows\\Fonts\\segoeui.ttf",
            "C:\\Windows\\Fonts\\segoeuib.ttf",
            "C:\\Windows\\Fonts\\segoeuii.ttf",
            "C:\\Windows\\Fonts\\consola.ttf",
        ),
    ]

    for reg, bold, ital, mono in sans_candidates:
        ok_reg, has_rupee = _try_register_ttf("ElnorSans", reg)
        if ok_reg:
            _FONT_REGULAR = "ElnorSans"
            _SUPPORTS_RUPEE = has_rupee
            ok_bold, _ = _try_register_ttf("ElnorSansBold", bold)
            _FONT_BOLD = "ElnorSansBold" if ok_bold else "ElnorSans"
            ok_ital, _ = _try_register_ttf("ElnorSansItalic", ital)
            _FONT_ITALIC = "ElnorSansItalic" if ok_ital else "ElnorSans"
            ok_mono, _ = _try_register_ttf("ElnorMono", mono)
            if ok_mono:
                _FONT_MONO = "ElnorMono"
            break

    _FONTS_REGISTERED = True


def _safe_text(text: str) -> str:
    cleaned = text.replace("\r\n", "\n").replace("\r", "\n")
    if not _SUPPORTS_RUPEE:
        cleaned = cleaned.replace("₹", "INR ")
    return escape(cleaned).replace("\n", "<br/>")


def _format_human_date(iso_str: str) -> str:
    date_part = iso_str[:10]
    try:
        dt = datetime.strptime(date_part, "%Y-%m-%d")
        return dt.strftime("%A, %d %b %Y")
    except ValueError:
        return date_part


def _format_human_time(iso_str: str) -> str:
    try:
        dt = datetime.fromisoformat(iso_str.replace("Z", "+00:00"))
        return dt.strftime("%I:%M %p")
    except ValueError:
        if "T" in iso_str:
            return iso_str.split("T", 1)[1][:8]
        return iso_str


def _format_human_datetime_12h(iso_str: str) -> str:
    try:
        dt = datetime.fromisoformat(iso_str.replace("Z", "+00:00"))
        return dt.strftime("%b %d, %Y · %I:%M %p")
    except ValueError:
        return iso_str[:19].replace("T", " ")


def _format_size(size_bytes: int | None) -> str:
    if size_bytes is None:
        return "—"
    if size_bytes < 1024:
        return f"{size_bytes} B"
    if size_bytes < 1024 * 1024:
        return f"{size_bytes / 1024:.1f} KB"
    return f"{size_bytes / (1024 * 1024):.2f} MB"


class _BatesNumberedCanvas(canvas.Canvas):
    def __init__(self, *args: Any, case_title: str, bates_prefix: str, **kwargs: Any) -> None:
        super().__init__(*args, **kwargs)
        self._saved_page_states: list[dict[str, Any]] = []
        self._case_title = case_title
        self._bates_prefix = bates_prefix

    def showPage(self) -> None:
        self._saved_page_states.append(dict(self.__dict__))
        self._startPage()

    def save(self) -> None:
        total_pages = len(self._saved_page_states)
        for state in self._saved_page_states:
            self.__dict__.update(state)
            self._draw_chrome(total_pages)
            super().showPage()
        super().save()

    def _draw_chrome(self, total_pages: int) -> None:
        page_num = self._pageNumber
        width, height = A4
        margin = 48.0

        self.saveState()

        if page_num > 1:
            self.setFont(_FONT_REGULAR, 8)
            self.setFillColor(ZINC_500)
            header_text = f"{self._case_title} — Forensic Messaging Exhibit"
            if not _SUPPORTS_RUPEE:
                header_text = header_text.replace("₹", "INR ")
            self.drawString(margin, height - 34, header_text[:92])
            self.drawRightString(width - margin, height - 34, "Elnor Forensic Export")
            self.setStrokeColor(ZINC_200)
            self.setLineWidth(0.5)
            self.line(margin, height - 40, width - margin, height - 40)

        self.setStrokeColor(ZINC_200)
        self.setLineWidth(0.5)
        self.line(margin, 40, width - margin, 40)

        self.setFont(_FONT_REGULAR, 8.5)
        self.setFillColor(ZINC_500)
        self.drawString(margin, 26, f"Page {page_num} of {total_pages}")

        bates_stamp = f"{self._bates_prefix}{page_num:05d}"
        self.setFont(_FONT_MONO, 9.5)
        self.setFillColor(ZINC_950)
        self.drawRightString(width - margin, 26, bates_stamp)

        self.restoreState()


def build_pdf_exhibit(
    case: CaseSummary,
    messages: list[dict[str, Any]],
    files: list[dict[str, Any]],
    exceptions: list[dict[str, Any]],
    bates_prefix: str = "ELN01-",
    case_name_override: str | None = None,
    matter_number_override: str | None = None,
    examiner_override: str | None = None,
    include_notes: bool = True,
    include_tags: bool = True,
    include_ai_appendix: bool = False,
    include_audit_log: bool = False,
    ai_findings: list[dict[str, Any]] | None = None,
    ai_summary: dict[str, Any] | None = None,
    audit_logs: list[dict[str, Any]] | None = None,
) -> bytes:
    """Generate a monochrome Bates-stamped Elnor PDF exhibit with OCR, transcripts, and appendices."""
    _ensure_fonts()

    display_case_name = (case_name_override or case.name).strip() or case.name
    display_matter = (
        matter_number_override if matter_number_override is not None else case.matter_number
    ).strip() or "—"
    display_examiner = (examiner_override or case.examiner or "Forensic Examiner").strip()
    clean_bates = (bates_prefix or "ELN01-").strip()

    buf = io.BytesIO()
    page_w, _ = A4
    margin = 48.0
    usable_w = page_w - 2 * margin

    doc = SimpleDocTemplate(
        buf,
        pagesize=A4,
        leftMargin=margin,
        rightMargin=margin,
        topMargin=54.0,
        bottomMargin=52.0,
        title=f"{display_case_name} — Elnor Forensic Exhibit",
        author=display_examiner,
    )

    s_banner_title = ParagraphStyle(
        "BannerTitle", fontName=_FONT_BOLD, fontSize=16, leading=20, textColor=colors.white
    )
    s_banner_sub = ParagraphStyle(
        "BannerSub", fontName=_FONT_REGULAR, fontSize=9.2, leading=13, textColor=ZINC_300
    )
    s_h2 = ParagraphStyle(
        "H2", fontName=_FONT_BOLD, fontSize=11, leading=15, textColor=ZINC_950, spaceBefore=8, spaceAfter=5
    )
    s_meta_k = ParagraphStyle(
        "MetaK", fontName=_FONT_BOLD, fontSize=8.3, leading=11, textColor=ZINC_500
    )
    s_meta_v = ParagraphStyle(
        "MetaV", fontName=_FONT_REGULAR, fontSize=8.3, leading=11.5, textColor=ZINC_950
    )
    s_meta_mono = ParagraphStyle(
        "MetaMono", fontName=_FONT_MONO, fontSize=7.0, leading=10.0, textColor=ZINC_950
    )
    s_body = ParagraphStyle(
        "Body", fontName=_FONT_REGULAR, fontSize=9, leading=13, textColor=ZINC_950
    )
    s_sender = ParagraphStyle(
        "Sender", fontName=_FONT_BOLD, fontSize=8.8, leading=12, textColor=ZINC_950
    )
    s_ts = ParagraphStyle(
        "Ts", fontName=_FONT_MONO, fontSize=7.4, leading=10, textColor=ZINC_500
    )
    s_date_pill = ParagraphStyle(
        "DatePill", fontName=_FONT_BOLD, fontSize=8.3, leading=11, textColor=ZINC_700, alignment=1
    )
    s_system = ParagraphStyle(
        "SystemMsg", fontName=_FONT_ITALIC, fontSize=8.1, leading=11.5, textColor=ZINC_700, alignment=1
    )
    s_transcript = ParagraphStyle(
        "Transcript", fontName=_FONT_ITALIC, fontSize=8.3, leading=11.5, textColor=ZINC_900
    )
    s_missing = ParagraphStyle(
        "Missing", fontName=_FONT_BOLD, fontSize=8.1, leading=11, textColor=AMBER_TEXT
    )
    s_note = ParagraphStyle(
        "Note", fontName=_FONT_REGULAR, fontSize=8.1, leading=11, textColor=ZINC_700
    )
    s_table_hdr = ParagraphStyle(
        "TblHdr", fontName=_FONT_BOLD, fontSize=8, leading=10, textColor=colors.white
    )

    story: list[Any] = []

    # ── Page 1: Forensic Cover Sheet ──────────────────────────────────────
    banner = Table(
        [
            [Paragraph(_safe_text("ELNOR — Forensic Messaging Exhibit"), s_banner_title)],
            [
                Paragraph(
                    _safe_text(
                        "Authenticated Digital Evidence Record · Chain of Custody & SHA-256 Manifest"
                    ),
                    s_banner_sub,
                )
            ],
        ],
        colWidths=[usable_w],
    )
    banner.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, -1), ZINC_950),
                ("LEFTPADDING", (0, 0), (-1, -1), 16),
                ("RIGHTPADDING", (0, 0), (-1, -1), 16),
                ("TOPPADDING", (0, 0), (0, 0), 14),
                ("BOTTOMPADDING", (0, 0), (0, 0), 2),
                ("TOPPADDING", (0, 1), (0, 1), 2),
                ("BOTTOMPADDING", (0, 1), (0, 1), 14),
            ]
        )
    )
    story.append(banner)
    story.append(Spacer(1, 14))

    date_span = "—"
    if messages:
        first_d = _format_human_datetime_12h(messages[0]["timestamp_local"])
        last_d = _format_human_datetime_12h(messages[-1]["timestamp_local"])
        date_span = f"{first_d}  to  {last_d}"

    attached_count = sum(
        1 for m in messages if m.get("attachment_name") and not m.get("attachment_missing")
    )

    meta_rows = [
        ("Case Name", Paragraph(_safe_text(display_case_name), s_meta_v)),
        ("Matter Number", Paragraph(_safe_text(display_matter), s_meta_mono)),
        ("Forensic Examiner", Paragraph(_safe_text(display_examiner), s_meta_v)),
        ("Display Timezone", Paragraph(_safe_text(case.timezone), s_meta_v)),
        ("Message Date Range", Paragraph(_safe_text(date_span), s_meta_v)),
        (
            "Custodians / Sources",
            Paragraph(
                _safe_text(
                    f"{len(case.custodians)} custodians · {len(case.sources)} chat exports"
                ),
                s_meta_v,
            ),
        ),
        ("Exhibit Messages", Paragraph(_safe_text(str(len(messages))), s_meta_v)),
        ("Attached Media", Paragraph(_safe_text(str(attached_count)), s_meta_v)),
        ("Logged Exceptions", Paragraph(_safe_text(str(len(exceptions))), s_meta_v)),
    ]
    if case.target_companies:
        meta_rows.append(
            ("Target Entities", Paragraph(_safe_text(", ".join(case.target_companies)), s_meta_v))
        )

    meta_table = Table(
        [[Paragraph(_safe_text(k), s_meta_k), val] for k, val in meta_rows],
        colWidths=[135, usable_w - 135],
    )
    meta_table.setStyle(
        TableStyle(
            [
                ("GRID", (0, 0), (-1, -1), 0.5, ZINC_200),
                ("BACKGROUND", (0, 0), (0, -1), ZINC_50),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("LEFTPADDING", (0, 0), (-1, -1), 9),
                ("RIGHTPADDING", (0, 0), (-1, -1), 9),
                ("TOPPADDING", (0, 0), (-1, -1), 5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
            ]
        )
    )
    story.append(meta_table)

    if case.objective.strip() or case.background.strip():
        story.append(Spacer(1, 10))
        story.append(Paragraph(_safe_text("Case Objective & Background"), s_h2))
        combined_brief = "\n\n".join(
            p for p in [case.objective.strip(), case.background.strip()] if p
        )
        bg_box = Table([[Paragraph(_safe_text(combined_brief), s_body)]], colWidths=[usable_w])
        bg_box.setStyle(
            TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, -1), ZINC_50),
                    ("BOX", (0, 0), (-1, -1), 0.6, ZINC_200),
                    ("LEFTPADDING", (0, 0), (-1, -1), 10),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 10),
                    ("TOPPADDING", (0, 0), (-1, -1), 8),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 8),
                ]
            )
        )
        story.append(bg_box)

    if case.custodians or case.sources:
        story.append(Spacer(1, 10))
        story.append(Paragraph(_safe_text("Custodians & Ingested Chat Sources"), s_h2))
        cust_by_id = {c.id: c for c in case.custodians}
        cs_rows: list[list[Any]] = [
            [
                Paragraph("Custodian", s_table_hdr),
                Paragraph("Role / Device", s_table_hdr),
                Paragraph("Chat Source", s_table_hdr),
                Paragraph("Platform", s_table_hdr),
                Paragraph("Msgs", s_table_hdr),
            ]
        ]
        for src in case.sources:
            cust = cust_by_id.get(src.custodian_id or "")
            role_dev = " · ".join(
                p for p in [cust.role if cust else "", cust.device_label if cust else ""] if p
            ) or "—"
            cs_rows.append(
                [
                    Paragraph(_safe_text(src.custodian_name or "Unassigned"), s_meta_v),
                    Paragraph(_safe_text(role_dev), s_meta_v),
                    Paragraph(_safe_text(src.label), s_meta_v),
                    Paragraph(_safe_text(src.source_platform.upper()), s_meta_mono),
                    Paragraph(_safe_text(str(src.total_messages)), s_meta_v),
                ]
            )
        cs_tbl = Table(cs_rows, colWidths=[105, 130, usable_w - 335, 62, 38], repeatRows=1)
        cs_tbl.setStyle(
            TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, 0), ZINC_900),
                    ("GRID", (0, 0), (-1, -1), 0.5, ZINC_200),
                    ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, ZINC_50]),
                    ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                    ("LEFTPADDING", (0, 0), (-1, -1), 6),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 6),
                    ("TOPPADDING", (0, 0), (-1, -1), 4),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                ]
            )
        )
        story.append(cs_tbl)

    story.append(Spacer(1, 12))
    story.append(Paragraph(_safe_text("Forensic Certification Summary"), s_h2))
    cert_text = (
        "This exhibit was compiled strictly from unmodified source archives preserved on local storage. "
        "Cryptographic SHA-256 digests were computed upon intake for every source container and extracted "
        "artifact (Appendix A). Unparseable lines, missing attachments, OCR failures, and audio notices are "
        "explicitly recorded in the Exception Log (Appendix B), supporting authentication affidavits under "
        "India Bharatiya Sakshya Adhiniyam (BSA) 2023 Section 63 and US Federal Rule of Evidence 902(14)."
    )
    cert_box = Table([[Paragraph(_safe_text(cert_text), s_body)]], colWidths=[usable_w])
    cert_box.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, -1), ZINC_50),
                ("BOX", (0, 0), (-1, -1), 0.75, ZINC_300),
                ("LEFTPADDING", (0, 0), (-1, -1), 11),
                ("RIGHTPADDING", (0, 0), (-1, -1), 11),
                ("TOPPADDING", (0, 0), (-1, -1), 8),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 8),
            ]
        )
    )
    story.append(cert_box)
    story.append(PageBreak())

    # ── Body Pages: Styled Chat Exhibit ───────────────────────────────────
    if not messages:
        story.append(
            Paragraph(_safe_text("No messages matched the selected export criteria."), s_body)
        )
    else:
        last_date = ""
        bubble_w = usable_w * 0.78
        spacer_w = usable_w - bubble_w
        multi_source = len(case.sources) > 1

        for msg in messages:
            date_key = msg["timestamp_local"][:10]
            if date_key != last_date:
                last_date = date_key
                pill = Table(
                    [[Paragraph(_safe_text(_format_human_date(msg["timestamp_local"])), s_date_pill)]],
                    colWidths=[190],
                )
                pill.setStyle(
                    TableStyle(
                        [
                            ("BACKGROUND", (0, 0), (-1, -1), ZINC_100),
                            ("BOX", (0, 0), (-1, -1), 0.5, ZINC_200),
                            ("TOPPADDING", (0, 0), (-1, -1), 4),
                            ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                            ("ALIGN", (0, 0), (-1, -1), "CENTER"),
                        ]
                    )
                )
                pill_wrap = Table([[pill]], colWidths=[usable_w])
                pill_wrap.setStyle(TableStyle([("ALIGN", (0, 0), (-1, -1), "CENTER")]))
                story.append(Spacer(1, 4))
                story.append(pill_wrap)
                story.append(Spacer(1, 6))

            if msg["is_system"]:
                sys_label = f" [{msg['source_label']}]" if multi_source else ""
                sys_tbl = Table(
                    [[Paragraph(_safe_text(f"#{msg['seq_num']}{sys_label} · {msg['body']}"), s_system)]],
                    colWidths=[usable_w * 0.86],
                )
                sys_tbl.setStyle(
                    TableStyle(
                        [
                            ("BACKGROUND", (0, 0), (-1, -1), ZINC_50),
                            ("BOX", (0, 0), (-1, -1), 0.5, ZINC_200),
                            ("LEFTPADDING", (0, 0), (-1, -1), 10),
                            ("RIGHTPADDING", (0, 0), (-1, -1), 10),
                            ("TOPPADDING", (0, 0), (-1, -1), 4),
                            ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                        ]
                    )
                )
                wrap = Table([[sys_tbl]], colWidths=[usable_w])
                wrap.setStyle(TableStyle([("ALIGN", (0, 0), (-1, -1), "CENTER")]))
                story.append(KeepTogether([wrap, Spacer(1, 5)]))
                continue

            inner_flow: list[Any] = []
            local_t = _format_human_time(msg["timestamp_local"])
            utc_iso = msg["timestamp_utc"]
            cust_tag = " (Custodian)" if msg["is_custodian"] else ""
            ctx_tag = " [CONTEXT]" if msg.get("is_context_message") else ""
            source_tag = f" · {msg['source_label']}" if multi_source else ""
            header_html = (
                f"<b>{_safe_text(msg['sender'] + cust_tag + ctx_tag)}</b>"
                f" &nbsp;&nbsp;<font name='{_FONT_MONO}' size='7.3' color='#71717a'>"
                f"#{msg['seq_num']}{_safe_text(source_tag)} · {local_t} Local · {utc_iso}</font>"
            )
            inner_flow.append(Paragraph(header_html, s_sender))
            inner_flow.append(Spacer(1, 3))

            if msg["body"]:
                inner_flow.append(Paragraph(_safe_text(msg["body"]), s_body))

            att_name = msg.get("attachment_name")
            att_rel = msg.get("attachment_rel_path")
            extracted_root = Path(msg["extracted_dir"]).resolve()
            if att_name and not msg.get("attachment_missing") and att_rel:
                ext = Path(att_name).suffix.lower()
                media_path = (extracted_root / att_rel).resolve()
                if (
                    ext in IMAGE_EXTENSIONS
                    and media_path.is_relative_to(extracted_root)
                    and media_path.is_file()
                ):
                    try:
                        with PILImage.open(media_path) as pil_img:
                            iw, ih = pil_img.size
                        max_w, max_h = 220.0, 180.0
                        scale = min(max_w / max(iw, 1), max_h / max(ih, 1), 1.0)
                        inner_flow.append(Spacer(1, 5))
                        inner_flow.append(Image(str(media_path), width=iw * scale, height=ih * scale))
                        inner_flow.append(
                            Paragraph(
                                _safe_text(
                                    f"Attachment: {att_name} | SHA-256: {(msg.get('attachment_sha256') or '')[:16]}..."
                                ),
                                s_ts,
                            )
                        )
                    except Exception:
                        inner_flow.append(Spacer(1, 4))
                        inner_flow.append(
                            Paragraph(
                                _safe_text(f"[Image Preview Unavailable: {att_name}]"),
                                s_missing,
                            )
                        )
                else:
                    inner_flow.append(Spacer(1, 4))
                    inner_flow.append(
                        Paragraph(
                            _safe_text(
                                f"Attachment: {att_name} ({_format_size(msg.get('attachment_size_bytes'))}) | "
                                f"SHA-256: {(msg.get('attachment_sha256') or '')[:16]}..."
                            ),
                            s_ts,
                        )
                    )

            if msg.get("ocr_text"):
                inner_flow.append(Spacer(1, 4))
                ocr_box = Table(
                    [
                        [
                            Paragraph(
                                f"<b>[OCR Extracted Text]</b><br/>{_safe_text(str(msg['ocr_text'])[:900])}",
                                s_note,
                            )
                        ]
                    ],
                    colWidths=[bubble_w - 22],
                )
                ocr_box.setStyle(
                    TableStyle(
                        [
                            ("BACKGROUND", (0, 0), (-1, -1), ZINC_50),
                            ("BOX", (0, 0), (-1, -1), 0.5, ZINC_300),
                            ("LEFTPADDING", (0, 0), (-1, -1), 7),
                            ("RIGHTPADDING", (0, 0), (-1, -1), 7),
                            ("TOPPADDING", (0, 0), (-1, -1), 4),
                            ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                        ]
                    )
                )
                inner_flow.append(ocr_box)

            if msg.get("transcript"):
                inner_flow.append(Spacer(1, 4))
                lang_lbl = f" ({str(msg.get('detected_language') or '').upper()})" if msg.get("detected_language") else ""
                tr_html = f"<b>[Voice Note Transcript{lang_lbl}]</b><br/>{_safe_text(msg['transcript'])}"
                if msg.get("transcript_en") and msg.get("detected_language") != "en":
                    tr_html += f"<br/><br/><b>[English Translation]</b><br/>{_safe_text(msg['transcript_en'])}"
                t_box = Table([[Paragraph(tr_html, s_transcript)]], colWidths=[bubble_w - 22])
                t_box.setStyle(
                    TableStyle(
                        [
                            ("BACKGROUND", (0, 0), (-1, -1), colors.white),
                            ("BOX", (0, 0), (-1, -1), 0.5, ZINC_300),
                            ("LEFTPADDING", (0, 0), (-1, -1), 7),
                            ("RIGHTPADDING", (0, 0), (-1, -1), 7),
                            ("TOPPADDING", (0, 0), (-1, -1), 4),
                            ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                        ]
                    )
                )
                inner_flow.append(t_box)

            if msg.get("attachment_missing"):
                inner_flow.append(Spacer(1, 4))
                m_box = Table(
                    [
                        [
                            Paragraph(
                                _safe_text(
                                    f"[ATTACHMENT MISSING — SEE EXCEPTION LOG: {att_name or 'Unknown'}]"
                                ),
                                s_missing,
                            )
                        ]
                    ],
                    colWidths=[bubble_w - 22],
                )
                m_box.setStyle(
                    TableStyle(
                        [
                            ("BACKGROUND", (0, 0), (-1, -1), AMBER_BG),
                            ("BOX", (0, 0), (-1, -1), 0.6, AMBER_BORDER),
                            ("LEFTPADDING", (0, 0), (-1, -1), 7),
                            ("RIGHTPADDING", (0, 0), (-1, -1), 7),
                            ("TOPPADDING", (0, 0), (-1, -1), 4),
                            ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                        ]
                    )
                )
                inner_flow.append(m_box)

            tags = msg.get("tags") or []
            notes = (msg.get("notes") or "").strip()
            if (include_tags and tags) or (include_notes and notes):
                inner_flow.append(Spacer(1, 4))
                if include_tags and tags:
                    tag_line = "  ".join(f"[{t}]" for t in tags)
                    inner_flow.append(Paragraph(f"<b>Tags:</b> {_safe_text(tag_line)}", s_note))
                if include_notes and notes:
                    inner_flow.append(Paragraph(f"<b>Reviewer Note:</b> {_safe_text(notes)}", s_note))

            is_right = bool(msg["is_custodian"])
            bg_color = ZINC_50 if msg.get("is_context_message") else (ZINC_100 if is_right else colors.white)
            border_color = ZINC_200 if msg.get("is_context_message") else (ZINC_300 if is_right else ZINC_200)

            bubble = Table([[inner_flow]], colWidths=[bubble_w])
            bubble.setStyle(
                TableStyle(
                    [
                        ("BACKGROUND", (0, 0), (-1, -1), bg_color),
                        ("BOX", (0, 0), (-1, -1), 0.6, border_color),
                        ("LEFTPADDING", (0, 0), (-1, -1), 10),
                        ("RIGHTPADDING", (0, 0), (-1, -1), 10),
                        ("TOPPADDING", (0, 0), (-1, -1), 7),
                        ("BOTTOMPADDING", (0, 0), (-1, -1), 7),
                    ]
                )
            )

            row_cells = [Spacer(spacer_w, 1), bubble] if is_right else [bubble, Spacer(spacer_w, 1)]
            col_widths = [spacer_w, bubble_w] if is_right else [bubble_w, spacer_w]
            row_tbl = Table([row_cells], colWidths=col_widths)
            row_tbl.setStyle(
                TableStyle(
                    [
                        ("LEFTPADDING", (0, 0), (-1, -1), 0),
                        ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                        ("TOPPADDING", (0, 0), (-1, -1), 0),
                        ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
                    ]
                )
            )
            story.append(KeepTogether([row_tbl, Spacer(1, 6)]))

    # ── Appendix A & B: SHA-256 Hash Manifest & Exceptions ────────────────
    story.append(PageBreak())
    story.append(
        Paragraph(
            _safe_text("Appendix A — Cryptographic SHA-256 Hash Manifest (BSA 2023 s.63 / FRE 902(14))"),
            s_h2,
        )
    )
    story.append(
        Paragraph(
            _safe_text("All SHA-256 digests below were computed upon read-only intake prior to review."),
            s_note,
        )
    )
    story.append(Spacer(1, 8))

    manifest_data: list[list[Any]] = [
        [
            Paragraph("Source / Artifact", s_table_hdr),
            Paragraph("Size", s_table_hdr),
            Paragraph("SHA-256 Digest", s_table_hdr),
        ]
    ]
    for src in case.sources:
        manifest_data.append(
            [
                Paragraph(_safe_text(f"[SOURCE ZIP] {src.source_filename} ({src.label})"), s_meta_v),
                Paragraph(_safe_text(_format_size(src.source_size_bytes)), s_meta_v),
                Paragraph(_safe_text(src.source_sha256), s_meta_mono),
            ]
        )
    for d in case.documents:
        manifest_data.append(
            [
                Paragraph(_safe_text(f"[REFERENCE DOC] {d.filename}"), s_meta_v),
                Paragraph(_safe_text(_format_size(d.size_bytes)), s_meta_v),
                Paragraph(_safe_text(d.sha256), s_meta_mono),
            ]
        )
    for f in files:
        manifest_data.append(
            [
                Paragraph(_safe_text(f"{f['source_label']} / {f['relative_path']}"), s_meta_v),
                Paragraph(_safe_text(_format_size(f["size_bytes"])), s_meta_v),
                Paragraph(_safe_text(f["sha256"]), s_meta_mono),
            ]
        )

    manifest_tbl = Table(manifest_data, colWidths=[150, 52, usable_w - 202], repeatRows=1)
    manifest_tbl.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), ZINC_900),
                ("GRID", (0, 0), (-1, -1), 0.5, ZINC_200),
                ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, ZINC_50]),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("LEFTPADDING", (0, 0), (-1, -1), 6),
                ("RIGHTPADDING", (0, 0), (-1, -1), 6),
                ("TOPPADDING", (0, 0), (-1, -1), 4),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
            ]
        )
    )
    story.append(manifest_tbl)
    story.append(Spacer(1, 18))

    story.append(Paragraph(_safe_text("Appendix B — Processing & Integrity Exception Log"), s_h2))
    if not exceptions:
        story.append(Paragraph(_safe_text("No processing exceptions logged."), s_body))
    else:
        exc_data: list[list[Any]] = [
            [
                Paragraph("Source", s_table_hdr),
                Paragraph("Code", s_table_hdr),
                Paragraph("Msg #", s_table_hdr),
                Paragraph("Filename", s_table_hdr),
                Paragraph("Detail", s_table_hdr),
            ]
        ]
        for ex in exceptions:
            exc_data.append(
                [
                    Paragraph(_safe_text(ex.get("source_label") or "—"), s_meta_v),
                    Paragraph(_safe_text(ex["code"]), s_meta_mono),
                    Paragraph(
                        _safe_text(str(ex["message_seq"]) if ex["message_seq"] is not None else "—"),
                        s_meta_v,
                    ),
                    Paragraph(_safe_text(ex.get("filename") or "—"), s_meta_mono),
                    Paragraph(_safe_text(ex["detail"]), s_meta_v),
                ]
            )
        exc_tbl = Table(exc_data, colWidths=[88, 76, 36, 122, usable_w - 322], repeatRows=1)
        exc_tbl.setStyle(
            TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, 0), ZINC_900),
                    ("GRID", (0, 0), (-1, -1), 0.5, ZINC_200),
                    ("ROWBACKGROUNDS", (0, 1), (-1, -1), [AMBER_BG, colors.white]),
                    ("VALIGN", (0, 0), (-1, -1), "TOP"),
                    ("LEFTPADDING", (0, 0), (-1, -1), 5),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 5),
                    ("TOPPADDING", (0, 0), (-1, -1), 4),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                ]
            )
        )
        story.append(exc_tbl)

    # ── Optional Appendix C: AI-Assisted Triage Appendix ──────────────────
    if include_ai_appendix and (ai_summary or ai_findings):
        story.append(Spacer(1, 18))
        story.append(Paragraph(_safe_text("Appendix C — AI-Assisted Triage Appendix"), s_h2))
        if ai_summary:
            story.append(
                Paragraph(
                    _safe_text(
                        f"Model: {ai_summary.get('model_id', '')} | Generated: {ai_summary.get('generated_utc', '')}"
                    ),
                    s_note,
                )
            )
            story.append(Spacer(1, 4))
            story.append(Paragraph(_safe_text(ai_summary.get("summary_text", "")), s_body))
            story.append(Spacer(1, 8))

        if ai_findings:
            ai_rows: list[list[Any]] = [
                [
                    Paragraph("Msg #", s_table_hdr),
                    Paragraph("Rel.", s_table_hdr),
                    Paragraph("Alleg.", s_table_hdr),
                    Paragraph("Suggested Tag", s_table_hdr),
                    Paragraph("Status", s_table_hdr),
                    Paragraph("Rationale", s_table_hdr),
                ]
            ]
            for f in ai_findings:
                ai_rows.append(
                    [
                        Paragraph(_safe_text(f"#{f['message_seq']}"), s_meta_mono),
                        Paragraph(_safe_text(str(f["relevance"]).upper()), s_meta_v),
                        Paragraph(_safe_text(f.get("allegation_id") or "—"), s_meta_mono),
                        Paragraph(_safe_text(f.get("suggested_tag") or "—"), s_meta_v),
                        Paragraph(_safe_text(f.get("status", "pending")), s_meta_v),
                        Paragraph(_safe_text(f["rationale"]), s_meta_v),
                    ]
                )
            ai_tbl = Table(ai_rows, colWidths=[42, 46, 42, 85, 58, usable_w - 273], repeatRows=1)
            ai_tbl.setStyle(
                TableStyle(
                    [
                        ("BACKGROUND", (0, 0), (-1, 0), ZINC_900),
                        ("GRID", (0, 0), (-1, -1), 0.5, ZINC_200),
                        ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, ZINC_50]),
                        ("VALIGN", (0, 0), (-1, -1), "TOP"),
                        ("LEFTPADDING", (0, 0), (-1, -1), 5),
                        ("RIGHTPADDING", (0, 0), (-1, -1), 5),
                        ("TOPPADDING", (0, 0), (-1, -1), 4),
                        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                    ]
                )
            )
            story.append(ai_tbl)

    # ── Optional Appendix D: Immutable Reviewer Audit Log ─────────────────
    if include_audit_log and audit_logs:
        story.append(Spacer(1, 18))
        story.append(Paragraph(_safe_text("Appendix D — Reviewer Audit Log"), s_h2))
        aud_rows: list[list[Any]] = [
            [
                Paragraph("UTC Timestamp", s_table_hdr),
                Paragraph("Action", s_table_hdr),
                Paragraph("Target", s_table_hdr),
                Paragraph("Detail", s_table_hdr),
            ]
        ]
        for a in audit_logs:
            aud_rows.append(
                [
                    Paragraph(_safe_text(a["timestamp_utc"]), s_meta_mono),
                    Paragraph(_safe_text(a["action"]), s_meta_mono),
                    Paragraph(_safe_text(f"{a['target_type']}:{a['target_id']}"), s_meta_mono),
                    Paragraph(_safe_text(a["detail"]), s_meta_v),
                ]
            )
        aud_tbl = Table(aud_rows, colWidths=[110, 95, 85, usable_w - 290], repeatRows=1)
        aud_tbl.setStyle(
            TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, 0), ZINC_900),
                    ("GRID", (0, 0), (-1, -1), 0.5, ZINC_200),
                    ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, ZINC_50]),
                    ("VALIGN", (0, 0), (-1, -1), "TOP"),
                    ("LEFTPADDING", (0, 0), (-1, -1), 5),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 5),
                    ("TOPPADDING", (0, 0), (-1, -1), 4),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                ]
            )
        )
        story.append(aud_tbl)

    doc.build(
        story,
        canvasmaker=lambda *a, **kw: _BatesNumberedCanvas(
            *a,
            case_title=display_case_name,
            bates_prefix=clean_bates,
            **kw,
        ),
    )
    return buf.getvalue()
