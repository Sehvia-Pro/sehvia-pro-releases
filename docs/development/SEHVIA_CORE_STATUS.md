# SehVia Core – aktueller Umsetzungs- und Gate-Status

**Stand:** 2026-08-22

**Geschützte Ausgangsbasis:** Commit `4911e04` (`feat: add dormant transactional SehVia core`)

**Core-Fingerprint:** `BE91C91AA9714EB1461174C20CE3D579808D4189B8F0FD7858EA4A1DB56EEC0C`

**Phase-2-Detailbericht:** [PHASE2_SAFE_INTEGRATION.md](./PHASE2_SAFE_INTEGRATION.md)

**Domain-Audit:** [SEHVIA_DOMAIN_AUDIT.md](./SEHVIA_DOMAIN_AUDIT.md)

## 1. Gate-Entscheidung

Der SehVia Core ist **nicht mehr nur dormant**. Die Browser-App lädt den unveränderten Core zusammen mit einem read-only Adapter und einer Browserintegration. Der Core prüft den aktuellen Legacy-Bestand im Shadow Mode und kann für eine exakt geprüfte Datengeneration eine kanonische Leseansicht freigeben.

Ein vollständiger produktiver Cutover ist **nicht freigegeben**:

- Die bestehende SehVia-App bleibt alleiniger Writer für Aufträge, Kunden, Entwürfe, Rechnungsfelder, IndexedDB und OneDrive.
- `coreWrites` ist hard-disabled. Der Adapter enthält keinen produktiven Core-Schreibbefehl und weist jeden Aktivierungsversuch zurück.
- Core-Lesen wird nur bei stabilem Vorher-/Nachher-Quelldigest, verifiziertem unveränderlichem Initialbackup beziehungsweise verifiziertem flüchtigem Folgecheckpoint, valider Core-Projektion, grüner Reconciliation, null Blockern und drei passenden Aktivierungsdigests freigegeben.
- Der eingebettete reale Papierkram-Fixture bleibt wegen 923 Einzelblockern in sechs Kategorien erwartungsgemäß `REVIEW_REQUIRED`; für diesen Bestand findet keine Core-Leseaktivierung statt.
- Es wurden keine Bestandsdaten gelöscht, zusammengeführt, umnummeriert oder in ein neues Core-Schema geschrieben.

„Integriert“ bedeutet in diesem Stand daher: **digestgebundener Shadow-/Read-Authority-Validator neben der bestehenden App**, nicht Ablösung der produktiven Persistenz.

## 2. Aktueller Integrationsstatus

| Bereich | Status | Tatsächliches Verhalten |
|---|---|---|
| Core-Ladung | **integriert** | `sehvia-core.js` wird von der App und dem Offline-Cache geladen |
| Legacy-zu-Core-Adapter | **integriert, read-only** | inventarisiert und projiziert bestehende Daten, ohne Legacy- oder OneDrive-Daten zu verändern |
| Browserintegration | **integriert** | startet nach Storage/App-Runtime, beobachtet fachliche Schreibgrenzen und erneuert nur kleine, zuvor grüne `READ_ACTIVE`-Projektionen automatisch |
| Sicherheitsbackup | **aktiv** | genau ein persistentes, unveränderliches und read-back-verifiziertes Initialbackup; spätere Folgecheckpoints bleiben flüchtig |
| Core-Leseansicht | **gate-gebunden** | `READ_ACTIVE` nur für vollständig grüne Datengenerationen; andernfalls `SHADOW_GREEN`, `REVIEW_REQUIRED` oder `BLOCKED` |
| Core-Schreiben | **deaktiviert** | `coreWrites=false`; kein Cutover- oder Dual-Write-Pfad vorhanden |
| OneDrive | **Legacy bleibt führend** | Adapter liest nur lokale Inventar-/Konflikthinweise; kein eigener Netzwerkzugriff und kein automatischer Merge |
| Auftragsbestätigung | **kanonisch getrennt** | sichtbare Core-Leseansicht heißt `Bestätigt`; Auftragsbestätigung bleibt Dokumentevidenz und wird nicht als finales Dokument erfunden |
| Offline-Version | **aktualisiert** | App-Skripte und Core-Integrationsdateien sind im Cachestand `310.42` enthalten |
| Voll-Cutover | **nicht freigegeben** | historische Status-, Rechnungs-, Dokument- und Zahlungsevidenz muss zuerst reconciled werden |

## 3. Geschützte Schreibgrenze und Backup

Der Adapter darf genau einen persistenten Sicherungspunkt erzeugen: das unveränderliche Initialbackup in der vorhandenen IndexedDB `SehViaHausbesuchDB`, Store `kv`.

- Initialer Schlüssel: `sehviaCorePreIntegrationSnapshotV1`
- Persistenz: genau ein create-once Initialbackup; es wird niemals ersetzt
- Spätere legitime Datengenerationen: nur verifizierte ephemere Reconciliation-Checkpoints im Speicher, ohne Persistenzschreibvorgang
- Draft: im vollständigen Initialbackup enthalten, aber aus Aktivierungsdigest, Core-Projektion und Full-Refresh-Observer ausgeschlossen
- Prüfung: Initialspeicherung nur bei vollständig gelesener Quelle; danach Read-back-, Format-, Inhalts- und Digestprüfung
- Schutz: Ein abweichender Quellstand überschreibt das Initialbackup niemals
- Umfang: Rohquellen und lokale OneDrive-Metadaten; keine Remote-Anmeldung und kein Remote-Schreiben

Die Integration beobachtet fachliche Auftrags-/Kunden-Schreibgrenzen; reine Draft-Autosaves werden bewusst nicht beobachtet. Vor einem beobachteten Legacy-Schreibvorgang wird die Leseprojektion synchron `STALE`. Eine automatische Vollprüfung folgt erst nach einem 1.500-ms-Ruhefenster und nur, wenn die vorherige Projektion grün und `READ_ACTIVE` war, höchstens 250 projizierte Entitäten umfasste und der eingehende Bestand höchstens 100 Aufträge beziehungsweise 250 Kunden enthält. Weitere kleine Writes setzen das Ruhefenster zurück und werden zu einer Prüfung gebündelt.

Große Bestände sowie zuvor `REVIEW_REQUIRED` oder `BLOCKED` bewertete Bestände bleiben nach einer Änderung `STALE` und verlangen eine manuelle Prüfung. Rückgabewerte, Promises und Fehler des Legacy-Writers werden identisch durchgereicht. Auch ein Adapterfehler schließt nur Core-Lesen und blockiert nicht den bestehenden Schreibpfad; `coreWrites` bleibt immer `false`.

## 4. Status- und Dokumentsemantik

Die Projektion trennt erstmals die bisher vermischten Dimensionen, ohne den produktiven Legacy-Datensatz umzuschreiben:

- `Entwurf` wird als Auftrags-Lifecycle `DRAFT` gelesen.
- `Auftragsbestätigung` wird als bestätigter Auftrag gelesen und in der kanonischen Ansicht als `Bestätigt` angezeigt.
- Eine Auftragsbestätigung erzeugt nur Dokumentevidenz `ORDER_CONFIRMATION`; ohne belastbaren Artefaktbeleg wird kein finales Dokument behauptet.
- `Bestellt`, `Fertigung`, `Abholbereit` und `Ausgeliefert` werden getrennt auf Lifecycle und Fulfilment projiziert.
- `Versand` bleibt ohne Handover-Nachweis ein Review-Fall.
- `Storniert` löscht keine frühere Fulfilment-Historie; fehlt diese, wird der Datensatz zur Prüfung gestellt.
- `Bezahlt` wird nicht länger als beweiskräftiger Auftrags-, Rechnungs- oder Fulfilmentstatus interpretiert.
- Rechnungsnummer, Anzahlung, Restbetrag oder Legacy-Zahlungsstatus erzeugen weder eine finale Rechnung noch einen Payment-Ledger-Eintrag.

Die bestehende Schreiblogik behält ihre Legacy-Werte in Phase 2, damit keine Bestandsfunktion gebrochen wird. Die Trennung gilt zunächst für die verifizierte Core-Leseansicht und deren sichtbaren Anzeigenamen.

## 5. Reconciliation des eingebetteten Papierkram-Fixtures

Der vollständige eingebettete Fixture wurde ohne produktive Datenänderung durch den Adapter projiziert:

| Entität / Kennzahl | Ergebnis |
|---|---:|
| Kunden | 199 |
| Aufträge | 323 |
| Fulfilments | 323 |
| Rechnungsprojektionen | 323 |
| Dokumentmarker | 323 |
| belastbare Payment-Transaktionen | 0 |
| Quelldokumente laut Import-Audit | 307 PDFs |
| Quellpositionen laut Import-Audit | 636 |
| abgeglichene Bruttosumme | 67.908,96 EUR |

Der Lauf ist bewusst fail-closed. Er meldet **923 Einzelblocker in sechs Kategorien**. Die Kategorien können denselben Datensatz mehrfach betreffen; 923 ist daher weder die Zahl unterschiedlicher Aufträge noch die Zahl der Kategorien.

| Blockercode | Anzahl | Bedeutung |
|---|---:|---|
| `CANCELLED_FULFILMENT_UNRESOLVED` | 39 | Storno ohne belastbare frühere Fulfilment-Historie |
| `CORE_PROJECTION_REJECTED` | 1 | zusammenfassender Core-Validierungsblocker für die unvollständige Projektion |
| `DUPLICATE_INVOICE_NUMBER` | 18 | Rechnungsnummer nicht eindeutig |
| `INVOICE_FINALIZATION_UNVERIFIED` | 323 | keine unveränderliche Finalisierungs-/Artefaktevidenz |
| `PAYMENT_LEDGER_EVIDENCE_MISSING` | 268 | Zahlungsbehauptung ohne vollständige Transaktionsevidenz |
| `PAYMENT_USED_AS_WORKFLOW_STATUS` | 274 | Legacy-Workflow `Bezahlt` vermischt Auftrag und Zahlung |
| **Summe** | **923** | **Cutover bleibt gesperrt** |

Aus diesen Legacy-Feldern wurden null Payments, null finale Rechnungen, null finale Dokumente und null `CLOSED`-Aufträge erfunden. Der Adapter schreibt in diesem Lauf ausschließlich das verifizierte Backup; Legacy-, Core- und OneDrive-Schreibzähler bleiben null.

## 6. Test- und E2E-Evidenz

| Prüfung | Ergebnis | Aussagegrenze |
|---|---:|---|
| Kanonischer Core-Vertrag | **96/96** | Domaintransaktionen, IDs/FKs, Statusautomaten, Versionen, Dokumente, Invoice, Payment und Restore-Fuzz im isolierten Core |
| Phase-2-Adapter-/Browserintegrations-Harness | **29/29** | genau ein persistentes Initialbackup, ephemere Folgecheckpoints, Draft-Isolation, begrenzte Rechecks, Digests, Reconciliation, fail-closed Gate, Schreibgrenzen, OneDrive-read-only, Historiennavigation, Produktverdrahtung und Papierkram-Fixture |
| Bestehender Domain-Harness | **31/31**, zuletzt dokumentiert | Legacy-Domainregeln; kein echter Browserlauf |
| Bestehender Integration-Harness | **19/19**, zuletzt dokumentiert | Quell-/VM-Verträge; kein vollständiger App-Neustart |
| Bestehender Szenario-Harness | **13/13**, zuletzt dokumentiert | ausgewählte Legacy-Szenarien |
| P0-Customer-/Migration-Safety | **11/11**, zuletzt dokumentiert | keine schreibende Dublettenauflösung, stabile Rechnungszuordnung |
| Snapshot-Audit | **17/17**, zuletzt dokumentiert | read-only Inventar- und Relationsprüfungen |

Zusätzlich wurde ein isolierter Browser-Smoke auf `127.0.0.1` durchgeführt:

- leerer Bestand erreichte `READ_ACTIVE`;
- Testkunde `Ada Integrationstest` / `K-00201` blieb über Kunde, Auftrag und Historie verknüpft;
- Entwurf und explizite Bestätigung ergaben die sichtbare kanonische Anzeige `Bestätigt`;
- der Übergang zu `Bestellt` blieb nach einer Inhaltsänderung von 0,00 auf 100,00 EUR erhalten;
- Duplikat `10140` → `10141` blieb beim selben Kunden;
- Reload, App-Neustart, IndexedDB-Persistenz und Kundenhistorie waren grün;
- der Rechnungsdialog öffnete korrekt mit `R-00237`, `K-00201` und 100,00 EUR;
- im geprüften Ablauf traten null Console Errors auf.

Die Druckvorschau blockierte den automatisierten Test-Tab. Rechnungsspeicherung, endgültiger Rechnungsdruck, Zahlung, echte OneDrive-Remote-Synchronisation, PDF/Mail und Geräte-/APK-Lauf sind deshalb **nicht** als vollständige Browser-E2E-Evidenz zu zählen. Invoice- und Payment-Regeln sind im Domain-Harness geschützt, aber noch nicht vollständig durch die produktive UI bis zur Persistenz bewiesen.

## 7. Noch offene Cutover-Gates

Vor einer produktiven Core-Schreibaktivierung oder Ablösung des Legacy-Writers bleiben mindestens erforderlich:

1. reproduzierbare Klärung der 923 Papierkram-Einzelblocker ohne erfundene Fakten;
2. persistente technische UUID-/FK-Zuordnung für bestehende Kunden, Aufträge, Rechnungen und Dokumente;
3. unveränderliche Dokument- und Rechnungsartefakte mit Hash, Finalisierung und Korrekturpfad;
4. vollständiger Payment-/Refund-/Reversal-Ledger statt Ableitung aus Status- und Betragsfeldern;
5. transaktionaler Schreibadapter mit Optimistic Locking und getesteter Rückmigration;
6. echte OneDrive-Reconciliation mit unverändertem Snapshot, ETag-/Konfliktprüfung und ohne Last-write-wins-Verlust;
7. kompletter Browser-E2E inklusive Rechnungsabschluss, Druck/PDF, Zahlung, Reload und App-Neustart;
8. fachliche Freigabe der offenen Entscheidungen in [APPROVAL_QUEUE.md](./APPROVAL_QUEUE.md).

Bis diese Gates grün sind, bleibt Phase 2 bewusst asymmetrisch: **Legacy schreibt; Core sichert, vergleicht, validiert und liest nur nach exakter Freigabe.**
