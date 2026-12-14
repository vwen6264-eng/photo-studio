"""Photo Studio 本地文档转换引擎（短生命周期子进程，执行完毕即释放内存）。
支持：
  - pdf2pptx  : PDF -> 原生可编辑 PPTX（默认）或高保真底图 PPTX（--mode image）
  - pdf2html  : PDF -> 可编辑独立 HTML 文档
  - pptx2pdf  : PPTX -> PDF（优先本机 PowerPoint COM，100% 保真；回退 LibreOffice）
  - pptx2html : PPTX -> 独立可编辑 HTML 幻灯片文档
  - html2pptx : DOM 布局 JSON -> 原生可编辑 PPTX
"""
import argparse
import base64
import html
import io
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

from lxml import etree
import pymupdf
from PIL import Image
from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import PP_ALIGN, MSO_ANCHOR
from pptx.util import Inches, Pt


def set_ea_font(run, font_name="Microsoft YaHei"):
    """为 python-pptx 文本显式绑定东亚字体，避免中文回退乱码。"""
    run.font.name = font_name
    rPr = run._r.get_or_add_rPr()
    for tag in ("ea", "cs"):
        el = rPr.find(f"{{http://schemas.openxmlformats.org/drawingml/2006/main}}{tag}")
        if el is None:
            el = etree.SubElement(rPr, f"{{http://schemas.openxmlformats.org/drawingml/2006/main}}{tag}")
        el.set("typeface", font_name)


def disable_shadow(shape):
    try:
        shape.shadow.inherit = False
    except Exception:
        pass


def rgb_from_int(color_int):
    r = (color_int >> 16) & 0xFF
    g = (color_int >> 8) & 0xFF
    b = color_int & 0xFF
    return RGBColor(r, g, b)


def rgb_from_hex(hex_str, default=(28, 29, 32)):
    if not hex_str:
        return RGBColor(*default)
    s = hex_str.strip().lstrip("#")
    if len(s) == 3:
        s = "".join(c * 2 for c in s)
    if len(s) != 6:
        return RGBColor(*default)
    try:
        return RGBColor(int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16))
    except Exception:
        return RGBColor(*default)


def add_image_contain(slide, img_stream, x_in, y_in, w_in, h_in):
    """按原图宽高比等比适配（contain）插入图片，禁止拉伸变形。"""
    img_stream.seek(0)
    with Image.open(img_stream) as im:
        iw, ih = im.size
    if iw <= 0 or ih <= 0 or w_in <= 0 or h_in <= 0:
        return
    ratio = min(w_in / iw, h_in / ih)
    fw, fh = iw * ratio, ih * ratio
    fx = x_in + (w_in - fw) / 2.0
    fy = y_in + (h_in - fh) / 2.0
    img_stream.seek(0)
    pic = slide.shapes.add_picture(img_stream, Inches(fx), Inches(fy), width=Inches(fw), height=Inches(fh))
    disable_shadow(pic)


def convert_pdf2pptx(src: Path, dst: Path, mode: str = "editable"):
    doc = pymupdf.open(str(src))
    if len(doc) == 0:
        raise RuntimeError("PDF 文件为空")

    prs = Presentation()
    first = doc[0].rect
    prs.slide_width = Inches(max(4.0, first.width / 72.0))
    prs.slide_height = Inches(max(3.0, first.height / 72.0))
    blank = prs.slide_layouts[6]

    for page in doc:
        slide = prs.slides.add_slide(blank)
        pw_pt, ph_pt = page.rect.width, page.rect.height
        sx = (prs.slide_width.inches) / (pw_pt / 72.0)
        sy = (prs.slide_height.inches) / (ph_pt / 72.0)

        if mode == "image":
            pix = page.get_pixmap(matrix=pymupdf.Matrix(2.0, 2.0), alpha=False)
            buf = io.BytesIO(pix.tobytes("png"))
            add_image_contain(slide, buf, 0, 0, prs.slide_width.inches, prs.slide_height.inches)
            continue

        # 1. 插入内嵌图片
        for img_info in page.get_images(full=True):
            xref = img_info[0]
            rects = page.get_image_rects(xref)
            if not rects:
                continue
            try:
                base = doc.extract_image(xref)
                raw = base.get("image")
                if not raw:
                    continue
                for r in rects:
                    if r.width < 4 or r.height < 4:
                        continue
                    buf = io.BytesIO(raw)
                    add_image_contain(
                        slide,
                        buf,
                        max(0.0, r.x0 / 72.0 * sx),
                        max(0.0, r.y0 / 72.0 * sy),
                        max(0.1, r.width / 72.0 * sx),
                        max(0.1, r.height / 72.0 * sy),
                    )
            except Exception:
                continue

        # 2. 插入可编辑文本框
        text_dict = page.get_text("dict")
        for block in text_dict.get("blocks", []):
            if block.get("type") != 0:
                continue
            bbox = block.get("bbox", [0, 0, 0, 0])
            x_in = max(0.0, bbox[0] / 72.0 * sx)
            y_in = max(0.0, bbox[1] / 72.0 * sy)
            w_in = max(0.3, (bbox[2] - bbox[0]) / 72.0 * sx + 0.08)
            h_in = max(0.2, (bbox[3] - bbox[1]) / 72.0 * sy + 0.05)

            tb = slide.shapes.add_textbox(Inches(x_in), Inches(y_in), Inches(w_in), Inches(h_in))
            disable_shadow(tb)
            tf = tb.text_frame
            tf.word_wrap = True
            tf.margin_left = tf.margin_right = tf.margin_top = tf.margin_bottom = 0

            first_p = True
            for line in block.get("lines", []):
                spans = line.get("spans", [])
                if not any(s.get("text", "").strip() for s in spans):
                    continue
                p = tf.paragraphs[0] if first_p else tf.add_paragraph()
                first_p = False
                for sp in spans:
                    txt = sp.get("text", "")
                    if not txt:
                        continue
                    run = p.add_run()
                    run.text = txt
                    size_pt = max(6.0, min(96.0, float(sp.get("size", 12.0)) * min(sx, sy)))
                    run.font.size = Pt(size_pt)
                    run.font.bold = bool(sp.get("flags", 0) & 16)
                    run.font.italic = bool(sp.get("flags", 0) & 2)
                    run.font.color.rgb = rgb_from_int(int(sp.get("color", 0)))
                    set_ea_font(run)

    dst.parent.mkdir(parents=True, exist_ok=True)
    prs.save(str(dst))
    doc.close()


def convert_pdf2html(src: Path, dst: Path):
    doc = pymupdf.open(str(src))
    pages_html = []
    for idx, page in enumerate(doc, 1):
        w = int(round(page.rect.width))
        h = int(round(page.rect.height))
        body = page.get_text("html")
        pages_html.append(
            f'<section class="ps-pdf-page" data-page="{idx}" style="width:{w}px;min-height:{h}px;">\n{body}\n</section>'
        )
    doc.close()

    title = html.escape(src.stem)
    out = f"""<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>{title}</title>
<style>
  body {{ margin: 0; padding: 24px; background: #f3f4f6; font-family: "Microsoft YaHei", sans-serif; color: #1f2937; }}
  .ps-pdf-page {{ position: relative; margin: 0 auto 24px; background: #ffffff; box-shadow: 0 4px 20px rgba(0,0,0,.08); padding: 16px; box-sizing: border-box; overflow: hidden; }}
  .ps-pdf-page img {{ max-width: 100%; height: auto; }}
</style>
</head>
<body>
{"".join(pages_html)}
</body>
</html>
"""
    dst.parent.mkdir(parents=True, exist_ok=True)
    dst.write_text(out, encoding="utf-8")


def convert_pptx2pdf(src: Path, dst: Path):
    dst.parent.mkdir(parents=True, exist_ok=True)
    # 1. 优先使用本机 PowerPoint COM（100% 原生保真）
    try:
        import pythoncom
        import win32com.client

        pythoncom.CoInitialize()
        ppt = None
        pres = None
        try:
            ppt = win32com.client.DispatchEx("PowerPoint.Application")
            pres = ppt.Presentations.Open(str(src.resolve()), WithWindow=False, ReadOnly=True)
            # 32 = ppSaveAsPDF
            pres.SaveAs(str(dst.resolve()), 32)
            return
        finally:
            if pres is not None:
                try:
                    pres.Close()
                except Exception:
                    pass
            if ppt is not None:
                try:
                    ppt.Quit()
                except Exception:
                    pass
            pythoncom.CoUninitialize()
    except Exception as com_err:
        # 2. 回退 LibreOffice Headless
        soffice = shutil.which("soffice") or shutil.which("libreoffice")
        if soffice:
            r = subprocess.run(
                [soffice, "--headless", "--convert-to", "pdf", "--outdir", str(dst.parent), str(src)],
                capture_output=True,
                text=True,
                timeout=120,
            )
            generated = dst.parent / (src.stem + ".pdf")
            if r.returncode == 0 and generated.exists():
                if generated.resolve() != dst.resolve():
                    shutil.move(str(generated), str(dst))
                return
        raise RuntimeError(f"PowerPoint COM 导出失败（{com_err}），且未检测到 LibreOffice")


def convert_pptx2html(src: Path, dst: Path):
    prs = Presentation(str(src))
    sw = prs.slide_width.inches * 96.0
    sh = prs.slide_height.inches * 96.0
    slides_html = []

    for idx, slide in enumerate(prs.slides, 1):
        items = []
        for shape in slide.shapes:
            x = (shape.left or 0) / 914400.0 * 96.0
            y = (shape.top or 0) / 914400.0 * 96.0
            w = (shape.width or 0) / 914400.0 * 96.0
            h = (shape.height or 0) / 914400.0 * 96.0

            if shape.shape_type == 13:  # PICTURE
                try:
                    blob = shape.image.blob
                    mime = shape.image.content_type or "image/png"
                    b64 = base64.b64encode(blob).decode("ascii")
                    items.append(
                        f'<img src="data:{mime};base64,{b64}" style="position:absolute;left:{x:.1f}px;top:{y:.1f}px;width:{w:.1f}px;height:{h:.1f}px;object-fit:contain;">'
                    )
                except Exception:
                    pass
                continue

            if shape.has_text_frame:
                paras = []
                for p in shape.text_frame.paragraphs:
                    runs_html = []
                    for run in p.runs:
                        t = html.escape(run.text)
                        st = []
                        if run.font.size:
                            st.append(f"font-size:{run.font.size.pt:.1f}pt")
                        if run.font.bold:
                            st.append("font-weight:700")
                        if run.font.italic:
                            st.append("font-style:italic")
                        try:
                            if run.font.color and run.font.color.rgb:
                                st.append(f"color:#{run.font.color.rgb}")
                        except Exception:
                            pass
                        runs_html.append(f'<span style="{";".join(st)}">{t}</span>')
                    text_line = "".join(runs_html) if runs_html else html.escape(p.text)
                    if text_line.strip():
                        paras.append(f'<p style="margin:0 0 4px;">{text_line}</p>')
                if paras:
                    items.append(
                        f'<div style="position:absolute;left:{x:.1f}px;top:{y:.1f}px;width:{w:.1f}px;min-height:{h:.1f}px;box-sizing:border-box;overflow:hidden;">{"".join(paras)}</div>'
                    )

        slides_html.append(
            f'<section class="ps-slide" data-slide="{idx}" style="position:relative;width:{sw:.0f}px;height:{sh:.0f}px;">\n'
            + "\n".join(items)
            + "\n</section>"
        )

    title = html.escape(src.stem)
    out = f"""<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>{title}</title>
<style>
  body {{ margin: 0; padding: 24px; background: #1e2026; font-family: "Microsoft YaHei", sans-serif; color: #1c1d20; }}
  .ps-slide {{ margin: 0 auto 24px; background: #ffffff; box-shadow: 0 8px 32px rgba(0,0,0,.35); overflow: hidden; }}
</style>
</head>
<body>
{"".join(slides_html)}
</body>
</html>
"""
    dst.parent.mkdir(parents=True, exist_ok=True)
    dst.write_text(out, encoding="utf-8")


def convert_html2pptx(layout_json: Path, dst: Path):
    data = json.loads(layout_json.read_text(encoding="utf-8"))
    pages = data.get("pages") or []
    if not pages:
        raise RuntimeError("未提取到可转换的 HTML 页面内容")

    prs = Presentation()
    prs.slide_width = Inches(10.0)
    prs.slide_height = Inches(5.625)
    blank = prs.slide_layouts[6]

    for page in pages:
        slide = prs.slides.add_slide(blank)
        vw = max(1.0, float(page.get("width", 1280)))
        vh = max(1.0, float(page.get("height", 720)))
        sx = 10.0 / vw
        sy = 5.625 / vh

        bg = page.get("bg")
        if bg:
            fill = slide.background.fill
            fill.solid()
            fill.fore_color.rgb = rgb_from_hex(bg, (255, 255, 255))

        for el in page.get("elements", []):
            x = max(0.0, float(el.get("x", 0)) * sx)
            y = max(0.0, float(el.get("y", 0)) * sy)
            w = max(0.1, float(el.get("w", 10)) * sx)
            h = max(0.1, float(el.get("h", 10)) * sy)
            kind = el.get("kind")

            if kind == "box" and el.get("bg"):
                sh = slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(x), Inches(y), Inches(w), Inches(h))
                disable_shadow(sh)
                sh.fill.solid()
                sh.fill.fore_color.rgb = rgb_from_hex(el["bg"])
                sh.line.fill.background()
            elif kind in ("annot_rect", "annot_oval"):
                from pptx.enum.dml import MSO_LINE
                shape_type = MSO_SHAPE.ROUNDED_RECTANGLE if kind == "annot_rect" else MSO_SHAPE.OVAL
                sh = slide.shapes.add_shape(shape_type, Inches(x), Inches(y), Inches(w), Inches(h))
                disable_shadow(sh)
                sh.fill.background()
                sh.line.color.rgb = rgb_from_hex(el.get("color"), (255, 59, 48))
                sh.line.width = Pt(max(1.0, float(el.get("sw", 4)) * 0.6))
                if el.get("dashed"):
                    sh.line.dash_style = MSO_LINE.DASH
            elif kind == "image" and el.get("dataUrl"):
                try:
                    raw = base64.b64decode(el["dataUrl"].split(",", 1)[1])
                    add_image_contain(slide, io.BytesIO(raw), x, y, w, h)
                except Exception:
                    pass
            elif kind == "text" and el.get("text"):
                tb = slide.shapes.add_textbox(Inches(x), Inches(y), Inches(w + 0.08), Inches(h + 0.04))
                disable_shadow(tb)
                tf = tb.text_frame
                tf.word_wrap = "\n" in el["text"]
                tf.vertical_anchor = MSO_ANCHOR.TOP
                tf.margin_left = tf.margin_right = tf.margin_top = tf.margin_bottom = 0
                p = tf.paragraphs[0]
                align = el.get("align", "left")
                if align == "center":
                    p.alignment = PP_ALIGN.CENTER
                elif align == "right":
                    p.alignment = PP_ALIGN.RIGHT
                run = p.add_run()
                run.text = el["text"]
                font_px = float(el.get("fontSize", 16))
                # 按实际视口缩放比例精确换算 pt，避免单行大字折行压住下一行
                run.font.size = Pt(max(6.0, min(72.0, font_px * min(sx, sy) * 66.0)))
                run.font.bold = bool(el.get("bold"))
                run.font.color.rgb = rgb_from_hex(el.get("color"), (28, 29, 32))
                set_ea_font(run)

    dst.parent.mkdir(parents=True, exist_ok=True)
    prs.save(str(dst))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("action", choices=["pdf2pptx", "pdf2html", "pptx2pdf", "pptx2html", "html2pptx"])
    ap.add_argument("src")
    ap.add_argument("dst")
    ap.add_argument("--mode", default="editable")
    args = ap.parse_args()

    src, dst = Path(args.src), Path(args.dst)
    try:
        if args.action == "pdf2pptx":
            convert_pdf2pptx(src, dst, args.mode)
        elif args.action == "pdf2html":
            convert_pdf2html(src, dst)
        elif args.action == "pptx2pdf":
            convert_pptx2pdf(src, dst)
        elif args.action == "pptx2html":
            convert_pptx2html(src, dst)
        elif args.action == "html2pptx":
            convert_html2pptx(src, dst)
        print(json.dumps({"ok": True, "output": str(dst)}, ensure_ascii=False))
    except Exception as e:
        print(json.dumps({"ok": False, "error": str(e)}, ensure_ascii=False))
        sys.exit(1)


if __name__ == "__main__":
    main()
