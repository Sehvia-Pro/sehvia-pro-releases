const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..', '..');
const html = fs.readFileSync(path.join(root, 'browser_test_merge_31042', 'index.html'), 'utf8');
const app = fs.readFileSync(path.join(root, 'browser_test_merge_31042', 'sehvia-app.js'), 'utf8');
const invoiceCore = require(path.join(root, 'browser_test_merge_31042', 'sehvia-invoice-cockpit-core.js'));

test('Abschluss zeigt die vollständige Übersicht und einzelne Preispositionen', () => {
  assert.match(html, /id="completionOrderSummary"/);
  assert.match(html, /Vollständige Auftragsübersicht/);
  assert.match(html, /SehViaInvoiceCockpitCore/);
  assert.match(html, /core\.buildInvoiceItems\(f\)/);

  const items = invoiceCore.buildInvoiceItems({
    frame: 'eigene Kundenfassung',
    framePrice: '410,40',
    lensPrice: '410,40',
    customerFrameFee: '14,90',
    discountAmount: '30,00',
    discountNote: 'Gutschein',
    totalPrice: '395,30'
  });
  assert.equal(items.some(item => item.origin === 'framePrice'), false);
  assert.deepEqual(items.find(item => item.origin === 'lensPrice'), {
    kind: 'lenses', description: 'Brillengläser', quantity: 2, unit: 'Stück', vat: 19,
    unitPrice: 205.2, origin: 'lensPrice', lineTotalCents: 41040
  });
  assert.equal(items.find(item => item.origin === 'customerFrameFee')?.unitPrice, 14.9);
});

test('Unterschrift wird im Abschluss erfasst und ist zwingende Speichervoraussetzung', () => {
  assert.match(html, /id="completionSignature"/);
  assert.match(html, /id="completionSignatureClear"/);
  assert.match(html, /fields\[0\]\.value=canvas\.toDataURL\('image\/png'\)/);
  assert.match(html, /fields\[2\]\.value=orderFingerprint\(\)/);
  assert.match(html, /if\(!signatureState\(\)\.valid\)\{/);
  assert.match(html, /confirm\.disabled=!signature\.valid/);
  assert.match(html, /prepareCompletionOrderNumber\(assessment\);const overlay/);
  assert.match(html, /allocatePublicNumber\('order',domainRecordsForNumbering\(\)/);
  assert.match(html, /openCompletionDialog\(completionAssessment\(\)\)/);
});

test('vor Abschluss gibt es kein zweites sichtbares Unterschriftsfeld und der Dialog beginnt oben', () => {
  assert.match(html, /id="signatureCard" hidden aria-hidden="true" style="display:none!important"/);
  assert.match(html, /id="completionTitle" tabindex="-1"/);
  assert.match(html, /const dialog=overlay\.firstElementChild;dialog\.scrollTop=0/);
  assert.match(html, /\$\('#completionTitle'\)\.focus\(\)/);
  assert.doesNotMatch(html, /setTimeout\(\(\)=>assessment\.technical\.length\?\$\('#completionCancel'\)\.focus\(\):\$\('#completionSignature'\)\.focus\(\)/);
});

test('Abschluss wechselt nach dauerhaft bestätigter Speicherung ohne Druckzwang zur Auftragsliste', () => {
  const saveBlock = html.match(/async function saveCentralCompletion\(assessment\)\{[\s\S]*?\n\}/)?.[0] || '';
  const saveIndex = saveBlock.indexOf('await saveOrders(list,{throwOnError:true})');
  const verifyIndex = saveBlock.indexOf("if(!stored||api.getWorkflowStatus(stored)!==selectedStatus)");
  const viewIndex = saveBlock.indexOf("show('orders')");
  assert.ok(saveIndex >= 0 && verifyIndex > saveIndex && viewIndex > verifyIndex);
  assert.doesNotMatch(saveBlock, /sehviaEnableCompletionPrintExit/);
  assert.match(html, /button\.textContent='Dokumente auswählen'/);
  assert.match(app, /data-print-choice="order"/);
  assert.match(app, /data-print-choice="receipt"/);
  assert.match(app, /data-print-choice="invoice"/);
});
