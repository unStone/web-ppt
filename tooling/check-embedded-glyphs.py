"""用 PDF 实际绘制的 GID 对照源字体轮廓，避免仅凭字体名把回退算作通过。"""
import io
import sys

import pymupdf
from fontTools.pens.recordingPen import DecomposingRecordingPen
from fontTools.ttLib import TTFont


def outline(font, name):
    glyphs = font.getGlyphSet()
    pen = DecomposingRecordingPen(glyphs)
    glyphs[name].draw(pen)
    return pen.value


source = TTFont("tooling/font-glyph-samples/latin.ttf")
for path in sys.argv[1:]:
    with pymupdf.open(path) as document:
        page = document[0]
        (xref,) = [row[0] for row in page.get_fonts() if row[3].split("+")[-1] == "WebPPTGlyphLatin-Regular"]
        actual = TTFont(io.BytesIO(document.extract_font(xref)[3]))
        chars = [(chr(code), gid) for span in page.get_texttrace() for code, gid, *_ in span["chars"]]
        if "".join(char for char, _ in chars) != "ABC":
            raise ValueError((path, chars))
        for char, gid in chars:
            if outline(actual, actual.getGlyphName(gid)) != outline(source, source.getBestCmap()[ord(char)]):
                raise ValueError((path, char, gid))
        print(path, "WebPPTGlyphLatin-Regular", chars, "轮廓一致")
