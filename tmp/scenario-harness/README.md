# SehVia-Szenarioharness

Der Harness liest den aktuellen Produktstand direkt aus
`browser_test_merge_31042/sehvia-domain.js` und `sehvia-app.js`. Produktdateien
werden weder kopiert noch verändert.

Ausführung aus dem Repository-Stamm:

```powershell
node tmp/scenario-harness/sehvia-scenarios.integration.js
```

Abdeckung:

- A: Bestandsauftrag speichern und neu laden
- B: Altauftrag in einem späteren Status bearbeiten
- C: Auftrag für denselben Kunden duplizieren
- D: Kostenvoranschlag namentlich freigeben
- E: Inhalt ohne Status-/Identitätsmutation bearbeiten
- F: Reload und konfliktfreier bzw. regressiver Cloud-Merge
- G: idempotenter Doppelklick für Status und Duplikat
- R: persistenter Auftrag über drei vollständig getrennte App-VM-Starts
- S1: Kontaktlinsen-Spezialübergang
- S2: Hausbesuch-Spezialübergang inklusive Zahlung
- S3: tatsächliche App-Papierkorb-Funktionen (verschieben/filtern/wiederherstellen)
- S4: tatsächliche App-OneDrive-Konfliktsnapshots
- S5: Quellverdrahtung der spezialisierten Integrationspfade

`load-sehvia-app-internals.js` instrumentiert `sehvia-app.js` ausschließlich im
Arbeitsspeicher einer Node-VM. Die normale UI-Initialisierung wird dort nicht
ausgeführt; die geprüften Funktionen selbst stammen unverändert aus der
Produktdatei.

Der Lauf gibt nach jedem `PASS` eine Zeile `EVIDENZ <Szenario>` mit den konkret
beobachteten IDs, Statuswerten, Audit-Zahlen oder Konfliktcodes aus. Der
abschließende JSON-Block enthält außerdem absolute Quellpfade, Dateigrößen,
Änderungszeitpunkte und SHA-256-Prüfsummen von `index.html`,
`sehvia-domain.js` und `sehvia-app.js`. Damit ist nachvollziehbar, gegen welchen
Workspace-Stand der Lauf erfolgte.
