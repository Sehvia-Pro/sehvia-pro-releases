# Bekannte Einschränkungen

- Der Desktop-Starter benötigt Microsoft Edge oder Google Chrome sowie Windows PowerShell. Port 4173 muss auf `127.0.0.1` frei sein; bei einer Belegung startet keine zweite SehVia-Kopie auf einem anderen Port.
- Das Windows-Paket enthält keinen SehVia-Installer und keine SehVia-EXE. Antivirenwarnungen für ZIP- oder HTML-Dateien können trotzdem nicht ausgeschlossen werden.
- Der frühere C#-Starter und ältere Direktstarts können andere Browser-Speicherbereiche nutzen. Der neue lokale Start übernimmt deren Daten nicht automatisch. Vor dem Wechsel ein vollständiges JSON-Backup prüfen.
- Ein echter Neustart eines fremden Windows-Rechners und ein physischer Drucktest können im automatisierten Build nicht durchgeführt werden.
- OneDrive-Anmeldung wird aus Datenschutzgründen nicht mit produktiven Zugangsdaten automatisiert getestet.
- Android-Spracheingabe und nativer PDF-Druck verwenden Plattformbrücken, die es unter Windows nicht gibt. Windows nutzt die entsprechenden Browserfunktionen.
