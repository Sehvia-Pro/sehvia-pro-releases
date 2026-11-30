# SehVia – Approval Queue

Stand: 2026-08-22 11:09 CEST
Quelle: `DATA_MIGRATION_REPORT.md`
Verantwortung: Migration-/Approval-/QA-Gate-Agent

Diese Queue enthält ausschließlich blockierende Geschäfts-, Buchhaltungs- oder Aufbewahrungsentscheidungen. Rein technische Entscheidungen – etwa Datenbankname, Hashalgorithmus, Testframework oder interne Klassenstruktur – sind bewusst nicht enthalten.

Unabhängige Entwicklung und Tests dürfen mit den jeweils beschriebenen sicheren Zwischenlösungen weiterlaufen. Produktive Migration, echte Rechnungsfinalisierung, automatische Konfliktauflösung oder endgültige Löschung bleiben im genannten Scope gesperrt.

## Übersicht

| ID | Modul | Kurzentscheidung | Risiko | Status | Blockiert |
|---|---|---|---|---|---|
| `AQ-MIG-001` | Kundenmigration | Datenhoheit, Kundennummern und Dubletten | P0 / kritisch | `READY FOR USER` | Kunden-Cutover und Relationsmapping |
| `AQ-STATUS-001` | Auftrag/Status | Legacy-Status in getrennte Zielstatus überführen | P0 / kritisch | `READY FOR USER` | kanonische Statusmigration und Abschlussstatistik |
| `AQ-BILL-001` | Rechnung | Rechnungsnummern- und Korrekturpolitik | P0 / kritisch | `READY FOR USER` | produktive Rechnungsfinalisierung |
| `AQ-PAY-001` | Historische Zahlungen | Papierkram-Zahlungsevidenz materialisieren | P0 / kritisch | `READY FOR USER` | Payment-Migration und offene Posten |
| `AQ-PAY-002` | Hausbesuch | Übergabe und Zahlung fachlich koppeln oder trennen | P0 / hoch | `READY FOR USER` | Hausbesuch-Payment-State-Machine |
| `AQ-APPT-001` | Termine/SimplyBook | Führendes Terminsystem und Cancel+Rebook-Semantik | P0 / hoch | `READY FOR USER` | Appointment-Cutover und Providerabgleich |
| `AQ-DOC-001` | Dokumente | Historische Papierkram-PDFs als Originaldokumente führen | P1 / hoch | `READY FOR USER` | Document-Cutover und historische Rekonstruktion |
| `AQ-RET-001` | Aufbewahrung/Löschung | Fristen und zulässige endgültige Löschung | P0 / kritisch | `READY FOR USER` | Hard-Delete und Tombstone-Cutover |

Zur eindeutigen Freigabe genügt später beispielsweise: `AQ-MIG-001 = A`, jeweils mit Name/Datum und – falls abweichend – dem freigegebenen Scope. Teilfreigaben müssen ausdrücklich benennen, für welche Datenjahre, Geräte oder Belegarten sie gelten.

---

## AQ-MIG-001 – Datenhoheit, Kundennummern und Dubletten

- **Datum/Zeit:** 2026-08-22 11:09 CEST
- **Originating Agent:** Migration-/Approval-/QA-Gate-Agent
- **Modul:** Customer / Migration / OneDrive
- **Exakte Entscheidung:** Welche Quelle ist bei abweichenden Kundenstammdaten fachlich maßgeblich, und dürfen bestehende Kunden automatisch zusammengeführt oder ihre öffentlichen Kundennummern geändert werden?
- **Warum erforderlich:** Lokaler Kundenmaster, eingebettete Auftragskundendaten, Papierkram-Kontaktversionen und OneDrive können unterschiedliche Werte enthalten. Die Papierkram-Migration stoppt inzwischen bei widersprüchlichen Nummer-/Namenskombinationen und führt nicht nur anhand von Name/Adresse zusammen. Andere aktuelle Pfade können jedoch gleiche Nummern/Fallback-Identitäten zusammenfassen, den zeitlich neueren OneDrive-Kunden wählen, fehlende Kundennummern vergeben und Auftragsbeziehungen normalisieren. Der Masterauftrag untersagt stille Zusammenführung und unkontrollierte Umnummerierung.

### Optionen

**A – Konservative Einzelfallprüfung (empfohlen)**
Alle Varianten und bisherigen Nummern bleiben erhalten. Der lokale aktuelle Wert darf bis zur Prüfung als operative Anzeige dienen, wird aber nicht als endgültige Wahrheit über die anderen Quellen geschrieben. Konflikte, mögliche Dubletten, Nummernkollisionen und Relationswechsel werden pro Kundenakte bestätigt. Zusammenführen ist eine eigene auditierte Aktion; die Quellkunden bleiben als Alias/Archiv nachvollziehbar.

**B – Lokale SehVia-Daten sind maßgeblich**
Lokale Kundenfelder gewinnen; Papierkram bleibt nur Herkunftsnachweis. Auch dann werden Quellwerte archiviert, aber Konflikte standardmäßig zugunsten der lokalen App geschlossen.

**C – Papierkram ist für historische Identität maßgeblich**
Papierkram-Kundennummern und Kontaktstände gewinnen für importierte Historie. Lokale abweichende Werte bleiben als neuere Version erhalten; notwendige Relations- oder Nummernwechsel werden anhand Papierkram vorgenommen.

- **Empfohlene Option:** A. Sie minimiert Fehlzuordnung zwischen Person, Auftrag und Rechnung und erfüllt „keine stille Zusammenführung“.
- **Risiko:** P0 / kritisch – falsche Zusammenführung kann Gesundheits-, Auftrags- und Rechnungsdaten einer anderen Person zuordnen; Umnummerierung zerstört historische Nachvollziehbarkeit.
- **Datenwirkung:** Customer-Crosswalk, Kundennummern, Customer-Versionen, Order→Customer, Invoice→BillingParty und OneDrive-Konflikte.
- **Kommerziell/rechtlich:** Datenschutz, korrekte Rechnungsadressierung, Auskunfts- und Berichtigungsfähigkeit; mögliche steuerliche Belegzuordnung.
- **Technische Wirkung:** Kundenmigration benötigt Varianten-/Konfliktobjekte, immutable Crosswalk und auditierte Merge-Aktion statt `newerEntry` bzw. stiller Deduplizierung.
- **Sichere Zwischenlösung:** Keine automatische Zusammenführung oder Umnummerierung. Alle Varianten in Staging importieren, Konflikte `PENDING_REVIEW` setzen und nur konfliktfreie Kunden migrieren/testen.
- **Scope:** alle lokalen Origins/Geräte, Papierkram 2025/2026, OneDrive- und SimplyBook-Kunden, bestehende und Papierkorb-Aufträge.
- **Betroffene Dateien:** `browser_test_merge_31042/sehvia-app.js`; zukünftige Customer-/Migration-/Sync-Module und Crosswalk-Tabellen.
- **Status:** `READY FOR USER`

---

## AQ-STATUS-001 – Legacy-Status in getrennte Geschäftsstatus überführen

- **Datum/Zeit:** 2026-08-22 11:09 CEST
- **Originating Agent:** Migration-/Approval-/QA-Gate-Agent
- **Modul:** Order / Fulfilment / Document / Invoice / Payment
- **Exakte Entscheidung:** Wie werden `Entwurf`, `Kostenvoranschlag`, `Auftragsbestätigung`, `Bestellt`, `Fertigung`, `Abholbereit`, `Versand`, `Ausgeliefert`, `Bezahlt`, `Storniert` und `Papierkorb` in getrennte Order-, Fulfilment-, Document-, Invoice- und Payment-Zustände überführt; insbesondere wann gilt ein Auftrag als geschlossen?
- **Warum erforderlich:** Der aktuelle eindimensionale Workflow überlädt Dokument-, Fulfilment- und Zahlungsbedeutungen. Ein Statusname beweist weder eine erzeugte Auftragsbestätigung noch eine Rechnung oder Zahlung. Historische `Bezahlt`-Werte dürfen nicht automatisch alle Dimensionen setzen.

### Optionen

**A – Evidenzbasierte Trennung (empfohlen)**
Lifecycle und Fulfilment werden aus dem Rohstatus konservativ abgeleitet. Document-, Invoice- und Payment-Zustände entstehen ausschließlich aus vorhandenen Snapshots/Belegen/Audits. `Versand` wird als eigener Shipment-/Dispatch-Fakt erhalten und nicht als Zustellung ausgelegt. `Ausgeliefert` bedeutet Übergabe; „geschlossen“ wird nur nach einer ausdrücklich freigegebenen Abschlussregel gesetzt. `Papierkorb` bleibt Archiv-/Löschmetadatum mit erhaltenem Vorstatus.

**B – Aktuellen Gesamtstatus als führenden Zielstatus beibehalten**
Der eindimensionale Wert bleibt fachlich maßgeblich und die neuen Dimensionen werden weitgehend daraus abgeleitet. Das ist einfacher, vermischt aber weiterhin Bestätigung, Übergabe, Rechnung und Zahlung.

**C – Historische Gruppen manuell neu klassifizieren**
Keine automatische Abbildung außer `Entwurf`/`Storniert`. Alle anderen Datensätze werden nach Jahr, Typ oder Einzelfall durch den Betrieb klassifiziert.

- **Empfohlene Option:** A; unklare Ausnahmen aus A gehen zusätzlich in manuelle Prüfung.
- **Risiko:** P0 / kritisch – falsche Statusmigration verändert Auftragsstatistik, offene Arbeiten, Kundenkommunikation, offene Posten und historische Rekonstruktion.
- **Datenwirkung:** Statushistorie, Abschlusszeitpunkt, Statistiken, Dokument-/Invoice-/Payment-Verknüpfungen.
- **Kommerziell/rechtlich:** unberechtigte Statusmails, falsche Umsatz-/Auftragszählung, falsche Aussage über Lieferung oder Zahlung.
- **Technische Wirkung:** getrennte State Machines, evidenzbasierte Migration, unveränderliche Rohstatusfelder und Konfliktstatus erforderlich.
- **Sichere Zwischenlösung:** Rohstatus unverändert speichern; eindeutige Dimensionen nur vorläufig setzen, alle überladenen Werte als `PENDING_MAPPING` markieren; keine Mail, Statistik oder Zahlung aus dem Migrationswert auslösen.
- **Scope:** alle Auftragstypen, Papierkram-Importe, Recovery-Varianten, Papierkorb und OneDrive-Konflikte.
- **Betroffene Dateien:** `browser_test_merge_31042/sehvia-domain.js`, `browser_test_merge_31042/sehvia-app.js`, `browser_test_merge_31042/index.html`; zukünftige Status-/Migration-/Reporting-Module.
- **Status:** `READY FOR USER`

---

## AQ-BILL-001 – Rechnungsnummern, Finalisierung und Korrekturen

- **Datum/Zeit:** 2026-08-22 11:09 CEST
- **Originating Agent:** Migration-/Approval-/QA-Gate-Agent
- **Modul:** Billing / Invoice / Correction Documents
- **Exakte Entscheidung:** Welches System und welches Nummernschema sind für neue produktive Rechnungen, Stornorechnungen und Gutschriften maßgeblich, und wie wird nach den historischen Papierkram-Nummern fortgesetzt?
- **Warum erforderlich:** Historische Rechnungsnummern müssen unverändert und dauerhaft reserviert bleiben. Ohne festgelegte Nummernhoheit können App und externes Buchhaltungssystem dieselbe Nummer vergeben oder Korrekturbelege falsch verknüpfen. Die Entscheidung muss gemeinsam mit der buchhalterisch verantwortlichen Person getroffen werden.

### Optionen

**A – SehVia führt die bestehende Serie kontrolliert fort (empfohlen, falls kein externes System führend ist)**
Alle historischen, stornierten, archivierten und im Papierkorb referenzierten Nummern werden reserviert. Neue Nummer wird transaktional als nächste freie Nummer der freigegebenen Serie vergeben; Storno/Gutschrift erhalten die fachlich freigegebene eigene oder gemeinsame Serie.

**B – Jahresbezogene neue SehVia-Serie**
Historische Nummern bleiben reserviert, neue Rechnungen starten ab einem festgelegten Geschäftsjahr in einer neuen, eindeutigen Jahresfolge.

**C – Externe Buchhaltung ist allein nummernführend**
SehVia erzeugt Entwurf/Snapshot, erhält die endgültige Nummer aber ausschließlich aus dem freigegebenen externen Buchhaltungssystem. Ohne erfolgreiche externe Finalisierung gibt es keine endgültige Rechnung.

- **Empfohlene Option:** A auf Basis des vorliegenden Stands, weil Papierkram als historische Importquelle und SehVia als künftige Arbeitsanwendung erscheint. Falls ein externes System weiterhin produktiv nummernführend bleibt, ist stattdessen C zu wählen. Die Zuständigkeit muss ausdrücklich benannt werden.
- **Risiko:** P0 / kritisch – doppelte, übersprungene oder wiederverwendete Rechnungsnummern und falsche Korrekturkette.
- **Datenwirkung:** Invoice-Identität, Nummernreservierung, Finalisierung, Storno-/Gutschriftbeziehungen und Dokument-Snapshots.
- **Kommerziell/rechtlich:** Buchführung, Steuerprüfung, Nachvollziehbarkeit und Korrektheit versandter Rechnungen.
- **Technische Wirkung:** transaktionale Nummernvergabe, eindeutige Constraints, idempotente Finalisierung und immutable Invoice-Snapshots.
- **Sichere Zwischenlösung:** Nur Vorschau/Testrechnungen mit eindeutigem `TEST-`-Namensraum; keine echte E-Mail, kein externer Buchungsvorgang und keine produktive Rechnungsnummer.
- **Scope:** neue Rechnungen nach Cutover sowie Migration aller Papierkram-Rechnungen, Stornorechnungen und Gutschriften.
- **Betroffene Dateien:** aktuelle Invoice-/PDF-Pfade in `browser_test_merge_31042/index.html` und `browser_test_merge_31042/sehvia-app.js`; zukünftige Billing-/Numbering-/Migration-Module.
- **Status:** `READY FOR USER`

---

## AQ-PAY-001 – Historische Papierkram-Zahlungsevidenz

- **Datum/Zeit:** 2026-08-22 11:09 CEST
- **Originating Agent:** Migration-/Approval-/QA-Gate-Agent
- **Modul:** Payment / Invoice Migration / Open Items
- **Exakte Entscheidung:** Sollen die Papierkram-Felder `Bezahlt`, `letztes Bezahldatum` und Rechnungsstatus als eigenständige historische Payment-Transaktionen übernommen werden, oder nur als unveränderliche Evidenz am importierten Rechnungs-Snapshot verbleiben?
- **Warum erforderlich:** Die Quelle enthält Rechnungsaggregate, aber keine vollständige Liste einzelner Zahlungstransaktionen. 15 Rechnungen wurden auf mehrere Aufträge verteilt; der Status `Bezahlt` erscheint dadurch auf 274 Aufträgen, obwohl nur 259 Quellrechnungen den Status `Bezahlt` haben. Eine Zahlung pro Auftrag würde Geldflüsse vervielfachen.

### Optionen

**A – Evidenz erhalten, keine Payment-Transaktion erzeugen**
Quellbetrag, Status und letztes Bezahldatum bleiben am immutable Invoice-Snapshot. Payment-Ledger beginnt erst mit neuen SehVia-Zahlungen.

**B – Je Quellrechnung eine read-only Importzahlung erzeugen**
Der belegte bezahlte Gesamtbetrag wird einmal auf Invoice-Ebene als `IMPORTED_PAPIERKRAM` gebucht; Split-Aufträge erhalten keine eigenen Zahlungen. Teilzahlungen und Daten ohne eindeutiges Zahlungsdatum werden gekennzeichnet.

**C – Rechnungsspezifische Prüfung, dann Importzahlung (empfohlen)**
Voll bezahlte, eindeutig datierte Rechnungen können nach Buchhaltungsfreigabe wie B übernommen werden. Teilweise bezahlte, gemahnte, gesplittete, stornierte und gutgeschriebene Fälle bleiben in einer Review-Liste, bis Betrag/Datum/Korrekturbezug bestätigt sind.

- **Empfohlene Option:** C. Sie ermöglicht später aussagekräftige Zahlungsverläufe, ohne aus Aggregaten erfundene Einzeltransaktionen zu erzeugen.
- **Risiko:** P0 / kritisch – doppelte Zahlungen, falsche offene Posten, fehlerhafte Umsatz-/Kassenhistorie.
- **Datenwirkung:** Payment-Count, Zahlungsdatum, Betrag, Restbetrag, Invoice-Payment-Link und Split-Zuordnung.
- **Kommerziell/rechtlich:** Buchführung, Mahnwesen, Kundensaldo und Kassenabgleich.
- **Technische Wirkung:** Payment-Import auf Invoice-Ebene, Quellprovenienz, read-only Flag, Idempotenz und Reviewstatus.
- **Sichere Zwischenlösung:** Keine Payment-Entität aus Papierkram erzeugen. Rohfelder und Rechnungsstatus vollständig anzeigen; offene Posten aus importierten Daten klar als „historische Evidenz – nicht reconciled“ kennzeichnen.
- **Scope:** Papierkram 2025/2026, insbesondere 259 bezahlte, 1 teilweise bezahlte, 1 gemahnte, 39 stornierte und 2 Gutschrift-Belege sowie 15 Split-Rechnungen.
- **Betroffene Dateien:** Importartefakte und aktuelle Payment-/Invoice-Pfade in `browser_test_merge_31042/sehvia-app.js`; zukünftige Payment-/Migration-/Reconciliation-Module.
- **Status:** `READY FOR USER`

---

## AQ-PAY-002 – Hausbesuch: Übergabe versus Zahlung

- **Datum/Zeit:** 2026-08-22 11:09 CEST
- **Originating Agent:** Migration-/Approval-/QA-Gate-Agent
- **Modul:** House Visit / Fulfilment / Payment
- **Exakte Entscheidung:** Darf „Hausbesuch abgeschlossen“ automatisch sowohl `Ausgeliefert` als auch `Bezahlt` setzen, oder muss der Zahlungseingang mit Betrag und Zahlungsart ausdrücklich bestätigt werden?
- **Warum erforderlich:** Der aktuelle Spezialpfad setzt beim Hausbesuch Fulfilment und Payment gemeinsam. Der Masterauftrag verlangt getrennte Zustände und nachvollziehbare Zahlungen. Ein abgeschlossener Besuch beweist bei Überweisung oder offenem Restbetrag keine Zahlung.

### Optionen

**A – Immer getrennte Aktionen**
„Hausbesuch abgeschlossen“ setzt nur Übergabe/Fulfilment. Zahlung wird später separat gebucht.

**B – Automatisch bezahlt wie bisher**
Jeder abgeschlossene Hausbesuch gilt unabhängig von Zahlungsart und Restbetrag als vollständig bezahlt.

**C – Eine Oberfläche, zwei ausdrückliche fachliche Bestätigungen (empfohlen)**
Beim Abschluss wird Übergabe bestätigt. Zusätzlich kann „Zahlung erhalten“ mit Betrag, Datum und Zahlungsart aktiv bestätigt werden. Nur diese zweite Bestätigung erzeugt Payment/`Bezahlt`; bei Überweisung oder Restbetrag bleibt die Zahlung offen.

- **Empfohlene Option:** C. Sie bleibt im Außendienst schnell, trennt aber die Nachweise fachlich und im Audit.
- **Risiko:** P0 / hoch – offene Beträge können fälschlich als bezahlt verschwinden.
- **Datenwirkung:** Fulfilment-Zeitpunkt, Payment-Transaktion, Restbetrag, Zahlungsart und Statushistorie.
- **Kommerziell/rechtlich:** Kasse, Mahnwesen, Nachweis des Zahlungseingangs und Kundenquittung.
- **Technische Wirkung:** getrennte Aktionen/operationIds und atomare Speicherung beider ausdrücklich ausgewählten Ergebnisse.
- **Sichere Zwischenlösung:** Historischen Rohwert erhalten, aber in der kanonischen Migration keine Payment-Transaktion allein aus `house-visit-completed` erzeugen. Neue Implementierung bis zur Freigabe im Testmodus.
- **Scope:** alle bestehenden und neuen Hausbesuch-Aufträge, einschließlich Barzahlung, Karte, Überweisung, Anzahlung und Restbetrag.
- **Betroffene Dateien:** `browser_test_merge_31042/sehvia-domain.js`, `browser_test_merge_31042/sehvia-app.js`; zukünftige HouseVisit-/Payment-Module.
- **Status:** `READY FOR USER`

---

## AQ-APPT-001 – Führendes Terminsystem und Cancel+Rebook-Semantik

- **Datum/Zeit:** 2026-08-22 11:09 CEST
- **Originating Agent:** Migration-/Approval-/QA-Gate-Agent
- **Modul:** Appointment / SimplyBook / Customer Sync
- **Exakte Entscheidung:** Soll SehVia nach der Migration die fachlich führende Terminakte führen und SimplyBook synchronisieren, oder bleibt SimplyBook das allein maßgebliche Terminsystem; außerdem gilt ein providerseitiges Cancel+Rebook fachlich als verschobener bestehender Termin oder als zwei getrennte Termine?
- **Warum erforderlich:** Termine, Services, Units und Clients liegen aktuell primär beim Provider und werden nur zur Laufzeit geladen. Providerseitiges Verschieben kann technisch aus Absage und Neubuchung bestehen. Ohne festgelegte Datenhoheit können Historie, No-show, Kundenbezug und Termin→Auftrag-Verknüpfung verloren gehen oder doppelt entstehen. Der aktuelle Kundenimport kann über gleiche E-Mail oder Telefonnummer zuordnen; das ist kein ausreichender Identitätsbeleg.

### Optionen

**A – SehVia führt die kanonische Terminakte, SimplyBook ist Adapter (empfohlen)**
Jeder Termin erhält eine stabile interne ID. Provider-IDs und Cancel+Rebook-Schritte bleiben als ExternalSyncRecord/Audit erhalten. Ein Verschieben behält nur dann dieselbe interne Appointment-ID, wenn die fachliche Absicht eindeutig belegt ist; Mehrdeutigkeit geht in Review.

**B – SimplyBook bleibt allein führend**
SehVia speichert nur eine read-only Projektion plus Links zu Kunden/Aufträgen. Terminänderung und -historie werden ausschließlich aus dem Provider übernommen; lokale Offline-Änderung ist nicht maßgeblich.

**C – Providerdaten nur archivieren, Termine vorerst nicht migrieren**
Bookings/Clients/Services werden als Rohsnapshot erhalten. Der kanonische Appointment-Cutover wird verschoben; Auftragserstellung verwendet bis dahin nur explizit ausgewählte Kunden ohne automatische Terminidentität.

- **Empfohlene Option:** A. Sie ermöglicht stabile Historie und Anbieterwechsel, ohne Providerereignisse zu verbergen.
- **Risiko:** P0 / hoch – doppelte/verlorene Termine, falscher Kundenbezug, unberechtigte Absage oder unvollständige Termin→Auftrag-Historie.
- **Datenwirkung:** Appointment-ID, Providerstatus, Reschedule-Historie, Customer-Link, Service/Location und sourceAppointmentId am Auftrag.
- **Kommerziell/rechtlich:** Terminverbindlichkeit, Kundenkommunikation, Nachweis von Absage/No-show sowie Datenschutz bei Kundenzuordnung.
- **Technische Wirkung:** kanonischer Appointment-Store, ExternalSyncRecord, idempotente Provideroperationen, Konflikt-/Retrylogik und stabiler Customer-Crosswalk.
- **Sichere Zwischenlösung:** SimplyBook im Migrations-/Dry-Run nur lesen; vollständigen Providerexport sichern; keine Anlage, Änderung oder Absage senden; E-Mail/Telefon-Treffer nur als Vorschlag anzeigen.
- **Scope:** alle SimplyBook-Bookings, Clients, Services/Events und Units sowie daraus entstandene Kunden-/Auftragslinks.
- **Betroffene Dateien:** `browser_test_merge_31042/sehvia-app.js`; zukünftige Appointment-/Provider-/Customer-Sync-/Migration-Module.
- **Status:** `READY FOR USER`

---

## AQ-DOC-001 – Historische Papierkram-PDFs als Originaldokumente

- **Datum/Zeit:** 2026-08-22 11:09 CEST
- **Originating Agent:** Migration-/Approval-/QA-Gate-Agent
- **Modul:** Document / Invoice History / Retention
- **Exakte Entscheidung:** Sollen die 307 historischen Papierkram-PDFs als unveränderliche, in SehVia direkt verfügbare Originaldokumente mit Hash/Provenienz geführt werden, oder bleiben sie ausschließlich in einem externen Archiv?
- **Warum erforderlich:** Der aktuelle Import referenziert Dateiname/Pfad und speichert Rohtext/Positionen, aber ein Pfad allein garantiert weder Binärvollständigkeit noch spätere Verfügbarkeit. Für historische Rekonstruktion muss feststehen, welches Dokument als Original gilt.

### Optionen

**A – Original-PDFs in den SehVia-Dokumentbestand übernehmen (empfohlen)**
Jede Binärdatei wird unverändert gehasht, als historisches Original markiert und mit genau einer Invoice sowie gegebenenfalls mehreren Split-Aufträgen verknüpft. Neu gerenderte PDFs sind klar als Reproduktion getrennt.

**B – Externes Archiv bleibt allein maßgeblich**
SehVia speichert nur Hash, Archivkennung, Pfad/Locator und Metadaten. Verfügbarkeit, Backup und Zugriff müssen im externen Archiv verbindlich geregelt sein.

**C – Hybrid nach Zeitraum/Belegart**
Ausgewählte Jahre oder Belegarten werden binär übernommen; übrige bleiben extern mit Hash/Locator. Die Auswahl muss vollständig dokumentiert werden.

- **Empfohlene Option:** A, sofern die datenschutzkonforme Speicherkapazität und Zugriffsregel vorhanden sind.
- **Risiko:** P1 / hoch – fehlende oder veränderte Belege verhindern historische Rekonstruktion und Belegnachweis.
- **Datenwirkung:** Document-Count, PDF-Hash, Invoice-/Order-Verknüpfung, Provenienz und Backupumfang.
- **Kommerziell/rechtlich:** Belegaufbewahrung, Nachweis gegenüber Kunden/Buchhaltung, Datenschutz und Zugriffskontrolle.
- **Technische Wirkung:** immutable Blob-/Document-Speicher, Hashprüfung, Mehrfachreferenz für Split-Aufträge, keine PDF-Neuerzeugung als Ersatzoriginal.
- **Sichere Zwischenlösung:** Roh-PDF-Verzeichnis schreibgeschützt archivieren, SHA-256-Manifest erzeugen und nur mit Kopien arbeiten; keine Datei verschieben oder überschreiben.
- **Scope:** 307 Papierkram-PDFs 2025/2026 sowie künftig importierte historische Belege.
- **Betroffene Dateien:** Papierkram-Rohverzeichnis und Importartefakte; zukünftige Document-/Storage-/Migration-Module.
- **Status:** `READY FOR USER`

---

## AQ-RET-001 – Aufbewahrung und endgültige Löschung

- **Datum/Zeit:** 2026-08-22 11:09 CEST
- **Originating Agent:** Migration-/Approval-/QA-Gate-Agent
- **Modul:** Retention / Recycle Bin / Customer / Order / Billing
- **Exakte Entscheidung:** Welche Daten dürfen nach welcher fachlich/rechtlich freigegebenen Frist endgültig gelöscht werden, und welche Kunden-, Auftrags-, Refraktions-, Dokument-, Rechnungs-, Korrektur- und Zahlungsdaten müssen unveränderlich archiviert bleiben?
- **Warum erforderlich:** Der aktuelle Client erlaubt nach Bestätigung endgültige Auftrag- und Kundenlöschung und verbreitet Lösch-Tombstones über OneDrive. Eine pauschale Frist kann entweder gesetzlich benötigte Belege entfernen oder personenbezogene Daten unnötig lange halten. Die Policy muss vom Betriebs-/Datenschutz-/Buchhaltungsverantwortlichen freigegeben werden; dieses Dokument ersetzt keine Rechtsberatung.

### Optionen

**A – Nur Archivierung, kein Hard-Delete bis zur Policyfreigabe**
Alle Datensätze bleiben geschützt archiviert; operativ ausgeblendet wird nur über Soft-Delete.

**B – Einheitliche feste Frist für alle Daten**
Alle Entitäten werden nach einer vom Betrieb genannten Frist gelöscht. Einfach, aber wegen unterschiedlicher Zwecke/Fristen riskant.

**C – Entitätsspezifische Retention mit Schutz finanzieller Historie (empfohlen)**
Fristen und Löschvoraussetzungen werden je Datenklasse festgelegt. Finanz-/Korrekturbelege, Nummernreservierungen und Auditnachweise werden nicht durch das Löschen eines Kunden oder Auftrags vernichtet. Löschung benötigt Berechtigungsprüfung, Vorschau, Export/Backup und Audit.

- **Empfohlene Option:** C nach fachlicher, datenschutzrechtlicher und steuerlicher Prüfung; bis dahin A.
- **Risiko:** P0 / kritisch – irreversibler Verlust, fehlerhafte OneDrive-Löschpropagation oder unzulässige Langzeitspeicherung.
- **Datenwirkung:** Hard-Delete, Archivstatus, Tombstones, Nummernreservierung, Anonymisierung, Dokument-/Invoice-/Payment-Referenzen.
- **Kommerziell/rechtlich:** Datenschutz, Aufbewahrungspflichten, Belegnachweis, Auskunft/Löschung und Rechtsverteidigung.
- **Technische Wirkung:** konfigurierbare Retention, referenzielle Schutzregeln, Berechtigungen, Audit und getrennte Anonymisierung statt kaskadierender Löschung.
- **Sichere Zwischenlösung:** Hard-Delete und Tombstone-Propagation im Migrations-/Cutovermodus deaktivieren; nur kontrollierter Papierkorb/Archiv. Nummern bleiben reserviert.
- **Scope:** lokale und OneDrive-Daten aller Entitäten, Recovery-Konflikte, Papierkorb, Papierkram-Belege und Backups.
- **Betroffene Dateien:** `browser_test_merge_31042/sehvia-app.js`, `browser_test_merge_31042/index.html`; zukünftige Retention-/Authorization-/Persistence-/Sync-Module.
- **Status:** `READY FOR USER`

## Änderungs- und Freigaberegel

- Eine Entscheidung wechselt erst mit dokumentiertem Namen, Zeit, Option und Scope auf `APPROVED`.
- Abweichungen von der Empfehlung müssen die akzeptierte Daten- und Geschäftsrisikobegründung enthalten.
- Eine spätere Änderung erzeugt einen neuen Eintrag oder setzt den alten auf `SUPERSEDED`; Historie wird nicht überschrieben.
- Kein Approval autorisiert automatisch reale E-Mails, Zahlungen, Rechnungsversand, externe Buchungen, Datenlöschung oder Cloud-Überschreibung. Diese Aktionen benötigen zusätzlich die konkrete operative Freigabe.
