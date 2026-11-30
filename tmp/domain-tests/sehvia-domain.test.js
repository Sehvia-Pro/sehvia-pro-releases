'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const modulePath = path.resolve(__dirname, '../../browser_test_merge_31042/sehvia-domain.js');
const domain = require(modulePath);
const tests = [];

function test(name, fn) {
  tests.push({ name, fn });
}

function expectCode(fn, code) {
  assert.throws(fn, error => {
    assert.equal(error && error.name, 'SehViaDomainError');
    assert.equal(error && error.code, code);
    assert.ok(error && error.details && typeof error.details === 'object');
    return true;
  });
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function order(overrides) {
  overrides = overrides || {};
  const fields = Object.assign({
    orderNo: '10140',
    customerNo: 'K-00471',
    customerMasterId: 'K-00471',
    firstName: 'Max',
    lastName: 'Mustermann',
    date: '2026-08-21',
    workflowStatus: 'Entwurf',
    totalPrice: '199.00',
    deposit: '0',
    balance: '199.00'
  }, overrides.fields || {});
  const result = Object.assign({
    id: 'order-1',
    status: 'draft',
    workflowStatus: fields.workflowStatus,
    createdAt: '2026-08-21T08:00:00.000Z',
    updatedAt: '2026-08-21T08:00:00.000Z',
    data: {
      schemaVersion: 31,
      recordId: 'order-1',
      fields: fields,
      checks: {},
      results: {}
    }
  }, overrides);
  result.data = Object.assign({
    schemaVersion: 31,
    recordId: result.id,
    fields: fields,
    checks: {},
    results: {}
  }, overrides.data || {});
  result.data.fields = fields;
  return result;
}

function transition(source, target, operationId, action, extra) {
  return domain.transitionOrder(source, target, Object.assign({
    operationId: operationId,
    action: action,
    actor: 'Testperson',
    reason: 'Automatisierter Test',
    at: '2026-08-21T09:00:00.000Z',
    records: { active: [source], trash: [] }
  }, extra || {}));
}

test('UMD stellt CommonJS-Export und window.SehViaDomain bereit', () => {
  assert.equal(typeof domain.normalizeOrder, 'function');
  const source = fs.readFileSync(modulePath, 'utf8');
  const context = { window: {} };
  vm.runInNewContext(source, context, { filename: 'sehvia-domain.js' });
  assert.equal(typeof context.window.SehViaDomain.transitionOrder, 'function');
  assert.deepEqual(
    Array.from(context.window.SehViaDomain.WORKFLOW_STATUSES),
    Array.from(domain.WORKFLOW_STATUSES)
  );
});

test('kanonischer Statuskatalog ist vollständig und eindeutig', () => {
  assert.deepEqual(domain.WORKFLOW_STATUSES, [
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
  ]);
  assert.equal(new Set(domain.WORKFLOW_STATUSES).size, domain.WORKFLOW_STATUSES.length);
  assert.equal(domain.STATUS_CATALOG.find(item => item.id === 'Kostenvoranschlag').countsAsOrder, false);
  assert.equal(domain.STATUS_CATALOG.find(item => item.id === 'Ausgeliefert').terminal, false);
  assert.equal(domain.STATUS_CATALOG.find(item => item.id === 'Bezahlt').terminal, true);
});

test('Legacy-Statuswerte werden fachlich kanonisch abgebildet', () => {
  const cases = new Map([
    ['KVA', 'Kostenvoranschlag'],
    ['Fertigung', 'Fertigung'],
    ['In Fertigung', 'Fertigung'],
    ['In Anpassung', 'Fertigung'],
    ['Eingetroffen', 'Abholbereit'],
    ['Termin vereinbart', 'Abholbereit'],
    ['Versandt', 'Versand'],
    ['Auftrag bestätigt', 'Auftragsbestätigung'],
    ['Abgeschlossen', 'Ausgeliefert'],
    ['completed', 'Ausgeliefert'],
    ['Bezahlt', 'Bezahlt']
  ]);
  cases.forEach((expected, legacy) => {
    assert.equal(domain.normalizeWorkflowStatus(legacy), expected, legacy);
  });
  const paid = order({
    status: 'completed',
    workflowStatus: 'Bezahlt',
    fields: { workflowStatus: 'Bezahlt' }
  });
  const normalized = domain.normalizeOrder(paid);
  assert.equal(normalized.workflowStatus, 'Bezahlt');
  assert.equal(domain.getWorkflowStatus(normalized), 'Bezahlt');
  assert.equal(normalized.paymentStatus, 'Offen');
  assert.equal(normalized.data.fields.paymentStatus, 'Offen');
});

test('unbekannte Statuswerte werden niemals still zu Entwurf', () => {
  expectCode(() => domain.normalizeWorkflowStatus('Irgendetwas Neues'), 'UNKNOWN_STATUS');
  expectCode(() => domain.normalizeOrder(order({
    workflowStatus: 'Irgendetwas Neues',
    fields: { workflowStatus: 'Irgendetwas Neues' }
  })), 'UNKNOWN_STATUS');
});

test('unbekannter Legacy-Status kann nur explizit und vollständig auditiert aufgelöst werden', () => {
  const legacy = order({
    status: 'completed',
    workflowStatus: 'Legacy Sonderablage',
    paymentStatus: 'Teilbezahlt',
    invoiceIdentity: {
      invoiceId: 'invoice-existing-identity',
      immutableMarker: 'bleibt'
    },
    fields: {
      workflowStatus: 'Legacy Sonderablage',
      savedWorkflowStatus: 'Alter Sonderstatus',
      paymentStatus: 'Teilbezahlt',
      orderNotes: 'Darf nicht verloren gehen'
    }
  });
  const before = clone(legacy);
  expectCode(() => domain.normalizeOrder(legacy), 'UNKNOWN_STATUS');
  expectCode(() => domain.resolveOrderStatus(legacy, 'Fertigung', {}), 'MISSING_OPERATION_ID');
  expectCode(() => domain.resolveOrderStatus(legacy, 'Fertigung', {
    operationId: 'resolve-legacy'
  }), 'MISSING_ACTOR');
  expectCode(() => domain.resolveOrderStatus(legacy, 'Fertigung', {
    operationId: 'resolve-legacy',
    actor: 'Nelly Krystek'
  }), 'RESOLUTION_REASON_REQUIRED');
  expectCode(() => domain.resolveOrderStatus(legacy, 'In Fertigung', {
    operationId: 'resolve-legacy',
    actor: 'Nelly Krystek',
    reason: 'Manuelle Prüfung'
  }), 'CANONICAL_STATUS_REQUIRED');

  const resolved = domain.resolveOrderStatus(legacy, 'Fertigung', {
    operationId: 'resolve-legacy',
    actor: 'Nelly Krystek',
    reason: 'Papierakte geprüft und Fertigungsstand bestätigt.',
    at: '2026-08-21T10:15:00.000Z',
    records: { active: [legacy], trash: [] }
  });
  assert.deepEqual(legacy, before);
  assert.equal(resolved.workflowStatus, 'Fertigung');
  assert.equal(resolved.data.fields.workflowStatus, 'Fertigung');
  assert.equal(resolved.data.fields.savedWorkflowStatus, 'Fertigung');
  assert.equal(resolved.status, 'completed');
  assert.equal(resolved.paymentStatus, 'Teilbezahlt');
  assert.equal(resolved.data.fields.paymentStatus, 'Teilbezahlt');
  assert.equal(resolved.data.fields.orderNotes, 'Darf nicht verloren gehen');
  assert.deepEqual(resolved.invoiceIdentity, legacy.invoiceIdentity);
  assert.equal(resolved.auditTrail.length, 1);
  const event = resolved.auditTrail[0];
  assert.equal(event.action, 'status-consistency-resolved');
  assert.equal(event.from, 'Unbekannt');
  assert.equal(event.to, 'Fertigung');
  assert.equal(event.actor, 'Nelly Krystek');
  assert.ok(event.rawStatusValues.some(entry =>
    entry.path === 'workflowStatus' && entry.value === 'Legacy Sonderablage'
  ));
  assert.ok(event.rawStatusValues.some(entry =>
    entry.path === 'data.fields.savedWorkflowStatus' && entry.value === 'Alter Sonderstatus'
  ));

  const normalizedAgain = domain.normalizeOrder(JSON.parse(JSON.stringify(resolved)));
  assert.equal(normalizedAgain.auditTrail.length, 1);
  const replayed = domain.resolveOrderStatus(normalizedAgain, 'Fertigung', {
    operationId: 'resolve-legacy',
    actor: 'Nelly Krystek',
    reason: 'Papierakte geprüft und Fertigungsstand bestätigt.',
    at: '2026-08-22T10:15:00.000Z'
  });
  assert.deepEqual(replayed.auditTrail, resolved.auditTrail);
  expectCode(() => domain.resolveOrderStatus(replayed, 'Abholbereit', {
    operationId: 'resolve-legacy',
    actor: 'Nelly Krystek',
    reason: 'Andere Verwendung'
  }), 'OPERATION_ID_REUSED');
  expectCode(() => domain.resolveOrderStatus(replayed, 'Abholbereit', {
    operationId: 'resolve-already-clean',
    actor: 'Nelly Krystek',
    reason: 'Nicht erforderlich'
  }), 'STATUS_RESOLUTION_NOT_REQUIRED');
});

test('bekannte widersprüchliche Statusspiegel besitzen denselben expliziten Reparaturweg', () => {
  const inconsistent = order({
    status: 'completed',
    workflowStatus: 'Bestellt',
    fields: {
      workflowStatus: 'Entwurf',
      savedWorkflowStatus: 'In Anpassung'
    }
  });
  assert.equal(domain.requiresCorrection(inconsistent), true);
  const resolved = domain.resolveOrderStatus(inconsistent, 'Auftragsbestätigung', {
    operationId: 'resolve-conflicting-mirrors',
    actor: 'Nelly Krystek',
    reason: 'Auftragsakte und unterschriebene Bestätigung abgeglichen.',
    at: '2026-08-21T10:20:00.000Z',
    records: { active: [inconsistent], trash: [] }
  });
  assert.equal(resolved.workflowStatus, 'Auftragsbestätigung');
  assert.equal(resolved.data.fields.workflowStatus, 'Auftragsbestätigung');
  assert.equal(resolved.data.fields.savedWorkflowStatus, 'Auftragsbestätigung');
  assert.equal(resolved.auditTrail.filter(event =>
    event.action === 'status-consistency-resolved'
  ).length, 1);

  const progressed = transition(
    resolved,
    'Bestellt',
    'after-resolution-order-placed',
    'order-placed',
    { at: '2026-08-21T11:20:00.000Z' }
  );
  const progressedWithStaleMirror = clone(progressed);
  progressedWithStaleMirror.data.fields.workflowStatus = 'Auftragsbestätigung';
  const oldOperationRetried = domain.resolveOrderStatus(progressedWithStaleMirror, 'Auftragsbestätigung', {
    operationId: 'resolve-conflicting-mirrors',
    actor: 'Nelly Krystek',
    reason: 'Auftragsakte und unterschriebene Bestätigung abgeglichen.',
    at: '2026-08-21T12:20:00.000Z'
  });
  assert.equal(oldOperationRetried.workflowStatus, 'Bestellt');
  assert.equal(oldOperationRetried.auditTrail.filter(event =>
    event.action === 'status-consistency-resolved'
  ).length, 1);
  assert.ok(oldOperationRetried.auditTrail.some(event =>
    event.operationId === 'after-resolution-order-placed'
  ));
});

test('resolveOrderStatus ist für bereits konsistente Aufträge gesperrt', () => {
  const clean = domain.normalizeOrder(order());
  expectCode(() => domain.resolveOrderStatus(clean, 'Fertigung', {
    operationId: 'resolve-clean',
    actor: 'Nelly Krystek',
    reason: 'Soll nicht möglich sein'
  }), 'STATUS_RESOLUTION_NOT_REQUIRED');
});

test('normalizeOrder verwendet top-level als Single Source und mutiert die Eingabe nicht', () => {
  const source = order({
    status: 'completed',
    workflowStatus: 'Bestellt',
    fields: {
      workflowStatus: 'Entwurf',
      savedWorkflowStatus: 'In Anpassung',
      note: 'bleibt erhalten'
    }
  });
  const before = clone(source);
  const normalized = domain.normalizeOrder(source);
  assert.deepEqual(source, before);
  assert.equal(normalized.workflowStatus, 'Bestellt');
  assert.equal(normalized.data.fields.workflowStatus, 'Entwurf');
  assert.equal(normalized.data.fields.savedWorkflowStatus, 'In Anpassung');
  assert.equal(normalized.data.fields.note, 'bleibt erhalten');
  assert.equal(normalized.status, 'completed');
  assert.equal(normalized.paymentStatus, 'Offen');
  assert.equal(domain.requiresCorrection(source), true);
  assert.ok(domain.getConsistencyIssues(source).some(issue => issue.code === 'WORKFLOW_STATUS_CONFLICT'));
});

test('Legacy completed und draft haben rückwärtskompatible Fallbacks', () => {
  const completed = order({ workflowStatus: undefined, status: 'completed', fields: { workflowStatus: undefined } });
  delete completed.workflowStatus;
  delete completed.data.fields.workflowStatus;
  assert.equal(domain.getWorkflowStatus(completed), 'Ausgeliefert');
  const draft = order({ workflowStatus: undefined, status: 'draft', fields: { workflowStatus: undefined } });
  delete draft.workflowStatus;
  delete draft.data.fields.workflowStatus;
  assert.equal(domain.getWorkflowStatus(draft), 'Entwurf');
});

test('erstmalige Normalisierung erzeugt genau einen idempotenten Baseline-Audit', () => {
  const legacy = order({
    status: 'completed',
    workflowStatus: 'Fertigung',
    fields: { workflowStatus: 'Fertigung' }
  });
  const first = domain.normalizeOrder(legacy);
  assert.equal(first.auditTrail.length, 1);
  assert.equal(first.auditTrail[0].action, 'baseline-normalized');
  assert.match(first.auditTrail[0].operationId, /^baseline-normalized:/);
  assert.match(first.auditTrail[0].reason, /Ausgangsstand/);
  assert.deepEqual(Object.keys(first.auditTrail[0]).sort(), [
    'action', 'actor', 'at', 'eventId', 'from', 'operationId', 'orderId', 'reason', 'to'
  ]);
  const second = domain.normalizeOrder(first);
  const reloaded = domain.normalizeOrder(JSON.parse(JSON.stringify(second)));
  assert.equal(second.auditTrail.length, 1);
  assert.equal(reloaded.auditTrail.length, 1);
  assert.deepEqual(reloaded.auditTrail, first.auditTrail);
});

test('Übergangsmatrix liefert nur explizit erlaubte Ziele', () => {
  assert.deepEqual(domain.allowedTransitions('Kostenvoranschlag'), [
    'Auftragsbestätigung',
    'Storniert'
  ]);
  assert.equal(domain.isTransitionAllowed('Bestellt', 'Fertigung', 'status-selected'), true);
  assert.equal(domain.isTransitionAllowed('Bestellt', 'Entwurf', 'status-selected'), false);
  assert.deepEqual(domain.allowedTransitions('Ausgeliefert'), ['Bezahlt', 'Storniert']);
});

test('KVA darf nur namentlich und mit quote-approved zum Auftrag werden', () => {
  const draft = domain.normalizeOrder(order());
  const quote = transition(draft, 'Kostenvoranschlag', 'op-quote', 'quote-created');
  assert.equal(quote.workflowStatus, 'Kostenvoranschlag');
  assert.equal(quote.data.fields.quoteApprovedBy, '');
  expectCode(() => transition(
    quote,
    'Auftragsbestätigung',
    'op-approve-bad-action',
    'status-selected',
    { approvedBy: 'Nelly Krystek' }
  ), 'ACTION_NOT_ALLOWED');
  expectCode(() => transition(
    quote,
    'Auftragsbestätigung',
    'op-approve-no-name',
    'quote-approved'
  ), 'APPROVAL_REQUIRED');
  const approved = transition(
    quote,
    'Auftragsbestätigung',
    'op-approve',
    'quote-approved',
    { approvedBy: 'Nelly Krystek', at: '2026-08-21T10:00:00.000Z' }
  );
  assert.equal(approved.workflowStatus, 'Auftragsbestätigung');
  assert.equal(approved.data.fields.quoteApprovedBy, 'Nelly Krystek');
  assert.equal(approved.quoteApproval.approvedBy, 'Nelly Krystek');
  assert.equal(approved.completedAt, '2026-08-21T10:00:00.000Z');
});

test('Rücksprung ist nur als begründete status-correction erlaubt', () => {
  const confirmed = transition(
    domain.normalizeOrder(order()),
    'Auftragsbestätigung',
    'op-confirm',
    'order-confirmed'
  );
  const ordered = transition(confirmed, 'Bestellt', 'op-order', 'order-placed');
  expectCode(() => transition(ordered, 'Entwurf', 'op-back', 'status-selected'), 'INVALID_TRANSITION');
  expectCode(() => domain.transitionOrder(ordered, 'Auftragsbestätigung', {
    operationId: 'op-correct-no-reason',
    action: 'status-correction',
    actor: 'Testperson',
    reason: ''
  }), 'CORRECTION_REASON_REQUIRED');
  const corrected = domain.transitionOrder(ordered, 'Auftragsbestätigung', {
    operationId: 'op-correct',
    action: 'status-correction',
    actor: 'Testperson',
    reason: 'Bestellung wurde irrtümlich markiert.',
    at: '2026-08-21T10:30:00.000Z'
  });
  assert.equal(corrected.workflowStatus, 'Auftragsbestätigung');
  assert.equal(corrected.auditTrail.at(-1).action, 'status-correction');
  assert.equal(corrected.auditTrail.at(-1).reason, 'Bestellung wurde irrtümlich markiert.');
  expectCode(() => transition(ordered, 'Fertigung', 'op-wrong', 'delivered'), 'ACTION_NOT_ALLOWED');
  expectCode(() => domain.transitionOrder(ordered, 'Fertigung', {
    action: 'status-selected',
    actor: 'Testperson'
  }), 'MISSING_OPERATION_ID');
});

test('Hausbesuch wird fachlich ausgeliefert; Zahlung bleibt eine getrennte Dimension', () => {
  const visitDraft = domain.normalizeOrder(order({
    paymentStatus: 'Bezahlt',
    fields: {
      workflowStatus: 'Entwurf',
      paymentStatus: 'Bezahlt',
      orderType: 'Hausbesuch'
    }
  }));
  expectCode(() => transition(
    visitDraft,
    'Ausgeliefert',
    'visit-wrong-action',
    'status-selected'
  ), 'ACTION_NOT_ALLOWED');
  const deliveredFromDraft = transition(
    visitDraft,
    'Ausgeliefert',
    'visit-completed-direct',
    'house-visit-completed'
  );
  assert.equal(deliveredFromDraft.workflowStatus, 'Ausgeliefert');
  assert.equal(deliveredFromDraft.paymentStatus, 'Bezahlt');
  assert.equal(deliveredFromDraft.completedAt, '2026-08-21T09:00:00.000Z');
  assert.equal(deliveredFromDraft.auditTrail.at(-1).action, 'house-visit-completed');

  const confirmed = transition(
    domain.normalizeOrder(order({ fields: { orderType: 'Hausbesuch' } })),
    'Auftragsbestätigung',
    'visit-confirmed',
    'order-confirmed'
  );
  const deliveredFromConfirmation = transition(
    confirmed,
    'Ausgeliefert',
    'visit-completed-confirmed',
    'house-visit-completed'
  );
  assert.equal(deliveredFromConfirmation.workflowStatus, 'Ausgeliefert');

  const unpaidDraft = domain.normalizeOrder(order({
    id: 'house-paid-separately',
    paymentStatus: 'Offen',
    fields: { orderType: 'Hausbesuch', paymentStatus: 'Offen' }
  }));
  expectCode(() => transition(
    unpaidDraft,
    'Bezahlt',
    'visit-paid-direct',
    'house-visit-completed'
  ), 'INVALID_TRANSITION');
  const delivered = transition(unpaidDraft, 'Ausgeliefert', 'visit-delivered', 'house-visit-completed');
  const paid = domain.transitionOrder(delivered, 'Bezahlt', {
    operationId: 'visit-payment-recorded',
    action: 'status-selected',
    actor: 'Testperson',
    at: '2026-08-21T10:00:00.000Z'
  });
  assert.equal(paid.workflowStatus, 'Bezahlt');
  assert.equal(paid.paymentStatus, 'Offen');
  assert.equal(paid.data.fields.workflowStatus, 'Bezahlt');
  assert.equal(paid.data.fields.paymentStatus, 'Offen');
});

test('house-visit-completed deckt alle nichtterminalen echten Hausbesuchsstatus ab', () => {
  const allowedSources = [
    'Entwurf',
    'Auftragsbestätigung',
    'Bestellt',
    'Fertigung',
    'Abholbereit',
    'Versand'
  ];
  allowedSources.forEach((sourceStatus, index) => {
    const source = domain.normalizeOrder(order({
      id: 'house-status-' + index,
      status: sourceStatus === 'Entwurf' ? 'draft' : 'completed',
      workflowStatus: sourceStatus,
      fields: {
        workflowStatus: sourceStatus,
        orderType: 'Hausbesuch'
      }
    }));
    const delivered = transition(
      source,
      'Ausgeliefert',
      'house-completed-from-' + index,
      'house-visit-completed'
    );
    assert.equal(delivered.workflowStatus, 'Ausgeliefert', sourceStatus);
    assert.equal(delivered.auditTrail.at(-1).from, sourceStatus);
    assert.equal(delivered.auditTrail.at(-1).action, 'house-visit-completed');
  });

  const quote = domain.normalizeOrder(order({
    status: 'completed',
    workflowStatus: 'Kostenvoranschlag',
    fields: {
      workflowStatus: 'Kostenvoranschlag',
      orderType: 'Hausbesuch'
    }
  }));
  expectCode(() => transition(
    quote,
    'Ausgeliefert',
    'house-quote-must-be-approved',
    'house-visit-completed'
  ), 'INVALID_TRANSITION');

  const cancelledLegacy = order({
    status: 'completed',
    workflowStatus: 'cancelled',
    fields: { workflowStatus: 'cancelled', orderType: 'Hausbesuch' }
  });
  assert.equal(domain.getWorkflowStatus(domain.normalizeOrder(cancelledLegacy)), 'Storniert');
  assert.deepEqual(domain.allowedTransitions('Ausgeliefert'), ['Bezahlt', 'Storniert']);

  assert.equal(domain.isTransitionAllowed('Entwurf', 'Ausgeliefert', 'status-selected'), false);
  assert.equal(domain.isTransitionAllowed('Auftragsbestätigung', 'Ausgeliefert', 'status-selected'), false);
  assert.equal(domain.isTransitionAllowed('Bestellt', 'Ausgeliefert', 'status-selected'), false);
  assert.equal(domain.isTransitionAllowed('Fertigung', 'Ausgeliefert', 'status-selected'), false);
  assert.equal(domain.isTransitionAllowed('Abholbereit', 'Ausgeliefert', 'status-selected'), true);
  assert.equal(domain.isTransitionAllowed('Versand', 'Ausgeliefert', 'status-selected'), true);

  const nonVisit = domain.normalizeOrder(order({
    status: 'completed',
    workflowStatus: 'Bestellt',
    fields: {
      workflowStatus: 'Bestellt',
      orderType: 'Brille'
    }
  }));
  expectCode(() => transition(
    nonVisit,
    'Ausgeliefert',
    'non-visit-special-action',
    'house-visit-completed'
  ), 'ACTION_NOT_ALLOWED');
});

test('Bezahlt ist ein idempotenter Auftragsstatus; Zahlungsbuchungen bleiben getrennt', () => {
  const delivered = domain.normalizeOrder(order({
    status: 'completed',
    workflowStatus: 'Ausgeliefert',
    paymentStatus: 'Offen',
    fields: {
      workflowStatus: 'Ausgeliefert',
      paymentStatus: 'Offen'
    }
  }));
  expectCode(() => domain.transitionOrder(delivered, 'Bezahlt', {}), 'MISSING_OPERATION_ID');
  expectCode(() => domain.transitionOrder(delivered, 'Bezahlt', {
    operationId: 'payment-wrong-action',
    action: 'delivered',
    actor: 'Testperson'
  }), 'ACTION_NOT_ALLOWED');
  const paid = domain.transitionOrder(delivered, 'Bezahlt', {
    operationId: 'payment-recorded-once',
    action: 'status-selected',
    actor: 'Testperson',
    reason: 'Kartenzahlung bestätigt',
    at: '2026-08-22T10:00:00.000Z'
  });
  assert.equal(paid.workflowStatus, 'Bezahlt');
  assert.equal(paid.paymentStatus, 'Offen');
  assert.equal(paid.auditTrail.at(-1).to, 'Bezahlt');
  const replayed = domain.transitionOrder(JSON.parse(JSON.stringify(paid)), 'Bezahlt', {
    operationId: 'payment-recorded-once',
    action: 'status-selected',
    actor: 'Testperson',
    at: '2026-08-22T11:00:00.000Z'
  });
  assert.equal(replayed.auditTrail.length, paid.auditTrail.length);
  assert.equal(replayed.paidAt, paid.paidAt);
});

test('Kontaktlinsenauftrag darf nur mit contact-order-placed direkt bestellt werden', () => {
  const contactDraft = domain.normalizeOrder(order({
    fields: {
      workflowStatus: 'Entwurf',
      orderType: 'Kontaktlinsen'
    }
  }));
  expectCode(() => transition(
    contactDraft,
    'Bestellt',
    'contact-wrong-action',
    'status-selected'
  ), 'ACTION_NOT_ALLOWED');
  const placed = transition(
    contactDraft,
    'Bestellt',
    'contact-order-direct',
    'contact-order-placed'
  );
  assert.equal(placed.workflowStatus, 'Bestellt');
  assert.equal(placed.completedAt, '2026-08-21T09:00:00.000Z');
  assert.equal(placed.auditTrail.at(-1).action, 'contact-order-placed');
});

test('Statusoperation ist über operationId auch nach JSON-Roundtrip idempotent', () => {
  const confirmed = transition(
    domain.normalizeOrder(order()),
    'Auftragsbestätigung',
    'op-confirm-idempotent',
    'order-confirmed'
  );
  const count = confirmed.auditTrail.length;
  const duplicateClick = domain.transitionOrder(
    JSON.parse(JSON.stringify(confirmed)),
    'Auftragsbestätigung',
    {
      operationId: 'op-confirm-idempotent',
      action: 'order-confirmed',
      actor: 'Testperson',
      at: '2026-08-21T11:00:00.000Z'
    }
  );
  assert.equal(duplicateClick.auditTrail.length, count);
  assert.deepEqual(duplicateClick.auditTrail, confirmed.auditTrail);
  expectCode(() => transition(
    confirmed,
    'Bestellt',
    'op-confirm-idempotent',
    'order-placed'
  ), 'OPERATION_ID_REUSED');
});

test('Szenario A und D: Speichern und Reload erhalten Kundenbezug und Status', () => {
  const created = domain.normalizeOrder(order());
  const confirmed = transition(created, 'Auftragsbestätigung', 'scenario-a-confirm', 'order-confirmed');
  const persisted = JSON.parse(JSON.stringify(confirmed));
  const reopened = domain.normalizeOrder(persisted);
  assert.equal(reopened.id, created.id);
  assert.equal(domain.getCustomerReference(reopened), 'K-00471');
  assert.equal(reopened.workflowStatus, 'Auftragsbestätigung');
  assert.deepEqual(reopened.auditTrail, confirmed.auditTrail);
});

test('Szenario E und F: Inhaltsupdates ändern weder Status noch Identität oder Audit', () => {
  const confirmed = transition(
    domain.normalizeOrder(order()),
    'Auftragsbestätigung',
    'scenario-e-confirm',
    'order-confirmed'
  );
  const updated = domain.saveOrderContent(confirmed, {
    order: {
      workflowStatus: 'Entwurf',
      status: 'draft',
      customFlag: true
    },
    fields: {
      orderNotes: 'Neue Notiz',
      workflowStatus: 'Entwurf',
      paymentStatus: 'Bezahlt'
    }
  }, { at: '2026-08-21T12:00:00.000Z' });
  assert.equal(updated.id, confirmed.id);
  assert.equal(updated.workflowStatus, 'Auftragsbestätigung');
  assert.equal(updated.status, 'completed');
  assert.equal(updated.paymentStatus, 'Offen');
  assert.equal(updated.data.fields.orderNotes, 'Neue Notiz');
  assert.equal(updated.customFlag, true);
  assert.deepEqual(updated.auditTrail, confirmed.auditTrail);
  const savedAgain = domain.saveOrderContent(updated, {
    fields: { orderNotes: 'Neue Notiz' }
  }, { at: '2026-08-21T12:00:00.000Z' });
  assert.equal(savedAgain.id, updated.id);
  assert.equal(savedAgain.auditTrail.length, updated.auditTrail.length);
  assert.equal(savedAgain.data.fields.orderNotes, 'Neue Notiz');
});

test('Szenario B und C: Duplikat ist neuer Auftrag desselben stabilen Kunden', () => {
  const source = transition(
    domain.normalizeOrder(order({
      status: 'completed',
      workflowStatus: 'Auftragsbestätigung',
      fields: {
        workflowStatus: 'Auftragsbestätigung',
        invoiceJson: JSON.stringify({ invoiceNo: 'R-00237', amount: 199 }),
        paymentStatus: 'Bezahlt',
        paymentPlanJson: '{"paid":true}',
        quoteApprovedBy: 'Alte Freigabe',
        quoteApprovedAt: '2026-08-20T10:00:00.000Z',
        shippingStatus: 'Versandt',
        trackingNumber: 'TRACK-OLD',
        customerSignatureData: 'data:image/png;base64,OLD'
      }
    })),
    'Bestellt',
    'source-order-placed',
    'order-placed'
  );
  const active = order({
    id: 'existing-10140',
    fields: { orderNo: '10140', customerNo: 'K-00999', customerMasterId: 'K-00999' }
  });
  const trash = order({
    id: 'trash-10141',
    status: 'recycle-bin',
    workflowStatus: 'Papierkorb',
    recycleBin: { previousWorkflowStatus: 'Auftragsbestätigung' },
    fields: { orderNo: '10141', customerNo: 'K-00888', customerMasterId: 'K-00888' }
  });
  const copy = domain.duplicateOrder(source, {
    operationId: 'duplicate-once',
    records: { active: [active], trash: [trash] },
    id: 'copy-1',
    at: '2026-08-22T08:30:00.000Z'
  });
  assert.equal(copy.id, 'copy-1');
  assert.equal(copy.data.recordId, 'copy-1');
  assert.equal(copy.data.fields.orderNo, undefined);
  assert.equal(copy.data.fields.draftNo, 'E-00001');
  assert.equal(copy.workflowStatus, 'Entwurf');
  assert.equal(copy.status, 'draft');
  assert.equal(copy.paymentStatus, 'Offen');
  assert.equal(domain.getCustomerReference(copy), 'K-00471');
  assert.equal(copy.data.fields.customerNo, source.data.fields.customerNo);
  assert.equal(copy.data.fields.invoiceJson, undefined);
  assert.equal(copy.data.fields.paymentPlanJson, undefined);
  assert.equal(copy.data.fields.quoteApprovedBy, undefined);
  assert.equal(copy.data.fields.shippingStatus, undefined);
  assert.equal(copy.data.fields.trackingNumber, undefined);
  assert.equal(copy.data.fields.customerSignatureData, undefined);
  assert.equal(copy.data.fields.deposit, '0');
  assert.equal(copy.auditTrail.length, 1);
  assert.equal(copy.auditTrail[0].action, 'baseline-normalized');
  assert.deepEqual(copy.duplication, {
    sourceOrderId: source.id,
    operationId: 'duplicate-once',
    createdAt: '2026-08-22T08:30:00.000Z'
  });
});

test('Reparaturstand exportiert keine Messwertvorschlagslogik', () => {
  assert.equal(domain.selectLatestMeasurementSources, undefined);
  assert.equal(domain.REFRACTION_SUGGESTION_FIELDS, undefined);
  assert.equal(domain.CENTERING_SUGGESTION_FIELDS, undefined);
});

test('Technische Kunden-ID und öffentliche Kundennummer bleiben beim Duplizieren getrennt', () => {
  const source = domain.normalizeOrder(order({
    customerId: 'customer-uuid-4711',
    customerMasterId: 'customer-uuid-4711',
    customerNo: 'K-00471',
    fields: {
      customerId: 'customer-uuid-4711',
      customerMasterId: 'customer-uuid-4711',
      customerNo: 'K-00471'
    }
  }));
  assert.deepEqual(domain.getCustomerIdentity(source), {
    customerId: 'customer-uuid-4711',
    customerNo: 'K-00471'
  });
  assert.equal(domain.getCustomerReference(source), 'customer-uuid-4711');
  const copy = domain.duplicateOrder(source, {
    operationId: 'duplicate-separated-customer-identity',
    records: [source],
    id: 'copy-separated-customer-identity',
    draftNo: 'E-00041',
    at: '2026-08-22T08:30:00.000Z'
  });
  assert.equal(copy.customerId, 'customer-uuid-4711');
  assert.equal(copy.customerMasterId, 'customer-uuid-4711');
  assert.equal(copy.customerNo, 'K-00471');
  assert.equal(copy.data.fields.customerId, 'customer-uuid-4711');
  assert.equal(copy.data.fields.customerMasterId, 'customer-uuid-4711');
  assert.equal(copy.data.fields.customerNo, 'K-00471');
  expectCode(() => domain.getCustomerIdentity(order({
    customerId: 'customer-uuid-left',
    fields: { customerId: 'customer-uuid-right' }
  })), 'CUSTOMER_REFERENCE_CONFLICT');
});

test('Szenario G: gleiche Duplikat-operationId erzeugt höchstens einen Auftrag', () => {
  const source = domain.normalizeOrder(order());
  const first = domain.duplicateOrder(source, {
    operationId: 'dup-idempotent',
    records: [source],
    id: 'copy-idempotent',
    draftNo: 'E-00041',
    at: '2026-08-22T09:00:00.000Z'
  });
  const second = domain.duplicateOrder(source, {
    operationId: 'dup-idempotent',
    records: [source, JSON.parse(JSON.stringify(first))],
    id: 'would-have-been-another-id',
    draftNo: 'E-00099',
    at: '2026-08-22T10:00:00.000Z'
  });
  assert.equal(second.id, first.id);
  assert.equal(second.data.fields.draftNo, first.data.fields.draftNo);
  assert.deepEqual(second.duplication, first.duplication);
  const third = domain.duplicateOrder(source, {
    operationId: 'dup-conscious-second',
    records: [source, first],
    id: 'copy-second',
    at: '2026-08-22T10:00:00.000Z'
  });
  assert.notEqual(third.id, first.id);
  assert.notEqual(third.data.fields.draftNo, first.data.fields.draftNo);
});

test('Duplizieren ohne stabile Kundenreferenz wird nicht als Kundenanlage missverstanden', () => {
  const source = order({ fields: { customerNo: '', customerMasterId: '' } });
  expectCode(() => domain.duplicateOrder(source, {
    operationId: 'dup-without-customer',
    records: []
  }), 'MISSING_CUSTOMER_REFERENCE');
});

test('öffentliche Nummern reservieren aktive und Papierkorb-Datensätze', () => {
  const active = order({ id: 'a', fields: { orderNo: '10140', customerNo: 'K-00001', customerMasterId: 'K-00001' } });
  const trash = order({ id: 't', fields: { orderNo: '10142', customerNo: 'K-00002', customerMasterId: 'K-00002' } });
  assert.equal(domain.allocatePublicNumber('order', { active: [active], trash: [trash] }), '10143');
  const invoiceActive = order({
    id: 'ia',
    fields: { invoiceJson: JSON.stringify({ invoiceNo: 'R-00237' }) }
  });
  const invoiceTrash = order({
    id: 'it',
    fields: { invoiceJson: JSON.stringify({ invoiceNo: 'R-00239' }) }
  });
  assert.equal(domain.allocatePublicNumber('invoice', { active: [invoiceActive], trash: [invoiceTrash] }), 'R-00240');
  assert.equal(domain.allocatePublicNumber('draft', []), 'E-00001');
  assert.equal(domain.allocatePublicNumber('quote', []), 'KVA-00001');
  const customerOrderOne = order({
    id: 'customer-order-one',
    fields: { customerNo: 'K-00201', customerMasterId: 'K-00201' }
  });
  const customerOrderTwo = order({
    id: 'customer-order-two',
    fields: { customerNo: 'K-00201', customerMasterId: 'K-00201' }
  });
  assert.equal(domain.allocatePublicNumber('customer', [customerOrderOne, customerOrderTwo]), 'K-00202');

  const canonicalCustomerOrder = order({
    id: 'customer-order-canonical',
    customerId: 'customer-uuid-201',
    fields: {
      customerId: 'customer-uuid-201',
      customerNo: 'K-00201',
      customerMasterId: 'customer-uuid-201'
    }
  });
  assert.equal(
    domain.allocatePublicNumber('customer', [customerOrderOne, canonicalCustomerOrder]),
    'K-00202'
  );
  const conflictingCanonicalCustomer = order({
    id: 'customer-order-conflicting-canonical',
    customerId: 'customer-uuid-other',
    fields: {
      customerId: 'customer-uuid-other',
      customerNo: 'K-00201',
      customerMasterId: 'customer-uuid-other'
    }
  });
  expectCode(() => domain.allocatePublicNumber('customer', [
    canonicalCustomerOrder,
    conflictingCanonicalCustomer
  ]), 'DUPLICATE_PUBLIC_NUMBER');
});

test('bestehende doppelte öffentliche Nummern werden vor weiterer Vergabe gemeldet', () => {
  const first = order({ id: 'number-a', fields: { orderNo: '10140' } });
  const second = order({ id: 'number-b', fields: { orderNo: '10140' } });
  expectCode(() => domain.allocatePublicNumber('order', {
    active: [first],
    trash: [second]
  }), 'DUPLICATE_PUBLIC_NUMBER');
  assert.equal(domain.allocatePublicNumber('order', {
    active: [first],
    trash: [second]
  }, { allowExistingConflicts: true }), '10141');
  expectCode(() => domain.allocatePublicNumber('unknown', []), 'UNSUPPORTED_NUMBER_KIND');
});

test('Rechnungsidentität ist nummerneindeutig, operationId-idempotent und snapshotfest', () => {
  const source = transition(
    domain.normalizeOrder(order()),
    'Auftragsbestätigung',
    'invoice-source-confirm',
    'order-confirmed'
  );
  const existingInvoice = order({
    id: 'invoice-existing',
    fields: { invoiceJson: JSON.stringify({ invoiceNo: 'R-00237' }) }
  });
  const invoiced = domain.ensureInvoiceIdentity(source, {
    operationId: 'invoice-create-once',
    records: [source, existingInvoice],
    at: '2026-08-22T11:00:00.000Z',
    snapshot: {
      recipient: 'Max Mustermann',
      gross: 199,
      positions: [{ label: 'Brille', quantity: 1 }]
    }
  });
  assert.deepEqual(Object.keys(invoiced.invoiceIdentity).sort(), [
    'createdAt',
    'invoiceId',
    'invoiceNo',
    'operationId',
    'orderId',
    'snapshot',
    'snapshotHash'
  ]);
  assert.equal(invoiced.invoiceIdentity.invoiceNo, 'R-00238');
  assert.equal(domain.verifyInvoiceIdentity(invoiced), true);
  const changedContent = domain.saveOrderContent(invoiced, {
    fields: { totalPrice: '999.00' }
  }, { at: '2026-08-22T12:00:00.000Z' });
  assert.equal(changedContent.invoiceIdentity.snapshot.gross, 199);
  assert.equal(domain.verifyInvoiceIdentity(changedContent), true);
  const replayed = domain.ensureInvoiceIdentity(
    JSON.parse(JSON.stringify(changedContent)),
    {
      operationId: 'invoice-create-once',
      records: [existingInvoice],
      at: '2026-08-23T12:00:00.000Z'
    }
  );
  assert.deepEqual(replayed.invoiceIdentity, changedContent.invoiceIdentity);
  const tampered = JSON.parse(JSON.stringify(replayed));
  tampered.invoiceIdentity.snapshot.gross = 1;
  expectCode(() => domain.ensureInvoiceIdentity(tampered, {
    operationId: 'invoice-create-once',
    records: []
  }), 'INVOICE_SNAPSHOT_TAMPERED');

  const otherOrder = transition(
    domain.normalizeOrder(order({ id: 'invoice-other-order', fields: { orderNo: '10142' } })),
    'Auftragsbestätigung',
    'invoice-other-confirm',
    'order-confirmed'
  );
  expectCode(() => domain.ensureInvoiceIdentity(otherOrder, {
    operationId: 'invoice-other-create',
    invoiceId: invoiced.invoiceIdentity.invoiceId,
    records: [invoiced],
    invoiceNo: 'R-00239',
    snapshot: { recipient: 'Andere Person', gross: 20 }
  }), 'DUPLICATE_INVOICE_ID');
  expectCode(() => domain.ensureInvoiceIdentity(invoiced, {
    operationId: 'invoice-create-once',
    invoiceId: 'invoice-reassigned-illegally',
    records: []
  }), 'INVOICE_IDENTITY_CONFLICT');
});

test('Rechnungsnummer-Korrektur hält Snapshot, Status und Audit konsistent', () => {
  const source = transition(domain.normalizeOrder(order()), 'Auftragsbestätigung', 'invoice-correction-confirm', 'order-confirmed');
  const invoice = { invoiceNo: 'R-00292', items: [{ description: 'Brille', quantity: 1, unitPrice: 199 }] };
  const identified = domain.ensureInvoiceIdentity(source, { operationId: 'invoice-correction-create', records: [source], invoiceNo: invoice.invoiceNo, snapshot: invoice });
  identified.data.fields.invoiceJson = JSON.stringify(invoice);
  identified.data.fields.paymentLedgerJson = '[{"bookingId":"booking-1"}]';
  const before = clone(identified);
  const corrected = domain.correctInvoiceNumber(identified, 'R-00293', [identified], '2026-11-24T10:00:00.000Z');
  assert.equal(corrected.invoiceIdentity.invoiceNo, 'R-00293');
  assert.equal(corrected.invoiceIdentity.snapshot.invoiceNo, 'R-00293');
  assert.equal(JSON.parse(corrected.data.fields.invoiceJson).invoiceNo, 'R-00293');
  assert.equal(domain.verifyInvoiceIdentity(corrected), true);
  assert.equal(corrected.data.fields.paymentLedgerJson, before.data.fields.paymentLedgerJson);
  assert.equal(corrected.workflowStatus, before.workflowStatus);
  assert.equal(corrected.auditTrail.at(-1).from, 'R-00292');
  assert.equal(before.invoiceIdentity.invoiceNo, 'R-00292');
  expectCode(() => domain.correctInvoiceNumber(corrected, 'R-00294', [corrected, order({ id: 'other-invoice', fields: { invoiceJson: JSON.stringify({ invoiceNo: 'R-00294' }) } })]), 'DUPLICATE_PUBLIC_NUMBER');
});

test('Kundennummer-Korrektur erhält Rechnung und Auftragsidentität', () => {
  const source = transition(domain.normalizeOrder(order()), 'Auftragsbestätigung', 'customer-number-confirm', 'order-confirmed');
  const invoice = { invoiceNo: 'R-00292', customerNo: 'K-00471', items: [{ description: 'Brille', quantity: 1, unitPrice: 199 }] };
  const identified = domain.ensureInvoiceIdentity(source, { operationId: 'customer-number-invoice', records: [source], invoiceNo: invoice.invoiceNo, snapshot: invoice });
  identified.data.fields.invoiceJson = JSON.stringify(invoice);
  identified.data.fields.customerMasterId = 'K-00471';
  const before = clone(identified);
  const corrected = domain.correctOrderCustomerNumber(identified, 'K-00471', 'K-00500', '2026-11-24T11:00:00.000Z');
  assert.equal(corrected.id, before.id);
  assert.equal(corrected.data.fields.customerNo, 'K-00500');
  assert.equal(corrected.data.fields.customerMasterId, 'K-00500');
  assert.equal(JSON.parse(corrected.data.fields.invoiceJson).customerNo, 'K-00500');
  assert.equal(corrected.invoiceIdentity.snapshot.customerNo, 'K-00500');
  assert.equal(domain.verifyInvoiceIdentity(corrected), true);
  assert.equal(corrected.invoiceIdentity.invoiceNo, 'R-00292');
  assert.equal(corrected.auditTrail.at(-1).action, 'customer-number-corrected');
  assert.equal(before.data.fields.customerNo, 'K-00471');
  const imported=clone(identified);
  imported.data.fields.customerMasterId='customer-technical-1';
  const importedCorrected=domain.correctOrderCustomerNumber(imported, 'K-00471', 'K-00500');
  assert.equal(importedCorrected.data.fields.customerMasterId, 'customer-technical-1');
});

test('konfliktfreier Dreiwege-Merge kombiniert Inhalt und Statusfortschritt', () => {
  const base = transition(
    domain.normalizeOrder(order()),
    'Auftragsbestätigung',
    'merge-confirm',
    'order-confirmed'
  );
  const local = domain.saveOrderContent(base, {
    fields: { orderNotes: 'Lokale Notiz' }
  }, { at: '2026-08-22T13:00:00.000Z' });
  const remote = transition(
    base,
    'Bestellt',
    'merge-order-placed',
    'order-placed',
    { at: '2026-08-22T14:00:00.000Z' }
  );
  const result = domain.mergeOrder(base, local, remote);
  assert.deepEqual(result.conflicts, []);
  assert.ok(result.order);
  assert.equal(result.order.workflowStatus, 'Bestellt');
  assert.equal(result.order.data.fields.orderNotes, 'Lokale Notiz');
  assert.ok(result.order.auditTrail.some(event => event.operationId === 'merge-order-placed'));
});

test('Merge erkennt Inhaltskonflikte, divergente Statusstände und unbestätigte Rücksprünge', () => {
  const base = transition(
    domain.normalizeOrder(order()),
    'Auftragsbestätigung',
    'merge-base-confirm',
    'order-confirmed'
  );
  const localContent = domain.saveOrderContent(base, {
    fields: { orderNotes: 'Links' }
  }, { at: '2026-08-22T15:00:00.000Z' });
  const remoteContent = domain.saveOrderContent(base, {
    fields: { orderNotes: 'Rechts' }
  }, { at: '2026-08-22T15:30:00.000Z' });
  const contentResult = domain.mergeOrder(base, localContent, remoteContent);
  assert.equal(contentResult.order, null);
  assert.ok(contentResult.conflicts.some(conflict =>
    conflict.code === 'CONTENT_CONFLICT' && conflict.path.endsWith('orderNotes')
  ));

  const localStatus = transition(base, 'Bestellt', 'merge-left-status', 'order-placed');
  const remoteStatus = transition(localStatus, 'Fertigung', 'merge-right-status', 'production-started');
  const statusResult = domain.mergeOrder(base, localStatus, remoteStatus);
  assert.equal(statusResult.order, null);
  assert.ok(statusResult.conflicts.some(conflict => conflict.code === 'WORKFLOW_STATUS_CONFLICT'));

  const orderedBase = localStatus;
  const regressed = clone(orderedBase);
  regressed.workflowStatus = 'Auftragsbestätigung';
  regressed.data.fields.workflowStatus = 'Auftragsbestätigung';
  const regression = domain.mergeOrder(orderedBase, regressed, orderedBase);
  assert.equal(regression.order, null);
  assert.ok(regression.conflicts.some(conflict => conflict.code === 'STATUS_REGRESSION'));
});

test('Merge übernimmt eine explizit auditierte Statuskorrektur', () => {
  const confirmed = transition(domain.normalizeOrder(order()), 'Auftragsbestätigung', 'm-c-1', 'order-confirmed');
  const ordered = transition(confirmed, 'Bestellt', 'm-c-2', 'order-placed');
  const corrected = domain.transitionOrder(ordered, 'Auftragsbestätigung', {
    operationId: 'm-c-3',
    action: 'status-correction',
    actor: 'Testperson',
    reason: 'Falscher Klick',
    at: '2026-08-22T17:00:00.000Z'
  });
  const result = domain.mergeOrder(ordered, corrected, ordered);
  assert.deepEqual(result.conflicts, []);
  assert.equal(result.order.workflowStatus, 'Auftragsbestätigung');
});

test('Merge erkennt eine doppelt anders verwendete operationId', () => {
  const base = domain.normalizeOrder(order());
  const local = transition(base, 'Auftragsbestätigung', 'same-operation', 'order-confirmed');
  const remote = clone(local);
  const event = remote.auditTrail.find(item => item.operationId === 'same-operation');
  event.actor = 'Andere Person';
  const conflicts = domain.detectMergeConflicts(base, local, remote);
  assert.ok(conflicts.some(conflict => conflict.code === 'OPERATION_ID_CONFLICT'));
});

let failed = 0;
for (const entry of tests) {
  try {
    entry.fn();
    process.stdout.write('PASS  ' + entry.name + '\n');
  } catch (error) {
    failed += 1;
    process.stderr.write('FAIL  ' + entry.name + '\n');
    process.stderr.write((error && error.stack ? error.stack : String(error)) + '\n');
  }
}

process.stdout.write('\n' + (tests.length - failed) + '/' + tests.length + ' Tests erfolgreich.\n');
if (failed) process.exitCode = 1;
