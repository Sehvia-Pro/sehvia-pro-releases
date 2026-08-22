# Phase 2 – Safe Integration

**Stand:** 2026-08-22

**Ziel:** Bestehende SehVia-App und Bestandsdaten sicher gegen den geprüften Domain-Core spiegeln, ohne den produktiven Writer auszutauschen.

**Nicht-Ziel dieses Meilensteins:** automatische Migration unvollständiger historischer Fakten oder produktive Core-Schreibaktivierung.

## 1. Ergebnis

Der zuvor isolierte Core ist in die Browser-App eingebunden. Die Integration arbeitet als digestgebundener Shadow-/Read-Authority-Validator:

1. Die bestehenden Datenquellen werden vollständig read-only inventarisiert.
2. Der Legacy-Stand wird deterministisch und ausschließlich im Speicher in das kanonische Schema projiziert.
3. Vor der ersten Phase-2-Prüfung wird genau ein persistentes create-once Initialbackup in der vorhandenen IndexedDB angelegt und zurückgelesen; Folgeprüfungen bewahren es unverändert und nutzen nur flüchtige Checkpoints.
4. Die Quelle wird ein zweites Mal gelesen; Vorher- und Nachher-Digest müssen identisch sein.
5. Counts, IDs, Beziehungen, Beträge, Stati und Dokumentevidenz werden reconciled.
6. Der Core validiert die Projektion gegen seine Invarianten.
7. Nur wenn alle Prüfungen grün sind und Source-, Projection- und Backup-Digest exakt passen, wird die kanonische Leseansicht für diese Datengeneration aktiviert.

Der Legacy-Writer bleibt während des gesamten Ablaufs alleinige Schreibinstanz. Es gibt keinen Dual-Write- und keinen Core-Write-Pfad.

## 2. Geladene Komponenten

| Datei | Verantwortung |
|---|---|
| `browser_test_merge_31042/sehvia-core.js` | unveränderter transaktionaler Referenzkern und kanonische Invarianten |
| `browser_test_merge_31042/sehvia-core-adapter.js` | read-only Bestandsinventar, Projektion, Reconciliation, Backup und Aktivierungsgate |
| `browser_test_merge_31042/sehvia-core-integration.js` | Browser-Bootstrap, Schreibgrenzenbeobachtung, Statusanzeige und kanonische Auftragsansicht |
| `browser_test_merge_31042/index.html` | versionierte Produktverdrahtung und explizite Build-Freigabe für das Lese-Gate |
| `browser_test_merge_31042/service-worker.js` | Offline-Cache `sehvia-offline-v310-41` einschließlich aller drei Core-Dateien |

Die Build-Variable `window.SEHVIA_CORE_READ_AUTHORITY_APPROVED=true` erlaubt lediglich, dass ein vollständig grüner Lauf die Leseansicht aktiviert. Sie umgeht keine Datenprüfung und schaltet niemals Core-Schreiben ein.

## 3. Datenfluss und Autorität

| Datenfluss | Erlaubt | Autorität |
|---|:---:|---|
| Legacy-UI → bestehende IndexedDB/localStorage | ja | bestehende App |
| Legacy-UI → bestehender OneDrive-Pfad | ja | bestehende App |
| Adapter → bestehende Fachdatenschlüssel | nein | read-only |
| Adapter → OneDrive-Netzwerk | nein | keine Netzwerkoperation |
| Adapter → Core-Projektion im Speicher | ja | nur Vergleich/Leseansicht |
| Adapter → IndexedDB-Sicherungskey | einmalig | genau ein create-once und read-back-verifiziertes Initialbackup |
| Integration → Core-Fachdaten | nein | `coreWrites=false` |
| UI → kanonische Leseansicht | nur bei grünem Gate | digestgebunden |

Die bestehende OneDrive-Synchronisation wird weder ersetzt noch aufgerufen. Der Adapter inventarisiert ausschließlich lokal vorhandene Konfiguration, Basen, Tombstones und Konflikthinweise, wobei sensible Konfigurationswerte nicht als fachliche Projektion verwendet werden.

## 4. Initialbackup und flüchtige Folgecheckpoints

### Initialbackup

- Datenbank: `SehViaHausbesuchDB`
- Store: `kv`
- Schlüssel: `sehviaCorePreIntegrationSnapshotV1`
- Semantik: genau einmal persistent, create-once und niemals ersetzen
- Inhalt: vollständig gelesener Raw-Snapshot der berücksichtigten Bestandsquellen einschließlich des zu diesem Zeitpunkt vorhandenen Drafts
- Digests: separater Volldigest einschließlich Draft sowie Aktivierungsdigest ohne Draft
- Verifikation: Format, Schlüssel, Integritätsdigest, Volldigest, Aktivierungsdigest und Read-back

Bei einem unvollständigen Quelllesen wird kein Backup geschrieben und die Aktivierung bleibt geschlossen.

### Spätere Datengenerationen

Nach einem legitimen Legacy-Save verändert sich der Source-Digest. Das persistente Initialbackup bleibt unverändert. Für die neue Datengeneration erzeugt der Adapter ausschließlich einen verifizierten ephemeren Reconciliation-Checkpoint im Speicher. Dieser ist über seinen Digest mit dem Initialbackup und der aktuellen Quelle verbunden, wird aber nicht in IndexedDB, localStorage oder OneDrive geschrieben. Es existiert daher genau ein vom Phase-2-Adapter erzeugtes persistentes Backup.

Der Draft ist ein flüchtiger Autosave-Puffer und kein bestätigter fachlicher Datensatz. Er ist im vollständigen Initialbackup geschützt, wird aber aus dem Aktivierungsdigest und der Projektion entfernt. Draft-Schreibvorgänge werden vom Full-Refresh-Observer nicht verfolgt: Sie erzeugen weder `STALE` noch einen Shadow-Lauf oder Digest-Churn.

Der Phase-2-Adapter implementiert selbst keinen Restore-Befehl. Wiederherstellung bleibt Aufgabe der bereits vorhandenen, gesondert geschützten Recovery-Funktion. Ein Backup ist daher Sicherheits- und Nachweisgrundlage, kein automatischer Rückschreibmechanismus.

## 5. Aktivierungsgate

Das Gate verlangt gleichzeitig:

- verifiziertes Initialbackup beziehungsweise verifizierter flüchtiger Folgecheckpoint;
- verwendeter Checkpoint und aktuelle Quelle besitzen denselben Aktivierungsdigest;
- identische t0-/t1-Quelldigests;
- erfolgreiche Core-Validierung der Projektion;
- grüne Reconciliation;
- null Blocker;
- null Legacy-, Core- und OneDrive-Schreibzugriffe im Shadow-Lauf;
- nachgewiesen read-only OneDrive-Grenze;
- `coreWrites=false`;
- explizite Build-Freigabe;
- bei der Aktivierungsanforderung erneut exakt passende Source-, Projection- und Backup-Digests.

| Phase | Bedeutung |
|---|---|
| `WAITING_DEPENDENCIES` | Core, Adapter, Storage oder App-Runtime noch nicht bereit |
| `STALE` | fachliche Legacy-Daten werden gerade oder wurden soeben verändert; alte Projektion darf nicht verwendet werden; große oder zuvor nicht grüne Bestände bleiben bis zur manuellen Prüfung in diesem Zustand |
| `SHADOW_GREEN` | Prüfung ist grün, aber die Build-Freigabe für Core-Lesen fehlt |
| `READ_ACTIVE` | kanonische Leseansicht ist für genau diese geprüfte Datengeneration aktiv |
| `REVIEW_REQUIRED` | Daten sind lesbar, besitzen aber fachliche Blocker; Legacy bleibt sichtbar und führend |
| `BLOCKED` | technische Voraussetzung, Backup oder Adapterlauf ist fehlgeschlagen; Core-Lesen bleibt aus |

Ein produktiver Core-Schreibmodus ist kein Zustand dieser Integration. `setFeatureFlags({coreWrites:true})` wird mit `WRITE_ACTIVATION_FORBIDDEN` abgewiesen.

## 6. Verhalten bei bestehenden Schreibvorgängen

Die Integration beobachtet `writeOrdersSnapshot`, `dbSet('orders', …)` sowie relevante fachliche localStorage-Schlüssel. `dbSet('draft', …)` und der Legacy-Fallback-Draft bleiben ausdrücklich außerhalb des Full-Refresh-Observers.

1. Vor dem Legacy-Write wird die Core-Leseprojektion synchron `STALE`.
2. Der originale Write wird mit unveränderten Argumenten aufgerufen.
3. Rückgabewert, Promise und Fehler bleiben identisch.
4. Nur bei einem zuvor grünen `READ_ACTIVE`-Bestand mit höchstens 250 projizierten Entitäten wird eine automatische Neuprüfung erwogen.
5. Der eingehende Write darf höchstens 100 Aufträge beziehungsweise 250 Kunden umfassen.
6. Nach Abschluss des Writers beginnt ein 1.500-ms-Ruhefenster; jeder weitere zulässige Write setzt es zurück, sodass mehrere Änderungen genau eine gebündelte Vollprüfung auslösen.
7. Große Writes, große Projektionen sowie zuvor `REVIEW_REQUIRED` oder `BLOCKED` bewertete Bestände bleiben `STALE` und sind ausschließlich manuell neu zu prüfen.
8. Die manuelle oder zulässige automatische Prüfung nutzt das unveränderte Initialbackup plus einen ephemeren Folgecheckpoint und durchläuft Projektion, Reconciliation und Gate erneut.

Ein fehlerhafter Shadow-Lauf setzt die Core-Ansicht auf `BLOCKED`, verhindert aber nicht das weitere Arbeiten mit dem bestehenden Legacy-Writer. Damit kann der neue Prüfpfad keine bestehende sichere Speicherfunktion stilllegen. Alle Legacy-Rückgaben bleiben identisch und `coreWrites` bleibt unabhängig vom Ergebnis `false`.

## 7. Kanonische Auftragsanzeige

Die bestehende App schreibt aus Kompatibilitätsgründen weiterhin ihre Legacy-Workflowwerte. Sobald `READ_ACTIVE` gilt, kann die UI jedoch die kanonische Leseansicht verwenden.

Besonders wichtig ist die Trennung von Bestätigung und Dokument:

- Legacy-Wert `Auftragsbestätigung` → Lifecycle `CONFIRMED`
- sichtbarer Anzeigename → `Bestätigt`
- separate Dokumentevidenz → `ORDER_CONFIRMATION`
- ohne belastbaren Artefaktnachweis → Evidenz, aber kein behauptetes `FINAL`-Dokument

Speichern von Inhalten bestätigt keinen Entwurf und verändert keinen Workflowstatus. Im Browser-Smoke blieb `Bestellt` nach einer Preisänderung erhalten. Duplikation erzeugte eine neue Auftragsnummer, behielt aber denselben bestehenden Kundenbezug.

## 8. Papierkram-Reconciliation

Der eingebettete Papierkram-Fixture enthält laut Import-Audit 199 Kunden, 323 erzeugte Aufträge, 307 Quell-PDFs, 636 Positionen und eine abgeglichene Bruttosumme von 67.908,96 EUR.

Die kanonische Projektion behält 199 Kunden und 323 getrennte Aufträge. Sie erzeugt zu jedem importierten Auftrag eine Fulfilment-, Invoice- und Dokumentevidenzprojektion, materialisiert aber keine unbelegte fachliche Finalität.

Der Lauf bleibt mit 923 Einzelblockern in sechs Kategorien fail-closed:

| Kategorie | Anzahl |
|---|---:|
| Storno ohne belastbare Fulfilment-Vorgeschichte | 39 |
| zusammenfassender Core-Projektionsblocker | 1 |
| doppelte Rechnungsnummer | 18 |
| Rechnungsfinalisierung nicht nachgewiesen | 323 |
| Payment-Ledger-Evidenz fehlt | 268 |
| `Bezahlt` als vermischter Workflowstatus | 274 |
| **Summe** | **923** |

Diese Prüfung korrigiert oder löscht nichts. Insbesondere werden nicht automatisch erzeugt:

- Payment-Transaktionen aus `Bezahlt`, Anzahlung oder Restbetrag;
- finale Rechnungen aus einer Rechnungsnummer oder `invoiceJson`;
- finale Dokumente aus einem Dateinamen oder Statusfeld;
- `CLOSED`-Aufträge aus Zahlung oder Auslieferung;
- Kundenfusionen aus Namensähnlichkeit oder gleicher öffentlicher Kundennummer.

## 9. Automatisierte Prüfungen

Der Phase-2-Harness liegt unter `tmp/phase2-tests/` und läuft ausschließlich mit injizierten In-Memory-Stores beziehungsweise einer isolierten Browser-VM. Er führt keine OneDrive- oder sonstigen Netzwerkzugriffe aus.

```powershell
& "C:\Users\konta\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe" .\tmp\phase2-tests\sehvia-core-adapter.integration.test.js
```

Ergebnis am 2026-08-22: **29/29 erfolgreich**.

Abgedeckt sind unter anderem:

- genau ein persistentes create-once Initialbackup und ausschließlich ephemere Folgecheckpoints ohne weiteren Write;
- Draft im Initialbackup, aber außerhalb von Aktivierungsdigest, Projektion und Full-Refresh-Observer;
- unvollständige Quellen und Backupabweichungen fail-closed;
- Counts, IDs, Beziehungen, Beträge, Stati und Dokumentmarker;
- stabile deterministische Shadow-IDs ohne automatische Fusion;
- Statusprojektion über Reload eines neuen Adapters;
- Storno-, Versand-, Invoice- und Payment-Evidenz ohne Faktenerfindung;
- mehrere Aufträge und Duplikat beim selben Kunden;
- vollständige navigierbare synthetische Historie von Customer bis Payment;
- OneDrive als lokale read-only Grenze ohne Netzwerk oder Auto-Merge;
- Browser-Bootstrap, `READ_ACTIVE`, `STALE`, 1.500-ms-Quiet-Window und gebündelter Refresh;
- automatische Rechecks nur für zuvor grüne, kleine `READ_ACTIVE`-Bestände sowie manuelle Gates für große/ungeklärte Bestände;
- return-identische Legacy-Schreibgrenzen und sichere Fehlerisolation bei dauerhaftem `coreWrites=false`;
- kompletter Papierkram-Fixture und seine sechs festen Blockerkategorien;
- Produktverdrahtung, App-Version und Offline-Cache.

Der unveränderte Core-Vertrag bleibt zusätzlich **96/96** grün.

## 10. Isolierter Browser-Smoke

Der Browserlauf nutzte ausschließlich synthetische lokale Testdaten auf `127.0.0.1`; er griff nicht auf den produktiv genutzten Browserbestand zu.

Nachgewiesen wurden:

- App-Bootstrap ohne Console Errors;
- `READ_ACTIVE` bei leerem, vollständig grünem Bestand;
- Kunde `Ada Integrationstest`, Kundennummer `K-00201`;
- Entwurf, explizite Bestätigung und Anzeige `Bestätigt`;
- Übergang zu `Bestellt`;
- statusbewahrender Inhalts-Save von 0,00 auf 100,00 EUR;
- Duplikation von Auftrag `10140` auf `10141` mit demselben Kunden;
- Kundenhistorie mit beiden Aufträgen;
- Reload, App-Neustart und IndexedDB-Persistenz;
- Rechnungsdialog mit `R-00237`, `K-00201` und 100,00 EUR.

Nicht als Browser-E2E bestanden gilt der anschließende Rechnungsabschluss: Die Druckvorschau blockierte den automatisierten Test-Tab, bevor Rechnungsspeicherung und Folgeaktionen abschließend verifiziert werden konnten. Invoice-/Payment-Domainregeln sind im Core-Harness geprüft, ersetzen aber nicht den noch offenen UI-/Persistenznachweis.

## 11. Bewusst offene Grenzen

Phase 2 belegt noch nicht:

- produktive Core-Schreibpersistenz;
- Migration historischer Bestandsdaten in technische UUID/FK-Relationen;
- remote OneDrive-Abgleich mit echten ETags, Konflikten und verschlüsseltem Payload;
- unveränderliche Persistenz der 307 historischen PDF-Binärartefakte;
- rechtssichere Rechnungsfinalisierung, Korrektur und Nummernreservierung;
- vollständige Zahlungs-, Erstattungs- und Stornoledger;
- kompletten produktiven UI-E2E bis Rechnung, Zahlung und Ausgabe;
- Mail-/PDF-Ausgabe oder Android-/APK-Ende-zu-Ende-Lauf.

Diese Punkte bleiben Cutover-Gates. Die aktuelle Integration darf nicht zu einem Voll-Cutover umgedeutet werden.

## 12. Nächster sicherer Schritt

1. Die 923 Papierkram-Einzelblocker als nachvollziehbare Review-Queue exportieren, ohne Legacy-Fakten umzuschreiben.
2. Historische Rechnungsnummern, Original-PDFs, Zahlungsbelege und Storno-Vorgeschichten fachlich freigeben.
3. Technische IDs und FK-Crosswalk zunächst separat und rückrollbar persistieren.
4. Einen transaktionalen Core-Writer hinter einem eigenen, standardmäßig ausgeschalteten Cutover-Gate implementieren.
5. Read-/Write-Vergleich mit unverändertem Snapshot, Reload, App-Neustart und OneDrive-Konfliktfixture wiederholen.
6. Erst nach vollständiger Reconciliation und Regression den Legacy-Writer kontrolliert ablösen.
