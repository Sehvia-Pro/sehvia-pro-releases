import json
import re
import sys
from collections import Counter
from copy import deepcopy
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path


RAW_PATH = Path(sys.argv[1])
OUTPUT_JS = Path(sys.argv[2])
OUTPUT_AUDIT = Path(sys.argv[3])


def money(value: str | int | float | Decimal) -> Decimal:
    raw = str(value or "0").strip().replace("€", "").replace(" ", "")
    if "," in raw:
        raw = raw.replace(".", "").replace(",", ".")
    try:
        return Decimal(raw)
    except Exception:
        return Decimal("0")


def amount(value: Decimal) -> str:
    return format(value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP), "f")


def number(value: str) -> float:
    return float(money(value))


def normalize(value: str) -> str:
    value = str(value or "").casefold()
    value = value.translate(str.maketrans("äöüßéèêáàóòíìúù", "aoubeeeaaooiiuu"))
    return re.sub(r"[^a-z0-9]+", "", value)


def split_street(full: str) -> tuple[str, str]:
    full = str(full or "").strip()
    match = re.match(r"^(.*\D)\s+(\d+[a-zA-Z]?(?:\s*[-/]\s*\d+[a-zA-Z]?)?)$", full)
    if match:
        return match.group(1).strip(), match.group(2).replace(" ", "")
    return full, ""


COMPANY_RE = re.compile(
    r"\b(gmbh|ug|ag|stadtoptiker|optik|friseur|pflege|johanniter|firma|service|e\.v\.)\b",
    re.I,
)


def split_name(name: str, row: dict) -> tuple[str, str]:
    first = row.get("Standard-Ansprechpartner: Vorname", "").strip()
    last = row.get("Standard-Ansprechpartner: Nachname", "").strip()
    if first or last:
        return first, last
    name = name.strip()
    if COMPANY_RE.search(name) or " " not in name:
        return "", name
    first, last = name.rsplit(" ", 1)
    return first, last


def iso_date(value: str) -> str:
    value = str(value or "").strip()
    match = re.match(r"^(\d{2})\.(\d{2})\.(\d{4})$", value)
    return f"{match.group(3)}-{match.group(2)}-{match.group(1)}" if match else value


def contact_from_source(number_: str, row: dict, versions: list[dict]) -> dict:
    name = row.get("Name", "").strip()
    first, last = split_name(name, row)
    street_full = (
        row.get("Straße (Post)", "")
        or row.get("Straße", "")
        or row.get("Straße (Rechnung)", "")
    ).strip()
    street, house_no = split_street(street_full)
    postal = (
        row.get("PLZ (Post)", "")
        or row.get("PLZ", "")
        or row.get("PLZ (Rechnung)", "")
    ).strip()
    city = (
        row.get("Stadt (Post)", "")
        or row.get("Stadt", "")
        or row.get("Stadt (Rechnung)", "")
    ).strip()
    phone = (
        row.get("Telefon", "")
        or row.get("Mobil", "")
        or row.get("Standard-Ansprechpartner: Telefon", "")
        or row.get("Standard-Ansprechpartner: Mobil", "")
    ).strip()
    email = (
        row.get("E-Mail", "")
        or row.get("Standard-Ansprechpartner: E-Mail", "")
    ).strip()
    salutation = row.get("Standard-Ansprechpartner: Anrede", "").strip()
    notes = [
        row.get("Notiz", "").strip(),
        row.get("Standard-Ansprechpartner: Notiz", "").strip(),
    ]
    return {
        "id": number_,
        "customerNo": number_,
        "salutation": salutation,
        "firstName": first,
        "lastName": last,
        "birth": "",
        "phone": phone,
        "email": email,
        "street": street,
        "houseNo": house_no,
        "postalCode": postal,
        "city": city,
        "papierkramName": name,
        "papierkramStreetFull": street_full,
        "papierkramContactNote": " · ".join(note for note in notes if note),
        "papierkramContactJson": json.dumps(row, ensure_ascii=False, separators=(",", ":")),
        "papierkramContactVersionsJson": json.dumps(
            versions, ensure_ascii=False, separators=(",", ":")
        ),
    }


FRAME_RE = re.compile(
    r"\b(fassung|brillenfassung|sonnenbrille|bolon|reebok|reebook|ray[ -]?ban|oakley|nike|"
    r"emporio|superdry|cebe|uvex|prada|polaroid|hechter|esprit|silhouette|hugo boss|"
    r"carbon blade|conductor|tinfoil|hack|bj\s*\d|bt\s*\d|rv\s*\d|rb\s*\d|ea\s*\d)\b",
    re.I,
)
LENS_RE = re.compile(
    r"(o[’'`#]?clever|i[’']?vision|orgalit|brillenglas|\bglas:|gläser|hart\s*(?:r)?set|"
    r"gleitsicht|\bc28\b|readers|\brx\b|vd\s*free|pd\s*free|digital|wellness|einstärk|einschliff|"
    r"\b1[,.](?:5|54|6|67|7|74)\b)",
    re.I,
)
CONTACT_LENS_RE = re.compile(r"biofinity|oasys|kontaktlin", re.I)
SERVICE_RE = re.compile(
    r"rabatt|anfahrt|netzhaut|augeninnendruck|arbeitsleistung|porto|versand|verpackung|"
    r"sehtest|screening|reparatur|einarbeitung|einschleif|augenvorsorge|stellungnahme|"
    r"dienstleistung|beratung|lieferung|etui",
    re.I,
)


def item_text(item: dict) -> str:
    return " ".join(
        [item.get("description", ""), *item.get("continuation", [])]
    ).strip()


def item_kind(item: dict) -> str:
    text = item_text(item)
    if CONTACT_LENS_RE.search(text):
        return "contact-lens"
    if SERVICE_RE.search(text) and not LENS_RE.search(text):
        return "service"
    if LENS_RE.search(text):
        return "lens"
    if FRAME_RE.search(text):
        return "frame"
    return "other"


MULTI_SPLITS = {
    "R-00029": [
        {"label": "Fernbrille", "positions": [1, 2, 5], "shared": [1], "total": "147,00"},
        {"label": "Lesebrille", "positions": [1, 3], "shared": [1], "total": "178,00"},
        {"label": "Sonnenbrille", "positions": [1, 4], "shared": [1], "total": "138,00"},
    ],
    "R-00046": [
        {"label": "Fernbrille 1", "positions": [1, 3], "split": {3: ("2,00", "158,00")}, "total": "296,94"},
        {"label": "Fernbrille 2", "positions": [2, 3], "split": {3: ("2,00", "158,00")}, "adjustment": "-78,94", "adjustmentText": "Zweitbrillenrabatt (14,25%) laut Originalbeleg", "total": "178,06"},
    ],
    "R-00077": [
        {"label": "Fernbrille", "positions": [1, 3], "split": {3: ("2,00", "118,00")}, "total": "227,00"},
        {"label": "Lesebrille", "positions": [2, 3], "split": {3: ("2,00", "118,00")}, "total": "227,00"},
    ],
    "R-00101": [
        {"label": "Bifokalbrille", "positions": [1, 2], "total": "607,00"},
        {"label": "Lesebrille · eigene Fassung", "positions": [3], "total": "159,00"},
    ],
    "R-00107": [
        {"label": "Fernbrille", "positions": [1, 3], "split": {3: ("2,00", "118,00")}, "total": "167,00"},
        {"label": "Lesebrille", "positions": [2, 3], "split": {3: ("2,00", "118,00")}, "total": "207,00"},
    ],
    "R-00130": [
        {"label": "Wellness-Gleitsichtbrille", "positions": [1, 2], "total": "378,00"},
        {"label": "Zweitbrille · eigene Fassung", "positions": [3], "total": "34,50"},
    ],
    "R-00169": [
        {"label": "Gleitsichtbrille 1", "positions": [1, 2, 4], "split": {4: ("2,00", "792,00")}, "total": "990,00"},
        {"label": "Gleitsichtbrille 2", "positions": [3, 4], "split": {4: ("2,00", "792,00")}, "total": "911,00"},
    ],
    "R-00170": [
        {"label": "Fernbrille", "positions": [1, 3], "total": "227,00"},
        {"label": "Lesebrille", "positions": [2, 4], "total": "207,00"},
    ],
    "R-00178": [
        {"label": "Fernbrille", "positions": [1, 3], "total": "268,00"},
        {"label": "Sonnenbrille", "positions": [2, 4], "total": "224,00"},
    ],
    "R-00182": [
        {"label": "Gleitsichtbrille 1 · Gutschrift", "positions": [1, 2, 4], "split": {4: ("-2,00", "-792,00")}, "total": "-990,00"},
        {"label": "Gleitsichtbrille 2 · Gutschrift", "positions": [3, 4], "split": {4: ("-2,00", "-792,00")}, "total": "-911,00"},
    ],
    "R-00200": [
        {"label": "Fernbrille", "positions": [1, 3], "split": {3: ("2,00", "98,00")}, "total": "177,00"},
        {"label": "Lesebrille", "positions": [2, 3, 4], "split": {3: ("2,00", "98,00")}, "total": "49,00"},
    ],
    "R-00204": [
        {"label": "Fernbrille", "positions": [1, 3], "total": "187,00"},
        {"label": "Sonnenbrille", "positions": [2, 4], "total": "217,00"},
    ],
    "R-00210": [
        {"label": "Lesebrille 1", "positions": [1, 3], "split": {3: ("2,00", "118,00")}, "total": "187,00"},
        {"label": "Lesebrille 2", "positions": [2, 3], "split": {3: ("2,00", "118,00")}, "total": "187,00"},
    ],
    "R-00213": [
        {"label": "Fernbrille", "positions": [1, 3], "split": {3: ("2,00", "118,00")}, "total": "237,00"},
        {"label": "Lesebrille", "positions": [2, 3], "split": {3: ("2,00", "118,00")}, "total": "197,00"},
    ],
    "R-00215": [
        {"label": "Fernbrille", "positions": [1, 3], "split": {3: ("2,00", "458,00")}, "total": "587,00"},
        {"label": "Lesebrille", "positions": [2, 3, 4, 5], "split": {3: ("2,00", "458,00")}, "total": "328,00"},
    ],
}


def allocated_groups(invoice: dict) -> list[dict]:
    spec = MULTI_SPLITS.get(invoice["invoiceNo"])
    if not spec:
        return [{"label": invoice["csv"].get("Betreff", "") or "Sonstiges", "items": deepcopy(invoice["items"]), "peculiarities": []}]
    by_position = {item["position"]: item for item in invoice["items"]}
    groups = []
    for group in spec:
        items = []
        peculiarities = [
            f"Sammelrechnung mit {len(spec)} Brillen: als eigener Auftrag {group['label']} übernommen."
        ]
        for position in group["positions"]:
            item = deepcopy(by_position[position])
            if position in group.get("split", {}):
                quantity, total = group["split"][position]
                item["allocatedFromQuantity"] = item["quantity"]
                item["allocatedFromTotal"] = item["total"]
                item["quantity"] = quantity
                item["total"] = total
                peculiarities.append(
                    f"Position {position} wurde mengen- und betragsgenau auf die Brillenaufträge verteilt."
                )
            if position in group.get("shared", []):
                item["sharedAcrossOrders"] = True
            items.append(item)
        adjustment = money(group.get("adjustment", "0"))
        if adjustment:
            peculiarities.append(group.get("adjustmentText", f"Belegkorrektur {amount(adjustment)} €"))
        groups.append({
            "label": group["label"],
            "items": items,
            "peculiarities": peculiarities,
            "targetTotal": money(group.get("total", "0")),
            "adjustment": adjustment,
            "adjustmentText": group.get("adjustmentText", "Papierkram-Belegkorrektur"),
        })
    return groups


EYE_RE = re.compile(r"(?<![\w])(?P<eye>Rechts|Links|R|L)\s*(?:sph\s*)?(?P<sph>[+-]?\d{1,2}(?:[,.]\d{1,2})?)", re.I)
CYL_RE = re.compile(r"cyl\s*(?P<value>[+-]?\d{1,2}(?:[,.]\d{1,2})?)", re.I)
AXIS_RE = re.compile(r"(?:Achse|A)\s*°?\s*(?P<value>\d{1,3})", re.I)
ADD_RE = re.compile(r"ADD\s*(?P<value>[+-]?\d{1,2}(?:[,.]\d{1,2})?)", re.I)


def rx_from_items(items: list[dict]) -> tuple[dict, list[str]]:
    readings = []
    for item in items:
        for line in [item.get("description", ""), *item.get("continuation", [])]:
            matches = list(EYE_RE.finditer(line))
            for index, match in enumerate(matches):
                tail = line[match.end() : matches[index + 1].start() if index + 1 < len(matches) else None]
                cyl = CYL_RE.search(tail)
                axis = AXIS_RE.search(tail)
                add = ADD_RE.search(tail)
                readings.append(
                    {
                        "eye": "r" if match.group("eye").casefold() in ("r", "rechts") else "l",
                        "sph": match.group("sph"),
                        "cyl": cyl.group("value") if cyl else "",
                        "axis": axis.group("value") if axis else "",
                        "add": add.group("value") if add else "",
                        "raw": line,
                    }
                )
    peculiarities = []
    if len(readings) == 2 and readings[0]["eye"] == readings[1]["eye"]:
        original_eye = "R" if readings[0]["eye"] == "r" else "L"
        readings[1]["eye"] = "l" if readings[0]["eye"] == "r" else "r"
        peculiarities.append(
            f'Originalquelle kennzeichnet beide Glaswerte mit „{original_eye}“. Zweiter Wert wurde für die App dem anderen Auge zugeordnet; Originaltext bleibt vollständig erhalten.'
        )
    fields = {}
    used = set()
    for reading in readings:
        eye = reading["eye"]
        if eye in used:
            continue
        used.add(eye)
        fields[eye + "Sph"] = reading["sph"]
        fields[eye + "Cyl"] = reading["cyl"]
        fields[eye + "Axis"] = reading["axis"]
        fields[eye + "Add"] = reading["add"]
    return fields, peculiarities


def base_type(label: str, items: list[dict]) -> tuple[str, str]:
    text = (label + " " + " ".join(item_text(item) for item in items)).casefold()
    if "kontaktlin" in text or any(item_kind(item) == "contact-lens" for item in items):
        return "Kontaktlinsen", "Kontaktlinsen"
    if "reparatur" in text:
        return "Brille", "Reparatur"
    if "arbeitsplatz" in text or "computer" in text or "coputer" in text:
        return "Brille", "Arbeitsplatzbrille"
    if "bifokal" in text or "c28" in text:
        return "Brille", "Bifokalbrille"
    if "gleitsicht" in text or "wellness" in text or "gl free" in text or "vd free" in text:
        return "Brille", "Gleitsichtbrille"
    if "lesebrille" in label.casefold() or "nahbrille" in label.casefold():
        return "Brille", "Lesebrille"
    if "sonnenbrille" in label.casefold() or "sonnebrille" in label.casefold():
        return "Brille", "Fernbrille"
    if "fern" in label.casefold():
        return "Brille", "Fernbrille"
    if any(item_kind(item) in ("frame", "lens") for item in items):
        return "Brille", "Fernbrille"
    return "Sonstiges", "Sonstiges"


def contains_optical_values(items: list[dict]) -> bool:
    text = " ".join(item_text(item) for item in items)
    return bool(EYE_RE.search(text) or re.search(r"\bsph\b|\bcyl\b|\badd\b", text, re.I))


def contact_lens_fields(items: list[dict]) -> dict:
    products = [item for item in items if item_kind(item) == "contact-lens"]
    fields = {}
    for index, item in enumerate(products[:2]):
        side = "R" if index == 0 else "L"
        description = item_text(item)
        fields[f"cl{side}Product"] = description
        values = re.search(
            r"(?P<bc>\d+[.,]\d+)\s+(?P<dia>\d+[.,]\d+)\s+(?P<sph>[+-]?\d+[.,]\d+)\s+(?P<cyl>[+-]?\d+[.,]\d+)\s+(?P<axis>\d{1,3})",
            description,
        )
        if values:
            fields[f"cl{side}Bc"] = values.group("bc")
            fields[f"cl{side}DiaAdd"] = values.group("dia")
            fields[f"cl{side}Sph"] = values.group("sph")
            fields[f"cl{side}Cyl"] = values.group("cyl")
            fields[f"cl{side}Axis"] = values.group("axis")
    if products:
        fields["clProduct"] = " · ".join(item["description"] for item in products)
        fields["contactLensSummary"] = fields["clProduct"]
    return fields


raw = json.loads(RAW_PATH.read_text(encoding="utf-8"))
contacts = {
    number_: contact_from_source(
        number_, row, raw.get("contactVersions", {}).get(number_, [row])
    )
    for number_, row in raw["contacts"].items()
}

orders = []
anomalies = []
classification_counts = Counter()
source_gross = Decimal("0")
allocated_gross = Decimal("0")
split_invoice_count = 0

for invoice_index, invoice in enumerate(raw["invoices"]):
    csv_row = invoice["csv"]
    customer_no = csv_row.get("Kundennummer", "").strip()
    contact = contacts.get(customer_no)
    if contact is None:
        source_name = csv_row.get("Kunde", "").strip()
        first, last = split_name(source_name, {})
        contact = {
            "id": customer_no or f"papierkram-unassigned-{invoice_index + 1}",
            "customerNo": customer_no,
            "salutation": "",
            "firstName": first,
            "lastName": last,
            "birth": "",
            "phone": "",
            "email": "",
            "street": "",
            "houseNo": "",
            "postalCode": "",
            "city": "",
            "papierkramName": source_name,
            "papierkramStreetFull": "",
            "papierkramContactNote": "",
            "papierkramContactJson": "{}",
            "papierkramContactVersionsJson": "[]",
        }
        anomalies.append(f"{invoice['file']}: Kundennummer {customer_no or 'fehlt'} nicht in Kontakte.csv")

    invoice_gross = money(csv_row.get("Brutto", "0"))
    source_gross += invoice_gross
    groups = allocated_groups(invoice)
    if len(groups) > 1:
        split_invoice_count += 1
    group_item_totals = [
        sum((money(item["total"]) for item in group["items"]), Decimal("0"))
        for group in groups
    ]
    group_totals = [
        group.get("targetTotal", invoice_gross if len(groups) == 1 else item_total)
        for group, item_total in zip(groups, group_item_totals)
    ]
    group_sum = sum(group_totals, Decimal("0"))
    if group_sum != invoice_gross:
        anomalies.append(
            f"{invoice['file']}: Positionssumme {amount(group_sum)} weicht von CSV-Brutto {amount(invoice_gross)} ab"
        )

    paid_total = money(csv_row.get("Bezahlt", "0"))
    paid_remaining = paid_total
    for group_index, (group, group_total, group_item_total) in enumerate(
        zip(groups, group_totals, group_item_totals), start=1
    ):
        allocated_gross += group_total
        order_type, glasses_type = base_type(group["label"], group["items"])
        classification_counts[order_type + "/" + glasses_type] += 1
        rx_fields, rx_peculiarities = rx_from_items(group["items"])
        peculiarities = [*group["peculiarities"], *rx_peculiarities]
        total_adjustment = group_total - group_item_total
        if total_adjustment:
            peculiarities.append(
                f"Auftragssumme auf den unveränderten Papierkram-Gesamtbetrag abgeglichen ({amount(total_adjustment)} € Steuer-/Rabattdifferenz gegenüber den sichtbaren Positionssummen)."
            )
        original_subject = csv_row.get("Betreff", "").strip()
        non_prescription = (
            "sonnenbrille" in group["label"].casefold()
            or "sonnebrille" in group["label"].casefold()
        ) and not contains_optical_values(group["items"])
        if non_prescription:
            peculiarities.append("Sonnenbrille ohne Stärke: laut Originalbeleg keine optischen Werte vorhanden.")

        frame_items = [item for item in group["items"] if item_kind(item) == "frame"]
        lens_items = [item for item in group["items"] if item_kind(item) == "lens"]
        service_items = [
            item for item in group["items"] if item_kind(item) not in ("frame", "lens", "contact-lens")
        ]
        frame_total = sum((money(item["total"]) for item in frame_items), Decimal("0"))
        lens_total = sum((money(item["total"]) for item in lens_items), Decimal("0"))
        other_total = group_total - frame_total - lens_total

        if csv_row.get("Status", "") == "Storniert" or csv_row.get("Typ", "") in ("Stornorechnung", "Gutschrift"):
            group_paid = Decimal("0")
            balance = Decimal("0")
        elif group_index == len(groups):
            group_paid = paid_remaining
            balance = group_total - group_paid
        elif invoice_gross:
            group_paid = (paid_total * group_total / invoice_gross).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
            paid_remaining -= group_paid
            balance = group_total - group_paid
        else:
            group_paid = Decimal("0")
            balance = Decimal("0")

        original_position_lines = []
        for item in invoice["items"]:
            original_position_lines.append(
                f"{item['position']}. {item['description']} | Menge {item['quantity']} | USt. {item['tax']} | Einzel {item['unitPrice']} | Gesamt {item['total']}"
                + (" | " + " | ".join(item.get("continuation", [])) if item.get("continuation") else "")
            )
        notes = [
            f"Papierkram-Import 2025/2026 · Originaldatei: {invoice['file']}",
            f"Rechnung: {invoice['invoiceNo']} · Typ: {csv_row.get('Typ', '')} · Status: {csv_row.get('Status', '')}",
            f"Originalbetreff: {original_subject or 'ohne Betreff'}",
        ]
        if csv_row.get("Notiz", "").strip():
            notes.append("Originalnotiz: " + csv_row["Notiz"].strip())
        if peculiarities:
            notes.append("Besonderheiten: " + " ".join(dict.fromkeys(peculiarities)))
        notes.append("Originalpositionen:\n" + "\n".join(original_position_lines or ["keine Position (0,00-€-Dokument)"]))

        invoice_items = []
        for item in group["items"]:
            quantity = number(item["quantity"])
            total = money(item["total"])
            original_unit_price = money(item["unitPrice"])
            unit_price = (total / Decimal(str(quantity))).quantize(Decimal("0.0001")) if quantity else original_unit_price
            invoice_items.append(
                {
                    "kind": item_kind(item),
                    "description": item_text(item),
                    "quantity": quantity,
                    "unit": item.get("unit", ""),
                    "vat": number(item.get("tax", "0").replace("%", "")),
                    "unitPrice": float(unit_price),
                    "originalUnitPrice": item["unitPrice"],
                    "originalTotal": item["total"],
                    "originalPosition": item["position"],
                }
            )
        if total_adjustment:
            invoice_items.append(
                {
                    "kind": "papierkram-reconciliation",
                    "description": group.get("adjustmentText", "Abgleich auf Original-Gesamtbetrag laut Papierkram"),
                    "quantity": 1,
                    "unit": "Beleg",
                    "vat": 0,
                    "unitPrice": float(total_adjustment),
                    "originalTotal": amount(total_adjustment),
                    "originalPosition": 0,
                    "derivedForExactTotal": True,
                }
            )
        if not invoice_items and group_total == 0:
            invoice_items.append(
                {
                    "kind": "document",
                    "description": original_subject or "0,00-€-Dokument ohne Rechnungsposition",
                    "quantity": 1,
                    "unit": "Dokument",
                    "vat": 0,
                    "unitPrice": 0,
                    "originalTotal": "0,00",
                    "originalPosition": 0,
                }
            )

        suffix = f"-{group_index}" if len(groups) > 1 else ""
        stable_no = invoice["invoiceNo"] if invoice["invoiceNo"] != "Entwurf" else f"Entwurf-{invoice['year']}-{invoice_index + 1}"
        order_no = stable_no + suffix
        def rx_detail(side: str) -> str:
            values = [
                ("Sph", rx_fields.get(side + "Sph", "")),
                ("Cyl", rx_fields.get(side + "Cyl", "")),
                ("A", rx_fields.get(side + "Axis", "")),
                ("Add", rx_fields.get(side + "Add", "")),
            ]
            return " · ".join(f"{label} {value}" for label, value in values if value) or "–"
        invoice_json = {
            "invoiceNo": invoice["invoiceNo"],
            "customerNo": customer_no,
            "invoiceDate": iso_date(csv_row.get("Datum", "")),
            "serviceDate": iso_date(csv_row.get("Datum", "")),
            "subject": original_subject,
            "paymentNote": f"Papierkram-Status: {csv_row.get('Status', '')}",
            "email": contact.get("email", ""),
            "customerName": csv_row.get("Kunde", "") or contact.get("papierkramName", ""),
            "street": contact.get("street", ""),
            "houseNo": contact.get("houseNo", ""),
            "postalCode": contact.get("postalCode", ""),
            "city": contact.get("city", ""),
            "details": {
                "glassesType": group["label"],
                "frame": " · ".join(item_text(item) for item in frame_items) or "–",
                "lens": " · ".join(item_text(item) for item in lens_items) or "–",
                "right": rx_detail("r"),
                "left": rx_detail("l"),
            },
            "items": invoice_items,
            "papierkramOriginalGross": csv_row.get("Brutto", ""),
            "papierkramAllocatedGross": amount(group_total),
        }
        fields = {
            "orderNo": order_no,
            "date": iso_date(csv_row.get("Datum", "")),
            "orderType": order_type,
            "glassesType": glasses_type,
            "orderSubtype": group["label"],
            "workflowStatus": (
                "Bezahlt" if csv_row.get("Status", "") == "Bezahlt"
                else "Storniert" if csv_row.get("Status", "") == "Storniert"
                else "Entwurf" if csv_row.get("Status", "") == "Entwurf"
                else "Ausgeliefert"
            ),
            "customerNo": customer_no,
            "customerMasterId": customer_no,
            "salutation": contact.get("salutation", ""),
            "firstName": contact.get("firstName", ""),
            "lastName": contact.get("lastName", ""),
            "birth": contact.get("birth", ""),
            "phone": contact.get("phone", ""),
            "email": contact.get("email", ""),
            "street": contact.get("street", ""),
            "houseNo": contact.get("houseNo", ""),
            "postalCode": contact.get("postalCode", ""),
            "city": contact.get("city", ""),
            "frame": " · ".join(item_text(item) for item in frame_items),
            "frameModel": " · ".join(item_text(item) for item in frame_items),
            "manualLensName": " · ".join(item_text(item) for item in lens_items),
            "lensType": "manual" if lens_items else "",
            "lensLine": "manual" if lens_items else "",
            "framePrice": amount(frame_total),
            "lensPrice": amount(lens_total),
            "otherPrice": amount(other_total),
            "totalPrice": amount(group_total),
            "deposit": amount(group_paid),
            "balance": amount(max(Decimal("0"), balance)),
            "orderNotes": "\n".join(notes),
            "invoiceJson": json.dumps(invoice_json, ensure_ascii=False, separators=(",", ":")),
            "papierkramImported": "1",
            "papierkramInvoiceNo": invoice["invoiceNo"],
            "papierkramInvoiceFile": invoice["file"],
            "papierkramInvoiceGroup": str(group_index),
            "papierkramInvoiceStatus": csv_row.get("Status", ""),
            "papierkramInvoiceType": csv_row.get("Typ", ""),
            "papierkramInvoiceCsvJson": json.dumps(csv_row, ensure_ascii=False, separators=(",", ":")),
            "papierkramPositionsJson": json.dumps(invoice["items"], ensure_ascii=False, separators=(",", ":")),
            "papierkramAllocatedPositionsJson": json.dumps(group["items"], ensure_ascii=False, separators=(",", ":")),
            "papierkramNonPrescription": "1" if non_prescription else "",
            "nonPrescriptionGlasses": "1" if non_prescription else "",
            **rx_fields,
            **contact_lens_fields(group["items"]),
        }
        status = "draft" if csv_row.get("Status", "") == "Entwurf" else "completed"
        updated_at = (fields["date"] or f"{invoice['year']}-01-01") + "T12:00:00.000Z"
        orders.append(
            {
                "id": f"papierkram-{invoice['year']}-{normalize(stable_no)}-{group_index}",
                "status": status,
                "workflowStatus": fields["workflowStatus"],
                "updatedAt": updated_at,
                "completedAt": updated_at if status == "completed" else "",
                "data": {
                    "schemaVersion": 31,
                    "fields": fields,
                    "checks": {
                        "id:ownFrame": any("eigene" in item_text(item).casefold() or "kundenfassung" in item_text(item).casefold() or "bestehende fassung" in item_text(item).casefold() for item in group["items"]),
                        "id:nonPrescriptionGlasses": non_prescription,
                    },
                    "results": {},
                    "level": 0,
                    "eye": "R",
                    "recordId": f"papierkram-{invoice['year']}-{normalize(stable_no)}-{group_index}",
                },
            }
        )

audit = {
    "sourceContacts": len(raw["contacts"]),
    "sourceContactVersions": sum(len(value) for value in raw.get("contactVersions", {}).values()),
    "sourceInvoicePdfs": len(raw["invoices"]),
    "sourceInvoiceItems": sum(len(invoice["items"]) for invoice in raw["invoices"]),
    "generatedOrders": len(orders),
    "splitInvoices": split_invoice_count,
    "sourceGrossSum": amount(source_gross),
    "allocatedOrderGrossSum": amount(allocated_gross),
    "grossReconciled": source_gross == allocated_gross,
    "classifications": dict(sorted(classification_counts.items())),
    "nonPrescriptionSunglasses": sum(
        order["data"]["fields"]["nonPrescriptionGlasses"] == "1" for order in orders
    ),
    "anomalyCount": len(anomalies),
    "anomalies": anomalies,
}

payload = {
    "version": "2026-08-20-v1",
    "contacts": list(contacts.values()),
    "orders": orders,
    "audit": audit,
}
OUTPUT_JS.write_text(
    "window.SEHVIA_PAPIERKRAM_IMPORT="
    + json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    + ";\n",
    encoding="utf-8",
)
OUTPUT_AUDIT.write_text(json.dumps(audit, ensure_ascii=False, indent=2), encoding="utf-8")
print(json.dumps(audit, ensure_ascii=False, indent=2))
