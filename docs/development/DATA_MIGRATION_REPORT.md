# SehVia – Data Migration Report

Stand: 2026-08-22 11:22 CEST
Verantwortung: Migration-/Approval-/QA-Gate-Agent
Repository-Checkpoint: `2ea9b39ae37009aea83324cac57ddf5b8bf113d3` (`chore: checkpoint tested SehVia 3.10.47 state`)
Prüfgegenstand: lokaler Web-/Android-Stand, Papierkram-Import, Recovery und OneDrive-Synchronisation

## 1. Gate-Entscheidung

**Status: NICHT FÜR EINE PRODUKTIVE DATENMIGRATION FREIGEGEBEN.**

Der statische Papierkram-Datenbestand ist vollständig abgeglichen und die vorhandenen Domain-/Integrationsprüfungen sind grün. Eine Freigabe für reale SehVia-Daten wäre trotzdem unzulässig, weil im Repository weder der aktuelle IndexedDB-/localStorage-Bestand der produktiv genutzten Geräte noch die verschlüsselte OneDrive-Datei vorliegt. Damit fehlen reale Vorher-Zahlen, Hashes, Beziehungen, Konflikte und ein ausgeführter Rollback-Test.

Vor einem Cutover müssen daher mindestens erfüllt sein:

1. vollständige Live-Inventur aller Geräte und der OneDrive-AppFolder-Datei,
2. bytegenaue, unveränderliche Vorher-Snapshots,
3. Dry-Run auf Kopien,
4. Auflösung der in `APPROVAL_QUEUE` dokumentierten Geschäftsentscheidungen,
5. vollständige quantitative und semantische Reconciliation,
6. erfolgreicher Rollback-Drill,
7. ausdrückliche Cutover-Freigabe.

Bis dahin gilt: keine automatische Kundenverschmelzung, keine Umnummerierung, keine Status- oder Zahlungsableitung ohne Beleg, kein endgültiges Löschen und kein Überschreiben der OneDrive-Datei.

## 2. Prüfgrundlage und Grenzen

### 2.1 Geprüfte Artefakte

| Artefakt | Größe | SHA-256 |
|---|---:|---|
| `papierkram_raw.json` | 1.635.295 Byte | `DEFEB549C2962EC17C19B50E49F3A8B1FAA206FFA152631C41B6F3953075632D` |
| `papierkram-import-data.js` | 2.296.059 Byte | `26BB44A89A6D1B5256CE7FCA695C7B117133D61600B2D3D2263C137BD9FBE409` |
| `papierkram-import-audit.json` | 649 Byte | `AB8F1749F5C3414BE77672EF798611A761D2E4E5E0FBEFCA8433688FEC9B7CA1` |
| `browser_test_merge_31042/papierkram-import-data.js` | 2.296.059 Byte | `26BB44A89A6D1B5256CE7FCA695C7B117133D61600B2D3D2263C137BD9FBE409` |
| `browser_test_merge_31042/index.html` | 3.141.265 Byte | `503DCE3909BEF8EF928252FC1D20D1CBEF8E35A89CE828D9A38BAC7B93253648` |
| `browser_test_merge_31042/sehvia-app.js` beim finalen Testlauf | 517.989 Byte | `67160A50824E160B6F665A400C476B6B76B6DEB9EDE32E097B3AAA35F7676954` |
| `browser_test_merge_31042/sehvia-domain.js` beim finalen Testlauf | 71.467 Byte | `41E30F999E1C36AC295D42946C87D53ACEC6C436EB1C96E49E819AAAEE25852B` |
| `browser_test_merge_31042/sehvia-recovery.js` | 59.243 Byte | `F7B185759A00897452507713BC4B29BDA50238F81B85E15682E0E048ED979228` |

Der Arbeitsbaum wurde parallel weiterentwickelt. Für jeden späteren Dry-Run müssen Commit **und** Datei-Hashes erneut in das Migrationsmanifest geschrieben werden; eine sichtbare Versionsnummer allein reicht nicht.

### 2.2 Nicht verfügbare Produktionsartefakte

Folgende Inhalte konnten nicht gelesen und daher nicht gezählt oder validiert werden:

- IndexedDB und localStorage des tatsächlich genutzten Windows-Browsers,
- WebView-Datenbank und localStorage der installierten Android-App,
- eventuelle weitere Geräteprofile oder Browser-Origins (`localhost`, `127.0.0.1`, `file://`),
- die OneDrive-Datei `sehvia-daten-v1.enc.json` einschließlich Drive-Item-ID, ETag und Versionshistorie,
- lokal exportierte `sehvia-auftraege-*.json`, `sehvia-komplettsicherung-*.json`, `SehVia-Datenrettung-*.json` und Kunden-CSV-Dateien außerhalb des Repositories,
- ein Laufzeitbericht aus `sehviaPapierkramImportReportV1`, insbesondere `ambiguousMatches`, `contactDifferencesKept` und `existingCustomersRenumbered`,
- reale Zählwerte für getrennte Termine, Refraktionen, Dokumente, Rechnungen und Zahlungen, weil diese im aktuellen Client überwiegend eingebettet statt als eigenständige Entitäten vorliegen.

Alle in diesem Bericht als „unbekannt“ bezeichneten Werte sind deshalb vor Cutover zwingend auf dem realen Datenbestand zu erheben.

### 2.3 Freeze-Nachtrag: P0-Quellpfade

Die zuvor identifizierten ausführbaren P0-Zuordnungspfade sind im eingefrorenen Quellstand geschlossen:

- Die Papierkram-Migration matcht nicht mehr allein über Name/Adresse. Sie ergänzt nur dieselbe explizite, namenskompatible Kundennummer und stoppt bei widersprüchlichen Nummer-/Namenskombinationen **vor** dem Schreiben.
- Die Rechnungszuordnung ermittelt die Kundennummer aus der technischen Kundenreferenz bzw. der am Auftrag gespeicherten Kundennummer, blockiert Mehrfachbesitz/Widerspruch und öffnet oder versendet keinen abweichenden gespeicherten Beleg.
- Domain 1.0.1 schützt beim Duplizieren die Trennung technischer Kunden-ID und öffentlicher Kundennummer und bietet eine eigene idempotente, auditierte Zahlungsaktion.

Damit sind diese Code-Gates grün. Ungeklärt bleibt, ob eine ältere bereits ausgeführte App-Version im Live-Bestand zuvor falsche Verknüpfungen, Nummern oder importierte Varianten erzeugt hat. Diese Frage kann ausschließlich die Vorher-Inventur inklusive `sehviaPapierkramImportReportV1`, Kunden-/Auftrags-Crosswalk und Rechnungsstichprobe beantworten; sie bleibt ein P0-Datengate.

## 3. Inventar der Datenquellen

### 3.1 Lokaler Browser-/WebView-Bestand

| Priorität | Speicherort / Schlüssel | Format / Inhalt | Versionsstand | Verlustschutz / Feststellung |
|---:|---|---|---|---|
| 1 | IndexedDB `SehViaHausbesuchDB`, Version 1, Store `kv`, Key `orders` | Roharray aller Aufträge einschließlich Papierkorb- und Konfliktvarianten | Auftragsdaten derzeit `data.schemaVersion` bis 34 | Primäre lokale Auftragsquelle. Muss als roher Store-Eintrag vor jeder Normalisierung exportiert werden. |
| 1 | derselbe Store, Key `draft` | aktueller Eingabezwischenstand | Schema 34 nach Laufzeitnormalisierung | Separat sichern; darf nicht mit einem Auftrag verwechselt werden. |
| 2 | derselbe Store, Key `lastBackupAt` | Zeitstempel | ohne Inhaltsbindung | Belegt nur einen behaupteten Exportzeitpunkt, nicht Datei, Hash oder Vollständigkeit. |
| 2 | derselbe Store, beliebige Keys mit `backup`/`sicher` | eventuell ältere Sicherungsobjekte | unbekannt | Recovery inventarisiert diese generisch. Jeder Key muss roh erhalten bleiben. |
| 1 | derselbe Store, Key `sehviaRecoveryPre31046V1` | create-once Recovery-Snapshot | `sehvia-recovery-v1` | Erfasst lokale Aufträge, Draft, erkannte Sicherungen, Kunden, Legacy-Bestände, Auftrags-Tombstones und eingebettete Papierkram-Daten. Nicht ersetzen. |
| 2 | localStorage `sehviaV23_orders`, `sehviaV23_draft`, `sehviaV23_lastBackupAt` | Fallback bei fehlendem IndexedDB | Legacy/V23 | Kann je Origin abweichen. Alle Origin-Varianten getrennt inventarisieren. |
| 2 | localStorage `sehviaCompletedOrders` | Legacy-Auftragsarray | Legacy | Wird bei erfolgreicher IDB-Übernahme entfernt. Deshalb vor Start/Upgrade roh sichern. |
| 2 | localStorage `sehviaHausbesuch` | Legacy-Draft | Legacy | Wird bei erfolgreicher IDB-Übernahme entfernt. Rohwert vor Start sichern. |
| 1 | localStorage `sehviaCustomerMastersV1` | Kundenstammdatenarray | V1 | Zweite Identitätsquelle neben eingebetteten Auftragskundendaten und OneDrive. |
| 1 | Auftragsfelder `customerNo`, `customerMasterId` plus eingebettete Kundendaten | historische/operative Kundenkopie pro Auftrag | gemischt | Beziehung und Snapshot sind aktuell nicht sauber getrennt; vor Migration beide Werte bewahren. |
| 1 | Auftragsmetadaten `recycleBin` | Soft-Delete-Informationen und vorherige Statuswerte | aktuell | Papierkorbdatensätze bleiben im Roharray; gefilterte UI-Ansicht ist keine vollständige Inventur. |
| 1 | `sehviaOneDriveDeletedOrdersV1`, `sehviaOneDriveDeletedCustomersV1` | Tombstones `ID -> timestamp` | V1 | Können lokale oder Cloud-Datensätze ausblenden. Roh sichern und nur mit revisionssicherer Regel anwenden. |
| 2 | `sehviaOneDriveOrderBasesV1` | gemeinsamer Digest und `syncedAt` je Auftrag, quota-bedingt ggf. nur letzte 500 | V1 | Nur Digest, kein vollständiger Basissnapshot. Fehlende Basis erzwingt bei Aufträgen einen Konflikt. |
| 2 | `sehviaPapierkramImport20260820V1` | Einmal-Migrationsmarker | V1 | Marker allein beweist weder vollständigen Import noch Reconciliation. |
| 1 | `sehviaPapierkramImportReportV1` | Laufzeitbericht zur Kunden-/Auftragsübernahme | V1 | Vor Cutover aus jedem Gerät exportieren; im Repository nicht vorhanden. |
| 1 | `sehviaRecoveryRestoreDone31046V1`, `sehviaRecoveryExportReceipt31047V1`, `sehviaRecoveryPendingExport31047V1`, `sehviaRecoveryResolved31046V1` | Recovery-Status und an Inventar/Snapshot gebundener Exportbeleg | V1 | Für Chain-of-Custody sichern, aber nicht als Geschäftsdatensatz migrieren. |
| 3 | `sehvia-frame-brands-v1` | benutzerdefinierte Fassungsmarken | V1 | Einstellung/Stammliste; OneDrive führt Mengen zusammen. |
| 3 | `sehviaDisplayCalibration` | Anzeige-Kalibrierung | ohne Version | Geräteeinstellung, kein Geschäftsdatensatz. |
| 3 | `sehviaSimplyBookConfigV1` | Firma, Benutzer, optional Passwort, Importoptionen | V1 | Geheimnisse nicht in Geschäftsdatensnapshot übernehmen. Separat verschlüsselt behandeln bzw. neu verbinden. |
| 3 | sessionStorage `sehviaActiveWorkflow`, `sehviaPendingNewCustomerWorkflow`, `sehviaPendingCustomerWorkflow`, `sehviaNextWorkflow` | vorübergehender UI-/Navigationszustand | transient | Nicht migrieren; nur bei der Inventur als Nicht-Geschäftsdaten klassifizieren. |

### 3.2 Benutzerexporte und Recovery

| Quelle | Inhalt | Feststellung |
|---|---|---|
| `sehvia-auftraege-YYYY-MM-DD.json` | `schemaVersion`, Exportzeit, Auftragsarray | Import ersetzt Datensätze mit gleicher technischer ID. Deshalb niemals ohne Vorher-Snapshot als Migrationsmechanismus verwenden. |
| `sehvia-komplettsicherung-<timestamp>.json` | Anwendungsversion, Schema, Kunden, aktive Aufträge | Gute zusätzliche Quelle, enthält aber nicht zwingend Papierkorb, Tombstones, OneDrive-Basen, Recovery-Metadaten oder lokale Geheimnisse. |
| `sehvia-kunden-<timestamp>.csv` | reduzierte Kundenansicht | Nur Kontroll-/Vergleichsquelle; nicht verlustfrei und nicht als Primärquelle importieren. |
| `SehVia-Datenrettung-<timestamp>.json` | unveränderlicher Snapshot, aktuelles Inventar, Restore-Vorschau, Hashbindung | Stärkste vorhandene lokale Rettungsquelle. Vor Restore und nochmals nach Restore erforderlich. |
| Android-private Dateien `pending-text-exports/*` und SharedPreferences `sehvia_native_text_save_v1` | vorgemerkter Recovery-Export samt Länge/Hash/Ergebnis | Nur temporäre Export-Chain-of-Custody; nach bestätigtem Export bereinigen, nicht als Geschäftsbestand behandeln. |

Die Recovery-Union priorisiert aktuellen IDB-Rohbestand, Laufzeitrohbestand, sichtbare Aufträge, erkannte IDB-Sicherungen, Legacy-/V23-Bestände, unveränderliche Snapshots und zuletzt die eingebetteten Papierkram-Aufträge. Abweichende Varianten derselben ID werden nicht verworfen, sondern mit eigener ID als `sehviaRecoveryConflict` in den kontrollierten Papierkorb gelegt. Das ist ein brauchbarer Rettungsmechanismus, aber keine vollständige kanonische Migration.

### 3.3 Papierkram-Quellen

| Quelle | Inhalt | Statisch belegter Umfang |
|---|---|---:|
| `papierkram_import_2025_2026/` | ursprüngliche CSV-/PDF-Dateien 2025/2026 | im Arbeitsstand absichtlich ignorierte Rohquelle; vor Migration separat unveränderlich archivieren |
| `papierkram_raw.json` | extrahierte Kontakte, Kontaktversionen, Rechnungen, PDF-Rohtext und Positionen | 199 Kontakte, 400 Kontaktversionen, 307 Rechnungs-PDFs, 636 Positionen |
| `papierkram-import-data.js` | deterministisches Importpaket | 199 Kontakte, 323 erzeugte Aufträge |
| `browser_test_merge_31042/papierkram-import-data.js` | in die App eingebettete identische Kopie | Hash identisch mit Root-Payload |
| `papierkram-import-audit.json` | Reconciliation-/Klassifikationsbericht | 15 gesplittete Rechnungen; 67.908,96 EUR Quelle = Zuordnung; 0 Extraktionsanomalien |

Verteilung der statischen Quelle:

- Rechnungsstatus: 259 `Bezahlt`, 39 `Storniert`, 4 `Unbezahlt`, 3 `Entwurf`, 1 `Teilweise bezahlt`, 1 `Gemahnt`.
- Belegtypen: 266 `Rechnung`, 39 `Stornorechnung`, 2 `Gutschrift`.
- Erzeugte Auftragstypen: 282 `Brille`, 39 `Sonstiges`, 2 `Kontaktlinsen`.
- Erzeugte Workflowwerte: 274 `Bezahlt`, 39 `Storniert`, 7 `Ausgeliefert`, 3 `Entwurf`.
- 49 Sonnenbrillen ohne Rezeptwerte wurden ausdrücklich ohne erfundene Refraktionswerte erhalten.

Die Zahl 274 bei `Bezahlt` ist größer als die 259 bezahlten Quellrechnungen, weil Rechnungen in mehrere Aufträge aufgeteilt wurden. Daraus darf ohne fachliche Entscheidung **nicht** gefolgert werden, dass ebenso viele eigenständige Zahlungen existieren.

### 3.4 OneDrive

| Artefakt | Format / Inhalt | Feststellung |
|---|---|---|
| AppFolder-Datei `sehvia-daten-v1.enc.json` | Envelope `sehvia-aes-gcm-v1`, PBKDF2/SHA-256, 210.000 Iterationen, AES-GCM-256 | Enthält verschlüsselt Payload `sehvia-cloud-v1`. Vor jeder Synchronisation Ciphertext, Drive-Item-ID, ETag, Version und Hash sichern. |
| Payload `sehvia-cloud-v1` | `orders`, `customers`, `frameBrands`, `deletedOrders`, `deletedCustomers`, Geräte-/Zeitmetadaten | Ist eine zusätzliche aktive Quelle, nicht nur Backup. |
| localStorage `sehviaOneDriveConfigV1` | Tenant, Access-/Refresh-Token, Passphrase, Auto-Sync, letzte Sync-Zeit | Geheimnisse nie in Migrationstabellen oder Berichte kopieren. Nur Konfigurationsmetadaten inventarisieren. |
| `SehVia-Android-Aktuell.apk`, `SehVia-Android-Update.json` | App-Verteilung | Keine Geschäftsdatensätze; getrennt von Datenmigration versionieren. |

Aufträge besitzen eine Konfliktmarkierung mit vollständigem `localSnapshot`, `remoteSnapshot`, `baseDigest`, Konfliktcodes und `requiresReview`. Ohne bekannte Basis bzw. bei beidseitiger Änderung wird nicht still zusammengeführt. Kundenstammdaten werden dagegen bei gleicher ID aktuell mit `newerEntry` nach Zeitstempel ausgewählt. Dieser asymmetrische Schutz ist ein P0-Blocker.

### 3.5 SimplyBook-Termine und externe Kundenquelle

| Quelle | Inhalt | Feststellung |
|---|---|---|
| SimplyBook API `user-api.simplybook.me` | Remote Bookings, Services/Events, Units/Provider und Clients | Aktive externe Produktionsquelle; Bestand liegt nicht im Repository und muss per autorisiertem read-only Export inventarisiert werden. |
| localStorage `sehviaSimplyBookConfigV1` | Company, Benutzer, optional Passwort, Auto-Import | Nur Konfiguration. Secrets nicht migrieren; Verbindung nach Cutover neu autorisieren. |
| Laufzeitarrays `simplyBookBookings`, `simplyBookEvents`, `simplyBookUnits` | normalisierte, nicht kanonisch persistierte Provideransicht | Ein App-Neustart lädt erneut vom Provider; ohne eigenen Snapshot gibt es keine vollständige lokale Terminhistorie. |
| normalisiertes Booking | Provider-ID, Start/Ende, Event-/Unit-/Client-ID, Kunden-/Adressangaben und unverändertes `raw`-Objekt | Provider-ID als ExternalIdentifier erhalten; neue interne Appointment-ID nicht mit Cancel+Rebook verwechseln. |

Die aktuelle Kundensynchronisation sucht SimplyBook-Clients über gleiche E-Mail **oder** gleiche Telefonnummer, ergänzt Felder/Terminadresse und kann neue Kundennummern anlegen. Gemeinsam genutzte Kontaktdaten oder Providerdubletten können dadurch eine falsche Kundenakte treffen. SimplyBook bleibt bis `AQ-APPT-001` im Migrationslauf read-only; Customer-Zuordnungen werden nicht automatisch bestätigt.

## 4. Aktuelles Datenmodell und Zielabbildung

Die folgende Abbildung beschreibt eine verlustfreie Staging-Zuordnung. Sie ist **keine** Erlaubnis, die Produktdaten jetzt zu transformieren.

### 4.1 Kunden

| Aktuelles Feld / Quelle | Kanonisches Ziel | Migrationsregel |
|---|---|---|
| Kundenmaster `id` | `Customer.id` oder `ExternalIdentifier` | Wenn `id` fachliche Kundennummer ist, neue technische ID vergeben und alten Wert als unveränderliche Legacy-ID erhalten. Keine Neuzuordnung ohne Mappingtabelle. |
| `customerNo` | öffentliche Kundennummer | Exakt erhalten und für immer reservieren, auch bei Archivierung/Löschung. Konflikte nicht automatisch lösen. |
| `salutation`, `firstName`, `lastName`, `birth` | Customer-Kernfelder | Originalwert plus normalisierte Suchform speichern. Normalisierung darf den Originalwert nicht ersetzen. |
| `phone`, `email` | `ContactPoint` | Typ, Originalwert, normalisierte Suchform und Quellsystem erhalten. |
| `street`, `houseNo`, `postalCode`, `city` | `CustomerAddress` | Als versionierte Adresse übernehmen; historische Belegadresse separat lassen. |
| Pflegeheim-, Betreuer-, Vollmachtfelder | Customer-Beziehungen/Notizen | Nicht in freie Namenserweiterung pressen; Originalfelder im Quellpayload erhalten. |
| im Auftrag eingebettete Kundendaten | Order-/Document-/Invoice-Snapshot | Nicht mit aktuellem Kundenmaster überschreiben. Beziehung zum Kunden separat auflösen. |
| Papierkram `papierkramContactJson` | unveränderlicher Importquellpayload | Byte-/strukturgetreu erhalten; nicht nur gemappte Teilfelder. |
| `papierkramContactVersionsJson` | `CustomerVersion` bzw. Quellversionsarchiv | Reihenfolge und `_sourceYear` erhalten. Keine Version verwerfen. |
| Papierkram `Kunden-/Lieferantennr.` | externe/öffentliche Kundennummer | Nicht automatisch gegen lokale Nummer gewinnen lassen; Entscheidung `AQ-MIG-001`. |
| OneDrive-Kundenvarianten | `DataConflict` + beide Snapshots | Zeitstempel darf nicht allein entscheiden. Bis zur Freigabe beide Varianten erhalten. |

### 4.2 Aufträge, Refraktion und Positionen

| Aktuelles Feld / Quelle | Kanonisches Ziel | Migrationsregel |
|---|---|---|
| Auftrag `id` / `data.recordId` | `Order.id` plus Legacy-ID | Identität beibehalten; bei technischer Neu-ID eine 1:1-Mappingtabelle anlegen. Beide aktuellen Spiegelwerte auf Konflikt prüfen. |
| `data.fields.orderNo` | öffentliche Auftragsnummer | Exakt erhalten und über aktive, Papierkorb-, stornierte und archivierte Datensätze reservieren. |
| `status`, `workflowStatus`, `fields.workflowStatus` | getrennte Zustandsdimensionen | Rohwerte erhalten; nur anhand freigegebener Matrix migrieren. Widersprüche als `DATA INCONSISTENCY`, nicht als Entwurf behandeln. |
| `statusAudit`, Operation-/Korrekturmetadaten | append-only `AuditEvent` | Reihenfolge, Akteur, Grund, Aktion und operationId erhalten. |
| `orderType`, `glassesType`, `orderSubtype` | Order-Typ und fachliche Klassifikation | Originalbezeichnungen mitführen; Klassifikation versioniert und nachvollziehbar. |
| Produkt-, Fassungs-, Glas- und Preisfelder | `OrderItem` + Order-Preissnapshot | Keine Neuberechnung historischer Preise. Rohfelder zusätzlich im Quellpayload behalten. |
| `rSph`, `rCyl`, `rAxis`, `rAdd`, linke Entsprechungen, Prismafelder | `RefractionVersion` / auftragsspezifischer Refraktionssnapshot | Niemals eine ältere Messung durch aktuelle Werte überschreiben. Herkunft und Zeitpunkt erhalten; fehlende Werte nicht ergänzen. |
| `deposit`, `balance`, `paymentPlanJson` | Zahlungsplan/Saldo-Projektion | Nicht ohne Transaktionsbeleg als `Payment` materialisieren. |
| `invoiceJson`, `invoiceIdentity` | importierter Invoice-Snapshotkandidat | Original-JSON unverändert erhalten; vor kanonischer Rechnung fachlich und rechnerisch validieren. |
| Signatur-, Prüf- und Freigabefelder | Document/Approval/Audit-Snapshot | Inhalt, Zeitstempel und Fingerprint erhalten. Nachträgliche Auftragsänderung darf historischen Beleg nicht verändern. |
| `recycleBin` | Archiv-/Löschstatus | `previousStatus` und Zeitstempel erhalten; nicht als Auftrags-Lifecycle-Status migrieren. |
| OneDrive `oneDriveMergeConflict` | `DataConflict` | Beide Vollsnapshots, Basisdigest und Konfliktcodes bis zur manuellen Auflösung erhalten. |

### 4.3 Papierkram-Rechnungen und Zahlungen

| Papierkram-Feld | Kanonisches Ziel | Regel |
|---|---|---|
| `Rechnungsnr.` / `papierkramInvoiceNo` | Invoice-Anzeigenummer | Exakt erhalten, eindeutig reservieren; Split-Aufträge dürfen keine neuen historischen Rechnungsnummern vortäuschen. |
| `Typ` | Invoice-/Correction-Typ | `Rechnung`, `Stornorechnung`, `Gutschrift` getrennt abbilden; Beziehungen zwischen Korrektur und Original nur mit Quellbeleg. |
| `Datum`, `Fälligkeitsdatum` | Ausstellungs-/Fälligkeitsdatum | Quellwert erhalten; kein Ersatz durch Importdatum. |
| `Kundennummer`, Adresse, Name | BillingParty-Snapshot | Nicht durch aktuellen Kundenmaster ersetzen. |
| `Netto`, `USt.`, `Brutto` | Invoice-Totalsnapshot | Decimal-Werte, Währung und Originaltext erhalten; Summe muss zu Positionen und Quelle passen. |
| PDF-Positionen | InvoiceLine-Snapshot | Originalbeschreibung, Menge, Einheit, Steuer, Einzel- und Gesamtwert erhalten. |
| `Bezahlt`, `letztes Bezahldatum`, Status | historische Zahlungsevidenz | Noch keine einzelne Zahlungstransaktion. Entscheidung `AQ-PAY-001`. |
| PDF-Datei, `sourcePath`, `rawText` | `Document` + Provenienz | Originalbinärdatei hashen und unveränderlich verknüpfen; Entscheidung `AQ-DOC-001`. |
| `papierkramInvoiceCsvJson`, `papierkramPositionsJson`, `papierkramAllocatedPositionsJson` | Importquellpayload und Transformationsnachweis | Vollständig erhalten. Allokation darf Quelle nicht ersetzen. |

### 4.4 Termine

| Aktuelles SimplyBook-Feld / Verhalten | Kanonisches Ziel | Migrationsregel |
|---|---|---|
| Booking `id` / `booking_id` | `ExternalIdentifier` an Appointment | Niemals als providerübergreifende technische Appointment-ID wiederverwenden. |
| `start`, `end` und Providerzeitzone | Appointment-Slot plus Zeitzone | Originaltext, normalisierter Zeitpunkt und Providerzeitzone bewahren; keine lokale Zeitzone raten. |
| `eventId`, `unitId` | AppointmentService-/Location-/Providerreferenz | Providerkatalog versioniert inventarisieren; unbekannte Codes als Reviewfall erhalten. |
| `clientId` und Booking-Kundendaten | External Customer Link | Nur über freigegebenen Customer-Crosswalk mit Customer verbinden; E-Mail/Telefon allein bestätigen keine Identität. |
| Providerstatus | Appointment-Lifecycle + ExternalSyncRecord | Rohstatus und Historie erhalten; Mapping gemäß freigegebener Providerpolitik. |
| Cancel+Rebook | Reschedule oder zwei fachliche Termine | Nicht automatisch entscheiden; `AQ-APPT-001`. Beide Provideroperationen im Audit erhalten. |
| unverändertes `raw`-Booking | Importquellpayload | Vollständig, gehasht und mit Abrufzeitpunkt erhalten. |

### 4.5 Vorläufige Statusabbildung – nicht freigegeben

| Aktueller Rohwert | Order Lifecycle | Fulfilment | Document | Invoice | Payment | Bemerkung |
|---|---|---|---|---|---|---|
| `Entwurf` | `DRAFT` | `NOT_ORDERED` | keines ableiten | keines ableiten | keines ableiten | eindeutig |
| `Kostenvoranschlag` | `DRAFT` | `NOT_ORDERED` | `COST_ESTIMATE` nur bei vorhandenem Beleg | keines | keines | Annahme bestätigt den Auftrag über eigene Aktion; Rohwert bleibt erhalten |
| `Auftragsbestätigung` | `CONFIRMED` | `NOT_ORDERED` | Bestätigung nur bei belegter Dokumenterzeugung | keines | keines | Statusname ist kein Dokumentnachweis |
| `Bestellt` | `CONFIRMED` | `ORDERED` | keine Ableitung | keine Ableitung | keine Ableitung | vorläufig eindeutig |
| `Fertigung` | `CONFIRMED` | `IN_PRODUCTION` | keine Ableitung | keine Ableitung | keine Ableitung | vorläufig eindeutig |
| `Abholbereit` | `CONFIRMED` | `READY_FOR_HANDOVER` | keine Ableitung | keine Ableitung | keine Ableitung | vorläufig eindeutig |
| `Versand` | `CONFIRMED` | nicht als `HANDED_OVER` werten; letzten belegten Fulfilmentfakt erhalten | keine Ableitung; separater Shipment-/Dispatch-Fakt erforderlich | keine Ableitung | keine Ableitung | „versandt“ beweist keine Zustellung; Semantik in `AQ-STATUS-001` freigeben |
| `Ausgeliefert` | `CONFIRMED` | `HANDED_OVER` | keine Ableitung | keine Ableitung | keine Ableitung | nicht automatisch `CLOSED`; Closure-Regel separat freigeben |
| `Bezahlt` | unbekannt / Review | keinen Handover ableiten | keine Ableitung | Quellbeleg prüfen | nur bei belastbarer Evidenz `PAID` | aktuell überladener Legacywert |
| `Storniert` | `CANCELLED` | letzten belegten Fulfilmentwert bewahren | keine Ableitung | Storno/Gutschrift nur bei Beleg | keine Ableitung | Fulfilment- und Finanzhistorie separat |
| `Papierkorb` | vorherigen Lifecycle erhalten | vorherigen Fulfilmentwert erhalten | unverändert | unverändert | unverändert | ausschließlich Lösch-/Archivcontainer |
| Papierkram `Teilweise bezahlt` | keine Ableitung | keine Ableitung | keine Ableitung | `OPEN/PARTIAL?` | `PARTIAL` nur nach Zahlungsfreigabe | Rohbetrag und Datum erhalten |
| Papierkram `Unbezahlt` / `Gemahnt` | keine Ableitung | keine Ableitung | keine Ableitung | `OPEN/OVERDUE?` | `UNPAID` | Mahnstatus nicht als Fulfilment verwenden |

Die verbindliche Matrix ist Gegenstand von `AQ-STATUS-001` und `AQ-PAY-002`.

## 5. Verlustfreie Versions- und Snapshot-Strategie

### 5.1 Migrationsmanifest

Jeder Lauf erhält eine unveränderliche `migrationRunId` und ein signiertes bzw. gehashtes Manifest mit:

- Startzeit, Endzeit, ausführender Person/Gerät,
- Repository-Commit und Hash aller ausgeführten Transformationsdateien,
- Quellsystem, Origin/Profil, Speicherort, Schema-/App-Version,
- Rohdateiname bzw. Store/Key, Byteanzahl, Datensatzanzahl und SHA-256,
- OneDrive Drive-Item-ID, ETag, Versions-ID und Ciphertext-Hash,
- Ziel-Schema, Transformationsversion und freigegebene Approval-IDs,
- Vorher-/Nachher-Zählwerten und Reconciliation-Ergebnis,
- Konfliktliste und expliziten Entscheidungen,
- Cutover- und gegebenenfalls Rollback-Zeitpunkt.

### 5.2 Snapshot-Paket vor jeder Mutation

Das Paket muss mindestens enthalten:

1. vollständigen IndexedDB-Export aller Store-Einträge als Rohwerte,
2. raw localStorage-Dump aller oben inventarisierten Keys je Origin/Profil,
3. aktuelle Recovery-JSON vor einer Wiederherstellung,
4. `sehviaCustomerMastersV1`, eingebettete Auftragskunden und beide Tombstone-Sets,
5. OneDrive-Ciphertext unverändert plus Graph-Metadaten; entschlüsselter Payload nur in geschützter Arbeitskopie,
6. autorisierten read-only SimplyBook-Export von Bookings, Clients, Services und Units samt Abrufzeitpunkt,
7. alle Papierkram-Rohdateien, JSON-Artefakte, PDFs und Auditdateien,
8. alle vom Benutzer bereitgestellten älteren Exporte,
9. App-/APK-Version und Datei-Hashes,
10. ein Inhaltsmanifest ohne Secrets.

Access-/Refresh-Token, OneDrive-Passphrase und SimplyBook-Passwort dürfen nicht in das Geschäftsdatensnapshot oder die Dokumentation gelangen. Falls Konfiguration gesichert werden muss, erfolgt dies getrennt verschlüsselt mit restriktivem Zugriff.

### 5.3 Staging und Versionierung

- Originalquellen bleiben read-only.
- Jede Quellentität erhält `sourceSystem`, `sourceDevice`, `sourceOrigin`, `sourceKey`, `sourceRecordId`, `sourceHash`, `sourceSchemaVersion`, `importRunId` und unveränderten `originalPayload`.
- Technische Ziel-IDs werden separat erzeugt; eine unveränderliche Crosswalk-Tabelle verbindet jede Quelle 1:1 mit der Ziel-ID.
- Öffentliche Kunden-, Auftrags- und Rechnungsnummern werden nie neu vergeben oder recycelt.
- Normalisierung erzeugt neue Versionen; sie überschreibt niemals den Rohwert.
- Order-, Refraction-, Document-, Invoice- und BillingParty-Snapshots werden nach fachlicher Finalisierung unveränderlich.
- Audit- und Konfliktereignisse sind append-only.
- Doppelte Ausführung derselben `migrationRunId` muss idempotent sein.
- Mehrdeutige Datensätze werden als `PENDING_REVIEW` importiert und bleiben neben allen Varianten sichtbar.

## 6. Kontrollierter Migrationsablauf

### Phase 0 – Freeze

- automatische OneDrive-Synchronisation deaktivieren,
- App auf allen Geräten schließen bzw. Schreibsperre aktivieren,
- Versions-/Origin-Liste erfassen,
- keine Papierkram-Migration, Kundensynchronisation oder Start-Autospeicherung ausführen,
- keine SimplyBook-Anlage, -Änderung, -Absage oder automatische Kundenübernahme ausführen,
- Cutover-Verantwortliche und Freigaben dokumentieren.

### Phase 1 – Inventur und Sicherung

- alle Quellen roh lesen,
- Counts, IDs, öffentliche Nummern, Beziehungen, Hashes und Tombstones erfassen,
- Snapshot-Paket zweimal verifizieren,
- mindestens eine Kopie außerhalb des Arbeitsgeräts ablegen,
- Wiederherstellbarkeit stichprobenartig und per Hash prüfen.

### Phase 2 – Dry-Run auf Arbeitskopie

- neues, namespaced Ziel anlegen; Quellstores nicht verändern,
- Rohdaten laden und Crosswalk erzeugen,
- Konflikte klassifizieren, aber nicht automatisch „reparieren“,
- freigegebene Feld- und Statusabbildungen deterministisch anwenden,
- PDFs binär hashen und mit Provenienz verknüpfen,
- keine E-Mail, Rechnung, Zahlung, Löschung oder Cloud-Schreiboperation auslösen.

### Phase 3 – Reconciliation und Review

- alle Prüfungen aus Abschnitt 7 ausführen,
- P0/P1-Abweichungen auf null bringen oder ausdrücklich mit Approval dokumentieren,
- stichprobenartig historische Kundenakten, Split-Rechnungen, Gutschriften, Stornos, Refraktionen und Papierkorbvarianten rekonstruieren,
- unabhängige QA-Abnahme einholen.

### Phase 4 – Kontrollierter Cutover

- unmittelbar vor Cutover Delta-Snapshot erstellen,
- ETag-/Versionskonflikte prüfen,
- Migration atomar ausführen oder Zielpointer umschalten,
- neue Anwendung zunächst ohne Auto-Sync und ohne irreversible Aktionen starten,
- Post-Migration-Reconciliation wiederholen,
- erst danach OneDrive kontrolliert mit Compare-and-Swap/ETag aktivieren.

### Phase 5 – Beobachtung und Legacy-Aufbewahrung

- Legacy-Stores und Snapshots read-only erhalten,
- Migrations- und Konfliktmetriken überwachen,
- keine Altquelle löschen, bis Aufbewahrungsfrist und zweiter unabhängiger Restore-Test freigegeben sind.

## 7. Reconciliation-Matrix

### 7.1 Quantitative Pflichtprüfungen

| Entität / Quelle | Vorher | Nachher | Bestehensregel |
|---|---:|---:|---|
| Customer-Quellrecords | live zu erheben | live zu erheben | Jeder Quellrecord hat genau einen Crosswalk oder einen offenen Konflikt; keine stille Zusammenfassung. |
| Customer-Versionen | Papierkram statisch 400; lokal unbekannt | entsprechend Quelle | Alle Versionen und Originalpayloads vorhanden. |
| Appointments | unbekannt/derzeit nicht separat | Zielcount | Kein Termin verloren; jeder Link nachvollziehbar. |
| Refractions / RefractionVersions | eingebettet, live zu zählen | Zielcount | Jeder nichtleere optische Snapshot wird genau einmal übernommen. |
| Orders roh | live IDB + Legacy + Recovery + Cloud zu erheben | Zielcount | Jede eindeutige Quellidentität vorhanden; Varianten nicht verworfen. |
| OrderItems | Papierkram 636 Quellpositionen; lokale Felder live zu zählen | Zielcount | Jede Position bzw. belegte Zuordnung nachvollziehbar. |
| Documents | Papierkram 307 PDFs; lokale Dokumente unbekannt | Zielcount | Jede Binärdatei gehasht und referenziert oder ausdrücklich als fehlend gemeldet. |
| Invoices | Papierkram 307 Quellrechnungen | Zielcount | Keine Split-Auftragsgruppe erzeugt eine zusätzliche historische Rechnung. |
| Payments | keine eigenständige Quellliste | nach Approval | Keine erfundene Zahlung; Summe je Invoice nie über Quelle. |
| Tombstones / Papierkorb | live zu erheben | Zielcount | Jeder Löschhinweis und jede wiederherstellbare Variante erhalten. |

### 7.2 Semantische Pflichtprüfungen

1. Jeder Auftrag verweist nachher auf denselben fachlichen Kunden wie vorher; die eingebettete historische Kundenkopie bleibt unverändert.
2. Technische IDs und öffentliche Nummern sind eindeutig; Nummern aus Papierkorb, Storno, Korrektur und Archiv bleiben reserviert.
3. Kein Order-Status fällt durch Normalisierung, Reload oder Merge still zurück.
4. `Auftragsbestätigung` wird nicht als Dokument gezählt, wenn kein Dokumentbeleg existiert.
5. Fulfilment, Invoice und Payment werden nicht voneinander abgeleitet, außer die freigegebene Regel und Evidenz liegen vor.
6. Jede Papierkram-Rechnung behält Nummer, Typ, Datum, BillingParty-Snapshot, Originalpositionen und Bruttosumme.
7. Summe der Papierkram-Zuordnungen bleibt exakt 67.908,96 EUR; jede der 307 Quellen ist genau einmal als Rechnung vertreten.
8. Split-Rechnungen behalten eine gemeinsame Invoice-Identität und nachvollziehbare Auftragszuordnungen.
9. Jede Gutschrift/Stornorechnung bleibt als eigener Belegtyp mit Rohdaten erhalten.
10. RefractionVersionen bleiben zeitlich und auftragsbezogen rekonstruierbar; fehlende Werte bleiben fehlend.
11. OneDrive-Konflikte enthalten lokale und Cloud-Variante; keine Variante verschwindet vor manueller Entscheidung.
12. Customer-Konflikte erhalten ebenfalls beide Varianten; „neuerer Zeitstempel“ ist keine fachliche Auflösung.
13. Recovery-Konfliktkopien bleiben außerhalb von Umsatz-/Auftragsstatistik, aber vollständig einsehbar.
14. Hash jedes migrierten PDFs und Rohpayloads stimmt mit dem Snapshotmanifest überein.
15. Dry-Run und Wiederholung mit gleicher `migrationRunId` liefern dieselben Crosswalks, Counts und Summen.

## 8. Rollback-Strategie

Rollback bedeutet **nicht**, die Transformation rückwärts auf produktive Daten anzuwenden.

1. Quellsysteme bleiben während Migration unverändert und read-only.
2. Der Cutover erfolgt über einen atomaren Zielpointer/Feature-Flag bzw. eine neue namespaced Datenbank.
3. Bei P0-Abweichung werden alle neuen Schreibpfade gestoppt, Auto-Sync bleibt aus und der Pointer auf den unveränderten Quellstand zurückgesetzt.
4. Nach Cutover entstandene neue Vorgänge werden als separates Delta-Log exportiert; sie dürfen beim Rollback nicht verschwinden und werden kontrolliert nachgeführt.
5. Die OneDrive-Datei wird nur mit bekanntem ETag geschrieben. Bei Rollback wird keine ältere Cloud-Datei blind hochgeladen; zunächst werden Ciphertext-Version und Delta gesichert.
6. Recovery-Snapshot und beide Recovery-Exporte bleiben unverändert. Ein fehlgeschlagener Restore wird nicht durch Löschen von Markern „behoben“.
7. Erst wenn Ursprung, Ziel, Delta und OneDrive erneut vollständig reconciled sind, darf der Normalbetrieb wieder freigegeben werden.

Erfolgskriterium des Rollback-Drills: Die alte Anwendung kann aus dem unveränderten Snapshot starten, zeigt dieselben Rohcounts/öffentlichen Nummern/Beziehungen wie vor dem Dry-Run, und alle nach dem Cutover erzeugten Delta-Datensätze liegen vollständig separat vor.

## 9. Ungelöste Datenkonflikte und Risiken

### P0 – Cutover-Blocker

| ID | Konflikt / Evidenz | Erforderliche Behandlung |
|---|---|---|
| P0-01 | Reale Geräte-/Origin-/OneDrive-Bestände und Laufzeit-Papierkrambericht fehlen. | Live-Inventur und Snapshot; bis dahin kein produktiver Lauf. |
| P0-02 | OneDrive-Aufträge besitzen Konfliktsnapshots, Kunden mit gleicher ID werden dagegen still nach `updatedAt`/`completedAt` ausgewählt. | Beide Kundenvarianten erhalten und manuell/fachlich auflösen. |
| P0-03 | Der eingefrorene Papierkram-Pfad blockiert widersprüchliche Nummer-/Namenskombinationen vor dem Schreiben. Unbekannt ist jedoch, ob frühere App-Stände bereits falsche Kundenverknüpfungen erzeugten; außerdem fasst `loadCustomerMasters` gleiche Nummern bzw. Fallback-Identitäten weiterhin als Versionen zusammen. | Live-Laufzeitbericht und Vorher-/Nachher-Crosswalk prüfen; keine nicht bestätigte Identitätszusammenfassung; Approval `AQ-MIG-001`. |
| P0-04 | `ensureCompletedCustomerNumbers` kann abgeschlossenen Aufträgen fehlende Kundennummern nachträglich zuweisen. | Vorherliste sichern; keine automatische Nummernvergabe im kontrollierten Lauf. |
| P0-05 | Legacy-Status `Bezahlt` und Hausbesuch-Aktion koppeln Fulfilment und Zahlung. Papierkram-Splits vervielfachen den Auftragsstatus gegenüber der Rechnungszahl. | Getrennte Statusmigration gemäß `AQ-STATUS-001`, `AQ-PAY-001`, `AQ-PAY-002`. |
| P0-06 | JSON-Auftragsimport ersetzt vorhandene Datensätze mit gleicher ID. | Nicht als Migrationsengine nutzen; Varianten vergleichen und Konflikt erzeugen. |
| P0-07 | Endgültige Auftrag-/Kundenlöschung und Cloud-Tombstones können Daten geräteübergreifend entfernen. | Während Migration Hard-Delete und Tombstone-Propagation sperren; `AQ-RET-001`. |
| P0-08 | OneDrive synchronisiert Download → lokalen Merge/Save → Upload; ohne extern erfassten ETag-/Versionsschutz kann paralleles Schreiben verloren gehen. | Freeze, Cloud-Snapshot, ETag-gestützter kontrollierter Cutover. |
| P0-09 | Rechnungsnummern-, Zahlungs- und Korrekturregeln sind fachlich nicht freigegeben. | `AQ-BILL-001` und `AQ-PAY-001` entscheiden; bis dahin keine produktive Finalisierung. |
| P0-10 | SimplyBook ist eine nicht lokal versionierte Remote-Terminquelle; der aktuelle Kundenimport matcht über E-Mail **oder** Telefon und kann Felder/Adressen ergänzen oder eine neue Kundennummer vergeben. | Provider- und Kundenbestand read-only inventarisieren; keine Auto-Zuordnung; `AQ-APPT-001`. |

### P1 – vor Produktionsfreigabe zu schließen

| ID | Konflikt / Evidenz | Erforderliche Behandlung |
|---|---|---|
| P1-01 | Eingebettetes Papierkram-Payload nutzt Schema 31, der Client normalisiert in-memory auf Schema 34; es gibt keine persistente Migrationsledger pro Datensatz. | Quell- und Zielversion plus Transformationshash im Ledger speichern. |
| P1-02 | Commitbeschreibung nennt 3.10.47, App-Updatekonstante 3.10.40, native User-Agent 3.10.40 und native Start-URL 3.10.37. | Migration ausschließlich über Commit-/Dateihash identifizieren; Versionsmarker später vereinheitlichen. |
| P1-03 | `lastBackupAt` ist nur ein Zeitstempel und nicht an Datei/Hash gebunden. | Nur Recovery-Exportbeleg oder gehashtes Snapshotmanifest als Backupnachweis akzeptieren. |
| P1-04 | Recovery-Snapshot erfasst Auftrags-Tombstones, aber nicht vollständig Kunden-Tombstones, OneDrive-Basen, Cloud-Ciphertext oder Cloud-Versionen. | Vor produktiver Migration separates vollständiges Snapshotpaket erzeugen. |
| P1-05 | Papierkram-PDFs sind in der Importstruktur über Pfad/Dateiname und Rohtext referenziert, nicht als nachweislich gespeicherte immutable `Document`-Binärdaten. | Binärhash und Dokumentstrategie gemäß `AQ-DOC-001`. |
| P1-06 | Kundenmasteränderungen können auf eingebettete Auftragskundendaten propagiert werden. | Historische Order-/Invoice-/Document-Snapshots vor Migration abgrenzen und einfrieren. |
| P1-07 | Tombstone-Entscheidung basiert auf Client-Zeitstempeln; Clock-Skew ist nicht erfasst. | Revision/Serverzeit/ETag in Reconciliation einbeziehen. |
| P1-08 | OneDrive-Basisdigests können bei localStorage-Quota auf die letzten 500 Einträge reduziert werden. | Fehlende Basen als Konflikt behandeln; Basen dauerhaft außerhalb quota-kritischen localStorage speichern. |
| P1-09 | SimplyBook-Passwort sowie OneDrive-Token/Passphrase können lokal gespeichert sein. | Secrets aus Migrationspaket ausschließen, separat schützen und nach Cutover neu autorisieren. |
| P1-10 | Papierkram `Teilweise bezahlt`, `Gemahnt`, Gutschriften und Split-Allokationen sind rechnerisch erhalten, aber noch nicht als eigenständige kanonische Finanzereignisse fachlich bestätigt. | Review mit Buchhaltung und Freigaben aus Queue. |

## 10. Test- und QA-Evidenz

Am 2026-08-22 wurden gegen den aktuellen Arbeitsstand ausgeführt:

| Prüfung | Ergebnis | Nachweis |
|---|---:|---|
| Domain-Harness `tmp/domain-tests/sehvia-domain.test.js` | 31/31 grün | Statusnormalisierung, KVA-Freigabe, getrennte Zahlung, getrennte technische Kunden-ID/Nummer, Invoice-Identität, idempotente Operationen, Dreiwege-Merge |
| Integrations-QA `tmp/integration-qa/integration-qa.test.js` | 19/19 grün | App-Verdrahtung, Statusstabilität, Papierkorb, OneDrive-Auftragskonflikt, Recovery-Exportbindung |
| Szenario-Harness `tmp/scenario-harness/sehvia-scenarios.integration.js` | 13/13 grün | A–G, Reload/Neustart, Kontakt, Hausbesuch, Papierkorb, OneDrive-Snapshots |
| P0-Safety-Harness `tmp/safety-tests/p0-customer-migration.test.js` | 11/11 grün | Rechnungs-Kundenlink ohne Namensfallback/Schreibzugriff; sichtbare Nummernkollision; Migrations-Preflight; Erhalt technischer Customer-ID; Empty-State 199/323 |
| Papierkram-Validator | grün, 0 Fehler | 199 Kontakte, 307 PDFs, 323 Aufträge, 3 Entwürfe, 49 rezeptlose Sonnenbrillen, 67.908,96 EUR reconciled |

Diese Tests belegen die isolierten Codepfade, **nicht**:

- vollständige reale Device-/Origin-Inventur,
- einen Dry-Run auf einer Kopie des produktiven Bestands,
- OneDrive-Synchronisation mit realem Ciphertext, ETag und konkurrierenden Geräten,
- einen vollständigen SimplyBook-Export, Providerstatusvergleich oder Cancel+Rebook-Dry-Run,
- tatsächliche PDF-Binärvollständigkeit außerhalb des Repositories,
- einen ausgeführten Cutover-/Rollback-Drill,
- fachliche Freigabe der offenen Finanz-, Status-, Kunden- und Aufbewahrungsregeln.

## 11. Abnahmekriterien

Eine produktive Migration darf erst freigegeben werden, wenn:

- alle P0-Einträge geschlossen sind,
- jede `READY FOR USER`-Entscheidung mit Scope und Datum freigegeben oder durch eine sichere Alternative ersetzt wurde,
- das Live-Migrationsmanifest vollständig ist,
- Vorher-/Nachher-Counts und alle semantischen Prüfungen grün sind,
- keine nicht entschiedenen Kunden-, Status-, Invoice-, Payment- oder Cloud-Konflikte übrig sind,
- Recovery und Rollback auf einer Kopie erfolgreich ausgeführt wurden,
- alte Datenquellen weiterhin unverändert lesbar sind,
- eine unabhängige QA-Person den Bericht und die Stichproben bestätigt hat.

Dieser Bericht dokumentiert den sicheren Weg und den aktuellen Gate-Status. Er führt selbst keine Migration aus und verändert keine Produktdaten.
