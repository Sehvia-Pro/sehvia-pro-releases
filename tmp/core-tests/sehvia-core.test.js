'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');

const modulePath = path.resolve(__dirname, '../../browser_test_merge_31042/sehvia-core.js');
const coreModule = require(modulePath);
const tests = [];
let successfulReloadChecks = 0;

function createReloadCheckedStore(initialState) {
  const innerStore = arguments.length === 0
    ? coreModule.createStore()
    : coreModule.createStore(initialState);
  return {
    execute(cmd) {
      const result = innerStore.execute(cmd);
      coreModule.createStore(innerStore.getState());
      successfulReloadChecks += 1;
      return result;
    },
    getState: innerStore.getState.bind(innerStore),
    getEntity: innerStore.getEntity.bind(innerStore)
  };
}

const core = Object.assign({}, coreModule, {
  createStore: createReloadCheckedStore
});

const ACTOR = Object.freeze({ id: 'employee-001', source: 'USER' });
const BASE_TIME = '2026-08-22T08:00:00.000Z';

function test(name, fn) {
  tests.push({ name, fn });
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== 'object') return value;
  const result = {};
  Object.keys(value).sort().forEach(key => {
    result[key] = canonical(value[key]);
  });
  return result;
}

function stateBytes(store) {
  return JSON.stringify(canonical(store.getState()));
}

function paymentLedger(store, invoiceId) {
  const ledger = store.getEntity('paymentLedgers', invoiceId);
  assert.ok(ledger, 'Payment-Ledger fuer ' + invoiceId + ' fehlt');
  return ledger;
}

function command(type, payload, expectedVersion, id, overrides) {
  return Object.assign({
    type,
    commandId: id,
    correlationId: 'corr-' + id,
    actor: clone(ACTOR),
    expectedVersion,
    occurredAt: BASE_TIME,
    payload: clone(payload)
  }, overrides || {});
}

function expectCode(fn, code, expectedDetails) {
  assert.throws(fn, error => {
    assert.equal(error && error.name, 'DomainError');
    assert.equal(error && error.code, code);
    assert.ok(error && error.details && typeof error.details === 'object');
    if (expectedDetails) {
      Object.entries(expectedDetails).forEach(([key, value]) => {
        assert.deepEqual(error.details[key], value, 'error.details.' + key);
      });
    }
    return true;
  });
}

function expectInvalidInitialState(initialState, label) {
  try {
    expectCode(() => core.createStore(initialState), 'INVALID_INITIAL_STATE');
  } catch (error) {
    error.message = label + ': ' + error.message;
    throw error;
  }
}

function expectAtomicError(store, cmd, code, expectedDetails) {
  const before = stateBytes(store);
  expectCode(() => store.execute(cmd), code, expectedDetails);
  assert.equal(stateBytes(store), before, code + ' muss atomar sein');
}

function assertResult(result, cmd, kind, id, version) {
  assert.equal(result.ok, true);
  assert.equal(result.commandId, cmd.commandId);
  assert.equal(result.type, cmd.type);
  assert.equal(result.entity.kind, kind);
  assert.equal(result.entity.id, id);
  assert.equal(result.entity.version, version);
  assert.ok(Number.isSafeInteger(result.stateVersion));
  assert.ok(Array.isArray(result.auditEventIds));
  assert.ok(result.auditEventIds.length >= 1);
  assert.ok(result.data && typeof result.data === 'object');
}

function customer(id, number, overrides) {
  return Object.assign({
    customer_id: id,
    customer_number: number,
    person_or_organisation_type: 'PERSON',
    salutation: 'Frau',
    first_name: 'Nelly',
    last_name: 'Krystek',
    birth_date: '1990-04-12',
    addresses: [{
      customer_address_id: 'address-' + id,
      kind: 'BILLING',
      street: 'Untere Eichstaedtstrasse',
      house_number: '12',
      postal_code: '04299',
      city: 'Leipzig',
      country_code: 'DE',
      is_primary: true
    }],
    contact_points: [{
      contact_point_id: 'email-' + id,
      kind: 'EMAIL',
      display_value: 'nelly@example.test',
      normalized_value: 'nelly@example.test',
      is_primary: true
    }]
  }, overrides || {});
}

function appointment(id, number, customerId, overrides) {
  return Object.assign({
    appointment_id: id,
    appointment_number: number,
    customer_id: customerId,
    appointment_service_id: 'service-refraction',
    appointment_location_id: 'location-store',
    start_at: '2026-09-01T08:00:00.000Z',
    end_at: '2026-09-01T09:00:00.000Z',
    timezone: 'Europe/Berlin',
    notes: 'Domain-Test',
    source: 'LOCAL'
  }, overrides || {});
}

function orderItem(id, overrides) {
  return Object.assign({
    order_item_id: id,
    item_type: 'FRAME',
    product_id: 'product-frame-1',
    description_snapshot: 'SehVia Testfassung',
    quantity: 1,
    unit: 'PIECE',
    unit_price_minor: 11900,
    currency: 'EUR',
    tax_profile_id: 'vat-de-19',
    configuration_snapshot: { brand: 'SehVia', model_number: 'T-100' },
    line_total_minor: 11900
  }, overrides || {});
}

function totals(overrides) {
  return Object.assign({
    currency: 'EUR',
    subtotal_minor: 10000,
    tax_total_minor: 1900,
    grand_total_minor: 11900
  }, overrides || {});
}

function revision(id, number, overrides) {
  return Object.assign({
    order_revision_id: id,
    revision_number: number,
    commercial_snapshot: {
      currency: 'EUR',
      catalog_version: 'catalog-2026-08',
      captured_at: BASE_TIME
    },
    totals: totals(),
    items: [orderItem('item-' + id)],
    adjustments: []
  }, overrides || {});
}

function revisionItems(entityRevision) {
  return entityRevision.item_order.map(id => entityRevision.items[id]);
}

function revisionAdjustments(entityRevision) {
  return entityRevision.adjustment_order.map(id => entityRevision.adjustments[id]);
}

function revisionPayload(entityRevision, overrides) {
  return Object.assign({
    order_revision_id: entityRevision.order_revision_id,
    revision_number: entityRevision.revision_number,
    commercial_snapshot: clone(entityRevision.commercial_snapshot),
    order_refraction_snapshot: clone(entityRevision.order_refraction_snapshot),
    totals: clone(entityRevision.totals),
    items: clone(revisionItems(entityRevision)),
    adjustments: clone(revisionAdjustments(entityRevision))
  }, overrides || {});
}

function firstRevisionItem(entityRevision) {
  assert.ok(entityRevision.item_order.length > 0, 'Revision hat keine Position');
  return entityRevision.items[entityRevision.item_order[0]];
}

function fulfilmentProgress(order, flags) {
  const revisionId = order.confirmed_revision_id || order.active_revision_id;
  const revision = order.revisions[revisionId];
  const result = {};
  revision.item_order.forEach(itemId => {
    result[itemId] = Object.assign({
      procurement_required: false,
      ordered: false,
      in_production: false,
      ready: false,
      quality_checked: false
    }, flags || {});
  });
  return result;
}

function documentDraft(id, type, relatedType, relatedId, sourceRevisionId, overrides) {
  return Object.assign({
    document_id: id,
    document_type: type,
    related_entity_type: relatedType,
    related_entity_id: relatedId,
    source_revision_id: sourceRevisionId,
    document_revision: 1
  }, overrides || {});
}

function invoiceLine(id, orderId, revisionId, itemId, overrides) {
  return Object.assign({
    invoice_line_id: id,
    line_number: 1,
    source_order_id: orderId,
    source_order_revision_id: revisionId,
    source_order_item_id: itemId,
    description_snapshot: 'SehVia Testfassung',
    quantity: 1,
    unit: 'PIECE',
    unit_net_minor: 10000,
    tax_profile_snapshot: { code: 'vat-de-19', rate_basis_points: 1900 },
    net_total_minor: 10000,
    tax_total_minor: 1900,
    gross_total_minor: 11900
  }, overrides || {});
}

function invoiceDraft(id, customerId, orderId, revisionId, itemId, overrides) {
  return Object.assign({
    invoice_id: id,
    customer_id: customerId,
    currency: 'EUR',
    issuer_snapshot: {
      display_name: 'SehVia',
      structured_address: 'Papiermuehlstrasse 10A, 04299 Leipzig'
    },
    billing_party_snapshot: {
      display_name: 'Nelly Krystek',
      structured_address: 'Untere Eichstaedtstrasse 12, 04299 Leipzig'
    },
    tax_summary: {
      currency: 'EUR',
      profiles: [{ tax_profile: 'vat-de-19', net_minor: 10000, tax_minor: 1900 }],
      net_total_minor: 10000,
      tax_total_minor: 1900
    },
    subtotal_minor: 10000,
    tax_total_minor: 1900,
    grand_total_minor: 11900,
    issue_date: '2026-08-22',
    service_period_or_date: '2026-08-22',
    numbering_profile_id: 'numbering-de-2026-v1',
    lines: [invoiceLine('line-' + id, orderId, revisionId, itemId)]
  }, overrides || {});
}

function createCustomer(store, suffix) {
  const id = 'customer-' + suffix;
  const cmd = command('CREATE_CUSTOMER', {
    customer: customer(id, 'K-' + String(suffix).padStart(5, '0'))
  }, 0, 'create-customer-' + suffix);
  const result = store.execute(cmd);
  assertResult(result, cmd, 'customers', id, 1);
  return store.getEntity('customers', id);
}

function createAppointment(store, suffix, customerId, overrides) {
  const id = 'appointment-' + suffix;
  const cmd = command('CREATE_APPOINTMENT', {
    appointment: appointment(id, 'T-' + String(suffix).padStart(5, '0'), customerId, overrides)
  }, 0, 'create-appointment-' + suffix);
  const result = store.execute(cmd);
  assertResult(result, cmd, 'appointments', id, 1);
  return store.getEntity('appointments', id);
}

function createOrder(store, suffix, customerId, overrides) {
  const id = 'order-' + suffix;
  const rev = revision('revision-' + suffix + '-1', 1, overrides && overrides.revision);
  const payload = Object.assign({
    order_id: id,
    order_number: 'A-' + String(suffix).padStart(5, '0'),
    customer_id: customerId,
    fulfilment_id: 'fulfilment-' + suffix,
    handover_mode: 'PICKUP',
    revision: rev
  }, overrides && overrides.order);
  const cmd = command('CREATE_ORDER', payload, 0, 'create-order-' + suffix);
  const result = store.execute(cmd);
  assertResult(result, cmd, 'orders', id, 1);
  return store.getEntity('orders', id);
}

function confirmOrder(store, orderId, version, suffix, document) {
  const payload = { order_id: orderId };
  if (document) payload.confirmation_document = document;
  const cmd = command('CONFIRM_ORDER', payload, version, 'confirm-order-' + suffix);
  const result = store.execute(cmd);
  assertResult(result, cmd, 'orders', orderId, version + 1);
  return { cmd, result, order: store.getEntity('orders', orderId) };
}

function createInvoice(store, suffix, customerId, orderId, revisionId, itemId) {
  const id = 'invoice-' + suffix;
  const cmd = command('CREATE_INVOICE', {
    invoice: invoiceDraft(id, customerId, orderId, revisionId, itemId)
  }, 0, 'create-invoice-' + suffix);
  const result = store.execute(cmd);
  assertResult(result, cmd, 'invoices', id, 1);
  return store.getEntity('invoices', id);
}

function finalizeInvoice(store, invoiceId, version, suffix, number) {
  const cmd = command('FINALIZE_INVOICE', {
    invoice_id: invoiceId,
    invoice_number: number || ('R-' + String(suffix).padStart(5, '0')),
    numbering_profile_approved: true,
    document: documentDraft(
      'document-invoice-' + suffix,
      'INVOICE',
      'INVOICE',
      invoiceId,
      undefined,
      {
        document_number: number || ('R-' + String(suffix).padStart(5, '0')),
        storage_reference: 'immutable://invoice/' + suffix + '.pdf',
        content_hash: 'sha256:invoice-' + suffix,
        mime_type: 'application/pdf'
      }
    )
  }, version, 'finalize-invoice-' + suffix);
  const result = store.execute(cmd);
  assertResult(result, cmd, 'invoices', invoiceId, version + 1);
  return { cmd, result, invoice: store.getEntity('invoices', invoiceId) };
}

function setupConfirmedOrder(suffix) {
  const store = core.createStore();
  const cust = createCustomer(store, suffix);
  const draft = createOrder(store, suffix, cust.customer_id);
  const confirmed = confirmOrder(store, draft.order_id, draft.version, suffix);
  return { store, customer: cust, order: confirmed.order };
}

function setupFinalInvoice(suffix) {
  const setup = setupConfirmedOrder(suffix);
  const order = setup.order;
  const revisionId = order.confirmed_revision_id || order.active_revision_id;
  const itemId = firstRevisionItem(order.revisions[revisionId]).order_item_id;
  const draft = createInvoice(
    setup.store,
    suffix,
    setup.customer.customer_id,
    order.order_id,
    revisionId,
    itemId
  );
  const final = finalizeInvoice(setup.store, draft.invoice_id, draft.version, suffix);
  return Object.assign(setup, { invoice: final.invoice, finalizeResult: final.result });
}

test('Modulvertrag: createStore und Store-API sind vorhanden', () => {
  assert.equal(typeof core.createStore, 'function');
  const store = core.createStore();
  assert.equal(typeof store.execute, 'function');
  assert.equal(typeof store.getState, 'function');
  assert.equal(typeof store.getEntity, 'function');
  const state = store.getState();
  assert.equal(state.schemaVersion, 1);
  assert.equal(state.stateVersion, 0);
  [
    'customers', 'appointments', 'refractions', 'orders', 'documents',
    'invoices', 'payments', 'refunds', 'paymentLedgers', 'correctionRelations',
    'auditEvents', 'idempotency',
    'reservedTechnicalIds', 'reservedBusinessNumbers'
  ].forEach(key => {
    assert.ok(state[key] && typeof state[key] === 'object' && !Array.isArray(state[key]), key);
  });
  assert.equal(store.getEntity('customers', 'missing'), null);
});

test('E2E-01 Neukunde bleibt nach Domain-Reload genau einmal erhalten', () => {
  const store = core.createStore();
  const created = createCustomer(store, '001');
  const reloaded = core.createStore(store.getState());
  assert.deepEqual(reloaded.getEntity('customers', created.customer_id), created);
  assert.equal(Object.keys(reloaded.getState().customers).length, 1);
});

test('E2E-02 Bestandskundentermin erzeugt keinen zweiten Customer', () => {
  const store = core.createStore();
  const cust = createCustomer(store, '002');
  const created = createAppointment(store, '002', cust.customer_id);
  assert.equal(created.customer_id, cust.customer_id);
  assert.equal(Object.keys(store.getState().customers).length, 1);
  assert.equal(Object.keys(store.getState().appointments).length, 1);
});

test('E2E-03 mehrere Termine desselben Kunden bleiben separat identifizierbar', () => {
  const store = core.createStore();
  const cust = createCustomer(store, '003');
  const first = createAppointment(store, '003-a', cust.customer_id);
  const second = createAppointment(store, '003-b', cust.customer_id, {
    start_at: '2026-09-02T08:00:00.000Z',
    end_at: '2026-09-02T09:00:00.000Z'
  });
  assert.notEqual(first.appointment_id, second.appointment_id);
  assert.notEqual(first.appointment_number, second.appointment_number);
  assert.equal(first.customer_id, second.customer_id);
  assert.equal(Object.keys(store.getState().appointments).length, 2);
});

test('E2E-04 Terminverschiebung behaelt ID und protokolliert alten Slot', () => {
  const store = core.createStore();
  const cust = createCustomer(store, '004');
  const oldAppointment = createAppointment(store, '004', cust.customer_id);
  const cmd = command('RESCHEDULE_APPOINTMENT', {
    appointment_id: oldAppointment.appointment_id,
    start_at: '2026-09-03T10:00:00.000Z',
    end_at: '2026-09-03T11:00:00.000Z',
    timezone: 'Europe/Berlin',
    reason: 'Kundenwunsch'
  }, oldAppointment.version, 'reschedule-004');
  const result = store.execute(cmd);
  assertResult(result, cmd, 'appointments', oldAppointment.appointment_id, 2);
  const moved = store.getEntity('appointments', oldAppointment.appointment_id);
  assert.equal(moved.customer_id, cust.customer_id);
  assert.equal(moved.start_at, '2026-09-03T10:00:00.000Z');
  assert.equal(moved.reschedule_count, 1);
  assert.equal(Object.keys(store.getState().appointments).length, 1);
  const event = result.auditEventIds.map(id => store.getEntity('auditEvents', id))
    .find(entry => entry.action === 'APPOINTMENT_RESCHEDULED');
  assert.ok(event);
  assert.match(JSON.stringify(event), /2026-09-01T08:00:00\.000Z/);
  assert.match(JSON.stringify(event), /2026-09-03T10:00:00\.000Z/);
});

test('E2E-05 abgesagter Termin bleibt historisch vorhanden', () => {
  const store = core.createStore();
  const cust = createCustomer(store, '005');
  const appt = createAppointment(store, '005', cust.customer_id);
  const cmd = command('CANCEL_APPOINTMENT', {
    appointment_id: appt.appointment_id,
    source: 'CUSTOMER',
    reason: 'Erkrankung'
  }, appt.version, 'cancel-appointment-005');
  store.execute(cmd);
  const cancelled = store.getEntity('appointments', appt.appointment_id);
  assert.equal(cancelled.appointment_status, 'CANCELLED');
  assert.equal(cancelled.cancellation.previous_status, 'REQUESTED');
  assert.equal(cancelled.cancellation.reason, 'Erkrankung');
  assert.equal(Object.keys(store.getState().appointments).length, 1);
});

test('E2E-06 No-show bleibt von COMPLETED und CANCELLED getrennt', () => {
  const store = core.createStore();
  const cust = createCustomer(store, '006');
  const appt = createAppointment(store, '006', cust.customer_id, {
    start_at: '2026-08-20T08:00:00.000Z',
    end_at: '2026-08-20T09:00:00.000Z'
  });
  const confirm = command('CONFIRM_APPOINTMENT', {
    appointment_id: appt.appointment_id
  }, appt.version, 'confirm-appointment-006');
  store.execute(confirm);
  const confirmed = store.getEntity('appointments', appt.appointment_id);
  const noShow = command('MARK_APPOINTMENT_NO_SHOW', {
    appointment_id: appt.appointment_id,
    reason: 'Nicht erschienen'
  }, confirmed.version, 'no-show-006', { occurredAt: '2026-08-22T10:00:00.000Z' });
  store.execute(noShow);
  const missed = store.getEntity('appointments', appt.appointment_id);
  assert.equal(missed.appointment_status, 'NO_SHOW');
  assert.notEqual(missed.appointment_status, 'COMPLETED');
  assert.notEqual(missed.appointment_status, 'CANCELLED');
  expectAtomicError(store, command('CANCEL_APPOINTMENT', {
    appointment_id: appt.appointment_id,
    source: 'STORE',
    reason: 'Darf terminal nicht ueberschreiben'
  }, missed.version, 'cancel-after-no-show-006'), 'INVALID_STATE_TRANSITION');
});

test('E2E-07 Termin erzeugt atomar einen neuen Draft fuer denselben Customer', () => {
  const store = core.createStore();
  const cust = createCustomer(store, '007');
  const appt = createAppointment(store, '007', cust.customer_id);
  const cmd = command('CREATE_ORDER_FROM_APPOINTMENT', {
    appointment_id: appt.appointment_id,
    order_id: 'order-007',
    order_number: 'A-00007',
    fulfilment_id: 'fulfilment-007',
    revision: revision('revision-007-1', 1)
  }, appt.version, 'appointment-to-order-007');
  const result = store.execute(cmd);
  assertResult(result, cmd, 'orders', 'order-007', 1);
  const order = store.getEntity('orders', 'order-007');
  assert.equal(order.customer_id, cust.customer_id);
  assert.equal(order.source_appointment_id, appt.appointment_id);
  assert.equal(order.lifecycle_status, 'DRAFT');
  assert.equal(order.fulfilment.fulfilment_status, 'NOT_ORDERED');
  assert.equal(Object.keys(store.getState().customers).length, 1);
});

test('E2E-08 Draft bleibt nach Save und Domain-Restart DRAFT + NOT_ORDERED', () => {
  const store = core.createStore();
  const cust = createCustomer(store, '008');
  const draft = createOrder(store, '008', cust.customer_id);
  const save = command('SAVE_ORDER_DRAFT', {
    order_id: draft.order_id,
    revision: revisionPayload(draft.revisions[draft.active_revision_id], {
      commercial_snapshot: { currency: 'EUR', catalog_version: 'catalog-2026-09' }
    })
  }, draft.version, 'save-order-008');
  store.execute(save);
  const restarted = core.createStore(store.getState());
  const loaded = restarted.getEntity('orders', draft.order_id);
  assert.equal(loaded.lifecycle_status, 'DRAFT');
  assert.equal(loaded.fulfilment.fulfilment_status, 'NOT_ORDERED');
});

test('E2E-09 wiederholtes Draft-Speichern bestaetigt nicht implizit', () => {
  const store = core.createStore();
  const cust = createCustomer(store, '009');
  let order = createOrder(store, '009', cust.customer_id);
  for (let index = 1; index <= 3; index += 1) {
    const currentRevision = revisionPayload(order.revisions[order.active_revision_id]);
    currentRevision.commercial_snapshot.edit_sequence = index;
    const save = command('SAVE_ORDER_DRAFT', {
      order_id: order.order_id,
      revision: currentRevision
    }, order.version, 'save-order-009-' + index);
    store.execute(save);
    order = store.getEntity('orders', order.order_id);
    assert.equal(order.lifecycle_status, 'DRAFT');
    assert.equal(order.fulfilment.fulfilment_status, 'NOT_ORDERED');
    assert.equal(order.confirmed_revision_id, null);
  }
});

test('E2E-10 explizite Bestaetigung erzeugt genau DRAFT -> CONFIRMED', () => {
  const store = core.createStore();
  const cust = createCustomer(store, '010');
  const draft = createOrder(store, '010', cust.customer_id);
  const beforeEvents = Object.keys(store.getState().auditEvents).length;
  const confirmed = confirmOrder(store, draft.order_id, draft.version, '010');
  assert.equal(confirmed.order.lifecycle_status, 'CONFIRMED');
  assert.equal(confirmed.order.fulfilment.fulfilment_status, 'NOT_ORDERED');
  assert.equal(confirmed.order.revisions[confirmed.order.confirmed_revision_id].revision_status, 'FROZEN');
  assert.equal(Object.keys(store.getState().auditEvents).length, beforeEvents + 1);
  const event = store.getEntity('auditEvents', confirmed.result.auditEventIds[0]);
  assert.equal(event.action, 'ORDER_CONFIRMED');
  assert.match(JSON.stringify(event), /DRAFT/);
  assert.match(JSON.stringify(event), /CONFIRMED/);
});

test('E2E-11 Auftragsbestaetigung ist finales Document und kein Orderstatus', () => {
  const setup = setupConfirmedOrder('011');
  const revisionId = setup.order.confirmed_revision_id;
  const create = command('CREATE_DOCUMENT_DRAFT', {
    document: documentDraft('document-order-confirmation-011', 'ORDER_CONFIRMATION', 'ORDER', setup.order.order_id, revisionId)
  }, 0, 'create-order-document-011');
  const storeResult = setup.store.execute(create);
  assertResult(storeResult, create, 'documents', 'document-order-confirmation-011', 1);
  const finalize = command('FINALIZE_DOCUMENT', {
    document_id: 'document-order-confirmation-011',
    storage_reference: 'immutable://confirmation/011.pdf',
    content_hash: 'sha256:confirmation-011',
    mime_type: 'application/pdf'
  }, 1, 'finalize-order-document-011');
  setup.store.execute(finalize);
  const document = setup.store.getEntity('documents', 'document-order-confirmation-011');
  assert.equal(document.content_status, 'FINAL');
  assert.equal(document.document_type, 'ORDER_CONFIRMATION');
  assert.equal(setup.store.getEntity('orders', setup.order.order_id).lifecycle_status, 'CONFIRMED');
  assert.notEqual(setup.order.lifecycle_status, 'ORDER_CONFIRMATION');
});

test('E2E-12 bestaetigter Auftrag bleibt nach Domain-Restart bestaetigt', () => {
  const setup = setupConfirmedOrder('012');
  const restarted = core.createStore(setup.store.getState());
  const loaded = restarted.getEntity('orders', setup.order.order_id);
  assert.equal(loaded.lifecycle_status, 'CONFIRMED');
  assert.equal(loaded.confirmed_revision_id, setup.order.confirmed_revision_id);
  assert.equal(loaded.revisions[loaded.confirmed_revision_id].revision_status, 'FROZEN');
});

test('E2E-13 Duplikat eines bestaetigten Auftrags hat neue IDs und laesst Quelle unveraendert', () => {
  const setup = setupConfirmedOrder('013');
  const beforeSource = clone(setup.order);
  const sourceRevision = setup.order.revisions[setup.order.confirmed_revision_id];
  const cmd = command('DUPLICATE_ORDER', {
    source_order_id: setup.order.order_id,
    order_id: 'order-013-copy',
    order_number: 'A-00113',
    fulfilment_id: 'fulfilment-013-copy',
    order_revision_id: 'revision-013-copy-1',
    item_ids: revisionItems(sourceRevision).map((item, index) => 'item-013-copy-' + (index + 1)),
    adjustment_ids: []
  }, setup.order.version, 'duplicate-order-013');
  const result = setup.store.execute(cmd);
  assertResult(result, cmd, 'orders', 'order-013-copy', 1);
  const copy = setup.store.getEntity('orders', 'order-013-copy');
  assert.equal(copy.customer_id, setup.customer.customer_id);
  assert.equal(copy.lifecycle_status, 'DRAFT');
  assert.equal(copy.fulfilment.fulfilment_status, 'NOT_ORDERED');
  assert.notEqual(copy.order_id, setup.order.order_id);
  assert.notEqual(copy.order_number, setup.order.order_number);
  assert.deepEqual(setup.store.getEntity('orders', setup.order.order_id), beforeSource);
});

test('E2E-14 Draft-Duplikat erbt keine Invoice, Payment, Historie, Documents oder Fulfilment', () => {
  const store = core.createStore();
  const cust = createCustomer(store, '014');
  const source = createOrder(store, '014', cust.customer_id);
  const sourceRevision = source.revisions[source.active_revision_id];
  const cmd = command('DUPLICATE_ORDER', {
    source_order_id: source.order_id,
    order_id: 'order-014-copy',
    order_number: 'A-00114',
    fulfilment_id: 'fulfilment-014-copy',
    order_revision_id: 'revision-014-copy-1',
    item_ids: revisionItems(sourceRevision).map((item, index) => 'item-014-copy-' + (index + 1)),
    adjustment_ids: []
  }, source.version, 'duplicate-draft-014');
  store.execute(cmd);
  const copy = store.getEntity('orders', 'order-014-copy');
  assert.equal(copy.lifecycle_status, 'DRAFT');
  assert.equal(copy.fulfilment.fulfilment_status, 'NOT_ORDERED');
  assert.equal(copy.confirmed_revision_id, null);
  assert.deepEqual(copy.invoice_ids || [], []);
  assert.deepEqual(copy.payment_ids || [], []);
  assert.deepEqual(copy.document_ids || [], []);
  assert.equal(Object.keys(store.getState().invoices).length, 0);
  assert.equal(Object.keys(store.getState().payments).length, 0);
  assert.equal(Object.keys(store.getState().documents).length, 0);
});

test('E2E-15 ein Customer kann mindestens drei konfliktfreie Orders besitzen', () => {
  const store = core.createStore();
  const cust = createCustomer(store, '015');
  const orders = ['015-a', '015-b', '015-c'].map(suffix => createOrder(store, suffix, cust.customer_id));
  assert.equal(new Set(orders.map(item => item.order_id)).size, 3);
  assert.equal(new Set(orders.map(item => item.order_number)).size, 3);
  assert.ok(orders.every(item => item.customer_id === cust.customer_id));
  assert.equal(Object.keys(store.getState().orders).length, 3);
});

test('E2E-16 Fulfilment schreitet unabhaengig vom Order-Lifecycle fort', () => {
  const setup = setupConfirmedOrder('016');
  const cmd = command('TRANSITION_FULFILMENT', {
    order_id: setup.order.order_id,
    fulfilment_status: 'ORDERED',
    evidence: { procurement_reference: 'PO-016' },
    item_progress: fulfilmentProgress(setup.order, {
      procurement_required: true,
      ordered: true
    })
  }, setup.order.version, 'fulfilment-ordered-016');
  setup.store.execute(cmd);
  const progressed = setup.store.getEntity('orders', setup.order.order_id);
  assert.equal(progressed.lifecycle_status, 'CONFIRMED');
  assert.equal(progressed.fulfilment.fulfilment_status, 'ORDERED');
  const production = command('TRANSITION_FULFILMENT', {
    order_id: progressed.order_id,
    fulfilment_status: 'IN_PRODUCTION',
    evidence: { production_started_at: '2026-08-22T09:00:00.000Z' },
    item_progress: fulfilmentProgress(progressed, {
      procurement_required: true,
      ordered: true,
      in_production: true
    })
  }, progressed.version, 'fulfilment-production-016');
  setup.store.execute(production);
  const current = setup.store.getEntity('orders', progressed.order_id);
  assert.equal(current.lifecycle_status, 'CONFIRMED');
  assert.equal(current.fulfilment.fulfilment_status, 'IN_PRODUCTION');
});

test('E2E-17 READY_FOR_HANDOVER markiert weder bezahlt noch fakturiert', () => {
  const setup = setupConfirmedOrder('017');
  const ready = command('TRANSITION_FULFILMENT', {
    order_id: setup.order.order_id,
    fulfilment_status: 'READY_FOR_HANDOVER',
    evidence: { quality_check: 'PASSED', completed_items: 1 },
    item_progress: fulfilmentProgress(setup.order, {
      ready: true,
      quality_checked: true
    })
  }, setup.order.version, 'ready-017');
  setup.store.execute(ready);
  const order = setup.store.getEntity('orders', setup.order.order_id);
  assert.equal(order.fulfilment.fulfilment_status, 'READY_FOR_HANDOVER');
  assert.equal(order.lifecycle_status, 'CONFIRMED');
  assert.equal(Object.keys(setup.store.getState().invoices).length, 0);
  assert.equal(Object.keys(setup.store.getState().payments).length, 0);
});

test('E2E-18 Handover finalisiert weder Invoice noch Order und erzeugt kein Payment', () => {
  const setup = setupConfirmedOrder('018');
  let order = setup.order;
  const ready = command('TRANSITION_FULFILMENT', {
    order_id: order.order_id,
    fulfilment_status: 'READY_FOR_HANDOVER',
    evidence: { quality_check: 'PASSED' },
    item_progress: fulfilmentProgress(order, {
      ready: true,
      quality_checked: true
    })
  }, order.version, 'ready-018');
  setup.store.execute(ready);
  order = setup.store.getEntity('orders', order.order_id);
  const handover = command('TRANSITION_FULFILMENT', {
    order_id: order.order_id,
    fulfilment_status: 'HANDED_OVER',
    evidence: { receipt_reference: 'receipt-018' },
    handover: {
      recipient_snapshot: { display_name: 'Nelly Krystek' },
      handed_over_at: '2026-08-22T10:00:00.000Z',
      handover_mode: 'PICKUP'
    }
  }, order.version, 'handover-018');
  setup.store.execute(handover);
  const handed = setup.store.getEntity('orders', order.order_id);
  assert.equal(handed.fulfilment.fulfilment_status, 'HANDED_OVER');
  assert.equal(handed.lifecycle_status, 'CONFIRMED');
  assert.equal(Object.keys(setup.store.getState().invoices).length, 0);
  assert.equal(Object.keys(setup.store.getState().payments).length, 0);
});

test('E2E-19 Rechnung aus Auftrag startet DRAFT und aendert Order nicht', () => {
  const setup = setupConfirmedOrder('019');
  const orderBefore = clone(setup.order);
  const revisionId = setup.order.confirmed_revision_id;
  const itemId = firstRevisionItem(setup.order.revisions[revisionId]).order_item_id;
  const invoice = createInvoice(setup.store, '019', setup.customer.customer_id, setup.order.order_id, revisionId, itemId);
  assert.equal(invoice.invoice_status, 'DRAFT');
  assert.equal(invoice.invoice_number, null);
  assert.deepEqual(setup.store.getEntity('orders', setup.order.order_id), orderBefore);
});

test('E2E-20 Invoice wird einmal atomar mit genau einer Nummer finalisiert', () => {
  const setup = setupFinalInvoice('020');
  assert.equal(setup.invoice.invoice_status, 'FINALIZED');
  assert.equal(setup.invoice.invoice_number, 'R-00020');
  assert.equal(setup.invoice.final_document_id, 'document-invoice-020');
  assert.equal(setup.store.getEntity('documents', 'document-invoice-020').content_status, 'FINAL');
  const matching = Object.values(setup.store.getState().invoices)
    .filter(invoice => invoice.invoice_number === 'R-00020');
  assert.equal(matching.length, 1);
});

test('E2E-21 Doppel-Finalisierung ist idempotent und vergibt keine zweite Nummer', () => {
  const setup = setupConfirmedOrder('021');
  const revisionId = setup.order.confirmed_revision_id;
  const itemId = firstRevisionItem(setup.order.revisions[revisionId]).order_item_id;
  const invoice = createInvoice(setup.store, '021', setup.customer.customer_id, setup.order.order_id, revisionId, itemId);
  const first = finalizeInvoice(setup.store, invoice.invoice_id, invoice.version, '021');
  const stateAfterFirst = setup.store.getState();
  const second = setup.store.execute(clone(first.cmd));
  assert.deepEqual(second, first.result);
  assert.deepEqual(setup.store.getState(), stateAfterFirst);
  assert.equal(Object.values(stateAfterFirst.invoices).filter(item => item.invoice_number === 'R-00021').length, 1);
  assert.equal(Object.values(stateAfterFirst.documents).filter(item => item.document_type === 'INVOICE').length, 1);
});

test('E2E-22 Adressaenderung veraendert finalen Invoice-Snapshot nicht', () => {
  const setup = setupFinalInvoice('022');
  const frozenInvoice = clone(setup.invoice);
  const update = command('UPDATE_CUSTOMER', {
    customer_id: setup.customer.customer_id,
    changes: {
      addresses: [{
        customer_address_id: 'address-new-022',
        kind: 'BILLING',
        street: 'Neue Strasse',
        house_number: '99',
        postal_code: '04109',
        city: 'Leipzig',
        country_code: 'DE',
        is_primary: true
      }]
    }
  }, setup.customer.version, 'update-address-022');
  setup.store.execute(update);
  assert.deepEqual(setup.store.getEntity('invoices', setup.invoice.invoice_id), frozenInvoice);
  assert.match(frozenInvoice.billing_party_snapshot.structured_address, /Untere Eichstaedtstrasse/);
});

test('E2E-23 neue Preise erzeugen Revision statt historische Snapshots zu aendern', () => {
  const setup = setupFinalInvoice('023');
  const originalOrder = clone(setup.order);
  const originalInvoice = clone(setup.invoice);
  const newRevision = revision('revision-023-2', 2, {
    predecessor_revision_id: setup.order.confirmed_revision_id,
    commercial_snapshot: { currency: 'EUR', catalog_version: 'catalog-2026-09', captured_at: '2026-09-01T08:00:00.000Z' },
    totals: totals({ subtotal_minor: 12000, tax_total_minor: 2280, grand_total_minor: 14280 }),
    items: [orderItem('item-revision-023-2', { unit_price_minor: 14280, line_total_minor: 14280 })]
  });
  const revise = command('REVISE_CONFIRMED_ORDER', {
    order_id: setup.order.order_id,
    revision: newRevision,
    change_reason: 'Aktueller Katalogpreis fuer neue Revision'
  }, setup.order.version, 'revise-order-023');
  setup.store.execute(revise);
  const revised = setup.store.getEntity('orders', setup.order.order_id);
  assert.deepEqual(revised.revisions[originalOrder.confirmed_revision_id], originalOrder.revisions[originalOrder.confirmed_revision_id]);
  assert.equal(revised.revisions[originalOrder.confirmed_revision_id].totals.grand_total_minor, 11900);
  assert.equal(revised.revisions[revised.active_revision_id].totals.grand_total_minor, 14280);
  assert.deepEqual(setup.store.getEntity('invoices', setup.invoice.invoice_id), originalInvoice);
  assert.equal(originalInvoice.grand_total_minor, 11900);
});

test('E2E-24 Teilzahlung projiziert PARTIALLY_PAID', () => {
  const setup = setupFinalInvoice('024');
  const cmd = command('RECORD_PAYMENT', {
    payment: {
      payment_id: 'payment-024-1',
      invoice_id: setup.invoice.invoice_id,
      amount_minor: 5000,
      currency: 'EUR',
      occurred_at: '2026-08-22T11:00:00.000Z',
      method: 'BANK_TRANSFER',
      reference: 'TX-024-1',
      source: 'MANUAL'
    }
  }, 0, 'payment-024-1');
  const result = setup.store.execute(cmd);
  assertResult(result, cmd, 'payments', 'payment-024-1', 1);
  assert.equal(paymentLedger(setup.store, setup.invoice.invoice_id).payment_status, 'PARTIALLY_PAID');
  assert.equal(setup.store.getEntity('invoices', setup.invoice.invoice_id).version, setup.invoice.version);
  assert.equal(setup.store.getEntity('payments', 'payment-024-1').amount_minor, 5000);
});

test('E2E-25 Restzahlung projiziert PAID', () => {
  const setup = setupFinalInvoice('025');
  const first = command('RECORD_PAYMENT', {
    payment: {
      payment_id: 'payment-025-1', invoice_id: setup.invoice.invoice_id,
      amount_minor: 5000, currency: 'EUR', method: 'CARD', source: 'MANUAL'
    }
  }, 0, 'payment-025-1');
  setup.store.execute(first);
  const invoice = setup.store.getEntity('invoices', setup.invoice.invoice_id);
  let ledger = paymentLedger(setup.store, invoice.invoice_id);
  const second = command('RECORD_PAYMENT', {
    payment: {
      payment_id: 'payment-025-2', invoice_id: invoice.invoice_id,
      amount_minor: 6900, currency: 'EUR', method: 'CASH', source: 'MANUAL'
    }
  }, ledger.version, 'payment-025-2');
  setup.store.execute(second);
  ledger = paymentLedger(setup.store, invoice.invoice_id);
  assert.equal(ledger.payment_status, 'PAID');
  assert.equal(setup.store.getEntity('invoices', invoice.invoice_id).version, invoice.version);
  assert.equal(Object.keys(setup.store.getState().payments).length, 2);
});

test('E2E-26 Payment-Projektion bleibt nach Domain-Restart stabil', () => {
  const setup = setupFinalInvoice('026');
  const payment = command('RECORD_PAYMENT', {
    payment: {
      payment_id: 'payment-026-1', invoice_id: setup.invoice.invoice_id,
      amount_minor: 11900, currency: 'EUR', method: 'BANK_TRANSFER', source: 'MANUAL'
    }
  }, 0, 'payment-026-1');
  setup.store.execute(payment);
  const restarted = core.createStore(setup.store.getState());
  assert.equal(paymentLedger(restarted, setup.invoice.invoice_id).payment_status, 'PAID');
  assert.equal(restarted.getEntity('payments', 'payment-026-1').amount_minor, 11900);
});

test('E2E-27 kontrollierte Korrektur bewahrt Original und Relation', () => {
  const setup = setupFinalInvoice('027');
  const original = clone(setup.invoice);
  const correction = invoiceDraft(
    'invoice-027-correction',
    setup.customer.customer_id,
    setup.order.order_id,
    setup.order.confirmed_revision_id,
    firstRevisionItem(setup.order.revisions[setup.order.confirmed_revision_id]).order_item_id
  );
  const create = command('CREATE_INVOICE_CORRECTION', {
    original_invoice_id: original.invoice_id,
    relation_id: 'correction-relation-027',
    correction_type: 'REPLACEMENT',
    reason: 'Vollstaendige Rechnungskorrektur im Test',
    invoice: correction
  }, original.version, 'create-correction-027');
  setup.store.execute(create);
  const correctionDraft = setup.store.getEntity('invoices', correction.invoice_id);
  assert.equal(correctionDraft.invoice_status, 'DRAFT');
  const finalize = command('FINALIZE_INVOICE_CORRECTION', {
    invoice_id: correction.invoice_id,
    invoice_number: 'KOR-00027',
    numbering_profile_approved: true,
    document: documentDraft('document-correction-027', 'INVOICE_CORRECTION', 'INVOICE', correction.invoice_id, undefined, {
      document_number: 'KOR-00027',
      storage_reference: 'immutable://correction/027.pdf',
      content_hash: 'sha256:correction-027',
      mime_type: 'application/pdf'
    })
  }, correctionDraft.version, 'finalize-correction-027');
  setup.store.execute(finalize);
  const originalAfter = setup.store.getEntity('invoices', original.invoice_id);
  const correctionAfter = setup.store.getEntity('invoices', correction.invoice_id);
  const relation = setup.store.getEntity('correctionRelations', 'correction-relation-027');
  assert.equal(originalAfter.invoice_status, 'CORRECTED');
  assert.equal(correctionAfter.invoice_status, 'FINALIZED');
  assert.equal(relation.original_invoice_id, original.invoice_id);
  assert.equal(relation.correction_invoice_id, correction.invoice_id);
  assert.equal(originalAfter.invoice_number, original.invoice_number);
  assert.deepEqual(originalAfter.lines, original.lines);
});

test('E2E-28 wiederholter Save-API-Call erzeugt keine doppelte Business-Entitaet', () => {
  const store = core.createStore();
  const create = command('CREATE_CUSTOMER', {
    customer: customer('customer-028', 'K-00028')
  }, 0, 'create-customer-028');
  const first = store.execute(create);
  const afterFirst = store.getState();
  const restarted = core.createStore(afterFirst);
  const retry = restarted.execute(clone(create));
  assert.deepEqual(retry, first);
  assert.deepEqual(restarted.getState(), afterFirst);
  assert.equal(Object.keys(afterFirst.customers).length, 1);
});

test('E2E-29 Foreign Keys verhindern Order ohne Customer und Payment ohne Invoice', () => {
  const store = core.createStore();
  expectAtomicError(store, command('CREATE_ORDER', {
    order_id: 'orphan-order-029',
    order_number: 'A-00029',
    customer_id: 'missing-customer',
    fulfilment_id: 'fulfilment-orphan-029',
    revision: revision('revision-orphan-029', 1)
  }, 0, 'orphan-order-029'), 'FOREIGN_KEY_NOT_FOUND');
  expectAtomicError(store, command('RECORD_PAYMENT', {
    payment: {
      payment_id: 'orphan-payment-029', invoice_id: 'missing-invoice',
      amount_minor: 100, currency: 'EUR', method: 'CASH', source: 'MANUAL'
    }
  }, 0, 'orphan-payment-029'), 'FOREIGN_KEY_NOT_FOUND');
  assert.equal(Object.keys(store.getState().orders).length, 0);
  assert.equal(Object.keys(store.getState().payments).length, 0);
});

test('Idempotenz wird vor Version geprueft; veraenderter Key-Payload wird abgewiesen', () => {
  const store = core.createStore();
  const cust = createCustomer(store, 'idem');
  const original = command('UPDATE_CUSTOMER', {
    customer_id: cust.customer_id,
    changes: { first_name: 'Nelia' }
  }, cust.version, 'idempotent-update');
  const first = store.execute(original);
  const after = store.getState();
  const retry = store.execute(clone(original));
  assert.deepEqual(retry, first);
  assert.deepEqual(store.getState(), after);
  const changed = clone(original);
  changed.payload.changes.first_name = 'Andere';
  changed.expectedVersion = 2;
  expectAtomicError(store, changed, 'IDEMPOTENCY_KEY_REUSED');
});

test('Optimistic Locking meldet expected/actual und verhindert Last-Write-Wins', () => {
  const store = core.createStore();
  const cust = createCustomer(store, 'lock');
  const update = command('UPDATE_CUSTOMER', {
    customer_id: cust.customer_id,
    changes: { first_name: 'Nelia' }
  }, cust.version, 'update-lock-first');
  store.execute(update);
  expectAtomicError(store, command('UPDATE_CUSTOMER', {
    customer_id: cust.customer_id,
    changes: { first_name: 'Veraltet' }
  }, cust.version, 'update-lock-stale'), 'CONCURRENT_MODIFICATION', {
    expectedVersion: cust.version,
    actualVersion: cust.version + 1
  });
  assert.equal(store.getEntity('customers', cust.customer_id).first_name, 'Nelia');
});

test('Technische IDs und Businessnummern sind unique und nach Nutzung reserviert', () => {
  const store = core.createStore();
  const cust = createCustomer(store, 'unique');
  expectAtomicError(store, command('CREATE_CUSTOMER', {
    customer: customer(cust.customer_id, 'K-UNIQUE-2')
  }, 0, 'duplicate-customer-id'), 'ENTITY_ALREADY_EXISTS');
  expectAtomicError(store, command('CREATE_CUSTOMER', {
    customer: customer('customer-unique-2', cust.customer_number)
  }, 0, 'duplicate-customer-number'), 'BUSINESS_NUMBER_RESERVED');
  const draft = createOrder(store, 'unique', cust.customer_id);
  const cancel = command('CANCEL_ORDER', {
    order_id: draft.order_id,
    reason: 'Teststorno',
    confirmed: true
  }, draft.version, 'cancel-order-unique');
  store.execute(cancel);
  const restarted = core.createStore(store.getState());
  expectAtomicError(restarted, command('CREATE_ORDER', {
    order_id: 'order-unique-new',
    order_number: draft.order_number,
    customer_id: cust.customer_id,
    fulfilment_id: 'fulfilment-unique-new',
    revision: revision('revision-unique-new', 1)
  }, 0, 'reuse-cancelled-number'), 'BUSINESS_NUMBER_RESERVED');
});

test('Integer-Money wird erzwungen und Float-Betraege rollen atomar zurueck', () => {
  const store = core.createStore();
  const cust = createCustomer(store, 'money');
  const invalidRevision = revision('revision-money', 1, {
    totals: totals({ grand_total_minor: 11900.5 }),
    items: [orderItem('item-money', { unit_price_minor: 10000.1 })]
  });
  expectAtomicError(store, command('CREATE_ORDER', {
    order_id: 'order-money', order_number: 'A-MONEY', customer_id: cust.customer_id,
    fulfilment_id: 'fulfilment-money', revision: invalidRevision
  }, 0, 'create-order-invalid-money'), 'UNSAFE_MONEY_AMOUNT');
  assert.equal(Object.keys(store.getState().orders).length, 0);
});

test('Money lehnt unsafe Integer, Summenoverflow sowie Zahlung/Refund mit Null ab', () => {
  const store = core.createStore();
  const cust = createCustomer(store, 'money-overflow');
  const unsafe = Number.MAX_SAFE_INTEGER + 1;
  expectAtomicError(store, command('CREATE_ORDER', {
    order_id: 'order-money-overflow',
    order_number: 'A-MONEY-OVERFLOW',
    customer_id: cust.customer_id,
    fulfilment_id: 'fulfilment-money-overflow',
    revision: revision('revision-money-overflow', 1, {
      totals: totals({ subtotal_minor: unsafe, tax_total_minor: 1, grand_total_minor: unsafe }),
      items: [orderItem('item-money-overflow', { unit_price_minor: unsafe, line_total_minor: unsafe })]
    })
  }, 0, 'create-order-money-overflow'), 'UNSAFE_MONEY_AMOUNT');

  const setup = setupFinalInvoice('money-zero');
  expectAtomicError(setup.store, command('RECORD_PAYMENT', {
    payment: {
      payment_id: 'payment-zero', invoice_id: setup.invoice.invoice_id,
      amount_minor: 0, currency: 'EUR', method: 'CASH', source: 'MANUAL'
    }
  }, 0, 'payment-zero'), 'INVALID_MONEY_AMOUNT');
  expectAtomicError(setup.store, command('RECORD_REFUND', {
    refund: {
      refund_id: 'refund-zero', invoice_id: setup.invoice.invoice_id,
      amount_minor: 0, currency: 'EUR', method: 'CASH', source: 'MANUAL', reason: 'Null ist keine Buchung'
    }
  }, 0, 'refund-zero'), 'INVALID_MONEY_AMOUNT');
});

test('getState, getEntity, InitialState und Command-Payload sind defensive Deep-Clones', () => {
  const store = core.createStore();
  const inputCustomer = customer('customer-clone', 'K-CLONE');
  const cmd = command('CREATE_CUSTOMER', { customer: inputCustomer }, 0, 'create-customer-clone');
  store.execute(cmd);
  cmd.payload.customer.first_name = 'Payload manipuliert';
  inputCustomer.first_name = 'Eingabe manipuliert';
  const entityClone = store.getEntity('customers', 'customer-clone');
  entityClone.first_name = 'Entity manipuliert';
  entityClone.addresses[0].street = 'Cloneweg';
  const stateClone = store.getState();
  stateClone.customers['customer-clone'].first_name = 'State manipuliert';
  delete stateClone.customers['customer-clone'];
  const unchanged = store.getEntity('customers', 'customer-clone');
  assert.equal(unchanged.first_name, 'Nelly');
  assert.equal(unchanged.addresses[0].street, 'Untere Eichstaedtstrasse');

  const snapshot = store.getState();
  const reloaded = core.createStore(snapshot);
  snapshot.customers['customer-clone'].first_name = 'InitialState spaeter manipuliert';
  assert.equal(reloaded.getEntity('customers', 'customer-clone').first_name, 'Nelly');
});

test('InitialState-Import validiert Schema, Unique und Foreign Keys ohne stille Reparatur', () => {
  expectCode(() => core.createStore({ schemaVersion: 999 }), 'STATE_SCHEMA_UNSUPPORTED');

  const store = core.createStore();
  const cust = createCustomer(store, 'initial');
  const invalidUnique = store.getState();
  invalidUnique.customers['customer-initial-2'] = Object.assign(clone(cust), {
    customer_id: 'customer-initial-2'
  });
  expectCode(() => core.createStore(invalidUnique), 'BUSINESS_NUMBER_RESERVED');

  const orderStore = core.createStore();
  const owner = createCustomer(orderStore, 'initial-order');
  const order = createOrder(orderStore, 'initial-order', owner.customer_id);
  const invalidFk = orderStore.getState();
  invalidFk.orders[order.order_id].customer_id = 'missing-after-import';
  expectCode(() => core.createStore(invalidFk), 'INVALID_INITIAL_STATE');
});

test('InitialState lehnt Customer-Ownership-, Status- und Reservierungswidersprueche fail-closed ab', () => {
  const store = core.createStore();
  const first = createCustomer(store, 'state-owner-a');
  const second = createCustomer(store, 'state-owner-b');
  const appt = createAppointment(store, 'state-owner', first.customer_id);
  const fromAppointment = command('CREATE_ORDER_FROM_APPOINTMENT', {
    appointment_id: appt.appointment_id,
    order_id: 'order-state-owner',
    order_number: 'A-STATE-OWNER',
    fulfilment_id: 'fulfilment-state-owner',
    revision: revision('revision-state-owner', 1)
  }, appt.version, 'appointment-order-state-owner');
  store.execute(fromAppointment);

  const wrongOwner = store.getState();
  wrongOwner.orders['order-state-owner'].customer_id = second.customer_id;
  expectCode(() => core.createStore(wrongOwner), 'INVALID_INITIAL_STATE');

  const invalidStatus = store.getState();
  invalidStatus.orders['order-state-owner'].lifecycle_status = 'MAGIC';
  expectCode(() => core.createStore(invalidStatus), 'INVALID_INITIAL_STATE');

  const unreserved = store.getState();
  const activeRevisionId = unreserved.orders['order-state-owner'].active_revision_id;
  delete unreserved.reservedTechnicalIds[activeRevisionId];
  expectCode(() => core.createStore(unreserved), 'INVALID_INITIAL_STATE');
});

test('Document-Revision und InvoiceLine muessen zur referenzierten Order gehoeren', () => {
  const store = core.createStore();
  const firstCustomer = createCustomer(store, 'ownership-a');
  const secondCustomer = createCustomer(store, 'ownership-b');
  const firstOrder = confirmOrder(
    store,
    createOrder(store, 'ownership-a', firstCustomer.customer_id).order_id,
    1,
    'ownership-a'
  ).order;
  const secondOrder = confirmOrder(
    store,
    createOrder(store, 'ownership-b', secondCustomer.customer_id).order_id,
    1,
    'ownership-b'
  ).order;

  expectAtomicError(store, command('CREATE_DOCUMENT_DRAFT', {
    document: documentDraft(
      'document-wrong-revision-owner',
      'ORDER_CONFIRMATION',
      'ORDER',
      firstOrder.order_id,
      secondOrder.confirmed_revision_id
    )
  }, 0, 'document-wrong-revision-owner'), 'VALIDATION_ERROR');

  const secondRevision = secondOrder.revisions[secondOrder.confirmed_revision_id];
  const wrongLineInvoice = invoiceDraft(
    'invoice-wrong-line-owner',
    firstCustomer.customer_id,
    firstOrder.order_id,
    firstOrder.confirmed_revision_id,
    firstRevisionItem(firstOrder.revisions[firstOrder.confirmed_revision_id]).order_item_id,
    {
      lines: [invoiceLine(
        'line-wrong-owner',
        secondOrder.order_id,
        secondOrder.confirmed_revision_id,
        firstRevisionItem(secondRevision).order_item_id
      )]
    }
  );
  expectAtomicError(store, command('CREATE_INVOICE', {
    invoice: wrongLineInvoice
  }, 0, 'invoice-wrong-line-owner'), 'VALIDATION_ERROR');
});

test('Zero-total Invoice bleibt Draft und kann ohne O-11-Policy nicht finalisiert werden', () => {
  const setup = setupConfirmedOrder('zero-invoice');
  const revisionId = setup.order.confirmed_revision_id;
  const itemId = firstRevisionItem(setup.order.revisions[revisionId]).order_item_id;
  const zero = invoiceDraft(
    'invoice-zero-total',
    setup.customer.customer_id,
    setup.order.order_id,
    revisionId,
    itemId,
    {
      subtotal_minor: 0,
      tax_total_minor: 0,
      grand_total_minor: 0,
      tax_summary: {
        currency: 'EUR',
        profiles: [{ tax_profile: 'vat-de-19', net_minor: 0, tax_minor: 0 }],
        net_total_minor: 0,
        tax_total_minor: 0
      },
      lines: [invoiceLine('line-zero-total', setup.order.order_id, revisionId, itemId, {
        unit_net_minor: 0, net_total_minor: 0, tax_total_minor: 0, gross_total_minor: 0
      })]
    }
  );
  const create = command('CREATE_INVOICE', {
    invoice: zero
  }, 0, 'create-zero-total-invoice');
  setup.store.execute(create);
  const invoice = setup.store.getEntity('invoices', zero.invoice_id);
  assert.equal(invoice.invoice_status, 'DRAFT');
  assert.notEqual(paymentLedger(setup.store, invoice.invoice_id).payment_status, 'UNPAID');
  expectAtomicError(setup.store, command('FINALIZE_INVOICE', {
    invoice_id: invoice.invoice_id,
    invoice_number: 'R-ZERO',
    numbering_profile_approved: true,
    document: documentDraft('document-zero-total', 'INVOICE', 'INVOICE', invoice.invoice_id, undefined, {
      document_number: 'R-ZERO',
      storage_reference: 'immutable://invoice/zero.pdf',
      content_hash: 'sha256:invoice-zero',
      mime_type: 'application/pdf'
    })
  }, invoice.version, 'finalize-zero-total-invoice'), 'ZERO_TOTAL_POLICY_REQUIRED');
});

test('Gefaehrliche eigene Property-Namen verschmutzen keine Prototypen und kollidieren nicht', () => {
  const store = core.createStore();
  const safe = command('CREATE_CUSTOMER', {
    customer: customer('customer-prototype-safe', 'K-PROTOTYPE-SAFE')
  }, 0, 'prototype-fingerprint');
  store.execute(safe);

  const changed = clone(safe);
  Object.defineProperty(changed.payload, '__proto__', {
    value: { polluted: true }, enumerable: true, configurable: true, writable: true
  });
  expectAtomicError(store, changed, 'UNSAFE_OBJECT_KEY');
  assert.equal({}.polluted, undefined);

  const malicious = command('CREATE_CUSTOMER', {
    customer: customer('customer-prototype-malicious', 'K-PROTOTYPE-MALICIOUS')
  }, 0, 'prototype-malicious-new');
  Object.defineProperty(malicious.payload.customer, 'constructor', {
    value: { prototype: { poisoned: true } }, enumerable: true, configurable: true
  });
  expectAtomicError(store, malicious, 'UNSAFE_OBJECT_KEY');
  assert.equal({}.poisoned, undefined);

  const initialState = store.getState();
  Object.defineProperty(initialState.customers, 'prototype', {
    value: { poisoned: true }, enumerable: true, configurable: true
  });
  expectCode(() => core.createStore(initialState), 'UNSAFE_OBJECT_KEY');
  assert.equal({}.poisoned, undefined);
});

test('RefractionVersion ist append-only und bestaetigter Order-Snapshot bleibt unveraendert', () => {
  const store = core.createStore();
  const cust = createCustomer(store, 'refraction');
  const firstVersion = {
    refraction_version_id: 'refraction-version-1',
    version_number: 1,
    measured_at: '2026-08-20T09:00:00.000Z',
    measured_by: 'employee-001',
    source: 'LOCAL',
    right_eye_values: { sph: '-0.75', cyl: '-0.75', axis: 5 },
    left_eye_values: { sph: '+0.25', cyl: '-0.50', axis: 179 },
    prism_values: { right: { strength: '1.0', base_degrees: 90 } }
  };
  const addFirst = command('ADD_REFRACTION_VERSION', {
    refraction_id: 'refraction-1',
    customer_id: cust.customer_id,
    version: firstVersion
  }, 0, 'add-refraction-version-1');
  store.execute(addFirst);
  let refraction = store.getEntity('refractions', 'refraction-1');
  const refractionSnapshot = {
    source_refraction_version_id: firstVersion.refraction_version_id,
    measured_at: firstVersion.measured_at,
    source: firstVersion.source,
    right_eye_values: clone(firstVersion.right_eye_values),
    left_eye_values: clone(firstVersion.left_eye_values),
    prism_values: clone(firstVersion.prism_values),
    snapshot_schema_version: 1,
    snapshot_hash: 'sha256:refraction-v1',
    reuse_acknowledgement: { acknowledged_by: 'employee-001', acknowledged_at: BASE_TIME }
  };
  const draft = createOrder(store, 'refraction', cust.customer_id, {
    revision: { order_refraction_snapshot: refractionSnapshot }
  });
  const confirmed = confirmOrder(store, draft.order_id, draft.version, 'refraction').order;
  const frozen = clone(confirmed.revisions[confirmed.confirmed_revision_id].order_refraction_snapshot);

  const secondVersion = Object.assign(clone(firstVersion), {
    refraction_version_id: 'refraction-version-2',
    version_number: 2,
    measured_at: '2026-08-22T09:00:00.000Z',
    right_eye_values: { sph: '-1.00', cyl: '-0.75', axis: 5 }
  });
  const addSecond = command('ADD_REFRACTION_VERSION', {
    refraction_id: refraction.refraction_id,
    customer_id: cust.customer_id,
    version: secondVersion
  }, refraction.version, 'add-refraction-version-2');
  store.execute(addSecond);
  refraction = store.getEntity('refractions', refraction.refraction_id);
  assert.equal(Object.keys(refraction.versions).length, 2);
  assert.deepEqual(refraction.versions[firstVersion.refraction_version_id].right_eye_values, firstVersion.right_eye_values);
  assert.deepEqual(store.getEntity('orders', confirmed.order_id).revisions[confirmed.confirmed_revision_id].order_refraction_snapshot, frozen);
});

test('Document FINAL ist unveraenderlich; Aenderung braucht Nachfolger statt Ueberschreiben', () => {
  const setup = setupConfirmedOrder('document');
  const first = documentDraft('document-final-1', 'ORDER_CONFIRMATION', 'ORDER', setup.order.order_id, setup.order.confirmed_revision_id);
  const createFirst = command('CREATE_DOCUMENT_DRAFT', { document: first }, 0, 'create-document-final-1');
  setup.store.execute(createFirst);
  const finalizeFirst = command('FINALIZE_DOCUMENT', {
    document_id: first.document_id,
    storage_reference: 'immutable://document/final-1.pdf',
    content_hash: 'sha256:document-final-1',
    mime_type: 'application/pdf'
  }, 1, 'finalize-document-final-1');
  setup.store.execute(finalizeFirst);
  const frozen = clone(setup.store.getEntity('documents', first.document_id));
  expectAtomicError(setup.store, command('FINALIZE_DOCUMENT', {
    document_id: first.document_id,
    storage_reference: 'immutable://document/changed.pdf',
    content_hash: 'sha256:changed',
    mime_type: 'application/pdf'
  }, frozen.version, 'overwrite-final-document'), 'IMMUTABLE_ENTITY');
  assert.deepEqual(setup.store.getEntity('documents', first.document_id), frozen);

  const successor = documentDraft('document-final-2', 'ORDER_CONFIRMATION', 'ORDER', setup.order.order_id, setup.order.confirmed_revision_id, {
    document_revision: 2,
    supersedes_document_id: first.document_id
  });
  setup.store.execute(command('CREATE_DOCUMENT_DRAFT', { document: successor }, 0, 'create-document-final-2'));
  assert.equal(setup.store.getEntity('documents', successor.document_id).supersedes_document_id, first.document_id);
});

test('Refunds sind append-only und projizieren PARTIALLY_REFUNDED/REFUNDED', () => {
  const setup = setupFinalInvoice('refund');
  const payment = command('RECORD_PAYMENT', {
    payment: {
      payment_id: 'payment-refund', invoice_id: setup.invoice.invoice_id,
      amount_minor: 11900, currency: 'EUR', method: 'CARD', source: 'MANUAL'
    }
  }, 0, 'payment-refund');
  setup.store.execute(payment);
  const invoice = setup.store.getEntity('invoices', setup.invoice.invoice_id);
  let ledger = paymentLedger(setup.store, invoice.invoice_id);
  const refundOne = command('RECORD_REFUND', {
    refund: {
      refund_id: 'refund-1', invoice_id: invoice.invoice_id, payment_id: 'payment-refund',
      amount_minor: 1900, currency: 'EUR', method: 'CARD', source: 'MANUAL', reason: 'Teilerstattung'
    }
  }, ledger.version, 'refund-1');
  setup.store.execute(refundOne);
  ledger = paymentLedger(setup.store, invoice.invoice_id);
  assert.equal(ledger.payment_status, 'PARTIALLY_REFUNDED');
  const refundTwo = command('RECORD_REFUND', {
    refund: {
      refund_id: 'refund-2', invoice_id: invoice.invoice_id, payment_id: 'payment-refund',
      amount_minor: 10000, currency: 'EUR', method: 'CARD', source: 'MANUAL', reason: 'Resterstattung'
    }
  }, ledger.version, 'refund-2');
  setup.store.execute(refundTwo);
  ledger = paymentLedger(setup.store, invoice.invoice_id);
  assert.equal(ledger.payment_status, 'REFUNDED');
  assert.equal(Object.keys(setup.store.getState().refunds).length, 2);
  expectAtomicError(setup.store, command('RECORD_REFUND', {
    refund: {
      refund_id: 'refund-too-much', invoice_id: invoice.invoice_id,
      amount_minor: 1, currency: 'EUR', method: 'CASH', source: 'MANUAL', reason: 'Unzulaessig'
    }
  }, ledger.version, 'refund-too-much'), 'REFUND_EXCEEDS_PAID');
});

test('Fehlgeschlagene Confirm-/Finalize-Commands hinterlassen keinerlei Teilzustand', () => {
  const store = core.createStore();
  const cust = createCustomer(store, 'rollback');
  const invalidDraft = createOrder(store, 'rollback', cust.customer_id, {
    revision: {
      items: [],
      totals: totals({ subtotal_minor: 0, tax_total_minor: 0, grand_total_minor: 0 })
    }
  });
  expectAtomicError(store, command('CONFIRM_ORDER', {
    order_id: invalidDraft.order_id,
    confirmation_document: documentDraft('must-not-exist', 'ORDER_CONFIRMATION', 'ORDER', invalidDraft.order_id, invalidDraft.active_revision_id)
  }, invalidDraft.version, 'invalid-confirm-rollback'), 'VALIDATION_ERROR');
  assert.equal(store.getEntity('documents', 'must-not-exist'), null);

  const valid = createOrder(store, 'rollback-valid', cust.customer_id);
  const confirmed = confirmOrder(store, valid.order_id, valid.version, 'rollback-valid').order;
  const revisionId = confirmed.confirmed_revision_id;
  const itemId = firstRevisionItem(confirmed.revisions[revisionId]).order_item_id;
  const invoice = createInvoice(store, 'rollback', cust.customer_id, confirmed.order_id, revisionId, itemId);
  expectAtomicError(store, command('FINALIZE_INVOICE', {
    invoice_id: invoice.invoice_id,
    invoice_number: 'R-ROLLBACK',
    numbering_profile_approved: true,
    document: documentDraft('invalid-invoice-document', 'INVOICE', 'INVOICE', invoice.invoice_id, undefined, {
      storage_reference: '', content_hash: '', mime_type: 'application/pdf'
    })
  }, invoice.version, 'invalid-finalize-rollback'), 'VALIDATION_ERROR');
  assert.equal(store.getEntity('documents', 'invalid-invoice-document'), null);
  assert.equal(store.getEntity('invoices', invoice.invoice_id).invoice_number, null);
});

test('Lifecycle, Fulfilment, Invoice, Payment und Document bleiben unabhaengige Dimensionen', () => {
  const setup = setupFinalInvoice('dimensions');
  let order = setup.store.getEntity('orders', setup.order.order_id);
  let invoice = setup.store.getEntity('invoices', setup.invoice.invoice_id);
  assert.equal(order.lifecycle_status, 'CONFIRMED');
  assert.equal(order.fulfilment.fulfilment_status, 'NOT_ORDERED');
  assert.equal(invoice.invoice_status, 'FINALIZED');
  assert.equal(paymentLedger(setup.store, invoice.invoice_id).payment_status, 'UNPAID');
  assert.equal(setup.store.getEntity('documents', invoice.final_document_id).content_status, 'FINAL');

  const ready = command('TRANSITION_FULFILMENT', {
    order_id: order.order_id,
    fulfilment_status: 'READY_FOR_HANDOVER',
    evidence: { quality_check: 'PASSED' },
    item_progress: fulfilmentProgress(order, {
      ready: true,
      quality_checked: true
    })
  }, order.version, 'dimensions-ready');
  setup.store.execute(ready);
  order = setup.store.getEntity('orders', order.order_id);
  invoice = setup.store.getEntity('invoices', invoice.invoice_id);
  assert.equal(order.lifecycle_status, 'CONFIRMED');
  assert.equal(order.fulfilment.fulfilment_status, 'READY_FOR_HANDOVER');
  assert.equal(invoice.invoice_status, 'FINALIZED');
  assert.equal(paymentLedger(setup.store, invoice.invoice_id).payment_status, 'UNPAID');

  const payment = command('RECORD_PAYMENT', {
    payment: {
      payment_id: 'payment-dimensions', invoice_id: invoice.invoice_id,
      amount_minor: 11900, currency: 'EUR', method: 'CASH', source: 'MANUAL'
    }
  }, 0, 'payment-dimensions');
  setup.store.execute(payment);
  assert.equal(paymentLedger(setup.store, invoice.invoice_id).payment_status, 'PAID');
  assert.equal(setup.store.getEntity('invoices', invoice.invoice_id).version, invoice.version);
  assert.equal(setup.store.getEntity('orders', order.order_id).fulfilment.fulfilment_status, 'READY_FOR_HANDOVER');
  assert.equal(setup.store.getEntity('orders', order.order_id).lifecycle_status, 'CONFIRMED');
});

test('AuditEvent enthaelt Actor, Correlation, Vorher/Nachher und entsteht genau einmal', () => {
  const store = core.createStore();
  const cust = createCustomer(store, 'audit');
  const draft = createOrder(store, 'audit', cust.customer_id);
  const confirmed = confirmOrder(store, draft.order_id, draft.version, 'audit');
  assert.equal(confirmed.result.auditEventIds.length, 1);
  const event = store.getEntity('auditEvents', confirmed.result.auditEventIds[0]);
  assert.equal(event.action, 'ORDER_CONFIRMED');
  assert.equal(event.correlation_id, confirmed.cmd.correlationId);
  assert.equal(event.actor_id, confirmed.cmd.actor.id);
  assert.equal(event.actor_source, confirmed.cmd.actor.source);
  assert.ok(event.previous_state_or_digest);
  assert.ok(event.new_state_or_digest);
  const count = Object.keys(store.getState().auditEvents).length;
  store.execute(clone(confirmed.cmd));
  assert.equal(Object.keys(store.getState().auditEvents).length, count);
});

test('Customer-Archivierung loescht nichts und gibt IDs/Nummer auch nach Reload nicht frei', () => {
  const store = core.createStore();
  const cust = createCustomer(store, 'archive');
  const archive = command('ARCHIVE_CUSTOMER', {
    customer_id: cust.customer_id,
    reason: 'Expliziter Archivierungstest'
  }, cust.version, 'archive-customer');
  store.execute(archive);
  const archived = store.getEntity('customers', cust.customer_id);
  assert.equal(archived.archived_at, BASE_TIME);
  assert.equal(archived.archive_reason, 'Expliziter Archivierungstest');
  assert.equal(Object.keys(store.getState().customers).length, 1);

  const restarted = core.createStore(store.getState());
  expectAtomicError(restarted, command('CREATE_CUSTOMER', {
    customer: customer('customer-after-archive', cust.customer_number)
  }, 0, 'reuse-archived-customer-number'), 'BUSINESS_NUMBER_RESERVED');
  expectAtomicError(restarted, command('CREATE_CUSTOMER', {
    customer: customer(cust.customer_id, 'K-AFTER-ARCHIVE')
  }, 0, 'reuse-archived-customer-id'), 'ENTITY_ALREADY_EXISTS');
});

test('Order-Storno bewahrt Fulfilment, Invoice, Payment und Documents unveraendert', () => {
  const setup = setupFinalInvoice('cancel-preserve');
  let order = setup.store.getEntity('orders', setup.order.order_id);
  const ready = command('TRANSITION_FULFILMENT', {
    order_id: order.order_id,
    fulfilment_status: 'READY_FOR_HANDOVER',
    evidence: { quality_check: 'PASSED' },
    item_progress: fulfilmentProgress(order, {
      ready: true,
      quality_checked: true
    })
  }, order.version, 'cancel-preserve-ready');
  setup.store.execute(ready);
  order = setup.store.getEntity('orders', order.order_id);
  const payment = command('RECORD_PAYMENT', {
    payment: {
      payment_id: 'payment-cancel-preserve',
      invoice_id: setup.invoice.invoice_id,
      amount_minor: 5000,
      currency: 'EUR',
      method: 'BANK_TRANSFER',
      source: 'MANUAL'
    }
  }, 0, 'payment-cancel-preserve');
  setup.store.execute(payment);

  const before = setup.store.getState();
  const cancel = command('CANCEL_ORDER', {
    order_id: order.order_id,
    confirmed: true,
    reason: 'Expliziter Stornotest'
  }, order.version, 'cancel-preserve-order');
  setup.store.execute(cancel);
  const after = setup.store.getState();
  const cancelled = setup.store.getEntity('orders', order.order_id);
  assert.equal(cancelled.lifecycle_status, 'CANCELLED');
  assert.deepEqual(cancelled.fulfilment, order.fulfilment);
  assert.deepEqual(after.invoices, before.invoices);
  assert.deepEqual(after.payments, before.payments);
  assert.deepEqual(after.paymentLedgers, before.paymentLedgers);
  assert.deepEqual(after.documents, before.documents);
  assert.ok(after.reservedBusinessNumbers.order[order.order_number.normalize('NFKC').trim().toUpperCase()]);
});

test('Payment- und Refund-Reversals sind append-only, projizieren korrekt und verhindern Doppelreversal', () => {
  const paymentSetup = setupFinalInvoice('reverse-payment');
  const payment = command('RECORD_PAYMENT', {
    payment: {
      payment_id: 'payment-reverse-original',
      invoice_id: paymentSetup.invoice.invoice_id,
      amount_minor: 11900,
      currency: 'EUR',
      method: 'CARD',
      source: 'MANUAL'
    }
  }, 0, 'payment-reverse-original');
  paymentSetup.store.execute(payment);
  let ledger = paymentLedger(paymentSetup.store, paymentSetup.invoice.invoice_id);
  const reverse = command('REVERSE_PAYMENT', {
    payment: {
      payment_id: 'payment-reverse-entry',
      invoice_id: paymentSetup.invoice.invoice_id,
      amount_minor: 11900,
      currency: 'EUR',
      method: 'CARD',
      source: 'MANUAL',
      reversal_of_payment_id: 'payment-reverse-original',
      reason: 'Fehlbuchung vollstaendig gegenbuchen'
    }
  }, ledger.version, 'payment-reverse-entry');
  paymentSetup.store.execute(reverse);
  ledger = paymentLedger(paymentSetup.store, paymentSetup.invoice.invoice_id);
  assert.equal(ledger.payment_status, 'UNPAID');
  assert.equal(Object.keys(paymentSetup.store.getState().payments).length, 2);
  assert.equal(paymentSetup.store.getEntity('payments', 'payment-reverse-original').reversal_of_payment_id, null);
  assert.equal(paymentSetup.store.getEntity('payments', 'payment-reverse-entry').reversal_of_payment_id, 'payment-reverse-original');
  expectAtomicError(paymentSetup.store, command('REVERSE_PAYMENT', {
    payment: {
      payment_id: 'payment-double-reverse',
      invoice_id: paymentSetup.invoice.invoice_id,
      amount_minor: 11900,
      currency: 'EUR',
      method: 'CARD',
      source: 'MANUAL',
      reversal_of_payment_id: 'payment-reverse-original',
      reason: 'Darf nicht doppelt gegenbuchen'
    }
  }, ledger.version, 'payment-double-reverse'), 'PAYMENT_DATA_INCONSISTENCY');

  const refundSetup = setupFinalInvoice('reverse-refund');
  refundSetup.store.execute(command('RECORD_PAYMENT', {
    payment: {
      payment_id: 'payment-before-refund-reverse',
      invoice_id: refundSetup.invoice.invoice_id,
      amount_minor: 11900,
      currency: 'EUR',
      method: 'CARD',
      source: 'MANUAL'
    }
  }, 0, 'payment-before-refund-reverse'));
  ledger = paymentLedger(refundSetup.store, refundSetup.invoice.invoice_id);
  refundSetup.store.execute(command('RECORD_REFUND', {
    refund: {
      refund_id: 'refund-reverse-original',
      invoice_id: refundSetup.invoice.invoice_id,
      payment_id: 'payment-before-refund-reverse',
      amount_minor: 1900,
      currency: 'EUR',
      method: 'CARD',
      source: 'MANUAL',
      reason: 'Teilerstattung'
    }
  }, ledger.version, 'refund-reverse-original'));
  ledger = paymentLedger(refundSetup.store, refundSetup.invoice.invoice_id);
  refundSetup.store.execute(command('REVERSE_REFUND', {
    refund: {
      refund_id: 'refund-reverse-entry',
      invoice_id: refundSetup.invoice.invoice_id,
      amount_minor: 1900,
      currency: 'EUR',
      method: 'CARD',
      source: 'MANUAL',
      reversal_of_refund_id: 'refund-reverse-original',
      reason: 'Erstattung war irrtuemlich'
    }
  }, ledger.version, 'refund-reverse-entry'));
  ledger = paymentLedger(refundSetup.store, refundSetup.invoice.invoice_id);
  assert.equal(ledger.payment_status, 'PAID');
  assert.equal(Object.keys(refundSetup.store.getState().refunds).length, 2);
  expectAtomicError(refundSetup.store, command('REVERSE_REFUND', {
    refund: {
      refund_id: 'refund-double-reverse',
      invoice_id: refundSetup.invoice.invoice_id,
      amount_minor: 1900,
      currency: 'EUR',
      method: 'CARD',
      source: 'MANUAL',
      reversal_of_refund_id: 'refund-reverse-original',
      reason: 'Darf nicht doppelt gegenbuchen'
    }
  }, ledger.version, 'refund-double-reverse'), 'PAYMENT_DATA_INCONSISTENCY');
});

test('InitialState prueft Payment-Ledger rechnerisch gegen append-only Transaktionen', () => {
  const setup = setupFinalInvoice('ledger-import');
  setup.store.execute(command('RECORD_PAYMENT', {
    payment: {
      payment_id: 'payment-ledger-import',
      invoice_id: setup.invoice.invoice_id,
      amount_minor: 5000,
      currency: 'EUR',
      method: 'CASH',
      source: 'MANUAL'
    }
  }, 0, 'payment-ledger-import'));
  const tampered = setup.store.getState();
  tampered.paymentLedgers[setup.invoice.invoice_id].paid_minor += 1;
  expectCode(() => core.createStore(tampered), 'INVALID_INITIAL_STATE');
});

test('Invoice-Nummernreservierung und finales Document rollen bei Kollision atomar zurueck', () => {
  const store = core.createStore();
  const cust = createCustomer(store, 'invoice-number');
  const firstOrder = confirmOrder(store, createOrder(store, 'invoice-number-a', cust.customer_id).order_id, 1, 'invoice-number-a').order;
  const secondOrder = confirmOrder(store, createOrder(store, 'invoice-number-b', cust.customer_id).order_id, 1, 'invoice-number-b').order;
  const firstRevision = firstOrder.revisions[firstOrder.confirmed_revision_id];
  const secondRevision = secondOrder.revisions[secondOrder.confirmed_revision_id];
  const first = createInvoice(store, 'invoice-number-a', cust.customer_id, firstOrder.order_id, firstOrder.confirmed_revision_id, firstRevisionItem(firstRevision).order_item_id);
  finalizeInvoice(store, first.invoice_id, first.version, 'invoice-number-a', 'R-UNIQUE');
  const second = createInvoice(store, 'invoice-number-b', cust.customer_id, secondOrder.order_id, secondOrder.confirmed_revision_id, firstRevisionItem(secondRevision).order_item_id);
  expectAtomicError(store, command('FINALIZE_INVOICE', {
    invoice_id: second.invoice_id,
    invoice_number: 'R-UNIQUE',
    numbering_profile_approved: true,
    document: documentDraft('document-invoice-number-collision', 'INVOICE', 'INVOICE', second.invoice_id, undefined, {
      document_number: 'R-UNIQUE',
      storage_reference: 'immutable://invoice/collision.pdf',
      content_hash: 'sha256:invoice-collision',
      mime_type: 'application/pdf'
    })
  }, second.version, 'finalize-invoice-number-collision'), 'BUSINESS_NUMBER_RESERVED');
  assert.equal(store.getEntity('documents', 'document-invoice-number-collision'), null);
  assert.equal(store.getEntity('invoices', second.invoice_id).invoice_status, 'DRAFT');
});

test('INVOICE und INVOICE_CORRECTION Documents sind fuer generische Document-Commands reserviert', () => {
  const setup = setupConfirmedOrder('protected-doc-create');
  ['INVOICE', 'INVOICE_CORRECTION'].forEach((documentType, index) => {
    expectAtomicError(setup.store, command('CREATE_DOCUMENT_DRAFT', {
      document: documentDraft(
        'protected-document-create-' + index,
        documentType,
        'ORDER',
        setup.order.order_id,
        setup.order.confirmed_revision_id
      )
    }, 0, 'protected-document-create-' + index), 'INVALID_STATE_TRANSITION');
  });

  const invoiceSetup = setupFinalInvoice('protected-doc-finalize');
  const invoiceDocument = invoiceSetup.store.getEntity('documents', invoiceSetup.invoice.final_document_id);
  expectAtomicError(invoiceSetup.store, command('FINALIZE_DOCUMENT', {
    document_id: invoiceDocument.document_id,
    storage_reference: 'immutable://invoice/bypass.pdf',
    content_hash: 'sha256:bypass-invoice-document',
    mime_type: 'application/pdf'
  }, invoiceDocument.version, 'protected-invoice-document-finalize'), 'INVALID_STATE_TRANSITION');

  const correction = invoiceDraft(
    'invoice-protected-correction',
    invoiceSetup.customer.customer_id,
    invoiceSetup.order.order_id,
    invoiceSetup.order.confirmed_revision_id,
    firstRevisionItem(invoiceSetup.order.revisions[invoiceSetup.order.confirmed_revision_id]).order_item_id
  );
  invoiceSetup.store.execute(command('CREATE_INVOICE_CORRECTION', {
    original_invoice_id: invoiceSetup.invoice.invoice_id,
    relation_id: 'relation-protected-correction',
    correction_type: 'REPLACEMENT',
    reason: 'Geschuetzter Korrekturbeleg im Regressionstest',
    invoice: correction
  }, invoiceSetup.invoice.version, 'create-protected-correction'));
  const correctionDraft = invoiceSetup.store.getEntity('invoices', correction.invoice_id);
  invoiceSetup.store.execute(command('FINALIZE_INVOICE_CORRECTION', {
    invoice_id: correction.invoice_id,
    invoice_number: 'KOR-PROTECTED',
    numbering_profile_approved: true,
    document: documentDraft(
      'document-protected-correction',
      'INVOICE_CORRECTION',
      'INVOICE',
      correction.invoice_id,
      undefined,
      {
        document_number: 'KOR-PROTECTED',
        storage_reference: 'immutable://correction/protected.pdf',
        content_hash: 'sha256:protected-correction-document',
        mime_type: 'application/pdf'
      }
    )
  }, correctionDraft.version, 'finalize-protected-correction'));
  const correctionDocument = invoiceSetup.store.getEntity('documents', 'document-protected-correction');
  expectAtomicError(invoiceSetup.store, command('FINALIZE_DOCUMENT', {
    document_id: correctionDocument.document_id,
    storage_reference: 'immutable://correction/bypass.pdf',
    content_hash: 'sha256:bypass-correction-document',
    mime_type: 'application/pdf'
  }, correctionDocument.version, 'protected-correction-document-finalize'), 'INVALID_STATE_TRANSITION');
});

test('Restore verlangt fuer CORRECTED Invoice genau eine finalisierte Korrekturrelation', () => {
  const setup = setupFinalInvoice('restore-corrected');
  const invalid = setup.store.getState();
  invalid.invoices[setup.invoice.invoice_id].invoice_status = 'CORRECTED';
  expectCode(() => core.createStore(invalid), 'INVALID_INITIAL_STATE');
});

test('Restore verlangt bei CANCELLED Order vollstaendige Cancellation-Metadaten', () => {
  const setup = setupConfirmedOrder('restore-cancelled');
  const invalid = setup.store.getState();
  invalid.orders[setup.order.order_id].lifecycle_status = 'CANCELLED';
  invalid.orders[setup.order.order_id].cancellation_metadata = null;
  expectCode(() => core.createStore(invalid), 'INVALID_INITIAL_STATE');
});

test('Restore lehnt doppelte Document-Revision innerhalb desselben Scopes ab', () => {
  const setup = setupConfirmedOrder('restore-document-revision');
  const firstId = 'document-restore-revision-1';
  setup.store.execute(command('CREATE_DOCUMENT_DRAFT', {
    document: documentDraft(
      firstId,
      'ORDER_CONFIRMATION',
      'ORDER',
      setup.order.order_id,
      setup.order.confirmed_revision_id
    )
  }, 0, 'create-restore-document-revision-1'));
  const invalid = setup.store.getState();
  const secondId = 'document-restore-revision-duplicate';
  invalid.documents[secondId] = Object.assign(clone(invalid.documents[firstId]), {
    document_id: secondId
  });
  invalid.reservedTechnicalIds[secondId] = { kind: 'document', owner_id: secondId };
  expectCode(() => core.createStore(invalid), 'INVALID_INITIAL_STATE');
});

test('Restore lehnt FINALIZED Invoice ohne issue_date ab', () => {
  const setup = setupFinalInvoice('restore-invoice-issue-date');
  const invalid = setup.store.getState();
  invalid.invoices[setup.invoice.invoice_id].issue_date = null;
  expectCode(() => core.createStore(invalid), 'INVALID_INITIAL_STATE');
});

test('Restore lehnt FINALIZED Invoice mit leerem issuer_snapshot ab', () => {
  const setup = setupFinalInvoice('restore-invoice-issuer');
  const invalid = setup.store.getState();
  invalid.invoices[setup.invoice.invoice_id].issuer_snapshot = {};
  expectCode(() => core.createStore(invalid), 'INVALID_INITIAL_STATE');
});

test('Restore lehnt FINAL Document ohne mime_type ab', () => {
  const setup = setupFinalInvoice('restore-document-mime');
  const invalid = setup.store.getState();
  invalid.documents[setup.invoice.final_document_id].mime_type = null;
  expectCode(() => core.createStore(invalid), 'INVALID_INITIAL_STATE');
});

test('Restore lehnt NO_SHOW Appointment ohne No-show-Metadaten ab', () => {
  const store = core.createStore();
  const cust = createCustomer(store, 'restore-no-show');
  const appt = createAppointment(store, 'restore-no-show', cust.customer_id, {
    start_at: '2026-08-20T08:00:00.000Z',
    end_at: '2026-08-20T09:00:00.000Z'
  });
  store.execute(command('CONFIRM_APPOINTMENT', {
    appointment_id: appt.appointment_id
  }, appt.version, 'confirm-restore-no-show'));
  const confirmed = store.getEntity('appointments', appt.appointment_id);
  store.execute(command('MARK_APPOINTMENT_NO_SHOW', {
    appointment_id: appt.appointment_id,
    reason: 'Nicht erschienen'
  }, confirmed.version, 'mark-restore-no-show', {
    occurredAt: '2026-08-22T10:00:00.000Z'
  }));
  const invalid = store.getState();
  invalid.appointments[appt.appointment_id].no_show = null;
  expectCode(() => core.createStore(invalid), 'INVALID_INITIAL_STATE');
});

test('Restore lehnt DRAFT Document mit finalen Artefaktfeldern ab', () => {
  const setup = setupConfirmedOrder('restore-draft-document-artifact');
  const documentId = 'document-restore-draft-artifact';
  setup.store.execute(command('CREATE_DOCUMENT_DRAFT', {
    document: documentDraft(
      documentId,
      'OTHER',
      'ORDER',
      setup.order.order_id,
      undefined
    )
  }, 0, 'create-restore-draft-document-artifact'));
  const invalid = setup.store.getState();
  invalid.documents[documentId].storage_reference = 'immutable://document/draft-must-not-have-artifact.pdf';
  invalid.documents[documentId].content_hash = 'sha256:draft-must-not-have-artifact';
  invalid.documents[documentId].mime_type = 'application/pdf';
  invalid.documents[documentId].finalized_at = BASE_TIME;
  expectCode(() => core.createStore(invalid), 'INVALID_INITIAL_STATE');
});

test('READY_FOR_HANDOVER blockiert Revision mit neuen Item-IDs atomar', () => {
  const setup = setupConfirmedOrder('revise-after-ready');
  let order = setup.store.getEntity('orders', setup.order.order_id);
  setup.store.execute(command('TRANSITION_FULFILMENT', {
    order_id: order.order_id,
    fulfilment_status: 'READY_FOR_HANDOVER',
    evidence: { quality_check: 'PASSED' },
    item_progress: fulfilmentProgress(order, {
      ready: true,
      quality_checked: true
    })
  }, order.version, 'ready-before-revise'));
  order = setup.store.getEntity('orders', order.order_id);

  const replacement = revision('revision-after-ready-2', 2, {
    predecessor_revision_id: order.confirmed_revision_id,
    items: [orderItem('item-after-ready-new')]
  });
  expectAtomicError(setup.store, command('REVISE_CONFIRMED_ORDER', {
    order_id: order.order_id,
    revision: replacement,
    change_reason: 'Neue Position nach bereits erreichter Abholbereitschaft'
  }, order.version, 'revise-after-ready'), 'INVALID_STATE_TRANSITION');

  const unchanged = setup.store.getEntity('orders', order.order_id);
  assert.deepEqual(unchanged, order);
  assert.doesNotThrow(() => coreModule.createStore(setup.store.getState()));
});

test('Generische ORDER_CONFIRMATION darf nicht mit CUSTOMER verknuepft werden', () => {
  const setup = setupConfirmedOrder('confirmation-customer-relation');
  expectAtomicError(setup.store, command('CREATE_DOCUMENT_DRAFT', {
    document: documentDraft(
      'document-confirmation-customer-relation',
      'ORDER_CONFIRMATION',
      'CUSTOMER',
      setup.customer.customer_id,
      setup.order.confirmed_revision_id
    )
  }, 0, 'confirmation-customer-relation'), 'VALIDATION_ERROR');
  assert.equal(setup.store.getEntity('documents', 'document-confirmation-customer-relation'), null);
});

test('Generischer COST_ESTIMATE darf nicht mit CUSTOMER verknuepft werden', () => {
  const store = core.createStore();
  const cust = createCustomer(store, 'estimate-customer-relation');
  const draft = createOrder(store, 'estimate-customer-relation', cust.customer_id);
  expectAtomicError(store, command('CREATE_DOCUMENT_DRAFT', {
    document: documentDraft(
      'document-estimate-customer-relation',
      'COST_ESTIMATE',
      'CUSTOMER',
      cust.customer_id,
      draft.active_revision_id
    )
  }, 0, 'estimate-customer-relation'), 'VALIDATION_ERROR');
  assert.equal(store.getEntity('documents', 'document-estimate-customer-relation'), null);
});

test('CREATE_ORDER darf cancelled source_appointment_id nicht als Provenienz einschleusen', () => {
  const store = core.createStore();
  const cust = createCustomer(store, 'provenance-cancelled-appointment');
  const appt = createAppointment(store, 'provenance-cancelled-appointment', cust.customer_id);
  store.execute(command('CANCEL_APPOINTMENT', {
    appointment_id: appt.appointment_id,
    source: 'CUSTOMER',
    reason: 'Termin vor Auftragserstellung abgesagt'
  }, appt.version, 'cancel-provenance-appointment'));
  const cancelled = store.getEntity('appointments', appt.appointment_id);

  expectAtomicError(store, command('CREATE_ORDER', {
    order_id: 'order-provenance-cancelled-bypass',
    order_number: 'A-PROVENANCE-CANCELLED-BYPASS',
    customer_id: cust.customer_id,
    source_appointment_id: cancelled.appointment_id,
    fulfilment_id: 'fulfilment-provenance-cancelled-bypass',
    revision: revision('revision-provenance-cancelled-bypass-1', 1)
  }, 0, 'create-order-provenance-cancelled-bypass'), 'VALIDATION_ERROR');

  expectAtomicError(store, command('CREATE_ORDER_FROM_APPOINTMENT', {
    appointment_id: cancelled.appointment_id,
    order_id: 'order-provenance-cancelled-dedicated',
    order_number: 'A-PROVENANCE-CANCELLED-DEDICATED',
    fulfilment_id: 'fulfilment-provenance-cancelled-dedicated',
    revision: revision('revision-provenance-cancelled-dedicated-1', 1)
  }, cancelled.version, 'create-order-provenance-cancelled-dedicated'), 'INVALID_STATE_TRANSITION');

  assert.equal(Object.keys(store.getState().orders).length, 0);
});

test('CREATE_ORDER darf duplicated_from_order_id nicht frei erfinden', () => {
  const store = core.createStore();
  const cust = createCustomer(store, 'provenance-duplicate-bypass');
  expectAtomicError(store, command('CREATE_ORDER', {
    order_id: 'order-provenance-duplicate-bypass',
    order_number: 'A-PROVENANCE-DUPLICATE-BYPASS',
    customer_id: cust.customer_id,
    duplicated_from_order_id: 'order-nicht-existent',
    fulfilment_id: 'fulfilment-provenance-duplicate-bypass',
    revision: revision('revision-provenance-duplicate-bypass-1', 1)
  }, 0, 'create-order-provenance-duplicate-bypass'), 'VALIDATION_ERROR');
  assert.equal(store.getEntity('orders', 'order-provenance-duplicate-bypass'), null);
});

test('Meta-Invariante restauriert den Zustand nach jedem erfolgreichen Command', () => {
  const checksBefore = successfulReloadChecks;
  const store = core.createStore();
  createCustomer(store, 'reload-meta');
  assert.equal(successfulReloadChecks, checksBefore + 1);
  assert.deepEqual(coreModule.createStore(store.getState()).getState(), store.getState());
});

test('Restore lehnt zyklische Objektgraphen fail-closed ab', () => {
  const setup = setupConfirmedOrder('restore-cycle');
  const invalid = setup.store.getState();
  const entity = invalid.customers[setup.customer.customer_id];
  entity.cyclic_reference = entity;
  expectInvalidInitialState(invalid, 'zyklischer Customer');
});

test('Restore lehnt Date-Instanzen und Objekte mit benutzerdefiniertem Prototyp ab', () => {
  const setup = setupConfirmedOrder('restore-prototypes');

  const withDate = setup.store.getState();
  withDate.customers[setup.customer.customer_id].created_at = new Date(BASE_TIME);
  expectInvalidInitialState(withDate, 'Date als persisted created_at');

  const withCustomPrototype = setup.store.getState();
  const address = withCustomPrototype.customers[setup.customer.customer_id].addresses[0];
  Object.setPrototypeOf(address, { inherited_marker: true });
  expectInvalidInitialState(withCustomPrototype, 'CustomerAddress mit Custom-Prototype');
});

test('Restore lehnt undefined, function, symbol und bigint an Persistenzfeldern ab', () => {
  const setup = setupConfirmedOrder('restore-json-primitives');
  const customerId = setup.customer.customer_id;
  [
    {
      label: 'undefined',
      mutate(state) { state.customers[customerId].first_name = undefined; }
    },
    {
      label: 'function',
      mutate(state) { state.customers[customerId].last_name = function invalidPersistedFunction() {}; }
    },
    {
      label: 'symbol',
      mutate(state) { state.customers[customerId].salutation = Symbol('invalid-persisted-symbol'); }
    },
    {
      label: 'bigint',
      mutate(state) { state.customers[customerId].version = 1n; }
    }
  ].forEach(testCase => {
    const invalid = setup.store.getState();
    testCase.mutate(invalid);
    expectInvalidInitialState(invalid, testCase.label);
  });
});

test('Restore lehnt Array-Loch, Accessor und nicht-enumerierbare Zusatzdaten ab', () => {
  const setup = setupConfirmedOrder('restore-descriptors');
  const customerId = setup.customer.customer_id;

  const withArrayHole = setup.store.getState();
  delete withArrayHole.customers[customerId].addresses[0];
  expectInvalidInitialState(withArrayHole, 'sparse CustomerAddress-Liste');

  const withAccessor = setup.store.getState();
  Object.defineProperty(withAccessor.customers[customerId], 'computed_value', {
    enumerable: true,
    configurable: true,
    get() { return 'darf nicht ausgewertet werden'; }
  });
  expectInvalidInitialState(withAccessor, 'Accessor im Customer-Snapshot');

  const withHiddenData = setup.store.getState();
  Object.defineProperty(withHiddenData.customers[customerId], 'hidden_value', {
    enumerable: false,
    configurable: true,
    writable: true,
    value: 'darf nicht verloren gehen'
  });
  expectInvalidInitialState(withHiddenData, 'nicht-enumerierbares Customer-Feld');
});

test('Restore lehnt nicht-endliche und unsichere Integer an Versions- und Geldfeldern ab', () => {
  const setup = setupConfirmedOrder('restore-numbers');
  const orderId = setup.order.order_id;
  const revisionId = setup.order.confirmed_revision_id;
  const itemId = setup.order.revisions[revisionId].item_order[0];
  [
    {
      label: 'NaN stateVersion',
      mutate(state) { state.stateVersion = Number.NaN; }
    },
    {
      label: 'Infinity Order-Version',
      mutate(state) { state.orders[orderId].version = Number.POSITIVE_INFINITY; }
    },
    {
      label: '-Infinity Geldbetrag',
      mutate(state) { state.orders[orderId].revisions[revisionId].totals.subtotal_minor = Number.NEGATIVE_INFINITY; }
    },
    {
      label: 'unsafe Integer stateVersion',
      mutate(state) { state.stateVersion = Number.MAX_SAFE_INTEGER + 1; }
    },
    {
      label: 'unsafe Integer Geldbetrag',
      mutate(state) { state.orders[orderId].revisions[revisionId].items[itemId].unit_price_minor = Number.MAX_SAFE_INTEGER + 1; }
    }
  ].forEach(testCase => {
    const invalid = setup.store.getState();
    testCase.mutate(invalid);
    expectInvalidInitialState(invalid, testCase.label);
  });
});

test('Restore validiert Appointment-Zeitstrings und location_type fail-closed', () => {
  const store = core.createStore();
  const cust = createCustomer(store, 'restore-appointment-fields');
  const appt = createAppointment(store, 'restore-appointment-fields', cust.customer_id);
  [
    {
      label: 'ungueltiges start_at',
      mutate(state) { state.appointments[appt.appointment_id].start_at = 'kein-zeitstempel'; }
    },
    {
      label: 'ungueltiges end_at',
      mutate(state) { state.appointments[appt.appointment_id].end_at = '2026-99-99T99:99:99Z'; }
    },
    {
      label: 'unbekanntes location_type',
      mutate(state) { state.appointments[appt.appointment_id].location_type = 'TELEPORT'; }
    }
  ].forEach(testCase => {
    const invalid = store.getState();
    testCase.mutate(invalid);
    expectInvalidInitialState(invalid, testCase.label);
  });
});

test('Restore validiert issue_date finaler Invoices und finalized_at finaler Documents', () => {
  const setup = setupFinalInvoice('restore-final-dates');

  const invalidIssueDate = setup.store.getState();
  invalidIssueDate.invoices[setup.invoice.invoice_id].issue_date = '2026-02-30';
  expectInvalidInitialState(invalidIssueDate, 'unmoegliches Invoice issue_date');

  const invalidDocumentTimestamp = setup.store.getState();
  invalidDocumentTimestamp.documents[setup.invoice.final_document_id].finalized_at = 'kein-zeitstempel';
  expectInvalidInitialState(invalidDocumentTimestamp, 'ungueltiges Document finalized_at');
});

test('Legitimer JSON-Roundtrip bleibt vollstaendig und erneut ladbar', () => {
  const setup = setupFinalInvoice('restore-json-roundtrip');
  const snapshot = setup.store.getState();
  const roundTripped = JSON.parse(JSON.stringify(snapshot));
  const restored = core.createStore(roundTripped);
  assert.deepEqual(restored.getState(), snapshot);
});

test('Restore lehnt Self- und Cycle-Links in der Revision-Predecessor-Kette ab', () => {
  const setup = setupConfirmedOrder('restore-predecessor-cycle');
  const firstRevisionId = setup.order.confirmed_revision_id;
  const secondRevisionId = 'revision-restore-predecessor-cycle-2';
  setup.store.execute(command('REVISE_CONFIRMED_ORDER', {
    order_id: setup.order.order_id,
    revision: revision(secondRevisionId, 2, {
      predecessor_revision_id: firstRevisionId,
      items: [orderItem('item-restore-predecessor-cycle-2')]
    }),
    change_reason: 'Gueltige zweite Revision als Ausgangszustand'
  }, setup.order.version, 'create-restore-predecessor-cycle'));

  const selfLinked = setup.store.getState();
  selfLinked.orders[setup.order.order_id].revisions[secondRevisionId].predecessor_revision_id = secondRevisionId;
  expectInvalidInitialState(selfLinked, 'Revision verweist auf sich selbst');

  const cyclic = setup.store.getState();
  cyclic.orders[setup.order.order_id].revisions[firstRevisionId].predecessor_revision_id = secondRevisionId;
  cyclic.orders[setup.order.order_id].revisions[secondRevisionId].predecessor_revision_id = firstRevisionId;
  expectInvalidInitialState(cyclic, 'zyklische Revision-Predecessor-Kette');

  const otherOrder = createOrder(
    setup.store,
    'restore-predecessor-other-order',
    setup.customer.customer_id
  );
  const crossOrder = setup.store.getState();
  crossOrder.orders[setup.order.order_id].revisions[secondRevisionId].predecessor_revision_id = otherOrder.active_revision_id;
  expectInvalidInitialState(crossOrder, 'Revision-Predecessor aus anderer Order');
});

test('Restore lehnt unbekannten OrderPriceAdjustment-Kind MAGIC ab', () => {
  const store = core.createStore();
  const cust = createCustomer(store, 'restore-adjustment-kind');
  const itemId = 'item-restore-adjustment-kind';
  const adjustmentId = 'adjustment-restore-kind';
  const draft = createOrder(store, 'restore-adjustment-kind', cust.customer_id, {
    revision: {
      items: [orderItem(itemId)],
      adjustments: [{
        order_price_adjustment_id: adjustmentId,
        order_item_id: itemId,
        kind: 'ABSOLUTE',
        basis_amount_minor: 11900,
        value: 0,
        amount_minor: 0,
        label: 'Gueltige Nullanpassung fuer Restore-Test'
      }]
    }
  });
  const invalid = store.getState();
  invalid.orders[draft.order_id].revisions[draft.active_revision_id].adjustments[adjustmentId].kind = 'MAGIC';
  expectInvalidInitialState(invalid, 'unbekannter Adjustment-Kind');
});

test('Restore lehnt archivierten Customer ohne archive_reason ab', () => {
  const store = core.createStore();
  const cust = createCustomer(store, 'restore-archive-reason');
  store.execute(command('ARCHIVE_CUSTOMER', {
    customer_id: cust.customer_id,
    reason: 'Gueltiger Archivierungsgrund'
  }, cust.version, 'archive-restore-reason'));
  const invalid = store.getState();
  invalid.customers[cust.customer_id].archive_reason = null;
  expectInvalidInitialState(invalid, 'archivierter Customer ohne Grund');
});

test('Restore verlangt vollstaendige Payment-Herkunfts-, Zeit- und Actor-Fakten', () => {
  const setup = setupFinalInvoice('restore-payment-metadata');
  const paymentId = 'payment-restore-metadata';
  setup.store.execute(command('RECORD_PAYMENT', {
    payment: {
      payment_id: paymentId,
      invoice_id: setup.invoice.invoice_id,
      amount_minor: 11900,
      currency: 'EUR',
      occurred_at: '2026-08-22T10:00:00.000Z',
      method: 'CARD',
      source: 'MANUAL'
    }
  }, 0, 'payment-restore-metadata'));
  [
    { label: 'Payment ohne method', mutate(payment) { payment.method = null; } },
    { label: 'Payment ohne source', mutate(payment) { payment.source = ''; } },
    { label: 'Payment mit ungueltigem occurred_at', mutate(payment) { payment.occurred_at = 'kein-zeitstempel'; } },
    { label: 'Payment mit ungueltigem created_at', mutate(payment) { payment.created_at = 'kein-zeitstempel'; } },
    { label: 'Payment ohne Actor-Source', mutate(payment) { payment.created_by = { id: 'employee-001' }; } }
  ].forEach(testCase => {
    const invalid = setup.store.getState();
    testCase.mutate(invalid.payments[paymentId]);
    expectInvalidInitialState(invalid, testCase.label);
  });
});

test('Restore verlangt vollstaendige Refund-Herkunfts-, Zeit- und Actor-Fakten', () => {
  const setup = setupFinalInvoice('restore-refund-metadata');
  const paymentId = 'payment-before-restore-refund';
  setup.store.execute(command('RECORD_PAYMENT', {
    payment: {
      payment_id: paymentId,
      invoice_id: setup.invoice.invoice_id,
      amount_minor: 11900,
      currency: 'EUR',
      method: 'CARD',
      source: 'MANUAL'
    }
  }, 0, 'payment-before-restore-refund'));
  const refundId = 'refund-restore-metadata';
  setup.store.execute(command('RECORD_REFUND', {
    refund: {
      refund_id: refundId,
      invoice_id: setup.invoice.invoice_id,
      payment_id: paymentId,
      amount_minor: 1900,
      currency: 'EUR',
      occurred_at: '2026-08-22T11:00:00.000Z',
      method: 'CARD',
      source: 'MANUAL',
      reason: 'Gueltige Teilerstattung'
    }
  }, 1, 'refund-restore-metadata'));
  [
    { label: 'Refund ohne method', mutate(refund) { refund.method = null; } },
    { label: 'Refund ohne source', mutate(refund) { refund.source = ''; } },
    { label: 'Refund mit ungueltigem occurred_at', mutate(refund) { refund.occurred_at = 'kein-zeitstempel'; } },
    { label: 'Refund mit ungueltigem created_at', mutate(refund) { refund.created_at = 'kein-zeitstempel'; } },
    { label: 'Refund ohne Actor-Source', mutate(refund) { refund.created_by = {}; } }
  ].forEach(testCase => {
    const invalid = setup.store.getState();
    testCase.mutate(invalid.refunds[refundId]);
    expectInvalidInitialState(invalid, testCase.label);
  });
});

test('Restore lehnt leere InvoiceLine-Beschreibung und leeren Tax-Snapshot ab', () => {
  const setup = setupFinalInvoice('restore-invoice-line-fuzz');
  const invoice = setup.store.getEntity('invoices', setup.invoice.invoice_id);
  const lineId = invoice.line_order[0];

  const withoutDescription = setup.store.getState();
  withoutDescription.invoices[invoice.invoice_id].lines[lineId].description_snapshot = '';
  expectInvalidInitialState(withoutDescription, 'InvoiceLine ohne Beschreibung');

  const withoutTaxSnapshot = setup.store.getState();
  withoutTaxSnapshot.invoices[invoice.invoice_id].lines[lineId].tax_profile_snapshot = {};
  expectInvalidInitialState(withoutTaxSnapshot, 'InvoiceLine ohne Tax-Snapshot');
});

test('Restore lehnt leere/unsinnige tax_summary und FINAL Invoice ohne Leistungszeitraum ab', () => {
  const setup = setupFinalInvoice('restore-invoice-summary-fuzz');
  const invoiceId = setup.invoice.invoice_id;

  const emptySummary = setup.store.getState();
  emptySummary.invoices[invoiceId].tax_summary = {};
  expectInvalidInitialState(emptySummary, 'leere Invoice tax_summary');

  const inconsistentSummary = setup.store.getState();
  inconsistentSummary.invoices[invoiceId].tax_summary = {
    currency: 'USD',
    profiles: [],
    net_total_minor: 1,
    tax_total_minor: 2
  };
  expectInvalidInitialState(inconsistentSummary, 'widerspruechliche Invoice tax_summary');

  const withoutServicePeriod = setup.store.getState();
  withoutServicePeriod.invoices[invoiceId].service_period_or_date = '';
  expectInvalidInitialState(withoutServicePeriod, 'finale Invoice ohne Leistungszeitraum');
});

test('Restore verlangt bei SHIPMENT-Handover Empfaenger- und Zustellnachweis', () => {
  const setup = setupConfirmedOrder('restore-shipment-evidence');
  let order = setup.store.getEntity('orders', setup.order.order_id);
  setup.store.execute(command('TRANSITION_FULFILMENT', {
    order_id: order.order_id,
    fulfilment_status: 'READY_FOR_HANDOVER',
    evidence: { quality_check: 'PASSED' },
    item_progress: fulfilmentProgress(order, {
      ready: true,
      quality_checked: true
    })
  }, order.version, 'ready-restore-shipment-evidence'));
  order = setup.store.getEntity('orders', order.order_id);
  setup.store.execute(command('TRANSITION_FULFILMENT', {
    order_id: order.order_id,
    fulfilment_status: 'HANDED_OVER',
    evidence: { shipment_status: 'DELIVERED' },
    handover: {
      recipient_snapshot: { display_name: 'Nelly Krystek' },
      handed_over_at: '2026-08-22T10:00:00.000Z',
      handover_mode: 'SHIPMENT',
      delivery_evidence: { carrier: 'DHL', tracking_number: 'TRACK-RESTORE-001' }
    }
  }, order.version, 'handover-restore-shipment-evidence'));

  const withoutRecipient = setup.store.getState();
  withoutRecipient.orders[order.order_id].fulfilment.handover.recipient_snapshot = null;
  expectInvalidInitialState(withoutRecipient, 'SHIPMENT ohne recipient_snapshot');

  const withoutDeliveryEvidence = setup.store.getState();
  withoutDeliveryEvidence.orders[order.order_id].fulfilment.handover.delivery_evidence = null;
  expectInvalidInitialState(withoutDeliveryEvidence, 'SHIPMENT ohne delivery_evidence');
});

test('Restore lehnt finales Document Revision 2 ohne korrekte Supersession-Kette ab', () => {
  const setup = setupConfirmedOrder('restore-document-chain');
  const firstId = 'document-restore-chain-1';
  setup.store.execute(command('CREATE_DOCUMENT_DRAFT', {
    document: documentDraft(firstId, 'OTHER', 'ORDER', setup.order.order_id, undefined)
  }, 0, 'create-document-restore-chain-1'));
  let first = setup.store.getEntity('documents', firstId);
  setup.store.execute(command('FINALIZE_DOCUMENT', {
    document_id: firstId,
    storage_reference: 'immutable://document/restore-chain-1.pdf',
    content_hash: 'sha256:restore-chain-1',
    mime_type: 'application/pdf'
  }, first.version, 'finalize-document-restore-chain-1'));

  const secondId = 'document-restore-chain-2';
  setup.store.execute(command('CREATE_DOCUMENT_DRAFT', {
    document: documentDraft(secondId, 'OTHER', 'ORDER', setup.order.order_id, undefined, {
      document_revision: 2,
      supersedes_document_id: firstId
    })
  }, 0, 'create-document-restore-chain-2'));
  const second = setup.store.getEntity('documents', secondId);
  setup.store.execute(command('FINALIZE_DOCUMENT', {
    document_id: secondId,
    storage_reference: 'immutable://document/restore-chain-2.pdf',
    content_hash: 'sha256:restore-chain-2',
    mime_type: 'application/pdf'
  }, second.version, 'finalize-document-restore-chain-2'));

  const withoutChain = setup.store.getState();
  withoutChain.documents[firstId].superseded_by_document_id = null;
  withoutChain.documents[secondId].supersedes_document_id = null;
  expectInvalidInitialState(withoutChain, 'Document Revision 2 ohne Supersession');

  const nonReciprocal = setup.store.getState();
  nonReciprocal.documents[firstId].superseded_by_document_id = null;
  expectInvalidInitialState(nonReciprocal, 'nicht reziproke Document-Supersession');
});

test('Restore validiert Order-, Revision-, Fulfilment- und Storno-Zeitstempel', () => {
  const setup = setupConfirmedOrder('restore-order-timestamp-audit');
  const orderId = setup.order.order_id;
  const revisionId = setup.order.confirmed_revision_id;
  [
    {
      label: 'ungueltiges Order created_at',
      mutate(state) { state.orders[orderId].created_at = 'kein-zeitstempel'; }
    },
    {
      label: 'ungueltiges Revision frozen_at',
      mutate(state) { state.orders[orderId].revisions[revisionId].frozen_at = 'kein-zeitstempel'; }
    },
    {
      label: 'ungueltiges Fulfilment updated_at',
      mutate(state) { state.orders[orderId].fulfilment.updated_at = 'kein-zeitstempel'; }
    }
  ].forEach(testCase => {
    const invalid = setup.store.getState();
    testCase.mutate(invalid);
    expectInvalidInitialState(invalid, testCase.label);
  });

  const current = setup.store.getEntity('orders', orderId);
  setup.store.execute(command('CANCEL_ORDER', {
    order_id: orderId,
    confirmed: true,
    reason: 'Gueltiges Storno fuer Timestamp-Regression'
  }, current.version, 'cancel-restore-order-timestamp-audit'));
  const invalidCancellationTime = setup.store.getState();
  invalidCancellationTime.orders[orderId].cancellation_metadata.cancelled_at = 'kein-zeitstempel';
  expectInvalidInitialState(invalidCancellationTime, 'ungueltiges Order cancellation_metadata.cancelled_at');
});

test('Restore validiert previous_status und source einer Appointment-Cancellation', () => {
  const store = core.createStore();
  const cust = createCustomer(store, 'restore-appointment-cancellation-audit');
  const appt = createAppointment(store, 'restore-appointment-cancellation-audit', cust.customer_id);
  store.execute(command('CANCEL_APPOINTMENT', {
    appointment_id: appt.appointment_id,
    source: 'CUSTOMER',
    reason: 'Gueltige Terminabsage fuer Restore-Test'
  }, appt.version, 'cancel-restore-appointment-cancellation-audit'));

  const invalidPreviousStatus = store.getState();
  invalidPreviousStatus.appointments[appt.appointment_id].cancellation.previous_status = 'MAGIC';
  expectInvalidInitialState(invalidPreviousStatus, 'Appointment Cancellation mit MAGIC previous_status');

  const invalidSource = store.getState();
  invalidSource.appointments[appt.appointment_id].cancellation.source = '';
  expectInvalidInitialState(invalidSource, 'Appointment Cancellation ohne source');
});

test('Restore validiert changed_at der Appointment-Reschedule-Historie', () => {
  const store = core.createStore();
  const cust = createCustomer(store, 'restore-reschedule-history-audit');
  const appt = createAppointment(store, 'restore-reschedule-history-audit', cust.customer_id);
  store.execute(command('RESCHEDULE_APPOINTMENT', {
    appointment_id: appt.appointment_id,
    start_at: '2026-09-03T10:00:00.000Z',
    end_at: '2026-09-03T11:00:00.000Z',
    timezone: 'Europe/Berlin',
    reason: 'Gueltige Verschiebung fuer Restore-Test'
  }, appt.version, 'reschedule-restore-history-audit'));
  const invalid = store.getState();
  invalid.appointments[appt.appointment_id].reschedule_history[0].changed_at = 'kein-zeitstempel';
  expectInvalidInitialState(invalid, 'Reschedule-Historie mit ungueltigem changed_at');
});

test('Restore validiert AuditEvent-Zeit, Actor, Action und unveraenderliche Version', () => {
  const store = core.createStore();
  createCustomer(store, 'restore-audit-event-fields');
  const eventId = Object.keys(store.getState().auditEvents)[0];
  assert.ok(eventId, 'Ausgangszustand muss ein AuditEvent enthalten');
  [
    {
      label: 'AuditEvent mit ungueltigem occurred_at',
      mutate(event) { event.occurred_at = 'kein-zeitstempel'; }
    },
    {
      label: 'AuditEvent mit leerem actor',
      mutate(event) { event.actor = {}; }
    },
    {
      label: 'AuditEvent mit leerer action',
      mutate(event) { event.action = ''; }
    },
    {
      label: 'AuditEvent mit Version 2',
      mutate(event) { event.version = 2; }
    }
  ].forEach(testCase => {
    const invalid = store.getState();
    testCase.mutate(invalid.auditEvents[eventId]);
    expectInvalidInitialState(invalid, testCase.label);
  });
});

test('Restore lehnt CANCELLED Invoice ohne vollstaendige Cancellation-Fakten ab', () => {
  const setup = setupConfirmedOrder('restore-cancelled-invoice-audit');
  const revisionId = setup.order.confirmed_revision_id;
  const itemId = firstRevisionItem(setup.order.revisions[revisionId]).order_item_id;
  const invoice = createInvoice(
    setup.store,
    'restore-cancelled-invoice-audit',
    setup.customer.customer_id,
    setup.order.order_id,
    revisionId,
    itemId
  );
  const invalid = setup.store.getState();
  invalid.invoices[invoice.invoice_id].invoice_status = 'CANCELLED';
  expectInvalidInitialState(invalid, 'CANCELLED Invoice ohne Cancellation-Metadaten');
});

test('Restore lehnt PERSON ohne Vor- und Nachnamen ab', () => {
  const store = core.createStore();
  const cust = createCustomer(store, 'restore-person-name-parity');
  const invalid = store.getState();
  invalid.customers[cust.customer_id].first_name = null;
  invalid.customers[cust.customer_id].last_name = null;
  expectInvalidInitialState(invalid, 'PERSON ohne first_name und last_name');
});

test('Restore verlangt Appointment-Service, Zeitzone und Quelle', () => {
  const store = core.createStore();
  const cust = createCustomer(store, 'restore-appointment-required-parity');
  const appt = createAppointment(store, 'restore-appointment-required-parity', cust.customer_id);
  [
    {
      label: 'Appointment ohne appointment_service_id',
      mutate(entity) { entity.appointment_service_id = ''; }
    },
    {
      label: 'Appointment ohne timezone',
      mutate(entity) { entity.timezone = ''; }
    },
    {
      label: 'Appointment ohne source',
      mutate(entity) { entity.source = ''; }
    }
  ].forEach(testCase => {
    const invalid = store.getState();
    testCase.mutate(invalid.appointments[appt.appointment_id]);
    expectInvalidInitialState(invalid, testCase.label);
  });
});

test('Restore validiert Refraction-Root-Zeit und Pflichtfelder jeder RefractionVersion', () => {
  const store = core.createStore();
  const cust = createCustomer(store, 'restore-refraction-required-parity');
  const refractionId = 'refraction-restore-required-parity';
  const versionId = 'refraction-version-restore-required-parity-1';
  store.execute(command('ADD_REFRACTION_VERSION', {
    refraction_id: refractionId,
    customer_id: cust.customer_id,
    version: {
      refraction_version_id: versionId,
      version_number: 1,
      measured_at: '2026-08-22T09:00:00.000Z',
      measured_by: 'employee-001',
      source: 'LOCAL',
      right_eye_values: { sph: '-0.75', cyl: '-0.50', axis: 5 },
      left_eye_values: { sph: '+0.25', cyl: '-0.25', axis: 179 }
    }
  }, 0, 'add-restore-refraction-required-parity'));

  const invalidRootTime = store.getState();
  invalidRootTime.refractions[refractionId].created_at = 'kein-zeitstempel';
  expectInvalidInitialState(invalidRootTime, 'Refraction-Root mit ungueltigem created_at');

  [
    {
      label: 'RefractionVersion ohne measured_at',
      mutate(version) { version.measured_at = null; }
    },
    {
      label: 'RefractionVersion ohne measured_by',
      mutate(version) { version.measured_by = null; }
    },
    {
      label: 'RefractionVersion ohne right_eye_values',
      mutate(version) { version.right_eye_values = null; }
    }
  ].forEach(testCase => {
    const invalid = store.getState();
    testCase.mutate(invalid.refractions[refractionId].versions[versionId]);
    expectInvalidInitialState(invalid, testCase.label);
  });
});

test('Restore lehnt OrderRevision ohne commercial_snapshot ab', () => {
  const setup = setupConfirmedOrder('restore-revision-commercial-parity');
  const invalid = setup.store.getState();
  invalid.orders[setup.order.order_id]
    .revisions[setup.order.confirmed_revision_id].commercial_snapshot = null;
  expectInvalidInitialState(invalid, 'OrderRevision ohne commercial_snapshot');
});

test('Restore verlangt Beschreibung, Einheit und Steuerprofil jedes gefrorenen OrderItems', () => {
  const setup = setupConfirmedOrder('restore-frozen-item-required-parity');
  const orderId = setup.order.order_id;
  const revisionId = setup.order.confirmed_revision_id;
  const itemId = setup.order.revisions[revisionId].item_order[0];
  [
    {
      label: 'gefrorenes OrderItem ohne description_snapshot',
      mutate(item) { item.description_snapshot = ''; }
    },
    {
      label: 'gefrorenes OrderItem ohne unit',
      mutate(item) { item.unit = ''; }
    },
    {
      label: 'gefrorenes OrderItem ohne tax_profile_id',
      mutate(item) { item.tax_profile_id = ''; }
    }
  ].forEach(testCase => {
    const invalid = setup.store.getState();
    testCase.mutate(invalid.orders[orderId].revisions[revisionId].items[itemId]);
    expectInvalidInitialState(invalid, testCase.label);
  });
});

test('Restore verlangt Positionsnummer und Einheit jeder finalen InvoiceLine', () => {
  const setup = setupFinalInvoice('restore-final-line-required-parity');
  const invoiceId = setup.invoice.invoice_id;
  const lineId = setup.invoice.line_order[0];
  [
    {
      label: 'finale InvoiceLine ohne line_number',
      mutate(line) { line.line_number = ''; }
    },
    {
      label: 'finale InvoiceLine ohne unit',
      mutate(line) { line.unit = ''; }
    }
  ].forEach(testCase => {
    const invalid = setup.store.getState();
    testCase.mutate(invalid.invoices[invoiceId].lines[lineId]);
    expectInvalidInitialState(invalid, testCase.label);
  });
});

test('Command-Vertrag lehnt fehlende Pflichtfelder und unbekannte Commands atomar ab', () => {
  const store = core.createStore();
  expectAtomicError(store, {
    type: 'CREATE_CUSTOMER',
    correlationId: 'corr-missing-command-id',
    actor: clone(ACTOR),
    expectedVersion: 0,
    occurredAt: BASE_TIME,
    payload: { customer: customer('customer-invalid', 'K-INVALID') }
  }, 'MISSING_COMMAND_FIELD');
  expectAtomicError(store, command('DO_MAGIC', {}, 0, 'unsupported-command'), 'UNSUPPORTED_COMMAND');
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
