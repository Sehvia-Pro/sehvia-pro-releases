# Sicherer SehVia-Datenumzug

Papierkram-Bestandsdaten sind aus Datenschutzgründen nicht im Installationspaket enthalten. Sie werden in **Aufträge und Entwürfe** ausschließlich nach Klick auf **Papierkram-Datei importieren** aus einer bewusst ausgewählten JSON- oder SehVia-Papierkram-JS-Datei übernommen. Vor dem Schreiben prüft SehVia die Kundenidentitäten und verlangt eine Bestätigung.

Produktive Daten gehören nicht zum Installationspaket. Der Umzug erfolgt ausschließlich über die in SehVia vorhandene Sicherungs- und Wiederherstellungsfunktion.

1. Auf dem bisherigen Rechner SehVia öffnen und eine vollständige JSON-Sicherung exportieren.
2. Sicherungsdatei an einem geschützten Ort ablegen und eine unveränderte Sicherheitskopie behalten.
3. Das neue SehVia-Paket vollständig entpacken und `Desktop-Windows/SehVia PRO starten.vbs` doppelklicken. Der Browser verwendet unter `http://127.0.0.1:4173` denselben lokalen Speicherbereich wie bei den bisherigen Paketen mit diesem Startport.
4. In der Auftragsübersicht `Sicherung importieren` wählen.
5. Vorschau und Bestätigung sorgfältig prüfen. Einen Import bei unerwarteten Nummern, Datensatzanzahlen oder Zuordnungen abbrechen.
6. Nach der Wiederherstellung Kunden, Aufträge, Rechnungen, Dokumente, Statuswerte und Zahlungen stichprobenartig kontrollieren.
7. Erst danach OneDrive auf dem neuen Rechner neu anmelden und mit demselben Verschlüsselungspasswort verbinden.

Wichtig:

- Beim Import dürfen IDs und Kunden-, Auftrags- oder Rechnungsnummern nicht neu vergeben werden.
- Alt- und Neurechner nicht gleichzeitig unkontrolliert synchronisieren.
- SimplyBook- und OneDrive-Zugangsdaten werden nicht durch das Installationspaket bereitgestellt und müssen neu eingerichtet werden.
- Die Sicherungsdatei kann personenbezogene und gesundheitliche Daten enthalten und muss entsprechend geschützt übertragen und aufbewahrt werden.
