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
