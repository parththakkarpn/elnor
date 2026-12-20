"""Universal in-app preview engine (Images, PDF via pypdfium2, DOCX, XLSX, Media) for Elnor."""

from __future__ import annotations

import io
import mimetypes
import threading
from collections import OrderedDict
from pathlib import Path
from typing import Any

from models import DocxBlock, PreviewInfoResponse, XlsxSheetData

MAX_PDF_CACHE_PAGES = 48
MAX_DOCX_BLOCKS = 500
MAX_XLSX_SHEETS = 15
MAX_XLSX_ROWS = 350
MAX_XLSX_COLS = 32
MAX_TEXT_PREVIEW_CHARS = 32_000

_pdf_cache_lock = threading.Lock()
_pdf_page_cache: OrderedDict[tuple[str, str, int], bytes] = OrderedDict()

_IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".tiff"}
_PDF_EXTS = {".pdf"}
_DOCX_EXTS = {".docx"}
_XLSX_EXTS = {".xlsx", ".xlsm"}
_VIDEO_EXTS = {".mp4", ".mov", ".webm", ".m4v", ".mkv"}
_AUDIO_EXTS = {".opus", ".ogg", ".m4a", ".mp3", ".wav", ".aac", ".flac"}
_TEXT_EXTS = {".txt", ".log", ".csv", ".json", ".md", ".xml", ".eml"}


def resolve_contained_path(base_root: Path, rel_path: str) -> Path:
    """Strictly resolve a relative archive/document path within base_root, blocking escapes."""
    clean = (rel_path or "").strip()
    if not clean or "\x00" in clean or clean.startswith("/") or clean.startswith("\\"):
        raise PermissionError("Access denied: invalid file path.")
    norm = clean.replace("\\", "/")
    if ".." in norm.split("/"):
        raise PermissionError("Access denied: path traversal blocked.")

    resolved_root = base_root.resolve()
    candidate = (resolved_root / norm).resolve()
    if not candidate.is_relative_to(resolved_root):
        raise PermissionError("Access denied: path escapes sandbox root.")
    if not candidate.is_file():
        raise FileNotFoundError(f"Evidence file '{clean}' not found.")
    return candidate


def classify_preview_kind(filename: str, mime_type: str | None = None) -> str:
    ext = Path(filename or "").suffix.lower()
    mime = (mime_type or "").lower()
    if ext in _IMAGE_EXTS or mime.startswith("image/"):
        return "image"
    if ext in _PDF_EXTS or mime == "application/pdf":
        return "pdf"
    if ext in _DOCX_EXTS or "wordprocessingml" in mime:
        return "docx"
    if ext in _XLSX_EXTS or "spreadsheetml" in mime:
        return "xlsx"
    if ext in _VIDEO_EXTS or mime.startswith("video/"):
        return "video"
    if ext in _AUDIO_EXTS or mime.startswith("audio/"):
        return "audio"
    if ext in _TEXT_EXTS or mime.startswith("text/"):
        return "text"
    return "binary"


def _extract_docx_blocks(file_path: Path) -> tuple[list[DocxBlock], bool]:
    import docx
    from docx.oxml.table import CT_Tbl
    from docx.oxml.text.paragraph import CT_P
    from docx.table import Table
    from docx.text.paragraph import Paragraph

    doc = docx.Document(str(file_path))
    blocks: list[DocxBlock] = []
    truncated = False

    for child in doc.element.body.iterchildren():
        if len(blocks) >= MAX_DOCX_BLOCKS:
            truncated = True
            break
        if isinstance(child, CT_P):
            para = Paragraph(child, doc)
            text = (para.text or "").strip()
            if not text:
                continue
            style_name = (para.style.name or "").lower() if para.style else ""
            if "heading" in style_name or style_name == "title":
                level = 1
                for ch in style_name:
                    if ch.isdigit():
                        level = max(1, min(4, int(ch)))
                        break
                blocks.append(DocxBlock(type="heading", level=level, text=text))
            else:
                blocks.append(DocxBlock(type="paragraph", text=text))
        elif isinstance(child, CT_Tbl):
            tbl = Table(child, doc)
            rows_data: list[list[str]] = []
            for row in tbl.rows[:120]:
                rows_data.append([(cell.text or "").strip() for cell in row.cells[:16]])
            if rows_data:
                blocks.append(DocxBlock(type="table", rows=rows_data))

    return blocks, truncated


def _extract_xlsx_sheets(file_path: Path) -> list[XlsxSheetData]:
    from openpyxl import load_workbook

    wb = load_workbook(str(file_path), data_only=True, read_only=True)
    sheets_out: list[XlsxSheetData] = []
    try:
        for name in wb.sheetnames[:MAX_XLSX_SHEETS]:
            ws = wb[name]
            rows_data: list[list[str]] = []
            total_rows = 0
            max_cols_seen = 0
            truncated = False

            for row_idx, row in enumerate(ws.iter_rows(values_only=True)):
                total_rows += 1
                if row_idx < MAX_XLSX_ROWS:
                    vals = [
                        "" if v is None else str(v)
                        for v in list(row[:MAX_XLSX_COLS])
                    ]
                    if len(row) > MAX_XLSX_COLS:
                        truncated = True
                    max_cols_seen = max(max_cols_seen, len(row), len(vals))
                    rows_data.append(vals)
                else:
                    truncated = True

            # Trim completely empty trailing rows from formatted sheets
            while rows_data and all(c == "" for c in rows_data[-1]):
                rows_data.pop()

            sheets_out.append(
                XlsxSheetData(
                    name=str(name),
                    total_rows=max(len(rows_data), total_rows if truncated else len(rows_data)),
                    total_cols=min(max_cols_seen, MAX_XLSX_COLS),
                    truncated=truncated,
                    rows=rows_data,
                )
            )
    finally:
        wb.close()
    return sheets_out


def inspect_file_preview(
    file_path: Path,
    filename: str,
    mime_type: str | None = None,
    sha256: str = "",
    size_bytes: int | None = None,
    extracted_text: str = "",
) -> PreviewInfoResponse:
    """Return structured preview metadata / safe Document or Sheet payload for any attachment."""
    clean_size = size_bytes if size_bytes is not None else file_path.stat().st_size
    resolved_mime = (
        mime_type
        or mimetypes.guess_type(filename)[0]
        or "application/octet-stream"
    )
    kind = classify_preview_kind(filename, resolved_mime)

    page_count = 0
    docx_blocks: list[DocxBlock] = []
    xlsx_sheets: list[XlsxSheetData] = []
    text_preview = extracted_text or ""
    truncated = False

    if kind == "pdf":
        import pypdfium2 as pdfium

        pdf = pdfium.PdfDocument(str(file_path))
        try:
            page_count = len(pdf)
        finally:
            pdf.close()
    elif kind == "docx":
        docx_blocks, truncated = _extract_docx_blocks(file_path)
    elif kind == "xlsx":
        xlsx_sheets = _extract_xlsx_sheets(file_path)
        truncated = any(s.truncated for s in xlsx_sheets)
    elif kind == "text" and not text_preview:
        raw = file_path.read_bytes()[:MAX_TEXT_PREVIEW_CHARS]
        text_preview = raw.decode("utf-8", errors="replace")
        if clean_size > MAX_TEXT_PREVIEW_CHARS:
            truncated = True

    return PreviewInfoResponse(
        kind=kind,
        filename=filename,
        mime_type=resolved_mime,
        size_bytes=clean_size,
        sha256=sha256,
        page_count=page_count,
        docx_blocks=docx_blocks,
        xlsx_sheets=xlsx_sheets,
        text_preview=text_preview,
        truncated=truncated,
    )


def render_pdf_page_png(
    file_path: Path, page_1idx: int = 1, sha256: str = "", scale: float = 2.0
) -> bytes:
    """Render a single PDF page to a crisp PNG buffer with an in-memory LRU cache."""
    import pypdfium2 as pdfium

    if page_1idx < 1:
        raise ValueError("Page number must be >= 1.")

    cache_key = (str(file_path.resolve()), sha256, page_1idx)
    with _pdf_cache_lock:
        cached = _pdf_page_cache.get(cache_key)
        if cached is not None:
            _pdf_page_cache.move_to_end(cache_key)
            return cached

    pdf = pdfium.PdfDocument(str(file_path))
    try:
        total = len(pdf)
        if total == 0:
            raise ValueError("PDF contains zero pages.")
        safe_idx = min(page_1idx, total) - 1
        page = pdf[safe_idx]
        try:
            bitmap = page.render(scale=scale)
            pil_img = bitmap.to_pil()
            buf = io.BytesIO()
            pil_img.save(buf, format="PNG", optimize=True)
            png_bytes = buf.getvalue()
        finally:
            page.close()
    finally:
        pdf.close()

    with _pdf_cache_lock:
        _pdf_page_cache[cache_key] = png_bytes
        _pdf_page_cache.move_to_end(cache_key)
        while len(_pdf_page_cache) > MAX_PDF_CACHE_PAGES:
            _pdf_page_cache.popitem(last=False)

    return png_bytes
