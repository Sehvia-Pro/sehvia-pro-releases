# Arbeitsregeln fuer die Sehvia App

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

Wenn der Benutzer diese Angaben nicht vollstaendig nennt:

- Fehlende Informationen nach Moeglichkeit aus dem Projekt ermitteln.
- Vor der Umsetzung kurz die getroffenen Annahmen nennen.
- Nur nachfragen, wenn eine fehlende Angabe die Umsetzung wesentlich veraendern wuerde oder eine riskante Entscheidung erforderlich waere.

## Bestehende Funktionen schuetzen

- Ausschliesslich den beauftragten Bereich aendern.
- Alle nicht betroffenen Funktionen, Designs, Schnittstellen und Datenfluesse erhalten.
- Nur zwingend notwendige Dateien und Codezeilen aendern.
- Bestehende Funktionen nicht entfernen, umbenennen oder in ihrem Verhalten veraendern, sofern dies nicht ausdruecklich beauftragt wurde.
- Vorhandene oder fremde Aenderungen nicht ueberschreiben oder rueckgaengig machen.
- Falls Aenderungen ausserhalb des genannten Bereichs erforderlich erscheinen, diese nicht stillschweigend vornehmen, sondern zuerst begruenden und bei wesentlichen Auswirkungen die Freigabe des Benutzers einholen.

## Pruefung und Abschluss

- Nach der Umsetzung den geaenderten Bereich pruefen.
- In angemessenem Umfang kontrollieren, dass bestehende Funktionen nicht beeintraechtigt wurden.
- Relevante vorhandene Tests, Typpruefungen oder Builds ausfuehren, sofern dies sicher und praktikabel ist.
- Im Abschluss knapp nennen, welche Dateien geaendert wurden, was geprueft wurde und ob offene Risiken bestehen.
