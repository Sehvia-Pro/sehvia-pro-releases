'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const web = path.join(root, 'browser_test_merge_31042');
const domain = require(path.join(web, 'sehvia-domain.js'));
const indexSource = fs.readFileSync(path.join(web, 'index.html'), 'utf8');
const appSource = fs.readFileSync(path.join(web, 'sehvia-app.js'), 'utf8');

const CATALOG = [
  'Entwurf',
  'Kostenvoranschlag',
  'Auftragsbestätigung',
  'Bestellt',
  'Fertigung',
  'Abholbereit',
  'Versand',
  'Ausgeliefert',
  'Bezahlt',
  'Storniert'
];

function record(status = 'Entwurf', id = 'status-qa-1', lifecycle = {}) {
  const defaultNumber = status === 'Entwurf'
    ? { draftNo: 'E-00001' }
    : status === 'Kostenvoranschlag'
      ? { quoteNo: 'KVA-00001' }
      : { orderNo: '10140' };
  return domain.normalizeOrder({
    id,
    status: status === 'Entwurf' || status === 'Kostenvoranschlag' ? 'draft' : 'completed',
    workflowStatus: status,
    paymentStatus: 'Offen',
    createdAt: '2026-08-23T08:00:00.000Z',
    updatedAt: '2026-08-23T08:00:00.000Z',
    data: {
      recordId: id,
      fields: {
        ...defaultNumber,
        ...lifecycle,
        workflowStatus: status,
        paymentStatus: 'Offen',
        customerId: 'customer-4711',
        customerNo: 'K-00471',
        firstName: 'Max',
        lastName: 'Mustermann',
        rSph: '-1.25',
        frame: 'Testfassung',
        totalPrice: '299.00'
      },
      checks: {},
      results: {}
    }
  });
}

function transition(source, target, operationId, action, extra = {}) {
  return domain.transitionOrder(source, target, {
    operationId,
    action,
    actor: 'QA',
    reason: extra.reason || 'Automatisierte Statusprüfung',
    approvedBy: extra.approvedBy,
    allowExistingNumberConflicts: extra.allowExistingNumberConflicts === true,
    at: extra.at || '2026-08-23T09:00:00.000Z',
    records: extra.records || { active: [source], trash: [] }
  });
}

test('Statuskatalog, statische Filterquelle und Alle-Filter enthalten die zehn freigegebenen Status', () => {
  assert.deepEqual(domain.WORKFLOW_STATUSES, CATALOG);
  const filter = indexSource.match(/<select id="statusFilter">([\s\S]*?)<\/select>/)?.[1] || '';
  const values = [...filter.matchAll(/<option(?: value="([^"]*)")?>([^<]*)<\/option>/g)]
    .map(match => match[1] || match[2]);
  assert.deepEqual(values, ['alle', ...CATALOG]);
  assert.match(appSource, /synchronizeCanonicalStatusSources\(\)/);
  assert.match(appSource, /catalog=domainApi\(\)\.STATUS_CATALOG\.map\(item=>item\.id\)/);
});

test('Pflicht 3/4: Legacy-Werte werden nur lesend kanonisiert; unklare Werte bleiben prüfpflichtig', () => {
  const expected = new Map([
    ['In Fertigung', 'Fertigung'],
    ['In Bearbeitung', 'Fertigung'],
    ['In Anpassung', 'Fertigung'],
    ['Eingetroffen', 'Abholbereit'],
    ['Fertig', 'Abholbereit'],
    ['Termin vereinbart', 'Abholbereit'],
    ['Versendet', 'Versand'],
    ['Verschickt', 'Versand'],
    ['Abgegeben', 'Ausgeliefert'],
    ['Abgeschlossen', 'Ausgeliefert'],
    ['completed', 'Ausgeliefert'],
    ['Bezahlt', 'Bezahlt'],
    ['cancelled', 'Storniert']
  ]);
  expected.forEach((target, legacy) => assert.equal(domain.normalizeWorkflowStatus(legacy), target, legacy));
  assert.throws(() => domain.normalizeWorkflowStatus('Sonderstatus Alt'), error => error?.code === 'UNKNOWN_STATUS');
  assert.match(indexSource, /Statusprüfung erforderlich/);
});

test('Pflicht 5/6/7/8: Entwurf, KVA, Auftrag und Rechnung besitzen kollisionssichere getrennte Nummernräume', () => {
  const active = record('Entwurf', 'draft-active', { draftNo: 'E-00003' });
  const trashDraft = record('Entwurf', 'draft-trash', { draftNo: 'E-00004' });
  const quote = record('Kostenvoranschlag', 'quote-active', { quoteNo: 'KVA-00007' });
  const trashQuote = record('Kostenvoranschlag', 'quote-trash', { quoteNo: 'KVA-00008' });
  const order = record('Auftragsbestätigung', 'order-active', { orderNo: '10147' });
  const trashOrder = record('Auftragsbestätigung', 'order-trash', { orderNo: '10148' });
  const invoice = record('Auftragsbestätigung', 'invoice-active', { orderNo: '10149', invoiceNo: 'R-00243' });
  const trashInvoice = record('Auftragsbestätigung', 'invoice-trash', { orderNo: '10150', invoiceNo: 'R-00244' });
  const records = { active: [active, quote, order, invoice], trash: [trashDraft, trashQuote, trashOrder, trashInvoice] };
  assert.equal(domain.allocatePublicNumber('draft', records), 'E-00005');
  assert.equal(domain.allocatePublicNumber('quote', records), 'KVA-00009');
  assert.equal(domain.allocatePublicNumber('order', records), '10151');
  assert.equal(domain.allocatePublicNumber('invoice', records), 'R-00245');
});

test('Pflicht 9–12/30/31: Entwurf und KVA sind keine abrechenbaren oder statistischen Aufträge', () => {
  const draft = record('Entwurf', 'nonbillable-draft');
  const quote = record('Kostenvoranschlag', 'nonbillable-quote');
  assert.equal(domain.isRegularOrder(draft), false);
  assert.equal(domain.isRegularOrder(quote), false);
  assert.throws(() => domain.ensureInvoiceIdentity(draft, { operationId: 'invoice-draft', records: [] }), error => error?.code === 'NON_BILLABLE_STATUS');
  assert.throws(() => domain.ensureInvoiceIdentity(quote, { operationId: 'invoice-quote', records: [] }), error => error?.code === 'NON_BILLABLE_STATUS');
  assert.match(appSource, /const orders = all\.filter\(order => isCountedOrder\(order\)\)/);
  assert.match(indexSource, /expectedPaymentsSection/);
  assert.match(appSource, /openQuoteApproval\(order\.id,'Auftragsbestätigung','invoice'\)/);
  assert.match(indexSource, /regular=all\.filter\(o=>\{try\{return !!api\?\.isRegularOrder\(o\)\}/);
});

test('Pflicht 13/16–19: bewusste Entwurfsumwandlung erzeugt genau einen Auftrag und erhält Herkunft sowie Fachdaten', () => {
  const draft = record('Entwurf', 'convert-draft', { draftNo: 'E-00021' });
  const converted = transition(draft, 'Auftragsbestätigung', 'convert-draft-once', 'order-confirmed');
  assert.equal(converted.workflowStatus, 'Auftragsbestätigung');
  assert.equal(converted.data.fields.orderNo, '10140');
  assert.equal(converted.data.fields.originDraftNo, 'E-00021');
  assert.equal(converted.data.fields.rSph, '-1.25');
  assert.equal(converted.data.fields.frame, 'Testfassung');
  assert.equal(converted.data.fields.totalPrice, '299.00');
  assert.equal(converted.data.fields.customerId, draft.data.fields.customerId);
  const retry = transition(JSON.parse(JSON.stringify(converted)), 'Auftragsbestätigung', 'convert-draft-once', 'order-confirmed');
  assert.equal(retry.data.fields.orderNo, converted.data.fields.orderNo);
  assert.equal(retry.auditTrail.length, converted.auditTrail.length);
});

test('Pflicht 14/15/16–19: KVA wird nur namentlich, auditiert und idempotent in genau einen Auftrag umgewandelt', () => {
  const quote = record('Kostenvoranschlag', 'convert-quote', { quoteNo: 'KVA-00031' });
  assert.throws(() => transition(quote, 'Auftragsbestätigung', 'approve-no-name', 'quote-approved'), error => error?.code === 'APPROVAL_REQUIRED');
  const approved = transition(quote, 'Auftragsbestätigung', 'approve-once', 'quote-approved', { approvedBy: 'Erika Freigabe' });
  assert.equal(approved.data.fields.originQuoteNo, 'KVA-00031');
  assert.equal(approved.data.fields.quoteApprovedBy, 'Erika Freigabe');
  assert.equal(approved.quoteApproval.approvedBy, 'Erika Freigabe');
  assert.equal(approved.data.fields.customerId, quote.data.fields.customerId);
  const retry = transition(JSON.parse(JSON.stringify(approved)), 'Auftragsbestätigung', 'approve-once', 'quote-approved', { approvedBy: 'Erika Freigabe' });
  assert.equal(retry.data.fields.orderNo, approved.data.fields.orderNo);
  assert.equal(retry.auditTrail.length, approved.auditTrail.length);

  const duplicateA = record('Auftragsbestätigung', 'legacy-number-a', { orderNo: '10150' });
  const duplicateB = record('Auftragsbestätigung', 'legacy-number-b', { orderNo: '10150' });
  const quoteWithLegacyConflict = record('Kostenvoranschlag', 'convert-quote-with-legacy-conflict', { quoteNo: 'KVA-00032' });
  const approvedWithLegacyConflict = transition(
    quoteWithLegacyConflict,
    'Auftragsbestätigung',
    'approve-with-legacy-conflict',
    'quote-approved',
    {
      approvedBy: 'Erika Freigabe',
      records: { active: [duplicateA, duplicateB, quoteWithLegacyConflict], trash: [] },
      allowExistingNumberConflicts: true
    }
  );
  assert.equal(approvedWithLegacyConflict.data.fields.orderNo, '10151');
  assert.equal(duplicateA.data.fields.orderNo, '10150');
  assert.equal(duplicateB.data.fields.orderNo, '10150');
});

test('Pflicht 20/21/25/26/33/34: Inhalts-Speichern, JSON-Reload und Persistenzkopie ändern Status, IDs und Audit nicht', () => {
  const confirmed = transition(record('Entwurf', 'stable-order'), 'Auftragsbestätigung', 'stable-confirm', 'order-confirmed');
  const beforeAudit = JSON.parse(JSON.stringify(confirmed.auditTrail));
  const saved = domain.saveOrderContent(confirmed, {
    order: { status: 'draft', workflowStatus: 'Entwurf' },
    fields: { workflowStatus: 'Entwurf', totalPrice: '399.00' }
  }, { at: '2026-08-23T10:00:00.000Z' });
  const reloaded = domain.normalizeOrder(JSON.parse(JSON.stringify(saved)));
  assert.equal(reloaded.id, confirmed.id);
  assert.equal(reloaded.workflowStatus, 'Auftragsbestätigung');
  assert.equal(reloaded.data.fields.workflowStatus, 'Auftragsbestätigung');
  assert.equal(reloaded.data.fields.orderNo, confirmed.data.fields.orderNo);
  assert.deepEqual(reloaded.auditTrail, beforeAudit);
});

test('Pflicht 22–24: Rechnung, Druck und E-Mail sind statusneutral', () => {
  const confirmed = transition(record('Entwurf', 'document-order'), 'Auftragsbestätigung', 'document-confirm', 'order-confirmed');
  const invoiced = domain.ensureInvoiceIdentity(confirmed, {
    operationId: 'document-invoice',
    records: [confirmed],
    snapshot: { gross: 299, recipient: 'Max Mustermann' },
    at: '2026-08-23T11:00:00.000Z'
  });
  assert.equal(invoiced.workflowStatus, confirmed.workflowStatus);
  assert.deepEqual(invoiced.auditTrail, confirmed.auditTrail);
  const statusOutputOverrides = indexSource.match(/function regularStatusStages\(\)[\s\S]*?const statusProgressPdfHtmlBase/)?.[0] || '';
  assert.doesNotMatch(statusOutputOverrides, /transitionOrder|resolveOrderStatus/);
  const mailInstaller = appSource.match(/function installTwoPdfOrderEmail\(\)[\s\S]*?(?=\r?\n\s*function )/)?.[0] || '';
  assert.doesNotMatch(mailInstaller, /domainStatusTransition|transitionOrder/);
});

test('Pflicht 27: Duplizieren erhält den Kunden, vergibt technische ID und Entwurfsnummer neu', () => {
  const source = record('Auftragsbestätigung', 'duplicate-source', { orderNo: '10155' });
  const duplicate = domain.duplicateOrder(source, {
    operationId: 'duplicate-once',
    records: { active: [source], trash: [] },
    id: 'duplicate-target',
    at: '2026-08-23T12:00:00.000Z'
  });
  assert.equal(duplicate.id, 'duplicate-target');
  assert.equal(duplicate.workflowStatus, 'Entwurf');
  assert.equal(duplicate.data.fields.orderNo, undefined);
  assert.match(duplicate.data.fields.draftNo, /^E-\d{5}$/);
  assert.equal(duplicate.data.fields.customerId, source.data.fields.customerId);
  assert.equal(duplicate.data.fields.customerNo, source.data.fields.customerNo);
});

test('Pflicht 28: Papierkorbpfad bewahrt und restauriert den vorherigen fachlichen Status ohne Neuzuordnung', () => {
  assert.match(appSource, /previousWorkflowStatus:workflow/);
  const restore = appSource.match(/function restoreOrderFromRecycleBin\(id\)\{[\s\S]*?\n\s*\}/)?.[0] || '';
  assert.match(restore, /JSON\.parse\(JSON\.stringify\(order\)\)/);
  assert.match(restore, /delete restored\.recycleBin/);
  assert.doesNotMatch(restore, /workflowStatus\s*=|transitionOrder|resolveOrderStatus|normalizeOrder/);
});

test('Bezahlt ist festgeschriebener Auftragsstatus, Zahlungsbuchungen bleiben getrennt', () => {
  const delivered = record('Ausgeliefert', 'payment-order');
  const paid = domain.transitionOrder(delivered, 'Bezahlt', {
    operationId: 'payment-once',
    action: 'status-selected',
    actor: 'QA',
    at: '2026-08-23T13:00:00.000Z'
  });
  assert.equal(paid.workflowStatus, 'Bezahlt');
  assert.equal(paid.data.fields.workflowStatus, 'Bezahlt');
  assert.equal(paid.paymentStatus, 'Offen');
  assert.equal(paid.auditTrail.at(-1).action, 'status-selected');
  assert.equal(domain.WORKFLOW_STATUSES.includes('Bezahlt'), true);
  assert.throws(() => domain.saveOrderContent(paid, { fields: { orderNotes: 'gesperrt' } }), error => error?.code === 'PAID_ORDER_LOCKED');
  const cancelled = transition(paid, 'Storniert', 'paid-cancelled', 'status-selected');
  assert.equal(cancelled.workflowStatus, 'Storniert');
});

test('Startpfad führt nur die ausdrücklich beauftragte einmalige Ausgeliefert-Migration aus', () => {
  assert.equal((appSource.match(/installPapierkramStatusCorrection\(\)/g) || []).length, 2,
    'Statuskorrektur darf nur deklariert und im ebenfalls inaktiven Sammel-Installer referenziert sein');
  assert.equal((appSource.match(/installPapierkramUpdates\(\)/g) || []).length, 1,
    'Papierkram-Sammel-Installer darf keinen Startaufruf besitzen');
  assert.match(appSource, /dataset\.sehviaPapierkramStartupUpdates='disabled-/);
  assert.match(indexSource, /paidStatusMigration31084/);
  assert.match(indexSource, /migrateDeliveredOrdersToPaid/);
});

test('Pflicht 35/36: Statusaktionen besitzen Doppelauslösungsschutz; Quellen sind syntaktisch fehlerfrei ladbar', () => {
  assert.match(indexSource, /if\(!beginOrderAction\(key\)\)return/);
  assert.match(appSource, /domainOperationId\(action/);
  assert.doesNotThrow(() => new Function(fs.readFileSync(path.join(web, 'sehvia-domain.js'), 'utf8')));
  assert.doesNotThrow(() => new Function(fs.readFileSync(path.join(web, 'sehvia-app.js'), 'utf8')));
});
