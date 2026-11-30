# SehVia – kanonische Zustandsmaschinen

Status: normativer Zielvertrag, Stand 2026-08-22. Dieses Dokument ergänzt [DOMAIN_MODEL.md](DOMAIN_MODEL.md) und beschreibt sechs **getrennte** Zustandsmaschinen. Der aktuelle Legacywert `workflowStatus` ist ausdrücklich nicht die Ziel-Zustandsmaschine.

Primäre Anforderungsquelle ist
`C:\Users\konta\.codex\attachments\5f6db9c4-901e-43fb-bba3-dc8cd551db1b\pasted-text-1.txt`, insbesondere §§ 12–16, 22–26, 32–34, 38–45, 57–64 und 70–77. Der heutige überladene Statuskatalog und seine Übergänge sind als Migrationsquelle in [sehvia-domain.js](../../browser_test_merge_31042/sehvia-domain.js#L111) und [sehvia-domain.js](../../browser_test_merge_31042/sehvia-domain.js#L691) dokumentiert.

## 1. Gemeinsamer Command-Vertrag

Statusfelder werden nie direkt geschrieben. Jede Änderung erfolgt durch einen fachlich benannten Command:

```text
CommandContext {
  command_id,             // zugleich Idempotency-Key oder enthält ihn
  correlation_id,
  actor_id?,
  actor_source,
  expected_version,
  occurred_at,
  reason?,
  metadata?
}
```

Für alle Maschinen gelten diese Regeln:

1. **Idempotenz:** gleicher `command_id` plus gleicher kanonischer Payload liefert dasselbe Ergebnis einschließlich derselben IDs/Nummern/Events. Derselbe Schlüssel mit anderem Payload wird als `IDEMPOTENCY_KEY_REUSED` abgewiesen.
2. **Optimistic Locking:** `expected_version` muss der aktuellen Aggregatversion entsprechen. Andernfalls wird `CONCURRENT_MODIFICATION` sichtbar gemeldet; kein Last-Write-Wins.
3. **Audit:** jeder tatsächliche Übergang erzeugt genau einen append-only `AuditEvent` mit Vorher/Nachher, Action, Actor, Zeit und Correlation-ID. Ein idempotenter Retry erzeugt kein zweites Event.
4. **Atomarität:** Status, fachlicher Snapshot, Nummernreservierung, notwendiges Dokument und Audit werden bei kritischen Commands vollständig oder gar nicht geschrieben.
5. **Keine impliziten Übergänge:** `SAVE`, Öffnen, Reload, Navigation, Druck, Vorschau und E-Mail-Versand verändern keinen fachlichen Status.
6. **Keine stille Korrektur:** ein unzulässiger oder unbekannter Legacyzustand bleibt erhalten und wird als `DATA_INCONSISTENCY` zur Prüfung markiert.
7. **Terminal bedeutet nicht gelöscht:** terminale Entitäten bleiben referenzierbar, suchbar und auditierbar.

Der aktuelle Checkpoint realisiert Teile davon für den überladenen Orderstatus bereits mittels `operationId`, Actor und append-only `auditTrail`: [sehvia-domain.js](../../browser_test_merge_31042/sehvia-domain.js#L793). `saveOrderContent` bewahrt den heutigen Status bei Inhaltsänderungen: [sehvia-domain.js](../../browser_test_merge_31042/sehvia-domain.js#L1077). Das ist Übergangshilfe, nicht die Zieltrennung.

## 2. Order-Lifecycle

### 2.1 Zustände

| Zustand | Bedeutung | Terminal für Lifecycle-Commands? |
|---|---|---|
| `DRAFT` | Nicht verbindlicher, editierbarer Auftragsentwurf | nein |
| `CONFIRMED` | Verbindlich bestätigter Auftrag mit eingefrorener Revision | nein |
| `CANCELLED` | Explizit stornierter Auftrag; Historie bleibt erhalten | ja |
| `CLOSED` | Explizit operativ abgeschlossen; nicht synonym zu bezahlt, fakturiert oder übergeben | ja, bis ein eigener Reopen-Prozess freigegeben ist |

Initialzustand jeder neuen Order ist `DRAFT`. Gleichzeitig wird Fulfilment als `NOT_ORDERED` initialisiert. Es entstehen weder Invoice noch Payment noch finales OrderConfirmation-Dokument.

### 2.2 Erlaubte Übergänge

| Von | Nach | Command | Zwingende Guards | Atomare Wirkungen |
|---|---|---|---|---|
| `DRAFT` | `CONFIRMED` | `CONFIRM_ORDER` | Customer existiert; mindestens eine gültige Orderposition; Preise/Steuer/Konfiguration valide; optische Pflichtdaten valide; aktuelle editierbare Revision; ggf. KVA-Freigabe identifiziert | Revision `FROZEN`; Preis- und Refraction-Snapshot; Lifecyclewechsel; Audit; optional finales `ORDER_CONFIRMATION`-Document |
| `DRAFT` | `CANCELLED` | `CANCEL_ORDER` | explizite Bestätigung; Actor; optional/konfiguriert verpflichtender Grund | Cancellation-Metadaten mit vorherigem Zustand; Audit; keine Löschung |
| `CONFIRMED` | `CANCELLED` | `CANCEL_ORDER` | explizite Bestätigung; Actor; ggf. Grund; finanzielle Folgen werden separat behandelt | Cancellation-Metadaten; Audit; vorhandene Revisions, Documents, Invoices und Payments bleiben unverändert |
| `CONFIRMED` | `CLOSED` | `CLOSE_ORDER` | Fulfilment `HANDED_OVER`; keine offenen operativen Tasks gemäß versioniertem ClosureProfile; explizite Aktion | `closed_at`; Audit; Invoice-/Paymentzustand bleibt unverändert |

Ein angenommener Kostenvoranschlag verwendet fachlich `ACCEPT_ESTIMATE_AND_CONFIRM_ORDER`; dieser Command enthält die namentliche/technische Freigabe und führt unter denselben Validierungen den Übergang `DRAFT → CONFIRMED` aus. Das bloße Erzeugen oder Finalisieren eines `COST_ESTIMATE`-Documents ändert den Lifecycle nicht.

### 2.3 Zustandsneutrale Order-Commands

| Command | Wirkung | Verbotene Nebenwirkung |
|---|---|---|
| `SAVE_ORDER_DRAFT` | persistiert editierbare Revision | keine Bestätigung, Nummernfinalisierung, Invoice oder Payment |
| `REVISE_CONFIRMED_ORDER` | erzeugt neue Revision, bewahrt Vorgänger; bei kaufmännischer Relevanz neues Confirmation-Document | kein Rücksprung zu `DRAFT`, kein Überschreiben alter Dokumente |
| `DUPLICATE_ORDER` | neue Order für denselben Customer, neue IDs/Nummer, `DRAFT + NOT_ORDERED` | keine Customeranlage, kein Kopieren von Invoice/Payment/Audit/Fulfilment/Documents |
| `CREATE_INVOICE_FOR_ORDER` | erzeugt eigenständigen Invoice-Entwurf | kein Lifecyclewechsel |
| `CREATE_ORDER_FROM_APPOINTMENT` | neue Order mit bestehendem `customer_id` und `source_appointment_id` | kein Customerduplikat, kein Appointmentstatuswechsel |

### 2.4 Verbotene Order-Übergänge

- `CONFIRMED → DRAFT`: Änderungen laufen über Revision, nicht Statusrücksprung.
- jeder normale Übergang aus `CANCELLED` oder `CLOSED`.
- `DRAFT → CLOSED`.
- automatische Bestätigung durch Save, Open, Reload, Print, Mail oder Appointment-Abschluss.
- Lifecyclewechsel durch Fulfilment-, Invoice-, Payment- oder Documentcommands.
- `Auftragsbestätigung` als Lifecyclewert; dies ist ein Dokumenttyp.

Ein administrativer Datenrepair ist kein normaler Übergang. Er benötigt eine freigegebene Repair-Operation, Grund, Vorher-/Nachher-Rohdaten, Actor, `expected_version` und Audit; er darf keine Historie löschen.

## 3. Fulfilment-/Beschaffungsmaschine

### 3.1 Zustände

| Zustand | Bedeutung |
|---|---|
| `NOT_ORDERED` | Noch keine externe Beschaffung und keine interne Bearbeitung gestartet |
| `PARTIALLY_ORDERED` | Nur ein Teil der benötigten Positionen ist verbindlich beschafft |
| `ORDERED` | Alle beschaffungspflichtigen Positionen sind bestellt |
| `IN_PRODUCTION` | Interne/externe Fertigung, Reparatur oder Anpassung läuft |
| `PARTIALLY_READY` | Ein nutzbarer Teil ist fertig/eingetroffen, Auftrag insgesamt noch nicht übergabebereit |
| `READY_FOR_HANDOVER` | Alle erforderlichen Positionen/Prüfungen sind für Übergabe oder Versand bereit |
| `HANDED_OVER` | Leistung/Ware wurde nachweisbar an Empfänger übergeben |

Der Fulfilmentzustand beschreibt operative Tatsachen, nicht Rechnung oder Zahlung. Er wird beim Storno nicht rückwirkend überschrieben.

### 3.2 Erlaubte Übergänge

Für alle Übergänge gilt: Order-Lifecycle ist `CONFIRMED`, die referenzierten OrderItems gehören zur bestätigten Revision, und `expected_version` stimmt. Bei `CANCELLED` oder `CLOSED` sind normale Fulfilment-Commands gesperrt.

| Von | Nach | Command | Zusätzlicher Guard |
|---|---|---|---|
| `NOT_ORDERED` | `PARTIALLY_ORDERED` | `PLACE_PARTIAL_PROCUREMENT` | mindestens eine, aber nicht alle beschaffungspflichtigen Positionen bestellt |
| `NOT_ORDERED` | `ORDERED` | `PLACE_ALL_PROCUREMENT` | alle beschaffungspflichtigen Positionen bestellt |
| `NOT_ORDERED` | `IN_PRODUCTION` | `START_IN_HOUSE_WORK` | keine noch offene externe Beschaffung erforderlich; z. B. interne Reparatur |
| `NOT_ORDERED` | `READY_FOR_HANDOVER` | `MARK_READY_FROM_STOCK_OR_SERVICE` | alle Positionen aus Bestand/Service erfüllt und dokumentiert |
| `PARTIALLY_ORDERED` | `ORDERED` | `COMPLETE_PROCUREMENT` | alle restlichen beschaffungspflichtigen Positionen bestellt |
| `PARTIALLY_ORDERED` | `PARTIALLY_READY` | `MARK_PARTIAL_READY` | fertige/eingetroffene Teilmenge nachgewiesen; offene Positionen bleiben sichtbar |
| `ORDERED` | `IN_PRODUCTION` | `START_PRODUCTION` | Fertigungs-/Anpassungsschritt erforderlich |
| `ORDERED` | `PARTIALLY_READY` | `MARK_PARTIAL_READY` | Teilmenge eingetroffen/fertig |
| `ORDERED` | `READY_FOR_HANDOVER` | `MARK_READY` | alle Positionen vollständig eingetroffen/fertig und geprüft |
| `IN_PRODUCTION` | `PARTIALLY_READY` | `MARK_PARTIAL_READY` | Teilmenge fertig, Rest offen |
| `IN_PRODUCTION` | `READY_FOR_HANDOVER` | `MARK_READY` | Fertigung/Qualitätsprüfung vollständig |
| `PARTIALLY_READY` | `READY_FOR_HANDOVER` | `MARK_READY` | alle offenen Positionen vollständig |
| `READY_FOR_HANDOVER` | `HANDED_OVER` | `RECORD_HANDOVER` | Empfänger, Zeitpunkt und `handover_mode` dokumentiert; Versand nur mit Zustellnachweis als Handover |

Ein sofort erledigter Service darf mehrere erlaubte Schritte in **einem** atomaren Application-Command ausführen, muss aber jeden übersprungenen fachlichen Fakt nachvollziehbar als Event abbilden. Ein unkontrollierter Direktwert `NOT_ORDERED → HANDED_OVER` ist nicht erlaubt.

### 3.3 Verbotene Fulfilment-Übergänge

- jeder Rückwärtsübergang als normale Bedienaktion;
- Fortschritt bei Order `DRAFT`, `CANCELLED` oder `CLOSED`;
- `HANDED_OVER → READY_FOR_HANDOVER` oder andere Übergänge aus `HANDED_OVER`;
- Setzen von `HANDED_OVER`, weil eine Invoice finalisiert oder bezahlt wurde;
- Setzen von `ORDERED`, weil eine Order bestätigt wurde;
- Löschen der Fulfilmenthistorie bei Orderstorno.

Der heutige Sonderpfad „Hausbesuch vollständig erbracht und Zahlung bestätigt“ koppelt Workflow und Zahlung ([sehvia-app.js](../../browser_test_merge_31042/sehvia-app.js#L1248)). Im Zielmodell sind `RECORD_HANDOVER` und `RECORD_PAYMENT` zwei fachlich getrennte Commands. Eine UI darf sie in einem bestätigten Ablauf bündeln, die Transaktionen und AuditEvents bleiben getrennt.

### 3.4 Versand

`Versand` ist kein Wert der im Masterauftrag vorgegebenen Fulfilmentmaschine. Vor Zustellung ist der Auftrag noch nicht `HANDED_OVER`. Die sichere Zielabbildung benötigt eine freizugebende Shipment-/Delivery-Projektion, mindestens mit `shipment_id`, Carrier/Tracking, `DISPATCHED|IN_TRANSIT|DELIVERED|FAILED` und Zustellzeitpunkt. Bis diese Entscheidung getroffen ist:

- wird ein Legacywert `Versand` samt Rohdaten bewahrt;
- darf er `READY_FOR_HANDOVER` plus „in Zustellung“ anzeigen, aber nicht `HANDED_OVER` vortäuschen;
- löst erst verifizierte Zustellung `RECORD_HANDOVER` aus.

## 4. Invoice-Lifecycle

### 4.1 Zustände

| Zustand | Bedeutung | Änderbarkeit |
|---|---|---|
| `DRAFT` | Rechnung in Vorbereitung, noch nicht final ausgegeben | kontrolliert editierbar |
| `FINALIZED` | validiert, endgültig nummeriert und kaufmännisch eingefroren | Inhalt unveränderlich |
| `CANCELLED` | kontrolliert aufgehoben/storniert, Original bleibt erhalten | terminal |
| `CORRECTED` | durch verknüpften Korrekturbeleg/-datensatz ersetzt oder korrigiert | terminal für das Original |

### 4.2 Erlaubte Übergänge

| Von | Nach | Command | Zwingende Guards und atomare Wirkungen |
|---|---|---|---|
| `DRAFT` | `FINALIZED` | `FINALIZE_INVOICE` | Pflichtdaten, Lines, Totals, Steuerprofil und strukturierte Ausgabe valide; Produktions-NumberingProfile freigegeben; Nummer atomar reservieren; Issuer-/BillingParty-/Line-/Tax-Snapshots einfrieren; finales Invoice-Document und Audit erzeugen |
| `DRAFT` | `CANCELLED` | `CANCEL_INVOICE_DRAFT` | explizite Aktion und Audit; reservierte Nummer bleibt reserviert, falls bereits vergeben |
| `FINALIZED` | `CORRECTED` | `FINALIZE_INVOICE_CORRECTION` | Korrektur-Invoice/-Beleg ist selbst vollständig finalisiert; `InvoiceCorrectionRelation` und beide AuditEvents atomar; Originalartefakt bleibt erhalten |
| `FINALIZED` | `CANCELLED` | `CANCEL_FINALIZED_INVOICE` | nur wenn versioniertes Billing-/Rechtsprofil diesen Vorgang zulässt; Grund und Aufhebungs-/Korrekturdokument zwingend; Original bleibt unverändert gespeichert |

`CREATE_INVOICE` ist kein Übergang einer Order. Es erzeugt eine neue Invoice in `DRAFT` mit eigener `invoice_id`, BillingParty-/Line-Snapshots und Orderreferenzen. Die endgültige `invoice_number` wird standardmäßig erst bei `FINALIZE_INVOICE` verbraucht.

### 4.3 Verbotene Invoice-Übergänge und Mutationen

- `FINALIZED → DRAFT`;
- direkte Inhaltsänderung an einer `FINALIZED`, `CANCELLED` oder `CORRECTED` Invoice;
- Umnummerierung oder Wiederverwendung einer finalen/reservierten Nummer;
- Invoice-Lifecyclewechsel durch Orderstorno, Handover, Payment oder E-Mail-Versand;
- Überschreiben der Originalinvoice durch Korrektur;
- Rendering einer historischen Invoice aus aktuellen Customer-/Order-/Katalogdaten.

Der aktuelle Checkpoint speichert `invoiceJson` und `invoiceIdentity` am Order-Blob ([sehvia-app.js](../../browser_test_merge_31042/sehvia-app.js#L1108), [sehvia-domain.js](../../browser_test_merge_31042/sehvia-domain.js#L1424)). Bei der Migration werden diese Daten in eine eigenständige Invoice überführt; ihre bestehende Nummer und ihr Snapshot-Hash bleiben erhalten.

## 5. Payment-Projektion und Transaktionscommands

Paymentstatus ist **kein manuell gesetzter Lifecycle**. Er wird nach jeder append-only Payment-/Refund-/Reversal-Transaktion deterministisch neu projiziert.

### 5.1 Berechnung

Für eine finalisierte Invoice in genau einer Währung:

```text
I = invoice.grand_total
P = Summe gültiger Payments minus Payment-Reversals
R = Summe gültiger Refunds minus Refund-Reversals
S = P - R                         // aktuell wirtschaftlich zugeordneter Betrag
```

Invarianten: `I >= 0`, `P >= 0`, `R >= 0`, `R <= P`; alle Beträge haben dieselbe Invoice-Währung. Eine Verletzung blockiert die Projektion als `PAYMENT_DATA_INCONSISTENCY`.

Priorisierte Projektion:

| Bedingung | `payment_status` |
|---|---|
| `R > 0` und `S <= 0` | `REFUNDED` |
| `R > 0` und `S > 0` | `PARTIALLY_REFUNDED` |
| `R = 0` und `S <= 0` | `UNPAID` |
| `R = 0` und `0 < S < I` | `PARTIALLY_PAID` |
| `R = 0` und `S = I` | `PAID` |
| `R = 0` und `S > I` | `OVERPAID` |

Die Behandlung einer Nullbetragsrechnung sowie von Gutschriften/Fremdwährungen bleibt Entscheidung O-11 in [DOMAIN_MODEL.md](DOMAIN_MODEL.md#11-offene-entscheidungen); es wird dafür keine fiktive Zahlung erzeugt.

### 5.2 Erlaubte Commands

| Command | Wirkung | Guards |
|---|---|---|
| `RECORD_PAYMENT` | neue positive Payment-Transaktion | Invoice besitzt finalen Beleg/Nummer; Betrag > 0; Währung identisch; externe Referenz/idempotency eindeutig |
| `REVERSE_PAYMENT` | append-only Gegenbuchung mit `reversal_of_payment_id` | Original existiert, nicht bereits vollständig reversiert; Grund/Actor |
| `RECORD_REFUND` | neue Refund-Transaktion | Betrag > 0; ausreichender zugeordneter Paymentbetrag; Grund/Actor; Invoicebezug |
| `REVERSE_REFUND` | append-only Gegenbuchung eines Refunds | Original existiert und nicht bereits vollständig reversiert |

Für `CANCELLED`/`CORRECTED` Invoices sind neue normale Zahlungen gesperrt; Refund/Reconciliation folgt dem freigegebenen Korrekturprofil. Jede Transaktion erzeugt ein eigenes AuditEvent und verändert keine Order-/Fulfilment-/Invoice-/Documentzustände.

### 5.3 Verbotene Payment-Aktionen

- ein Selectfeld oder Inhalts-Save setzt direkt `PAID`, `UNPAID` oder einen anderen Projektionswert;
- Löschen/Überschreiben einer gebuchten Zahlung oder Rückzahlung;
- Payment ohne existierende Invoice;
- „Ausgeliefert“ als Beweis für Zahlung oder „Bezahlt“ als Beweis für Handover;
- ein Ratenplan als Payment behandeln;
- zwei Transaktionen bei Doppelklick/Retry.

Der aktuelle Status `Offen|Teilbezahlt|Bezahlt|Storniert` wird noch direkt am Auftrag geführt: [sehvia-domain.js](../../browser_test_merge_31042/sehvia-domain.js#L169). `Storniert` ist im Ziel kein Paymentstatus; je nach Evidenz gehört es zum Invoice-Lifecycle, zu einer Reversal-Transaktion oder in eine manuelle Migrationsprüfung.

## 6. Document-Maschinen

Document besitzt zwei unabhängige Dimensionen: Inhaltszustand und Versandzustand. Eine Kombination wie `FINAL + DELIVERY_FAILED` ist gültig.

### 6.1 Inhaltszustand

| Von | Nach | Command | Guards/Wirkungen |
|---|---|---|---|
| *(neu)* | `DRAFT` | `CREATE_DOCUMENT_DRAFT` | technische ID, Typ, Relation und Dokumentrevision erzeugen |
| `DRAFT` | `FINAL` | `FINALIZE_DOCUMENT` | Quelldaten/Revision fixiert; Artefakt erzeugt; Hash und Finalisierungszeit atomar gespeichert; Audit |

`FINAL` ist terminal für diesen Dokumentdatensatz. Eine fachliche Änderung erzeugt ein **neues** Document mit höherer Revision und `supersedes_document_id`; das alte Document bleibt `FINAL`. Supersession ist eine Relation und kein heimlicher Inhaltswechsel.

### 6.2 Delivery-Zustand

Initialzustand ist `NOT_SENT`.

| Von | Nach | Command | Guards/Wirkungen |
|---|---|---|---|
| `NOT_SENT` | `QUEUED` | `QUEUE_DOCUMENT_DELIVERY` | Document `FINAL`; Empfänger-/Kanal-/Template-Snapshot valide; Communication/Outboxeintrag atomar |
| `QUEUED` | `SENT` | `MARK_DOCUMENT_SENT` | eindeutige Providerbestätigung; `sent_at`; Audit |
| `QUEUED` | `DELIVERY_FAILED` | `MARK_DOCUMENT_DELIVERY_FAILED` | Fehlercode/-zeit und Versuch protokollieren |
| `DELIVERY_FAILED` | `QUEUED` | `RETRY_DOCUMENT_DELIVERY` | expliziter/konfigurierter Retry; gleicher Document-Inhalt; neuer Versandversuch, keine doppelte Nachricht durch Idempotenz |

Verboten sind:

- `FINAL → DRAFT` oder Änderung des finalen Artefakts/Hashs;
- `SENT → NOT_SENT` als Korrektur der Historie;
- Queue/Send eines nicht finalen Documents außerhalb ausdrücklich als Preview markierter Testkanäle;
- Order-/Fulfilment-/Invoice-/Paymentwechsel wegen Send-Erfolg oder -Fehler;
- Überschreiben einer alten OrderConfirmation oder Invoice-PDF bei Revision/Korrektur.

Der heutige PDF-Generator verwendet Auftragsfelder und `workflowStatus` direkt ([index.html](../../browser_test_merge_31042/index.html#L1170)). Im Ziel rendert er aus der referenzierten eingefrorenen Revision bzw. Invoice und speichert das resultierende Artefakt als Document.

## 7. Appointment-Lifecycle

### 7.1 Zustände

| Zustand | Bedeutung | Terminal? |
|---|---|---|
| `REQUESTED` | Termin angefragt, noch nicht bestätigt | nein |
| `CONFIRMED` | Zeit, Leistung und Ort bestätigt | nein |
| `CHECKED_IN` | Kunde/Leistung vor Ort eingecheckt | nein |
| `IN_PROGRESS` | Terminleistung läuft | nein |
| `COMPLETED` | Terminleistung beendet | ja |
| `CANCELLED` | explizit abgesagt; bleibt historisch | ja |
| `NO_SHOW` | bestätigter Termin wurde ohne Durchführung versäumt | ja |

### 7.2 Erlaubte Übergänge

| Von | Nach | Command | Guards/Wirkungen |
|---|---|---|---|
| *(neu)* | `REQUESTED` | `REQUEST_APPOINTMENT` | existierender Customer; valider Slot, Service, Ort, Zeitzone |
| `REQUESTED` | `CONFIRMED` | `CONFIRM_APPOINTMENT` | Slot weiterhin verfügbar; erforderliche Daten vollständig |
| `REQUESTED` | `CANCELLED` | `CANCEL_APPOINTMENT` | explizite Aktion; Cancellation-Metadaten inkl. vorherigem Status |
| `CONFIRMED` | `CHECKED_IN` | `CHECK_IN_APPOINTMENT` | nicht storniert; zeitlich/administrativ plausibel |
| `CONFIRMED` | `CANCELLED` | `CANCEL_APPOINTMENT` | explizite Aktion; Quelle, Zeit, optionaler Grund |
| `CONFIRMED` | `NO_SHOW` | `MARK_APPOINTMENT_NO_SHOW` | geplanter Terminzeitraum abgelaufen oder autorisierte bewusste Entscheidung |
| `CHECKED_IN` | `IN_PROGRESS` | `START_APPOINTMENT` | Check-in vorhanden |
| `IN_PROGRESS` | `COMPLETED` | `COMPLETE_APPOINTMENT` | Leistungsergebnis/Notiz nach Konfiguration ausreichend |

`RESCHEDULE_APPOINTMENT` ändert keinen Lifecycle. Es behält `appointment_id`, speichert alten und neuen Slot, Zeitzone und Grund, erhöht `reschedule_count` und schreibt `APPOINTMENT_RESCHEDULED`. Wenn ein Provider technisch Cancel+Rebook ausführt, wird diese externe Folge auf dieselbe kanonische Appointment-Identität gemappt, sofern fachlich derselbe Termin gemeint ist.

`CREATE_ORDER_FROM_APPOINTMENT` ist ein eigener, idempotenter Application-Command. Er erzeugt eine neue Order `DRAFT + NOT_ORDERED` mit demselben `customer_id` und `source_appointment_id`; Appointment bleibt unverändert. `COMPLETE_APPOINTMENT` erzeugt ohne explizit freigegebene Konfiguration weder Order noch Invoice noch Payment.

### 7.3 Verbotene Appointment-Übergänge

- jeder Übergang aus `COMPLETED`, `CANCELLED` oder `NO_SHOW` als normale Aktion;
- `NO_SHOW = CANCELLED` oder `NO_SHOW = COMPLETED`;
- Statuswechsel durch Öffnen, Notizbearbeitung, Drucken, Navigation, Refresh oder E-Mail;
- neuer Customer beim Reschedule, bei einem Folgeappointment oder beim Erzeugen einer Order für bestehenden Customer;
- automatische Invoice, Strafe oder Order bei `NO_SHOW` ohne explizite konfigurierte Fachregel.

Der aktuelle SimplyBook-Pfad ruft Provideroperationen direkt auf ([sehvia-app.js](../../browser_test_merge_31042/sehvia-app.js#L968), [Absage](../../browser_test_merge_31042/sehvia-app.js#L969)). Die kanonische Appointmentmaschine muss künftig vor/mit dem Provideradapter persistiert werden; Providerfehler und Konflikte werden sichtbar und verlieren keine lokale Historie.

## 8. Legacy-Statusmapping

Mapping ist eine kontrollierte Migration mit Audit und Rohwertbeibehaltung. Die aktuelle Aliasliste ist in [sehvia-domain.js](../../browser_test_merge_31042/sehvia-domain.js#L171) hinterlegt. Sie darf nicht unverändert als Zielmodell fortgeführt werden.

| Legacywert | Kanonische Interpretation | Dokument/Payment/weitere Fakten | Sicherheit |
|---|---|---|---|
| `Entwurf`, `draft`, `neu` | Order `DRAFT`; Fulfilment `NOT_ORDERED` | keine finale Confirmation | deterministisch, sofern keine widersprechenden Fakten vorhanden |
| `Kostenvoranschlag`, `KVA`, `KV`, `Angebot` | Order bleibt `DRAFT`; Fulfilment `NOT_ORDERED` | `COST_ESTIMATE`-Document/Metadaten und Acceptance separat; fehlendes Artefakt nicht erfinden | deterministisch für Lifecycle, Document ggf. unvollständig markieren |
| `Auftragsbestätigung`, `completed`, `bestätigt` | Order `CONFIRMED`; Fulfilment standardmäßig `NOT_ORDERED` | `ORDER_CONFIRMATION` nur anlegen, wenn reales Artefakt bzw. reproduzierbarer finaler Snapshot belegt ist | expliziter Wert deterministisch; `completed` ohne weitere Evidenz ist Reviewfall |
| `Bestellt`, `order placed` | Order `CONFIRMED`; Fulfilment `ORDERED` | Invoice/Payment unverändert | deterministisch, falls keine Teilbestellung belegt ist |
| `Fertigung`, `In Fertigung`, `In Bearbeitung`, `In Anpassung` | Order `CONFIRMED`; Fulfilment `IN_PRODUCTION` | Invoice/Payment unverändert | deterministisch |
| `Abholbereit`, `Eingetroffen`, `Termin vereinbart`, `Fertig` | Order `CONFIRMED`; Fulfilment `READY_FOR_HANDOVER` | „Termin vereinbart“ kann zusätzlich Appointment/Handover-Termin bedeuten; Rohwert behalten | überwiegend deterministisch, Zusatzbedeutung prüfen |
| `Versand`, `Im Versand`, `Versandt`, `Verschickt` | Order `CONFIRMED`; noch **nicht** `HANDED_OVER` | Shipment-Rohdaten/-projektion; Fulfilment höchstens `READY_FOR_HANDOVER`, bis Zustellung belegt | Review/Shipment-Entscheidung O-06 |
| `Ausgeliefert`, `Abgegeben`, `Abgeschlossen` | Order mindestens `CONFIRMED`; Fulfilment `HANDED_OVER` | nicht automatisch `CLOSED`, fakturiert oder bezahlt | Handover deterministisch; Closure separat |
| `Bezahlt`, `paid` als Workflow | keine sichere Order-/Fulfilmentinterpretation | Payment nur bei realen Invoice-/Paymentbelegen; Handover nicht aus Zahlung ableiten | zwingender `DATA_INCONSISTENCY`-Review |
| `Storniert`, `Storno`, `cancelled` | Order `CANCELLED` | Fulfilment vor Storno aus Historie rekonstruieren und bewahren; Invoices/Payments/Documents separat | Lifecycle deterministisch, Fulfilment ggf. Review |

Zusätzliche Legacyfelder:

- top-level `status = draft` unterstützt `DRAFT`, ist aber keine zweite Source of Truth;
- `status = completed` allein beweist nur eine historische technische Ablageklasse, nicht Handover, Invoice oder Payment;
- `paymentStatus = Offen|Teilbezahlt|Bezahlt` wird nur dann in kanonische Paymenttransaktionen/projektion migriert, wenn Betrag, Invoicebezug, Zeitpunkt und Herkunft belegbar sind;
- `paymentStatus = Storniert` wird nicht in einen Paymentstatus übernommen; Invoice-/Reversal-Evidenz entscheidet;
- ein `quoteApprovedBy/At` belegt Annahme, ersetzt aber nicht die vollständige `CONFIRM_ORDER`-Validierung und den eingefrorenen Snapshot.

### 8.1 Abgeleitete Anzeigephase

Die UI darf eine vereinfachte Phase anzeigen, berechnet sie aber bei jedem Read aus den kanonischen Fakten:

| Lifecycle | Fulfilment / Zusatzfakt | Anzeigephase |
|---|---|---|
| `CANCELLED` | beliebig, bleibt historisch | `Storniert` |
| `DRAFT` | finales, nicht angenommenes `COST_ESTIMATE` | `Kostenvoranschlag` |
| `DRAFT` | sonst `NOT_ORDERED` | `Entwurf` |
| `CLOSED` | separat gespeicherter Fulfilmentfakt | `Abgeschlossen` |
| `CONFIRMED` | `NOT_ORDERED` | `Bestätigt` |
| `CONFIRMED` | `PARTIALLY_ORDERED` | `Teilbestellt` |
| `CONFIRMED` | `ORDERED` | `Bestellt` |
| `CONFIRMED` | `IN_PRODUCTION` | `In Bearbeitung` |
| `CONFIRMED` | `PARTIALLY_READY` | `Teilweise bereit` |
| `CONFIRMED` | `READY_FOR_HANDOVER` | `Abholbereit` |
| `CONFIRMED` | Shipment `DISPATCHED/IN_TRANSIT` | `Versand` (zusätzliche Projektion, O-06) |
| `CONFIRMED` | `HANDED_OVER` | `Ausgeliefert/Übergeben` |

Invoice-, Payment- und Documentzustände werden daneben als eigene Badges angezeigt. Sie ändern die Phase nicht. Die Anzeigephase besitzt keinen Write-Endpunkt und keine eigene Historientabelle.

## 9. Globale verbotene Kopplungen

| Auslöser | Darf niemals implizit bewirken |
|---|---|
| Order speichern/öffnen/reloaden | `DRAFT → CONFIRMED` oder Fulfilmentfortschritt |
| Order bestätigen | Customerduplikat, Invoice, Payment oder `ORDERED` ohne eigene Aktion |
| OrderConfirmation erzeugen/senden | Order-, Fulfilment-, Invoice- oder Paymentwechsel |
| Fulfilment `HANDED_OVER` | Order `CLOSED`, Invoice `FINALIZED` oder Payment `PAID` |
| Invoice erstellen/finalisieren | Orderstatus oder Fulfilmentstatus ändern |
| Payment buchen | Handover, Closure oder Invoice-Inhaltsänderung |
| E-Mail senden/Fehler | fachliche Quellzustände ändern |
| Appointment abschließen/no-show | automatisch Customer, Order, Invoice oder Payment erzeugen |
| Customerstammdaten ändern | historische OrderRevision, Document- oder Invoice-Snapshots überschreiben |
| Storno | Customer, Fulfilmenthistorie, Documents, Invoices oder Payments löschen |

## 10. Korrektur, Recovery und Konflikte

Eine fachliche Korrektur verwendet – je nach Entität – Revision, Gegenbuchung, CorrectionRelation oder neuen Dokumentnachfolger. Ein generischer Statusrücksprung ist kein normales Fachfeature.

Für inkonsistente Legacy-/Syncdaten gilt:

1. Rohdatensatz und beide Konfliktvarianten unverändert sichern.
2. Problem mit Entity-ID, Feldpfad, Ursache und möglicher Reparatur anzeigen.
3. Nur deterministische Reparatur automatisieren, und nur mit eigener `MIGRATE_*`/`REPAIR_*`-Action sowie Audit.
4. Bei Mehrdeutigkeit Benutzerentscheidung verlangen; keine ältere Variante still über die neuere schreiben.
5. Nach Repair alle Relationen, Versionsnummern, Hashes und öffentlichen Nummern erneut prüfen.

Der heutige Domain-Merge verweigert einen Merge bei erkannten Konflikten ([sehvia-domain.js](../../browser_test_merge_31042/sehvia-domain.js#L1735)); dieses fail-closed-Verhalten ist für alle neuen Aggregate beizubehalten.

## 11. Pflicht-Events

Mindestens diese Events müssen rekonstruierbar sein:

- `ORDER_DRAFT_CREATED`, `ORDER_CONFIRMED`, `ORDER_REVISED`, `ORDER_DUPLICATED`, `ORDER_CANCELLED`, `ORDER_CLOSED`;
- `PROCUREMENT_PARTIALLY_PLACED`, `PROCUREMENT_COMPLETED`, `PRODUCTION_STARTED`, `ORDER_PARTIALLY_READY`, `ORDER_READY`, `HANDOVER_RECORDED`;
- `INVOICE_DRAFT_CREATED`, `INVOICE_FINALIZED`, `INVOICE_CANCELLED`, `INVOICE_CORRECTED`;
- `PAYMENT_RECORDED`, `PAYMENT_REVERSED`, `REFUND_RECORDED`, `REFUND_REVERSED`;
- `DOCUMENT_FINALIZED`, `DOCUMENT_QUEUED`, `DOCUMENT_SENT`, `DOCUMENT_DELIVERY_FAILED`, `DOCUMENT_SUPERSEDED`;
- `APPOINTMENT_REQUESTED`, `APPOINTMENT_CONFIRMED`, `APPOINTMENT_RESCHEDULED`, `APPOINTMENT_CANCELLED`, `APPOINTMENT_CHECKED_IN`, `APPOINTMENT_STARTED`, `APPOINTMENT_COMPLETED`, `APPOINTMENT_NO_SHOW`;
- `DATA_INCONSISTENCY_DETECTED`, `LEGACY_STATE_MIGRATED`, `STATE_REPAIR_APPLIED`.

Jedes Event enthält die technische Entity-ID. Öffentliche Nummern können als unveränderlicher Anzeigesnapshot in `metadata` stehen, sind aber nicht seine Identität.

## 12. Mindesttests pro Maschine

### Order

- neue Order bleibt nach Save/Open/Reload `DRAFT + NOT_ORDERED`;
- doppeltes `CONFIRM_ORDER` erzeugt eine Revision, ein Event und höchstens ein Confirmation-Document;
- bestätigte Bearbeitung erzeugt Revision statt Rücksprung;
- Duplikat hat denselben `customer_id`, neue IDs/Nummer und keine verbotenen Daten;
- Storno bewahrt Fulfilment, Documents, Invoice und Payments.

### Fulfilment

- kein Fortschritt im Draft oder nach Storno;
- jeder erlaubte Pfad respektiert Item-Guards;
- Handover setzt weder Paid noch Closed;
- Versand ohne Zustellbeleg setzt nicht `HANDED_OVER`.

### Invoice und Payment

- Create Invoice ändert Order nicht;
- doppelte Finalisierung vergibt genau eine Nummer und ein finales Document;
- finale Inhalte sind unveränderlich; Korrektur bewahrt Original;
- Teilzahlung, Überzahlung, Teilrefund, Vollrefund und Reversals ergeben die definierte Projektion;
- Payment-Doppelklick erzeugt genau eine Transaktion.

### Document

- finaler Hash/Artefakt bleibt nach Customer-/Orderänderung gleich;
- Revision erzeugt Nachfolger statt Überschreiben;
- Sendefehler lässt Order/Invoice unverändert;
- Retry sendet denselben Inhalt idempotent.

### Appointment

- Reschedule behält `appointment_id` und alten Slot im Audit;
- Cancelled und No-show bleiben unterscheidbar und historisch;
- Completion erzeugt ohne expliziten Command keine Order;
- Create Order from Appointment verwendet bestehenden `customer_id` und neue `order_id`.

## 13. Noch zu entscheidende Zustandsfragen

Die folgenden Punkte blockieren nicht die Trennung, benötigen aber vor Produktivmigration eine freigegebene Entscheidung aus [DOMAIN_MODEL.md](DOMAIN_MODEL.md#11-offene-entscheidungen):

- O-05: eigener Quote/Estimate-Aggregat oder `COST_ESTIMATE`-Document über einer Draft-Order;
- O-06: Shipment-/Carrier-Zustandsmaschine und genaue Ableitung von `Versand`;
- O-07: versioniertes ClosureProfile und ein möglicher, streng kontrollierter Reopen-Prozess;
- O-08: zulässige Invoice-Cancellation-/Correctionpfade nach deutschem Billingprofil;
- O-09: SimplyBook-Providerstatus und Cancel+Rebook-Zuordnung;
- O-11: Nullbetragsrechnung, Gutschrift, Überrefund, Fremdwährung und Zahlung nach Korrektur;
- O-12: verbindlicher Dokumenten-Hash, Signatur- und Aufbewahrungsprozess.

Bis zur Entscheidung gilt jeweils die konservative Variante: keine stillen Übergänge, keine erfundenen Tatsachen, keine Überschreibung historischer Daten und sichtbarer Review bei Mehrdeutigkeit.
