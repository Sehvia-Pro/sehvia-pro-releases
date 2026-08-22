# SehVia – kanonisches Domänenmodell

Status: Architekturvertrag für die Zielimplementierung, Stand 2026-08-22. Dieses Dokument beschreibt das Sollmodell. Es behauptet ausdrücklich **nicht**, dass der aktuelle Browser-Checkpoint dieses Modell bereits vollständig persistiert oder erzwingt.

Die Schlüsselwörter **MUSS**, **DARF NICHT**, **SOLL** und **KANN** sind normativ. Zustandsübergänge stehen ergänzend in [STATE_MACHINES.md](STATE_MACHINES.md).

## 1. Quellen und überprüfter Ist-Stand

Primäre Anforderungsquelle ist der Masterauftrag in
`C:\Users\konta\.codex\attachments\5f6db9c4-901e-43fb-bba3-dc8cd551db1b\pasted-text-1.txt`, insbesondere:

- §§ 3–5, Zeilen 129–248: Entitäten, Identitäten und Relationen;
- §§ 6–10, Zeilen 262–401: Customer-SSOT, Billing Party, Dubletten und Merge;
- §§ 12–20, Zeilen 419–636: Appointment und versionierte Refraktion;
- §§ 22–36, Zeilen 660–1077: getrennte Order-/Fulfilment-Dimensionen, Erstellung, Bestätigung, Duplizieren, Revisionen, Positionen und Preis-Snapshots;
- §§ 38–48, Zeilen 1104–1364: Dokument-, Rechnungs- und Zahlungsmodell;
- §§ 68–75, Zeilen 1774–1955: Communication, Audit, Idempotenz, Konkurrenz und referenzielle Integrität;
- § 99, Zeilen 2521–2541: Auftrag für dieses Dokument;
- §§ 118–119, Zeilen 3173–3225: Ende-zu-Ende-Kette und zentrale Trennungsregeln.

Relevante Evidenz aus dem aktuellen Checkpoint:

- Die heutige zentrale Domain fasst neun deutsche Werte in einem `workflowStatus` zusammen und führt daneben nur einen einfachen Zahlungsstatus: [sehvia-domain.js, Statuskatalog](../../browser_test_merge_31042/sehvia-domain.js#L111), [Aliases](../../browser_test_merge_31042/sehvia-domain.js#L171).
- `normalizeOrder` spiegelt denselben Workflowwert top-level und in `data.fields` und reduziert den technischen Marker auf `draft/completed`: [sehvia-domain.js](../../browser_test_merge_31042/sehvia-domain.js#L405).
- Der Browser speichert Aufträge als Array von JSON-Blobs in einem IndexedDB-Key-Value-Store: [index.html](../../browser_test_merge_31042/index.html#L1046), [Schreibpfad](../../browser_test_merge_31042/index.html#L1063).
- Kundenstammdaten liegen separat in `localStorage`; Kundennummer und technische Kundenkennung sind heute häufig identisch: [sehvia-app.js](../../browser_test_merge_31042/sehvia-app.js#L164), [Laden/Normalisieren](../../browser_test_merge_31042/sehvia-app.js#L168).
- SimplyBook-Buchungen werden als Providerobjekte normalisiert, sind aber noch keine kanonisch persistierten Appointments: [sehvia-app.js](../../browser_test_merge_31042/sehvia-app.js#L943), [Buchungsnormalisierung](../../browser_test_merge_31042/sehvia-app.js#L952).
- Rechnungssnapshot und Rechnungskennung sind heute in den Auftrag eingebettet: [sehvia-domain.js](../../browser_test_merge_31042/sehvia-domain.js#L1392), [sehvia-app.js](../../browser_test_merge_31042/sehvia-app.js#L1079).

Diese Ist-Strukturen sind Migrationsquellen, nicht das Zielmodell.

## 2. Domänengrenzen und Grundsätze

1. Eine fachliche Tatsache hat genau eine kanonische Quelle.
2. Relationen verwenden ausschließlich unveränderliche technische IDs.
3. Öffentliche Nummern, Namen, E-Mail-Adressen oder externe Provider-IDs sind keine relationalen Primärschlüssel.
4. Order-Lifecycle, Fulfilment, Invoice, Payment, Document und Appointment sind voneinander getrennte Zustandsdimensionen.
5. Eine Anzeigephase ist eine reine Projektion; sie wird nicht als zusätzlicher editierbarer Status persistiert.
6. Historische kaufmännische, optische und dokumentarische Inhalte werden versioniert oder als unveränderlicher Snapshot gespeichert.
7. Kritische Commands sind idempotent, versionsgeprüft, atomar und erzeugen append-only AuditEvents.
8. Inkonsistente Legacydaten werden markiert und bewusst migriert; unbekannte Werte werden nicht still ersetzt.

## 3. Identitätsarchitektur

### 3.1 Technische IDs

`TechnicalId` ist ein opaker, global ausreichend eindeutiger, nach Erstellung unveränderlicher String. Die konkrete Erzeugungsstrategie ist Entscheidung [O-01](#11-offene-entscheidungen). Eine technische ID:

- wird genau einmal erzeugt und nie recycelt;
- bleibt bei Änderung einer öffentlichen Nummer unverändert;
- wird in allen Fremdschlüsseln und Domain-Events verwendet;
- darf weder Personenmerkmale noch laufende fachliche Bedeutung kodieren;
- bleibt auch nach Archivierung, Storno oder Merge reserviert.

| Entität | Technische ID | Öffentliche/fachliche Nummer |
|---|---|---|
| Customer | `customer_id` | `customer_number` (optional, eindeutig) |
| CustomerAddress | `customer_address_id` | keine |
| ContactPoint | `contact_point_id` | keine |
| Appointment | `appointment_id` | optional `appointment_number` |
| AppointmentService | `appointment_service_id` | stabiler konfigurierter `service_code` |
| AppointmentLocation | `appointment_location_id` | optionaler `location_code` |
| Refraction | `refraction_id` | keine |
| RefractionVersion | `refraction_version_id` | `version_number` nur innerhalb einer Refraction |
| Order | `order_id` | `order_number` (eindeutig) |
| OrderRevision | `order_revision_id` | `revision_number` nur innerhalb einer Order |
| OrderItem | `order_item_id` | optionale Positionsnummer innerhalb der Revision |
| Fulfilment | `fulfilment_id` | keine |
| Product | `product_id` | `product_code` innerhalb eines Katalogprofils |
| Frame | `frame_id` | Hersteller-/Modellnummer als Attribut, nicht als ID |
| LensConfiguration | `lens_configuration_id` | optionale Konfigurationsbezeichnung |
| ServiceItem | `service_item_id` | `service_code` innerhalb eines Katalogprofils |
| Document | `document_id` | optionale typbezogene Dokumentnummer |
| OrderConfirmation | `document_id` des Document-Subtyps | Dokumentrevision; keine eigene Auftragsnummer |
| Invoice | `invoice_id` | `invoice_number`, bis Finalisierung optional |
| InvoiceLine | `invoice_line_id` | Positionsnummer innerhalb der Invoice |
| BillingParty | `billing_party_id` | keine |
| Payment | `payment_id` | optionale externe/angezeigte Referenz |
| Refund | `refund_id` | optionale externe/angezeigte Referenz |
| Communication | `communication_id` | keine |
| AuditEvent | `event_id` | keine |
| ExternalSyncRecord | `external_sync_record_id` | `(provider, external_id)` |
| ConfigurationProfile | `configuration_profile_id` | `profile_code + version` |

### 3.2 Öffentliche Nummern

Öffentliche Nummern sind normalisierte Strings und unterliegen pro Nummernprofil einer Unique-Constraint. Sie:

- werden über eine atomare Nummernvergabe reserviert;
- werden nie anhand von `max + 1` ohne Transaktion in mehreren Clients vergeben;
- werden nach Ausgabe/Reservierung nicht wiederverwendet, auch nicht nach Storno oder Papierkorb;
- werden bei historischen Datensätzen niemals automatisch umnummeriert;
- dürfen als Such- und Anzeigeattribut, aber nicht als einziger Fremdschlüssel dienen.

Der aktuelle Checkpoint besitzt feste Startwerte und Präfixe (`order`, `invoice`, `quote`, `customer`) in [sehvia-domain.js](../../browser_test_merge_31042/sehvia-domain.js#L1133). Diese Werte bleiben bis zur Freigabe eines versionierten `NumberingProfile` Legacykonfiguration und sind kein Beleg für ein freigegebenes Produktionsschema.

### 3.3 Externe Identitäten

Eine Provider-ID wird ausschließlich in `ExternalSyncRecord` gespeichert:

```text
ExternalSyncRecord {
  external_sync_record_id,
  provider,                 // z. B. SIMPLYBOOK, ONEDRIVE, PAPIERKRAM
  external_entity_type,
  external_id,
  local_entity_type,
  local_entity_id,
  external_version_or_etag?,
  last_synced_digest?,
  sync_state,
  conflict_payload_ref?,
  created_at,
  updated_at,
  version
}
```

Unique-Constraints gelten mindestens für `(provider, external_entity_type, external_id)` und – soweit fachlich 1:1 – `(provider, local_entity_type, local_entity_id)`. Eine Änderung beim Provider darf keine lokale technische ID ändern.

## 4. Kanonische Entitäten

Zeitpunkte werden kanonisch als UTC-Instant gespeichert; die fachliche Zeitzone wird separat gespeichert und in `Europe/Berlin` angezeigt. Geld wird als Dezimalwert plus ISO-4217-Währung gespeichert, niemals als binärer Float als Source of Truth.

### 4.1 Customer-Aggregat

**Customer** ist die einzige CRM-Identität einer Person/Organisation:

```text
Customer {
  customer_id,
  customer_number?,
  person_or_organisation_type,
  salutation?, title?, first_name?, last_name?, company_name?, birth_date?,
  preferred_communication_channel?,
  archived_at?, archive_reason?,
  created_at, updated_at, version
}
```

Kinder des Aggregats:

- `CustomerAddress { customer_address_id, customer_id, kind, street, house_number, postal_code, city, country_code, valid_from?, valid_to?, is_primary }`
- `ContactPoint { contact_point_id, customer_id, kind: EMAIL|PHONE|MOBILE|OTHER, display_value, normalized_value, is_primary, verified_at? }`
- `CustomerNote { customer_note_id, customer_id, text, visibility, created_by, created_at, supersedes_note_id? }`
- `CustomerConsent { customer_consent_id, customer_id, purpose, decision: GRANTED|WITHDRAWN|DENIED, effective_at, expires_at?, evidence_document_id?, recorded_by }`

Customer-Dublettenprüfung ist ausschließlich ein Hinweisprozess. Ein Treffer erzeugt niemals automatisch einen Merge. Ein bestätigter Merge verschiebt Referenzen atomar auf den Survivor, archiviert den anderen Customer, erhält beide Ursprungs-IDs in der Mergehistorie und schreibt ein `CUSTOMER_MERGED`-Event.

**BillingParty** ist fachlich getrennt vom Customer:

```text
BillingParty {
  billing_party_id,
  related_customer_id?,
  kind: CUSTOMER|PERSON|ORGANISATION|CARE_ORGANISATION|OTHER,
  display_name,
  structured_address,
  contact_data?, tax_identifiers?,
  created_at, updated_at, version
}
```

Standardmäßig kann ein BillingParty-Datensatz auf denselben Customer verweisen. Eine finalisierte Invoice verwendet dennoch einen eingefrorenen `BillingPartySnapshot` und rendert niemals historische Rechnungen aus aktuellen Customer-Daten.

### 4.2 Appointment-Aggregat

```text
Appointment {
  appointment_id,
  appointment_number?,
  customer_id,
  appointment_service_id,
  appointment_location_id?,
  location_snapshot?,
  start_at, end_at, timezone,
  appointment_status,
  notes?, source,
  cancellation: { cancelled_at, source, reason?, previous_status }?,
  reschedule_count,
  created_at, updated_at, version
}
```

- `AppointmentService { appointment_service_id, service_code, label, duration_minutes, pricing_reference?, active_from, active_to?, configuration_version }` ist konfigurierbar; Statuslogik enthält keine Preise.
- `AppointmentLocation { appointment_location_id, location_type: STORE|HOME_VISIT|OTHER, label, structured_address?, timezone, active }` beschreibt wiederverwendbare Orte.
- Ein Hausbesuch erhält zusätzlich einen unveränderlichen `location_snapshot`, damit spätere Adressänderungen den historischen Termin nicht umdeuten.
- Rescheduling behält `appointment_id`, schreibt den alten und neuen Slot ins Audit und erhöht `reschedule_count`.
- `CREATE_ORDER_FROM_APPOINTMENT` referenziert denselben `customer_id` und die `appointment_id`; es erzeugt weder einen neuen Customer noch implizit einen Auftrag beim bloßen Abschluss des Termins.

Providerdaten aus SimplyBook sind Eingangsdaten. Das aktuelle Mapping von `booking.id`, `clientId`, `eventId` und `unitId` ist in [sehvia-app.js](../../browser_test_merge_31042/sehvia-app.js#L952) sichtbar; diese Werte werden künftig über `ExternalSyncRecord` auf die kanonischen IDs abgebildet.

### 4.3 Refraction-Aggregat

```text
Refraction {
  refraction_id,
  customer_id,
  created_at,
  archived_at?,
  version
}

RefractionVersion {
  refraction_version_id,
  refraction_id,
  version_number,
  measured_at,
  measured_by,
  source,
  right_eye_values,
  left_eye_values,
  binocular_values?,
  centering_values?,
  prism_values?,
  notes?,
  validation_acknowledgements?,
  created_at
}
```

Eine `RefractionVersion` ist nach Verwendung in einem bestätigten Auftrag unveränderlich. Eine Korrektur erzeugt eine neue Version. Jede bestätigte `OrderRevision` enthält zusätzlich einen `OrderRefractionSnapshot` mit:

- `source_refraction_version_id` (optional bei externer/Legacyquelle),
- Messdatum und Herkunft,
- exakt verwendeten optischen Werten,
- Snapshot-Schema-Version und Hash,
- expliziter Bestätigung der Wiederverwendung älterer Werte.

Damit verändert eine spätere Messung niemals einen historischen Auftrag.

### 4.4 Order-/Fulfilment-Aggregat

```text
Order {
  order_id,
  order_number,
  customer_id,
  source_appointment_id?,
  lifecycle_status,
  active_revision_id,
  confirmed_revision_id?,
  cancellation_metadata?,
  closed_at?,
  created_at, updated_at, version
}

Fulfilment {
  fulfilment_id,
  order_id,                 // unique 1:1
  fulfilment_status,
  handover_mode: PICKUP|SHIPMENT|HOME_VISIT|OTHER,
  item_progress?,
  readiness_at?, handed_over_at?,
  created_at, updated_at, version
}
```

`Order` und sein `Fulfilment` bilden zunächst eine gemeinsame Konsistenzgrenze: Erstellung setzt atomar `DRAFT` und `NOT_ORDERED`; eine Stornierung ändert nur den Lifecycle und bewahrt den letzten Fulfilment-Fakt. Eine spätere technische Aufspaltung darf diese Invarianten nicht schwächen.

```text
OrderRevision {
  order_revision_id,
  order_id,
  revision_number,
  predecessor_revision_id?,
  revision_status: EDITABLE|FROZEN,
  commercial_snapshot,
  order_refraction_snapshot?,
  totals,
  change_reason?,
  created_by, created_at, frozen_at?
}
```

```text
OrderItem {
  order_item_id,
  order_revision_id,
  item_type: FRAME|RIGHT_LENS|LEFT_LENS|LENS_PAIR|SERVICE|REPAIR|ACCESSORY|OTHER,
  product_id?,
  description_snapshot,
  quantity,
  unit,
  unit_price,
  currency,
  tax_profile_id,
  configuration_snapshot?,
  line_total
}

OrderPriceAdjustment {
  order_price_adjustment_id,
  order_revision_id,
  order_item_id?,
  kind: PERCENT|ABSOLUTE,
  basis_amount,
  value,
  amount,
  label?, reason?,
  created_by, created_at
}
```

Katalogentitäten (`Product`, `Frame`, `LensConfiguration`, `ServiceItem`) liefern aktuelle Auswahl- und Preisdaten. Eine eingefrorene OrderRevision speichert jedoch Beschreibung, Konfiguration, Preis und Steuerprofil als Snapshot. Katalogänderungen aktualisieren keine historische Revision.

Die Katalogobjekte sind keine alternativen OrderItems, sondern referenzierte Stammdaten mit typspezifischen Erweiterungen:

```text
Product {
  product_id,
  product_code,
  product_type,
  manufacturer_id?,
  name,
  description?,
  current_catalog_version_id,
  active_from,
  active_to?,
  version
}

Frame {
  frame_id,
  product_id,               // unique; typspezifische Erweiterung von Product
  brand, model_number?,
  colour?, size?, material?,
  attributes?,
  version
}

LensConfiguration {
  lens_configuration_id,
  base_product_id?,
  lens_type,
  material?, index?, coating?, tint?,
  allowed_parameters,
  catalog_version_id,
  version
}

ServiceItem {
  service_item_id,
  product_id?,
  service_code,
  label,
  pricing_rule_reference,
  tax_profile_id,
  active_from,
  active_to?,
  version
}
```

`OrderItem.product_id` bzw. seine typspezifische Referenz darf im Draft auf Katalogstammdaten zeigen. Für eine eingefrorene Revision sind `description_snapshot`, `configuration_snapshot`, Preis und Steuerprofil allein historisch maßgeblich; die Referenz dient Navigation und Herkunftsnachweis.

`OrderConfirmation` ist **keine zweite Auftragsentität und kein Status**. Es ist die typisierte Sicht auf ein `Document` mit `document_type = ORDER_CONFIRMATION` und einer zwingenden Referenz auf genau eine eingefrorene `order_revision_id`.

Ein Kostenvoranschlag ist ebenfalls kein Lifecycle-Status. Bis Entscheidung [O-05](#11-offene-entscheidungen) gilt das minimale kanonische Modell:

- Order bleibt `DRAFT`;
- ein `Document` vom Typ `COST_ESTIMATE` kann `FINAL` sein;
- Freigabe wird als explizites AuditEvent mit Freigabename/-identität erfasst;
- erst `CONFIRM_ORDER` wechselt den Lifecycle nach `CONFIRMED` und friert eine Revision ein.

### 4.5 Document-Aggregat

```text
Document {
  document_id,
  document_type,
  related_entity_type,
  related_entity_id,
  source_revision_id?,
  document_revision,
  content_status: DRAFT|FINAL,
  delivery_status: NOT_SENT|QUEUED|SENT|DELIVERY_FAILED,
  storage_reference,
  content_hash,
  mime_type,
  created_at,
  finalized_at?,
  supersedes_document_id?,
  superseded_by_document_id?,
  delivery_metadata?,
  version
}
```

Ein finales Dokument ist in Inhalt und Hash unveränderlich. Eine geänderte bestätigte Order erzeugt einen Nachfolger mit neuer Dokumentrevision und Supersession-Relation. Das Senden ändert ausschließlich `delivery_status` bzw. erzeugt Communication-/Delivery-Events; es ändert weder Order noch Invoice.

### 4.6 Invoice-Aggregat

```text
Invoice {
  invoice_id,
  invoice_number?,
  customer_id,
  billing_party_id?,
  invoice_status,
  issue_date?, service_period_or_date,
  currency,
  issuer_snapshot,
  billing_party_snapshot,
  tax_summary,
  subtotal, tax_total, grand_total,
  numbering_profile_id?,
  finalized_at?,
  created_at, updated_at, version
}

InvoiceLine {
  invoice_line_id,
  invoice_id,
  line_number,
  source_order_id?,
  source_order_revision_id?,
  source_order_item_id?,
  description_snapshot,
  quantity, unit,
  unit_net, tax_profile_snapshot,
  net_total, tax_total, gross_total
}

InvoiceCorrectionRelation {
  invoice_correction_relation_id,
  original_invoice_id,
  correction_invoice_id,
  correction_type,
  reason,
  created_by, created_at
}
```

Eine Order kann null bis viele Invoices besitzen. `CREATE_INVOICE` erzeugt nur einen Invoice-Entwurf mit Snapshots und Referenzen. `FINALIZE_INVOICE` validiert, reserviert die endgültige Nummer, friert alle kaufmännischen Inhalte ein, erzeugt das finale Rechnungsdokument und schreibt Audit – atomar. Eine spätere Änderung von Customer, BillingParty, Order oder Katalog darf die finalisierte Invoice nicht verändern.

Die aktuelle eingebettete `invoiceIdentity` mit Snapshot-Hash in [sehvia-domain.js](../../browser_test_merge_31042/sehvia-domain.js#L1417) ist eine sinnvolle Integritätshilfe für die Migration, aber kein Ersatz für das eigenständige Invoice-Aggregat.

### 4.7 Payment- und Refund-Transaktionen

```text
Payment {
  payment_id,
  invoice_id,
  amount,
  currency,
  occurred_at,
  method,
  reference?, source,
  created_by,
  reversal_of_payment_id?,
  idempotency_key,
  created_at
}

Refund {
  refund_id,
  invoice_id,
  payment_id?,
  amount,
  currency,
  occurred_at,
  method,
  reference?, reason?,
  created_by,
  reversal_of_refund_id?,
  idempotency_key,
  created_at
}
```

Payment und Refund sind append-only Buchungstatsachen. Fehler werden durch Gegenbuchung/Reversal korrigiert, nicht durch Löschen oder Überschreiben. `payment_status` ist eine aus diesen Transaktionen berechnete Projektion und wird nicht manuell editiert. Ein `paymentPlanJson` aus dem Legacyauftrag beschreibt eine Ratenzahlungsvereinbarung, aber **keine** erfolgte Zahlung.

### 4.8 Querschnittsentitäten

**Communication**

```text
Communication {
  communication_id,
  customer_id?,
  related_entity_type,
  related_entity_id,
  document_id?,
  channel,
  recipient_snapshot,
  template_id?, template_version?,
  status: DRAFT|QUEUED|SENT|FAILED,
  queued_at?, sent_at?, failure_code?,
  idempotency_key,
  created_at, version
}
```

**AuditEvent** ist die append-only Wahrheit über Commands und Übergänge:

```text
AuditEvent {
  event_id,
  occurred_at,
  entity_type,
  entity_id,
  action,
  previous_state_or_digest?,
  new_state_or_digest?,
  changed_fields?,
  actor_id?, actor_source,
  correlation_id,
  idempotency_key,
  reason?, metadata?
}
```

`StatusTransition` ist ein typisierter AuditEvent bzw. eine daraus erzeugte Projektion – **keine zweite, unabhängig änderbare Historie**. Der aktuelle Auftrag führt `auditTrail` direkt am Order-Blob und dedupliziert anhand `eventId/operationId`: [sehvia-domain.js](../../browser_test_merge_31042/sehvia-domain.js#L316). Bei der Migration werden diese Einträge in AuditEvents überführt und die Rohquelle bleibt nachvollziehbar.

**ConfigurationProfile** ist eine versionierte Konfigurationswurzel für Nummerierung, Steuern, AppointmentServices, Preise, Status-/Closure-Regeln, Dokumentvorlagen und Integrationen. Ein historischer Snapshot referenziert die verwendete Profilversion.

## 5. Beziehungen und Kardinalitäten

| Quelle | Relation | Ziel | Regel |
|---|---|---|---|
| Customer | 1 → 0..n | Appointment | `Appointment.customer_id` ist erforderlich |
| Customer | 1 → 0..n | Refraction | Versionen bleiben historisch |
| Customer | 1 → 0..n | Order | jede Order hat genau einen bestehenden Customer |
| Customer | 1 → 0..n | Invoice | Rechnung besitzt zusätzlich BillingParty-Snapshot |
| Customer | 1 → 0..n | Communication | Relation optional nur bei systemexternem Empfänger |
| Appointment | 1 → 0..n | Order | Order hat optional eine `source_appointment_id`; kein Auto-Create |
| RefractionVersion | 1 → 0..n | OrderRevision | Revision enthält zusätzlich unveränderlichen Snapshot |
| Order | 1 → 1..n | OrderRevision | initial editierbare Revision; bestätigte Revision eingefroren |
| Order | 1 → 1 | Fulfilment | bei Order-Erstellung `NOT_ORDERED` |
| OrderRevision | 1 → 1..n | OrderItem | bestätigte Revision darf nicht leer sein |
| Order/Revision | 1 → 0..n | Document | OrderConfirmation referenziert exakt eine Revision |
| Order | 1 → 0..n | InvoiceLine | Invoice kann mehrere Orderpositionen snapshotten |
| Invoice | 1 → 1..n | InvoiceLine | finalisierte Invoice darf nicht leer sein |
| Invoice | 1 → 0..n | Payment/Refund | Status wird aus gültigen Transaktionen abgeleitet |
| Invoice | 1 → 0..n | Document | finales Rechnungsdokument referenziert Invoice |
| beliebige Entität | 1 → 0..n | AuditEvent | append-only |
| beliebige Entität | 1 → 0..n | ExternalSyncRecord | Providerzuordnung, nie Primäridentität |

Referenzierte Ziele dürfen nicht hart gelöscht werden. Archive/Soft-Delete und gesetzliche Aufbewahrung haben Vorrang. Datenbank-Constraints bzw. äquivalente transaktionale Domain-Constraints verhindern Orphans.

## 6. Aggregate und atomare Commands

| Aggregatwurzel | Enthaltene Konsistenzgrenze | Atomare Kerncommands |
|---|---|---|
| Customer | Customer, Address, ContactPoint, Note, Consent, Merge-Historie | `CREATE_CUSTOMER`, `UPDATE_CUSTOMER`, `ARCHIVE_CUSTOMER`, `MERGE_CUSTOMERS` |
| Appointment | Appointment, Slot-/Reschedule-Historie, Cancellation-Metadaten | `REQUEST_APPOINTMENT`, `RESCHEDULE_APPOINTMENT`, Statuscommands, `CREATE_ORDER_FROM_APPOINTMENT` über Application Transaction |
| Refraction | Refraction und unveränderliche RefractionVersions | `ADD_REFRACTION_VERSION`, `ARCHIVE_REFRACTION` |
| Order | Order, OrderRevisions, Items, Adjustments, Fulfilment | `SAVE_ORDER_DRAFT`, `CONFIRM_ORDER`, `REVISE_CONFIRMED_ORDER`, `DUPLICATE_ORDER`, Lifecycle-/Fulfilment-Commands |
| Document | Inhalt, Hash, Revision/Supersession, Deliveryzustand | `CREATE_DOCUMENT_DRAFT`, `FINALIZE_DOCUMENT`, `QUEUE_DOCUMENT`, `RETRY_DELIVERY` |
| Invoice | Invoice, Lines, Snapshots, CorrectionRelations | `CREATE_INVOICE`, `FINALIZE_INVOICE`, `CREATE_INVOICE_CORRECTION`, `CANCEL_INVOICE` |
| Payment ledger | Payment/Refund/Reversal-Transaktionen pro Invoice | `RECORD_PAYMENT`, `REVERSE_PAYMENT`, `RECORD_REFUND`, `REVERSE_REFUND` |
| Communication | Empfänger-/Template-Snapshot und Versandversuche | `QUEUE_COMMUNICATION`, `MARK_SENT`, `MARK_FAILED` |

Ein Command enthält mindestens `{ command_id/idempotency_key, correlation_id, actor, expected_version, occurred_at }`. Gleicher Schlüssel plus identischer Payload liefert dasselbe Ergebnis; gleicher Schlüssel mit anderem Payload wird abgewiesen. `expected_version` verhindert, dass ein älterer Bildschirm neuere Daten überschreibt.

Multi-Aggregat-Aktionen verwenden eine Transaktion oder eine nachweisbar konsistente Outbox/Saga. Insbesondere dürfen `CONFIRM_ORDER`, `FINALIZE_INVOICE`, `DUPLICATE_ORDER`, `CREATE_ORDER_FROM_APPOINTMENT` und ein Customer-Merge keine halbfertigen Zwischenstände hinterlassen.

## 7. Domäneninvarianten

### Identität und Referenzen

1. Jede Order referenziert genau einen existierenden `customer_id`.
2. Jede Appointment referenziert genau einen existierenden `customer_id`.
3. Jede InvoiceLine referenziert eine existierende Invoice; jede Payment-/Refund-Transaktion eine existierende Invoice.
4. Öffentliche Nummern und externe IDs ersetzen nie technische IDs.
5. IDs und final vergebene Nummern werden nie recycelt.
6. Eine Dublettenwarnung verändert keine Daten. Ein Merge ist ein eigener bestätigter Command.

### Order, Preise und Optik

7. Eine neue Order startet ausschließlich als `DRAFT + NOT_ORDERED`, ohne Invoice, Payment oder finales OrderConfirmation-Dokument.
8. Speichern, Öffnen, Drucken, Navigieren oder Reload ändern keinen Status.
9. `CONFIRM_ORDER` validiert und friert genau eine Revision samt Preis- und Refraction-Snapshot ein.
10. Kaufmännisch relevante Änderungen an bestätigten Orders erzeugen eine neue Revision; bestehende finale Dokumente werden nie überschrieben.
11. Aktuelle Katalogpreise, Order-Snapshot und Invoice-Snapshot sind getrennt.
12. `CANCELLED`, `HANDED_OVER`, `FINALIZED` und `PAID` sind unabhängige Tatsachen.

### Invoice, Payment und Document

13. Invoice ist eine eigenständige Entität; sie ist weder Status noch eingebettetes veränderliches Feld der Order.
14. Eine finalisierte Invoice ist kaufmännisch unveränderlich und behält Nummer sowie Snapshots.
15. Paymentstatus wird ausschließlich aus Payment-/Refund-/Reversal-Transaktionen abgeleitet.
16. Ein finales Dokument ist in Inhalt und Hash unveränderlich; Versandfehler ändern keine fachlichen Quellzustände.
17. Historische Dokumente rendern aus ihrem Snapshot/Artefakt, nicht aus aktuellen Stammdaten.

### Audit und Betrieb

18. Jeder wichtige Übergang erzeugt genau einen append-only AuditEvent mit Actor, Vorher/Nachher und Correlation-ID.
19. Jede kritische Mutation ist idempotent und versionsgeprüft.
20. Unbekannte oder widersprüchliche Legacywerte werden als `DATA_INCONSISTENCY` bewahrt; Korrektur braucht explizite Entscheidung und Audit.

## 8. Auftragsduplizierung

`DUPLICATE_ORDER(source_order_id)` erzeugt eine neue Order für denselben `customer_id`. Die Quelle wird nicht verändert.

**Neu:** `order_id`, `order_number`, editierbare Revision, Item-IDs, Adjustment-IDs, `DRAFT`, `NOT_ORDERED`, Zeitpunkte, AuditEvents und spätere Documents.

**Optional kopierbar:** bewusst wiederverwendbare Produkt-/Fassungs-/Glaskonfiguration, Servicepositionen und als wiederverwendbar markierte Notizen.

**Nie kopierbar:** Invoice/Invoice-Nummer, Payment/Refund, finale Documents, Audit der Quelle, Freigaben/Unterschriften, Fulfilment-/Handover-/Versanddaten, Cancellation, externe Transaktions-IDs und Accountingreferenzen.

Eine alte Refraktion darf nur mit Messdatum als Vorschlag referenziert werden. Vor Bestätigung der neuen Order muss ihre Verwendung explizit bestätigt werden; der Snapshot erhält eine neue OrderRevision-Zuordnung.

Die heutige Domain entfernt bereits viele verbotene Felder, bewahrt eine Customer-Referenz und erzwingt neue ID/Nummer: [sehvia-domain.js](../../browser_test_merge_31042/sehvia-domain.js#L1211), [Duplizierung](../../browser_test_merge_31042/sehvia-domain.js#L1292). Wegen der heutigen Gleichsetzung von `customerNo` und `customerId` ist dies jedoch erst nach [O-03](#11-offene-entscheidungen) vollständig kanonisch.

## 9. Abgeleitete Anzeigephase

`display_phase` ist eine reine Funktion aus den kanonischen Dimensionen und optionalen Dokument-/Versandprojektionen. Sie darf weder persistiert noch direkt geändert werden.

Priorität der Projektion:

1. `Order.lifecycle_status = CANCELLED` → **Storniert**.
2. `DRAFT` mit finalem, noch nicht angenommenem `COST_ESTIMATE` → **Kostenvoranschlag**.
3. sonst `DRAFT` → **Entwurf**.
4. `CLOSED` → **Abgeschlossen**; Invoice-/Payment-Badges bleiben separat sichtbar.
5. `CONFIRMED + HANDED_OVER` → **Ausgeliefert/Übergeben**.
6. `CONFIRMED + READY_FOR_HANDOVER` → **Abholbereit**.
7. `CONFIRMED + PARTIALLY_READY` → **Teilweise bereit**.
8. `CONFIRMED + IN_PRODUCTION` → **In Bearbeitung**.
9. `CONFIRMED + ORDERED` → **Bestellt**.
10. `CONFIRMED + PARTIALLY_ORDERED` → **Teilbestellt**.
11. `CONFIRMED + NOT_ORDERED` → **Bestätigt**.

`Versand` kann nur aus einer zusätzlich freigegebenen Shipment-/Handover-Projektion entstehen; die sieben geforderten Fulfilmentwerte enthalten keinen Zustand „in Zustellung“. Bis [O-06](#11-offene-entscheidungen) entschieden ist, darf Legacy-`Versand` nicht verlustbehaftet in `HANDED_OVER` umgedeutet werden.

Invoice- (`DRAFT/FINALIZED/...`), Payment- (`UNPAID/...`) und Document-Badges werden daneben angezeigt und beeinflussen diese Phase nicht.

## 10. Legacy-Mapping und sichere Migration

Die Migration ist dual-read, explizit versioniert, auf einer Kopie getestet und mit Vorher-/Nachher-Zählung sowie Referenzprüfung versehen. Kein bestehender Datensatz wird für bequemere Entwicklung gelöscht oder neu angelegt.

| Aktuelle Struktur | Kanonisches Ziel | Migrationsregel/Risiko |
|---|---|---|
| `order.id`, `data.recordId` | `order_id`, `legacy_keys` | vorhandene stabile Werte erhalten; Kollisionen markieren, nicht still neu nummerieren |
| `data.fields.orderNo` | `order_number` | als String erhalten, Unique-Konflikte vor Vergabe neuer Nummern klären |
| Customer `id = customerNo` und Orderfelder `customerNo/customerMasterId` | `customer_id` + getrennte `customer_number` | neue technische ID kontrolliert zuordnen; alle Relationen atomar migrieren; alte Nummer als Legacyalias behalten |
| flache Customer-/Adress-/Kontaktfelder in Customer und Order | CustomerAddress/ContactPoint plus historische Snapshots | Customer-SSOT herstellen; bestätigte kaufmännische Snapshots nicht mit Stammdaten überschreiben |
| `workflowStatus` mit Entwurf/KVA/AB/Bestellt/Fertigung/Abholbereit/Versand/Ausgeliefert/Storniert | `lifecycle_status` + `fulfilment_status` + Document-/Shipment-Fakten | deterministisches Mapping gemäß [STATE_MACHINES.md](STATE_MACHINES.md#8-legacy-statusmapping); Ambiguität als Reviewfall |
| technisches `status = draft/completed` | kein fachlicher Status | nur als Legacyhinweis lesen; `completed` allein wird nicht automatisch „bezahlt/ausgeliefert“ |
| top-level und `data.fields.paymentStatus` | Payment-Projektion | ohne echte Transaktionen nicht als belastbarer Zahlungsnachweis behandeln |
| `invoiceJson`, `invoiceIdentity` innerhalb Order | Invoice + Lines + Snapshots + Document | IDs/Nummern/Hash erhalten; embedded Quelle revisionssicher importieren |
| `paymentPlanJson` | Financing/PaymentPlan-Vereinbarung bzw. Document | niemals in Payment umwandeln; geleistete Zahlungen separat migrieren |
| optische Felder `rSph` … `lH`, Prisma direkt im Orderblob | RefractionVersion + OrderRefractionSnapshot | Messdatum/Herkunft sichern; fehlende Herkunft kennzeichnen |
| `quoteNo`, `quoteCreatedAt`, `quoteApprovedBy/At`, `quoteApproval` | COST_ESTIMATE-Document + Acceptance-Audit + Order-Confirmation-Command | KVA ist kein Lifecycle; Freigabename erhalten |
| SimplyBook-Bookingobjekt | Appointment + ExternalSyncRecord | Providerstatus kontrolliert mappen; externe Cancel+Rebook-Historie nicht verlieren |
| `auditTrail` am Auftrag | AuditEvent | Event-/Operation-IDs erhalten; Baseline-Migration als solche markieren |
| dynamisch erzeugtes PDF/HTML ohne Documentrecord | Document | vorhandene Artefakte/Hashes soweit verfügbar inventarisieren; nichts rückwirkend erfinden |
| Papierkorb-/Recycle-Metadaten | Archive-/Deletion-Workflow | IDs und Nummern reserviert halten; gesetzlich relevante Referenzen nie hart löschen |

Der aktuelle `workflowStatus` bleibt während einer Übergangsphase ein **read-only Legacyadapter**, nicht die neue Source of Truth. Neue Commands schreiben nur die getrennten kanonischen Dimensionen und erzeugen bei Bedarf eine abgeleitete Legacyprojektion für alte UI/Payloads. Nach erfolgreicher Migration wird die Legacyprojektion entfernt.

## 11. Offene Entscheidungen

| ID | Entscheidung | Sichere Vorgabe bis zur Entscheidung |
|---|---|---|
| O-01 | Technische ID-Strategie (UUIDv7, ULID oder nachweislich stabile bestehende IDs) | opake Strings; bestehende IDs nie ersetzen, sondern über Legacyalias migrieren |
| O-02 | Freigegebene Produktionsprofile für Customer-, Order-, KVA- und Invoice-Nummern | bestehende historische Nummern erhalten; keine neue Produktionsfinalisierung aus geratenem Schema |
| O-03 | Zuordnung der heutigen `customerNo`-basierten Identitäten zu neuen `customer_id` | Mappingtabelle, Backup, Referenzzählung und kontrollierte Dublettenentscheidung; kein Auto-Merge |
| O-04 | Persistenzgrenze Fulfilment: Kind des Order-Aggregats oder technisch getrenntes Aggregat | fachlich 1:1 und atomar mit Order-Erstellung; keine unabhängige Statuskopie |
| O-05 | Wird Kostenvoranschlag langfristig eigener Quote/Estimate-Aggregat oder Document über DRAFT-Order? | DRAFT + `COST_ESTIMATE`-Document; keine Bestätigung ohne expliziten Command |
| O-06 | Kanonisches Shipment-/Carrier-Modell für den Legacywert `Versand` | Legacywert samt Rohdaten erhalten und als Review/zusätzliche Projektion führen; nie als bezahlt oder handed-over deuten |
| O-07 | Konfigurierbare Voraussetzungen für `CLOSE_ORDER` | nur nach `HANDED_OVER` und ohne offene operative Tasks; Zahlung bleibt unabhängig |
| O-08 | Rechtlich/fachlich freigegebener Invoice-Correction-/Cancellation-Prozess | finale Invoice unveränderlich; Korrektur nur über verknüpften Nachfolgedatensatz und Dokument |
| O-09 | Providerübergreifende Appointment-Identität und SimplyBook Cancel+Rebook-Mapping | interne Appointment-ID behalten, externe Historie in ExternalSyncRecord/Audit sichern |
| O-10 | Vollständiges Schema, Zugriff und Aufbewahrung klinisch-optischer Daten | versioniert und unveränderlich referenzieren; keine fehlenden Werte erfinden |
| O-11 | Teilrückzahlungen, Überzahlungen, Fremdwährung und Zahlungszuordnung | eine Invoice-Währung pro Ledger; Unklarheiten blockieren und als Inkonsistenz anzeigen |
| O-12 | Dokumentenablage, Hashverfahren, Signaturen und Aufbewahrungsprofil | finales Artefakt plus Hash unveränderlich speichern; Template allein genügt nicht |

## 12. Architektur-Akzeptanzkriterien

Das Modell ist erst umgesetzt, wenn automatisierte Tests mindestens beweisen:

- Customer, Appointment, Refraction, Order, Invoice, Payment und Document besitzen unabhängige technische IDs und stabile Relationen;
- neue Order = `DRAFT + NOT_ORDERED`, auch nach Speichern/Öffnen/Reload;
- Bestätigung, Duplizierung und Invoice-Finalisierung sind bei Doppelklick idempotent;
- bestätigte Orderänderung erzeugt Revision und bewahrt alte Confirmation;
- alte Refraction, Preise, BillingParty und Invoice-Snapshots bleiben nach Stammdatenänderung gleich;
- Storno, Handover, Invoice und Payment überschreiben einander nicht;
- Paymentstatus lässt sich vollständig aus Transaktionen rekonstruieren;
- ungültige oder parallele Änderungen werden sichtbar abgewiesen statt still überschrieben;
- jede Beziehung und jeder Statuswechsel ist über AuditEvents historisch rekonstruierbar.
