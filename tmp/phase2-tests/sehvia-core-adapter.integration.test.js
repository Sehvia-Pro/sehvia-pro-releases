'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const repositoryRoot = path.resolve(__dirname, '../..');
const adapterPath = path.join(repositoryRoot, 'browser_test_merge_31042', 'sehvia-core-adapter.js');
const corePath = path.join(repositoryRoot, 'browser_test_merge_31042', 'sehvia-core.js');
const adapterModule = require(adapterPath);
const coreModule = require(corePath);
const tests = [];

const FIXED_NOW = '2026-08-22T13:00:00.000Z';
const TEST_TIMEOUT_MS = 20000;

function test(name, action) {
  tests.push({ name, action });
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function bytes(value) {
  return adapterModule.stableStringify(value);
}

function issueCodes(collection) {
  return new Set((collection || []).map(issue => issue.code));
}

function expectAdapterError(action, code) {
  assert.throws(action, error => {
    assert.equal(error && error.name, 'AdapterError');
    assert.equal(error && error.code, code);
    assert.ok(error && error.details && typeof error.details === 'object');
    return true;
  });
}

async function expectAdapterErrorAsync(action, code) {
  await assert.rejects(Promise.resolve().then(action), error => {
    assert.equal(error && error.name, 'AdapterError');
    assert.equal(error && error.code, code);
    assert.ok(error && error.details && typeof error.details === 'object');
    return true;
  });
}

function legacyCustomer(id, number, overrides) {
  return Object.assign({
    id,
    customerId: id,
    customerNo: number,
    firstName: 'Nelly',
    lastName: 'Krystek',
    birth: '1990-04-12',
    email: 'nelly@example.test',
    phone: '0341 000000',
    street: 'Untere Eichstaedtstrasse',
    houseNo: '12',
    postalCode: '04299',
    city: 'Leipzig',
    createdAt: '2026-08-20T08:00:00.000Z',
    updatedAt: '2026-08-20T08:00:00.000Z'
  }, overrides || {});
}

function invoicePayload(id, number, customer, overrides) {
  return Object.assign({
    invoiceId: id,
    invoiceNo: number,
    customerNo: customer.customerNo,
    customerName: customer.firstName + ' ' + customer.lastName,
    invoiceDate: '2026-08-22',
    serviceDate: '2026-08-22',
    subject: 'Fernbrille',
    items: [{
      id: 'invoice-item-' + id,
      kind: 'frame',
      description: 'SehVia Testfassung',
      quantity: 1,
      unit: 'Stueck',
      vat: 19,
      unitPrice: 119,
      total: 119
    }]
  }, overrides || {});
}

function finalizedInvoicePayload(id, number, customer, overrides) {
  const invoice = invoicePayload(id, number, customer, overrides);
  invoice.status = 'FINALIZED';
  invoice.finalizedAt = '2026-08-22T11:00:00.000Z';
  invoice.final_document = {
    document_id: 'document-' + id,
    document_number: number,
    document_type: 'INVOICE',
    related_entity_type: 'INVOICE',
    related_entity_id: id,
    content_status: 'FINAL',
    storage_reference: 'legacy://invoices/' + encodeURIComponent(number) + '.pdf',
    content_hash: 'legacy-sha256-' + id
  };
  return invoice;
}

function legacyPayment(id, invoiceId, overrides) {
  return Object.assign({
    paymentId: id,
    invoiceId,
    amount: 119,
    currency: 'EUR',
    occurred_at: '2026-08-22T12:00:00.000Z',
    method: 'CARD',
    source: 'MANUAL',
    reference: 'PAY-' + id
  }, overrides || {});
}

function legacyOrder(id, number, customer, workflowStatus, overrides) {
  overrides = overrides || {};
  const fields = Object.assign({
    orderNo: number,
    customerNo: customer.customerNo,
    customerMasterId: customer.id,
    firstName: customer.firstName,
    lastName: customer.lastName,
    birth: customer.birth,
    date: '2026-08-22',
    orderType: 'Brille',
    glassesType: 'Fernbrille',
    workflowStatus,
    frame: 'SehVia Testfassung',
    framePrice: '119.00',
    lensPrice: '0.00',
    otherPrice: '0.00',
    totalPrice: '119.00',
    deposit: '0.00',
    balance: '119.00'
  }, overrides.fields || {});
  const result = Object.assign({
    id,
    orderId: id,
    status: workflowStatus === 'Entwurf' || workflowStatus === 'Kostenvoranschlag' || workflowStatus === 'KVA'
      ? 'draft'
      : 'completed',
    workflowStatus,
    paymentStatus: 'Offen',
    createdAt: '2026-08-22T08:00:00.000Z',
    updatedAt: '2026-08-22T08:00:00.000Z',
    data: {
      schemaVersion: 34,
      recordId: id,
      fields,
      checks: {},
      results: {}
    }
  }, overrides);
  result.data = Object.assign({
    schemaVersion: 34,
    recordId: id,
    fields,
    checks: {},
    results: {}
  }, overrides.data || {});
  result.data.fields = fields;
  return result;
}

function rawSnapshot(options) {
  options = options || {};
  return {
    idb: {
      entries: clone(options.entries || []),
      orders: clone(options.orders || []),
      draft: options.draft === undefined ? null : clone(options.draft)
    },
    local: {
      customers: clone(options.customers || []),
      oneDriveConfig: clone(options.oneDriveConfig || {}),
      oneDriveTombstones: clone(options.oneDriveTombstones || {}),
      customerTombstones: clone(options.customerTombstones || {}),
      bases: clone(options.bases || {})
    },
    runtime: {
      orders: clone(options.runtimeOrders || []),
      customers: clone(options.runtimeCustomers || []),
      appointments: clone(options.appointments || []),
      refractions: clone(options.refractions || [])
    },
    errors: clone(options.errors || []),
    boundaries: {
      oneDrive: {
        networkReadAttempted: false,
        networkWriteAttempted: false,
        localWriteAttempted: false,
        remoteCompared: false
      }
    }
  };
}

function createMemoryPersistence(sourceEntries) {
  const values = new Map();
  (sourceEntries || []).forEach(entry => values.set(entry.key, clone(entry.value)));
  const telemetry = { reads: 0, puts: 0, created: 0 };
  return {
    api: {
      async readEntries() {
        telemetry.reads += 1;
        return Array.from(values.entries()).map(([key, value]) => ({ key, value: clone(value) }));
      },
      async putIfAbsent(key, value) {
        telemetry.puts += 1;
        if (values.has(key)) return { created: false, value: clone(values.get(key)) };
        values.set(key, clone(value));
        telemetry.created += 1;
        return { created: true, value: clone(value) };
      }
    },
    telemetry,
    read(key) {
      return values.has(key) ? clone(values.get(key)) : null;
    },
    replaceSource(key, value) {
      assert.notEqual(key, adapterModule.SNAPSHOT_KEY, 'Der Backup-Key darf im Test nicht ersetzt werden');
      values.set(key, clone(value));
    },
    tamperStoredValue(key, mutate) {
      assert.ok(values.has(key), 'Zu manipulierender Testwert fehlt: ' + key);
      const changed = clone(values.get(key));
      mutate(changed);
      values.set(key, changed);
    },
    keys() {
      return Array.from(values.keys()).sort();
    },
    rawBytes(key) {
      return values.has(key) ? bytes(values.get(key)) : null;
    }
  };
}

function createLocalStorage(initial) {
  const values = new Map(Object.entries(initial || {}).map(([key, value]) => [key, String(value)]));
  const telemetry = { gets: 0, sets: 0, removes: 0, clears: 0 };
  const api = {
    get length() { return values.size; },
    key(index) { return Array.from(values.keys())[index] || null; },
    getItem(key) {
      telemetry.gets += 1;
      return values.has(key) ? values.get(key) : null;
    },
    setItem(key, value) {
      telemetry.sets += 1;
      values.set(String(key), String(value));
    },
    removeItem(key) {
      telemetry.removes += 1;
      values.delete(String(key));
    },
    clear() {
      telemetry.clears += 1;
      values.clear();
    }
  };
  return {
    api,
    telemetry,
    read(key) { return values.has(key) ? values.get(key) : null; }
  };
}

function createEnvironment(options) {
  options = options || {};
  const orders = clone(options.orders || []);
  const customers = clone(options.customers || []);
  const persistence = options.persistence || createMemoryPersistence([
    { key: 'orders', value: orders },
    { key: 'draft', value: options.draft === undefined ? null : options.draft }
  ]);
  const localStorage = options.localStorage || createLocalStorage({
    sehviaCustomerMastersV1: JSON.stringify(customers),
    sehviaOneDriveConfigV1: JSON.stringify(options.oneDriveConfig || {}),
    sehviaOneDriveDeletedOrdersV1: JSON.stringify(options.oneDriveTombstones || {}),
    sehviaOneDriveDeletedCustomersV1: JSON.stringify(options.customerTombstones || {}),
    sehviaOneDriveOrderBasesV1: JSON.stringify(options.bases || {})
  });
  const network = { fetches: 0 };
  const globalObject = {
    localStorage: localStorage.api,
    fetch() {
      network.fetches += 1;
      throw new Error('Shadow adapter must not access the network.');
    }
  };
  const runtimeValues = {
    orders: clone(options.runtimeOrders || []),
    customers: clone(options.runtimeCustomers || []),
    appointments: clone(options.appointments || []),
    refractions: clone(options.refractions || [])
  };
  const runtime = {
    async readOrders() { return clone(runtimeValues.orders); },
    async readCustomers() { return clone(runtimeValues.customers); },
    async readAppointments() { return clone(runtimeValues.appointments); },
    async readRefractions() { return clone(runtimeValues.refractions); }
  };
  const adapterOptions = {
    core: coreModule,
    global: globalObject,
    localStorage: localStorage.api,
    persistence: persistence.api,
    runtime,
    now: () => FIXED_NOW
  };
  return { persistence, localStorage, network, runtimeValues, adapterOptions };
}

function entityById(list, field, id) {
  const matches = list.filter(entity => entity[field] === id);
  assert.equal(matches.length, 1, field + '=' + id + ' muss genau einmal existieren');
  return matches[0];
}

function assertLink(list, expected) {
  const match = list.find(link => Object.entries(expected).every(([key, value]) => link[key] === value));
  assert.ok(match, 'Link fehlt: ' + JSON.stringify(expected));
  return match;
}

function assertNoWrites(environment) {
  assert.equal(environment.localStorage.telemetry.sets, 0);
  assert.equal(environment.localStorage.telemetry.removes, 0);
  assert.equal(environment.localStorage.telemetry.clears, 0);
  assert.equal(environment.network.fetches, 0);
}

function loadPapierkramFixture() {
  const fixtureWindow = {};
  vm.runInNewContext(
    fs.readFileSync(path.join(repositoryRoot, 'papierkram-import-data.js'), 'utf8'),
    { window: fixtureWindow },
    { filename: 'papierkram-import-data.js', timeout: 5000 }
  );
  return fixtureWindow.SEHVIA_PAPIERKRAM_IMPORT;
}

function loadBrowserIntegration(root) {
  const moduleRecord = { exports: {} };
  vm.runInNewContext(
    fs.readFileSync(path.join(repositoryRoot, 'browser_test_merge_31042', 'sehvia-core-integration.js'), 'utf8'),
    {
      window: root,
      module: moduleRecord,
      exports: moduleRecord.exports,
      console
    },
    { filename: 'sehvia-core-integration.js', timeout: 5000 }
  );
  return moduleRecord.exports;
}

async function waitFor(check, message, timeoutMs) {
  const deadline = Date.now() + (timeoutMs || 5000);
  while (Date.now() < deadline) {
    const value = check();
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.fail(message || 'Bedingung wurde nicht rechtzeitig erreicht');
}

function createBrowserIntegrationEnvironment(options) {
  options = options || {};
  const customers = clone(options.customers || []);
  let currentOrders = clone(options.orders || []);
  let currentDraft = clone(options.draft == null ? null : options.draft);
  const persistence = createMemoryPersistence([
    { key: 'orders', value: currentOrders },
    { key: 'draft', value: currentDraft }
  ]);
  const localStorage = createLocalStorage({
    sehviaCustomerMastersV1: JSON.stringify(customers),
    sehviaOneDriveConfigV1: '{}',
    sehviaOneDriveDeletedOrdersV1: '{}',
    sehviaOneDriveDeletedCustomersV1: '{}',
    sehviaOneDriveOrderBasesV1: '{}'
  });
  const timers = new Set();
  const listeners = new Map();
  const writes = { snapshots: [], dbSets: [] };
  const network = { fetches: 0 };
  const syncReturn = { kind: 'legacy-write-result' };
  const controller = { dbSetReturn: true };
  const adapters = [];
  const adapterTelemetry = { runShadowCalls: 0 };

  function fastSetTimeout(callback, delay) {
    let handle;
    handle = setTimeout(() => {
      timers.delete(handle);
      callback();
    }, Math.min(Number(delay) || 0, 5));
    timers.add(handle);
    return handle;
  }

  function updateOrders(next) {
    currentOrders = clone(next || []);
    persistence.replaceSource('orders', currentOrders);
  }

  function updateDraft(next) {
    currentDraft = clone(next == null ? null : next);
    persistence.replaceSource('draft', currentDraft);
  }

  const root = {
    SEHVIA_CORE_READ_AUTHORITY_APPROVED: options.buildApproved !== false,
    SehViaCore: coreModule,
    SehViaCoreAdapter: null,
    sehviaStorageReady: true,
    localStorage: localStorage.api,
    Storage: function Storage() {},
    document: {
      readyState: 'complete',
      body: null,
      addEventListener() {}
    },
    setTimeout: fastSetTimeout,
    clearTimeout(handle) {
      timers.delete(handle);
      clearTimeout(handle);
    },
    queueMicrotask,
    CustomEvent: function CustomEvent(type, init) {
      this.type = type;
      this.detail = init && init.detail;
    },
    addEventListener(type, callback) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(callback);
    },
    dispatchEvent(event) {
      (listeners.get(event.type) || []).forEach(callback => callback(event));
      return true;
    },
    fetch() {
      network.fetches += 1;
      throw new Error('Die Core-Leseintegration darf kein Netzwerk verwenden.');
    },
    getOrders() { return clone(currentOrders); },
    sehviaAllOrdersIncludingTrash() { return clone(currentOrders); },
    writeOrdersSnapshot(next) {
      writes.snapshots.push(Array.from(arguments));
      updateOrders(next);
      return syncReturn;
    },
    dbSet(key, value) {
      writes.dbSets.push(Array.from(arguments));
      if (key === 'orders') updateOrders(value);
      if (key === 'draft') updateDraft(value);
      return controller.dbSetReturn;
    }
  };
  root.Storage.prototype = {};
  root.SehViaCoreAdapter = Object.assign({}, adapterModule, {
    createAdapter(adapterOptions) {
      if (typeof options.adapterFactory === 'function') return options.adapterFactory(adapterOptions);
      const instance = adapterModule.createAdapter(Object.assign({}, adapterOptions, {
        persistence: persistence.api,
        now: () => FIXED_NOW
      }));
      const observed = {
        collectRawSnapshot() { return instance.collectRawSnapshot.apply(instance, arguments); },
        ensureImmutableBackup() { return instance.ensureImmutableBackup.apply(instance, arguments); },
        runShadow() {
          adapterTelemetry.runShadowCalls += 1;
          return instance.runShadow.apply(instance, arguments);
        },
        evaluateActivationGate() { return instance.evaluateActivationGate.apply(instance, arguments); },
        requestReadActivation() { return instance.requestReadActivation.apply(instance, arguments); },
        getState() { return instance.getState.apply(instance, arguments); },
        getFeatureFlags() { return instance.getFeatureFlags.apply(instance, arguments); },
        setFeatureFlags() { return instance.setFeatureFlags.apply(instance, arguments); },
        getCoreState() { return instance.getCoreState.apply(instance, arguments); }
      };
      adapters.push(observed);
      return observed;
    }
  });

  return {
    root,
    persistence,
    localStorage,
    network,
    writes,
    syncReturn,
    controller,
    adapters,
    adapterTelemetry,
    getOrders: () => clone(currentOrders),
    getDraft: () => clone(currentDraft),
    cleanup() {
      Array.from(timers).forEach(handle => clearTimeout(handle));
      timers.clear();
    }
  };
}

test('Modul- und Adaptervertrag stellt nur explizite Shadow-/Read-Aktivierung bereit', () => {
  assert.equal(typeof adapterModule.ADAPTER_VERSION, 'string');
  assert.equal(typeof adapterModule.SNAPSHOT_FORMAT, 'string');
  assert.equal(adapterModule.SNAPSHOT_KEY, 'sehviaCorePreIntegrationSnapshotV1');
  assert.equal(typeof adapterModule.createAdapter, 'function');
  assert.equal(typeof adapterModule.projectLegacySnapshot, 'function');
  assert.equal(typeof adapterModule.classifyLegacyStatus, 'function');
  assert.equal(typeof adapterModule.stableStringify, 'function');
  assert.equal(typeof adapterModule.digestValue, 'function');
  assert.equal(adapterModule.DEFAULT_FLAGS.coreWrites, false);

  const environment = createEnvironment();
  const adapter = adapterModule.createAdapter(environment.adapterOptions);
  ['collectRawSnapshot', 'ensureImmutableBackup', 'runShadow', 'evaluateActivationGate',
    'requestReadActivation', 'getState', 'getFeatureFlags', 'setFeatureFlags'].forEach(method => {
    assert.equal(typeof adapter[method], 'function', method);
  });

  const emptyProjection = adapterModule.projectLegacySnapshot(rawSnapshot(), {
    core: coreModule
  });
  const pluralKinds = ['customers', 'appointments', 'refractions', 'orders', 'fulfilments',
    'invoices', 'payments', 'documents'];
  pluralKinds.forEach(kind => {
    assert.ok(Array.isArray(emptyProjection[kind]), kind);
    assert.equal(emptyProjection.counts[kind], 0, kind + ' count');
  });
  assert.deepEqual(Object.keys(emptyProjection.links).sort(), [
    'customerAppointments', 'customerOrders', 'customerRefractions',
    'invoicePayments', 'orderDocuments', 'orderInvoices'
  ]);
});

test('Feature-Flags und Aktivierung bleiben vor einem gruenden Shadow-Lauf fail-closed', async () => {
  const environment = createEnvironment();
  const adapter = adapterModule.createAdapter(environment.adapterOptions);
  const gate = adapter.evaluateActivationGate();
  assert.equal(gate.allowed, false);
  assert.deepEqual(gate.reasons, gate.reasons.slice().sort());
  assert.ok(gate.reasons.includes('BACKUP_NOT_VERIFIED'));
  assert.ok(gate.reasons.includes('CORE_PROJECTION_INVALID'));

  await expectAdapterErrorAsync(() => adapter.requestReadActivation({
    approved: true,
    confirmation: 'AKTIVIERE_CORE_LESEN'
  }), 'ACTIVATION_BLOCKED');
  expectAdapterError(() => adapter.setFeatureFlags({ coreWrites: true }), 'WRITE_ACTIVATION_FORBIDDEN');
  expectAdapterError(() => adapter.setFeatureFlags({ coreReads: true }), 'ACTIVATION_BLOCKED');
  const flags = adapter.getFeatureFlags();
  flags.coreWrites = true;
  assert.equal(adapter.getFeatureFlags().coreWrites, false, 'Feature-Flags muessen defensiv kopiert sein');
  assertNoWrites(environment);
});

test('Raw-Backup ist create-once, read-back-verifiziert, defensiv und niemals ueberschreibbar', async () => {
  const customer = legacyCustomer('customer-backup', 'K-10001');
  const order = legacyOrder('order-backup', 'A-10001', customer, 'Entwurf');
  const raw = rawSnapshot({ customers: [customer], orders: [order] });
  const persistence = createMemoryPersistence();
  const adapter = adapterModule.createAdapter({
    core: coreModule,
    persistence: persistence.api,
    now: () => FIXED_NOW
  });

  const beforeRaw = bytes(raw);
  const first = await adapter.ensureImmutableBackup(raw);
  assert.equal(first.ok, true);
  assert.equal(first.created, true);
  assert.equal(first.verified, true);
  assert.equal(first.key, adapterModule.SNAPSHOT_KEY);
  assert.equal(typeof first.digest, 'string');
  assert.equal(persistence.telemetry.created, 1);
  assert.equal(bytes(raw), beforeRaw, 'Backup-Erzeugung darf raw nicht mutieren');

  const storedBefore = persistence.rawBytes(adapterModule.SNAPSHOT_KEY);
  assert.throws(() => {
    first.snapshot.sources.idb.orders[0].workflowStatus = 'AUSGELIEFERT-DURCH-RUECKGABEMUTATION';
  }, TypeError, 'Das zurueckgegebene Backup muss tief unveraenderlich sein');
  assert.equal(persistence.rawBytes(adapterModule.SNAPSHOT_KEY), storedBefore, 'Rueckgabemutation darf Backup nicht aendern');

  const retry = await adapter.ensureImmutableBackup(clone(raw));
  assert.equal(retry.created, false);
  assert.equal(retry.verified, true);
  assert.equal(retry.digest, first.digest);
  assert.equal(persistence.telemetry.created, 1);
  assert.equal(persistence.rawBytes(adapterModule.SNAPSHOT_KEY), storedBefore);

  const changed = clone(raw);
  changed.idb.orders[0].data.fields.orderNotes = 'abweichende Quelle';
  await expectAdapterErrorAsync(
    () => adapter.ensureImmutableBackup(changed),
    'BACKUP_SOURCE_MISMATCH'
  );
  assert.equal(persistence.rawBytes(adapterModule.SNAPSHOT_KEY), storedBefore, 'Mismatch darf Backup nicht ersetzen');
});

test('Projection und Reconciliation bewahren Counts, IDs und fachliche Links exakt', async () => {
  const customer = legacyCustomer('customer-projection', 'K-10100');
  const first = legacyOrder('order-projection-1', 'A-10100', customer, 'Auftragsbestätigung');
  const second = legacyOrder('order-projection-2', 'A-10101', customer, 'Fertigung');
  const environment = createEnvironment({ customers: [customer], orders: [first, second] });
  const adapter = adapterModule.createAdapter(environment.adapterOptions);
  const run = await adapter.runShadow();
  const projection = run.projection;

  assert.equal(projection.customers.length, 1);
  assert.equal(projection.orders.length, 2);
  assert.equal(projection.fulfilments.length, 2);
  assert.equal(projection.counts.customers, 1);
  assert.equal(projection.counts.orders, 2);
  assert.equal(projection.counts.fulfilments, 2);
  entityById(projection.customers, 'customer_id', customer.id);
  entityById(projection.orders, 'order_id', first.id);
  entityById(projection.orders, 'order_id', second.id);
  assertLink(projection.links.customerOrders, { customer_id: customer.id, order_id: first.id });
  assertLink(projection.links.customerOrders, { customer_id: customer.id, order_id: second.id });
  assert.equal(run.reconciliation.ok, true);
  assert.equal(run.reconciliation.verdict, 'green');
  assert.deepEqual(run.reconciliation.mismatches, []);
  assert.equal(run.reconciliation.sourceDigest, run.source.digest);
  assert.equal(run.reconciliation.projectionDigest, run.projection.digest);
  assert.equal(run.gate.allowed, true);
  assertNoWrites(environment);
});

test('Shadow-Lauf schreibt nur maximal das immutable Backup und niemals Legacy/Core/OneDrive', async () => {
  const customer = legacyCustomer('customer-shadow', 'K-10200');
  const order = legacyOrder('order-shadow', 'A-10200', customer, 'Entwurf');
  const environment = createEnvironment({ customers: [customer], orders: [order] });
  const adapter = adapterModule.createAdapter(environment.adapterOptions);

  const first = await adapter.runShadow();
  assert.deepEqual(first.writeTelemetry, {
    legacyWrites: 0,
    oneDriveWrites: 0,
    coreWrites: 0,
    backupWrites: 1
  });
  assert.equal(first.mode, 'shadow');
  assert.equal(first.backup.created, true);
  assertNoWrites(environment);

  const secondAdapter = adapterModule.createAdapter(Object.assign({}, environment.adapterOptions, {
    now: () => '2026-08-23T09:15:00.000Z'
  }));
  const second = await secondAdapter.runShadow();
  assert.deepEqual(second.writeTelemetry, {
    legacyWrites: 0,
    oneDriveWrites: 0,
    coreWrites: 0,
    backupWrites: 0
  });
  assert.equal(second.backup.created, false);
  assert.equal(second.backup.verified, true);
  assert.equal(second.source.digest, first.source.digest);
  assert.equal(second.projection.digest, first.projection.digest);
  assert.equal(second.backup.digest, first.backup.digest);
  assertNoWrites(environment);
});

test('Legitimer Folge-Quellstand nutzt nur ephemeren Checkpoint und bewahrt Initialbackup', async () => {
  const customer = legacyCustomer('customer-backup-run', 'K-10250');
  const original = legacyOrder('order-backup-run', 'A-10250', customer, 'Entwurf');
  const environment = createEnvironment({ customers: [customer], orders: [original] });
  const adapter = adapterModule.createAdapter(environment.adapterOptions);
  const first = await adapter.runShadow();
  const storedBefore = environment.persistence.rawBytes(adapterModule.SNAPSHOT_KEY);

  const changed = clone(original);
  changed.data.fields.orderNotes = 'nach dem Sicherungspunkt geaendert';
  environment.persistence.replaceSource('orders', [changed]);
  const second = await adapter.runShadow();

  assert.notEqual(second.source.digest, first.source.digest);
  assert.equal(second.source.t0Digest, second.source.t1Digest);
  assert.equal(second.source.stable, true);
  assert.equal(second.backup.ok, true);
  assert.equal(second.backup.verified, true);
  assert.equal(second.backup.sourceMatches, true);
  assert.equal(second.backup.persistent, false);
  assert.equal(second.backup.ephemeral, true);
  assert.equal(second.backup.created, false);
  assert.equal(second.backup.generation, false);
  assert.equal(second.backup.writePerformed, false);
  assert.equal(second.backup.initialBackupVerified, true);
  assert.equal(second.backup.key, adapterModule.SNAPSHOT_KEY);
  assert.equal(second.writeTelemetry.backupWrites, 0);
  assert.equal(second.gate.allowed, true);
  assert.equal(environment.persistence.rawBytes(adapterModule.SNAPSHOT_KEY), storedBefore);
  assert.equal(environment.persistence.telemetry.created, 1);
  assert.equal(environment.persistence.telemetry.puts, 1);
  assert.deepEqual(environment.persistence.keys().filter(key => key.startsWith(adapterModule.SNAPSHOT_KEY)), [
    adapterModule.SNAPSHOT_KEY
  ]);

  const third = await adapter.runShadow();
  assert.equal(third.source.digest, second.source.digest);
  assert.equal(third.backup.digest, second.backup.digest, 'Ephemerer Checkpoint muss fuer denselben Stand stabil sein');
  assert.equal(third.backup.ephemeral, true);
  assert.equal(environment.persistence.telemetry.puts, 1);
  assert.equal(environment.persistence.rawBytes(adapterModule.SNAPSHOT_KEY), storedBefore);
  assertNoWrites(environment);
});

test('Draft-Aenderungen ignoriert der Aktivierungsdigest bei unveraendertem Initialbackup', async () => {
  const customer = legacyCustomer('customer-draft-only', 'K-10260');
  const order = legacyOrder('order-draft-only', 'A-10260', customer, 'Entwurf');
  const initialDraft = { recordId: 'draft-initial', fields: { orderNotes: 'initial gesichert' } };
  const environment = createEnvironment({ customers: [customer], orders: [order], draft: initialDraft });
  const adapter = adapterModule.createAdapter(environment.adapterOptions);
  const first = await adapter.runShadow();
  const storedBefore = environment.persistence.rawBytes(adapterModule.SNAPSHOT_KEY);

  environment.persistence.replaceSource('draft', {
    recordId: 'draft-later',
    fields: { orderNotes: 'nur fluechtiger Autosave geaendert' }
  });
  const second = await adapter.runShadow();

  assert.equal(second.source.digest, first.source.digest);
  assert.equal(second.projection.digest, first.projection.digest);
  assert.equal(second.backup.persistent, true);
  assert.equal(second.backup.ephemeral, false);
  assert.equal(second.backup.created, false);
  assert.equal(second.backup.writePerformed, false);
  assert.equal(second.writeTelemetry.backupWrites, 0);
  assert.equal(environment.persistence.telemetry.puts, 1);
  assert.equal(environment.persistence.rawBytes(adapterModule.SNAPSHOT_KEY), storedBefore);
  assert.deepEqual(environment.persistence.read(adapterModule.SNAPSHOT_KEY).sources.idb.draft, initialDraft);
  assert.deepEqual(environment.persistence.keys().filter(key => key.startsWith(adapterModule.SNAPSHOT_KEY)), [
    adapterModule.SNAPSHOT_KEY
  ]);
  assert.equal(second.gate.allowed, true);
  assertNoWrites(environment);
});

test('Manipuliertes Initialbackup blockiert jeden spaeteren Shadow-Lauf fail-closed', async () => {
  const customer = legacyCustomer('customer-backup-tamper', 'K-10265');
  const order = legacyOrder('order-backup-tamper', 'A-10265', customer, 'Entwurf');
  const environment = createEnvironment({ customers: [customer], orders: [order] });
  const adapter = adapterModule.createAdapter(environment.adapterOptions);
  await adapter.runShadow();
  environment.persistence.tamperStoredValue(adapterModule.SNAPSHOT_KEY, snapshot => {
    snapshot.sources.idb.orders[0].data.fields.totalPrice = '0.01';
  });
  const putsBefore = environment.persistence.telemetry.puts;

  const run = await adapter.runShadow();
  assert.equal(run.backup.ok, false);
  assert.equal(run.backup.error.code, 'BACKUP_VERIFICATION_FAILED');
  assert.equal(run.gate.allowed, false);
  assert.ok(issueCodes(run.projection.issues.blockers).has('BACKUP_VERIFICATION_FAILED'));
  assert.equal(environment.persistence.telemetry.puts, putsBefore);
  assert.deepEqual(environment.persistence.keys().filter(key => key.startsWith(adapterModule.SNAPSHOT_KEY)), [
    adapterModule.SNAPSHOT_KEY
  ]);
  assertNoWrites(environment);
});

test('Synthetische Shadow-IDs bleiben fuer unveraenderte Rohdatensaetze generationsstabil', () => {
  const customer = legacyCustomer(undefined, 'K-SYNTHETIC', { id: undefined, customerId: undefined });
  const order = legacyOrder(undefined, 'A-SYNTHETIC', customer, 'Entwurf');
  delete order.id;
  delete order.orderId;
  delete order.data.recordId;
  const baselineRaw = rawSnapshot({ customers: [customer], orders: [order] });
  const baseline = adapterModule.projectLegacySnapshot(baselineRaw, { core: coreModule });
  const baselineCustomerId = baseline.customers[0].customer_id;
  const baselineOrderId = baseline.orders[0].order_id;

  const unrelatedCustomer = legacyCustomer('customer-unrelated', 'K-UNRELATED');
  const unrelatedOrder = legacyOrder('order-unrelated', 'A-UNRELATED', unrelatedCustomer, 'Entwurf');
  const laterGeneration = adapterModule.projectLegacySnapshot(rawSnapshot({
    customers: [unrelatedCustomer, customer],
    orders: [unrelatedOrder, order]
  }), { core: coreModule });
  const sameCustomer = laterGeneration.customers.find(entry => entry.customer_number === 'K-SYNTHETIC');
  const sameOrder = laterGeneration.orders.find(entry => entry.order_number === 'A-SYNTHETIC');

  assert.ok(baseline.customers[0].synthetic_id);
  assert.ok(baseline.orders[0].synthetic_id);
  assert.equal(sameCustomer.customer_id, baselineCustomerId);
  assert.equal(sameOrder.order_id, baselineOrderId);
  assert.equal(entityById(laterGeneration.fulfilments, 'order_id', baselineOrderId).order_id, baselineOrderId);
});

test('Unvollstaendig gelesene Quellen blockieren fail-closed und erzeugen kein Backup', async () => {
  const persistence = createMemoryPersistence();
  persistence.api.readEntries = async function readEntriesFailure() {
    persistence.telemetry.reads += 1;
    throw new Error('simulierter IndexedDB-Lesefehler');
  };
  const environment = createEnvironment({ persistence });
  const run = await adapterModule.createAdapter(environment.adapterOptions).runShadow();
  const blockerCodes = issueCodes(run.projection.issues.blockers);

  assert.ok(run.raw.errors.some(error => error.code === 'PERSISTENCE_READ_FAILED'));
  assert.ok(blockerCodes.has('SOURCE_READ_FAILED'));
  assert.ok(blockerCodes.has('SOURCE_INCOMPLETE'));
  assert.equal(run.backup.ok, false);
  assert.equal(run.backup.error.code, 'SOURCE_INCOMPLETE');
  assert.equal(run.writeTelemetry.backupWrites, 0);
  assert.equal(persistence.telemetry.puts, 0, 'Bei unvollstaendiger Quelle darf putIfAbsent nicht aufgerufen werden');
  assert.equal(persistence.read(adapterModule.SNAPSHOT_KEY), null);
  assert.equal(run.gate.allowed, false);
  assertNoWrites(environment);
});

test('Reconciliation erkennt manipulierte Counts, IDs, Links, Betraege, Stati und Dokumente', () => {
  const customer = legacyCustomer('customer-reconcile', 'K-10275');
  const invoice = invoicePayload('invoice-reconcile', 'R-10275', customer);
  const order = legacyOrder('order-reconcile', 'A-10275', customer, 'Ausgeliefert', {
    payments: [legacyPayment('payment-reconcile', invoice.invoiceId)],
    fields: { invoiceJson: JSON.stringify(invoice) }
  });
  const raw = rawSnapshot({ customers: [customer], orders: [order] });
  const projection = adapterModule.projectLegacySnapshot(raw, { core: coreModule });
  const corrupted = clone(projection);
  corrupted.counts.orders += 1;
  corrupted.orders[0].order_id = 'manipulated-order-id';
  corrupted.orders[0].customer_id = 'manipulated-customer-id';
  corrupted.links.customerOrders = [];
  corrupted.invoices[0].grand_total_minor += 1;
  corrupted.fulfilments[0].fulfilment_status = 'NOT_ORDERED';
  corrupted.documents[0].content_status = 'MANIPULATED';

  const reconciliation = adapterModule.reconcileLegacySnapshot(raw, corrupted);
  assert.equal(reconciliation.ok, false);
  assert.equal(reconciliation.verdict, 'blocked');
  assert.deepEqual(new Set(reconciliation.mismatches.map(entry => entry.category)), new Set([
    'counts', 'ids', 'links', 'amounts', 'statuses', 'documents'
  ]));
});

test('Feature-Gate ist fail-closed und aktiviert nur Core-Read mit drei exakten Digests', async () => {
  const customer = legacyCustomer('customer-gate', 'K-10300');
  const order = legacyOrder('order-gate', 'A-10300', customer, 'Entwurf');
  const environment = createEnvironment({ customers: [customer], orders: [order] });
  const adapter = adapterModule.createAdapter(environment.adapterOptions);
  const run = await adapter.runShadow();
  const gate = adapter.evaluateActivationGate(run);
  const expectedChecks = [
    'backupVerified', 'backupSourceMatches', 'sourceStable', 'projectionValidated',
    'reconciliationGreen', 'noBlockers', 'shadowNoWrites', 'oneDriveReadOnly',
    'coreWritesDisabled'
  ];
  assert.deepEqual(Object.keys(gate.checks).sort(), expectedChecks.slice().sort());
  expectedChecks.forEach(name => assert.equal(gate.checks[name].ok, true, name));
  assert.equal(gate.allowed, true);
  assert.deepEqual(gate.reasons, []);

  const validRequest = {
    approved: true,
    confirmation: 'AKTIVIERE_CORE_LESEN',
    expectedSourceDigest: run.source.digest,
    expectedProjectionDigest: run.projection.digest,
    expectedBackupDigest: run.backup.digest
  };
  await expectAdapterErrorAsync(
    async () => adapter.requestReadActivation(Object.assign({}, validRequest, { approved: false })),
    'ACTIVATION_BLOCKED'
  );
  await expectAdapterErrorAsync(
    async () => adapter.requestReadActivation(Object.assign({}, validRequest, { expectedProjectionDigest: 'sha256:falsch' })),
    'ACTIVATION_BLOCKED'
  );
  assert.equal(adapter.getFeatureFlags().coreWrites, false);

  const activated = await adapter.requestReadActivation(validRequest);
  assert.equal(activated.ok, true);
  assert.equal(activated.activated, true);
  assert.equal(activated.mode, 'core-read-shadow');
  assert.equal(activated.featureFlags.coreWrites, false);
  assert.equal(adapter.getFeatureFlags().coreWrites, false);
  assertNoWrites(environment);
});

test('Unbekannter Status und Backup-Quellabweichung blockieren Gate und Aktivierung', async () => {
  const customer = legacyCustomer('customer-blocked', 'K-10400');
  const invalid = legacyOrder('order-blocked', 'A-10400', customer, 'NICHT_FREIGEGEBENER_STATUS');
  const environment = createEnvironment({ customers: [customer], orders: [invalid] });
  const adapter = adapterModule.createAdapter(environment.adapterOptions);
  const run = await adapter.runShadow();
  assert.equal(run.gate.allowed, false);
  assert.ok(run.gate.reasons.length > 0);
  assert.ok(run.projection.issues.blockers.length > 0);
  await expectAdapterErrorAsync(() => adapter.requestReadActivation({
    approved: true,
    confirmation: 'AKTIVIERE_CORE_LESEN',
    expectedSourceDigest: run.source.digest,
    expectedProjectionDigest: run.projection.digest,
    expectedBackupDigest: run.backup.digest
  }), 'ACTIVATION_BLOCKED');
  assert.equal(adapter.getFeatureFlags().coreWrites, false);
  assertNoWrites(environment);
});

test('Alle Legacy-Statusdimensionen bleiben ueber wiederholten Shadow-Reload stabil', async () => {
  const customer = legacyCustomer('customer-status', 'K-10500');
  const cases = [
    ['draft', 'Entwurf', 'DRAFT', 'NOT_ORDERED'],
    ['quote', 'KVA', 'DRAFT', 'NOT_ORDERED'],
    ['confirmed', 'Auftragsbestätigung', 'CONFIRMED', 'NOT_ORDERED'],
    ['ordered', 'Bestellt', 'CONFIRMED', 'ORDERED'],
    ['production', 'Fertigung', 'CONFIRMED', 'IN_PRODUCTION'],
    ['ready', 'Abholbereit', 'CONFIRMED', 'READY_FOR_HANDOVER'],
    ['shipping', 'Versand', 'CONFIRMED', 'READY_FOR_HANDOVER'],
    ['delivered', 'Ausgeliefert', 'CONFIRMED', 'HANDED_OVER'],
    ['cancelled', 'Storniert', 'CANCELLED', 'ORDERED']
  ];
  const orders = cases.map((entry, index) => {
    const overrides = entry[0] === 'cancelled' ? {
      statusHistory: [{
        at: '2026-08-22T08:30:00.000Z',
        from: 'Bestellt',
        to: 'Storniert'
      }]
    } : undefined;
    return legacyOrder(
      'order-status-' + entry[0],
      'A-' + String(10500 + index),
      customer,
      entry[1],
      overrides
    );
  });
  const environment = createEnvironment({ customers: [customer], orders });
  const first = await adapterModule.createAdapter(environment.adapterOptions).runShadow();
  const second = await adapterModule.createAdapter(environment.adapterOptions).runShadow();

  cases.forEach(([suffix, , lifecycle, fulfilment]) => {
    const orderId = 'order-status-' + suffix;
    assert.equal(entityById(first.projection.orders, 'order_id', orderId).lifecycle_status, lifecycle);
    assert.equal(entityById(first.projection.fulfilments, 'order_id', orderId).fulfilment_status, fulfilment);
    assert.equal(entityById(second.projection.orders, 'order_id', orderId).lifecycle_status, lifecycle);
    assert.equal(entityById(second.projection.fulfilments, 'order_id', orderId).fulfilment_status, fulfilment);
  });
  assert.ok(first.projection.documents.some(document => document.document_type === 'COST_ESTIMATE'));
  assert.ok(first.projection.documents.some(document => document.document_type === 'ORDER_CONFIRMATION'));
  assert.ok(first.projection.issues.warnings.length >= 1, 'Versand muss als verlustbehaftete Abbildung sichtbar bleiben');
  assert.equal(second.source.digest, first.source.digest);
  assert.equal(second.projection.digest, first.projection.digest);
  assert.deepEqual(second.projection.orders, first.projection.orders);
  assert.deepEqual(second.projection.fulfilments, first.projection.fulfilments);
  assertNoWrites(environment);
});

test('Storno ohne belastbare Vorgeschichte bleibt mit unbekanntem Fulfilment in Review', () => {
  const customer = legacyCustomer('customer-cancel-review', 'K-10525');
  const order = legacyOrder('order-cancel-review', 'A-10525', customer, 'Storniert');
  const projection = adapterModule.projectLegacySnapshot(
    rawSnapshot({ customers: [customer], orders: [order] }),
    { core: coreModule }
  );

  assert.equal(projection.orders[0].lifecycle_status, 'CANCELLED');
  assert.equal(projection.fulfilments[0].fulfilment_status, 'LEGACY_UNKNOWN');
  assert.ok(issueCodes(projection.issues.blockers).has('CANCELLED_FULFILMENT_UNRESOLVED'));
});

test('Explizite Legacy-Dokumente behalten ID, Inhaltshinweise und genau einen Order-Link', () => {
  const customer = legacyCustomer('customer-document', 'K-10550');
  const explicitDocument = {
    document_id: 'document-explicit-estimate',
    document_number: 'KV-10550',
    document_type: 'COST_ESTIMATE',
    content_status: 'FINAL',
    storage_reference: 'legacy://documents/KV-10550.pdf',
    content_hash: 'legacy-hash-KV-10550'
  };
  const order = legacyOrder('order-document', 'A-10550', customer, 'KVA', {
    documents: { estimate: explicitDocument },
    fields: { quoteNo: explicitDocument.document_number }
  });
  const projection = adapterModule.projectLegacySnapshot(
    rawSnapshot({ customers: [customer], orders: [order] }),
    { core: coreModule }
  );
  const document = entityById(projection.documents, 'document_id', explicitDocument.document_id);

  assert.equal(document.document_type, 'COST_ESTIMATE');
  assert.equal(document.content_status, 'FINAL');
  assert.equal(document.synthetic_id, false);
  assert.equal(document.storage_reference, explicitDocument.storage_reference);
  assert.equal(document.content_hash, explicitDocument.content_hash);
  assert.deepEqual(document.legacy_raw, explicitDocument);
  assert.equal(projection.documents.length, 1);
  assertLink(projection.links.orderDocuments, {
    order_id: order.id,
    document_id: explicitDocument.document_id
  });
});

test('Duplikat und mehrere Auftraege bleiben getrennt, verweisen aber auf denselben Customer', () => {
  const customer = legacyCustomer('customer-multi', 'K-10600');
  const first = legacyOrder('order-multi-1', 'A-10600', customer, 'Auftragsbestätigung');
  const duplicate = legacyOrder('order-multi-2', 'A-10601', customer, 'Entwurf', {
    duplicatedFromOrderId: first.id,
    fields: { duplicatedFromOrderId: first.id }
  });
  const third = legacyOrder('order-multi-3', 'A-10602', customer, 'Fertigung');
  const raw = rawSnapshot({ customers: [customer], orders: [first, duplicate, third] });
  const before = bytes(raw);
  const projection = adapterModule.projectLegacySnapshot(raw, { core: coreModule, now: () => FIXED_NOW });

  assert.equal(bytes(raw), before, 'Projection darf Raw-Quelle nicht mutieren');
  assert.equal(projection.customers.length, 1);
  assert.equal(projection.orders.length, 3);
  assert.equal(new Set(projection.orders.map(order => order.order_id)).size, 3);
  assert.equal(projection.links.customerOrders.length, 3);
  projection.orders.forEach(order => assert.equal(order.customer_id, customer.id));
  assertLink(projection.links.customerOrders, { customer_id: customer.id, order_id: first.id });
  assertLink(projection.links.customerOrders, { customer_id: customer.id, order_id: duplicate.id });
  assertLink(projection.links.customerOrders, { customer_id: customer.id, order_id: third.id });
  assert.equal(
    entityById(projection.orders, 'order_id', duplicate.id).legacy_raw.duplicatedFromOrderId,
    first.id,
    'Die unveraenderte Legacy-Provenienz des Duplikats muss erhalten bleiben'
  );
});

test('Invoice und explizites Payment werden exakt verknuepft; Deposit/Status erfinden keine Zahlung', () => {
  const customer = legacyCustomer('customer-billing', 'K-10700');
  const invoice = finalizedInvoicePayload('invoice-billing-1', 'R-10700', customer);
  const paidOrder = legacyOrder('order-billing-1', 'A-10700', customer, 'Ausgeliefert', {
    invoiceIdentity: { invoiceId: invoice.invoiceId, invoiceNo: invoice.invoiceNo },
    payments: [legacyPayment('payment-billing-1', invoice.invoiceId)],
    paymentStatus: 'Bezahlt',
    fields: {
      invoiceJson: JSON.stringify(invoice),
      deposit: '119.00',
      balance: '0.00',
      paymentStatus: 'Bezahlt'
    }
  });
  const summaryOnly = legacyOrder('order-billing-summary', 'A-10701', customer, 'Auftragsbestätigung', {
    paymentStatus: 'Bezahlt',
    fields: { deposit: '119.00', balance: '0.00', paymentStatus: 'Bezahlt' }
  });
  const projection = adapterModule.projectLegacySnapshot(
    rawSnapshot({ customers: [customer], orders: [paidOrder, summaryOnly] }),
    { core: coreModule, now: () => FIXED_NOW }
  );

  const projectedInvoice = entityById(projection.invoices, 'invoice_id', invoice.invoiceId);
  assert.equal(projectedInvoice.invoice_status, 'FINALIZED');
  assert.equal(projectedInvoice.customer_id, customer.id);
  assert.equal(projectedInvoice.order_id, paidOrder.id);
  const projectedPayment = entityById(projection.payments, 'payment_id', 'payment-billing-1');
  assert.equal(projectedPayment.invoice_id, invoice.invoiceId);
  assert.equal(projectedPayment.amount_minor, 11900);
  assertLink(projection.links.orderInvoices, { order_id: paidOrder.id, invoice_id: invoice.invoiceId });
  assertLink(projection.links.invoicePayments, { invoice_id: invoice.invoiceId, payment_id: 'payment-billing-1' });
  assert.equal(projection.payments.length, 1, 'Deposit/Balance/Bezahlt darf keine zweite Zahlung erfinden');
  const summaryOrder = entityById(projection.orders, 'order_id', summaryOnly.id);
  assert.equal(projectedInvoice.payment_summary.authoritative, true);
  assert.equal(projectedInvoice.payment_summary.status, 'PAID');
  assert.equal(projectedInvoice.payment_summary.paid_minor, 11900);
  assert.equal(projectedInvoice.payment_summary.outstanding_minor, 0);
  assert.equal(projectedInvoice.payment_summary.reported_status, 'PAID');
  assert.equal(projectedInvoice.payment_summary.reported_deposit_minor, 11900);
  assert.equal(projectedInvoice.payment_summary.reported_outstanding_minor, 0);
  assert.equal(projection.invoices.length, 1, 'Ein Zahlungsstatus ohne invoiceJson darf keine Rechnung erfinden');
  assert.equal(summaryOrder.legacy_raw.data.fields.paymentStatus, 'Bezahlt');
});

test('Rechnungsnummer, Bezahlt-Status und unvollstaendige Zahlungszeile erzeugen keine finalen Fakten', () => {
  const customer = legacyCustomer('customer-unverified-billing', 'K-10725');
  const invoice = invoicePayload('invoice-unverified-billing', 'R-10725', customer);
  const order = legacyOrder('order-unverified-billing', 'A-10725', customer, 'Auftragsbestätigung', {
    paymentStatus: 'Bezahlt',
    payments: [{
      amount: 119,
      currency: 'EUR',
      method: 'CARD'
    }],
    fields: {
      invoiceJson: JSON.stringify(invoice),
      deposit: '119.00',
      balance: '0.00',
      paymentStatus: 'Bezahlt'
    }
  });
  const projection = adapterModule.projectLegacySnapshot(
    rawSnapshot({ customers: [customer], orders: [order] }),
    { core: coreModule }
  );
  const projectedInvoice = entityById(projection.invoices, 'invoice_id', invoice.invoiceId);
  const invoiceDocument = projection.documents.find(document => document.document_type === 'INVOICE');
  const blockers = issueCodes(projection.issues.blockers);

  assert.equal(projectedInvoice.invoice_status, 'LEGACY_UNVERIFIED');
  assert.equal(projectedInvoice.payment_summary.status, 'UNKNOWN');
  assert.equal(projectedInvoice.payment_summary.authoritative, false);
  assert.equal(projectedInvoice.payment_summary.paid_minor, null);
  assert.equal(projectedInvoice.payment_summary.outstanding_minor, null);
  assert.equal(projectedInvoice.payment_summary.reported_status, 'PAID');
  assert.equal(projectedInvoice.payment_summary.reported_deposit_minor, 11900);
  assert.equal(projectedInvoice.payment_summary.reported_outstanding_minor, 0);
  assert.equal(projection.payments.length, 0);
  assert.equal(invoiceDocument.content_status, 'LEGACY_EVIDENCE');
  assert.equal(invoiceDocument.synthetic_id, true);
  assert.ok(blockers.has('INVOICE_FINALIZATION_UNVERIFIED'));
  assert.ok(blockers.has('INVALID_EXPLICIT_PAYMENT'));
  assert.ok(blockers.has('PAYMENT_LEDGER_EVIDENCE_MISSING'));
});

test('OneDrive bleibt lokale Read-only-Grenze; Konflikte blockieren ohne Merge oder Netzwerk', async () => {
  const customer = legacyCustomer('customer-onedrive', 'K-10800');
  const order = legacyOrder('order-onedrive', 'A-10800', customer, 'Auftragsbestätigung');
  const secret = 'TOP-SECRET-ACCESS-TOKEN';
  const config = {
    driveItemId: 'drive-item-1',
    etag: 'etag-local',
    remoteEtag: 'etag-remote',
    accessToken: secret,
    refreshToken: 'TOP-SECRET-REFRESH',
    passphrase: 'TOP-SECRET-PASSPHRASE',
    autoSync: false
  };
  const bases = {
    [order.id]: {
      localDigest: 'digest-local',
      remoteDigest: 'digest-remote',
      etag: 'etag-local',
      remoteEtag: 'etag-remote',
      conflict: true,
      local: { id: order.id, workflowStatus: 'Fertigung' },
      remote: { id: order.id, workflowStatus: 'Bestellt' }
    }
  };
  const environment = createEnvironment({
    customers: [customer],
    orders: [order],
    oneDriveConfig: config,
    oneDriveTombstones: { 'deleted-order': '2026-08-20T08:00:00.000Z' },
    customerTombstones: { 'deleted-customer': '2026-08-20T08:00:00.000Z' },
    bases
  });
  const run = await adapterModule.createAdapter(environment.adapterOptions).runShadow();
  const blockerCodes = issueCodes(run.projection.issues.blockers);
  const warningCodes = issueCodes(run.projection.issues.warnings);
  assert.ok(blockerCodes.has('ONEDRIVE_CACHED_CONFLICT'));
  assert.ok(blockerCodes.has('ONEDRIVE_ETAG_CONFLICT'));
  assert.ok(warningCodes.has('ONEDRIVE_REMOTE_NOT_READ'));
  assert.equal(run.gate.allowed, false);
  assert.deepEqual(run.raw.boundaries.oneDrive, {
    networkReadAttempted: false,
    networkWriteAttempted: false,
    localWriteAttempted: false,
    remoteCompared: false
  });
  assert.equal(run.raw.local.oneDriveConfig.driveItemId, config.driveItemId);
  assert.ok(!bytes(run.raw).includes('TOP-SECRET'), 'Credentials muessen im Raw-Report redigiert sein');
  assert.deepEqual(run.raw.local.oneDriveConfig._credentialFieldsPresent, [
    'accessToken', 'passphrase', 'refreshToken'
  ]);
  assert.deepEqual(run.raw.local.bases, bases, 'Cached Konfliktvarianten duerfen nicht gemergt oder verworfen werden');
  assertNoWrites(environment);
});

test('Vollhistorie Customer→Appointment→Refraction→Order→Document→Fulfilment→Invoice→Payment bleibt navigierbar', async () => {
  const customer = legacyCustomer('customer-history', 'K-10900');
  const appointment = {
    id: 'appointment-history-1',
    appointmentId: 'appointment-history-1',
    customerId: customer.id,
    customerNo: customer.customerNo,
    serviceId: 'service-refraction',
    startAt: '2026-08-22T08:00:00.000Z',
    endAt: '2026-08-22T09:00:00.000Z',
    timezone: 'Europe/Berlin',
    status: 'COMPLETED'
  };
  const refraction = {
    id: 'refraction-history-1',
    refractionId: 'refraction-history-1',
    customerId: customer.id,
    appointmentId: appointment.id,
    versions: [{
      id: 'refraction-version-history-1',
      refractionVersionId: 'refraction-version-history-1',
      measuredAt: '2026-08-22T09:00:00.000Z',
      measuredBy: 'employee-001',
      rightEyeValues: { sph: '-0.75', cyl: '-0.50', axis: 5 },
      leftEyeValues: { sph: '+0.25', cyl: '-0.25', axis: 179 }
    }]
  };
  const invoice = finalizedInvoicePayload('invoice-history-1', 'R-10900', customer);
  const payment = legacyPayment('payment-history-1', invoice.invoiceId);
  const order = legacyOrder('order-history-1', 'A-10900', customer, 'Ausgeliefert', {
    sourceAppointmentId: appointment.id,
    sourceRefractionId: refraction.id,
    invoiceIdentity: { invoiceId: invoice.invoiceId, invoiceNo: invoice.invoiceNo },
    payments: [payment],
    fields: {
      sourceAppointmentId: appointment.id,
      sourceRefractionId: refraction.id,
      invoiceJson: JSON.stringify(invoice),
      rSph: '-0.75', rCyl: '-0.50', rAxis: '5',
      lSph: '+0.25', lCyl: '-0.25', lAxis: '179'
    }
  });
  const environment = createEnvironment({
    customers: [customer],
    orders: [order],
    appointments: [appointment],
    refractions: [refraction]
  });
  const run = await adapterModule.createAdapter(environment.adapterOptions).runShadow();
  const projection = run.projection;

  assert.equal(projection.counts.customers, 1);
  assert.equal(projection.counts.appointments, 1);
  assert.equal(projection.counts.refractions, 1);
  assert.equal(projection.counts.orders, 1);
  assert.equal(projection.counts.fulfilments, 1);
  assert.equal(projection.counts.invoices, 1);
  assert.equal(projection.counts.payments, 1);
  assert.ok(projection.counts.documents >= 1);

  const projectedAppointment = entityById(projection.appointments, 'appointment_id', appointment.id);
  const projectedRefraction = entityById(projection.refractions, 'refraction_id', refraction.id);
  const projectedOrder = entityById(projection.orders, 'order_id', order.id);
  const projectedFulfilment = entityById(projection.fulfilments, 'order_id', order.id);
  const projectedInvoice = entityById(projection.invoices, 'invoice_id', invoice.invoiceId);
  const projectedPayment = entityById(projection.payments, 'payment_id', payment.paymentId);
  assert.equal(projectedAppointment.customer_id, customer.id);
  assert.equal(projectedRefraction.customer_id, customer.id);
  assert.equal(projectedOrder.customer_id, customer.id);
  assert.equal(projectedOrder.lifecycle_status, 'CONFIRMED');
  assert.equal(projectedFulfilment.fulfilment_status, 'HANDED_OVER');
  assert.equal(projectedInvoice.customer_id, customer.id);
  assert.equal(projectedInvoice.order_id, order.id);
  assert.equal(projectedPayment.invoice_id, invoice.invoiceId);
  assertLink(projection.links.customerAppointments, { customer_id: customer.id, appointment_id: appointment.id });
  assertLink(projection.links.customerRefractions, { customer_id: customer.id, refraction_id: refraction.id });
  assertLink(projection.links.customerOrders, { customer_id: customer.id, order_id: order.id });
  assertLink(projection.links.orderInvoices, { order_id: order.id, invoice_id: invoice.invoiceId });
  assertLink(projection.links.invoicePayments, { invoice_id: invoice.invoiceId, payment_id: payment.paymentId });
  assert.ok(projection.links.orderDocuments.some(link => link.order_id === order.id));
  assert.equal(run.reconciliation.ok, true);
  assert.equal(run.reconciliation.verdict, 'green');
  assert.deepEqual(run.reconciliation.mismatches, []);
  assert.equal(run.gate.allowed, true);
  assertNoWrites(environment);
});

test('Browser-Bootstrap aktiviert nur ein gruendes Gate und zeigt AB als Bestaetigt mit Evidenz', async () => {
  const customer = legacyCustomer('customer-browser-green', 'K-11000');
  const order = legacyOrder('order-browser-green', 'A-11000', customer, 'Auftragsbestätigung');
  const environment = createBrowserIntegrationEnvironment({ customers: [customer], orders: [order] });
  try {
    const integration = loadBrowserIntegration(environment.root);
    await waitFor(() => integration.getStatus().phase === 'READ_ACTIVE', 'Bootstrap erreichte READ_ACTIVE nicht');
    const status = integration.getStatus();
    const view = integration.getCanonicalOrderView(order.id);
    const lastRun = environment.adapters[0].getState().lastRun;

    assert.equal(status.installed, true);
    assert.equal(status.authoritative, true);
    assert.equal(status.stale, false);
    assert.equal(status.gateAllowed, true);
    assert.equal(status.coreWrites, false);
    assert.equal(view.display_status, 'Bestätigt');
    assert.equal(view.lifecycle_status, 'CONFIRMED');
    assert.equal(view.fulfilment_status, 'NOT_ORDERED');
    assert.equal(view.quarantined, false);
    assert.equal(view.authoritative, true);
    assert.equal(view.order_confirmation_evidence.length, 1);
    assert.equal(view.cost_estimate_evidence.length, 0);
    assert.equal(view.order_confirmation_evidence[0].document_type, 'ORDER_CONFIRMATION');
    assert.equal(view.order_confirmation_evidence[0].evidence_kind, 'legacy_status');
    assert.equal(view.order_confirmation_evidence[0].final, false);
    assert.equal(view.documents.length, 1);
    assert.equal(lastRun.gate.allowed, true);
    assert.equal(lastRun.source.stable, true);
    assert.equal(lastRun.writeTelemetry.legacyWrites, 0);
    assert.equal(lastRun.writeTelemetry.oneDriveWrites, 0);
    assert.equal(lastRun.writeTelemetry.coreWrites, 0);
    assert.equal(environment.localStorage.telemetry.sets, 0);
    assert.equal(environment.network.fetches, 0);
  } finally {
    environment.cleanup();
  }
});

test('Draft-only dbSet bleibt return-identisch ohne STALE, Shadowrun oder Digest-Churn', async () => {
  const customer = legacyCustomer('customer-browser-draft', 'K-11020');
  const order = legacyOrder('order-browser-draft', 'A-11020', customer, 'Entwurf');
  const initialDraft = { recordId: 'draft-browser-initial', fields: { orderNotes: 'vorher' } };
  const environment = createBrowserIntegrationEnvironment({
    customers: [customer],
    orders: [order],
    draft: initialDraft
  });
  try {
    const integration = loadBrowserIntegration(environment.root);
    await waitFor(() => integration.getStatus().phase === 'READ_ACTIVE', 'Initialer Read-Modus wurde nicht aktiv');
    const initialStatus = integration.getStatus();
    const initialRuns = environment.adapterTelemetry.runShadowCalls;
    const initialBackup = environment.persistence.rawBytes(adapterModule.SNAPSHOT_KEY);
    const returnValue = { kind: 'draft-write-result' };
    environment.controller.dbSetReturn = returnValue;

    for (let index = 1; index <= 3; index += 1) {
      const draft = { recordId: 'draft-browser-' + index, fields: { orderNotes: 'draft ' + index } };
      const result = environment.root.dbSet('draft', draft, 'draft-extra-' + index);
      assert.equal(result, returnValue);
      assert.equal(integration.getStatus().phase, 'READ_ACTIVE');
      assert.deepEqual(environment.getDraft(), draft);
    }
    await new Promise(resolve => setTimeout(resolve, 25));

    assert.equal(environment.adapterTelemetry.runShadowCalls, initialRuns);
    assert.equal(integration.getStatus().sourceDigest, initialStatus.sourceDigest);
    assert.equal(integration.getStatus().projectionDigest, initialStatus.projectionDigest);
    assert.equal(integration.getStatus().backupDigest, initialStatus.backupDigest);
    assert.equal(environment.persistence.rawBytes(adapterModule.SNAPSHOT_KEY), initialBackup);
    assert.equal(environment.persistence.telemetry.puts, 1);
    assert.deepEqual(environment.persistence.keys().filter(key => key.startsWith(adapterModule.SNAPSHOT_KEY)), [
      adapterModule.SNAPSHOT_KEY
    ]);
    assert.equal(environment.writes.dbSets.length, 3);
    assert.equal(environment.localStorage.telemetry.sets, 0);
    assert.equal(environment.network.fetches, 0);
  } finally {
    environment.cleanup();
  }
});

test('Kleine Orderwrites markieren synchron STALE und koaleszieren auf genau einen Async-Rebuild', async () => {
  const customer = legacyCustomer('customer-browser-write', 'K-11025');
  const order = legacyOrder('order-browser-write', 'A-11025', customer, 'Auftragsbestätigung');
  const environment = createBrowserIntegrationEnvironment({ customers: [customer], orders: [order] });
  try {
    const integration = loadBrowserIntegration(environment.root);
    await waitFor(() => integration.getStatus().phase === 'READ_ACTIVE', 'Initialer Read-Modus wurde nicht aktiv');
    const initialDigest = integration.getStatus().sourceDigest;
    const initialRuns = environment.adapterTelemetry.runShadowCalls;
    const initialBackup = environment.persistence.rawBytes(adapterModule.SNAPSHOT_KEY);
    const changed = clone(order);
    changed.data.fields.orderNotes = 'synchron gespeichert';
    const syncResult = environment.root.writeOrdersSnapshot([changed], { source: 'test-sync' });

    assert.equal(syncResult, environment.syncReturn, 'Synchroner Legacy-Rueckgabewert muss identisch bleiben');
    assert.equal(integration.getStatus().phase, 'STALE');
    assert.equal(integration.getStatus().authoritative, false);
    assert.equal(environment.writes.snapshots.length, 1);
    assert.deepEqual(environment.writes.snapshots[0][1], { source: 'test-sync' });

    const changedAgain = clone(changed);
    changedAgain.data.fields.orderNotes = 'asynchron gespeichert';
    let resolveLegacyWrite;
    const legacyPromise = new Promise(resolve => { resolveLegacyWrite = resolve; });
    environment.controller.dbSetReturn = legacyPromise;
    const asyncResult = environment.root.dbSet('orders', [changedAgain], 'unveraendertes-extra-argument');

    assert.equal(asyncResult, legacyPromise, 'Asynchrones Legacy-Promise muss identisch durchgereicht werden');
    assert.equal(integration.getStatus().phase, 'STALE');
    assert.equal(environment.writes.dbSets.length, 1);
    assert.equal(environment.writes.dbSets[0][2], 'unveraendertes-extra-argument');
    const finalChange = clone(changedAgain);
    finalChange.data.fields.orderNotes = 'letzter koaleszierter Stand';
    assert.equal(environment.root.writeOrdersSnapshot([finalChange]), environment.syncReturn);
    assert.equal(environment.adapterTelemetry.runShadowCalls, initialRuns, 'Vor dem Async-Timer darf kein Vollrun starten');
    resolveLegacyWrite('LEGACY_OK');
    assert.equal(await asyncResult, 'LEGACY_OK');
    await waitFor(() => integration.getStatus().phase === 'READ_ACTIVE', 'Koaleszierter Async Refresh blieb aus');

    assert.equal(environment.adapterTelemetry.runShadowCalls, initialRuns + 1);
    assert.equal(integration.getCanonicalOrderView(order.id).display_status, 'Bestätigt');
    assert.equal(integration.getStatus().authoritative, true);
    assert.notEqual(integration.getStatus().sourceDigest, initialDigest);
    assert.equal(environment.persistence.rawBytes(adapterModule.SNAPSHOT_KEY), initialBackup);
    assert.deepEqual(environment.persistence.keys().filter(key => key.startsWith(adapterModule.SNAPSHOT_KEY)), [
      adapterModule.SNAPSHOT_KEY
    ]);
    assert.equal(environment.persistence.telemetry.puts, 1);
    const lastRun = environment.adapters[0].getState().lastRun;
    assert.equal(lastRun.backup.ephemeral, true);
    assert.equal(lastRun.backup.persistent, false);
    assert.equal(lastRun.writeTelemetry.backupWrites, 0);
    assert.equal(lastRun.writeTelemetry.legacyWrites, 0);
    assert.equal(lastRun.writeTelemetry.oneDriveWrites, 0);
    assert.equal(lastRun.writeTelemetry.coreWrites, 0);
    assert.equal(environment.localStorage.telemetry.sets, 0);
    assert.equal(environment.network.fetches, 0);
  } finally {
    environment.cleanup();
  }
});

test('Grosser Orderwrite verlangt manuellen Refresh und startet keinen automatischen Vollrun-Sturm', async () => {
  const customer = legacyCustomer('customer-browser-large', 'K-11040');
  const initialOrder = legacyOrder('order-browser-large-initial', 'A-11040', customer, 'Entwurf');
  const environment = createBrowserIntegrationEnvironment({ customers: [customer], orders: [initialOrder] });
  try {
    const integration = loadBrowserIntegration(environment.root);
    await waitFor(() => integration.getStatus().phase === 'READ_ACTIVE', 'Initialer Read-Modus wurde nicht aktiv');
    const initialRuns = environment.adapterTelemetry.runShadowCalls;
    const initialBackup = environment.persistence.rawBytes(adapterModule.SNAPSHOT_KEY);
    const largeOrders = Array.from({ length: 101 }, (_, index) => legacyOrder(
      'order-browser-large-' + index,
      'A-LARGE-' + String(index).padStart(3, '0'),
      customer,
      'Entwurf'
    ));

    const result = environment.root.writeOrdersSnapshot(largeOrders, 'large-pass-through');
    assert.equal(result, environment.syncReturn);
    assert.equal(integration.getStatus().phase, 'STALE');
    assert.equal(integration.getStatus().manualRefreshRequired, true);
    assert.equal(integration.getStatus().manualRefreshReason, 'LARGE_INCOMING_ORDER_SET');
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(environment.adapterTelemetry.runShadowCalls, initialRuns);
    assert.equal(integration.getStatus().phase, 'STALE');

    const refreshed = await integration.refresh('manual');
    assert.equal(refreshed.phase, 'READ_ACTIVE');
    assert.equal(environment.adapterTelemetry.runShadowCalls, initialRuns + 1);
    assert.equal(integration.getStatus().manualRefreshRequired, false);
    assert.equal(integration.getProjection().orders.length, 101);
    assert.equal(environment.persistence.rawBytes(adapterModule.SNAPSHOT_KEY), initialBackup);
    assert.equal(environment.persistence.telemetry.puts, 1);
    assert.deepEqual(environment.persistence.keys().filter(key => key.startsWith(adapterModule.SNAPSHOT_KEY)), [
      adapterModule.SNAPSHOT_KEY
    ]);
    const lastRun = environment.adapters[0].getState().lastRun;
    assert.equal(lastRun.backup.ephemeral, true);
    assert.equal(lastRun.writeTelemetry.legacyWrites, 0);
    assert.equal(lastRun.writeTelemetry.oneDriveWrites, 0);
    assert.equal(lastRun.writeTelemetry.coreWrites, 0);
    assert.equal(environment.network.fetches, 0);
  } finally {
    environment.cleanup();
  }
});

test('REVIEW_REQUIRED Bestand bleibt nach Orderwrite manuell und kann explizit neu geprueft werden', async () => {
  const customer = legacyCustomer('customer-browser-review', 'K-11045');
  const invalid = legacyOrder('order-browser-review', 'A-11045', customer, 'NICHT_FREIGEGEBENER_STATUS');
  const environment = createBrowserIntegrationEnvironment({ customers: [customer], orders: [invalid] });
  try {
    const integration = loadBrowserIntegration(environment.root);
    await waitFor(() => integration.getStatus().phase === 'REVIEW_REQUIRED', 'Review-Ausgangsstand wurde nicht erkannt');
    const initialRuns = environment.adapterTelemetry.runShadowCalls;
    const valid = legacyOrder('order-browser-review', 'A-11045', customer, 'Entwurf');

    const result = environment.root.writeOrdersSnapshot([valid]);
    assert.equal(result, environment.syncReturn);
    assert.equal(integration.getStatus().phase, 'STALE');
    assert.equal(integration.getStatus().manualRefreshRequired, true);
    assert.equal(integration.getStatus().manualRefreshReason, 'PREVIOUS_PROJECTION_NOT_GREEN');
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(environment.adapterTelemetry.runShadowCalls, initialRuns);

    await integration.refresh('manual');
    assert.equal(environment.adapterTelemetry.runShadowCalls, initialRuns + 1);
    assert.equal(integration.getStatus().phase, 'READ_ACTIVE');
    assert.equal(integration.getStatus().authoritative, true);
    assert.equal(environment.persistence.telemetry.puts, 1);
    assert.deepEqual(environment.persistence.keys().filter(key => key.startsWith(adapterModule.SNAPSHOT_KEY)), [
      adapterModule.SNAPSHOT_KEY
    ]);
    assert.equal(environment.network.fetches, 0);
  } finally {
    environment.cleanup();
  }
});

test('Adapterfehler schliessen Core-Lesen, lassen den Legacy-Schreibpfad aber unveraendert offen', async () => {
  const customer = legacyCustomer('customer-browser-fail-open', 'K-11050');
  const order = legacyOrder('order-browser-fail-open', 'A-11050', customer, 'Entwurf');
  const adapterFailure = Object.assign(new Error('simulierter Adapterfehler'), { code: 'ADAPTER_TEST_FAILURE' });
  let runShadowCalls = 0;
  const environment = createBrowserIntegrationEnvironment({
    customers: [customer],
    orders: [order],
    adapterFactory() {
      const flags = { shadowMode: true, compareOnLoad: true, coreReads: false, coreWrites: false };
      return {
        runShadow() {
          runShadowCalls += 1;
          return Promise.reject(adapterFailure);
        },
        requestReadActivation() { throw adapterFailure; },
        setFeatureFlags(next) {
          if (next && next.coreReads === false) flags.coreReads = false;
          flags.coreWrites = false;
          return clone(flags);
        },
        getFeatureFlags() { return clone(flags); }
      };
    }
  });
  try {
    const integration = loadBrowserIntegration(environment.root);
    await waitFor(() => integration.getStatus().phase === 'BLOCKED', 'Adapterfehler wurde nicht fail-closed angezeigt');
    assert.equal(integration.getStatus().authoritative, false);
    assert.equal(integration.getStatus().error.code, 'ADAPTER_TEST_FAILURE');

    const changed = clone(order);
    changed.data.fields.orderNotes = 'Legacy bleibt beschreibbar';
    const result = environment.root.writeOrdersSnapshot([changed]);
    assert.equal(result, environment.syncReturn);
    assert.equal(integration.getStatus().phase, 'STALE');
    assert.equal(integration.getStatus().manualRefreshRequired, true);
    assert.equal(integration.getStatus().manualRefreshReason, 'FULL_CHECK_FAILED');
    assert.equal(environment.getOrders()[0].data.fields.orderNotes, 'Legacy bleibt beschreibbar');
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(runShadowCalls, 1, 'BLOCKED darf keinen automatischen Vollrun starten');
    assert.equal(integration.getStatus().phase, 'STALE');
    await integration.refresh('manual');
    assert.equal(runShadowCalls, 2);
    assert.equal(integration.getStatus().phase, 'BLOCKED');
    assert.equal(integration.getStatus().error.code, 'ADAPTER_TEST_FAILURE');
    assert.equal(environment.writes.snapshots.length, 1);
    assert.equal(environment.network.fetches, 0);
  } finally {
    environment.cleanup();
  }
});

test('Realer Papierkram-Fixture bleibt erwartbar fail-closed und schreibt nur das Backup', async () => {
  const fixture = loadPapierkramFixture();
  assert.equal(fixture.contacts.length, fixture.audit.sourceContacts);
  assert.equal(fixture.orders.length, fixture.audit.generatedOrders);
  assert.equal(fixture.audit.sourceContacts, 199);
  assert.equal(fixture.audit.generatedOrders, 323);
  assert.equal(fixture.audit.sourceInvoicePdfs, 307);
  assert.equal(fixture.audit.sourceGrossSum, '67908.96');
  assert.equal(fixture.audit.grossReconciled, true);

  const environment = createEnvironment({
    customers: fixture.contacts,
    orders: fixture.orders
  });
  const run = await adapterModule.createAdapter(environment.adapterOptions).runShadow();
  const blockerCounts = {};
  run.projection.issues.blockers.forEach(entry => {
    blockerCounts[entry.code] = (blockerCounts[entry.code] || 0) + 1;
  });

  assert.equal(run.gate.allowed, false);
  assert.equal(run.reconciliation.verdict, 'blocked');
  assert.deepEqual(run.projection.counts, {
    customers: 199,
    appointments: 0,
    refractions: 0,
    orders: 323,
    fulfilments: 323,
    invoices: 323,
    payments: 0,
    documents: 323
  });
  assert.deepEqual(blockerCounts, {
    CANCELLED_FULFILMENT_UNRESOLVED: 39,
    CORE_PROJECTION_REJECTED: 1,
    DUPLICATE_INVOICE_NUMBER: 18,
    INVOICE_FINALIZATION_UNVERIFIED: 323,
    PAYMENT_LEDGER_EVIDENCE_MISSING: 268,
    PAYMENT_USED_AS_WORKFLOW_STATUS: 274
  });
  assert.equal(run.projection.payments.length, 0);
  assert.equal(run.projection.invoices.filter(invoice => invoice.invoice_status === 'FINALIZED').length, 0);
  assert.equal(run.projection.invoices.filter(invoice => invoice.invoice_status === 'LEGACY_UNVERIFIED').length, 323);
  assert.equal(run.projection.orders.filter(order => order.lifecycle_status === 'CLOSED').length, 0);
  assert.equal(run.projection.documents.filter(document => document.content_status === 'FINAL').length, 0);
  assert.equal(run.writeTelemetry.legacyWrites, 0);
  assert.equal(run.writeTelemetry.oneDriveWrites, 0);
  assert.equal(run.writeTelemetry.coreWrites, 0);
  assert.equal(run.writeTelemetry.backupWrites, 1);
  assert.equal(environment.persistence.telemetry.created, 1);
  assertNoWrites(environment);
});

test('Produktverdrahtung lädt Core sicher, versioniert den Offline-Cache und nutzt nur kanonische Anzeigenamen', () => {
  const webRoot = path.join(repositoryRoot, 'browser_test_merge_31042');
  const indexSource = fs.readFileSync(path.join(webRoot, 'index.html'), 'utf8');
  const appSource = fs.readFileSync(path.join(webRoot, 'sehvia-app.js'), 'utf8');
  const workerSource = fs.readFileSync(path.join(webRoot, 'service-worker.js'), 'utf8');
  const integrationSource = fs.readFileSync(path.join(webRoot, 'sehvia-core-integration.js'), 'utf8');
  const navigationIndex = indexSource.indexOf('<script src="sehvia-navigation.js?v=310.44"></script>');
  const appIndex = indexSource.indexOf('<script src="sehvia-app.js?v=310.44"></script>');
  const coreIndex = indexSource.indexOf('<script src="sehvia-core.js?v=310.44"></script>');
  const adapterIndex = indexSource.indexOf('<script src="sehvia-core-adapter.js?v=310.44"></script>');
  const integrationIndex = indexSource.indexOf('<script src="sehvia-core-integration.js?v=310.44"></script>');
  const finalWorkflowIndex = indexSource.indexOf('<script id="sehvia-prism-contact-workflow">');

  assert.ok(navigationIndex >= 0 && navigationIndex < appIndex && appIndex < coreIndex);
  assert.ok(coreIndex < adapterIndex && adapterIndex < integrationIndex);
  assert.ok(integrationIndex < finalWorkflowIndex);
  assert.match(indexSource, /window\.SEHVIA_CORE_READ_AUTHORITY_APPROVED=true/);
  assert.match(indexSource, /<option value="Auftragsbestätigung">Bestätigt<\/option>/);
  assert.match(indexSource, /function displayWorkflowOf\(o\)/);
  assert.match(indexSource, /sehvia-core-integration-status/);
  assert.match(appSource, /SEHVIA_APP_VERSION=\{code:98,name:'3\.10\.44'\}/);
  assert.match(appSource, /function orderDisplayStatus\(order\)/);
  assert.match(integrationSource, /var MAX_VISIBLE_REVIEW_ROWS = 4/);
  assert.match(integrationSource, /function aggregateReviewItems\(items\)/);
  assert.match(integrationSource, /details\.open = false/);
  assert.match(integrationSource, /Stornierte Aufträge/);
  assert.match(integrationSource, /topic \? topic\.label : 'Weitere Altbestandsprüfung'/);
  assert.match(integrationSource, /max-height:32vh/);
  assert.match(integrationSource, /sehvia-core-collapsed/);
  assert.match(integrationSource, /@media print\{#sehviaCoreIntegrationPanel\{display:none!important\}\}/);
  assert.match(workerSource, /sehvia-offline-v310-44/);
  ['sehvia-navigation.js', 'sehvia-core.js', 'sehvia-core-adapter.js', 'sehvia-core-integration.js'].forEach(file => {
    assert.match(workerSource, new RegExp(file.replace('.', '\\.') + '\\?v=310\\.44'));
  });
  assert.doesNotMatch(indexSource, /sehvia-(?:domain|recovery|app|core|core-adapter|core-integration)\.js\?v=310\.40/);
});

async function runWithTimeout(entry) {
  let timeout;
  try {
    await Promise.race([
      Promise.resolve().then(entry.action),
      new Promise((resolve, reject) => {
        timeout = setTimeout(() => reject(new Error(
          'Test-Timeout nach ' + TEST_TIMEOUT_MS + ' ms: ' + entry.name
        )), TEST_TIMEOUT_MS);
      })
    ]);
  } finally {
    clearTimeout(timeout);
  }
}

(async () => {
  let failed = 0;
  for (const entry of tests) {
    try {
      await runWithTimeout(entry);
      process.stdout.write('PASS  ' + entry.name + '\n');
    } catch (error) {
      failed += 1;
      process.stderr.write('FAIL  ' + entry.name + '\n');
      process.stderr.write((error && error.stack ? error.stack : String(error)) + '\n');
    }
  }
  process.stdout.write('\n' + (tests.length - failed) + '/' + tests.length + ' Tests erfolgreich.\n');
  if (failed) process.exitCode = 1;
})().catch(error => {
  process.stderr.write((error && error.stack ? error.stack : String(error)) + '\n');
  process.exitCode = 1;
});
