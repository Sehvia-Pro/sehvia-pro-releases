const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const app = fs.readFileSync('browser_test_merge_31042/sehvia-app.js', 'utf8');
const page = fs.readFileSync('browser_test_merge_31042/index.html', 'utf8');
const coreSource = fs.readFileSync('browser_test_merge_31042/sehvia-invoice-cockpit-core.js', 'utf8');
const sandbox = { module: { exports: {} }, exports: {}, console, crypto: { randomUUID: () => 'fixed-id' } };
vm.runInNewContext(coreSource, sandbox);
const core = sandbox.module.exports;
const domain = require('../../browser_test_merge_31042/sehvia-domain.js');
const { loadSehviaAppInternals } = require('../scenario-harness/load-sehvia-app-internals.js');

test('Rechnungsdruck verwendet einen zentralen gespeicherten Snapshot und den nativen A4-Pfad', () => {
  assert.match(app, /function printStoredInvoiceSnapshot\(invoice,mode='print'\)/);
  assert.match(app, /printInvoiceCockpitSnapshot=function\(record,mode\)\{return printStoredInvoiceSnapshot\(record\?\.invoice,mode\)\}/);
  assert.match(app, /AndroidBridge\.printHtml\(title,documentHtml,'A4_PORTRAIT'\)/);
  assert.match(app, /orderOverviewOverlay \[data-repair-overview\],\[data-invoice-cockpit-action\]/);
  assert.doesNotMatch(app, /#houseVisitSavePrint,#paymentPlanPrint,#printClVisit,#invoicePrint/);
});

test('Ratenformular hat keine fachliche Kundenvalidierung und keine automatische Maskennavigation', () => {
  const latest = page.slice(page.lastIndexOf('openPaymentPlan=function'));
  assert.doesNotMatch(latest.slice(0, latest.indexOf('function paymentPlanDocument')), /validateCustomer|show\('customer'\)/);
  assert.match(latest, /eindeutig zugeordneten Kunden/);
  assert.match(latest, /eindeutig zugeordneten Auftrag/);
});

test('Ratenzahlungsdruck erzeugt ein eigenständiges A4-Dokument ohne App-Steuerelemente', () => {
  const start = page.lastIndexOf('function paymentPlanDocument');
  const end = page.indexOf('let paymentPlanPrintBusy', start);
  const documentBuilder = page.slice(start, end);
  assert.match(documentBuilder, /@page\{size:A4 portrait/);
  assert.match(documentBuilder, /Vollständiger Zahlungsplan/);
  assert.match(documentBuilder, /Überweisungsdaten/);
  assert.match(documentBuilder, /Unterschrift Kundin\/Kunde/);
  assert.match(documentBuilder, /Integritätsnachweis/);
  assert.doesNotMatch(documentBuilder, /<button|<input|Navigationsleiste|overflow:auto/);
  assert.match(page, /printPaymentPlan=function\(plan\).*AndroidBridge\?\.printHtml/s);
});

test('gespeicherte Ratenversion enthält Dokumentidentität und Integritätsnachweis', () => {
  const plan = core.createInstallmentPlanVersion(null, {
    totalPrice: 750, deposit: 50, handoverAmount: 100, monthlyCount: 6,
    deliveryDate: '2026-09-15', dueDay: 15, firstRateMonth: '2026-10',
    orderId: 'order-1', orderNo: 'A-1', customerId: 'customer-1', customerNo: 'K-1',
    customerName: 'Erika Muster', customerAddress: 'Musterweg 1, Leipzig'
  });
  assert.ok(plan.documentId);
  assert.match(plan.documentNo, /^RZV-/);
  assert.match(plan.integrityProof, /^FNV1A32-[0-9A-F]{8}$/);
  assert.equal(plan.schedule.reduce((sum, row) => sum + row.amountCents, 0) + plan.depositCents, plan.totalPriceCents);
});

test('Referenzkunde Jonas Rosendahl K-00202 erreicht trotz identischer Stammdatenspiegel den Rechnungsdruckpfad', () => {
  const order = domain.normalizeOrder({
    id: 'jonas-order-2208', status: 'completed', workflowStatus: 'Auftragsbestätigung',
    data: { fields: { workflowStatus: 'Auftragsbestätigung', customerId: 'jonas-tech-202', customerMasterId: 'jonas-tech-202', customerNo: 'K-00202', firstName: 'Jonas', lastName: 'Rosendahl', totalPrice: '399.00' } }
  });
  const harness = loadSehviaAppInternals({ appPath: 'browser_test_merge_31042/sehvia-app.js', domain, orders: [order] });
  harness.context.localStorage.setItem('sehvia_customer_master_v1', JSON.stringify([
    { id: 'jonas-tech-202', customerNo: 'K-00202', firstName: 'Jonas', lastName: 'Rosendahl' },
    { customerMasterId: 'jonas-tech-202', customerNo: 'K-00202', firstName: 'Jonas', lastName: 'Rosendahl' }
  ]));
  assert.equal(harness.api.invoiceCustomerNumber(order), 'K-00202');
  assert.equal(harness.confirmations.length, 0, 'identische technische Spiegel dürfen keine Konfliktfreigabe verlangen');
  assert.match(app, /if\(!invoiceAdminConfirm\('Die Rechnungssumme weicht vom Auftragsendbetrag ab/);
  assert.match(app, /AndroidBridge\?\.printHtml/);
});

test('Rechnungsdialog verwendet wieder exakt den bewährten 3.10.56-Direktaufruf', () => {
  const reference = fs.readFileSync('tmp/apk-compare-31056/reference/assets/www/sehvia-app.js', 'utf8');
  const referenceHandler = reference.match(/function installDirectInvoicePrint\(\)\{[^\n]+\}/)?.[0] || '';
  assert.match(referenceHandler, /finishInvoice\('print'\)/);
  assert.match(app, /function installDirectInvoicePrint\(\).*finishInvoice\('print'\)/);
  assert.doesNotMatch(app.match(/function installDirectInvoicePrint\(\)\{[^\n]+\}/)?.[0] || '', /button\.onclick\.call/);
  assert.match(app, /const printInvoiceDialogBase=printInvoice;\s*printInvoice=function\(data\)\{return printInvoiceDialogBase\(data\)\}/);
});

test('Rechnungserstellung folgt dem ungesperrten 3.10.50-Aufrufpfad', () => {
  const reference = fs.readFileSync('tmp/apk-compare-31050-20260824153526/reference/assets/www/sehvia-app.js', 'utf8');
  assert.match(reference, /function installReliableInvoiceCreation\(\).*openInvoice\(null\)/);
  assert.match(app, /function installReliableInvoiceCreation\(\).*openInvoice\(null\)/);
  assert.doesNotMatch(app, /openBillableInvoiceBase/);
  const guard = app.match(/function installNonBillableActionGuard\(\)\{[^\n]+\}/)?.[0] || '';
  assert.doesNotMatch(guard, /#createInvoice|#invoicePrint|\[data-invoice-order\]/);
});

test('Neukundin Gisela Fechner erhält trotz historischer Doppelnummer eine freie Rechnungsnummer', () => {
  const historicalA = { id: 'old-a', status: 'completed', workflowStatus: 'Ausgeliefert', data: { fields: { invoiceJson: JSON.stringify({ invoiceNo: 'R-00240' }) } } };
  const historicalB = { id: 'old-b', status: 'completed', workflowStatus: 'Ausgeliefert', data: { fields: { invoiceJson: JSON.stringify({ invoiceNo: 'R-00240' }) } } };
  const gisela = { id: 'gisela-fechner-new', status: 'completed', workflowStatus: 'Auftragsbestätigung', data: { fields: { workflowStatus: 'Auftragsbestätigung', customerNo: 'K-00203', customerMasterId: 'K-00203', firstName: 'Gisela', lastName: 'Fechner' } } };
  assert.throws(() => domain.allocatePublicNumber('invoice', [historicalA, historicalB, gisela]), error => error?.code === 'DUPLICATE_PUBLIC_NUMBER');
  assert.equal(domain.allocatePublicNumber('invoice', [historicalA, historicalB, gisela], { allowExistingConflicts: true }), 'R-00241');
  assert.match(app, /allocatePublicNumber\('invoice',[^\n]+\{allowExistingConflicts:true\}\)/);
});

test('Gutschein oder Gutschrift wird mit Vermerk als negative Rechnungsposition ausgewiesen', () => {
  const items = core.buildInvoiceItems({
    framePrice: '200.00', lensPrice: '300.00', discountAmount: '50.00',
    discountNote: 'Gutschein Nr. 123', totalPrice: '450.00'
  });
  const discount = items.find(item => item.kind === 'discount');
  assert.ok(discount);
  assert.match(discount.description, /Gutschein Nr\. 123/);
  assert.equal(discount.lineTotalCents, -5000);
  assert.equal(core.validateInvoicePositions(items, '450.00').valid, true);
});

test('Kontaktlinsen-Gutschrift wird nicht doppelt abgezogen oder automatisch ausgeglichen', () => {
  const items = core.buildInvoiceItems({
    orderType: 'Kontaktlinsen', clPrice: '450,00', discountAmount: '50,00',
    discountNote: 'Gutschrift aus Retoure'
  });
  assert.equal(items.map(item => item.kind).join(','), 'contact-lenses,discount');
  assert.equal(items[0].lineTotalCents, 50000);
  assert.equal(items[1].description, 'Gutschein / Gutschrift · Gutschrift aus Retoure');
  assert.equal(core.validateInvoicePositions(items, '450,00').valid, true);
});

test('Auftrag ohne Einzelpreise zeigt Bruttobasis und Gutschrift als zwei klare Positionen', () => {
  const items = core.buildInvoiceItems({
    orderType: 'Sonstiges', totalPrice: 95, discountAmount: 5,
    discountNote: 'Gutschein Sommeraktion'
  });
  assert.equal(items.map(item => item.kind).join(','), 'order-service,discount');
  assert.equal(items[0].lineTotalCents, 10000);
  assert.equal(items[1].lineTotalCents, -500);
  assert.equal(items.some(item => item.origin === 'totalPrice-difference'), false);
  assert.equal(core.validateInvoicePositions(items, 95).valid, true);
});

test('unvollständiger gespeicherter Rechnungssnapshot wird vor dem Drucken sichtbar auf den Auftragsendbetrag ergänzt', () => {
  const savedItems = [
    { kind: 'lenses', description: 'O’Clever Lagerglas', quantity: 1, unit: 'Paar', unitPrice: 278.30 },
    { kind: 'customer-frame-fee', description: 'Bearbeitungsgebühr eigene Kundenfassung', quantity: 1, unit: 'Leistung', unitPrice: 14.90 }
  ];
  const completed = core.completeInvoiceItemsForTotal(savedItems, '442,20');
  assert.equal(completed.length, 3);
  assert.equal(completed[2].description, 'Weitere Auftragsposition laut Auftragsendbetrag');
  assert.equal(completed[2].lineTotalCents, 14900);
  assert.equal(core.validateInvoicePositions(completed, '442,20').valid, true);
  assert.equal(savedItems.length, 2, 'der gespeicherte Ausgangssnapshot wird beim Öffnen nicht verändert');
});

test('falsch zugeordneter Fassungsbetrag wird aus den aktuellen strukturierten Auftragspositionen korrigiert', () => {
  const fields = { frameBrand: 'Bolon', frameModel: 'BJ7196', frameColor: 'B30', frameSize: '51-19', framePrice: 149, lensPrice: 278.30, customerFrameFee: 14.90, totalPrice: 442.20 };
  const current = core.buildInvoiceItems(fields);
  const savedWrong = [
    { kind: 'frame', origin: 'framePrice', description: 'Fassung: Bolon · BJ7196 · B30 · 51-19', quantity: 1, unit: 'Leistung', vat: 19, unitPrice: 14.90 },
    { kind: 'lenses', origin: 'lensPrice', description: 'O’Clever RX Einstärken', quantity: 2, unit: 'Stück', vat: 19, unitPrice: 139.15 },
    { kind: 'order-total-reconciliation', origin: 'stored-invoice-total-reconciliation', description: 'Weitere Auftragsposition laut Auftragsendbetrag', quantity: 1, unit: 'Position', vat: 19, unitPrice: 149 }
  ];
  const corrected = core.invoiceItemsForCurrentOrder(savedWrong, current, 442.20);
  assert.equal(corrected.find(item => item.origin === 'framePrice').lineTotalCents, 14900);
  assert.equal(corrected.find(item => item.origin === 'customerFrameFee').lineTotalCents, 1490);
  assert.equal(corrected.some(item => item.origin === 'stored-invoice-total-reconciliation'), false);
  assert.equal(core.validateInvoicePositions(corrected, 442.20).valid, true);
});

test('Eigenfassung zeigt 14,90 Euro und Gläser als zwei einzelne Stück ohne doppelten Paarpreis', () => {
  const items = core.buildInvoiceItems({
    frame: 'eigene Kundenfassung', framePrice: '410,40', lensPrice: '410,40',
    customerFrameFee: '14,90', discountAmount: '30,00', discountNote: 'Gutschein', totalPrice: '395,30'
  });
  assert.equal(items.some(item => item.origin === 'framePrice'), false, 'ein alter Fassungswert darf bei Eigenfassung nicht berechnet werden');
  const frameFee = items.find(item => item.origin === 'customerFrameFee');
  const lenses = items.find(item => item.origin === 'lensPrice');
  assert.equal(frameFee.lineTotalCents, 1490);
  assert.equal(lenses.quantity, 2);
  assert.equal(lenses.unit, 'Stück');
  assert.equal(lenses.unitPrice, 205.20);
  assert.equal(lenses.lineTotalCents, 41040);
  assert.equal(core.validateInvoicePositions(items, '395,30').valid, true);
});

test('PDF ordnet bei Eigenfassung die Bearbeitungsgebühr der Fassung zu und dupliziert den Glaspreis nicht', () => {
  const order = domain.normalizeOrder({
    id: 'paid-jungck', status: 'completed', workflowStatus: 'Bezahlt', invoiceIdentity: { invoiceNo: 'R-02002', snapshot: {} },
    data: { fields: { workflowStatus: 'Bezahlt', customerId: 'jungck-236', customerMasterId: 'jungck-236', customerNo: 'K-00236', firstName: 'Test', lastName: 'Jungck', frame: 'eigene Kundenfassung', framePrice: '410,40', lensPrice: '410,40', customerFrameFee: '14,90', discountAmount: '30,00', discountNote: 'Gutschein', totalPrice: '395,30', date: '2026-09-18' } }
  });
  const harness = loadSehviaAppInternals({ appPath: 'browser_test_merge_31042/sehvia-app.js', domain, orders: [order] });
  harness.context.SehViaInvoiceCockpitCore = core;
  const invoice = harness.api.reconstructedPaidInvoice(order);
  assert.ok(invoice, 'bezahlter Altauftrag mit bestehender Rechnungsnummer muss read-only ausgabefähig sein');
  assert.equal(harness.getRawOrders()[0].data.fields.invoiceJson, undefined, 'die Rekonstruktion darf den bezahlten Auftrag nicht verändern');
  const html = harness.api.invoiceDocument(invoice);
  assert.match(html, /<b>Fassung:<\/b> eigene Kundenfassung<\/td><td class="num">1,00<\/td><td>Leistung<\/td><td class="num">19,00%<\/td><td class="num">14,90<\/td><td class="num">14,90<\/td>/);
  assert.match(html, /<b>Gläser:<\/b>[^<]*<\/td><td class="num">2,00<\/td><td>Stück<\/td><td class="num">19,00%<\/td><td class="num">205,20<\/td><td class="num">410,40<\/td>/);
  assert.equal((html.match(/410,40/g)||[]).length, 1, 'der Gläsergesamtpreis darf nur einmal erscheinen');
});

test('bezahlter Altauftrag Volker Jungk druckt mit der sichtbar geprüften Rechnungsnummer ohne Datenänderung', () => {
  const order = domain.normalizeOrder({
    id: 'paid-volker-jungk', status: 'completed', workflowStatus: 'Bezahlt',
    data: { fields: { workflowStatus: 'Bezahlt', customerId: 'jungk-236', customerMasterId: 'jungk-236', customerNo: 'K-00236', firstName: 'Volker', lastName: 'Jungk', frame: 'eigene Kundenfassung', lensPrice: '410,40', customerFrameFee: '14,90', discountAmount: '30,00', discountNote: 'Gutschein', totalPrice: '395,30', manualLensName: 'O’Clever Bifo C28 1.6', manualMaterial: 'Kunststoff 1.6 Bifokal', manualCoating: 'Hart SET Lotus', date: '2026-09-18' } }
  });
  const harness = loadSehviaAppInternals({ appPath: 'browser_test_merge_31042/sehvia-app.js', domain, orders: [order] });
  harness.context.SehViaInvoiceCockpitCore = core;
  const invoice = harness.api.reconstructedPaidInvoice(order, 'R-02002');
  assert.ok(invoice, 'die schreibfreie Rechnungsausgabe darf nicht wegen des fehlenden Altsnapshots blockieren');
  assert.equal(invoice.invoiceNo, 'R-02002');
  assert.equal(invoice.details.lens, 'O’Clever Bifo C28 1.6');
  assert.equal(invoice.items.find(item => item.kind === 'lenses').description, 'O’Clever Bifo C28 1.6');
  assert.equal(harness.getRawOrders()[0].data.fields.invoiceJson, undefined, 'der bezahlte Auftrag muss unverändert bleiben');
  assert.doesNotMatch(harness.api.invoiceDocument(invoice), /Kunststoff 1\.6 Bifokal|Hart SET Lotus/);
});

test('Rabattfelder bleiben im Auftrag, in der Übersicht und bei Bezahlt gesperrt', () => {
  assert.match(page, /\['shippingCost','discountAmount','discountNote'\]/);
  assert.match(page, /Gutschein\/Gutschrift −/);
  assert.match(page, /workflowOf\(getOrders\(\)\.find\(order=>String\(order\.id\)===String\(currentOrderId\)\)\)===\'Bezahlt\'/);
  assert.match(page, /Der Betrag wird vom Endpreis abgezogen und nicht als Umsatz gezählt/);
  assert.match(page, /Bitte Gutschein oder Gutschrift eindeutig bezeichnen/);
  assert.match(page, /gross-discount/);
});
