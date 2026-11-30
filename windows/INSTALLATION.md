# SehVia PRO für Windows starten

## Voraussetzungen

- Windows 10 oder 11 mit Microsoft Edge oder Google Chrome
- Ein eigener Ordner für das vollständig entpackte ZIP
- Internetzugang für Onlinefunktionen wie SimplyBook und OneDrive

## Desktop-App ohne SehVia-EXE

1. SehVia-Windows-Portable-ZIP vollständig entpacken.
2. Im Ordner `SehVia` **SehVia PRO starten.vbs** doppelklicken.
3. Der Starter startet einen lokalen Server ausschließlich auf `http://127.0.0.1:4173` und öffnet Edge oder Chrome als App-Fenster ohne Adressleiste und Tabs.
4. Beim ersten Start wird die Desktop-Verknüpfung **SehVia PRO** mit dem SehVia-PRO-Icon angelegt. Spätere Starts über diese Verknüpfung öffnen dasselbe Browserprofil und dieselbe lokale Adresse.

Wird Port 4173 von einem anderen Dienst oder einer zweiten SehVia-Kopie verwendet, meldet der Starter den Konflikt und wechselt nicht auf einen anderen Port; so bleibt der Browser-Speicherort eindeutig.

Das Paket enthält keinen SehVia-Installer und keine SehVia-EXE. Es startet die auf Windows vorhandenen Programme PowerShell und Edge beziehungsweise Chrome. Eine Warnungsfreiheit bei jeder Antivirensoftware lässt sich nicht garantieren.

## Bestehende Daten übernehmen

Die neue Adresse `http://127.0.0.1:4173` kann einen anderen Browser-Speicher als ein früherer Direktstart verwenden. Auch der frühere C#-Starter verwendete ein getrenntes Profil unter `%LOCALAPPDATA%/SehVia/BrowserProfile`. Vor dem Wechsel im alten Programm eine vollständige SehVia-JSON-Sicherung erstellen, beim ersten Start über den neuen Starter wiederherstellen und den Datenbestand prüfen. Erst nach der Stichprobe OneDrive verbinden. Für spätere Updates denselben Browser und denselben Starter verwenden.

## Plattformhinweise

- Android verwendet die integrierte WebView sowie den nativen PDF- und Sprachdienst.
- Windows verwendet Browserfunktionen über den lokalen Server. Der Server bleibt im Hintergrund erreichbar, bis Windows beendet oder der Prozess geschlossen wird.
