# SehVia Phase-2-Adapter-Integrationstests

Diese Suite prueft den read-only Shadow-/Migrationsadapter
`browser_test_merge_31042/sehvia-core-adapter.js` und den Browser-Bootstrap
`sehvia-core-integration.js` gegen den kanonischen `sehvia-core.js`. Sie
prueft ausserdem die produktive Script-Reihenfolge, den Offline-Cache und die
rein darstellungsseitige Umbenennung von Auftragsbestaetigung zu Bestaetigt. Sie
schreibt ausschliesslich in injizierte In-Memory-Stores und fuehrt weder
OneDrive- noch sonstige Netzwerkzugriffe aus. Die Browserintegration laeuft
in einer isolierten VM mit kontrollierten Legacy-Schreibgrenzen.

## Ausfuehren

```powershell
& "C:\Users\konta\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe" .\tmp\phase2-tests\sehvia-core-adapter.integration.test.js
```

Jeder einzelne Test besitzt zusaetzlich ein internes 20-Sekunden-Limit. Der
Lead-Lauf setzt fuer die gesamte Suite ein hartes externes Zeitlimit.

## Verbindlicher Adaptervertrag

Das UMD-/CommonJS-Modul exportiert unter anderem `createAdapter(options)`,
`projectLegacySnapshot(raw, options)`, `classifyLegacyStatus(value)`,
`stableStringify(value)` und `digestValue(value)`. Ein Adapter stellt
`collectRawSnapshot`, `ensureImmutableBackup`, `runShadow`,
`evaluateActivationGate`, `requestReadActivation`, `getState`,
`getFeatureFlags` und `setFeatureFlags` bereit.

Der initiale Backup-Key `sehviaCorePreIntegrationSnapshotV1` ist create-once.
Ein direkter Sicherungsversuch mit abweichendem Quellstand wird mit
`BACKUP_SOURCE_MISMATCH` blockiert. Ein regulaerer spaeterer Shadow-Lauf
verifiziert und bewahrt das Initialbackup bytegleich. Fuer den aktuellen
Quellstand wird nur ein ephemerer Checkpoint im Arbeitsspeicher gebildet; es
entstehen weder Generationseintraege noch weitere persistente Backup-Keys.
Der Aktivierungsdigest schliesst fluechtige Draft-Aenderungen aus, waehrend
das vollstaendige Initialbackup den anfangs gesicherten Draft einschliesst.
Produktive Core-Schreibwege sind in Phase 2 hard-disabled; selbst eine
korrekt freigegebene Aktivierung schaltet nur den In-Memory-Modus
`core-read-shadow` frei.

## Abdeckung

- unveraenderliches, defensiv geklontes Raw-Backup mit Digest/Read-back;
- exakt ein persistenter Initialbackup-Key, ephemere Folge-Checkpoints und
  fail-closed Manipulationserkennung ohne Digest-/Generationseintraege;
- Draft-only-Aenderungen ohne Aktivierungsdigest-, Backup-, Shadowrun- oder
  Status-Churn;
- fail-closed Abbruch ohne Backup-Schreibversuch bei unvollstaendig gelesenen
  Bestandsquellen;
- deterministische Projection-/Reconciliation-Counts, IDs und Beziehungen;
- generationsstabile synthetische IDs fuer unveraenderte Rohdatensaetze;
- Customer-Zuordnung bei Duplikaten und mehreren Auftraegen;
- stabile Lifecycle-/Fulfilment-Abbildung ueber einen neuen Adapter/Reload;
- Storno mit bewahrtem vorherigem Fulfilment beziehungsweise fail-closed
  Review ohne belastbare Statushistorie;
- explizite Legacy-Dokumente sowie deterministische Dokumentmarker mit
  unveraenderten IDs und Order-Links;
- explizite Invoice-/Payment-Relation ohne Zahlungserfindung aus
  Deposit-, Balance- oder Statusfeldern;
- keine abgeleitete Rechnungsfinalitaet ohne finales Invoice-Dokument und
  keine Payment-Entitaet ohne vollstaendige Transaktionsevidenz;
- fail-closed Feature-Gate mit exakten Source-/Projection-/Backup-Digests;
- null Legacy-, Core- und OneDrive-Schreibzugriffe im Shadow-Modus;
- lokale OneDrive-Inventur, Credential-Redaktion und sichtbare
  Cache-/ETag-Konflikte ohne Netzwerk oder automatischen Merge;
- navigierbare Historie von Customer ueber Appointment, Refraction, Order,
  Document und Fulfilment bis Invoice und Payment;
- Browser-Bootstrap bis `READ_ACTIVE`, getrennte Auftragsbestaetigungs-Evidenz,
  synchrone `STALE`-Invalidierung und unveraenderte Legacy-Rueckgabewerte;
- genau ein koaleszierter asynchroner Rebuild fuer kleine gruene
  Order-Aenderungen sowie manueller Refresh ohne Vollrun-Sturm fuer grosse
  oder zuvor pruefpflichtige Bestaende;
- fail-open Legacy-Schreibpfad bei Adapterfehlern bei gleichzeitig
  fail-closed Core-Lesen und ohne persistente Legacy-/OneDrive-/Core-Writes;
- kompletter eingebetteter Papierkram-Fixture mit festen Review-Kategorien,
  null erfundenen Payments/finalen Rechnungen und null Legacy-/OneDrive-Writes.

Die Suite ist kein Cutover-Nachweis. Reale IndexedDB-/localStorage-/OneDrive-
Snapshots, Browser-Restart, UI, Provider, PDF/Mail und E2E-30 bleiben separate
Acceptance-Gates.
