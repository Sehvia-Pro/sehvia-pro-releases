import json
import sys
from collections import Counter, defaultdict
from decimal import Decimal
from pathlib import Path


def money(value):
    raw = str(value or "0").replace("€", "").replace(" ", "")
    if "," in raw:
        raw = raw.replace(".", "").replace(",", ".")
    return Decimal(raw or "0")


raw = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
script = Path(sys.argv[2]).read_text(encoding="utf-8").strip()
prefix = "window.SEHVIA_PAPIERKRAM_IMPORT="
assert script.startswith(prefix) and script.endswith(";")
payload = json.loads(script[len(prefix) : -1])

errors = []


def check(condition, message):
    if not condition:
        errors.append(message)


check(len(payload["contacts"]) == len(raw["contacts"]) == 199, "Kontaktanzahl stimmt nicht")
check(len(raw["invoices"]) == 307, "PDF-Rechnungsanzahl stimmt nicht")
check(sum(len(invoice["items"]) for invoice in raw["invoices"]) == 636, "Positionsanzahl stimmt nicht")
check(len(payload["orders"]) == 323, "Erwartete Auftragsanzahl 323 stimmt nicht")
check(len({order["id"] for order in payload["orders"]}) == len(payload["orders"]), "Doppelte Import-IDs")

contacts = {contact["customerNo"]: contact for contact in payload["contacts"]}
for number, source in raw["contacts"].items():
    target = contacts.get(number)
    check(target is not None, f"Kontakt {number} fehlt")
    if target:
        check(json.loads(target["papierkramContactJson"]) == source, f"Kontaktrohdatensatz {number} verändert")
        check(
            json.loads(target["papierkramContactVersionsJson"]) == raw["contactVersions"][number],
            f"Kontaktversionen {number} verändert",
        )

by_file = defaultdict(list)
for order in payload["orders"]:
    fields = order["data"]["fields"]
    source_status = fields["papierkramInvoiceStatus"]
    expected_workflow = (
        "Bezahlt" if source_status == "Bezahlt"
        else "Entwurf" if source_status == "Entwurf"
        else "Ausgeliefert"
    )
    check(
        order["workflowStatus"] == fields["workflowStatus"] == expected_workflow,
        f"Papierkram-Zahlungsstatus wurde als Auftragsstatus umgedeutet: {order['id']}",
    )
    by_file[fields["papierkramInvoiceFile"]].append(order)
    check(fields["papierkramInvoiceNo"] == json.loads(fields["invoiceJson"])["invoiceNo"], f"Rechnungsnummer inkonsistent: {order['id']}")
    check(fields["customerNo"] == json.loads(fields["invoiceJson"])["customerNo"], f"Kundennummer inkonsistent: {order['id']}")
    invoice_data = json.loads(fields["invoiceJson"])
    invoice_sum = sum(
        (Decimal(str(item["quantity"])) * Decimal(str(item["unitPrice"])) for item in invoice_data["items"]),
        Decimal("0"),
    )
    check(abs(invoice_sum - money(fields["totalPrice"])) <= Decimal("0.01"), f"Rechnungssumme im Auftrag weicht ab: {order['id']}")
    original_items = json.loads(fields["papierkramPositionsJson"])
    for item in original_items:
        raw_text = item["description"]
        check(raw_text in fields["orderNotes"], f"Originalposition fehlt in Bemerkung: {order['id']} / {raw_text}")
    if fields["nonPrescriptionGlasses"] == "1":
        check(not fields.get("rSph") and not fields.get("lSph"), f"Sonnenbrille ohne Stärke enthält optische Werte: {order['id']}")

check(len(by_file) == len(raw["invoices"]), "Nicht jedes PDF ist einem Auftrag zugeordnet")
for invoice in raw["invoices"]:
    mapped = by_file.get(invoice["file"], [])
    check(bool(mapped), f"PDF fehlt: {invoice['file']}")
    if not mapped:
        continue
    source_csv = invoice["csv"]
    total = sum((money(order["data"]["fields"]["totalPrice"]) for order in mapped), Decimal("0"))
    check(total == money(source_csv.get("Brutto", "0")), f"Belegsumme nicht exakt: {invoice['file']}")
    for order in mapped:
        fields = order["data"]["fields"]
        check(json.loads(fields["papierkramInvoiceCsvJson"]) == source_csv, f"CSV-Zeile verändert: {invoice['file']}")
        check(json.loads(fields["papierkramPositionsJson"]) == invoice["items"], f"PDF-Positionen verändert: {invoice['file']}")
        check(fields["papierkramInvoiceNo"] == invoice["invoiceNo"], f"Rechnungsnummer verändert: {invoice['file']}")

status_counts = Counter(order["status"] for order in payload["orders"])
check(status_counts["draft"] == 3, "Es müssen genau drei Papierkram-Entwürfe erhalten sein")
check(payload["audit"]["grossReconciled"] is True, "Gesamtsumme ist nicht abgeglichen")
check(payload["audit"]["anomalyCount"] == 0, "Audit meldet offene Anomalien")

result = {
    "ok": not errors,
    "errors": errors,
    "contacts": len(payload["contacts"]),
    "invoices": len(by_file),
    "orders": len(payload["orders"]),
    "drafts": status_counts["draft"],
    "nonPrescriptionSunglasses": payload["audit"]["nonPrescriptionSunglasses"],
    "gross": payload["audit"]["allocatedOrderGrossSum"],
}
print(json.dumps(result, ensure_ascii=False, indent=2))
if errors:
    raise SystemExit(1)
