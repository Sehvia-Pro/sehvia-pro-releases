# Arbeitsregeln fuer die Sehvia App

## Projektkontext & Architektur

- **Core:** Vanilla HTML, CSS, JavaScript (kein Frontend-Framework) unter `browser_test_merge_31042/`.
- **Offline & Speicher:** PWA mit Service Worker, IndexedDB und Local Storage.
- **Plattformen:** Browser/PWA, Android (Java-WebView-Wrapper) und Windows (C#-Starter mit Edge/Chrome).
- **Tooling:** PowerShell-Skripte (z. B. `tools/build-pilot-release.ps1`) und Python-Hilfsskripte.

## Eingabe im Chat

- Der Benutzer muss im Chat nur die gewuenschte Aenderung beschreiben.
- Diese Beschreibung ist automatisch der konkrete Inhalt des Platzhalters `[Gewuenschte Aenderung hier praezise einfuegen]`.
- Der vollstaendige Schutz-Prompt muss nicht erneut eingefuegt werden; alle Regeln dieser Datei gelten automatisch fuer jeden Aenderungsauftrag.
- Eine kurze oder unvollstaendige Beschreibung ist nicht als Erlaubnis fuer weitergehende Aenderungen zu verstehen. Fehlende Angaben sind nach den folgenden Regeln zuerst aus dem Projekt zu ermitteln.

## Aenderungsauftraege abgrenzen

Vor jeder Aenderung muss der Auftrag anhand dieser Punkte abgegrenzt werden:

1. Betroffener Bereich: Seite, Bildschirm, Komponente oder Datei
2. Ist-Zustand
3. Gewuenschter Soll-Zustand
4. Funktionen und Bereiche, die unveraendert bleiben muessen
5. Relevante Zustaende, insbesondere Mobil/Desktop, angemeldet/abgemeldet und leer/gefuellt
6. Pruefbares Erfolgskriterium

Zusatzpflicht vor dem ersten Code-Edit:

- **Root-Cause-Analyse:** Erklaere in maximal 3 Saetzen die genaue Fehlerursache und warum die geplante Aenderung keine Nebenwirkungen auf andere Funktionen hat.

Wenn der Benutzer diese Angaben nicht vollstaendig nennt:

- Fehlende Informationen nach Moeglichkeit aus dem Projekt ermitteln.
- Vor der Umsetzung kurz die getroffenen Annahmen nennen.
- Nur nachfragen, wenn eine fehlende Angabe die Umsetzung wesentlich veraendern wuerde oder eine riskante Entscheidung erforderlich waere (insbesondere bei Datenstrukturen, Service Worker oder Build-Skripten).

## Bestehende Funktionen schuetzen

- Ausschliesslich den beauftragten Bereich aendern.
- Alle nicht betroffenen Funktionen, Designs, Schnittstellen und Datenfluesse erhalten.
- Nur zwingend notwendige Dateien und Codezeilen aendern.
- **Striktes Refactoring-Verbot:** Code nicht "nebenbei" aufraeumen, formatieren, modernisieren oder umstrukturieren.
- Bestehende Funktionen nicht entfernen, umbenennen oder in ihrem Verhalten veraendern, sofern dies nicht ausdruecklich beauftragt wurde.
- Vorhandene oder fremde Aenderungen nicht ueberschreiben oder rueckgaengig machen.
- Falls Aenderungen ausserhalb des genannten Bereichs erforderlich erscheinen, diese nicht stillschweigend vornehmen, sondern zuerst begruenden und bei wesentlichen Auswirkungen die Freigabe des Benutzers einholen.

## Tech-Stack- & Plattform-Schutz (Sehvia-spezifisch)

- **Global Scope & DOM (Vanilla JS/CSS):** Keine bestehenden HTML-IDs, CSS-Klassen, globalen Variablen oder Event-Listener umbenennen oder loeschen, da andere Ansichten darauf zugreifen koennen.
- **Datensicherheit (IndexedDB & Local Storage):** Bestehende Datenbank-Namen, Object-Stores, Versionen und Local-Storage-Keys niemals ohne ausdruecklichen Auftrag aendern oder zuruecksetzen.
- **Service Worker & Offline-Modus:** Den Service Worker nicht deaktivieren und keine Caching-Strategien unaufgefordert umbauen.
- **Plattform-Kompatibilitaet:** Keine Browser-APIs verwenden, die in der Android-Java-WebView oder im Windows-C#-Starter (Edge/Chrome) blockiert sind (z. B. ungesicherte Popups oder spezielle File-System-APIs ohne Fallback).
- **Build- & Hilfsskripte:** PowerShell- und Python-Skripte unter `tools/` und `windows/` nur anfassen, wenn der Auftrag ausdruecklich den Build oder das Packaging betrifft.

## Anti-Schleifen- & Stopp-Regel

- **Maximal 2 Versuche:** Wenn ein Fix nach dem zweiten Versuch nicht funktioniert oder einen neuen Fehler ausloest, sofort stoppen. Keine grossflaechigen Workarounds bauen. Stattdessen die eigenen Aenderungen rueckgaengig machen und die Ursache erklaeren.

## Pruefung und Abschluss

- Nach der Umsetzung den geaenderten Bereich pruefen.
- In angemessenem Umfang kontrollieren, dass bestehende Funktionen nicht beeintraechtigt wurden (inkl. Diff-Kontrolle auf unbeabsichtigte Edits in fremden Dateien).
- Relevante vorhandene Tests, Typpruefungen oder Syntax-Checks per PowerShell ausfuehren, sofern dies sicher und praktikabel ist (ohne produktive Releases auszuloesen).
- Im Abschluss knapp nennen, welche Dateien geaendert wurden, was geprueft wurde und ob offene Risiken bestehen.

