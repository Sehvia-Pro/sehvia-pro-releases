# SehVia-Domain-Modul

Das Modul browser_test_merge_31042/sehvia-domain.js ist von DOM und Persistenz
getrennt. Es wird vor der bestehenden App geladen:

    <script src="sehvia-domain.js"></script>
    <script src="sehvia-app.js"></script>

Danach steht dieselbe API im Browser unter window.SehViaDomain und in Node über
require("../../browser_test_merge_31042/sehvia-domain.js") zur Verfügung.

Persistiert wird immer der von normalizeOrder, saveOrderContent,
transitionOrder, duplicateOrder, ensureInvoiceIdentity oder
mergeOrder(...).order zurückgegebene Clone. Die Eingabeobjekte werden nicht
mutiert.

Für eine Statusänderung muss eine pro Benutzeraktion stabile operationId
verwendet werden. Eine normale bewusste Statusauswahl nutzt die Aktion
status-selected. Die Umwandlung eines Kostenvoranschlags nutzt ausschließlich
quote-approved mit approvedBy. Ein Statusrücksprung ist nur als
status-correction mit Akteur und Begründung zulässig.

Unbekannte oder widersprüchliche Legacy-Status werden nicht automatisch
ersetzt. Nach einer fachlichen Prüfung kann ausschließlich
resolveOrderStatus(order, target, context) verwendet werden. target muss ein
exakter kanonischer Status sein; context benötigt operationId, actor und
reason. Ein bereits konsistenter Auftrag wird von diesem Reparaturweg
abgewiesen.

Zwei fachlich begründete Direktübergänge besitzen eigene Aktionen:

- Entwurf, Auftragsbestätigung, Bestellt, Fertigung, Abholbereit oder Versand
  nach Ausgeliefert:
  house-visit-completed
- Entwurf nach Bestellt: contact-order-placed

status-selected darf diese Direktübergänge nicht auslösen.

Technische Identitäten und öffentliche Nummern sind getrennt. Für Kunden gibt
`getCustomerIdentity(order)` deshalb `{ customerId, customerNo }` zurück;
`getCustomerReference(order)` bleibt als kompatibler Primärlink erhalten und
bevorzugt die technische ID. Beim Duplizieren werden beide Dimensionen
unverändert übernommen und niemals ineinander kopiert.

Eine reine Vollzahlung eines bereits ausgelieferten Auftrags wird mit
`transitionOrder(order, 'Bezahlt', ...)` nur über die Aktion
`payment-recorded` (oder den fachlichen Hausbesuchsabschluss) gespeichert. Sie
benötigt operationId und actor und erzeugt ein eigenes Payment-Audit. Auch die
technische `invoiceId` ist über alle aktiven und im Papierkorb liegenden
Datensätze eindeutig.

Tests unter Windows:

    & "C:\Users\konta\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe" .\tmp\domain-tests\sehvia-domain.test.js
