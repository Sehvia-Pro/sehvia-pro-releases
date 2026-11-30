# SehVia Core-Vertragstests

Diese Suite prueft den kanonischen, rein lokalen Domain-/Persistenzkern in
`browser_test_merge_31042/sehvia-core.js`. Sie simuliert bewusst weder UI,
Browser-Neustart noch produktive Migration. Reload/Restart wird auf
Domain-Ebene durch `createStore(previousStore.getState())` geprueft.
Der Test-Harness fuehrt diesen Restore zusaetzlich unmittelbar nach jedem
erfolgreichen `execute(command)` der gesamten Suite aus. Damit faellt jeder
Command sofort auf, der einen nicht erneut ladbaren Zustand hinterlaesst.

## Ausfuehren

```powershell
& "C:\Users\konta\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe" .\tmp\core-tests\sehvia-core.test.js
```

## Verbindlicher Modulvertrag

Das CommonJS-Modul exportiert `createStore(initialState?)`. Ein Store stellt
folgende synchrone Methoden bereit:

- `execute(command)`
- `getState()`
- `getEntity(kind, id)`

Ein Command hat exakt den Envelope
`{ type, commandId, correlationId, actor, expectedVersion, occurredAt, payload }`.
`actor` ist ein Objekt mit `source` und optional `id`. Technische IDs und
Businessnummern werden immer explizit im Payload uebergeben; der Core erzeugt
keine Zufallsidentitaeten.

Ein Erfolg liefert
`{ ok, commandId, type, stateVersion, entity, auditEventIds, data }`.
`entity` enthaelt mindestens `{ kind, id, version }`. Ein bytegleich
wiederholter Command liefert ein deep-equal Resultat und erzeugt weder eine
zweite Entitaet noch einen zweiten Event. Wird dieselbe `commandId` mit einem
anderen Envelope oder Payload wiederverwendet, muss
`IDEMPOTENCY_KEY_REUSED` geworfen werden.

Fehler sind `DomainError`-Instanzen mit `code` und objektartigen `details`.
Jeder Fehler ist atomar: `getState()` bleibt deep-equal zum Zustand vor dem
Command. `getState()` und `getEntity()` liefern defensive Deep-Clones; auch
Command- und Initial-State-Eingaben duerfen nicht mutiert oder spaeter als
veranderliche Referenz gehalten werden.

Der Zustand besitzt Schema 1 und mindestens die plain-object Collections
`customers`, `appointments`, `refractions`, `orders`, `documents`, `invoices`,
`payments`, `refunds`, `paymentLedgers`, `correctionRelations`, `auditEvents`, `idempotency`,
`reservedTechnicalIds` und `reservedBusinessNumbers`. Die in den Tests
verwendeten Entity-Kinds sind die pluralen Collection-Namen.

## Abdeckung

- E2E-01 bis E2E-29 sind jeweils als namentlicher Test enthalten.
- E2E-30 bleibt absichtlich ausserhalb dieser Suite: Originaldatenabgleich
  benoetigt einen unveraenderten produktionsnahen Snapshot und darf nicht mit
  erfundenen Daten als bestanden markiert werden.
- Zusaetzlich: Foreign Keys, Unique/Reservierung, optimistic locking,
  Idempotenz-Key-Reuse, Integer-Money, defensive Snapshots,
  Initial-State-Validierung, append-only Refraktionen/Dokumente,
  atomare Rollbacks sowie unabhaengige Statusdimensionen.
- `INVOICE`- und `INVOICE_CORRECTION`-Dokumente sind fuer die atomaren
  Invoice-Finalisierungscommands reserviert; generische Document-Commands
  duerfen diese Schutzgrenze nicht umgehen.
- Restore prueft unter anderem Korrekturrelationen, Cancellation-Metadaten,
  Payment-Ledger-Projektionen und eindeutige Dokumentrevisionen fail-closed.
- Restore akzeptiert ausschliesslich verlustfrei JSON-kompatible Plain-Object-
  Snapshots: Zyklen, Sonderprototypen, Accessors, Array-Loecher,
  nicht-enumerierbare Zusatzdaten, nicht serialisierbare Primitive sowie
  nicht-endliche oder unsichere Zahlen werden fail-closed abgewiesen.
- Persistierte Termin-, Rechnungs- und Dokumentdaten werden beim Restore
  erneut auf kontrollierte Statuswerte und gueltige Datums-/Zeitwerte geprueft;
  ein legitimer JSON-Roundtrip bleibt unveraendert ladbar.
- Revisionsvorgaenger und Dokument-Supersessionen muessen azyklische,
  reziproke Ketten bilden. Archivierungs-, Payment-, Refund- und
  Versanduebergabe-Fakten muessen beim Restore vollstaendig bleiben.
- Finale Rechnungen werden einschliesslich Positionsbeschreibung,
  Steuer-Snapshots, konsistenter Steuerzusammenfassung und Leistungszeitraum
  fail-closed validiert.
- Persistierte Order-, Revision-, Fulfilment-, Appointment- und Audit-Zeiten
  werden ebenso erneut validiert wie Cancellation-Herkunft, Audit-Actor,
  Audit-Action und die unveraenderliche AuditEvent-Version. Eine stornierte
  Invoice ohne vollstaendige Stornofakten wird nicht importiert.
- Die Restore-Pruefung spiegelt die Command-Pflichtfelder auch fuer Personen,
  Termine, Refraktionen, kommerzielle Revisions-Snapshots, gefrorene
  OrderItems und finale InvoiceLines; leere Pflichtwerte koennen den
  Schreibvertrag nicht ueber einen manipulierten Snapshot umgehen.
- Eine bestaetigte Bestellung darf nach begonnenem Fulfilment nicht ohne
  explizite Fortschrittsmigration auf neue Item-IDs revidiert werden;
  `ORDER_CONFIRMATION` und `COST_ESTIMATE` muessen ausserdem auf die jeweils
  fachlich zulaessige Order und deren eigene Revision verweisen.
- Order-Provenienz ist command-gesteuert: `source_appointment_id` und
  `duplicated_from_order_id` duerfen nicht ueber generisches `CREATE_ORDER`
  eingeschleust werden; nur die dedizierten Commands setzen diese Relationen.

Die Suite enthaelt keine Aliassuche und keine Anpassungslogik fuer fehlerhaften
Produktcode. Sie testet die mit dem Core-Agenten abgestimmten Command-Namen und
Payloads direkt.

## Bewusste P1-Grenzen

Diese Domain-Suite ist kein Freigabenachweis fuer Browser-/UI-Navigation,
IndexedDB- oder OneDrive-Persistenz, SimplyBook, PDF-Rendering und -Schaerfe,
Mailzustellung, Bondruck, Android/APK oder einen echten Prozessneustart. Diese
Adapter muessen spaeter gegen denselben Core separat integriert und Ende zu
Ende geprueft werden. Insbesondere gilt ein Domain-Gruen nicht als bestandene
E2E-30-Produktionsdatenmigration.
