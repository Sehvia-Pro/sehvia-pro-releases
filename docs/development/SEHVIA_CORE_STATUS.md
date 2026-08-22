# SehVia Core – aktueller Umsetzungs- und Gate-Status

**Stand:** 2026-08-22
**Checkpoint:** geschützte Checkpoints bis `d872450` / SehVia 3.10.47 / Domain 1.0.1; isolierter Core-Fingerprint `BE91C91AA9714EB1461174C20CE3D579808D4189B8F0FD7858EA4A1DB56EEC0C`
**Finaler App-Fingerprint:** `browser_test_merge_31042/sehvia-app.js` · SHA-256 `67160A50824E160B6F665A400C476B6B76B6DEB9EDE32E097B3AAA35F7676954`
**Zielreferenz:** Masterauftrag einschließlich E2E-01 bis E2E-30
**Ausführlicher Befund:** [SEHVIA_DOMAIN_AUDIT.md](./SEHVIA_DOMAIN_AUDIT.md)

## 1. Gate-Entscheidung

**Aktueller produktiver Core-Meilenstein: NICHT BESTANDEN.**

Der Checkpoint ist als Regression-/Recovery-Basis verwendbar. Domainmodell und Zustandsmaschinen sind spezifiziert; zusätzlich liegt mit `sehvia-core.js` ein isolierter, streng transaktionaler Referenzkern für Customer, Appointment, Refraction, Order/Revision/Fulfilment, Document, Invoice, Payment und Refund vor. Er ist bewusst **nicht** an UI, IndexedDB, OneDrive, Migration oder APK angebunden. Zwei während des Audits gefundene P0-Pfade der bestehenden App sind fail-closed abgesichert; der frühere Live-Bestand ist noch auf bereits entstandene Fehlzuordnungen zu prüfen. Eine echte Browser-E2E-Suite mit Persistenz, App-Neustart und Remote-Sync fehlt weiterhin.

### Statusübersicht

| Bereich | Status | Kurzbegründung |
|---|---|---|
| Bestehender Checkpoint / Recovery | **stabilisiert** | Syntax, Domain-Harnesses, Recovery-Callback, statischer Import und APK-Featureprüfung sind grün |
| Ziel-Domainmodell | **spezifiziert; Referenzkern grün** | `DOMAIN_MODEL.md` plus dormantes Core-Schema 1; noch keine Live-Projektion |
| Ziel-Statusmaschinen | **spezifiziert; Referenzkern grün** | getrennte Automaten im Core; bestehende App nutzt weiter `workflowStatus` |
| Kundenidentität | **P1; P0-Quellpfad geschlossen** | Migration ohne Fuzzy-Auto-Merge; Altbestand ungeprüft; App setzt technische ID weiterhin oft gleich Kundennummer |
| Termine | **Core-Vertrag grün; App extern** | kanonische Historie im Referenzkern; SimplyBook-/Persistenzadapter fehlen |
| Refraktion | **Core-Vertrag grün; App teilweise** | append-only Versionen/Snapshots im Referenzkern; UI nutzt weiter Auftragsfelder |
| Auftrag | **Core-Vertrag grün; App Übergangsmodell** | Draft/Confirm/Revision/Duplikat atomar im Core; Live-App noch nicht projiziert |
| Fulfillment | **Core-Vertrag grün; App vermischt** | eigene Dimension im Core; bestehende App nutzt Workflowstufen |
| Rechnung | **Core-Vertrag grün; App P1** | DRAFT/FINALIZED/Korrektur und immutable Snapshots im Core; Live-Adapter fehlt |
| Zahlung | **Core-Vertrag grün; App fehlt** | append-only Payment/Refund/Reversal und abgeleitete Projektion im Core |
| Dokumente/Kommunikation | **teilweise erzeugbar** | Ausgabe vorhanden, persistierte Dokument-/Zustellhistorie fehlt |
| Persistenz/Sync | **teilweise** | IndexedDB/localStorage/OneDrive funktionieren, aber ohne gemeinsame Transaktionen/FKs |
| E2E-Akzeptanz | **0/30 vollständig nachgewiesen** | 8 Fälle sind im Harness geschützt, 11 teilweise/unverifiziert, 11 fehlen oder widersprechen dem Ziel |

## 2. Sicher implementiert und weiter zu schützen

Die folgenden Bestandteile sind am aktuellen Checkpoint durch Codeaudit und vorhandene Tests hinreichend belegt. „Sicher“ bezieht sich auf ihren heutigen begrenzten Vertrag, nicht auf die vollständige Zielarchitektur.

### Auftrags-Domain-Adapter

- strikte Normalisierung bekannter Legacy- und kanonischer Werte,
- keine stille Übernahme unbekannter Statuswerte,
- definierte Übergangsmatrix und Ereignistypen,
- statusbewahrendes Speichern von Auftragsinhalt,
- Auflösung inkonsistenter Altstatus mit Audit,
- idempotente Wiederholung über `operationId`,
- namentliche KVA-Freigabe mit Audit,
- idempotente Auftragsduplikation mit neuer Order-ID und ohne Rechnung/Zahlung/Audit des Originals,
- getrennte Projektion einer technischen Customer-ID und der öffentlichen Kundennummer im Domain-Adapter,
- Nummernkonfliktprüfung, wenn der vollständige aktive-/Papierkorb-/Konfliktbestand übergeben wird,
- unveränderliche `invoiceIdentity` samt Cross-Record-ID-Kollisionsschutz als technischer Identitätsbaustein,
- `payment-recorded` als operationId-/Actor-pflichtige, idempotente und auditierte Änderung des bisherigen Paymentflags,
- konfliktbewusste Dreiwege-Zusammenführung von Auftragsdatensätzen.

### P0-Sicherheitsgrenzen

- Rechnungsvalidierung liest Kunden mit `rawCustomerMastersForInvoice()` direkt und read-only aus dem Rohbestand; sie ruft keinen schreibenden/coalescierenden Stammdaten-Sync auf.
- Mehrere rohe Kundenakten mit derselben `customerNo` bleiben getrennt sichtbar und blockieren Rechnung öffnen, Auto-PDF/Mail und Speichern ohne Customer- oder Order-Rückschreibung.
- Ein erfolgreicher Invoice-Save schreibt nur `invoiceJson`; technische Customer-ID und `customerMasterId` bleiben unverändert.
- Die Papierkram-Migration bewahrt bestehende technische Customer-IDs und trennt sie von öffentlichen Kundennummern.

### Papierkorb und Recovery

- Soft-Delete bewahrt Auftrag und Status samt Papierkorbmetadaten,
- Wiederherstellung normalisiert den Datensatz und entfernt Papierkorbmetadaten,
- endgültiges Löschen erzeugt OneDrive-Tombstones,
- Recovery-Modus unterbindet Migration, Sync und Autosave,
- Vorher-Snapshot wird einmalig erstellt,
- Restore verlangt Exportnachweis und explizite Bestätigung,
- normaler Startpfad nach erfolgreicher Auflösung ist im Callback-Harness geschützt.

### OneDrive für Aufträge

- Basis-Digests für bekannte Synchronisationsbasen,
- unbekannte Basis bzw. beidseitige Änderung wird nicht still überschrieben,
- lokale und entfernte Snapshots werden zur manuellen Konfliktauflösung bewahrt,
- Papierkorb und Tombstones sind Teil des Cloud-Payloads.

## 3. Produktive Live-App: nur simuliert oder unvollständig

Diese Funktionen existieren in der Live-App sichtbar, erfüllen den Zielvertrag dort aber noch nicht. Der isolierte Referenzkern bildet die genannten Domainregeln bereits ab; er ist noch nicht an diese produktiven Pfade angebunden:

| Bereich | Aktuelle Simulation/Teilfunktion | Fehlende produktive Anbindung/Umsetzung |
|---|---|---|
| Customer | Kundenarray, Such-/Editiermasken, manuelles Merge | technische UUID, revisionssichere Stammdaten, eindeutige Referenzen, transaktionale Merge-Operation |
| Appointment | SimplyBook lädt und verändert Buchungen | lokale Entität, Statusautomat, Zeitzone, alte Termine, Audit, No-show, `sourceAppointmentId` |
| Refraction | Werte/Prisma/Plausibilitätsfreigabe liegen im Auftrag | Refraction-ID, Version, Messdatum, Autor, Review und bewusstes Kopieren |
| Order lifecycle | aktuelles `workflowStatus` und Domain-Transitionen | getrennte Order-, Quote-, Fulfillment-, Cancellation- und Document-Dimensionen |
| Product/Price | editierbare Felder und UI-Berechnung | versionierte Positionen, Decimal Money, Steuer-/Preis-Snapshot |
| Invoice | `invoiceJson` + technische `invoiceIdentity` | unabhängige Rechnung mit DRAFT/FINALIZED, Lines, BillingParty, Korrektur und unveränderlicher Ausgabequelle |
| Payment | `paymentStatus`, Anzahlung, Restbetrag, Zahlungsplan | Payment-Datensätze, Buchungs- und Erstattungsereignisse, Ableitung des Zahlungsstatus |
| Document | HTML/PDF/Print/Mail wird erzeugt | Document-ID, Revision, Hash, Issued-Status und Delivery-Historie |
| Communication | Mail-Compose/Versandpfad | persistierter Versuch, Empfänger, Revision, Ergebnis, Retry/Idempotenz |
| Audit | Auftragsstatus- und Konfliktaudit | einheitliches append-only Audit über alle Aggregate |

## 4. Core-Artefakte: Referenzstand und produktive Lücken

Im isolierten Referenzstand vorhanden und automatisiert geprüft sind:

- der versionierte `DOMAIN_MODEL`-Vertrag mit Entitäten, Beziehungen und Invarianten,
- getrennte `STATE_MACHINES` für Appointment, Order, Fulfillment, Invoice und Payment,
- technische IDs getrennt von Kunden-, Auftrags- und Rechnungsnummern,
- ein transaktionales Core-Schema mit Fremdschlüsseln, Eindeutigkeit, Versionen und Optimistic Locking,
- unveränderliche OrderRevision-/Invoice-Snapshots,
- Payment-, Refund-, Reversal- und Correction-Modelle.

Für eine prüfbare produktive Zielintegration fehlen weiterhin:

- ein persistenter IndexedDB-/OneDrive-Adapter für das Core-Schema,
- eine versionierte, wiederholbare und rückrollbare Migration mit Review-Queue,
- persistierte Documents/Communications,
- vollständige Browser-/Restart-/Sync-E2E-Suite,
- Produktionsdaten-Inventar und semantischer Vorher-/Nachher-Abgleich.

## 5. P0-/P1-Blocker

### P0 – im Quellstand geschlossen, Live-Verifikation offen

1. **Papierkram-Kundenfusion – geschlossen:** Kein Name-/Fuzzy-Auto-Merge mehr. Nur eine explizit identische, namenskompatible Kundennummer kann zugeordnet werden; Konflikte stoppen vor dem ersten fachlichen Schreiben und eine vorhandene technische Customer-ID/`customerMasterId` bleibt erhalten (`browser_test_merge_31042/sehvia-app.js:1882-1884`, `:1887-1913`). Bereits früher migrierte Live-Daten müssen trotzdem geprüft werden.
2. **Rechnungs-Kundenbezug – geschlossen:** `rawCustomerMastersForInvoice` liest den unbereinigten Customer-Arraybestand ausschließlich read-only; doppelte `customerNo` werden nicht verborgen, sondern blockieren. `invoiceCustomerNumber`/`validatedStoredInvoice` schützen Open, Save, Auto-PDF und Mail ohne Customer-Rückschreibung (`sehvia-app.js:1006-1035`, `:1089-1095`, `:1139-1141`). Widersprüchliche Altbelege benötigen manuelle Klärung.

### P1 – produktive Integrationsblocker

- vermischtes Statusmodell statt unabhängiger Lifecycle-/Fulfillment-/Invoice-/Payment-Zustände,
- veränderliche Rechnungsquelle ohne explizite Finalisierung/Korrektur,
- keine technischen Customer-IDs und keine Fremdschlüssel,
- nicht atomare Kunden-/Auftrags-/Papierkorb-/Sync-Schreibvorgänge,
- historische Auftragsfelder werden durch Kundenstammänderungen überschrieben,
- keine kanonische Termin-/Refraktions-/Dokument-/Zahlungshistorie,
- OneDrive-Kundenkonflikte werden nach „neuester Datensatz gewinnt“ gelöst,
- verteilte Float-/Preis-/Steuerlogik,
- kein verifizierter Live-Datenabgleich,
- UI-Widerspruch beim Entwurfsstatus durch fehlende Select-Option (`browser_test_merge_31042/index.html:676`).

## 6. Aktuelle Testabdeckung

| Suite | Ergebnis | Abgedeckt | Nicht abgedeckt |
|---|---:|---|---|
| Domain-Unit-Harness | 31/31 | Statusnormalisierung, Übergänge, Audit, Payment-Flag-Aktion, getrennte Customer-ID/-Nr., Idempotenz, Duplikation, Nummern, Invoice-Identität/-ID-Kollision, Merge | Browser, echte Persistenz, Provider, PDF, Android |
| Integration-QA-Harness | 19/19 | Quell-/VM-Verträge und integrierte Übergangspfade | vollständige UI-Initialisierung und App-Neustart |
| Szenario-Harness | 13/13 | ausgewählte Draft-/Status-/Duplikations-/Recovery-Szenarien | laut Harness-README kein echter Browser-E2E |
| Recovery-Callback-Harness | grün | Auflösung/Callback-Vertrag | reale beschädigte Dateninstanz und Geräteabbruch |
| Papierkram-Validator | grün | statische Zählwerte, Gruppierung und Bruttosumme | Personenidentität und aktueller Live-Bestand |
| APK-Feature-Validator | grün | Paket, Assets und Featuremarker | Fachabläufe auf Gerät, Mail-/PDF-Zustellung |
| P0-Customer-/Migration-Safety-Harness | 11/11 | null Customer-Writes, sichtbarer Doppelnummernblocker, stabile Invoice-Zuordnung, technische ID-Erhaltung, Migration preflight-first ohne Fuzzy-Merge | echter Browserlauf mit widersprüchlichem Live-Altbestand |
| Snapshot-Audit-Harness | 17/17 | read-only Inventar, IDs/Nummern/FKs, Rechnungsbezug, Papierkorb/Tombstones, Recovery-Unterpfade, Parser-Redaction | tatsächlicher Live-Export muss noch eingelesen werden |
| Kanonischer Core-Vertrag | 96/96 | E2E-01 bis E2E-29 auf Domain-Ebene, Transaktionen, FKs, Idempotenz, Reload, Restore-Fuzz, Money, Revisionen, Dokumente, Invoice und Ledger | UI/Browser/IndexedDB/OneDrive/PDF/APK sowie E2E-30 |

Es gibt aktuell **keine gemeldeten Fehler in den ausgeführten vorhandenen Suites**. Die 29 fachlichen Szenarien sind im isolierten Core-Vertrag grün, aber nicht als vollständige App-E2Es. Diese Aussagen dürfen nicht vermischt werden: Übergangscheckpoint und Core-Vertrag sind grün; der produktive Integrations-/E2E-Gate bleibt rot.

## 7. E2E-01 bis E2E-30

### Legende

- **Harness-grün:** relevante Teilinvariante ist automatisiert geschützt, aber kein vollständiger Browser-/Restart-E2E; Gate noch offen.
- **Teilweise / nicht verifiziert:** UI- oder Providerpfad existiert, Zielergebnis ist nicht vollständig modelliert oder nicht Ende-zu-Ende bewiesen.
- **Fehlt / widerspricht:** Zielverhalten fehlt oder das Ist-Modell widerspricht der Anforderung.

Keiner der 30 Fälle ist derzeit mit echter UI, Persistenz, Neustart und den jeweils betroffenen externen Grenzen vollständig nachgewiesen.

| E2E | Anforderung | Ist-Bewertung | Evidenz / Lücke | Gate |
|---:|---|---|---|:---:|
| 01 | Neukunde bleibt nach Save/Reload/Restart genau einmal | **Teilweise / nicht verifiziert** | Kundenpersistenz existiert; kein echter Restart-E2E, stille Coalescing-/Sync-Pfade | offen |
| 02 | Termin für Bestandskunde ohne Kundendublette | **Teilweise / nicht verifiziert** | SimplyBook-Zuordnung über E-Mail oder Telefon; kein kanonischer Link und keine E2E-Dublettenprüfung | offen |
| 03 | mehrere getrennt identifizierbare Termine je Kunde | **Teilweise / nicht verifiziert** | Provider liefert Buchungs-IDs; lokale kanonische Persistenz/Test fehlen | offen |
| 04 | Terminverschiebung, alte Zeit auditierbar | **Fehlt / widerspricht** | `editBook` überschreibt Remote-Zeit; keine lokale alte Zeit/Auditspur | rot |
| 05 | Storno bleibt historisch sichtbar | **Teilweise / nicht verifiziert** | Remote-Storno vorhanden; lokale unveränderliche Historie fehlt und Providerverhalten nicht E2E geprüft | offen |
| 06 | No-show eigener Zustand | **Fehlt** | kein eigener No-show-Befehl/-Status | rot |
| 07 | Termin erzeugt neuen Auftrag mit gleicher Customer-ID | **Fehlt** | kein kanonisches `sourceAppointmentId` und Customer-ID ist Geschäftsnummer | rot |
| 08 | Entwurf über Save/Reload/Restart stabil | **Harness-grün** | Draft-/Recovery-Szenarien grün; kein echter Browser-Neustart | offen |
| 09 | wiederholtes Öffnen/Speichern bestätigt Entwurf nicht | **Harness-grün mit UI-Risiko** | Domain bewahrt `Entwurf`; Hauptselect hat keine Entwurf-Option | offen |
| 10 | explizit genau ein Übergang DRAFT → CONFIRMED | **Harness-grün** | Statusoperation und Idempotenz geprüft; aktueller Zielwert heißt jedoch vermischt `Auftragsbestätigung` | offen |
| 11 | Auftragsbestätigung korrektes Dokument, kein Status | **Fehlt / widerspricht** | PDF/HTML existiert, `Auftragsbestätigung` ist zugleich `workflowStatus` | rot |
| 12 | bestätigter Auftrag bleibt nach Reload/Restart bestätigt | **Harness-grün** | Domain-/Recovery-Szenario grün; kein kompletter Browser-Restart | offen |
| 13 | bestätigten Auftrag duplizieren: gleicher Kunde, neue Order, Original unverändert | **Harness-grün** | Domain-Duplikations- und Idempotenztests grün; kein UI-E2E | offen |
| 14 | Entwurf duplizieren ohne Invoice/Payment/History | **Harness-grün** | Core-Denylist und Duplikation geprüft; kein vollständiger UI-/Persistenz-E2E | offen |
| 15 | mindestens drei Aufträge je Kunde konfliktfrei | **Teilweise / nicht verifiziert** | Arraymodell unterstützt mehrere Aufträge; keine FK-/Integritätsprüfung oder E2E | offen |
| 16 | Fulfillment unabhängig vom Auftrags-Lifecycle | **Fehlt / widerspricht** | Fulfillmentstufen sind Teil desselben `workflowStatus` | rot |
| 17 | Abholbereit setzt nicht automatisch bezahlt | **Teilweise / nicht verifiziert** | allgemeiner Domain-Übergang ändert Paymentflag nicht; keine getrennten Entitäten, Hausbesuch koppelt Zustände | offen |
| 18 | Handover finalisiert Rechnung nicht still | **Teilweise / unsicher** | kein Invoice-Finalisierungsmodell; Hausbesuchsabschluss koppelt Handover und `Bezahlt` | offen |
| 19 | Rechnung aus Auftrag startet als DRAFT | **Fehlt / widerspricht** | `invoiceIdentity`/Nummer wird beim Speichern erzeugt; kein Invoice-Status DRAFT | rot |
| 20 | Rechnung genau einmal finalisieren | **Fehlt** | kein expliziter Finalisierungsbefehl/-status | rot |
| 21 | Doppel-Finalisierung bleibt eine Rechnung/eine Nummer | **Harness-grün nur für Identität** | `ensureInvoiceIdentity` ist idempotent; eine echte Finalisierung existiert nicht | offen |
| 22 | Adressänderung verändert finale Rechnung nicht | **Fehlt / widerspricht** | Ausgabe verwendet veränderliches `invoiceJson` und aktuelle Auftrags-/Kundendaten | rot |
| 23 | aktuelle Preisänderung verändert historische Summen nicht | **Teilweise / nicht verifiziert** | alte Werte liegen meist im Auftrag; keine immutable OrderRevision/finale InvoiceLine und kein E2E | offen |
| 24 | Teilzahlung erzeugt PARTIALLY_PAID | **Fehlt** | keine Payment-Transaktion; nur editierbares Status-/Betragsfeld | rot |
| 25 | Restzahlung erzeugt PAID | **Teilweise / fachlich unzureichend** | `Bezahlt`-Flag kann gesetzt werden, aber keine Restzahlungsbuchung/Invoice-Zuordnung | offen |
| 26 | Zahlungszustand über Reload/Restart stabil | **Teilweise / Harness-Flag** | gespeichertes Flag kann fortbestehen; keine Payment-Entität und kein echter Restart-E2E | offen |
| 27 | kontrollierte Rechnungskorrektur mit erhaltener Originalrelation | **Fehlt** | kein Correction-/Credit-Note-Modell | rot |
| 28 | wiederholter Save erzeugt keine doppelte Business-Entität | **Harness-grün** | Order-Operationen/idempotente IDs geschützt; kein universeller API-/Entity-Vertrag | offen |
| 29 | keine Order ohne Kunde, keine Payment ohne Invoice | **Fehlt / widerspricht** | keine FKs; Auftrag kann ohne kanonischen Kunden existieren; Payment-Entität fehlt | rot |
| 30 | produktionsnahe Originaldaten nach Migration vollständig | **Teilweise / nicht verifiziert** | statischer Importvalidator und Recovery grün; aktueller Live-Bestand/semantische Reconciliation fehlen | offen |

### E2E-Zusammenfassung

- **0/30** vollständig nach Zieldefinition bestanden
- **8/30** mit relevanter Teilinvariante im Harness geschützt: 08, 09, 10, 12, 13, 14, 21, 28
- **11/30** teilweise vorhanden oder nicht Ende-zu-Ende verifiziert: 01, 02, 03, 05, 15, 17, 18, 23, 25, 26, 30
- **11/30** fehlend oder dem Zielmodell widersprechend: 04, 06, 07, 11, 16, 19, 20, 22, 24, 27, 29

Zusätzlich sind E2E-01 bis E2E-29 als **Domain-Vertragsszenarien** im isolierten Core automatisiert grün. Sie zählen hier nicht als vollständige Ziel-E2Es, weil Browser-UI, reale Persistenz, App-Neustart, Provider und Ausgabekanäle noch nicht beteiligt sind. E2E-30 bleibt bis zu einem unveränderten Live-Snapshot ausdrücklich ungeprüft.

## 8. Daten- und Migrationsstatus

Der Repository-Importbestand ist statisch abgestimmt: 199 Kontakte, 307 Rechnungs-PDFs, 636 Positionen, 323 Aufträge und 67.908,96 EUR Bruttosumme; der Validator meldet keine Summenanomalie. Diese Aussage beweist weder die Richtigkeit der automatischen Kundencluster noch die Vollständigkeit einer laufenden Browser-/OneDrive-Instanz.

Aktuell fehlen:

- Snapshot und Hash des tatsächlichen produktionsnahen IndexedDB-/localStorage-/OneDrive-Bestands,
- Liste mehrfach bzw. automatisch fusionierter Kunden,
- Referenzprüfung Order → Customer und Invoice → Customer,
- Prüfung doppelter Geschäftsnummern über aktive Daten, Papierkorb und Konfliktsnapshots,
- Vorher-/Nachher-Bericht pro Domainobjekt,
- getestete Rückmigration/Rollback des neuen Core-Schemas.

Eine Migration in eine neue Core-Persistenz darf deshalb erst nach P0-Absicherung und dry-run Reconciliation aktiviert werden.

## 9. Offene fachliche Entscheidungen

Vor produktiver Aktivierung des kanonischen Referenzkerns müssen folgende Regeln verbindlich bestätigt und versioniert werden:

1. Nummernformat, Startwert, Reservierung und Wiederverwendung für Kunde, Auftrag, KVA, Rechnung und Korrektur.
2. Identitätsmerkmale und Review-Prozess für Kundendubletten; automatische Fusion muss ausgeschlossen sein.
3. SimplyBook als führendes oder nur integriertes Terminsystem, inklusive lokaler Historie und Zeitzonenregel.
4. genaue Order-Lifecycle- und Fulfillment-Übergänge je Auftragsart.
5. Zeitpunkt und Berechtigung der Rechnungsfinalisierung, Steuer-/Rundungsregeln und Korrekturverfahren.
6. Zuordnung von Teil-/Rest-/Rückzahlungen sowie Regeln für Barzahlung, Überweisung und Zahlungsplan.
7. Welche Kundenänderungen nur den Stamm und welche zukünftige, aber niemals historische Dokumente verändern dürfen.
8. Aufbewahrungs-, Lösch-, Papierkorb-, Audit- und Datenschutzfristen.

## 10. Empfohlene Arbeitsreihenfolge

### Phase 0 – Datensicherheit

1. die geschlossenen P0-Pfade mit Browser-E2E und einem unveränderten Live-Snapshot verifizieren; historische Fusionen/Altbelege in eine Review-Queue stellen.
2. vollständigen unveränderlichen Live-Export samt Prüfsummen erzeugen.
3. Integritätsreport zu Identitäten, Nummern, Referenzen, Papierkorb und OneDrive-Konflikten erstellen.

### Phase 1 – Referenzverträge fachlich freigeben

1. vorhandenes kanonisches Domainmodell und Beziehungsschema fachlich freigeben und versionieren.
2. vorhandene Statusautomaten und Befehle/Ereignisse gegen die Geschäftsregeln bestätigen.
3. technische IDs, Geschäftsnummern, Money/Tax und Auditvertrag für den Produktivbetrieb festschreiben.
4. Migrationsmapping samt Review-Queue und Rollback ergänzen und freigeben.

### Phase 2 – Referenzkern produktionsfähig anbinden

1. persistenten Adapter für das geprüfte Schema mit atomarem Schreiben und Restore-Verifikation implementieren.
2. Customer und Appointment zunächst im Shadow-/Dry-run-Verfahren abgleichen.
3. Order, Refraction, Items und Fulfillment verlustfrei projizieren und migrieren.
4. Document, Invoice, InvoiceLine, Payment und Correction an produktive Ausgabe- und Speicherpfade anbinden.

### Phase 3 – Adapter und UI

1. bestehende Browser-, SimplyBook-, OneDrive-, PDF-, Mail- und Android-Pfade auf den Core projizieren.
2. Schattenlogik entfernen, sobald äquivalente Regressionstests bestehen.
3. jede UI-Ansicht ausschließlich aus denselben kanonischen Projektionen speisen.

### Phase 4 – Acceptance Gate

1. E2E-01 bis E2E-30 als echte Browser-/Persistenz-/Restart-Tests implementieren.
2. Datenbankkonsistenz, UI-Konsistenz und PDF-/Kommunikationsausgabe unabhängig prüfen.
3. Produktionsdaten dry-run migrieren und vollständig abstimmen.
4. erst bei 30/30 grün und ohne offene P0/P1 den Core-Meilenstein freigeben.

## 11. Nächster prüfbarer Gate

Der nächste sinnvolle Gate ist **nicht** „weitere UI-Funktion sichtbar“, sondern:

- P0-01 und P0-02 geschlossen,
- unveränderlicher Live-Daten-Snapshot vorhanden,
- Domainmodell und getrennte Statusmaschinen freigegeben,
- technische IDs/Geschäftsnummern eindeutig spezifiziert,
- Migration kann als dry-run einen reproduzierbaren Integritätsbericht erzeugen,
- bestehende 31 + 19 + 13 + 11 + 17 Harness-Prüfungen sowie 96 Core-Vertragstests bleiben grün,
- Core zunächst nur hinter einem Adapter/Feature-Flag integrieren; keine Ablösung der Live-Persistenz ohne Snapshot, Reconciliation und Rollback.

Bis dahin bleibt Version 3.10.47 eine geschützte Übergangsbasis, nicht der abgeschlossene SehVia Core.
