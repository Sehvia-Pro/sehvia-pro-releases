import csv
import json
import re
import sys
from collections import Counter
from pathlib import Path

import pdfplumber


ROOT = Path(sys.argv[1])
OUTPUT = Path(sys.argv[2])
sys.stdout.reconfigure(encoding="utf-8")

POSITION_RE = re.compile(r"^(\d+)\.\s+(.*)$")
DECIMAL_RE = re.compile(r"^-?[\d.]+,\d{2,4}$")
TAX_RE = re.compile(r"^\d+(?:,\d+)?%$")
INVOICE_RE = re.compile(r"R-\d+(?:-\d+)?(?:-S)?")


def read_csv(path: Path) -> list[dict[str, str]]:
    with path.open("r", encoding="utf-8-sig", newline="") as stream:
        return list(csv.DictReader(stream, delimiter=";"))


def extract_pdf(path: Path) -> tuple[str, list[str]]:
    pages: list[str] = []
    with pdfplumber.open(path) as pdf:
        for page in pdf.pages:
            pages.append(page.extract_text() or "")
    text = "\n".join(pages)
    return text, [line.strip() for line in text.splitlines() if line.strip()]


def parse_item_line(line: str) -> dict | None:
    """Parse both historic Papierkram position layouts, with or without unit."""
    position_match = POSITION_RE.match(line)
    if not position_match:
        return None
    position = int(position_match.group(1))
    tokens = position_match.group(2).split()
    if len(tokens) < 5:
        return None

    # The stable part of every exported layout is at the right edge:
    # quantity [optional unit] tax unit-price total.
    total = tokens[-1]
    unit_price = tokens[-2]
    tax = tokens[-3]
    if not (DECIMAL_RE.match(total) and DECIMAL_RE.match(unit_price) and TAX_RE.match(tax)):
        return None

    quantity_index = len(tokens) - 4
    unit = ""
    if quantity_index < 0:
        return None
    if not DECIMAL_RE.match(tokens[quantity_index]):
        unit = tokens[quantity_index]
        quantity_index -= 1
    if quantity_index < 1 or not DECIMAL_RE.match(tokens[quantity_index]):
        return None

    description = " ".join(tokens[:quantity_index]).strip()
    if not description:
        return None
    return {
        "position": position,
        "description": description,
        "quantity": tokens[quantity_index],
        "unit": unit,
        "tax": tax,
        "unitPrice": unit_price,
        "total": total,
        "continuation": [],
        "raw": [line],
    }


def parse_items(lines: list[str]) -> tuple[list[dict], list[str]]:
    items: list[dict] = []
    failures: list[str] = []
    current: dict | None = None
    inside = False
    for line in lines:
        compact_header = re.sub(r"\s+", "", line).casefold()
        if compact_header.startswith("pos.beschreibung"):
            inside = True
            current = None
            continue
        if inside and line.startswith(("Zwischensumme", "Netto")):
            inside = False
            current = None
            continue
        if not inside:
            continue
        parsed = parse_item_line(line)
        if parsed:
            current = parsed
            items.append(current)
            continue
        if re.match(r"^\d+\.\s", line):
            failures.append(line)
            current = None
            continue
        if current is not None:
            if line.startswith(("Hat Ihnen", "Bewerten Sie", "Bankverbindung", "Firma Kontakt")):
                continue
            current["continuation"].append(line)
            current["raw"].append(line)
    return items, failures


contacts_by_number: dict[str, dict] = {}
contact_versions: dict[str, list[dict]] = {}
invoices: list[dict] = []
item_failures: list[dict] = []

for year_dir in sorted(path for path in ROOT.iterdir() if path.is_dir()):
    year = year_dir.name
    contacts_path = year_dir / "CSV" / "Kontakte.csv"
    invoices_path = year_dir / "CSV" / "Rechnungen.csv"
    contacts = read_csv(contacts_path)
    for contact in contacts:
        number = contact.get("Kunden-/Lieferantennr.", "").strip()
        if re.fullmatch(r"(?:K-|P-)?\d+", number, re.IGNORECASE):
            version = {"_sourceYear": year, **contact}
            contact_versions.setdefault(number, []).append(version)
            previous = contacts_by_number.get(number)
            if previous is None:
                contacts_by_number[number] = version
            else:
                # Papierkram's newest contact export is authoritative for changed
                # values; empty newer cells must not erase older known values.
                merged = dict(previous)
                for key, value in version.items():
                    if value not in (None, ""):
                        merged[key] = value
                contacts_by_number[number] = merged

    csv_rows = read_csv(invoices_path)
    csv_by_number = {
        row.get("Rechnungsnr.", "").strip(): row
        for row in csv_rows
        if row.get("Rechnungsnr.", "").strip() not in ("", "Entwurf")
    }
    draft_rows = [
        row for row in csv_rows if row.get("Rechnungsnr.", "").strip() == "Entwurf"
    ]

    for pdf_path in sorted((year_dir / "Rechnungen").glob("*.pdf")):
        text, lines = extract_pdf(pdf_path)
        filename_match = INVOICE_RE.search(pdf_path.name)
        invoice_number = filename_match.group(0) if filename_match else "Entwurf"
        csv_row = csv_by_number.get(invoice_number)
        if csv_row is None and invoice_number == "Entwurf":
            name_fragment = pdf_path.stem.removeprefix("Rechnung_Entwurf_")
            date_match = re.search(r"_(\d{4}-\d{2}-\d{2})$", name_fragment)
            date = date_match.group(1) if date_match else ""
            candidate_name = (
                name_fragment[: -len(date) - 1] if date else name_fragment
            ).replace("_", " ")
            csv_row = next(
                (
                    row
                    for row in draft_rows
                    if row.get("Kunde", "").casefold() == candidate_name.casefold()
                ),
                None,
            )
        items, failures = parse_items(lines)
        if failures:
            item_failures.append(
                {"file": pdf_path.name, "invoiceNo": invoice_number, "lines": failures}
            )
        invoices.append(
            {
                "year": year,
                "file": pdf_path.name,
                "sourcePath": str(pdf_path),
                "invoiceNo": invoice_number,
                "csv": csv_row or {},
                "items": items,
                "rawText": text,
            }
        )

payload = {
    "source": "Papierkram Komplett-Export 2025 und 2026",
    "contacts": contacts_by_number,
    "contactVersions": contact_versions,
    "invoices": invoices,
    "diagnostics": {
        "contactCount": len(contacts_by_number),
        "invoicePdfCount": len(invoices),
        "invoiceCsvMatched": sum(bool(invoice["csv"]) for invoice in invoices),
        "itemCount": sum(len(invoice["items"]) for invoice in invoices),
        "invoicesWithoutItems": sum(not invoice["items"] for invoice in invoices),
        "itemParseFailureCount": sum(len(item["lines"]) for item in item_failures),
        "itemParseFailures": item_failures,
        "invoiceTypes": Counter(
            invoice["csv"].get("Typ", "") for invoice in invoices
        ),
        "invoiceStatuses": Counter(
            invoice["csv"].get("Status", "") for invoice in invoices
        ),
    },
}

OUTPUT.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
print(
    json.dumps(
        {
            key: value
            for key, value in payload["diagnostics"].items()
            if key != "itemParseFailures"
        },
        ensure_ascii=False,
        indent=2,
    )
)
