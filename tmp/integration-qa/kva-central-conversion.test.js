'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const domain = require('../../browser_test_merge_31042/sehvia-domain.js');

const root = path.resolve(__dirname, '..', '..');
const html = fs.readFileSync(path.join(root, 'browser_test_merge_31042', 'index.html'), 'utf8');
const app = fs.readFileSync(path.join(root, 'browser_test_merge_31042', 'sehvia-app.js'), 'utf8');

function storedQuote() {
  return domain.normalizeOrder({
    id: 'kva-record-1', status: 'draft', workflowStatus: 'Kostenvoranschlag',
    createdAt: '2026-08-24T08:00:00.000Z', updatedAt: '2026-08-24T08:00:00.000Z',
    data: { schemaVersion: 34, recordId: 'kva-record-1', fields: {
      workflowStatus: 'Kostenvoranschlag', quoteNo: 'KVA-00123', customerMasterId: 'customer-1', customerNo: 'K-00234',
      firstName: 'Erika', lastName: 'Muster', rSph: '+1,00', lSph: '+0,75', frame: 'Modell A',
      totalPrice: '487.00', travelCharge: '19.00', shippingCost: '6.90', invoiceJson: '', quoteSnapshot: 'unverändert'
    }, checks: {}, results: { current: { R: '1,0', L: '1,0' } } }
  });
}

function convert(quote, records) {
  const at = '2026-08-24T09:00:00.000Z';
  const transitioned = domain.transitionOrder(quote, 'Auftragsbestätigung', {
    operationId: 'kva-completion-fixed-1', action: 'quote-approved', approvedBy: 'Jennifer Gruhne',
    actor: 'Jennifer Gruhne', actorUserId: 'admin-jennifer-gruhne', actorRole: 'Administratorin',
    sourceMask: 'Auftragsabschluss', reason: 'KVA als Auftrag freigegeben', at, records,
    allowExistingNumberConflicts: true
  });
  return domain.createProfessionalApproval(transitioned, {
    conflictType: 'quote-release', values: { fingerprint: 'quote-values-1', quoteNo: 'KVA-00123', totalPrice: '487.00' },
    previousStatus: 'Kostenvoranschlag', newStatus: 'Auftragsbestätigung', approvedBy: 'Jennifer Gruhne',
    approverUserId: 'admin-jennifer-gruhne', identityConfirmed: true, confirmed: true, reason: '',
    sourceMask: 'Auftragsabschluss', appVersion: '3.10.66', operationId: 'kva-approval-fixed-1', at
  });
}

test('gespeicherter KVA wird unter derselben technischen ID vollständig zum Auftrag', () => {
  const quote = storedQuote(), converted = convert(quote, [quote]);
  assert.equal(converted.id, quote.id);
  assert.equal(domain.getWorkflowStatus(converted), 'Auftragsbestätigung');
  assert.match(converted.data.fields.orderNo, /^\d+$/);
  assert.equal(converted.data.fields.quoteNo, 'KVA-00123');
  assert.equal(converted.data.fields.originQuoteNo, 'KVA-00123');
  assert.equal(converted.data.fields.customerMasterId, 'customer-1');
  assert.equal(converted.data.fields.customerNo, 'K-00234');
  assert.equal(converted.data.fields.rSph, '+1,00');
  assert.equal(converted.data.fields.frame, 'Modell A');
  assert.equal(converted.data.fields.totalPrice, '487.00');
  assert.equal(converted.data.fields.travelCharge, '19.00');
  assert.equal(converted.data.fields.shippingCost, '6.90');
  assert.equal(converted.data.fields.quoteSnapshot, 'unverändert');
  assert.equal(converted.data.fields.invoiceJson, '');
  assert.equal(converted.paymentTransactions?.length || 0, 0);
});

test('Umwandlung erzeugt eindeutige Freigabe- und Statusauditdaten', () => {
  const quote = storedQuote(), converted = convert(quote, [quote]);
  const statusEvent = converted.auditTrail.find(entry => entry.action === 'quote-approved');
  const approval = converted.professionalApprovals[0];
  assert.equal(statusEvent.from, 'Kostenvoranschlag');
  assert.equal(statusEvent.to, 'Auftragsbestätigung');
  assert.equal(statusEvent.reason, 'KVA als Auftrag freigegeben');
  assert.equal(statusEvent.actor, 'Jennifer Gruhne');
  assert.match(approval.approvalId, /^approval-/);
  assert.equal(approval.reason, 'Fachlich bestätigt – keine Begründung angegeben.');
});

test('Nummernvergabe berücksichtigt aktive und gelöschte Nummern ohne KVA-Doppelzählung', () => {
  const quote = storedQuote();
  const records = [quote,
    domain.normalizeOrder({ id: 'active-10487', workflowStatus: 'Auftragsbestätigung', status: 'completed', data: { fields: { orderNo: '10487', customerNo: 'K-9' } } }),
    { id: 'trash-10488', workflowStatus: 'Auftragsbestätigung', status: 'completed', recycleBin: { deletedAt: '2026-08-20' }, data: { fields: { orderNo: '10488', customerNo: 'K-8' } } }
  ];
  const converted = convert(quote, records);
  assert.notEqual(converted.data.fields.orderNo, '10487');
  assert.notEqual(converted.data.fields.orderNo, '10488');
  assert.equal(records.filter(item => domain.isRegularOrder(item)).length, 2);
  assert.equal(domain.isRegularOrder(converted), true);
});

test('Domain-Operation ist wiederholbar und verändert das KVA-Original nicht', () => {
  const quote = storedQuote(), first = convert(quote, [quote]), second = convert(quote, [quote]);
  assert.deepEqual(second, first);
  assert.equal(domain.getWorkflowStatus(quote), 'Kostenvoranschlag');
  assert.equal(quote.data.fields.orderNo, undefined);
  assert.equal(quote.professionalApprovals?.length || 0, 0);
});

test('UI benutzt genau den zentralen Dialog und schließt erst nach erfolgreichem Speichern', () => {
  assert.equal((html.match(/overlay\.id='completionOverlay'/g) || []).length, 1);
  assert.match(html, /\$\('#completeOrder'\)\.onclick=.*openCompletionDialog\(completionAssessment\(\)\)/);
  assert.match(html, /assessment\.isQuoteConversion\?'Kostenvoranschlag als Auftrag freigeben'/);
  assert.match(html, /Freigeben und als Auftrag speichern/);
  assert.match(html, /Dieser Kostenvoranschlag wird verbindlich als Auftrag übernommen\./);
  assert.match(html, /await saveOrders\(list,\{throwOnError:true\}\)/);
  assert.match(html, /closeCompletionDialog\(\);showCompletionSuccess\(quoteConversion\?'Der Kostenvoranschlag wurde freigegeben und als Auftrag gespeichert\.'/);
  assert.doesNotMatch(app, /button\.id==='completeOrder'.*QUOTE_STATUS/);
});

test('Mehrfachausführung ist gesperrt und Fehler rollen den flüchtigen Cache zurück', () => {
  assert.match(html, /key='complete:'\+id;if\(!beginOrderAction\(key\)\)return/);
  assert.match(html, /button\.disabled=true;button\.textContent='Auftrag wird gespeichert …'/);
  assert.match(html, /if\(cacheChanged\)orderCache=originalOrders\.map\(normalizeOrderRecord\)/);
  assert.match(html, /button\.disabled=false;button\.hidden=false/);
  assert.match(html, /kva-completion-'\+stableHash\(id\+'\|'\+quoteNo\)/);
  assert.match(html, /kva-approval-'\+stableHash\(id\+'\|'\+quoteNo\)/);
});
