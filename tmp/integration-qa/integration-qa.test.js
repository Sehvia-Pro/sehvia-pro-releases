'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '../..');
const web = path.join(root, 'browser_test_merge_31042');
const domain = require(path.join(web, 'sehvia-domain.js'));
const indexSource = fs.readFileSync(path.join(web, 'index.html'), 'utf8');
const appSource = fs.readFileSync(path.join(web, 'sehvia-app.js'), 'utf8');
const recoverySource = fs.readFileSync(path.join(web, 'sehvia-recovery.js'), 'utf8');

const tests = [];
function test(name, fn) { tests.push({ name, fn }); }
function clone(value) { return JSON.parse(JSON.stringify(value)); }
function baseOrder(status = 'Entwurf', id = 'order-qa-1', orderNo = '10140') {
  const lifecycle = status === 'Entwurf'
    ? { draftNo: 'E-00001' }
    : status === 'Kostenvoranschlag'
      ? { quoteNo: 'KVA-00001' }
      : { orderNo };
  return domain.normalizeOrder({
    id,
    status: status === 'Entwurf' ? 'draft' : 'completed',
    workflowStatus: status,
    createdAt: '2026-08-21T08:00:00.000Z',
    updatedAt: '2026-08-21T08:00:00.000Z',
    data: {
      recordId: id,
      fields: {
        ...lifecycle,
        customerNo: 'K-00471',
        customerMasterId: 'K-00471',
        firstName: 'Max',
        lastName: 'Mustermann',
        workflowStatus: status,
        totalPrice: '199.00'
      },
      checks: {},
      results: {}
    }
  });
}
function transition(order, target, operationId, action = 'status-selected', extra = {}) {
  return domain.transitionOrder(order, target, {
    operationId,
    action,
    actor: 'QA',
    reason: Object.prototype.hasOwnProperty.call(extra, 'reason') ? extra.reason : 'QA-Prüfung',
    approvedBy: extra.approvedBy,
    at: extra.at || '2026-08-21T09:00:00.000Z',
    records: extra.records || { active: [order], trash: [] }
  });
}

test('alle Inline-Skripte in index.html sind syntaktisch kompilierbar', () => {
  const scripts = [];
  const matcher = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let match;
  while ((match = matcher.exec(indexSource))) {
    if (/\bsrc\s*=/.test(match[1])) continue;
    scripts.push(match[2]);
  }
  assert.ok(scripts.length >= 5, `nur ${scripts.length} Inline-Skripte gefunden`);
  scripts.forEach((source, index) => new vm.Script(source, { filename: `index-inline-${index + 1}.js` }));
});

test('Statusquelle bleibt nach Inhaltsänderung und JSON-Roundtrip unverändert', () => {
  let order = baseOrder();
  order = transition(order, 'Auftragsbestätigung', 'qa-confirmed', 'order-confirmed');
  order = transition(order, 'Bestellt', 'qa-ordered');
  order = transition(order, 'Fertigung', 'qa-production');
  const auditBefore = clone(order.auditTrail);
  const saved = domain.saveOrderContent(order, {
    fields: { workflowStatus: 'Entwurf', orderNotes: 'geändert' },
    order: { status: 'draft', workflowStatus: 'Entwurf', data: { schemaVersion: 34 } }
  }, { at: '2026-08-21T10:00:00.000Z' });
  const reloaded = domain.normalizeOrder(JSON.parse(JSON.stringify(saved)));
  assert.equal(reloaded.workflowStatus, 'Fertigung');
  assert.equal(reloaded.data.fields.workflowStatus, 'Fertigung');
  assert.equal(reloaded.status, 'completed');
  assert.deepEqual(reloaded.auditTrail, auditBefore);
  assert.equal(reloaded.data.fields.orderNotes, 'geändert');
});

test('statusneutraler Neukunden-Autosave blockiert die anschließende bestätigte Statuswahl nicht', () => {
  let order = baseOrder('Auftragsbestätigung', 'new-customer-order-qa', '10471');
  const dialogSnapshot = { updatedAt: order.updatedAt, status: domain.getWorkflowStatus(order) };
  order = domain.saveOrderContent(order, {
    fields: { firstName: 'Neue', lastName: 'Testkundin', orderNotes: 'Autosave nach Kundeneingabe' }
  }, { expectedUpdatedAt: order.updatedAt, at: '2026-08-21T08:30:00.000Z' });

  assert.notEqual(order.updatedAt, dialogSnapshot.updatedAt);
  assert.equal(domain.getWorkflowStatus(order), dialogSnapshot.status);
  const updated = domain.transitionOrder(order, 'Bestellt', {
    operationId: 'qa-new-customer-status',
    action: 'status-selected',
    actor: 'Jennifer Gruhne',
    expectedUpdatedAt: order.updatedAt,
    at: '2026-08-21T09:00:00.000Z',
    records: { active: [order], trash: [] }
  });
  assert.equal(domain.getWorkflowStatus(updated), 'Bestellt');
});

test('Abschlussintegration speichert zentral und erhält den bewusst gewählten Status', () => {
  const completeBlock = indexSource.match(/async function saveCentralCompletion\([\s\S]*?\n\$\('#completeOrder'\)\.onclick=/)?.[0] || '';
  assert.match(completeBlock, /saveOrderContent\(previous/);
  assert.match(completeBlock, /requestedStatus=val\('workflowStatus'\)/);
  assert.match(completeBlock, /wasDraft&&requestedStatus==='Entwurf'\?'Auftragsbestätigung':requestedStatus/);
  assert.match(completeBlock, /if\(selectedStatus!==current\)/);
  assert.match(completeBlock, /intent\.action==='draft-conversion'/);
  assert.match(completeBlock, /operationId:operationId\+'-confirmed'.*action:'status-selected'/);
  assert.match(completeBlock, /operationId:operationId\+'-target'.*action:'admin-status-selected'/);
  assert.match(completeBlock, /saveOrders\(list,\{throwOnError:true\}\)/);
  assert.match(completeBlock, /api\.getWorkflowStatus\(stored\)!==selectedStatus/);
  assert.match(completeBlock, /quoteConversion=!!\(originalPrevious&&api\.getWorkflowStatus\(originalPrevious\)==='Kostenvoranschlag'\)/);
});

test('Rücksprung benötigt Korrekturaktion und dokumentierten Grund', () => {
  let order = baseOrder();
  order = transition(order, 'Auftragsbestätigung', 'qa-c-1', 'order-confirmed');
  order = transition(order, 'Bestellt', 'qa-c-2');
  assert.throws(
    () => transition(order, 'Auftragsbestätigung', 'qa-c-3', 'status-selected'),
    error => error && error.code === 'INVALID_TRANSITION'
  );
  assert.throws(
    () => transition(order, 'Auftragsbestätigung', 'qa-c-4', 'status-correction', { reason: '' }),
    error => error && error.code === 'CORRECTION_REASON_REQUIRED'
  );
  const corrected = transition(order, 'Auftragsbestätigung', 'qa-c-5', 'status-correction', { reason: 'Fehlbedienung korrigiert' });
  const event = corrected.auditTrail.at(-1);
  assert.equal(corrected.workflowStatus, 'Auftragsbestätigung');
  assert.equal(event.action, 'status-correction');
  assert.equal(event.reason, 'Fehlbedienung korrigiert');
});

test('Statusdialog bietet einen optionalen Korrekturgrund und übergibt einen neutralen Auditgrund', () => {
  assert.match(indexSource, /id="statusCorrectionReason"/);
  assert.match(indexSource, /showReason[^;]*status-correction/);
  assert.doesNotMatch(indexSource, /if\(needsReason&&!reason\)/);
  assert.match(indexSource, /Fachlich bestätigt – keine Begründung angegeben\./);
  assert.match(indexSource, /context=\{operationId,actor:'Jennifer Gruhne',actorUserId:'admin-jennifer-gruhne',actorRole:'Administratorin',sourceMask:/);
  assert.match(indexSource, /statusDialogSnapshot&&workflowOf\(o\)!==statusDialogSnapshot\.status/);
  assert.doesNotMatch(indexSource, /String\(o\.updatedAt\|\|''\)!==String\(statusDialogSnapshot\.updatedAt\|\|''\)/);
  assert.match(indexSource, /expectedUpdatedAt:o\.updatedAt\|\|''/);
  assert.match(indexSource, /saveOrders\(list,\{throwOnError:true\}\)/);
  assert.match(indexSource, /storedOrders=await dbGet\('orders'\)/);
  assert.match(indexSource, /workflowOf\(stored\)!==next/);
  assert.match(indexSource, /transitionOrder\(o,next,\{\.\.\.context,action:intent\.action\}\)/);
});

test('Statusdialog übernimmt die bestätigte Entwurfsumwandlung bis zum gewählten regulären Zielstatus', () => {
  assert.ok(domain.allowedTransitions('Entwurf').includes('Bestellt'));
  assert.equal(domain.isTransitionAllowed('Entwurf', 'Bestellt', 'status-selected'), false);
  assert.ok(domain.allowedTransitions('Entwurf').includes('Ausgeliefert'));
  assert.equal(domain.isTransitionAllowed('Entwurf', 'Ausgeliefert', 'status-selected'), false);
  assert.match(indexSource, /api\?\.isRegularOrder\(o\)\)catalog\.filter\(status=>api\.isRegularOrder\(status\)\)/);
  assert.match(indexSource, /action:'admin-status-selected'/);
  assert.match(indexSource, /current==='Entwurf'&&api\?\.isRegularOrder\(next\).*action:'draft-conversion'/);
  assert.match(indexSource, /transitionOrder\(o,'Auftragsbestätigung'.*action:'status-selected'/);
  assert.match(indexSource, /next!=='Auftragsbestätigung'.*action:'admin-status-selected'/);
});

test('direkte Auftragsmasken bieten nur ausführbare Statusaktionen an', () => {
  const selectBlock = appSource.match(/function configureWorkflowSelect\(select,order,orderType,preferred=''\)\{[\s\S]*?\n\s*\}/)?.[0] || '';
  assert.ok(selectBlock, 'configureWorkflowSelect nicht gefunden');
  assert.match(selectBlock, /isTransitionAllowed\(current,status,'status-selected'\)/,
    'Direkte Statusauswahl filtert Domain-Spezialziele nicht nach der ausführbaren Aktion');
  assert.match(selectBlock, /orderType==='Kontaktlinsen'[\s\S]*contact-order-placed|contact-order-placed[\s\S]*orderType==='Kontaktlinsen'/,
    'Kontaktlinsen-Sonderaktion ist nicht typgebunden berücksichtigt');
  assert.match(selectBlock, /orderType==='Hausbesuch'[\s\S]*house-visit-completed|house-visit-completed[\s\S]*orderType==='Hausbesuch'/,
    'Hausbesuch-Sonderaktion ist nicht typgebunden berücksichtigt');

  const sandbox = {
    domainApi: () => domain,
    orderWorkflow: order => order.workflowStatus,
    html: value => String(value),
    QUOTE_STATUS: 'Kostenvoranschlag'
  };
  vm.runInNewContext(`${selectBlock};globalThis.configure=configureWorkflowSelect`, sandbox);
  const optionsFor = (status, orderType) => {
    const select = { innerHTML: '', value: '', disabled: false };
    sandbox.configure(select, { workflowStatus: status }, orderType, status);
    return select.innerHTML;
  };
  assert.doesNotMatch(optionsFor('Bestellt', 'Reparatur'), /value="Ausgeliefert"/);
  assert.doesNotMatch(optionsFor('Fertigung', 'Kontaktlinsen'), /value="Ausgeliefert"/);
  assert.match(optionsFor('Entwurf', 'Kontaktlinsen'), /value="Bestellt"/);
  assert.doesNotMatch(optionsFor('Entwurf', 'Reparatur'), /value="Bestellt"|value="Ausgeliefert"/);
  assert.match(optionsFor('Entwurf', 'Hausbesuch'), /value="Ausgeliefert"/);
  assert.doesNotMatch(optionsFor('Entwurf', 'Hausbesuch'), /value="Bezahlt"/);
});

test('alle sichtbaren Statusquellen werden aus dem zentralen Statuskatalog synchronisiert', () => {
  assert.doesNotMatch(appSource, /status==='Auftragsbestätigung'\?'Bestätigt'/);
  assert.match(appSource, /function synchronizeCanonicalStatusSources\(\)/);
  assert.match(appSource, /domainApi\(\)\.STATUS_CATALOG\.map\(item=>item\.id\)/);
  const filter = indexSource.match(/<select id="statusFilter">([\s\S]*?)<\/select>/)?.[1] || '';
  assert.deepEqual([...filter.matchAll(/<option(?: value="[^"]*")?>([^<]*)<\/option>/g)].map(match => match[1]), ['alle', ...domain.WORKFLOW_STATUSES]);
});

test('Reparaturstand enthält keine Messwertvorschlags-Hooks oder automatische Altwertübernahme', () => {
  assert.doesNotMatch(appSource, /installMeasurementSuggestion|previousMeasurementSuggestion|applyMeasurementSuggestion|restoreMeasurementSuggestion/);
  assert.doesNotMatch(appSource, /__sehviaMeasurementSuggestion|previousMeasurementSnapshot|visibleMeasurementSuggestion/);
  assert.doesNotMatch(appSource, /legacyMeasurements|customerMeasurementFields\.forEach\(field=>measurements/);
  assert.doesNotMatch(indexSource, /sichtbarer Vorschlag gekennzeichnet/);
  assert.match(appSource, /dataset\.sehviaMeasurementSuggestion='disabled-statistics-cockpit-31068'/);
});

test('unklare Legacy-Status erzeugen keine Fortschrittsmail', () => {
  assert.match(indexSource, /statusMailBody=function\(f,status\)\{[^\n]*canonical=canonicalLegacyStatusLabel\(status\)[^\n]*if\(index<0\)return''/);
  assert.match(indexSource, /function composeStatusEmail\(o,status\)\{[^\n]*body=statusMailBody\(f,status\);if\(!body\)return/);
});

test('Kostenvoranschlag zählt erst nach namentlich auditierter Freigabe als Auftrag', () => {
  let quote = transition(baseOrder(), 'Kostenvoranschlag', 'qa-quote-created');
  assert.equal(domain.STATUS_CATALOG.find(entry => entry.id === quote.workflowStatus).countsAsOrder, false);
  assert.throws(
    () => transition(quote, 'Auftragsbestätigung', 'qa-quote-approved-missing-name', 'quote-approved'),
    error => error && error.code === 'APPROVAL_REQUIRED'
  );
  const approved = transition(quote, 'Auftragsbestätigung', 'qa-quote-approved', 'quote-approved', {
    approvedBy: 'Erika Freigabe',
    reason: 'Kostenvoranschlag namentlich freigegeben'
  });
  const event = approved.auditTrail.at(-1);
  assert.equal(domain.STATUS_CATALOG.find(entry => entry.id === approved.workflowStatus).countsAsOrder, true);
  assert.equal(approved.data.fields.quoteApprovedBy, 'Erika Freigabe');
  assert.equal(event.action, 'quote-approved');
  assert.equal(event.actor, 'QA');
  assert.match(appSource, /name!=='Jennifer Gruhne'\|\|!identityConfirmed/);
  assert.match(appSource, /createProfessionalApproval\(order,\{conflictType:'quote-release'/);
  assert.match(indexSource, /regular=all\.filter\(o=>\{try\{return !!api\?\.isRegularOrder\(o\)\}/);
});

test('Duplikat erhält denselben Kunden, aber eigene technische und öffentliche ID', () => {
  const source = baseOrder('Auftragsbestätigung');
  const duplicate = domain.duplicateOrder(source, {
    operationId: 'qa-duplicate-1',
    records: [source],
    at: '2026-08-21T11:00:00.000Z'
  });
  assert.notEqual(duplicate.id, source.id);
  assert.notEqual(duplicate.data.fields.orderNo, source.data.fields.orderNo);
  assert.match(duplicate.data.fields.draftNo, /^E-\d{5}$/);
  assert.equal(duplicate.data.fields.customerNo, source.data.fields.customerNo);
  assert.equal(duplicate.data.fields.customerMasterId, source.data.fields.customerMasterId);
  assert.equal(duplicate.workflowStatus, 'Entwurf');
  assert.equal(duplicate.status, 'draft');
  const retry = domain.duplicateOrder(source, {
    operationId: 'qa-duplicate-1',
    records: [source, duplicate],
    at: '2026-08-21T11:01:00.000Z'
  });
  assert.equal(retry.id, duplicate.id);
});

test('Nummernvergabe reserviert aktive und Papierkorb-Aufträge', () => {
  const active = baseOrder('Auftragsbestätigung', 'active', '10140');
  const trash = baseOrder('Auftragsbestätigung', 'trash', '10141');
  trash.recycleBin = { deletedAt: '2026-08-21T12:00:00.000Z', previousWorkflowStatus: 'Auftragsbestätigung' };
  trash.status = 'recycle-bin';
  assert.equal(domain.allocatePublicNumber('order', { active: [active], trash: [trash] }), '10142');
});

test('bestätigter Nummernkonflikt erhält die nächste freie Unternummer', () => {
  const original = baseOrder('Auftragsbestätigung', 'original', '10147');
  const firstVariant = baseOrder('Auftragsbestätigung', 'variant', '10147-1');
  const edited = baseOrder('Kostenvoranschlag', 'edited', '10147');
  const records = [original, firstVariant, edited];
  const before = JSON.stringify(records);
  assert.equal(domain.allocateOrderVariantNumber('10147', records, edited.id), '10147-2');
  assert.equal(domain.allocateOrderVariantNumber('10147-8', [original, edited], edited.id), '10147-1');
  assert.equal(JSON.stringify(records), before);
  assert.match(indexSource, /data-resolve-order-number="1"/);
  assert.match(indexSource, /beginOrderAction\(key\)/);
  assert.match(indexSource, /code:'ORDER_NUMBER_CONFLICT'/);
  assert.match(indexSource, /allocateOrderVariantNumber\(orderNo,records,currentId\)/);
  assert.doesNotMatch(indexSource, /if\(quoteConversion\)delete snapshot\.fields\.orderNo/);
});

test('bestehende doppelte Auftragsnummern werden idempotent und nachvollziehbar bereinigt', () => {
  const delivered = baseOrder('Ausgeliefert', 'delivered-10147', '10147');
  delivered.createdAt = '2026-08-20T08:00:00.000Z';
  delivered.data.fields.customerMasterId = 'customer-nelly';
  delivered.data.fields.invoiceJson = JSON.stringify({ invoiceNo: 'R-10147', orderNo: '10147' });
  const quote = baseOrder('Kostenvoranschlag', 'quote-10147', '10147');
  quote.createdAt = '2026-08-20T09:00:00.000Z';
  quote.data.fields.orderNo = '10147';
  delete quote.data.fields.quoteNo;
  quote.data.fields.customerMasterId = 'customer-nelly';
  const occupiedVariant = baseOrder('Auftragsbestätigung', 'variant-10147-1', '10147-1');
  const result = domain.reconcileDuplicateOrderNumbers([delivered, quote, occupiedVariant], {
    at: '2026-08-25T10:00:00.000Z', actor: 'QA'
  });
  const kept = result.records.find(order => order.id === delivered.id);
  const repaired = result.records.find(order => order.id === quote.id);
  assert.equal(kept.data.fields.orderNo, '10147');
  assert.equal(JSON.parse(kept.data.fields.invoiceJson).orderNo, '10147');
  assert.equal(repaired.data.fields.orderNo, '10147-2');
  assert.equal(repaired.data.fields.originOrderNo, '10147');
  assert.equal(repaired.workflowStatus, 'Kostenvoranschlag');
  assert.equal(repaired.data.fields.customerMasterId, 'customer-nelly');
  assert.equal(result.changes.length, 1);
  assert.equal(repaired.auditTrail.at(-1).action, 'duplicate-order-number-reconciled');
  const repeated = domain.reconcileDuplicateOrderNumbers(result.records, { at: '2026-08-25T11:00:00.000Z' });
  assert.equal(repeated.changes.length, 0);
  assert.deepEqual(repeated.records, result.records);
  assert.match(indexSource, /reconcileDuplicateOrderNumbers\(loadedOrders/);
  assert.match(indexSource, /reconcileDuplicateOrderNumbers\(incoming/);
});

test('Audit ist bei Wiederholung derselben operationId idempotent', () => {
  const source = baseOrder();
  const once = transition(source, 'Auftragsbestätigung', 'qa-idempotent', 'order-confirmed');
  const twice = transition(JSON.parse(JSON.stringify(once)), 'Auftragsbestätigung', 'qa-idempotent', 'order-confirmed');
  assert.equal(twice.auditTrail.length, once.auditTrail.length);
  assert.deepEqual(twice.auditTrail, once.auditTrail);
});

test('erneute Statusauflösung setzt einen später fortgeschrittenen Auftrag nicht zurück', () => {
  const inconsistent = {
    id: 'qa-resolution-retry',
    status: 'completed',
    workflowStatus: 'Alter Importstatus',
    data: { fields: { workflowStatus: 'Entwurf', orderNo: '10150', customerNo: 'K-00471' } }
  };
  let order = domain.resolveOrderStatus(inconsistent, 'Auftragsbestätigung', {
    operationId: 'qa-resolve-once',
    actor: 'QA',
    reason: 'Importstatus geprüft',
    at: '2026-08-21T09:00:00.000Z',
    records: { active: [inconsistent], trash: [] }
  });
  order = transition(order, 'Bestellt', 'qa-after-resolution', 'order-placed', {
    at: '2026-08-21T10:00:00.000Z'
  });
  const retry = domain.resolveOrderStatus(order, 'Auftragsbestätigung', {
    operationId: 'qa-resolve-once',
    actor: 'QA',
    reason: 'Importstatus geprüft',
    at: '2026-08-21T11:00:00.000Z'
  });
  assert.equal(retry.workflowStatus, 'Bestellt');
  assert.deepEqual(retry.auditTrail, order.auditTrail);
});

test('Papierkorbpfad speichert Löschmetadaten, bevor technisch gefiltert wird', () => {
  const source = baseOrder('Bestellt');
  const meta = {
    deletedAt: '2026-08-21T12:00:00.000Z',
    previousStatus: 'completed',
    previousWorkflowStatus: 'Bestellt',
    previousFieldsWorkflowStatus: 'Bestellt'
  };
  const contentSaved = domain.saveOrderContent(source, { order: { recycleBin: meta } }, { at: meta.deletedAt });
  // Das Domain-Modul schützt Lifecycle-Metadaten vor gewöhnlichen Inhaltsupdates.
  // Die App muss sie deshalb über eine eigene Lifecycle-Operation oder explizit
  // am Resultat setzen; ein bloßes saveOrderContent reicht nicht.
  const appHasExplicitLifecycleWrite = /saveOrderContent\([^\n]+\{\s*order:\s*\{\s*\}\s*\}[\s\S]{0,300}\{\s*\.\.\.saved\s*,\s*recycleBin:\s*meta\s*\}/m.test(appSource)
    || /saveOrderContent\([^\n]+recycleBin[\s\S]{0,500}(?:\.recycleBin\s*=|moveOrderToRecycleBin\s*\()/m.test(appSource)
    || /moveOrderToRecycleBin[^\n]+domainApi\(\)\.[A-Za-z]*Recycle/m.test(appSource);
  assert.equal(contentSaved.recycleBin, undefined);
  assert.equal(appHasExplicitLifecycleWrite, true, 'App setzt recycleBin nach dem geschützten Inhaltsupdate nicht explizit');
});

test('OneDrive-Konfliktmarker bleibt bis zur bewussten Auflösung erhalten', () => {
  const normalizeBlock = appSource.match(/function normalizeOneDriveOrder\(order\)\{[\s\S]*?\n\s*\}/)?.[0] || '';
  const ingestBlock = appSource.match(/function mergeCloudData\(remote\)\{[\s\S]{0,1200}/)?.[0] || '';
  const normalizePreservesMarker = (normalizeBlock.match(/oneDriveMergeConflict/g) || []).length >= 2;
  const ingestHandlesMarkerFirst = /oneDriveMergeConflict[\s\S]{0,260}normalizeOneDriveOrder\(order\)/.test(ingestBlock);
  assert.equal(normalizePreservesMarker || ingestHandlesMarkerFirst, true,
    'normalizeOneDriveOrder entfernt den requiresReview-Marker vor dem Merge');
});

test('OneDrive führt unterschiedliche Varianten ohne bekannte gemeinsame Basis nicht still zusammen', () => {
  const mergeBlock = appSource.match(/function mergeOrderEntry\(remoteOrder,localOrder,knownBase=null\)\{[\s\S]*?(?=\n\s*function mergeCloudData\()/)?.[0] || '';
  assert.ok(mergeBlock, 'mergeOrderEntry nicht gefunden');
  assert.match(mergeBlock, /if\(!base(?:Digest)?\)return (?:markOneDriveConflict|marked)/);
  assert.match(mergeBlock, /MERGE_BASE_UNKNOWN/);
  assert.match(appSource, /ONEDRIVE_BASES_KEY/);
  assert.match(appSource, /updateOneDriveBases\(savedPayload\.orders\)/);
});

test('Recovery-UI hält Commit anklickbar, zeigt Einzelanforderungen und unterstützt Enter', () => {
  assert.match(recoverySource, /id="sehviaRecoveryCommit"[\s\S]{0,180}\$\{state\.busy \? 'disabled' : ''\}/);
  assert.match(recoverySource, /Bitte zuerst .*Rettungsdatei als JSON exportieren/);
  assert.match(recoverySource, /Bitte das Kontrollkästchen aktivieren/);
  assert.match(recoverySource, /Bitte exakt WIEDERHERSTELLEN eingeben/);
  assert.match(recoverySource, /phrase\.onkeydown = event =>/);
  assert.match(recoverySource, /event\.key !== 'Enter'/);
  assert.match(recoverySource, /commit\.click\(\)/);
});

test('Recovery-Beleg ist an Snapshot, Inventar, Phase und Reload gebunden', () => {
  for (const marker of [
    'sehviaRecoveryExportReceipt31047V1',
    'sehviaRecoveryPendingExport31047V1',
    'snapshotSha256',
    'inventorySha256',
    'restoreResultSha256',
    'sameExportBinding',
    'restoreValidExportProof',
    'Der lokale Datenbestand hat sich seit dem Export geändert'
  ]) assert.ok(recoverySource.includes(marker), marker);
  assert.match(recoverySource, /await restoreValidExportProof\(inventory\)/);
  assert.match(recoverySource, /clearExportProof\(\)/);
});

test('aufgelöster Recovery-Modus startet nach Reload im normalen Betrieb', () => {
  const values = new Map([['sehviaRecoveryResolved31046V1', '1']]);
  const recoveryWindow = {
    localStorage: {
      getItem: key => values.has(key) ? values.get(key) : null,
      setItem: (key, value) => values.set(key, String(value)),
      removeItem: key => values.delete(key)
    },
    addEventListener() {},
    dispatchEvent() {},
    sehviaStorageReady: false
  };
  const sandbox = {
    window: recoveryWindow,
    setTimeout,
    clearTimeout,
    console,
    Date,
    JSON,
    Map,
    Set,
    Promise,
    TextEncoder,
    TextDecoder
  };
  vm.runInNewContext(recoverySource, sandbox, { filename: 'sehvia-recovery-resolved.js' });
  assert.equal(recoveryWindow.SEHVIA_RECOVERY_MODE, false);
  assert.equal(recoveryWindow.__sehviaRecoveryBlocksNetwork, false);
  assert.equal(recoveryWindow.sehviaRecovery.active, false);
  assert.equal(recoveryWindow.sehviaRecovery.shouldBlock('onedrive'), false);
  assert.match(recoverySource, /global\.localStorage\.setItem\(RESOLVE_KEY, '1'\)[\s\S]{0,260}global\.SEHVIA_RECOVERY_MODE = false/);
  assert.match(recoverySource, /if \(!options \|\| options\.reload !== false\) global\.location\.reload\(\)/);
});

test('normaler Reparaturstart aktiviert weder Recovery-Vollscan noch blockierende Oberfläche', () => {
  const values = new Map();
  let scheduled = 0;
  const recoveryWindow = {
    localStorage: {
      getItem: key => values.has(key) ? values.get(key) : null,
      setItem: (key, value) => values.set(key, String(value)),
      removeItem: key => values.delete(key)
    },
    addEventListener() {},
    dispatchEvent() {},
    sehviaStorageReady: true
  };
  const sandbox = {
    window: recoveryWindow,
    setTimeout: (...args) => { scheduled += 1; return setTimeout(...args); },
    clearTimeout,
    console,
    Date,
    JSON,
    Map,
    Set,
    Promise,
    TextEncoder,
    TextDecoder
  };
  vm.runInNewContext(recoverySource, sandbox, { filename: 'sehvia-recovery-repair-normal.js' });
  assert.equal(recoveryWindow.SEHVIA_RECOVERY_MODE, false);
  assert.equal(recoveryWindow.__sehviaRecoveryBlocksNetwork, false);
  assert.equal(recoveryWindow.sehviaRecovery.active, false);
  assert.equal(recoveryWindow.sehviaRecovery.networkAllowed, true);
  assert.equal(scheduled, 0);
  assert.match(recoverySource, /readLocalRaw\(EXPLICIT_REQUEST_KEY\) === '1' && readLocalRaw\(RESOLVE_KEY\) !== '1'/);
  assert.match(recoverySource, /#sehviaRecoveryOverlay\[hidden\],#sehviaRecoveryOpen\[hidden\]\{display:none!important;pointer-events:none!important\}/);
  assert.match(recoverySource, /overlay\.style\.display = visible \? 'block' : 'none'/);
  assert.match(recoverySource, /overlay\.style\.pointerEvents = visible \? 'auto' : 'none'/);
});

test('Reparaturstart lädt keinen Core und führt keine automatische Bestandskorrektur aus', () => {
  assert.match(indexSource, /window\.SEHVIA_CORE_READ_AUTHORITY_APPROVED=false/);
  assert.doesNotMatch(indexSource, /<script src="sehvia-core(?:-adapter|-integration)?\.js/);
  assert.doesNotMatch(indexSource, /addEventListener\('sehvia-core-integration-status'/);
  assert.doesNotMatch(appSource, /void installPapierkramUpdates\(/);
  assert.doesNotMatch(appSource, /\)installCustomerMasterLifecycle\(\);/);
  assert.match(appSource, /dataset\.sehviaPapierkramStartupUpdates='disabled-statistics-cockpit-31068'/);
  assert.match(appSource, /dataset\.sehviaCustomerLifecycleStartup='disabled-statistics-cockpit-31068'/);
});

test('flüchtig abgeleiteter Zahlungsstatus wird beim Entwurfsspeichern nicht in den Altbestand geschrieben', () => {
  assert.match(indexSource, /hadTopPayment=Object\.prototype\.hasOwnProperty\.call\(order,'paymentStatus'\)/);
  assert.match(indexSource, /hadFieldPayment=Object\.prototype\.hasOwnProperty\.call\(originalFields,'paymentStatus'\)/);
  assert.match(indexSource, /if\(!hadTopPayment\)delete normalized\.paymentStatus/);
  assert.match(indexSource, /if\(!hadFieldPayment\)delete normalized\.data\.fields\.paymentStatus/);
});

test('Bezahlt wird festgeschrieben und bleibt ausdrücklich stornierbar', () => {
  let delivered = baseOrder('Ausgeliefert', 'paid-lock-order', '10801');
  const paid = transition(delivered, 'Bezahlt', 'qa-paid-status');
  assert.equal(paid.workflowStatus, 'Bezahlt');
  assert.equal(paid.paymentStatus, 'Offen', 'Auftrags- und Zahlungsstatus bleiben getrennt');
  assert.throws(
    () => domain.saveOrderContent(paid, { fields: { orderNotes: 'unzulässige Änderung' } }),
    error => error && error.code === 'PAID_ORDER_LOCKED'
  );
  const cancelled = transition(paid, 'Storniert', 'qa-cancel-paid');
  assert.equal(cancelled.workflowStatus, 'Storniert');
  assert.equal(domain.isRegularOrder(cancelled), false);
});

test('einmalige Ausgeliefert-Migration beachtet Ausnahmen und ist idempotent', () => {
  const converted = baseOrder('Ausgeliefert', 'delivered-convert', '10802');
  converted.data.fields.lastName = 'Musterfrau';
  converted.data.fields.invoiceJson = JSON.stringify({ invoiceNo: 'R-10802', total: 199 });
  const excluded = baseOrder('Ausgeliefert', 'delivered-excluded', '10803');
  excluded.data.fields.lastName = 'Fechner';
  const open = baseOrder('Fertigung', 'production-order', '10804');
  const result = domain.migrateDeliveredOrdersToPaid([converted, excluded, open], {
    actor: 'Jennifer Gruhne',
    excludedLastNames: ['Fechner', 'Rosendahl', 'Fromm', 'Adler', 'Abu-Kock', 'Rast', 'Spitzner', 'Tolle'],
    at: '2026-08-25T12:00:00.000Z'
  });
  assert.equal(result.changes.length, 1);
  assert.equal(result.records[0].workflowStatus, 'Bezahlt');
  assert.equal(result.records[0].data.fields.orderNo, '10802');
  assert.equal(result.records[0].data.fields.invoiceJson, converted.data.fields.invoiceJson);
  assert.equal(result.records[1].workflowStatus, 'Ausgeliefert');
  assert.equal(result.records[2].workflowStatus, 'Fertigung');
  const repeated = domain.migrateDeliveredOrdersToPaid(result.records, {
    actor: 'Jennifer Gruhne', excludedLastNames: ['Fechner'], at: '2026-08-25T13:00:00.000Z'
  });
  assert.equal(repeated.changes.length, 0);
  assert.deepEqual(repeated.records, result.records);
  assert.match(indexSource, /paidStatusMigration31084/);
  assert.match(indexSource, /expectedPaymentsSection/);
});

(async () => {
  let passed = 0;
  for (const entry of tests) {
    try {
      await entry.fn();
      passed += 1;
      console.log(`PASS  ${entry.name}`);
    } catch (error) {
      console.error(`FAIL  ${entry.name}`);
      console.error(error && error.stack || error);
    }
  }
  console.log(`\n${passed}/${tests.length} Integrations-QA-Tests erfolgreich.`);
  if (passed !== tests.length) process.exitCode = 1;
})();
