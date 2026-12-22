import sys
from pathlib import Path
import pymupdf

for mode in ('notes','outline'):
    with pymupdf.open(Path(sys.argv[1]) / (mode + '.pdf')) as pdf:
        assert len(pdf)==1
        page=pdf[0]
        assert abs(page.rect.width-595.28)<0.1 and abs(page.rect.height-841.89)<0.1
        text=page.get_text()
        needle='Review' if mode=='notes' else 'ABC'
        assert needle in text and page.search_for(needle), (mode,text)
        print(mode, page.rect, repr(text))
