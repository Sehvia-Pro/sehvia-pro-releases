# SehVia für Windows installieren

## Voraussetzungen

- Windows 10 oder Windows 11 (64 Bit)
- Microsoft Edge oder Google Chrome
- Schreibzugriff auf das eigene Windows-Benutzerprofil
- Internetzugang nur für Onlinefunktionen wie SimplyBook und OneDrive

## Installationsversion

1. Die Datei `SehVia-Windows-Setup-<Version>.exe` lokal speichern.
2. Das Installationsprogramm starten und die Sicherheitsabfrage von Windows prüfen.
3. Eine vorhandene SehVia-Installation darf direkt aktualisiert werden. Nicht vorher deinstallieren.
4. SehVia wird nur für den angemeldeten Windows-Benutzer installiert.

Programmdateien liegen unter `%LOCALAPPDATA%\Programs\SehVia`. Das getrennte Browserprofil mit den lokalen App-Daten liegt unter `%LOCALAPPDATA%\SehVia\BrowserProfile`.

## Portable Version

Das ZIP vollständig in einen eigenen Ordner entpacken und darin `SehVia.exe` starten. Nicht direkt aus dem ZIP starten. Auch die portable Version verwendet das benutzerbezogene SehVia-Browserprofil und enthält keine Kundendaten.

## Deinstallation

`SehVia deinstallieren.cmd` im Installationsordner entfernt Programmdateien und Verknüpfungen. Lokale Nutzdaten und externe Sicherungen werden bewusst nicht gelöscht. Vor einer endgültigen Datenlöschung muss separat eine aktuelle Sicherung erstellt und geprüft werden.

## Plattformhinweise

- Windows verwendet Edge oder Chrome und dessen Druckdialog.
- Android verwendet die integrierte WebView sowie den nativen PDF- und Sprachdienst.
- Fachlogik und Web-Assets sind in beiden Ausgaben identisch; Druckdialog, Dateiauswahl und Spracheingabe sind plattformbedingt unterschiedlich angebunden.
