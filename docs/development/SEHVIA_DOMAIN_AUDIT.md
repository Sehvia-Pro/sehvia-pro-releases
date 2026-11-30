# SehVia – Ist-Architektur- und Domain-Audit

**Stand:** 2026-08-22
**Checkpoint:** eingefrorener Arbeitsstand auf Basis `2ea9b39` (`codex/sehvia-core`, SehVia 3.10.47, Domain 1.0.1)
**Finaler App-Fingerprint:** `browser_test_merge_31042/sehvia-app.js` · SHA-256 `67160A50824E160B6F665A400C476B6B76B6DEB9EDE32E097B3AAA35F7676954`
**Auditumfang:** aktueller Browser-Checkpoint in `browser_test_merge_31042`, Import-/Recovery-Artefakte und vorhandene Test-Harnesses.
**Referenz:** vollständiger Masterauftrag mit Zielarchitektur und E2E-01 bis E2E-30.

## 1. Kurzurteil

Der Checkpoint ist eine belastbare **Übergangsbasis für die zuletzt reparierten Auftragsstatus-, Papierkorb-, OneDrive- und Recovery-Pfade**, aber noch **nicht** die im Masterauftrag verlangte kanonische SehVia-Core-Architektur. Die aktuelle Anwendung speichert Kunden und Konfiguration in `localStorage`, Aufträge als JSON-Array in IndexedDB und Termine primär beim externen SimplyBook-Anbieter. Geschäftlich eigenständige Objekte wie Termin, Refraktion, Auftragsposition, Fulfillment, Dokument, Rechnung und Zahlung sind überwiegend Felder oder abgeleitete Darstellungen eines großen Auftragsdatensatzes.

Die bestehenden Node-Harnesses sind grün. Sie schützen wichtige Übergangsregeln, ersetzen jedoch weder einen Browser-E2E-Test mit Neustart noch Datenbank-, Provider-, PDF- oder Android-End-to-End-Tests. Insbesondere erfüllen grüne Tests des aktuellen, vermischten `workflowStatus`-Modells nicht automatisch die Zielanforderung nach getrennten Statusdimensionen.

Im Audit wurden zwei **P0-Datenintegritätsrisiken** in ausführbaren Produktionspfaden gefunden:

1. Die automatisch aufgerufene Papierkram-Migration konnte unterschiedliche Personen mit identischem Namen ohne belastbares zweites Identitätsmerkmal zusammenführen.
2. Die Rechnungs-Kundennummer konnte vor der bereits am Auftrag gespeicherten Kundennummer über Name/Vorname/Geburtsdatum aus einem anderen Auftrag ermittelt und anschließend gespeichert werden.

Beide P0-Pfade sind im eingefrorenen Quellstand jetzt fail-closed abgesichert: Die Migration verbindet nur noch explizit gleiche, namenskompatible Kundennummern, bewahrt bestehende technische Customer-IDs und stoppt bei Widersprüchen vor dem ersten fachlichen Schreiben. Rechnung öffnen, speichern, automatisch erzeugen, als PDF bauen oder mailen validiert die gespeicherte Nummer gegen die stabile Auftrags-/Kundenverknüpfung. Die Validierung liest den unveränderten Customer-Rohbestand direkt aus `localStorage`; sie führt weder Synchronisierung/Coalescing noch Customer-Schreibzugriffe aus. Doppelte Besitzer derselben `customerNo` bleiben dadurch sichtbar und blockieren. Die dedizierte Safety-Suite ist 11/11 grün. Der frühere Live-Bestand bleibt dennoch prüfpflichtig, weil bereits gelaufene ältere Migrationen nicht automatisch rückgängig gemacht werden.

Für den Ziel-Meilenstein ist der Checkpoint weiterhin **nicht freigabefähig**: Die kanonische Core-Architektur und 30 vollständige E2E-Nachweise fehlen, außerdem müssen ein unveränderlicher Live-Quellbestand und eine prüfbare Vorher-/Nachher-Abstimmung vorliegen.

## 2. Methode und Evidenz

Der Audit war read-only für Produktdateien. Untersucht wurden insbesondere:

- `browser_test_merge_31042/index.html`
- `browser_test_merge_31042/sehvia-app.js`
- `browser_test_merge_31042/sehvia-domain.js`
- `browser_test_merge_31042/sehvia-recovery.js`
- `papierkram-import-data.js`, `papierkram-import-audit.json` und Importvalidator
- OneDrive-, Papierkorb-, Recovery-, Nummern- und PDF/Invoice-Pfade
- alle vorhandenen Node-Harnesses sowie der APK-Feature-Validator

Ausgeführte Prüfungen am aktuellen Checkpoint:

| Prüfung | Ergebnis | Aussagegrenze |
|---|---:|---|
| JS-Syntax für Domain, App und Recovery | grün | Parserprüfung, kein Laufzeit-/UI-Beweis |
| `tmp/domain-tests/sehvia-domain.test.js` | 31/31 grün | Domain-Funktionen im Node-Kontext |
| `tmp/integration-qa/integration-qa.test.js` | 19/19 grün | VM-/Quellvertrags- und Integrationsregeln, kein echter Browser |
| `tmp/scenario-harness/sehvia-scenarios.integration.js` | 13/13 grün | Szenarien im Node-VM-Harness; UI-Initialisierung wird laut README nicht ausgeführt |
| `tmp/recovery-callback-harness.js` | grün | Recovery-Callback-Vertrag im Harness |
| Papierkram-Importvalidator | grün | statische Importdatei und Summen, nicht der Live-Bestand |
| `verify_apk_features.py` | grün | Paket-/Featuremarker und Assets, keine fachliche Android-E2E-Ausführung |
| `tmp/safety-tests/p0-customer-migration.test.js` | 11/11 grün | null Customer-Writes bei Invoice-Validierung; Doppelnummern bleiben sichtbar/blockieren; Open/Save/Auto-PDF/Mail fail-closed; Migration preflight-first ohne Fuzzy-Fusion und mit erhaltener technischer ID |

## 3. Datenquellen und Persistenz

| Quelle / Speicher | Tatsächlicher Inhalt | Persistenz- und Konsistenzverhalten | Bewertung |
|---|---|---|---|
| IndexedDB `SehViaHausbesuchDB`, Version 1, Store `kv` | `orders`, `draft`, `lastBackupAt`, Recovery-Snapshot | Key-Value-JSON; keine Tabellen, Fremdschlüssel, fachlichen Indizes oder Transaktionen über Entitäten | Übergangslösung, keine kanonische Core-Datenbank |
| `localStorage` | Kundenstämme, Fassungsmarken, SimplyBook-/OneDrive-Konfiguration, Tombstones/Bases, Papierkram-Marker, Kalibrierung und Recovery-Marker | Mehrere unabhängig geschriebene JSON-Inseln; Schreibvorgänge zwischen Kunden, Auftrag, Papierkorb und Sync sind nicht atomar | P1-Konsistenzrisiko |
| Legacy `localStorage` | `sehviaHausbesuch`, `sehviaCompletedOrders` | wird für Rückwärtskompatibilität/Migration herangezogen | nur Übergang/Altbestand |
| `sessionStorage` | aktiver bzw. wartender Kunden-/Workflow-Kontext | nur Sitzungskontext, keine fachliche Historie | technisch vertretbar, kein Domain-Datensatz |
| SimplyBook API | Termine und Kundendaten aus Buchungen | Termine werden normalisiert im Arbeitsspeicher gehalten; Änderungen gehen direkt an den Anbieter; kein lokales kanonisches Terminobjekt | P1, keine vollständige Termin-Historie |
| OneDrive `sehvia-cloud-v1` | verschlüsseltes Sammel-JSON mit Aufträgen, Kunden, Marken und Tombstones | PBKDF2/AES-GCM; Aufträge mit Digest-/Dreiwegekonflikten, Kunden dagegen „neuester Datensatz gewinnt“ | Auftragskonflikte teilweise sicher; Kundenkonflikte P1 |
| statischer Papierkram-Import | 199 Kontakte, 307 Rechnungs-PDFs, 636 Positionen, 323 erzeugte Aufträge | automatisch installierter Migrationspfad; statischer Validator stimmt Summen ab | technische Summen grün, Identitätslogik P0 |
| Android-Bridge | native HTTP-, PDF-, E-Mail- und Export-Funktionen | Brücke zur Web-App; Paketmarker geprüft | kein eigener Domain-Persistenzlayer |

Wichtige tatsächliche Schlüssel sind unter anderem `sehviaCustomerMastersV1`, `sehvia-frame-brands-v1`, `sehviaSimplyBookConfigV1`, `sehviaOneDriveConfigV1`, `sehviaOneDriveDeletedOrdersV1`, `sehviaOneDriveDeletedCustomersV1`, `sehviaOneDriveOrderBasesV1`, `sehviaPapierkramImport20260820V1`, `sehviaRecoveryResolved31046V1` und `sehviaRecoveryExportReceipt31047V1`.

### Recovery

Der Recovery-Modus ist im Verhältnis zur bestehenden Architektur gut abgesichert: Er blockiert Netzwerk, Migration und Autosave, erstellt einen einmaligen Vorher-Snapshot und verlangt Exportbeleg plus explizite Bestätigung vor der Wiederherstellung. Die Harness-Prüfung ist grün. Das schützt den konkreten Wiederherstellungspfad, ersetzt aber keine transaktionale Gesamtpersistenz und keinen Live-Datenabgleich.

### OneDrive-Synchronisierung

Für Aufträge werden Basis-Digests verwendet. Unbekannte Basen und beidseitige Änderungen werden als Konflikt mit lokalen und entfernten Snapshots aufbewahrt; Papierkorb-Metadaten und Tombstones werden berücksichtigt. Für Kunden gibt es dagegen keine Feldkonflikte oder manuelle Auflösung: nach technischer `id` wird der zeitlich neuere Gesamtdatensatz gewählt. Weil Kundenänderungen und Auftragsänderungen getrennt geschrieben werden, kann ein Abbruch zwischen beiden Schreibvorgängen inkonsistente Zuordnungen erzeugen.

## 4. Tatsächliches Datenmodell

### 4.1 Auftrag als Sammelobjekt

Der zentrale persistierte Datensatz ist derzeit ungefähr:

```text
OrderRecord
  id
  status                  draft | completed
  workflowStatus          Entwurf | Kostenvoranschlag | Auftragsbestätigung |
                          Bestellt | Fertigung | Abholbereit | Versand |
                          Ausgeliefert | Storniert
  paymentStatus           Offen | Teilbezahlt | Bezahlt | Storniert
  createdAt / updatedAt / completedAt / workflowStatusUpdatedAt
  auditTrail[]
  data
    schemaVersion / recordId
    fields                Kunde, Refraktion, Produkt, Preis, Rechnung, Versand ...
    checks / results / level / eye
  invoiceIdentity?
  duplication?
  recycleBin?
  oneDriveMergeConflict? / conflictResolution?
```

`Brille`, `Kontaktlinsen`, `Reparatur` und `Hausbesuch` werden überwiegend über `data.fields.orderType` unterschieden. Kundenattribute, Refraktionswerte, Produktdaten, Preisbestandteile, Zahlungsangaben und ein serialisiertes `invoiceJson` liegen nebeneinander in `data.fields`.

### 4.2 Entitätsinventar

| Ziel-Domain | Ist-Zustand | Sicher implementiert | Nur simuliert / fehlt |
|---|---|---|---|
| Customer | separates Kundenarray in `localStorage`, zugleich redundante Kundendaten in jedem Auftrag | Suche, Anlage, editierbare Stammdaten, bestätigtes manuelles Zusammenführen | technische ID getrennt von Kundennummer, Revisionen, transaktionale Zuordnung und universeller Audit fehlen |
| Appointment | SimplyBook-Buchung im Arbeitsspeicher und Remote-Provider | Laden, Anlegen, Bearbeiten, Stornieren über Provider-Pfade | lokale kanonische Entität, Statusautomat, Zeitzone, Historie, No-show und belastbare Customer-/Order-Verknüpfung fehlen |
| Refraction | Werte und Plausibilitätsbestätigungen im Auftrag | Eingabe inkl. Prisma; Auftrag behält eingegebene Werte; Reparatur kann explizit Altwerte kopieren | eigenständige Refraktion, Versionen, Messdatum, Autor, Freigabe und General-Link fehlen |
| Order | JSON-Datensatz mit Domain-Adapter | Normalisierung, Übergangsmatrix, idempotente Operationen, KVA-Freigabe, Statusaudit, statusbewahrendes Inhaltsspeichern, getrennte Customer-ID/-Nr.-Projektion und Payment-Flag-Audit | kanonischer Order-Lifecycle ist mit Dokument-/Fulfillmentstatus vermischt; Revisionen fehlen |
| OrderItem / Price | freie Felder, einzelne Arrays wie `houseVisitItems` | vorhandene Formulare und PDF-Erzeugung rechnen aktuelle Werte | kanonische Positionen, Money/Decimal, Preis-Snapshot, zentrale Steuerlogik fehlen |
| Fulfillment | Stufen in `workflowStatus` | Übergänge Bestellt/Fertigung/Abholbereit/Versand/Ausgeliefert werden geprüft | eigenständiger Fulfillment-Datensatz/-Status, Teilmengen, Zeitpunkte und Handover fehlen |
| Document | HTML/PDF wird bei Bedarf erzeugt | Auftragsbestätigung, KVA, Rechnung, Bon, Werkstattdokument und Brillenpass vorhanden | persistierte Dokument-ID, Typ, Revision, Hash, Ausgabestatus und Delivery-Historie fehlen |
| Invoice | `fields.invoiceJson` plus top-level `invoiceIdentity` | eindeutige Rechnungsnummer/technische Invoice-ID, Cross-Record-ID-Kollisionsschutz und idempotente Identität im Domain-Modul | eigenständige Rechnung, DRAFT/FINALIZED, unveränderlicher Render-Snapshot, Korrektur/Storno und mehrere Rechnungen pro Auftrag fehlen |
| Payment | `paymentStatus`, Anzahlung, Restbetrag und Zahlungsplan als Felder | `payment-recorded` ist als eigene operationId-/Actor-pflichtige, auditierte Flag-Aktion geschützt; einzelne UI-Anzeigen vorhanden | Payment-Entität, Geldtransaktionen, Referenz zur Rechnung, Teilzahlungen, Erstattung und Ableitung des Status fehlen |
| Communication | E-Mail-/Compose-Aktion ohne Datensatz | Status- und Dokumentmailpfade vorhanden | Communication-ID, Empfänger-/Inhaltsrevision, Zustellstatus und Retry-Audit fehlen |
| Audit | `auditTrail` vor allem am Auftrag | Statusoperationen, KVA-Namensfreigabe, Duplikations- und Konfliktmetadaten | einheitlicher append-only Audit für Kunde, Termin, Rechnung, Zahlung, Dokument und Kommunikation fehlt |

## 5. Statusmodell und aktuelle Vermischungen

Das zentrale `workflowStatus`-Feld vermischt mindestens vier fachlich getrennte Dimensionen:

1. Auftragsentstehung: `Entwurf`, `Kostenvoranschlag`
2. Dokumentbegriff: `Auftragsbestätigung`
3. Fulfillment: `Bestellt`, `Fertigung`, `Abholbereit`, `Versand`, `Ausgeliefert`
4. Abbruch: `Storniert`

Damit ist die Masterregel „Auftragsbestätigung ist ein Dokument, kein Order-Status“ nicht erfüllt. Das Domain-Modul schützt die Konsistenz **innerhalb dieses Übergangsmodells**, kann die fachliche Vermischung aber nicht auflösen. `paymentStatus` ist separat vorhanden, wird jedoch als editierbares Flag und nicht aus Payment-Datensätzen abgeleitet. Der Legacy-Alias `Bezahlt` wird in der Domain auf Fulfillment `Ausgeliefert` plus Payment `Bezahlt` abgebildet; dadurch entstehen weiterhin Projektionsfehler in älteren UI-Helfern.

Konkrete Inkonsistenzen:

- Das Hauptselect enthält in `browser_test_merge_31042/index.html:676` keine Option `Entwurf`. Beim Öffnen eines Entwurfs wird dennoch `Entwurf` gesetzt; der Browser zeigt dann keinen gültigen Auswahlwert. Eine Zusammenfassung kann ersatzweise `Bestellt` anzeigen. Das verletzt die geforderte UI-Konsistenz.
- Die Kontaktlinsen-Nachkontrolle filtert in `browser_test_merge_31042/index.html:1146` mit `workflowOf(o)!=='Bezahlt'`. `Bezahlt` ist kein kanonischer Workflowstatus mehr; bezahlte/ausgelieferte Aufträge bleiben deshalb im Fälligkeitsfilter.
- Mindestens ein aktiver Rollendruck-/PDF-Pfad liest einen verschachtelten Legacy-Status aus `fields`, statt ausschließlich die top-level normalisierte Domain-Projektion zu verwenden. Bei inkonsistenten Altobjekten kann UI/PDF vom kanonischen Status abweichen.

## 6. Kundenidentität und Dubletten

### Sicher vorhandene Schutzmechanismen

- Das interaktive Kunden-Zusammenführen verlangt eine Bestätigung, hängt aktive und gelöschte Aufträge um und legt den Quelldatensatz samt Konflikten unter `mergedCustomerRecords` ab (`sehvia-app.js:1827`).
- Die neuere Dublettenanzeige verwendet nachvollziehbarere Gründe und soll manuelle Prüfung ermöglichen.
- Domain-Duplikation eines Auftrags behält denselben Kundenbezug und erzeugt eine neue Auftragsidentität.

### Strukturelle Risiken

- `customer.id` wird regulär gleich `customerNo` gesetzt (`sehvia-app.js:174`, `:184-185`). Technische Identität und sichtbare Kundennummer sind damit dasselbe.
- `loadCustomerMasters` konsolidiert Datensätze mit derselben normalisierten Kundennummer stillschweigend und ergänzt Leerwerte. `syncCustomerMasters` rekonstruiert Kunden zusätzlich aus Aufträgen. Damit gibt es mehr als einen Schreib-/Wahrheitspfad.
- Änderungen am Kundenstamm werden in zugehörige aktive Aufträge kopiert (`sehvia-app.js:184`). Ohne Order-Revision oder Audit verändert das historische Auftragsdaten.
- Das interaktive Zusammenführen schreibt Aufträge und Kunden in getrennten Vorgängen. Ein Zwischenfehler ist nicht atomar rückrollbar.
- SimplyBook ordnet Kunden über E-Mail **oder** Telefon zu und kann Adressfelder aus Buchungen überschreiben (`sehvia-app.js:955`, `:970`), ohne Dublettenprüfung/Audit.

### P0-01: automatische Papierkram-Zusammenführung – im Quellstand geschlossen

Der zu Auditbeginn vorhandene Pfad `duplicateExisting` betrachtete gleiche Namen bereits dann als Duplikat, wenn eine Akte unvollständig war, und konnte anschließend ohne Nutzerentscheidung clustern. Dieser Pfad wurde im eingefrorenen Stand entfernt. `score` akzeptiert jetzt ausschließlich eine explizit identische und namenskompatible Kundennummer (`sehvia-app.js:1882`). Widersprüchliche bzw. mehrfach beanspruchte Nummern landen in `preflightConflicts`; die Migration schreibt dann nur einen Blockierbericht und kehrt vor `saveCustomerMasters`/`saveOrders` zurück (`:1883-1884`, fachliche Schreibphase erst `:1913`). `stableMasterId` und die relationale Zielabbildung bewahren eine vorhandene technische Customer-ID sowie `customerMasterId`, während die öffentliche Nummer separat aktualisiert wird (`:1887-1911`). `existingDuplicateRecordsMerged` wird mit 0 protokolliert.

Damit ist der ausführbare P0-Neuschreibpfad geschlossen. Offen bleibt die forensische Prüfung bereits früher migrierter Live-Daten: Der neue Code kann eine historische Fehlfusion erkennen oder blockieren, aber nicht automatisch zwei bereits zusammengeführte Personen rekonstruieren.

## 7. Nummern, IDs und Referenzen

### Aktuelle Nummernkonfiguration im Domain-Modul

| Typ | Start / Format |
|---|---|
| Auftrag | ab 10140, ohne Präfix |
| Rechnung | ab 237, `R-` + 5 Stellen |
| Kostenvoranschlag | ab 1, `KV-` + 5 Stellen |
| Kunde | ab 201, `K-` + 5 Stellen |

Die Domain-Allokation prüft aktive Aufträge, Papierkorb und Konflikt-Snapshots, sofern ihr der vollständige Bestand übergeben wird. Daneben existieren jedoch Schattenallokatoren `nextCustomerNo` (`sehvia-app.js:174`) und `nextImportedCustomerNumber` (`:953`), die nur Kunden/aktive Aufträge betrachten und Papierkorb-/Sync-Konflikte nicht sicher einbeziehen. Das ermöglicht Wiederverwendung oder Kollision sichtbarer Kundennummern.

Weitere Abweichungen:

- Auftrags-IDs werden in mehreren UI-Pfaden mit `Date.now()` erzeugt; gleichzeitige Geräte-/Tab-Aktionen sind nicht kollisionssicher.
- `customerMasterId`, `customerNo` und `customer.id` sind häufig identisch.
- Es gibt keine Datenbank-Fremdschlüssel. Aufträge ohne gültigen Kunden oder Zahlungen ohne Rechnung werden nicht strukturell verhindert.
- Die Rechnung besitzt zwar eine technische `invoiceId`, ist aber weiterhin Teil eines Auftrags und kein eigenständig referenziertes Aggregat.
- Ein fest codierter Sonderfall setzt Auftrag 1042 auf `R-00236`/`K-00200`. Diese Ausnahme ist nicht als versionierte Migrationsregel modelliert.

### P0-02: falscher Rechnungs-Kundenbezug – im Quellstand geschlossen

Der zu Auditbeginn vorhandene Pfad suchte zuerst über `Nachname|Vorname|Geburtsdatum` in anderen Aufträgen und konnte dadurch bei Gleichnamigkeit eine fremde Kundennummer persistieren. Im eingefrorenen Stand liest `rawCustomerMastersForInvoice` den rohen Arraybestand ausschließlich mit `localStorage.getItem` (`sehvia-app.js:1006`). `invoiceCustomerNumber` verwendet ausschließlich die technische Customer-ID bzw. die bereits am Auftrag gespeicherte öffentliche Nummer, blockiert Mehrdeutigkeit und widersprüchliche Masterzuordnung, ohne `syncCustomerMasters` aufzurufen (`:1007-1029`). `validatedStoredInvoice` lehnt ein abweichendes historisches `invoiceJson.customerNo` ab (`:1030-1035`). Diese Prüfung liegt sowohl vor automatischer PDF-/Mail-Erzeugung (`:1089-1095`) als auch vor Öffnen und Speichern (`:1139-1141`). Die automatische Erzeugung schreibt keine abgeleitete Kundennummer mehr in Auftragsfelder oder das Kundennummern-DOM zurück.

Die 11 Safety-Fälle belegen zusätzlich: Zwei rohe Kundenakten mit derselben `customerNo` werden nicht zusammengeführt, sondern lösen den Mehrdeutigkeitsblocker aus; `localStorage.writeCount` und fachliche Save-Aufrufe bleiben bei blockierter Open-/Auto-/Save-Validierung 0. Ein zulässiger Invoice-Save schreibt ausschließlich `invoiceJson` in den Auftrag und bewahrt technische Customer-ID/`customerMasterId`.

Damit ist der neue Fehlzuordnungspfad geschlossen. Bereits vorhandene widersprüchliche Altbelege werden bewusst nicht still repariert, sondern fail-closed blockiert und müssen fachlich geprüft werden. Der fest codierte Sonderfall Auftrag 1042 bleibt als dokumentationspflichtige Legacy-Ausnahme bestehen.

## 8. Rechnung, Zahlung und Dokumente

`ensureInvoiceIdentity` schützt die einmal vergebene Rechnungsidentität einschließlich Operation-ID und Hash. Dieser Mechanismus ist wertvoll, entspricht aber nicht einer fachlichen Rechnungsfinalisierung:

- Eine Rechnungsnummer wird beim Anlegen/Speichern zugewiesen, nicht durch einen expliziten Übergang `DRAFT → FINALIZED`.
- `invoiceJson` bleibt editierbar und wird zusammen mit aktuellen Auftrags-/Kundendaten gerendert. Der eingefrorene Identity-Snapshot ist nicht die alleinige Renderquelle.
- Nachträgliche Adress-, Positions- oder Preisänderungen können deshalb historische Ausgaben verändern.
- Korrektur, Storno, Gutschrift und Beziehung zum Original fehlen.
- Zahlungen sind keine Datensätze. Teilzahlung, Restzahlung, Methode, Buchungszeitpunkt, Rückerstattung und Idempotenz sind nicht revisionssicher nachvollziehbar.
- Der Hausbesuchsabschluss setzt Fulfillment und Zahlung gemeinsam auf `Ausgeliefert`/`Bezahlt`, statt Handover und Zahlung unabhängig zu verbuchen.
- Dokumente und E-Mails besitzen keine eigene Identität, Revision oder Zustellhistorie.

Das ist mindestens P1 für den Ziel-Meilenstein. Solange bereits „final“ verwendete Rechnungen aus veränderlichen Feldern neu erzeugt werden können, besteht zusätzlich ein hohes Finanz- und Nachweisrisiko.

## 9. Preis-, Steuer- und Konfigurationslogik

Preisberechnungen sind über Formulare, Rechnungsaufbereitung und Dokumentausgabe verteilt. Beträge werden mit JavaScript-Gleitkommazahlen gerechnet; Mehrwertsteuer 19 %, Nummernminima, einzelne Preise und Unternehmensdaten sind an mehreren Stellen fest codiert. Es fehlen:

- kanonischer Money-/Decimal-Typ und Rundungsregel,
- versioniertes Steuerprofil,
- unveränderlicher Preis-/Steuer-Snapshot je bestätigtem Auftrag und finaler Rechnung,
- zentraler, auditierbarer Konfigurationsbestand.

Historische Aufträge enthalten zwar viele damals eingegebene Werte, aber ohne OrderRevision und unveränderliche InvoiceLine-Snapshots ist die geforderte historische Stabilität nicht garantiert.

## 10. Risiko-Register

### P0 – gefundene Stop-Ship-Risiken und aktueller Schließungsstand

| ID | Risiko | Aktueller Quellstand | Verbleibender Nachweis |
|---|---|---|---|
| P0-01 | automatische Fusion verschiedener gleichnamiger Kunden während Papierkram-Migration | **geschlossen:** kein Fuzzy-Match; nur explizit gleiche kompatible Kundennummer; Konflikte blockieren vor fachlichem Schreiben; technische IDs bleiben erhalten (`sehvia-app.js:1882-1884`, `:1887-1913`) | Live-Bestand auf frühere Fusionen prüfen; Review-Queue/Quellarchiv im neuen Core erhalten |
| P0-02 | falsche Kundennummer auf Auftrag/Rechnung bei Gleichnamigkeit oder leerem Geburtsdatum | **geschlossen:** roher read-only Customer-Bestand, keine Coalescing-/Customer-Writes, sichtbarer Doppelnummernblocker und `validatedStoredInvoice` in Open/Save/Auto-PDF/Mail (`:1006-1035`, `:1089-1095`, `:1139-1141`) | bestehende blockierte Altbelege fachlich auflösen; Sonderfall 1042 dokumentieren; Browser-E2E ergänzen |

### P1 – Meilensteinblocker / hohes fachliches Risiko

| ID | Risiko |
|---|---|
| P1-01 | ein `workflowStatus` vermischt Order-Lifecycle, Angebot, Dokument, Fulfillment und Abbruch |
| P1-02 | keine kanonischen Appointment-, Refraction-, OrderItem-, Fulfillment-, Document-, Invoice-, Payment- und Communication-Entitäten |
| P1-03 | final verwendete Rechnungsdarstellung basiert auf veränderlichen Auftrags-/Kundenfeldern; keine kontrollierte Finalisierung/Korrektur |
| P1-04 | technische Customer-ID und sichtbare Kundennummer sind identisch; mehrere Schattenallokatoren und `Date.now()`-IDs |
| P1-05 | Kunden-, Auftrags-, Papierkorb- und Sync-Schreibvorgänge sind nicht transaktional; keine Fremdschlüssel |
| P1-06 | Kundenstammänderungen überschreiben historische Auftragsfelder ohne Revision/Audit |
| P1-07 | OneDrive löst Kundenkonflikte über „neuester Gesamtdatensatz gewinnt“ statt Feldkonflikt/Review |
| P1-08 | SimplyBook-Termine besitzen keine lokale kanonische Historie und Kundenimport kann Akten ohne Dublettenreview aktualisieren |
| P1-09 | Preis-/Steuerlogik ist verteilt, mit JS-Floats und hart codierten Regeln |
| P1-10 | UI kann Entwurf ohne gültige Select-Option bzw. mit falschem Ersatzstatus darstellen (`index.html:676`) |
| P1-11 | kein vollständiger, unveränderlicher Live-Datenabzug und keine semantische Vorher-/Nachher-Reconciliation für eine Core-Migration |

### P2 – technische Schuld / Härtung

| ID | Risiko |
|---|---|
| P2-01 | doppelte/schattenhafte Funktionsdefinitionen, unter anderem Reparatur-, Rollendruck-, Payment-Plan- und OneDrive-Helfer; die letzte Deklaration gewinnt implizit |
| P2-02 | Kontaktlinsen-Nachkontrollfilter prüft ungültigen Workflowwert `Bezahlt` (`index.html:1146`) |
| P2-03 | einzelne PDF-/UI-Projektionen lesen verschachtelte Legacy-Statusfelder statt ausschließlich der Domain-Projektion |
| P2-04 | Rollen-/Rechtekonzept, sensible Tokenablage, Korrelations-Logging und Datenschutz-Audit sind unvollständig |
| P2-05 | Preise, Steuer, Nummernminima und Unternehmensdaten sind nicht zentral versioniert konfiguriert |

## 11. Datenbestand und Migration

Der statische Papierkram-Bestand ist technisch abstimmbar:

- 199 Kontakte
- 400 Kontaktversionen
- 307 Rechnungs-PDFs
- 636 Rechnungspositionen
- 323 erzeugte Aufträge, davon 15 gesplittete Rechnungen
- 3 Entwürfe
- 49 nicht verschreibungspflichtige Sonnenbrillen
- Bruttosumme 67.908,96 EUR
- Validator: keine gemeldete Summenanomalie

Diese Zahlen stammen aus Repository-Artefakten, nicht aus der aktuell auf einem Benutzergerät laufenden IndexedDB-/localStorage-/OneDrive-Instanz. Der Audit konnte deshalb nicht feststellen, wie viele Kunden, Aufträge, Rechnungen, Papierkorbobjekte oder Konflikte der Live-Bestand aktuell enthält und ob frühere automatische Cluster bereits falsche Personen vereinigt haben.

Vor jeder Core-Migration sind zwingend:

1. unveränderlicher Export von IndexedDB, sämtlichen relevanten `localStorage`-Schlüsseln und OneDrive-Payload,
2. Prüfsummen und Zählwerte je Objekttyp,
3. Identitäts- und Referenzbericht vor Migration,
4. dry-run Migration ohne Schreibzugriff,
5. Review-Queue für unklare Kundenidentitäten,
6. Vorher-/Nachher-Abgleich von Datensatzanzahl, Nummern, Summen, Dokumentbezügen und Papierkorb,
7. dokumentierter Rollback mit getesteter Wiederherstellung.

## 12. Architektur-Fazit

Sicher weiterverwendbar sind vor allem die Domain-Normalisierung und Übergangstests, idempotente Operation-IDs, die getrennte Customer-ID/-Nr.-Projektion im Domain-Adapter, die auditierte Payment-Flag-Aktion, Auftragsduplikation, Rechnungsidentität samt ID-Kollisionsschutz als Baustein, OneDrive-Auftragskonfliktsnapshots, Papierkorb-Metadaten sowie der Recovery-Sicherheitsablauf. Sie sollten als Adapter um einen neuen Core erhalten und durch Regressionstests geschützt werden.

Nicht als kanonische Zielarchitektur übernommen werden sollten das große `data.fields`-Sammelobjekt, die Gleichsetzung von IDs und Geschäftsnummern, das vermischte `workflowStatus`, eingebettete/veränderliche Rechnungen, statusbasierte Zahlungsflags ohne Payment-Datensätze und automatische Kundenfusionen. Der nächste Schritt ist kein UI-Refactoring, sondern ein versioniertes Domain-/State-Machine- und Persistenzkonzept mit ausdrücklich kompatibler Migration.
