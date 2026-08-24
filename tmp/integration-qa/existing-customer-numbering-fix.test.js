const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const domain = require('../../browser_test_merge_31042/sehvia-domain.js');

const order = (id, customerId, customerNo, draftNo = '') => ({
  id, status: 'draft', workflowStatus: 'Entwurf',
  data: { fields: { customerMasterId: customerId, customerNo, draftNo } }
});

test('mehrere Aufträge desselben technischen Kunden sind keine Kundennummerndublette', () => {
  const records = [
    { id: 'customer-1', customerNo: 'K-00234', firstName: 'Erika', lastName: 'Muster' },
    order('order-1', 'customer-1', 'K-00234'),
    order('order-2', 'customer-1', 'K-00234'),
    order('order-3', 'customer-1', 'K-00234')
  ];
  assert.deepEqual(domain.publicNumberConflicts('customer', records), []);
});

test('Kundenstamm, Rechnungssnapshot, Papierkorb und synchronisierte Kopie zählen nicht als weitere Kunden', () => {
  const active = order('order-1', 'customer-1', 'K-00234');
  active.data.fields.invoiceJson = JSON.stringify({ invoiceNo: 'R-00123', customerNo: 'K-00234' });
  const trash = { ...order('order-2', 'customer-1', 'K-00234'), recycleBin: { deletedAt: '2026-08-24' } };
  const cloudClone = JSON.parse(JSON.stringify(active));
  assert.deepEqual(domain.publicNumberConflicts('customer', [{ id: 'customer-1', customerNo: 'K-00234' }, active, trash, cloudClone]), []);
});

test('Nummernräume für Kunde, Auftrag, Rechnung und Entwurf bleiben getrennt', () => {
  const record = order('order-1', 'customer-1', 'K-00234', 'E-00234');
  record.data.fields.orderNo = '00234';
  record.data.fields.invoiceJson = JSON.stringify({ invoiceNo: 'R-00234', customerNo: 'K-00234' });
  assert.deepEqual(domain.publicNumberConflicts('customer', [record]), []);
  assert.deepEqual(domain.publicNumberConflicts('order', [record]), []);
  assert.deepEqual(domain.publicNumberConflicts('invoice', [record]), []);
});

test('zwei echte technische Kunden mit derselben Kundennummer werden konkret erkannt', () => {
  const records = [
    { id: 'customer-1', customerNo: 'K-00234', firstName: 'Erika', lastName: 'Muster' },
    { id: 'customer-2', customerNo: 'K-00234', firstName: 'Max', lastName: 'Anders' }
  ];
  const conflicts = domain.publicNumberConflicts('customer', records);
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].normalizedNumber, 'K-00234');
  assert.throws(() => domain.allocatePublicNumber('customer', records), error => {
    assert.equal(error.code, 'DUPLICATE_PUBLIC_NUMBER');
    assert.match(error.message, /K-00234.*zwei unterschiedlichen Kundenstammsätzen/);
    return true;
  });
});

test('historische fremde Entwurfsdubletten blockieren keine neue freie Entwurfsnummer', () => {
  const records = [order('old-1', 'customer-a', 'K-1', 'E-00004'), order('old-2', 'customer-b', 'K-2', 'E-00004')];
  assert.equal(domain.allocatePublicNumber('draft', records, { allowExistingConflicts: true }), 'E-00005');
});

test('direkter Brillen- und Kontaktlinsen-Neuauftrag verwendet die konfliktverträgliche reine Entwurfsnummernvergabe', () => {
  const app = fs.readFileSync('browser_test_merge_31042/sehvia-app.js', 'utf8');
  assert.match(app, /function nextDirectDraftNumber\(\)\{return domainApi\(\)\.allocatePublicNumber\('draft',[^\n]+\{allowExistingConflicts:true\}\)\}/);
  assert.match(app, /if\(type==='contact'\).*fields\.orderType='Kontaktlinsen'/s);
  assert.match(app, /else\{fields\.orderType='Brille'/s);
  assert.match(app, /const directDraftLocks=new Set\(\)/);
});
