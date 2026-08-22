#!/usr/bin/env node
'use strict';

/**
 * Read-only integrity audit for SehVia recovery, inventory and legacy JSON.
 *
 * This program deliberately has no repair or merge operation.  It reads the
 * input as bytes, computes the input hash, analyses a parsed in-memory value
 * and writes only the report requested by the caller.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const TOOL_NAME = 'sehvia-snapshot-audit';
const TOOL_VERSION = '1.0.1';

function isObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function clean(value) {
  return value == null ? '' : String(value).trim();
}

function normalized(value) {
  return clean(value).toLocaleLowerCase('de').replace(/\s+/g, ' ');
}

function unique(values) {
  const result = new Map();
  values.forEach(value => {
    const display = clean(value);
    const key = normalized(display);
    if (key && !result.has(key)) result.set(key, display);
  });
  return [...result.values()];
}

function isPublicCustomerNumber(value) {
  return /^K[-\s]?\d+$/i.test(clean(value));
}

function sortKeysDeep(value) {
  if (Array.isArray(value)) return value.map(sortKeysDeep);
  if (!isObject(value)) return value;
  const result = {};
  Object.keys(value).sort().forEach(key => {
    result[key] = sortKeysDeep(value[key]);
  });
  return result;
}

function deterministicJson(value) {
  return JSON.stringify(sortKeysDeep(value), null, 2) + '\n';
}

function canonicalJson(value) {
  return JSON.stringify(sortKeysDeep(value));
}

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function jsonPath(parent, key) {
  if (typeof key === 'number') return parent + '[' + key + ']';
  return parent ? parent + '.' + key : String(key);
}

function getFields(order) {
  if (!isObject(order)) return {};
  if (isObject(order.data) && isObject(order.data.fields)) return order.data.fields;
  if (isObject(order.fields)) return order.fields;
  return order;
}

function isOrderLike(value) {
  if (!isObject(value)) return false;
  const fields = getFields(value);
  return !!(
    (isObject(value.data) && isObject(value.data.fields)) ||
    clean(value.workflowStatus) || clean(value.status) ||
    clean(value.orderNo) || clean(fields.orderNo) ||
    clean(fields.invoiceJson) || clean(fields.papierkramInvoiceNo)
  );
}

function isCustomerLike(value) {
  if (!isObject(value) || isOrderLike(value)) return false;
  return !!(
    clean(value.customerNo) || clean(value.customerId) || clean(value.customer_id) ||
    clean(value.firstName) || clean(value.lastName) || clean(value.birth)
  );
}

function arrayLooksLike(values, predicate) {
  if (!Array.isArray(values) || !values.length) return false;
  const objects = values.filter(isObject);
  return !!objects.length && objects.filter(predicate).length >= Math.ceil(objects.length / 2);
}

function isTrash(order) {
  const fields = getFields(order);
  const status = normalized(order && order.status);
  const workflow = normalized((order && order.workflowStatus) || fields.workflowStatus);
  return !!(
    (order && isObject(order.recycleBin) && clean(order.recycleBin.deletedAt)) ||
    (order && isObject(order.trash) && clean(order.trash.deletedAt)) ||
    status === 'recycle-bin' || status === 'trash' ||
    workflow === 'papierkorb'
  );
}

function isDraft(order) {
  const fields = getFields(order);
  return normalized(order && order.status) === 'draft' ||
    normalized((order && order.workflowStatus) || fields.workflowStatus) === 'entwurf';
}

function isConflictOrder(order) {
  if (!isObject(order)) return false;
  return !!(
    order.sehviaRecoveryConflict ||
    (isObject(order.recycleBin) && order.recycleBin.recoveryConflict) ||
    (isObject(order.trash) && order.trash.recoveryConflict) ||
    /__recovery_conflict_/i.test(clean(order.id))
  );
}

function orderTechnicalIds(order) {
  const fields = getFields(order);
  return unique([
    order && order.id,
    order && order.orderId,
    order && order.order_id,
    order && order.recordId,
    fields.orderId,
    fields.order_id,
    isObject(order && order.data) ? order.data.recordId : '',
    fields.recordId
  ]);
}

function orderPublicNumbers(order) {
  const fields = getFields(order);
  return unique([order && order.orderNo, fields.orderNo]);
}

function customerIdentity(customer) {
  if (!isObject(customer)) return { publicNumbers: [], technicalIds: [] };
  const idCandidates = unique([
    customer.id,
    customer.customerId,
    customer.customer_id,
    customer.customerMasterId
  ]);
  const publicNumbers = unique([
    customer.customerNo,
    customer.customerNumber,
    ...idCandidates.filter(isPublicCustomerNumber)
  ]);
  const publicKeys = new Set(publicNumbers.map(normalized));
  return {
    publicNumbers,
    technicalIds: idCandidates.filter(value => !publicKeys.has(normalized(value)) && !isPublicCustomerNumber(value))
  };
}

function customerTechnicalIds(customer) {
  const identity = customerIdentity(customer);
  return identity.technicalIds || [];
}

function customerPublicNumbers(customer) {
  const identity = customerIdentity(customer);
  return identity.publicNumbers || [];
}

function orderCustomerIdentity(order) {
  const fields = getFields(order);
  const idCandidates = unique([
    order && order.customerId,
    order && order.customer_id,
    fields.customerId,
    fields.customer_id,
    order && order.customerMasterId,
    fields.customerMasterId
  ]);
  const publicNumbers = unique([
    order && order.customerNo,
    fields.customerNo,
    ...idCandidates.filter(isPublicCustomerNumber)
  ]);
  const publicKeys = new Set(publicNumbers.map(normalized));
  return {
    technicalIds: idCandidates.filter(value => !publicKeys.has(normalized(value)) && !isPublicCustomerNumber(value)),
    publicNumbers
  };
}

function invoiceData(order) {
  const fields = getFields(order);
  const raw = fields.invoiceJson != null && fields.invoiceJson !== ''
    ? fields.invoiceJson
    : (order && order.invoiceJson);
  if (raw == null || raw === '') return { present: false, value: null, error: '' };
  if (isObject(raw)) return { present: true, value: raw, error: '' };
  if (typeof raw !== 'string') {
    return { present: true, value: null, error: 'invoiceJson ist weder Objekt noch JSON-Text.' };
  }
  try {
    const parsed = JSON.parse(raw);
    if (!isObject(parsed)) return { present: true, value: null, error: 'invoiceJson enthält kein JSON-Objekt.' };
    return { present: true, value: parsed, error: '' };
  } catch (_) {
    return { present: true, value: null, error: 'invoiceJson ist ungültig.' };
  }
}

function invoiceCustomerNumbers(order) {
  const parsed = invoiceData(order);
  return parsed.value ? unique([parsed.value.customerNo, parsed.value.customerNumber]) : [];
}

function invoicePublicNumbers(order) {
  const fields = getFields(order);
  const parsed = invoiceData(order);
  return unique([
    order && order.invoiceNo,
    fields.invoiceNo,
    fields.papierkramInvoiceNo,
    parsed.value && parsed.value.invoiceNo
  ]);
}

function pathPriority(sourcePath, kind) {
  const value = sourcePath.toLocaleLowerCase('de');
  if (value === '$') return 110;
  if (/backup|sicher|conflict|konflikt/.test(value)) return 30;
  if (/papierkram/.test(value)) return 50;
  if (/legacy/.test(value)) return 60;
  if (/immutablesnapshot|(^|\.)sources\./.test(value)) return 80;
  if (/currentinventory\.idb\.orders$/.test(value) || /(^|\.)idb\.orders$/.test(value)) return 105;
  if (kind === 'customers' && /currentinventory\.customers$/.test(value)) return 105;
  if (/currentinventory\.(runtime\.raw|local\.customers\.current|local\.tombstones)$/.test(value)) return 100;
  if (/(^|\.)(orders|customermasters|customers|tombstones)$/.test(value) && !/snapshot|backup|legacy|papierkram/.test(value)) return 95;
  if (/runtime\.raw$/.test(value)) return 90;
  if (/runtime\.visible$/.test(value)) return 85;
  if (/local\.customers\.initial$/.test(value)) return 75;
  return 70;
}

function addDataset(map, sourcePath, records, kind) {
  if (!Array.isArray(records) || map.has(sourcePath)) return;
  map.set(sourcePath, {
    path: sourcePath,
    kind,
    priority: pathPriority(sourcePath, kind),
    records
  });
}

function addDraftDataset(map, sourcePath, value) {
  if (value == null || map.has(sourcePath)) return;
  if (Array.isArray(value)) {
    map.set(sourcePath, { path: sourcePath, priority: pathPriority(sourcePath, 'drafts'), records: value });
  } else if (isObject(value)) {
    map.set(sourcePath, { path: sourcePath, priority: pathPriority(sourcePath, 'drafts'), records: [value] });
  }
}

function addTombstoneDataset(map, sourcePath, value) {
  if ((!isObject(value) && !Array.isArray(value)) || map.has(sourcePath)) return;
  map.set(sourcePath, { path: sourcePath, priority: pathPriority(sourcePath, 'tombstones'), value });
}

function pathLooksLikeOrderDataset(sourcePath) {
  const value = clean(sourcePath).toLocaleLowerCase('de');
  return /(^|[.\[])(orders?|completedorders|orderlist|items)($|[.\[])/.test(value) ||
    /\.runtime\.(raw|visible)$/.test(value) ||
    /\.legacy\.(initialcompleted|currentcompleted|initialv23|currentv23)$/.test(value) ||
    /\.idb\.backups([.\[]|$)/.test(value);
}

function pathLooksLikeCustomerDataset(sourcePath) {
  return /(^|[.\[])(customers?|customermasters?|contacts?)([.\[]|$)/i.test(clean(sourcePath));
}

function collectDatasets(root) {
  const orders = new Map();
  const customers = new Map();
  const drafts = new Map();
  const tombstones = new Map();

  if (Array.isArray(root)) {
    if (arrayLooksLike(root, isOrderLike)) addDataset(orders, '$', root, 'orders');
    else if (arrayLooksLike(root, isCustomerLike)) addDataset(customers, '$', root, 'customers');
  }

  function walk(value, sourcePath, depth) {
    if (depth > 10 || value == null) return;
    if (Array.isArray(value)) {
      const key = sourcePath.split('.').pop() || '';
      if (/draft/i.test(key)) addDraftDataset(drafts, sourcePath, value);
      if (pathLooksLikeOrderDataset(sourcePath) && arrayLooksLike(value, isOrderLike)) {
        addDataset(orders, sourcePath, value, 'orders');
      } else if (pathLooksLikeCustomerDataset(sourcePath) && arrayLooksLike(value, isCustomerLike)) {
        addDataset(customers, sourcePath, value, 'customers');
      }
      value.forEach((item, index) => {
        if (depth < 5 && isObject(item) && !isOrderLike(item) && !isCustomerLike(item)) {
          walk(item, jsonPath(sourcePath, index), depth + 1);
        }
      });
      return;
    }
    if (!isObject(value)) return;

    Object.keys(value).forEach(key => {
      const child = value[key];
      const childPath = jsonPath(sourcePath, key);
      if (/^(draft|drafts)$/i.test(key)) addDraftDataset(drafts, childPath, child);
      if (/tombstone|deletedorders/i.test(key)) addTombstoneDataset(tombstones, childPath, child);
      if (Array.isArray(child)) {
        if (pathLooksLikeOrderDataset(childPath) && arrayLooksLike(child, isOrderLike)) {
          addDataset(orders, childPath, child, 'orders');
        } else if (pathLooksLikeCustomerDataset(childPath) && arrayLooksLike(child, isCustomerLike)) {
          addDataset(customers, childPath, child, 'customers');
        }
      }
      walk(child, childPath, depth + 1);
    });
  }

  walk(root, '$', 0);
  return {
    orders: [...orders.values()].sort(datasetSort),
    customers: [...customers.values()].sort(datasetSort),
    drafts: [...drafts.values()].sort(datasetSort),
    tombstones: [...tombstones.values()].sort(datasetSort)
  };
}

function datasetSort(left, right) {
  return right.priority - left.priority || left.path.localeCompare(right.path, 'de');
}

function chooseDataset(datasets) {
  if (!datasets.length) return null;
  const populated = datasets.filter(dataset => {
    if (Array.isArray(dataset.records)) return dataset.records.length > 0;
    if (Array.isArray(dataset.value)) return dataset.value.length > 0;
    return isObject(dataset.value) && Object.keys(dataset.value).length > 0;
  });
  return (populated.length ? populated : datasets)[0];
}

function datasetSignature(dataset) {
  if (!dataset) return '';
  return sha256(canonicalJson(dataset.records == null ? dataset.value : dataset.records));
}

function tombstoneEntries(dataset) {
  if (!dataset) return [];
  if (Array.isArray(dataset.value)) {
    return dataset.value.map((value, index) => ({
      key: clean(value && (value.id || value.orderId)) || String(index),
      path: jsonPath(dataset.path, index),
      value
    }));
  }
  return Object.keys(dataset.value || {}).sort().map(key => ({
    key,
    path: jsonPath(dataset.path, key),
    value: dataset.value[key]
  }));
}

function recordPath(dataset, index) {
  return jsonPath(dataset ? dataset.path : '$', index);
}

function detectSchemas(root, datasets) {
  const detected = [];
  const format = clean(root && root.format);
  if (/sehvia-recovery-export/i.test(format) || (isObject(root) && root.currentInventory && root.immutableSnapshot)) {
    detected.push('recovery-export');
  }
  if (/sehvia-recovery-v/i.test(format) || (isObject(root) && root.sources && root.immutableKey)) {
    detected.push('recovery-snapshot');
  }
  if (isObject(root) && root.idb && (root.runtime || root.local)) detected.push('recovery-inventory');
  if (isObject(root) && root.currentInventory) detected.push('embedded-current-inventory');
  if (
    (isObject(root) && (root.legacy || (root.local && root.local.legacy))) ||
    datasets.orders.some(dataset => /(^|\.)legacy(\.|$)/i.test(dataset.path))
  ) detected.push('legacy-sources');
  if (datasets.tombstones.length) detected.push('tombstones');
  if (Array.isArray(root) && datasets.orders.some(dataset => dataset.path === '$')) detected.push('raw-orders-array');
  if (Array.isArray(root) && datasets.customers.some(dataset => dataset.path === '$')) detected.push('customer-masters-array');
  if (datasets.orders.some(dataset => dataset.path === '$.orders')) detected.push('raw-orders');
  if (datasets.customers.some(dataset => /^\$\.(customerMasters|customers)$/i.test(dataset.path))) detected.push('customer-masters');
  if (findConflictSnapshots(root).length || datasets.orders.some(dataset => dataset.records.some(isConflictOrder))) detected.push('conflicts');
  if (!detected.length) detected.push('generic-json');
  return [...new Set(detected)].sort();
}

function findConflictSnapshots(root) {
  const result = [];
  function add(sourcePath, value, kind) {
    result.push({
      path: sourcePath,
      kind,
      itemCount: Array.isArray(value) ? value.length : 1,
      sha256Canonical: sha256(canonicalJson(value))
    });
  }
  function walk(value, sourcePath, depth, oneDriveContext) {
    if (depth > 12 || value == null) return;
    const hereOneDrive = oneDriveContext || /onedrive/i.test(sourcePath);
    if (Array.isArray(value)) {
      if (hereOneDrive && /conflict|konflikt/i.test(sourcePath)) {
        value.forEach((item, index) => add(jsonPath(sourcePath, index), item, 'onedrive-conflict-snapshot'));
        return;
      }
      value.forEach((item, index) => walk(item, jsonPath(sourcePath, index), depth + 1, hereOneDrive));
      return;
    }
    if (!isObject(value)) return;
    if (hereOneDrive && /conflict|konflikt/i.test(sourcePath)) {
      add(sourcePath, value, 'onedrive-conflict-snapshot');
      return;
    }
    Object.keys(value).forEach(key => {
      const child = value[key];
      const childPath = jsonPath(sourcePath, key);
      const childOneDrive = hereOneDrive || /onedrive/i.test(key) || normalized(value.provider) === 'onedrive';
      if (
        childOneDrive &&
        /^(name|filename|path)$/i.test(key) &&
        typeof child === 'string' &&
        /conflict|konflikt|conflicted copy|konfliktkopie/i.test(child)
      ) {
        add(sourcePath, value, 'onedrive-conflict-file');
        return;
      }
      walk(child, childPath, depth + 1, childOneDrive);
    });
  }
  walk(root, '$', 0, false);
  const byPath = new Map();
  result.forEach(item => byPath.set(item.path + '|' + item.kind, item));
  return [...byPath.values()].sort((left, right) => left.path.localeCompare(right.path, 'de') || left.kind.localeCompare(right.kind));
}

function duplicateGroups(records, dataset, extractor, entity, dimension) {
  const groups = new Map();
  records.forEach((record, index) => {
    unique(extractor(record)).forEach(value => {
      const key = normalized(value);
      const list = groups.get(key) || { entity, dimension, value, records: [] };
      list.records.push({ index, path: recordPath(dataset, index), record });
      groups.set(key, list);
    });
  });
  return [...groups.values()]
    .filter(group => group.records.length > 1)
    .sort((left, right) => left.entity.localeCompare(right.entity) || left.dimension.localeCompare(right.dimension) || normalized(left.value).localeCompare(normalized(right.value), 'de'));
}

function summarizeDuplicate(group, severity, code) {
  return {
    code,
    dimension: group.dimension,
    entity: group.entity,
    paths: group.records.map(item => item.path).sort(),
    severity,
    value: group.value
  };
}

function isPapierkramSplitInvoice(group) {
  if (group.entity !== 'invoice') return false;
  const records = group.records.map(item => getFields(item.record));
  if (!records.length || records.some(fields => !clean(fields.papierkramInvoiceNo))) return false;
  const groups = unique(records.map(fields => fields.papierkramInvoiceGroup));
  return groups.length === records.length;
}

function isQuarantinedRecoveryConflictGroup(group) {
  const ordinary = group.records.filter(item => !isConflictOrder(item.record));
  const quarantined = group.records.filter(item => isConflictOrder(item.record) && isTrash(item.record));
  return quarantined.length > 0 && ordinary.length <= 1 && ordinary.length + quarantined.length === group.records.length;
}

function makeIndex(records, extractor) {
  const result = new Map();
  records.forEach((record, index) => {
    unique(extractor(record)).forEach(value => {
      const key = normalized(value);
      const entries = result.get(key) || [];
      entries.push({ index, record, value });
      result.set(key, entries);
    });
  });
  return result;
}

function semanticOrderSignature(order) {
  const copy = JSON.parse(JSON.stringify(order));
  [
    'updatedAt', 'restoredAt', 'recoveryRestoredAt', 'sehviaRecovery',
    'sehviaRecoveryConflict'
  ].forEach(key => { delete copy[key]; });
  return sha256(canonicalJson(copy));
}

function crossSourceVariants(orderDatasets) {
  const byId = new Map();
  orderDatasets.forEach(dataset => {
    dataset.records.forEach((order, index) => {
      const id = orderTechnicalIds(order)[0];
      if (!id) return;
      const key = normalized(id);
      const candidates = byId.get(key) || [];
      candidates.push({
        id,
        path: recordPath(dataset, index),
        signature: semanticOrderSignature(order)
      });
      byId.set(key, candidates);
    });
  });
  const result = [];
  byId.forEach(candidates => {
    const signatures = new Set(candidates.map(candidate => candidate.signature));
    if (signatures.size <= 1) return;
    result.push({
      orderId: candidates[0].id,
      paths: candidates.map(candidate => candidate.path).sort(),
      variantCount: signatures.size
    });
  });
  return result.sort((left, right) => normalized(left.orderId).localeCompare(normalized(right.orderId), 'de'));
}

function auditParsed(root, source) {
  const datasets = collectDatasets(root);
  const selectedOrders = chooseDataset(datasets.orders);
  const selectedCustomers = chooseDataset(datasets.customers);
  const selectedDrafts = chooseDataset(datasets.drafts);
  const selectedTombstones = chooseDataset(datasets.tombstones);
  const orders = selectedOrders ? selectedOrders.records : [];
  const customers = selectedCustomers ? selectedCustomers.records : [];
  const standaloneDrafts = selectedDrafts ? selectedDrafts.records.filter(isObject) : [];
  const tombstones = tombstoneEntries(selectedTombstones);
  const p0 = [];
  const warnings = [];

  function addP0(code, message, details) {
    p0.push(Object.assign({ code, message, severity: 'P0' }, details || {}));
  }

  function addWarning(code, message, details) {
    warnings.push(Object.assign({ code, message, severity: 'warning' }, details || {}));
  }

  if (!selectedOrders && !selectedCustomers && !selectedDrafts && !selectedTombstones) {
    addWarning('NO_RECOGNIZED_RECORDS', 'Es wurden keine bekannten SehVia-Datensätze erkannt.');
  }

  for (const [kind, list] of [['order', datasets.orders], ['customer', datasets.customers]]) {
    const populated = list.filter(dataset => dataset.records.length);
    if (populated.length > 1) {
      const topPriority = populated[0].priority;
      const competing = populated.filter(dataset => dataset.priority === topPriority);
      if (competing.length > 1 && new Set(competing.map(datasetSignature)).size > 1) {
        addWarning(
          kind === 'order' ? 'AMBIGUOUS_PRIMARY_ORDER_SOURCE' : 'AMBIGUOUS_PRIMARY_CUSTOMER_SOURCE',
          'Mehrere gleichrangige, abweichende ' + (kind === 'order' ? 'Auftrags-' : 'Kunden-') + 'Quellen wurden erkannt; die Auswahl ist im Report dokumentiert.',
          { paths: competing.map(dataset => dataset.path).sort() }
        );
      }
    }
  }

  const technicalDuplicates = [];
  const publicDuplicates = [];
  const intraRecordIdentityConflicts = [];

  function addIntraRecordConflict(code, message, entity, dimension, values, sourcePath) {
    const issue = { code, dimension, entity, path: sourcePath, values };
    intraRecordIdentityConflicts.push(issue);
    addP0(code, message, { dimension, entity, path: sourcePath, values });
  }

  orders.forEach((order, index) => {
    const sourcePath = recordPath(selectedOrders, index);
    const checks = [
      ['ORDER_TECHNICAL_ID_CONFLICT', 'Der Auftrag enthält widersprüchliche technische Auftrags-IDs.', 'order', 'technicalId', orderTechnicalIds(order)],
      ['ORDER_PUBLIC_NUMBER_CONFLICT', 'Der Auftrag enthält widersprüchliche öffentliche Auftragsnummern.', 'order', 'orderNo', orderPublicNumbers(order)],
      ['INVOICE_PUBLIC_NUMBER_CONFLICT', 'Der Auftrag enthält widersprüchliche öffentliche Rechnungsnummern.', 'invoice', 'invoiceNo', invoicePublicNumbers(order)],
      ['INVOICE_CUSTOMER_NUMBER_CONFLICT', 'Die gespeicherte Rechnung enthält widersprüchliche Kundennummern.', 'invoice', 'customerNo', invoiceCustomerNumbers(order)]
    ];
    checks.forEach(([code, message, entity, dimension, values]) => {
      if (values.length > 1) addIntraRecordConflict(code, message, entity, dimension, values, sourcePath);
    });
  });

  customers.forEach((customer, index) => {
    const sourcePath = recordPath(selectedCustomers, index);
    const identity = customerIdentity(customer);
    if (identity.technicalIds.length > 1) {
      addIntraRecordConflict('CUSTOMER_TECHNICAL_ID_CONFLICT', 'Der Kundenstammsatz enthält widersprüchliche technische Kunden-IDs.', 'customer', 'technicalId', identity.technicalIds, sourcePath);
    }
    if (identity.publicNumbers.length > 1) {
      addIntraRecordConflict('CUSTOMER_PUBLIC_NUMBER_CONFLICT', 'Der Kundenstammsatz enthält widersprüchliche öffentliche Kundennummern.', 'customer', 'customerNo', identity.publicNumbers, sourcePath);
    }
  });

  duplicateGroups(orders, selectedOrders, orderTechnicalIds, 'order', 'technicalId').forEach(group => {
    const item = summarizeDuplicate(group, 'P0', 'DUPLICATE_TECHNICAL_ORDER_ID');
    technicalDuplicates.push(item);
    addP0(item.code, 'Eine technische Auftrags-ID ist mehrfach belegt.', { dimension: item.dimension, entity: item.entity, paths: item.paths, value: item.value });
  });
  duplicateGroups(customers, selectedCustomers, customerTechnicalIds, 'customer', 'technicalId').forEach(group => {
    const item = summarizeDuplicate(group, 'P0', 'DUPLICATE_TECHNICAL_CUSTOMER_ID');
    technicalDuplicates.push(item);
    addP0(item.code, 'Eine technische Kunden-ID ist mehrfach belegt.', { dimension: item.dimension, entity: item.entity, paths: item.paths, value: item.value });
  });
  duplicateGroups(orders, selectedOrders, orderPublicNumbers, 'order', 'orderNo').forEach(group => {
    const quarantined = isQuarantinedRecoveryConflictGroup(group);
    const item = summarizeDuplicate(
      group,
      quarantined ? 'warning' : 'P0',
      quarantined ? 'QUARANTINED_RECOVERY_ORDER_NUMBER_VARIANT' : 'DUPLICATE_PUBLIC_ORDER_NUMBER'
    );
    publicDuplicates.push(item);
    if (quarantined) {
      addWarning(item.code, 'Eine abweichende Recovery-Variante mit gleicher Auftragsnummer ist nachvollziehbar im Papierkorb isoliert.', { paths: item.paths, value: item.value });
    } else {
      addP0(item.code, 'Eine öffentliche Auftragsnummer ist mehrfach belegt, auch Papierkorbnummern bleiben reserviert.', { dimension: item.dimension, entity: item.entity, paths: item.paths, value: item.value });
    }
  });
  duplicateGroups(customers, selectedCustomers, customerPublicNumbers, 'customer', 'customerNo').forEach(group => {
    const item = summarizeDuplicate(group, 'P0', 'DUPLICATE_PUBLIC_CUSTOMER_NUMBER');
    publicDuplicates.push(item);
    addP0(item.code, 'Eine öffentliche Kundennummer ist mehrfach belegt.', { dimension: item.dimension, entity: item.entity, paths: item.paths, value: item.value });
  });
  duplicateGroups(orders, selectedOrders, invoicePublicNumbers, 'invoice', 'invoiceNo').forEach(group => {
    const legacySplit = isPapierkramSplitInvoice(group);
    const quarantined = isQuarantinedRecoveryConflictGroup(group);
    const item = summarizeDuplicate(
      group,
      legacySplit || quarantined ? 'warning' : 'P0',
      legacySplit
        ? 'LEGACY_SPLIT_INVOICE_NUMBER'
        : (quarantined ? 'QUARANTINED_RECOVERY_INVOICE_NUMBER_VARIANT' : 'DUPLICATE_PUBLIC_INVOICE_NUMBER')
    );
    publicDuplicates.push(item);
    if (legacySplit) {
      addWarning(item.code, 'Eine Papierkram-Rechnung ist nachvollziehbar auf mehrere importierte Auftragsgruppen verteilt.', { paths: item.paths, value: item.value });
    } else if (quarantined) {
      addWarning(item.code, 'Eine abweichende Recovery-Variante mit gleicher Rechnungsnummer ist nachvollziehbar im Papierkorb isoliert.', { paths: item.paths, value: item.value });
    } else {
      addP0(item.code, 'Eine öffentliche Rechnungsnummer ist mehreren Aufträgen zugeordnet.', { dimension: item.dimension, entity: item.entity, paths: item.paths, value: item.value });
    }
  });

  const customerTechIndex = makeIndex(customers, customerTechnicalIds);
  const customerNoIndex = makeIndex(customers, customerPublicNumbers);
  const orphanReferences = [];
  const linkConflicts = [];
  const invoiceMismatches = [];

  if (orders.length && !selectedCustomers) {
    addWarning('CUSTOMER_SOURCE_NOT_FOUND', 'Auftragsreferenzen können ohne Kundenstammquelle nicht abschließend geprüft werden.');
  }

  orders.forEach((order, index) => {
    const sourcePath = recordPath(selectedOrders, index);
    const identity = orderCustomerIdentity(order);
    const inactive = isTrash(order) || isDraft(order);
    if (identity.technicalIds.length > 1 || identity.publicNumbers.length > 1) {
      const issue = {
        path: sourcePath,
        publicNumbers: identity.publicNumbers,
        technicalIds: identity.technicalIds
      };
      linkConflicts.push(Object.assign({ code: 'ORDER_CUSTOMER_REFERENCE_CONFLICT' }, issue));
      addP0('ORDER_CUSTOMER_REFERENCE_CONFLICT', 'Der Auftrag enthält widersprüchliche Kundenreferenzen.', issue);
    }

    const techMatches = identity.technicalIds.flatMap(value => customerTechIndex.get(normalized(value)) || []);
    const publicMatches = identity.publicNumbers.flatMap(value => customerNoIndex.get(normalized(value)) || []);
    const matchedCustomers = new Map();
    techMatches.concat(publicMatches).forEach(match => matchedCustomers.set(match.index, match.record));

    if (selectedCustomers && identity.technicalIds.length && techMatches.length === 0) {
      const issue = { kind: 'technicalId', path: sourcePath, references: identity.technicalIds };
      orphanReferences.push(issue);
      if (inactive) addWarning('INACTIVE_ORDER_CUSTOMER_ORPHAN', 'Eine inaktive Auftragshistorie verweist auf keine vorhandene technische Kunden-ID.', issue);
      else addP0('ORPHAN_ORDER_CUSTOMER_REFERENCE', 'Ein aktiver Auftrag verweist auf keine vorhandene technische Kunden-ID.', issue);
    } else if (selectedCustomers && !identity.technicalIds.length && identity.publicNumbers.length && publicMatches.length === 0) {
      const issue = { kind: 'customerNo', path: sourcePath, references: identity.publicNumbers };
      orphanReferences.push(issue);
      if (inactive) addWarning('INACTIVE_ORDER_CUSTOMER_ORPHAN', 'Eine inaktive Auftragshistorie verweist auf keine vorhandene Kundennummer.', issue);
      else addP0('ORPHAN_ORDER_CUSTOMER_REFERENCE', 'Ein aktiver Auftrag verweist auf keine vorhandene Kundennummer.', issue);
    } else if (!identity.technicalIds.length && !identity.publicNumbers.length) {
      const issue = { kind: 'missing', path: sourcePath, references: [] };
      orphanReferences.push(issue);
      if (inactive) addWarning('INACTIVE_ORDER_CUSTOMER_REFERENCE_MISSING', 'Eine inaktive Auftragshistorie enthält keine stabile Kundenreferenz.', issue);
      else addP0('ORDER_CUSTOMER_REFERENCE_MISSING', 'Ein aktiver Auftrag enthält keine stabile Kundenreferenz.', issue);
    }

    const resolvedPublicNumbers = unique([
      ...identity.publicNumbers,
      ...[...matchedCustomers.values()].flatMap(customerPublicNumbers)
    ]);
    if (identity.technicalIds.length && techMatches.length > 1) {
      const issue = { path: sourcePath, technicalIds: identity.technicalIds, matchingCustomerPaths: techMatches.map(match => recordPath(selectedCustomers, match.index)).sort() };
      linkConflicts.push(Object.assign({ code: 'ORDER_CUSTOMER_LINK_AMBIGUOUS' }, issue));
      addP0('ORDER_CUSTOMER_LINK_AMBIGUOUS', 'Eine technische Kundenreferenz ist nicht eindeutig auflösbar.', issue);
    }
    if (resolvedPublicNumbers.length > 1) {
      const issue = { path: sourcePath, publicNumbers: resolvedPublicNumbers, technicalIds: identity.technicalIds };
      linkConflicts.push(Object.assign({ code: 'ORDER_CUSTOMER_LINK_CONFLICT' }, issue));
      addP0('ORDER_CUSTOMER_LINK_CONFLICT', 'Technische Kundenverknüpfung und öffentliche Kundennummer widersprechen sich.', issue);
    }

    const invoice = invoiceData(order);
    if (invoice.error) {
      if (inactive) addWarning('INACTIVE_INVOICE_JSON_UNREADABLE', invoice.error, { path: sourcePath });
      else addP0('INVOICE_JSON_UNREADABLE', invoice.error, { path: sourcePath });
      return;
    }
    if (!invoice.present) return;
    const invoiceCustomerNo = clean(invoice.value.customerNo || invoice.value.customerNumber);
    if (!invoiceCustomerNo) {
      if (inactive) addWarning('INACTIVE_INVOICE_CUSTOMER_NUMBER_MISSING', 'Die gespeicherte Rechnung einer inaktiven Auftragshistorie enthält keine Kundennummer.', { path: sourcePath });
      else addP0('INVOICE_CUSTOMER_NUMBER_MISSING', 'Die gespeicherte Rechnung eines aktiven Auftrags enthält keine Kundennummer.', { path: sourcePath });
      return;
    }
    if (resolvedPublicNumbers.length === 1 && normalized(invoiceCustomerNo) !== normalized(resolvedPublicNumbers[0])) {
      const issue = {
        expectedCustomerNo: resolvedPublicNumbers[0],
        invoiceCustomerNo,
        path: sourcePath
      };
      invoiceMismatches.push(issue);
      addP0('INVOICE_CUSTOMER_NUMBER_MISMATCH', 'invoiceJson.customerNo widerspricht der stabilen Auftrag/Kunden-Verknüpfung.', issue);
    } else if (resolvedPublicNumbers.length !== 1) {
      const issue = { invoiceCustomerNo, path: sourcePath };
      if (inactive) addWarning('INACTIVE_INVOICE_CUSTOMER_LINK_UNCLEAR', 'Die Rechnungs-Kundennummer einer inaktiven Auftragshistorie kann nicht sicher verglichen werden.', issue);
      else addP0('INVOICE_CUSTOMER_LINK_UNCLEAR', 'Die Rechnungs-Kundennummer eines aktiven Auftrags kann nicht sicher gegen eine stabile Kundenverknüpfung geprüft werden.', issue);
    }
  });

  const activeOrderIds = new Set();
  const trashTechnicalIds = new Set();
  const trashPublicNumbers = new Set();
  orders.forEach(order => {
    const technicalIds = orderTechnicalIds(order);
    if (isTrash(order)) {
      technicalIds.forEach(value => trashTechnicalIds.add(value));
      orderPublicNumbers(order).forEach(value => trashPublicNumbers.add(value));
    } else {
      technicalIds.forEach(value => activeOrderIds.add(normalized(value)));
    }
  });
  const tombstoneKeys = tombstones.map(item => item.key).filter(Boolean);
  tombstones.forEach(item => {
    if (activeOrderIds.has(normalized(item.key))) {
      addP0('ACTIVE_ORDER_HAS_TOMBSTONE', 'Eine aktive Auftrags-ID ist zugleich als gelöscht vorgemerkt.', { path: item.path, value: item.key });
    }
  });

  const variants = crossSourceVariants(datasets.orders);
  variants.forEach(variant => {
    addWarning('CROSS_SOURCE_ORDER_VARIANTS', 'Abweichende Varianten derselben Auftrags-ID wurden in mehreren Quellen erhalten.', variant);
  });
  const conflictSnapshots = findConflictSnapshots(root);
  conflictSnapshots.forEach(snapshot => {
    addWarning('ONEDRIVE_CONFLICT_SNAPSHOT_PRESERVED', 'Eine OneDrive-Konfliktkopie wurde erkannt und nur lesend inventarisiert.', { path: snapshot.path, sha256Canonical: snapshot.sha256Canonical });
  });

  const embeddedDraftIds = new Set();
  let unkeyedEmbeddedDrafts = 0;
  orders.filter(isDraft).forEach(order => {
    const id = orderTechnicalIds(order)[0];
    if (id) embeddedDraftIds.add(normalized(id));
    else unkeyedEmbeddedDrafts += 1;
  });
  let distinctStandaloneDrafts = 0;
  standaloneDrafts.forEach(draft => {
    const id = orderTechnicalIds(draft)[0] || clean(draft.recordId);
    if (!id || !embeddedDraftIds.has(normalized(id))) distinctStandaloneDrafts += 1;
  });

  const report = {
    tool: {
      name: TOOL_NAME,
      readOnly: true,
      version: TOOL_VERSION
    },
    source: {
      bytes: source.bytes,
      jsonRootType: Array.isArray(root) ? 'array' : (root === null ? 'null' : typeof root),
      schemasDetected: detectSchemas(root, datasets),
      sha256: source.sha256
    },
    selection: {
      customers: selectedCustomers ? selectedCustomers.path : null,
      drafts: selectedDrafts ? selectedDrafts.path : null,
      orders: selectedOrders ? selectedOrders.path : null,
      tombstones: selectedTombstones ? selectedTombstones.path : null
    },
    counts: {
      customers: { total: customers.length },
      drafts: {
        embeddedInOrders: orders.filter(isDraft).length,
        standaloneDistinct: distinctStandaloneDrafts,
        total: embeddedDraftIds.size + unkeyedEmbeddedDrafts + distinctStandaloneDrafts
      },
      orders: {
        active: orders.filter(order => !isTrash(order) && !isDraft(order)).length,
        conflicted: orders.filter(isConflictOrder).length,
        drafts: orders.filter(isDraft).length,
        nonTrashIncludingDrafts: orders.filter(order => !isTrash(order)).length,
        total: orders.length,
        trash: orders.filter(isTrash).length
      },
      sourceDatasets: {
        customers: datasets.customers.length,
        drafts: datasets.drafts.length,
        orders: datasets.orders.length,
        tombstones: datasets.tombstones.length
      },
      tombstones: { total: tombstones.length }
    },
    duplicates: {
      publicNumbers: publicDuplicates.sort(findingSort),
      technicalIds: technicalDuplicates.sort(findingSort)
    },
    integrity: {
      crossSourceOrderVariants: variants,
      invoiceCustomerMismatches: invoiceMismatches.sort(pathSort),
      oneDriveConflictSnapshots: conflictSnapshots,
      intraRecordIdentityConflicts: intraRecordIdentityConflicts.sort(pathSort),
      orphanOrderCustomerReferences: orphanReferences.sort(pathSort),
      orderCustomerLinkConflicts: linkConflicts.sort(pathSort),
      reservedIdentifiers: {
        publicOrderNumbersFromTrash: [...trashPublicNumbers].sort(localeSort),
        technicalOrderIdsFromTrash: [...trashTechnicalIds].sort(localeSort),
        tombstoneKeys: tombstoneKeys.sort(localeSort)
      }
    },
    p0: p0.sort(findingSort),
    warnings: warnings.sort(findingSort),
    verdict: p0.length ? 'p0-fail' : 'ok',
    exitCode: p0.length ? 1 : 0
  };
  return report;
}

function localeSort(left, right) {
  return normalized(left).localeCompare(normalized(right), 'de') || clean(left).localeCompare(clean(right), 'de');
}

function pathSort(left, right) {
  return clean(left.path).localeCompare(clean(right.path), 'de') || canonicalJson(left).localeCompare(canonicalJson(right), 'de');
}

function findingSort(left, right) {
  return clean(left.code).localeCompare(clean(right.code), 'de') ||
    clean(left.path).localeCompare(clean(right.path), 'de') ||
    clean(left.value).localeCompare(clean(right.value), 'de') ||
    canonicalJson(left).localeCompare(canonicalJson(right), 'de');
}

function invalidJsonReport(buffer, error) {
  return {
    tool: { name: TOOL_NAME, readOnly: true, version: TOOL_VERSION },
    source: {
      bytes: buffer.length,
      jsonRootType: 'invalid',
      schemasDetected: [],
      sha256: sha256(buffer)
    },
    selection: { customers: null, drafts: null, orders: null, tombstones: null },
    counts: {
      customers: { total: 0 },
      drafts: { embeddedInOrders: 0, standaloneDistinct: 0, total: 0 },
      orders: { active: 0, conflicted: 0, drafts: 0, nonTrashIncludingDrafts: 0, total: 0, trash: 0 },
      sourceDatasets: { customers: 0, drafts: 0, orders: 0, tombstones: 0 },
      tombstones: { total: 0 }
    },
    duplicates: { publicNumbers: [], technicalIds: [] },
    integrity: {
      crossSourceOrderVariants: [],
      invoiceCustomerMismatches: [],
      oneDriveConflictSnapshots: [],
      intraRecordIdentityConflicts: [],
      orphanOrderCustomerReferences: [],
      orderCustomerLinkConflicts: [],
      reservedIdentifiers: { publicOrderNumbersFromTrash: [], technicalOrderIdsFromTrash: [], tombstoneKeys: [] }
    },
    p0: [{ code: 'INVALID_JSON', message: 'Die Eingabe ist kein gültiges JSON.', severity: 'P0' }],
    warnings: [],
    verdict: 'p0-fail',
    exitCode: 2
  };
}

function auditBuffer(buffer) {
  if (!Buffer.isBuffer(buffer)) buffer = Buffer.from(buffer);
  const source = { bytes: buffer.length, sha256: sha256(buffer) };
  let text = buffer.toString('utf8');
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  try {
    return auditParsed(JSON.parse(text), source);
  } catch (error) {
    if (error instanceof SyntaxError) return invalidJsonReport(buffer, error);
    throw error;
  }
}

function usage() {
  return [
    'Verwendung:',
    '  node tools/sehvia-snapshot-audit.js <eingabe.json>',
    '  node tools/sehvia-snapshot-audit.js <eingabe.json> --output <report.json>',
    '',
    'Das Werkzeug liest nur, repariert und vereinigt keine Datensätze.',
    'Exit 0: keine P0-Fehler, Exit 1: P0-Integritätsfehler, Exit 2: ungültiges JSON.'
  ].join('\n');
}

function parseArguments(argv) {
  let input = '';
  let output = '';
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === '--help' || value === '-h') return { help: true, input: '', output: '' };
    if (value === '--output' || value === '-o') {
      output = argv[index + 1] || '';
      index += 1;
      continue;
    }
    if (value.startsWith('--output=')) {
      output = value.slice('--output='.length);
      continue;
    }
    if (!input) input = value;
    else throw new Error('Unerwartetes Argument: ' + value);
  }
  if (!input) throw new Error('Eine JSON-Eingabedatei ist erforderlich.');
  if (argv.includes('--output') && !output) throw new Error('Nach --output fehlt der Ausgabepfad.');
  return { help: false, input, output };
}

function pathsReferToSameFile(inputPath, outputPath) {
  if (normalized(inputPath) === normalized(outputPath)) return true;
  try {
    const inputReal = fs.realpathSync.native(inputPath);
    if (fs.existsSync(outputPath)) {
      const outputReal = fs.realpathSync.native(outputPath);
      if (normalized(inputReal) === normalized(outputReal)) return true;
      const inputStat = fs.statSync(inputPath);
      const outputStat = fs.statSync(outputPath);
      if (inputStat.dev === outputStat.dev && inputStat.ino === outputStat.ino) return true;
    } else {
      const outputParent = fs.realpathSync.native(path.dirname(outputPath));
      const prospectiveReal = path.join(outputParent, path.basename(outputPath));
      if (normalized(inputReal) === normalized(prospectiveReal)) return true;
    }
  } catch (_) {
    // A later read/write operation reports inaccessible paths. This guard only
    // decides whether two otherwise valid paths point at the same file.
  }
  return false;
}

function runCli(argv) {
  let options;
  try {
    options = parseArguments(argv);
  } catch (error) {
    process.stderr.write(error.message + '\n\n' + usage() + '\n');
    return 64;
  }
  if (options.help) {
    process.stdout.write(usage() + '\n');
    return 0;
  }

  const inputPath = path.resolve(options.input);
  const outputPath = options.output ? path.resolve(options.output) : '';
  if (outputPath && pathsReferToSameFile(inputPath, outputPath)) {
    process.stderr.write('Der Reportpfad darf nicht mit der Quelldatei identisch sein.\n');
    return 64;
  }

  let buffer;
  try {
    buffer = fs.readFileSync(inputPath);
  } catch (error) {
    process.stderr.write('Eingabe konnte nicht gelesen werden: ' + error.message + '\n');
    return 66;
  }

  let report;
  try {
    report = auditBuffer(buffer);
  } catch (error) {
    process.stderr.write('Audit konnte nicht abgeschlossen werden: ' + error.stack + '\n');
    return 70;
  }
  const output = deterministicJson(report);
  try {
    if (outputPath) fs.writeFileSync(outputPath, output, { encoding: 'utf8' });
    else process.stdout.write(output);
  } catch (error) {
    process.stderr.write('Report konnte nicht geschrieben werden: ' + error.message + '\n');
    return 73;
  }
  return report.exitCode;
}

module.exports = {
  auditBuffer,
  auditParsed,
  deterministicJson,
  runCli
};

if (require.main === module) process.exitCode = runCli(process.argv.slice(2));
