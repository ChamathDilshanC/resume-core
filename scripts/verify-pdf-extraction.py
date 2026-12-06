"""Cross-check resume PDFs with four independent text extractors.

Usage:
    python scripts/verify-pdf-extraction.py <verification-dir> [--png] [--require-all]

<verification-dir> is the output of scripts/verify-templates.js: for every
<template>.pdf it holds <template>-expect.json with the strings a parser must
find (name, email, phone digits, profile URLs, section headings in order,
project titles, number of bullets).

Each PDF is read with PyMuPDF, pdfplumber, pypdf and Poppler's pdftotext. For
every extractor the script checks that the expected strings are present, that
the section headings come out in the printed order, that one "•" is extracted
per bullet, and that the four extractions agree on the words they contain.
--png writes a 80 dpi preview of every page (<template>-page<N>.png) for
visual review; extraction alone does not prove the layout looks right.
--require-all fails when an extractor is not installed (used in CI).

Only statuses and counts are printed, never resume text, so the output is
safe for public workflow logs. extraction-summary.json holds the same data.
Exit code 1 when any check fails.
"""
import json
import re
import shutil
import subprocess
import sys
from pathlib import Path


def squash(text):
    """Letters and digits only, so line wrapping and spacing do not matter."""
    return re.sub(r"[^a-z0-9@.+#]", "", (text or "").casefold())


def words(text):
    return set(re.findall(r"[a-z0-9]+", (text or "").casefold()))


def extract_pymupdf(path):
    import fitz

    with fitz.open(path) as doc:
        return "\n".join(page.get_text("text", sort=True) for page in doc)


def extract_pdfplumber(path):
    import pdfplumber

    with pdfplumber.open(path) as pdf:
        return "\n".join(page.extract_text() or "" for page in pdf.pages)


def extract_pypdf(path):
    from pypdf import PdfReader

    return "\n".join(page.extract_text() or "" for page in PdfReader(str(path)).pages)


def extract_pdftotext(path):
    if not shutil.which("pdftotext"):
        raise ImportError("pdftotext (poppler-utils) is not on PATH")
    result = subprocess.run(["pdftotext", "-enc", "UTF-8", str(path), "-"], capture_output=True, check=True)
    return result.stdout.decode("utf-8", errors="replace")


EXTRACTORS = {
    "pymupdf": extract_pymupdf,
    "pdfplumber": extract_pdfplumber,
    "pypdf": extract_pypdf,
    "pdftotext": extract_pdftotext,
}


def heading_positions(text, headings):
    """Index of each heading as a line of its own, or -1."""
    lines = [line.strip().casefold() for line in text.splitlines()]
    positions = []
    for heading in headings:
        target = heading.casefold()
        positions.append(next((index for index, line in enumerate(lines) if line == target or line.startswith(target + " ")), -1))
    return positions


def check_text(text, expect):
    flat = squash(text)
    problems = []
    for label, value in (("name", expect["name"]), ("email", expect["email"])):
        if value and squash(value) not in flat:
            problems.append(f"{label} missing")
    if expect["phoneDigits"] and expect["phoneDigits"] not in re.sub(r"\D", "", text):
        problems.append("phone missing")
    for url in expect["profileUrls"]:
        if squash(url) not in flat:
            problems.append("profile URL missing")
    missing_titles = [title for title in expect["projectTitles"] if squash(title) not in flat]
    if missing_titles:
        problems.append(f"{len(missing_titles)} project title(s) missing")
    positions = heading_positions(text, expect["headings"])
    if any(position < 0 for position in positions):
        problems.append(f"{sum(position < 0 for position in positions)} heading(s) not on a line of their own")
    found = [position for position in positions if position >= 0]
    if found != sorted(found):
        problems.append("headings out of order")
    bullets = text.count("•")
    if bullets < expect["bullets"]:
        problems.append(f"{bullets} bullet characters for {expect['bullets']} bullets")
    return problems


def render_previews(path, out_dir):
    import fitz

    with fitz.open(path) as doc:
        for number, page in enumerate(doc, start=1):
            page.get_pixmap(dpi=80).save(out_dir / f"{path.stem}-page{number}.png")
        return len(doc)


def main(argv):
    if not argv or argv[0].startswith("--"):
        raise SystemExit(__doc__)
    out_dir = Path(argv[0]).resolve()
    png = "--png" in argv
    require_all = "--require-all" in argv
    pdfs = sorted(path for path in out_dir.glob("*.pdf") if (out_dir / f"{path.stem}-expect.json").is_file())
    if not pdfs:
        raise SystemExit(f"No <template>.pdf with <template>-expect.json in {out_dir}; run scripts/verify-templates.js first.")

    summary = {"extractors": {}, "templates": {}}
    failed = False
    for name, extractor in EXTRACTORS.items():
        try:
            extractor(pdfs[0])
            summary["extractors"][name] = "available"
        except ImportError as error:
            summary["extractors"][name] = f"not installed ({error})"
            failed = failed or require_all
    print("Extractors: " + ", ".join(f"{name} {state.split(' (')[0]}" for name, state in summary["extractors"].items()))

    for pdf in pdfs:
        expect = json.loads((out_dir / f"{pdf.stem}-expect.json").read_text(encoding="utf-8"))
        result = {"extractors": {}, "agreement": None}
        texts = {}
        for name, extractor in EXTRACTORS.items():
            if summary["extractors"][name] != "available":
                continue
            texts[name] = extractor(pdf)
            problems = check_text(texts[name], expect)
            result["extractors"][name] = problems or "ok"
            failed = failed or bool(problems)
        # The extractors should agree on the words: a word only one of them
        # sees points at a font or encoding problem.
        vocabularies = list(map(words, texts.values()))
        union = set().union(*vocabularies) if vocabularies else set()
        common = set.intersection(*vocabularies) if vocabularies else set()
        agreement = round(len(common) / len(union) * 100, 1) if union else 100.0
        result["agreement"] = agreement
        if agreement < 97:
            failed = True
        if png:
            result["previewPages"] = render_previews(pdf, out_dir)
        summary["templates"][pdf.stem] = result
        statuses = " ".join(f"{name}={'ok' if value == 'ok' else 'FAIL(' + '; '.join(value) + ')'}" for name, value in result["extractors"].items())
        print(f"{pdf.stem:12} word agreement {agreement:5.1f}%  {statuses}")

    (out_dir / "extraction-summary.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")
    if failed:
        print("Extraction verification FAILED.")
        return 1
    print(f"All {len(pdfs)} PDF(s) extract completely and consistently with {sum(v == 'available' for v in summary['extractors'].values())} extractors.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
