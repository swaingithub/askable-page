"""Puts the pages together. Needs only Python, no packages.

    python build.py            writes site/index.html (the tool) and site/example.html
    python build.py --check    builds and checks, writes nothing
"""

import base64
import gzip
import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
SRC, VENDOR, EXAMPLE = HERE / "src", HERE / "vendor", HERE / "example"


def packed(path: Path) -> str:
    return base64.b64encode(path.read_bytes()).decode()


def as_json(data: dict) -> str:
    # "<" can't end the script it stands in, whatever a document says.
    return json.dumps(data, ensure_ascii=False).replace("<", "\\u003c")


def fill(page: str, parts: dict[str, str]) -> str:
    return re.sub(r"\{\{(\w+)\}\}", lambda found: parts.get(found[1], found[0]), page)


def template() -> str:
    """The page that readers get, with places for the document."""
    return fill((SRC / "page.html").read_text("utf-8"), {
        "MINDJS": (SRC / "mind.js").read_text("utf-8"),
        "SEARCH": (SRC / "search.js").read_text("utf-8"), "SCRIPT": (SRC / "page.js").read_text("utf-8")})


def tool() -> str:
    return fill((SRC / "maker.html").read_text("utf-8"), {
        "SCRIPT": (SRC / "maker.js").read_text("utf-8"),
        "MINDJS": (SRC / "mind.js").read_text("utf-8"), "MIND": packed(VENDOR / "minilm.gz"),
        "SHARED": as_json(json.loads((SRC / "shared.json").read_text("utf-8"))),
        "WORDS": (VENDOR / "words.txt").read_text("utf-8").strip(),
        "VECTORS": packed(VENDOR / "words.vectors.gz"),
        "PAGE": base64.b64encode(template().encode()).decode(),
        "PDF": packed(VENDOR / "pdf.mjs.gz"), "PDFWORKER": packed(VENDOR / "pdf.worker.mjs.gz"),
        "LIBRARY": packed(VENDOR / "web-llm.js.gz"),
    })


def example() -> str:
    """A finished page, for the live demo."""
    data = json.loads((EXAMPLE / "rental-agreement.json").read_text("utf-8"))
    data["words"] = data["words"].split(" ")
    vectors = gzip.decompress((EXAMPLE / "rental-agreement.vectors.gz").read_bytes())
    minds = gzip.decompress((EXAMPLE / "rental-agreement.minds.gz").read_bytes())
    shared = json.loads((SRC / "shared.json").read_text("utf-8"))
    assert len(minds) == len(data["lines"]) * 384
    assert len(vectors) == len(data["words"]) * shared["size"]
    return fill(template(), {
        "TITLE": data["title"], "DATA": as_json(shared | data),
        "VECTORS": base64.b64encode(vectors).decode(),
        "MINDS": base64.b64encode(minds).decode(), "MIND": packed(VENDOR / "minilm.gz"),
        "ORIGINAL": f"application/pdf|{packed(EXAMPLE / 'rental-agreement.pdf')}",
        "LIBRARY": packed(VENDOR / "web-llm.js.gz"),
    })


def check(name: str, page: str) -> None:
    ends = page.count("</script>")
    assert not re.search(r"\{\{[A-Z]+\}\}", page.split('id="page"')[0]), f"{name}: a place is empty"
    assert ends == page.count("<script"), f"{name}: a script doesn't end where it should"
    assert "default-src 'none'" in page, f"{name}: the rule against sending is missing"


if __name__ == "__main__":
    for name, page in (("index.html", tool()), ("example.html", example())):
        check(name, page)
        if "--check" not in sys.argv:
            (HERE / "site").mkdir(exist_ok=True)
            (HERE / "site" / name).write_text(page, "utf-8")
            if name == "index.html":  # the picture that a shared link shows
                (HERE / "site" / "preview.png").write_bytes((HERE / "docs" / "preview.png").read_bytes())
        print(f"{name}: {len(page.encode()) / 1e6:.1f} MB")
