"""Renders the explanation Markdown (a small, fixed subset) to PDF with cover, contents, page numbers,
headers, footers, tables, diagrams and screenshots.

    .venv/Scripts/python scripts/build-report-pdf.py
"""
import re
import sys
from pathlib import Path

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.lib.utils import ImageReader
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import (
    BaseDocTemplate,
    CondPageBreak,
    Frame,
    Image,
    KeepTogether,
    NextPageTemplate,
    PageBreak,
    PageTemplate,
    Paragraph,
    Preformatted,
    Spacer,
    Table,
    TableStyle,
)
from reportlab.platypus.tableofcontents import TableOfContents

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "reports/project-explanation/StreamSphere_Complete_Project_Explanation.md"
TARGET = SOURCE.with_suffix(".pdf")

FONTS = Path("C:/Windows/Fonts")
if (FONTS / "calibri.ttf").exists():
    for name, file in [("Body", "calibri.ttf"), ("Body-Bold", "calibrib.ttf"), ("Body-Italic", "calibrii.ttf"), ("Body-BoldItalic", "calibriz.ttf"), ("Mono", "consola.ttf")]:
        pdfmetrics.registerFont(TTFont(name, str(FONTS / file)))
    pdfmetrics.registerFontFamily("Body", normal="Body", bold="Body-Bold", italic="Body-Italic", boldItalic="Body-BoldItalic")
    BODY, BOLD, MONO = "Body", "Body-Bold", "Mono"
else:
    BODY, BOLD, MONO = "Helvetica", "Helvetica-Bold", "Courier"

NAVY, BLUE, GREY = colors.HexColor("#0f172a"), colors.HexColor("#0369a1"), colors.HexColor("#64748b")
base = ParagraphStyle("base", fontName=BODY, fontSize=10.5, leading=14.5, textColor=NAVY, spaceAfter=6)
H2 = ParagraphStyle("H2", parent=base, fontName=BOLD, fontSize=17, leading=21, textColor=BLUE, spaceBefore=12, spaceAfter=8)
H3 = ParagraphStyle("H3", parent=base, fontName=BOLD, fontSize=12.5, leading=16, spaceBefore=8, spaceAfter=5)
CELL = ParagraphStyle("cell", parent=base, fontSize=9, leading=11.5, spaceAfter=0)
HEAD = ParagraphStyle("head", parent=CELL, fontName=BOLD, textColor=colors.white)
BULLET = ParagraphStyle("bullet", parent=base, leftIndent=16, bulletIndent=4, spaceAfter=2)
CODE = ParagraphStyle("code", fontName=MONO, fontSize=8.5, leading=11,
    textColor=NAVY, backColor=colors.HexColor("#f1f5f9"), borderPadding=6, spaceBefore=6, spaceAfter=12, leftIndent=6)
CAPTION = ParagraphStyle("caption", parent=base, fontSize=8.5, textColor=GREY, alignment=1, spaceAfter=10)
WIDTH = A4[0] - 36 * mm


def inline(text):
    text = text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    text = re.sub(r"`([^`]+)`", rf'<font face="{MONO}" size="-1">\1</font>', text)
    text = re.sub(r"\*\*([^*]+)\*\*", r"<b>\1</b>", text)
    return text


def table(rows):
    cols = len(rows[0])
    # Column widths follow the longest cell, bounded so narrow columns stay readable.
    weight = [max(6, min(48, max(len(r[i]) for r in rows))) for i in range(cols)]
    widths = [WIDTH * w / sum(weight) for w in weight]
    longest = [max((pdfmetrics.stringWidth(word.strip("`*"), BOLD, 9) for r in rows for word in r[i].split()), default=0) + 12 for i in range(cols)]
    for i in range(cols):
        if widths[i] < longest[i]:
            need = longest[i] - widths[i]
            donor = max(range(cols), key=lambda j: widths[j] - longest[j])
            widths[donor] -= need
            widths[i] += need
    data = [[Paragraph(inline(c), HEAD if n == 0 else CELL) for c in r] for n, r in enumerate(rows)]
    t = Table(data, colWidths=widths, repeatRows=1, spaceBefore=4, spaceAfter=10)
    t.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, 0), BLUE), ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#f1f5f9")]),
                           ("GRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#cbd5e1")), ("VALIGN", (0, 0), (-1, -1), "TOP"),
                           ("LEFTPADDING", (0, 0), (-1, -1), 5), ("RIGHTPADDING", (0, 0), (-1, -1), 5)]))
    return t


figure_count = 0


def figure(caption, path):
    global figure_count
    file = (SOURCE.parent / path).resolve()
    if not file.exists():
        sys.exit(f"missing image: {path}")
    figure_count += 1
    w, h = ImageReader(str(file)).getSize()
    scale = min(WIDTH / w, 110 * mm / h)
    img = Image(str(file), width=w * scale, height=h * scale)
    return KeepTogether([img, Spacer(1, 3), Paragraph(f"Figure {figure_count}: {inline(caption)}", CAPTION)])


def parse(markdown):
    lines, story, i = markdown.split("\n"), [], 0
    while i < len(lines):
        line = lines[i]
        if line.startswith("## "):
            story += [CondPageBreak(70 * mm), Paragraph(inline(line[3:]), H2)]
        elif line.startswith("### "):
            story += [CondPageBreak(35 * mm), Paragraph(inline(line[4:]), H3)]
        elif line.startswith("!["):
            m = re.match(r"!\[(.*?)\]\((.*?)\)", line)
            story.append(figure(m[1], m[2]))
        elif line.startswith("```"):
            block = []
            i += 1
            while not lines[i].startswith("```"):
                block.append(lines[i])
                i += 1
            story.append(Preformatted("\n".join(block), CODE))
        elif line.startswith("|"):
            rows = []
            while i < len(lines) and lines[i].startswith("|"):
                cells = [c.strip() for c in lines[i].strip().strip("|").split("|")]
                if not all(re.fullmatch(r":?-+:?", c) for c in cells):
                    rows.append(cells)
                i += 1
            story.append(table(rows))
            continue
        elif re.match(r"(- |\d+\. )", line):
            m = re.match(r"(-|\d+\.) (.*)", line)
            story.append(Paragraph(inline(m[2]), BULLET, bulletText="•" if m[1] == "-" else m[1]))
        elif line.strip():
            story.append(Paragraph(inline(line), base))
        i += 1
    return story


class Doc(BaseDocTemplate):
    def afterFlowable(self, flowable):
        if isinstance(flowable, Paragraph) and flowable.style.name in ("H2", "H3"):
            level = 0 if flowable.style.name == "H2" else 1
            text = flowable.getPlainText()
            key = f"h{abs(hash(text))}"
            self.canv.bookmarkPage(key)
            self.canv.addOutlineEntry(text, key, level=level, closed=level == 0)
            self.notify("TOCEntry", (level, text, self.page, key))


def main():
    raw = SOURCE.read_text(encoding="utf-8")
    _, front, body = raw.split("---\n", 2)
    meta = dict(line.split(": ", 1) for line in front.strip().split("\n"))

    def cover(c, doc):
        w, h = A4
        c.setFillColor(NAVY)
        c.rect(0, h - 120 * mm, w, 120 * mm, fill=1, stroke=0)
        c.setFillColor(colors.HexColor("#38bdf8"))
        c.setFont(BOLD, 46)
        c.drawString(18 * mm, h - 55 * mm, meta["title"])
        c.setFillColor(colors.white)
        c.setFont(BODY, 15)
        c.drawString(18 * mm, h - 70 * mm, meta["subtitle"])
        c.setFont(BODY, 11)
        c.drawString(18 * mm, h - 80 * mm, meta["meta"])
        c.drawString(18 * mm, h - 100 * mm, "Complete Project Explanation")
        y = h - 138 * mm
        for heading, text in [("Summary", meta["summary"]), ("Technologies", meta["tech"]), ("Completion date", meta["date"]),
                              ("Important", "Synthetic data and test media only. CDN, payments and e-mail are mocks. Signed URLs are not DRM. Nothing is deployed.")]:
            for flow in (Paragraph(heading, H3), Paragraph(text, base)):
                _, used = flow.wrap(WIDTH, 100 * mm)
                y -= used + flow.getSpaceBefore()
                flow.drawOn(c, 18 * mm, y)
                y -= flow.getSpaceAfter()

    def page(c, doc):
        w, h = A4
        c.setFont(BODY, 8.5)
        c.setFillColor(GREY)
        c.drawString(18 * mm, h - 12 * mm, "StreamSphere — Complete Project Explanation")
        c.drawRightString(w - 18 * mm, h - 12 * mm, "Project 14")
        c.drawString(18 * mm, 10 * mm, "Educational project · synthetic data · not deployed")
        c.drawRightString(w - 18 * mm, 10 * mm, f"Page {doc.page}")
        c.setStrokeColor(colors.HexColor("#cbd5e1"))
        c.line(18 * mm, h - 14 * mm, w - 18 * mm, h - 14 * mm)
        c.line(18 * mm, 14 * mm, w - 18 * mm, 14 * mm)

    doc = Doc(str(TARGET), pagesize=A4, title="StreamSphere — Complete Project Explanation", author="StreamSphere project", leftMargin=18 * mm, rightMargin=18 * mm)
    frame = Frame(18 * mm, 18 * mm, WIDTH, A4[1] - 36 * mm, id="main", leftPadding=0, rightPadding=0)
    doc.addPageTemplates([PageTemplate(id="cover", frames=[frame], onPage=cover), PageTemplate(id="body", frames=[frame], onPage=page)])
    toc = TableOfContents(dotsMinLevel=0)
    toc.levelStyles = [ParagraphStyle("t0", parent=base, fontName=BOLD, fontSize=10, leading=13, spaceAfter=1),
                       ParagraphStyle("t1", parent=base, fontSize=8.5, leading=10.5, leftIndent=14, spaceAfter=0)]
    story = [NextPageTemplate("body"), Spacer(1, 1), PageBreak(), Paragraph("Table of Contents", ParagraphStyle("toctitle", parent=H2)), toc, PageBreak()]
    story += parse(body)
    doc.multiBuild(story)

    import pymupdf

    with pymupdf.open(TARGET) as pdf:
        print(f"{TARGET.name}: {pdf.page_count} pages, {TARGET.stat().st_size / 1e6:.1f} MB, {figure_count} figures")


if __name__ == "__main__":
    main()
