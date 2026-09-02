# Bekannte Einschränkungen

- Der Windows-Starter benötigt eine vorhandene Installation von Microsoft Edge oder Google Chrome.
- Das Windows-Installationsprogramm ist technisch noch nicht mit einem Windows-Code-Signing-Zertifikat signiert. Die Integrität wird deshalb zusätzlich über SHA-256 dokumentiert.
- Ein echter Neustart eines fremden Windows-Rechners und ein physischer Drucktest können im automatisierten Build nicht durchgeführt werden.
- OneDrive-Anmeldung wird aus Datenschutzgründen nicht mit produktiven Zugangsdaten automatisiert getestet.
- Android-Spracheingabe und nativer PDF-Druck verwenden Plattformbrücken, die es unter Windows nicht gibt. Windows nutzt die entsprechenden Browserfunktionen.
