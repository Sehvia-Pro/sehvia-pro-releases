# Read-only Snapshot-Audit-Tests

Ausführen mit dem im Workspace verfügbaren Node.js:

```text
node tmp/snapshot-audit-tests/snapshot-audit.test.js
```

Die Fixtures sind vollständig synthetisch. Geprüft werden ein sauberer
Recovery-Export, die realen lokalen/Legacy-/IDB-Backup-Unterpfade, doppelte
und innerhalb eines Datensatzes widersprüchliche IDs/Nummern, verwaiste oder
fehlende Kundenreferenzen, unlesbare sowie falsch verknüpfte Rechnungsdaten,
Legacy-Kundennummern in früheren ID-Feldern, reservierte
Papierkorb-/Tombstone-IDs und erhaltene OneDrive-Konfliktkopien. Zusätzlich
prüft die Suite Byte-SHA-256, deterministische Ausgabe, Parser-Redaction und
den Schutz gegen Überschreiben der Quelldatei.

Das Auditwerkzeug besitzt keine Reparatur-, Merge- oder Schreibfunktion für
die eingelesene Quelle. `--output` darf nur auf eine andere Datei zeigen.
