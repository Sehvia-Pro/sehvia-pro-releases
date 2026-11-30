#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { loadSehviaAppInternals } = require('./load-sehvia-app-internals');

const root = path.resolve(__dirname, '../..');
const indexPath = path.join(root, 'browser_test_merge_31042', 'index.html');
const domainPath = path.join(root, 'browser_test_merge_31042', 'sehvia-domain.js');
const appPath = path.join(root, 'browser_test_merge_31042', 'sehvia-app.js');
const domain = require(domainPath);
const indexSource = fs.readFileSync(indexPath, 'utf8');
const appSource = fs.readFileSync(appPath, 'utf8');
const tests = [];

function sourceDescriptor(file) {
  const bytes = fs.readFileSync(file);
  const stat = fs.statSync(file);
  return {
    path: file,
    bytes: bytes.length,
    modifiedAt: stat.mtime.toISOString(),
    sha256: crypto.createHash('sha256').update(bytes).digest('hex').toUpperCase()
  };
}

function scenario(id, description, run) {
  tests.push({ id, description, run });
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function fixture(overrides = {}) {
  const id = overrides.id || 'order-existing-1';
  const workflowStatus = overrides.workflowStatus || 'Entwurf';
  const fields = {
    ...(workflowStatus === 'Entwurf'
      ? { draftNo: 'E-00001' }
      : workflowStatus === 'Kostenvoranschlag'
        ? { quoteNo: 'KVA-00001' }
        : { orderNo: '10140' }),
    customerNo: 'K-00471',
    customerMasterId: 'K-00471',
    firstName: 'Erika',
    lastName: 'Mustermann',
    birth: '1975-04-12',
    date: '2026-08-21',
    orderType: 'Brille',
    glassesType: 'Fernbrille',
    workflowStatus,
    totalPrice: '249.00',
    deposit: '0.00',
    balance: '249.00',
    ...(overrides.fields || {})
  };
  const value = {
    id,
    status: workflowStatus === 'Entwurf' || workflowStatus === 'Kostenvoranschlag' ? 'draft' : 'completed',
    workflowStatus,
    paymentStatus: overrides.paymentStatus || 'Offen',
    createdAt: overrides.createdAt || '2026-08-20T08:00:00.000Z',
    updatedAt: overrides.updatedAt || '2026-08-20T08:00:00.000Z',
    data: {
      schemaVersion: 34,
      recordId: id,
      fields,
      checks: {},
      results: {}
    },
    ...overrides
  };
  value.data = {
    schemaVersion: 34,
    recordId: value.id,
    fields,
    checks: {},
    results: {},
    ...(overrides.data || {})
  };
  value.data.fields = fields;
  return value;
}

function transition(order, target, operationId, action, extra = {}) {
  return domain.transitionOrder(order, target, {
    operationId,
    action,
    actor: 'Integrationsharness',
    reason: 'Automatisiertes Integrationsszenario',
    at: extra.at || '2026-08-21T10:00:00.000Z',
    ...extra,
    records: extra.records || { active: [order], trash: [] }
  });
}

function expectDomainError(callback, code) {
  assert.throws(callback, error => {
    assert.equal(error && error.name, 'SehViaDomainError');
    assert.equal(error && error.code, code);
    return true;
  });
}

function jsonReload(order) {
  return domain.normalizeOrder(JSON.parse(JSON.stringify(order)));
}

scenario('A', 'Bestandsauftrag speichern, neu laden und Status/Kundenbezug stabil halten', () => {
  const draft = domain.normalizeOrder(fixture());
  const confirmed = transition(draft, 'Auftragsbestätigung', 'A-confirm', 'order-confirmed');
  const saved = domain.saveOrderContent(confirmed, {
    fields: { orderNotes: 'Bestandsauftrag gespeichert' }
  }, { at: '2026-08-21T10:05:00.000Z' });
  const reloaded = jsonReload(saved);
  assert.equal(reloaded.id, draft.id);
  assert.equal(reloaded.data.recordId, draft.id);
  assert.equal(reloaded.data.fields.orderNo, '10140');
  assert.equal(domain.getCustomerReference(reloaded), 'K-00471');
  assert.equal(reloaded.workflowStatus, 'Auftragsbestätigung');
  assert.deepEqual(reloaded.auditTrail, confirmed.auditTrail);
  return {
    id: reloaded.id,
    orderNo: reloaded.data.fields.orderNo,
    customerReference: domain.getCustomerReference(reloaded),
    statusBeforeReload: saved.workflowStatus,
    statusAfterJsonReload: reloaded.workflowStatus,
    auditEvents: reloaded.auditTrail.length
  };
});

scenario('B', 'Altauftrag bearbeiten, ohne seinen fortgeschrittenen Status zurückzusetzen', () => {
  let oldOrder = domain.normalizeOrder(fixture({ id: 'legacy-order-9' }));
  oldOrder = transition(oldOrder, 'Auftragsbestätigung', 'B-confirm', 'order-confirmed');
  oldOrder = transition(oldOrder, 'Bestellt', 'B-ordered', 'order-placed');
  oldOrder = transition(oldOrder, 'Fertigung', 'B-production', 'production-started');
  const beforeAudit = clone(oldOrder.auditTrail);
  const edited = domain.saveOrderContent(oldOrder, {
    order: { status: 'draft', workflowStatus: 'Entwurf' },
    fields: { workflowStatus: 'Entwurf', frameModel: 'Nachträglich korrigiertes Modell' }
  }, { at: '2026-08-21T11:00:00.000Z' });
  const reopened = jsonReload(edited);
  assert.equal(reopened.workflowStatus, 'Fertigung');
  assert.equal(reopened.status, 'completed');
  assert.equal(reopened.data.fields.frameModel, 'Nachträglich korrigiertes Modell');
  assert.deepEqual(reopened.auditTrail, beforeAudit);
  return {
    id: reopened.id,
    attemptedStatusViaContentPatch: 'Entwurf',
    retainedStatus: reopened.workflowStatus,
    editedFrameModel: reopened.data.fields.frameModel,
    auditEventsBefore: beforeAudit.length,
    auditEventsAfter: reopened.auditTrail.length
  };
});

scenario('C', 'Duplikat erhält neue technische Identität und Entwurfsnummer, aber denselben Kunden', () => {
  let source = domain.normalizeOrder(fixture({ id: 'source-order' }));
  source = transition(source, 'Auftragsbestätigung', 'C-confirm', 'order-confirmed');
  source = transition(source, 'Bestellt', 'C-ordered', 'order-placed');
  source.invoiceIdentity = { invoiceId: 'invoice-source', invoiceNo: 'R-00240', snapshotHash: 'old' };
  source.data.fields.invoiceJson = '{"invoiceNo":"R-00240"}';
  source.data.fields.customerSignatureData = 'data:image/png;base64,old';
  const active = fixture({ id: 'active-10141', workflowStatus: 'Auftragsbestätigung', fields: { orderNo: '10141' } });
  const trash = fixture({
    id: 'trash-10142',
    workflowStatus: 'Auftragsbestätigung',
    fields: { orderNo: '10142' },
    recycleBin: { deletedAt: '2026-08-21T09:00:00.000Z', previousWorkflowStatus: 'Auftragsbestätigung' }
  });
  const duplicate = domain.duplicateOrder(source, {
    operationId: 'C-duplicate',
    records: { active: [source, active], trash: [trash] },
    id: 'copy-order',
    at: '2026-08-21T12:00:00.000Z'
  });
  assert.equal(duplicate.id, 'copy-order');
  assert.equal(duplicate.data.recordId, 'copy-order');
  assert.notEqual(duplicate.id, source.id);
  assert.equal(duplicate.data.fields.orderNo, undefined);
  assert.match(duplicate.data.fields.draftNo, /^E-\d{5}$/);
  assert.equal(domain.getCustomerReference(duplicate), domain.getCustomerReference(source));
  assert.equal(duplicate.workflowStatus, 'Entwurf');
  assert.equal(duplicate.invoiceIdentity, undefined);
  assert.equal(duplicate.data.fields.invoiceJson, undefined);
  assert.equal(duplicate.data.fields.customerSignatureData, undefined);
  return {
    sourceId: source.id,
    duplicateId: duplicate.id,
    sourceOrderNo: source.data.fields.orderNo,
    duplicateDraftNo: duplicate.data.fields.draftNo,
    customerReferenceSource: domain.getCustomerReference(source),
    customerReferenceDuplicate: domain.getCustomerReference(duplicate),
    duplicateStatus: duplicate.workflowStatus,
    invoiceAndSignatureCleared: !duplicate.invoiceIdentity && !duplicate.data.fields.invoiceJson && !duplicate.data.fields.customerSignatureData
  };
});

scenario('D', 'Kostenvoranschlag wird nur durch namentliche Freigabe zur Auftragsbestätigung', () => {
  const quote = transition(
    domain.normalizeOrder(fixture()),
    'Kostenvoranschlag',
    'D-quote',
    'quote-created'
  );
  expectDomainError(() => transition(
    quote,
    'Auftragsbestätigung',
    'D-no-name',
    'quote-approved',
    { approvedBy: '' }
  ), 'APPROVAL_REQUIRED');
  expectDomainError(() => transition(
    quote,
    'Auftragsbestätigung',
    'D-wrong-action',
    'status-selected',
    { approvedBy: 'Erika Mustermann' }
  ), 'ACTION_NOT_ALLOWED');
  const approved = transition(
    quote,
    'Auftragsbestätigung',
    'D-approved',
    'quote-approved',
    { approvedBy: 'Erika Mustermann', at: '2026-08-21T13:00:00.000Z' }
  );
  assert.equal(approved.workflowStatus, 'Auftragsbestätigung');
  assert.equal(approved.data.fields.quoteApprovedBy, 'Erika Mustermann');
  assert.equal(approved.quoteApproval.approvedBy, 'Erika Mustermann');
  assert.equal(approved.auditTrail.at(-1).action, 'quote-approved');
  return {
    quoteStatus: quote.workflowStatus,
    blockedWithoutName: 'APPROVAL_REQUIRED',
    blockedWrongAction: 'ACTION_NOT_ALLOWED',
    approvedStatus: approved.workflowStatus,
    approvedBy: approved.quoteApproval.approvedBy,
    auditAction: approved.auditTrail.at(-1).action
  };
});

scenario('E', 'Inhaltsedit bei späterem Status bewahrt Status, Zahlung, Identität und Audit', () => {
  let order = domain.normalizeOrder(fixture({ id: 'later-order' }));
  order = transition(order, 'Auftragsbestätigung', 'E-confirm', 'order-confirmed');
  order = transition(order, 'Bestellt', 'E-ordered', 'order-placed');
  order = transition(order, 'Fertigung', 'E-production', 'production-started');
  const identified = domain.ensureInvoiceIdentity(order, {
    operationId: 'E-invoice',
    records: [],
    invoiceNo: 'R-00241',
    at: '2026-08-21T14:00:00.000Z'
  });
  const audit = clone(identified.auditTrail);
  const identity = clone(identified.invoiceIdentity);
  const edited = domain.saveOrderContent(identified, {
    order: { workflowStatus: 'Entwurf', status: 'draft', paymentStatus: 'Bezahlt' },
    fields: {
      workflowStatus: 'Entwurf',
      paymentStatus: 'Bezahlt',
      orderNotes: 'Nur Inhalt geändert'
    }
  }, { at: '2026-08-21T14:30:00.000Z' });
  assert.equal(edited.workflowStatus, 'Fertigung');
  assert.equal(edited.paymentStatus, 'Offen');
  assert.equal(edited.status, 'completed');
  assert.deepEqual(edited.auditTrail, audit);
  assert.deepEqual(edited.invoiceIdentity, identity);
  return {
    attemptedWorkflowMutation: 'Entwurf',
    retainedWorkflowStatus: edited.workflowStatus,
    attemptedPaymentMutation: 'Bezahlt',
    retainedPaymentStatus: edited.paymentStatus,
    invoiceNo: edited.invoiceIdentity.invoiceNo,
    invoiceSnapshotHashStable: edited.invoiceIdentity.snapshotHash === identity.snapshotHash,
    auditEventsStable: edited.auditTrail.length === audit.length,
    editedNote: edited.data.fields.orderNotes
  };
});

scenario('F', 'Reload/Cloud-Merge übernimmt Fortschritt und verhindert stillen Statusrücksprung', () => {
  const base = transition(
    domain.normalizeOrder(fixture({ id: 'cloud-order' })),
    'Auftragsbestätigung',
    'F-confirm',
    'order-confirmed'
  );
  const local = domain.saveOrderContent(base, {
    fields: { orderNotes: 'Lokale Ergänzung' }
  }, { at: '2026-08-21T15:00:00.000Z' });
  const cloud = transition(base, 'Bestellt', 'F-cloud-ordered', 'order-placed', {
    at: '2026-08-21T15:10:00.000Z'
  });
  const merged = domain.mergeOrder(base, local, cloud, { at: '2026-08-21T15:20:00.000Z' });
  assert.deepEqual(merged.conflicts, []);
  assert.equal(merged.order.workflowStatus, 'Bestellt');
  assert.equal(merged.order.data.fields.orderNotes, 'Lokale Ergänzung');
  assert.equal(jsonReload(merged.order).workflowStatus, 'Bestellt');

  const regressed = clone(cloud);
  regressed.workflowStatus = 'Auftragsbestätigung';
  regressed.data.fields.workflowStatus = 'Auftragsbestätigung';
  regressed.updatedAt = '2026-08-21T15:30:00.000Z';
  const rejected = domain.mergeOrder(cloud, regressed, cloud, {
    at: '2026-08-21T15:40:00.000Z'
  });
  assert.equal(rejected.order, null);
  assert.ok(rejected.conflicts.some(conflict => conflict.code === 'STATUS_REGRESSION'));
  return {
    baseStatus: base.workflowStatus,
    localContent: local.data.fields.orderNotes,
    cloudStatus: cloud.workflowStatus,
    mergedStatus: merged.order.workflowStatus,
    statusAfterJsonReload: jsonReload(merged.order).workflowStatus,
    rejectedRegressionProducedOrder: Boolean(rejected.order),
    rejectedConflictCodes: rejected.conflicts.map(conflict => conflict.code)
  };
});

scenario('G', 'Doppelklick/operationId erzeugt höchstens eine Statusaktion und ein Duplikat', () => {
  const draft = domain.normalizeOrder(fixture({ id: 'double-click-source' }));
  const firstClick = transition(draft, 'Auftragsbestätigung', 'G-same-click', 'order-confirmed');
  const secondClick = transition(
    jsonReload(firstClick),
    'Auftragsbestätigung',
    'G-same-click',
    'order-confirmed',
    { at: '2026-08-21T16:00:00.000Z' }
  );
  assert.deepEqual(secondClick.auditTrail, firstClick.auditTrail);

  const firstCopy = domain.duplicateOrder(draft, {
    operationId: 'G-same-duplicate',
    records: [draft],
    id: 'G-copy',
    draftNo: 'E-00041',
    at: '2026-08-21T16:05:00.000Z'
  });
  const secondCopy = domain.duplicateOrder(draft, {
    operationId: 'G-same-duplicate',
    records: [draft, clone(firstCopy)],
    id: 'G-copy-should-not-exist',
    draftNo: 'E-00099',
    at: '2026-08-21T16:06:00.000Z'
  });
  assert.equal(secondCopy.id, firstCopy.id);
  assert.equal(secondCopy.data.fields.draftNo, firstCopy.data.fields.draftNo);
  assert.equal(new Set([firstCopy.id, secondCopy.id]).size, 1);

  const appHarness = loadSehviaAppInternals({ appPath, domain, orders: [draft] });
  const firstUiOperation = appHarness.api.domainOperationId('duplicate', draft.id);
  const secondUiOperation = appHarness.api.domainOperationId('duplicate', draft.id);
  assert.equal(secondUiOperation, firstUiOperation);
  return {
    statusOperationId: 'G-same-click',
    auditEventsFirstClick: firstClick.auditTrail.length,
    auditEventsSecondClick: secondClick.auditTrail.length,
    duplicateIdFirstClick: firstCopy.id,
    duplicateIdSecondClick: secondCopy.id,
    uniqueDuplicateIds: new Set([firstCopy.id, secondCopy.id]).size,
    appUiOperationCoalesced: firstUiOperation === secondUiOperation
  };
});

scenario('R', 'Reload und kompletter App-Neustart bewahren Status, Identität und Audit', () => {
  let order = domain.normalizeOrder(fixture({ id: 'restart-order' }));
  order = transition(order, 'Auftragsbestätigung', 'R-confirm', 'order-confirmed');
  order = transition(order, 'Bestellt', 'R-ordered', 'order-placed');
  const auditBefore = clone(order.auditTrail);

  const firstProcess = loadSehviaAppInternals({ appPath, domain, orders: [order] });
  const persistedJson = JSON.stringify(firstProcess.getRawOrders());
  const secondProcess = loadSehviaAppInternals({
    appPath,
    domain,
    orders: JSON.parse(persistedJson)
  });
  const reopened = secondProcess.getRawOrders()[0];
  const editedCandidate = clone(reopened);
  editedCandidate.status = 'draft';
  editedCandidate.workflowStatus = 'Entwurf';
  editedCandidate.data.fields.workflowStatus = 'Entwurf';
  editedCandidate.data.fields.orderNotes = 'Nach Neustart bearbeitet';
  const savedAfterRestart = secondProcess.api.domainOrderContent(
    reopened,
    editedCandidate,
    '2026-08-21T16:30:00.000Z'
  );
  const thirdProcess = loadSehviaAppInternals({
    appPath,
    domain,
    orders: JSON.parse(JSON.stringify([savedAfterRestart]))
  });
  const finalOrder = thirdProcess.getRawOrders()[0];
  assert.equal(thirdProcess.api.orderWorkflow(finalOrder), 'Bestellt');
  assert.equal(finalOrder.id, order.id);
  assert.equal(domain.getCustomerReference(finalOrder), 'K-00471');
  assert.deepEqual(finalOrder.auditTrail, auditBefore);
  assert.equal(finalOrder.data.fields.orderNotes, 'Nach Neustart bearbeitet');
  return {
    appVmStarts: 3,
    persistedBytes: Buffer.byteLength(persistedJson),
    idBefore: order.id,
    idAfterRestart: finalOrder.id,
    customerReferenceAfterRestart: domain.getCustomerReference(finalOrder),
    attemptedStatusViaRestartEdit: 'Entwurf',
    retainedStatusAfterSecondRestart: thirdProcess.api.orderWorkflow(finalOrder),
    auditEventsBefore: auditBefore.length,
    auditEventsAfter: finalOrder.auditTrail.length,
    editedNote: finalOrder.data.fields.orderNotes
  };
});

scenario('S1', 'Kontaktlinsenauftrag darf als Spezialablauf direkt Entwurf → Bestellt', () => {
  const contact = domain.normalizeOrder(fixture({
    id: 'contact-order',
    fields: { orderType: 'Kontaktlinsen', glassesType: 'Kontaktlinsen' }
  }));
  expectDomainError(() => transition(
    contact,
    'Bestellt',
    'S1-wrong-action',
    'status-selected'
  ), 'ACTION_NOT_ALLOWED');
  const placed = transition(contact, 'Bestellt', 'S1-contact-placed', 'contact-order-placed');
  assert.equal(placed.workflowStatus, 'Bestellt');
  assert.equal(placed.auditTrail.at(-1).action, 'contact-order-placed');
  return {
    from: contact.workflowStatus,
    to: placed.workflowStatus,
    blockedGenericAction: 'ACTION_NOT_ALLOWED',
    acceptedAction: placed.auditTrail.at(-1).action
  };
});

scenario('S2', 'Hausbesuch wird fachlich ausgeliefert und der Status Bezahlt bewusst gesetzt', () => {
  const stages = ['Entwurf', 'Auftragsbestätigung', 'Bestellt', 'Fertigung', 'Abholbereit', 'Versand'];
  const results = [];
  stages.forEach((stage, index) => {
    const visit = domain.normalizeOrder(fixture({
      id: 'house-' + index,
      workflowStatus: stage,
      fields: {
        workflowStatus: stage,
        orderType: 'Hausbesuch',
        glassesType: 'Hausbesuch · Leistungen',
        houseVisitItems: [{ label: 'Hausbesuch', amount: 19 }]
      }
    }));
    const delivered = transition(
      visit,
      'Ausgeliefert',
      'S2-house-delivered-' + index,
      'house-visit-completed'
    );
    const paid = transition(delivered, 'Bezahlt', 'S2-house-payment-' + index, 'status-selected');
    assert.equal(paid.workflowStatus, 'Bezahlt', stage);
    assert.equal(paid.paymentStatus, 'Offen', stage);
    assert.equal(paid.data.fields.paymentStatus, 'Offen', stage);
    results.push({ from: stage, workflowStatus: paid.workflowStatus, paymentStatus: paid.paymentStatus });
  });
  const nonVisit = domain.normalizeOrder(fixture({ id: 'not-a-house-visit' }));
  expectDomainError(() => transition(
    nonVisit,
    'Ausgeliefert',
    'S2-non-visit',
    'house-visit-completed'
  ), 'ACTION_NOT_ALLOWED');
  return {
    completedFromEverySupportedStage: results,
    nonHouseVisitBlockedWith: 'ACTION_NOT_ALLOWED'
  };
});

scenario('S3', 'Papierkorb verschiebt, filtert und stellt den echten App-Datensatz wieder her', async () => {
  const active = transition(
    domain.normalizeOrder(fixture({ id: 'trash-roundtrip' })),
    'Auftragsbestätigung',
    'S3-confirm',
    'order-confirmed'
  );
  const harness = loadSehviaAppInternals({ appPath, domain, orders: [active] });
  harness.api.installOrderRecycleBin();
  harness.answerConfirmations(true, true);
  assert.equal(await harness.api.moveOrderToRecycleBin(active.id), true);
  const rawAfterMove = harness.getRawOrders();
  assert.equal(rawAfterMove.length, 1);
  assert.ok(rawAfterMove[0].recycleBin && rawAfterMove[0].recycleBin.deletedAt);
  assert.equal(rawAfterMove[0].recycleBin.previousWorkflowStatus, 'Auftragsbestätigung');
  assert.equal(harness.context.getOrders().length, 0);
  assert.equal(harness.api.recycleBinOrders().length, 1);

  harness.answerConfirmations(true);
  await harness.api.restoreOrderFromRecycleBin(active.id);
  const rawAfterRestore = harness.getRawOrders();
  assert.equal(rawAfterRestore.length, 1);
  assert.equal(rawAfterRestore[0].recycleBin, undefined);
  assert.equal(rawAfterRestore[0].trash, undefined);
  assert.equal(rawAfterRestore[0].workflowStatus, 'Auftragsbestätigung');
  assert.equal(harness.context.getOrders().length, 1);
  assert.equal(harness.api.recycleBinOrders().length, 0);
  assert.equal(harness.confirmations.length, 3);
  return {
    workflowBeforeMove: active.workflowStatus,
    rawRecordsAfterMove: rawAfterMove.length,
    activeRecordsAfterMove: 0,
    recycleRecordsAfterMove: 1,
    storedPreviousWorkflowStatus: rawAfterMove[0].recycleBin.previousWorkflowStatus,
    workflowAfterRestore: rawAfterRestore[0].workflowStatus,
    activeRecordsAfterRestore: harness.context.getOrders().length,
    recycleRecordsAfterRestore: harness.api.recycleBinOrders().length,
    confirmations: harness.confirmations.length
  };
});

scenario('S4', 'OneDrive-Konflikt hält lokale und Cloud-Variante vollständig prüfbar fest', () => {
  const base = transition(
    domain.normalizeOrder(fixture({ id: 'onedrive-conflict' })),
    'Auftragsbestätigung',
    'S4-confirm',
    'order-confirmed'
  );
  const local = domain.saveOrderContent(base, {
    fields: { orderNotes: 'Lokale Fassung' }
  }, { at: '2026-08-21T17:00:00.000Z' });
  const remote = domain.saveOrderContent(base, {
    fields: { orderNotes: 'Cloud-Fassung' }
  }, { at: '2026-08-21T17:01:00.000Z' });
  remote.domainConsistencyError = {
    code: 'WORKFLOW_STATUS_CONFLICT',
    message: 'Absichtlich erzeugter Integrationskonflikt'
  };
  const harness = loadSehviaAppInternals({ appPath, domain, orders: [local] });
  const conflict = harness.api.mergeOrderEntry(remote, local);
  assert.equal(conflict.oneDriveMergeConflict.requiresReview, true);
  assert.equal(conflict.oneDriveMergeConflict.source, 'OneDrive');
  assert.equal(conflict.oneDriveMergeConflict.localSnapshot.data.fields.orderNotes, 'Lokale Fassung');
  assert.equal(conflict.oneDriveMergeConflict.remoteSnapshot.data.fields.orderNotes, 'Cloud-Fassung');
  assert.ok(conflict.oneDriveMergeConflict.baseDigest);
  assert.ok(conflict.oneDriveMergeConflict.conflicts.some(item => item.code === 'WORKFLOW_STATUS_CONFLICT'));

  const repeated = harness.api.mergeOrderEntry(remote, jsonReload({
    ...local,
    oneDriveMergeConflict: conflict.oneDriveMergeConflict
  }));
  assert.equal(repeated.oneDriveMergeConflict.requiresReview, true);
  assert.equal(repeated.oneDriveMergeConflict.localSnapshot.data.fields.orderNotes, 'Lokale Fassung');
  assert.equal(repeated.oneDriveMergeConflict.remoteSnapshot.data.fields.orderNotes, 'Cloud-Fassung');
  return {
    requiresReview: conflict.oneDriveMergeConflict.requiresReview,
    baseDigest: conflict.oneDriveMergeConflict.baseDigest,
    localSnapshotNote: conflict.oneDriveMergeConflict.localSnapshot.data.fields.orderNotes,
    remoteSnapshotNote: conflict.oneDriveMergeConflict.remoteSnapshot.data.fields.orderNotes,
    conflictCodes: conflict.oneDriveMergeConflict.conflicts.map(item => item.code),
    snapshotsSurviveRepeatedMerge: repeated.oneDriveMergeConflict.localSnapshot.data.fields.orderNotes === 'Lokale Fassung' && repeated.oneDriveMergeConflict.remoteSnapshot.data.fields.orderNotes === 'Cloud-Fassung'
  };
});

scenario('S5', 'App-Verdrahtung nutzt die zentralen Spezialaktionen und persistente Konfliktsnapshots', () => {
  const domainScriptPosition = indexSource.indexOf('sehvia-domain.js');
  const appScriptPosition = indexSource.indexOf('sehvia-app.js');
  assert.ok(domainScriptPosition >= 0 && appScriptPosition > domainScriptPosition);
  assert.match(appSource, /domainStatusTransition\(entry,'Ausgeliefert','house-visit-completed'/);
  assert.match(appSource, /domainStatusTransition\(entry,'Bezahlt','payment-recorded'/);
  assert.match(appSource, /'contact-order-placed'/);
  assert.match(appSource, /all\[index\]=\{\.\.\.saved,recycleBin:meta\}/);
  assert.match(appSource, /localSnapshot,remoteSnapshot/);
  assert.match(appSource, /existing=records\.find\(order=>order\?\.duplication\?\.operationId===operationId\)/);
  assert.match(appSource, /data-onedrive-resolve="local"/);
  assert.match(appSource, /data-onedrive-resolve="cloud"/);
  return {
    indexLoadsDomainBeforeApp: domainScriptPosition < appScriptPosition,
    verifiedContracts: [
      'house-visit-completed → Ausgeliefert',
      'payment-recorded → Zahlungsstatus Bezahlt',
      'contact-order-placed',
      'recycleBin-Metadaten',
      'localSnapshot + remoteSnapshot',
      'Duplikat-operationId-Wiederverwendung',
      'manuelle OneDrive-Konfliktauflösung lokal/cloud'
    ]
  };
});

async function main() {
  const startedAt = new Date().toISOString();
  const failures = [];
  const evidence = [];
  for (const test of tests) {
    try {
      const details = await test.run();
      evidence.push({ id: test.id, description: test.description, details: details || {} });
      process.stdout.write(`PASS  ${test.id}  ${test.description}\n`);
      process.stdout.write(`EVIDENZ ${test.id}  ${JSON.stringify(details || {})}\n`);
    } catch (error) {
      failures.push({ id: test.id, description: test.description, error });
      process.stderr.write(`FAIL  ${test.id}  ${test.description}\n`);
      process.stderr.write((error && error.stack ? error.stack : String(error)) + '\n');
    }
  }
  const result = {
    startedAt,
    finishedAt: new Date().toISOString(),
    domainVersion: domain.version,
    sources: {
      index: sourceDescriptor(indexPath),
      domain: sourceDescriptor(domainPath),
      app: sourceDescriptor(appPath),
      commonJsDomainResolvedTo: require.resolve(domainPath)
    },
    passed: tests.length - failures.length,
    failed: failures.length,
    total: tests.length,
    scenarios: tests.map(test => test.id),
    evidence
  };
  process.stdout.write('\n' + JSON.stringify(result, null, 2) + '\n');
  if (failures.length) process.exitCode = 1;
}

main().catch(error => {
  process.stderr.write((error && error.stack ? error.stack : String(error)) + '\n');
  process.exitCode = 1;
});
