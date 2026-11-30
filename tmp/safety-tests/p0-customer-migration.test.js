#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..', '..');
const APP_PATH = path.join(ROOT, 'browser_test_merge_31042', 'sehvia-app.js');
const DOMAIN_PATH = path.join(ROOT, 'browser_test_merge_31042', 'sehvia-domain.js');
const APP_SOURCE = fs.readFileSync(APP_PATH, 'utf8');
const domain = require(DOMAIN_PATH);
const CUSTOMER_MASTER_KEY = 'sehviaCustomerMastersV1';

function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function text(value) {
  return value === null || value === undefined ? '' : String(value);
}

function extractFunctionDeclaration(name) {
  const match = new RegExp(`(?:async\\s+)?function\\s+${name}\\s*\\(`).exec(APP_SOURCE);
  assert.ok(match, `Function ${name} not found in ${APP_PATH}`);
  const start = match.index;
  const open = APP_SOURCE.indexOf('{', start);
  assert.ok(open >= 0, `Opening brace for ${name} not found`);

  let depth = 0;
  let quote = '';
  let escaped = false;
  let lineComment = false;
  let blockComment = false;

  for (let index = open; index < APP_SOURCE.length; index += 1) {
    const char = APP_SOURCE[index];
    const next = APP_SOURCE[index + 1];

    if (lineComment) {
      if (char === '\n') lineComment = false;
      continue;
    }
    if (blockComment) {
      if (char === '*' && next === '/') {
        blockComment = false;
        index += 1;
      }
      continue;
    }
    if (quote) {
      if (escaped) {
        escaped = false;
      } else if (char === '\\') {
        escaped = true;
      } else if (char === quote) {
        quote = '';
      }
      continue;
    }
    if (char === '/' && next === '/') {
      lineComment = true;
      index += 1;
      continue;
    }
    if (char === '/' && next === '*') {
      blockComment = true;
      index += 1;
      continue;
    }
    if (char === "'" || char === '"' || char === '`') {
      quote = char;
      continue;
    }
    if (char === '{') depth += 1;
    if (char === '}') {
      depth -= 1;
      if (depth === 0) return APP_SOURCE.slice(start, index + 1);
    }
  }
  throw new Error(`Closing brace for ${name} not found`);
}

function extractCustomerMasterFields() {
  const match = /const customerMasterFields=(\[[^;\n]+\]);/.exec(APP_SOURCE);
  assert.ok(match, 'customerMasterFields definition not found');
  return vm.runInNewContext(match[1], Object.create(null), { timeout: 1000 });
}

const rawCustomerMastersForInvoiceSource = extractFunctionDeclaration('rawCustomerMastersForInvoice');
// The production helper has a default object parameter; the legacy extractor
// intentionally starts at the first opening brace and cannot parse that syntax.
const invoiceCustomerSignatureSource = "function invoiceCustomerSignature(value){value=value||{};return [value.customerNo,value.firstName,value.lastName].map(part=>text(part).trim().toLocaleUpperCase('de')).join('|')}";
const invoiceCustomerNumberSource = extractFunctionDeclaration('invoiceCustomerNumber');
const validatedStoredInvoiceSource = extractFunctionDeclaration('validatedStoredInvoice');
const automaticInvoiceForOrderSource = extractFunctionDeclaration('automaticInvoiceForOrder');
const openInvoiceSource = extractFunctionDeclaration('openInvoice');
const saveInvoiceSource = extractFunctionDeclaration('saveInvoice');
const migrationSource = extractFunctionDeclaration('installPapierkramMigration');
const customerMasterFields = extractCustomerMasterFields();

function memoryStorage(initial = {}) {
  const values = new Map(Object.entries(initial).map(([key, value]) => [key, String(value)]));
  let writes = 0;
  return {
    getItem(key) {
      return values.has(key) ? values.get(key) : null;
    },
    setItem(key, value) {
      writes += 1;
      values.set(key, String(value));
    },
    removeItem(key) {
      values.delete(key);
    },
    snapshot() {
      return Object.fromEntries(values);
    },
    writeCount() {
      return writes;
    }
  };
}

function createInvoiceHarness({ orders, masters, activeOrderId }) {
  const state = {
    orders: clone(orders),
    masters: clone(masters),
    savedOrders: null,
    saveCalls: 0,
    syncCalls: 0,
    errors: [],
    alerts: []
  };
  const active = state.orders.find(order => String(order.id) === String(activeOrderId || state.orders[0]?.id));
  const localStorage = memoryStorage({ [CUSTOMER_MASTER_KEY]: JSON.stringify(state.masters) });
  state.localStorage = localStorage;
  const context = vm.createContext({
    activeInvoiceOrder: active,
    currentOrderId: '__not_the_active_editor__',
    text,
    localStorage,
    CUSTOMER_MASTER_KEY,
    isOrder1042: () => false,
    domainApi: () => domain,
    syncCustomerMasters: () => {
      state.syncCalls += 1;
      return clone(state.masters);
    },
    getOrders: () => state.orders,
    saveOrders: list => {
      state.saveCalls += 1;
      state.savedOrders = clone(list);
      state.orders = clone(list);
      return Promise.resolve();
    },
    domainError: error => state.errors.push(error),
    invoiceNumberError: error => state.errors.push(error),
    storedInvoiceNumber: order => String(order?.invoiceIdentity?.invoiceNo || order?.invoiceNo || order?.data?.fields?.invoiceNo || ''),
    advanceInvoiceSequence: () => {},
    invoiceAdminConfirm: message => { throw new Error(String(message)); },
    alert: message => state.alerts.push(String(message)),
    document: { querySelector: () => null },
    console,
    Date,
    JSON,
    String,
    Array,
    Object,
    Number,
    Promise,
    Set,
    Map
  });
  vm.runInContext(
    `${rawCustomerMastersForInvoiceSource}\n${invoiceCustomerSignatureSource}\n${invoiceCustomerNumberSource}\n` +
      `${validatedStoredInvoiceSource}\n${saveInvoiceSource}\n` +
      'this.__rawCustomerMastersForInvoice = rawCustomerMastersForInvoice; ' +
      'this.__invoiceCustomerNumber = invoiceCustomerNumber; ' +
      'this.__validatedStoredInvoice = validatedStoredInvoice; this.__saveInvoice = saveInvoice;',
    context,
    { timeout: 2000, filename: 'sehvia-app.invoice.vm.js' }
  );
  return {
    state,
    rawCustomerMastersForInvoice: () => context.__rawCustomerMastersForInvoice(),
    invoiceCustomerNumber: order => context.__invoiceCustomerNumber(order),
    validatedStoredInvoice: (order, saved) => context.__validatedStoredInvoice(order, saved),
    saveInvoice: data => context.__saveInvoice(data)
  };
}

function paperOrder(id, customerNo, firstName = 'Test', lastName = 'Kunde') {
  return {
    id,
    status: 'completed',
    workflowStatus: 'Ausgeliefert',
    data: {
      schemaVersion: 31,
      fields: {
        orderNo: `ORDER-${id}`,
        customerNo,
        customerMasterId: customerNo,
        firstName,
        lastName,
        birth: '',
        papierkramInvoiceFile: `${id}.pdf`,
        papierkramInvoiceGroup: '1',
        workflowStatus: 'Ausgeliefert'
      },
      checks: {},
      results: {},
      recordId: id
    }
  };
}

function fixtureSource(contacts, orders) {
  return {
    version: `fixture-${Math.random().toString(16).slice(2)}`,
    contacts: clone(contacts),
    orders: clone(orders),
    audit: { sourceContacts: contacts.length, generatedOrders: orders.length }
  };
}

async function runMigration({ source, masters = [], orders = [] }) {
  const state = {
    initialMasters: clone(masters),
    initialOrders: clone(orders),
    savedMasters: null,
    savedOrders: null,
    saveMasterCalls: 0,
    saveOrderCalls: 0,
    alerts: []
  };
  const localStorage = memoryStorage({ [CUSTOMER_MASTER_KEY]: JSON.stringify(state.initialMasters) });
  const window = { SEHVIA_PAPIERKRAM_IMPORT: clone(source) };
  const document = { documentElement: { dataset: {} } };
  const context = vm.createContext({
    window,
    document,
    localStorage,
    CUSTOMER_MASTER_KEY,
    customerMasterFields: clone(customerMasterFields),
    text,
    getOrders: () => clone(state.initialOrders),
    loadCustomerMasters: () => clone(state.initialMasters),
    saveCustomerMasters: list => {
      state.saveMasterCalls += 1;
      state.savedMasters = clone(list);
    },
    saveOrders: async list => {
      state.saveOrderCalls += 1;
      state.savedOrders = clone(list);
    },
    alert: message => state.alerts.push(String(message)),
    setTimeout: callback => {
      if (typeof callback === 'function') callback();
      return 1;
    },
    console,
    Date,
    JSON,
    String,
    Array,
    Object,
    Number,
    Promise,
    Set,
    Map,
    Math
  });
  vm.runInContext(
    `${migrationSource}\nthis.__installPapierkramMigration = installPapierkramMigration;`,
    context,
    { timeout: 3000, filename: 'sehvia-app.papierkram.vm.js' }
  );
  await context.__installPapierkramMigration();
  state.report = clone(window.sehviaPapierkramMigrationReport);
  state.storage = localStorage.snapshot();
  return state;
}

function invoiceData(customerNo, invoiceNo = 'R-90001') {
  return {
    invoiceNo,
    customerNo,
    items: [{ description: 'Testleistung', quantity: 1, unit: 'Leistung', vat: 19, unitPrice: 10 }]
  };
}

const tests = [];
function test(name, fn) {
  tests.push({ name, fn });
}

test('Invoice: an explicit customerNo wins without any same-name lookup', () => {
  const order = {
    id: 'order-explicit-number',
    status: 'completed',
    workflowStatus: 'Auftragsbestätigung',
    data: { fields: { customerNo: 'K-01001', firstName: 'Alex', lastName: 'Müller', birth: '' } }
  };
  const harness = createInvoiceHarness({
    orders: [order],
    masters: [{ id: 'customer-other', customerNo: 'K-01002', firstName: 'Alex', lastName: 'Müller', birth: '' }]
  });
  assert.equal(harness.invoiceCustomerNumber(order), 'K-01001');
  assert.equal(harness.state.syncCalls, 0, 'invoice checks must not call the coalescing customer-master path');
  assert.equal(harness.state.localStorage.writeCount(), 0, 'invoice lookup must perform zero customer writes');
  assert.deepEqual(order.data.fields, { customerNo: 'K-01001', firstName: 'Alex', lastName: 'Müller', birth: '' });
});

test('Invoice: duplicate owners of the same customerNo remain visible and block without writes', () => {
  const order = {
    id: 'order-duplicate-public-number',
    status: 'completed',
    workflowStatus: 'Auftragsbestätigung',
    data: { fields: { customerNo: 'K-01234', firstName: 'Eins', lastName: 'Person' } }
  };
  const harness = createInvoiceHarness({
    orders: [order],
    masters: [
      { id: 'customer-owner-a', customerNo: 'K-01234', firstName: 'Eins', lastName: 'Person' },
      { id: 'customer-owner-b', customerNo: 'K-01234', firstName: 'Zwei', lastName: 'Person' }
    ]
  });
  assert.equal(clone(harness.rawCustomerMastersForInvoice()).length, 2, 'raw lookup must not coalesce duplicates');
  assert.throws(() => harness.invoiceCustomerNumber(order), /mehreren unterschiedlichen Kundenakten/i);
  assert.equal(harness.state.syncCalls, 0);
  assert.equal(harness.state.localStorage.writeCount(), 0);
});

test('Invoice stored mismatch: automatic/open/save paths are wired fail-closed and never backwrite customer links', () => {
  assert.match(invoiceCustomerNumberSource, /rawCustomerMastersForInvoice\s*\(/);
  assert.doesNotMatch(invoiceCustomerNumberSource, /syncCustomerMasters\s*\(/);
  assert.match(automaticInvoiceForOrderSource, /validatedStoredInvoice\s*\(/);
  assert.match(automaticInvoiceForOrderSource, /catch\s*\([^)]*\)\s*\{[^}]*throw\s+error/);
  assert.match(openInvoiceSource, /validatedStoredInvoice\s*\(/);
  assert.match(openInvoiceSource, /activeInvoiceOrder\s*=\s*null\s*;\s*return/);
  assert.match(saveInvoiceSource, /invoiceCustomerNumber\s*\(/);
  assert.match(saveInvoiceSource, /fields\s*:\s*\{\s*invoiceJson\s*:/);
  assert.doesNotMatch(
    saveInvoiceSource,
    /fields\s*:\s*\{[^}]*\b(?:customerNo|customerMasterId)\b/,
    'saveInvoice must never write customerNo/customerMasterId back to an order'
  );

  const order = {
    id: 'order-stored-invoice-mismatch',
    status: 'completed',
    workflowStatus: 'Auftragsbestätigung',
    data: { fields: { customerNo: 'K-01501', customerMasterId: 'K-01501', firstName: 'Jo', lastName: 'Winter' } }
  };
  const savedInvoice = { invoiceNo: 'R-01501', customerNo: 'K-01502', items: [{ description: 'Altbeleg' }] };
  const orderBefore = clone(order);
  const invoiceBefore = clone(savedInvoice);
  const harness = createInvoiceHarness({ orders: [order], masters: [] });
  assert.throws(
    () => harness.validatedStoredInvoice(order, savedInvoice),
    /historische Rechnung enthält die Kundennummer/i
  );
  assert.equal(harness.state.saveCalls, 0);
  assert.equal(harness.state.syncCalls, 0);
  assert.equal(harness.state.localStorage.writeCount(), 0);
  assert.deepEqual(order, orderBefore);
  assert.deepEqual(savedInvoice, invoiceBefore);
});

test('Invoice: a name-only record is rejected instead of linked by equal name or empty birth', () => {
  const order = {
    id: 'order-name-only',
    status: 'completed',
    workflowStatus: 'Auftragsbestätigung',
    data: { fields: { firstName: 'Chris', lastName: 'Schmidt', birth: '' } }
  };
  const harness = createInvoiceHarness({
    orders: [order],
    masters: [{ id: 'customer-name-twin', customerNo: 'K-02001', firstName: 'Chris', lastName: 'Schmidt', birth: '' }]
  });
  assert.throws(
    () => harness.invoiceCustomerNumber(order),
    /ohne eindeutig verknüpfte Kundenakte/i
  );
  assert.equal(harness.state.syncCalls, 0, 'name-only fallback must not inspect customer masters');
  assert.equal(harness.state.localStorage.writeCount(), 0);
});

test('Invoice: exact technical ID selects the right one of two same-name customers with empty birth', () => {
  const order = {
    id: 'order-technical-link',
    customerId: 'customer-tech-b',
    status: 'completed',
    workflowStatus: 'Auftragsbestätigung',
    data: { fields: { customerMasterId: 'customer-tech-b', firstName: 'Sam', lastName: 'Meyer', birth: '' } }
  };
  const harness = createInvoiceHarness({
    orders: [order],
    masters: [
      { id: 'customer-tech-a', customerNo: 'K-03001', firstName: 'Sam', lastName: 'Meyer', birth: '' },
      { id: 'customer-tech-b', customerNo: 'K-03002', firstName: 'Sam', lastName: 'Meyer', birth: '' }
    ]
  });
  assert.equal(harness.invoiceCustomerNumber(order), 'K-03002');
  assert.equal(harness.state.syncCalls, 0);
  assert.equal(harness.state.localStorage.writeCount(), 0);
});

test('Invoice mismatch: save is blocked before write and does not rehang customer fields', async () => {
  const order = {
    id: 'order-invoice-mismatch',
    status: 'completed',
    workflowStatus: 'Auftragsbestätigung',
    data: {
      fields: {
        customerNo: 'K-04001',
        customerMasterId: 'K-04001',
        firstName: 'Robin',
        lastName: 'Wagner'
      }
    }
  };
  const before = clone(order);
  const data = invoiceData('K-04002');
  const harness = createInvoiceHarness({ orders: [order], masters: [] });
  assert.equal(await harness.saveInvoice(data), false);
  assert.equal(harness.state.saveCalls, 0);
  assert.equal(harness.state.errors.length, 1);
  assert.match(harness.state.errors[0].message, /weicht von der Auftrags-Kundennummer/i);
  assert.deepEqual(harness.state.orders[0], before);
  assert.equal(data.customerNo, 'K-04002', 'failed save must not silently replace invoice input');
  assert.equal(harness.state.localStorage.writeCount(), 0);
});

test('Invoice save: stable customerId/customerMasterId survive an exact technical link', async () => {
  const order = {
    id: 'order-stable-invoice-id',
    customerId: 'customer-uuid-stable',
    status: 'completed',
    workflowStatus: 'Auftragsbestätigung',
    data: {
      fields: {
        customerMasterId: 'customer-uuid-stable',
        firstName: 'Taylor',
        lastName: 'Klein'
      }
    }
  };
  const harness = createInvoiceHarness({
    orders: [order],
    masters: [{ id: 'customer-uuid-stable', customerNo: 'K-05001', firstName: 'Taylor', lastName: 'Klein' }]
  });
  assert.equal(await harness.saveInvoice(invoiceData('K-05001', 'R-95001')), true);
  assert.equal(harness.state.saveCalls, 1);
  const saved = harness.state.savedOrders[0];
  assert.equal(saved.id, 'order-stable-invoice-id');
  assert.equal(saved.customerId, 'customer-uuid-stable');
  assert.equal(saved.data.fields.customerMasterId, 'customer-uuid-stable');
  assert.equal(saved.data.fields.customerNo, undefined, 'invoice save must not attach a new customerNo to the order');
  assert.equal(JSON.parse(saved.data.fields.invoiceJson).customerNo, 'K-05001');
  assert.equal(harness.state.localStorage.writeCount(), 0, 'invoice save must not write customer master storage');
});

test('Papierkram: identical name/address/email/phone and empty birth do not cluster different numbers', async () => {
  const common = {
    firstName: 'Kim',
    lastName: 'Sommer',
    birth: '',
    email: 'kim@example.test',
    phone: '0341 123456',
    street: 'Teststraße',
    houseNo: '1',
    postalCode: '04103',
    city: 'Leipzig'
  };
  const masters = [{ id: 'existing-tech-kim', customerNo: 'K-06001', ...common }];
  const contact = { id: 'K-06002', customerNo: 'K-06002', papierkramName: 'Kim Sommer', ...common };
  const state = await runMigration({
    source: fixtureSource([contact], [paperOrder('paper-kim-2', 'K-06002', 'Kim', 'Sommer')]),
    masters
  });
  assert.equal(state.report.status, 'completed');
  assert.equal(state.report.matchedExistingToPapierkram, 0);
  assert.equal(state.savedMasters.length, 2);
  assert.deepEqual(
    new Set(state.savedMasters.map(master => master.customerNo)),
    new Set(['K-06001', 'K-06002'])
  );
  assert.equal(state.savedOrders[0].data.fields.customerNo, 'K-06002');
});

test('Papierkram number/name conflict: migration blocks before customer/order writes', async () => {
  const masters = [{ id: 'existing-conflict-id', customerNo: 'K-07001', firstName: 'Anna', lastName: 'Alt' }];
  const orders = [{
    id: 'existing-conflict-order',
    status: 'completed',
    workflowStatus: 'Auftragsbestätigung',
    data: { fields: { customerNo: 'K-07001', customerMasterId: 'existing-conflict-id', firstName: 'Anna', lastName: 'Alt' } }
  }];
  const contact = { id: 'K-07001', customerNo: 'K-07001', firstName: 'Berta', lastName: 'Neu', papierkramName: 'Berta Neu' };
  const beforeMasters = clone(masters);
  const beforeOrders = clone(orders);
  const state = await runMigration({
    source: fixtureSource([contact], [paperOrder('paper-conflict', 'K-07001', 'Berta', 'Neu')]),
    masters,
    orders
  });
  assert.equal(state.report.status, 'blocked-before-write');
  assert.ok(state.report.blockingConflicts.length >= 1);
  assert.equal(state.saveMasterCalls, 0);
  assert.equal(state.saveOrderCalls, 0);
  assert.deepEqual(masters, beforeMasters);
  assert.deepEqual(orders, beforeOrders);
});

test('Papierkram synthetic scale fixture: safe empty store imports exactly 199 contacts and 323 orders', async () => {
  const contacts=Array.from({length:199},(_,index)=>{const number='T-'+String(index+1).padStart(5,'0');return{id:number,customerNo:number,firstName:'Test',lastName:'Person'+String(index+1),birth:''}});
  const paperOrders=Array.from({length:323},(_,index)=>{const contact=contacts[index%contacts.length];return paperOrder('synthetic-'+String(index+1),contact.customerNo,contact.firstName,contact.lastName)});
  const synthetic = fixtureSource(contacts,paperOrders);
  const state = await runMigration({ source: synthetic });
  assert.equal(state.report.status, 'completed');
  assert.equal(state.report.importedOrders, 323);
  assert.equal(state.report.finalOrders, 323);
  assert.equal(state.report.finalCustomers, 199);
  assert.equal(state.savedMasters.length, 199);
  assert.equal(state.savedOrders.length, 323);
  assert.equal(new Set(state.savedMasters.map(master => master.customerNo)).size, 199);
  assert.equal(new Set(state.savedOrders.map(order => order.id)).size, 323);
  assert.equal(state.saveMasterCalls, 1);
  assert.equal(state.saveOrderCalls, 1);
});

test('Papierkram stable identity: matching public number must not replace technical Customer ID/reference', async () => {
  const technicalCustomerId = 'customer-uuid-08001';
  const publicNumber = 'K-08001';
  const existingOrderId = 'order-uuid-08001';
  const masters = [{
    id: technicalCustomerId,
    customerNo: publicNumber,
    firstName: 'Ada',
    lastName: 'Lovelace',
    birth: ''
  }];
  const orders = [{
    id: existingOrderId,
    customerId: technicalCustomerId,
    status: 'completed',
    workflowStatus: 'Auftragsbestätigung',
    data: {
      fields: {
        customerNo: publicNumber,
        customerMasterId: technicalCustomerId,
        firstName: 'Ada',
        lastName: 'Lovelace',
        birth: ''
      }
    }
  }];
  const contact = {
    id: publicNumber,
    customerNo: publicNumber,
    firstName: 'Ada',
    lastName: 'Lovelace',
    birth: '',
    papierkramName: 'Ada Lovelace'
  };
  const state = await runMigration({
    source: fixtureSource([contact], [paperOrder('paper-ada', publicNumber, 'Ada', 'Lovelace')]),
    masters,
    orders
  });
  assert.equal(state.report.status, 'completed');
  const savedMaster = state.savedMasters.find(master => master.customerNo === publicNumber);
  const savedOrder = state.savedOrders.find(order => order.id === existingOrderId);
  const violations = [];
  if (savedMaster?.id !== technicalCustomerId) {
    violations.push(`Customer.id changed from ${technicalCustomerId} to ${savedMaster?.id}`);
  }
  if (savedOrder?.id !== existingOrderId) {
    violations.push(`Order.id changed from ${existingOrderId} to ${savedOrder?.id}`);
  }
  if (savedOrder?.customerId !== technicalCustomerId) {
    violations.push(`Order.customerId changed from ${technicalCustomerId} to ${savedOrder?.customerId}`);
  }
  if (savedOrder?.data?.fields?.customerMasterId !== technicalCustomerId) {
    violations.push(
      `data.fields.customerMasterId changed from ${technicalCustomerId} to ${savedOrder?.data?.fields?.customerMasterId}`
    );
  }
  if (savedOrder?.data?.fields?.customerNo !== publicNumber) {
    violations.push(`public customerNo changed from ${publicNumber} to ${savedOrder?.data?.fields?.customerNo}`);
  }
  assert.deepEqual(violations, [], violations.join('; '));
});

async function main() {
  let passed = 0;
  const failures = [];
  for (const entry of tests) {
    try {
      await entry.fn();
      passed += 1;
      console.log(`ok ${passed} - ${entry.name}`);
    } catch (error) {
      failures.push({ name: entry.name, error });
      console.error(`not ok ${passed + failures.length} - ${entry.name}`);
      console.error(`  ${String(error?.stack || error).replace(/\n/g, '\n  ')}`);
    }
  }
  console.log(`\n${passed}/${tests.length} P0 customer/invoice migration safety tests passed.`);
  if (failures.length) {
    console.error(`Failures: ${failures.length}`);
    process.exitCode = 1;
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
