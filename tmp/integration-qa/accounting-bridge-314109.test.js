const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '../../browser_test_merge_31042/sehvia-accounting-bridge.js'), 'utf8');
const values = new Map();
const order = { id: 'order-1', status: 'completed', data: { fields: {
  invoiceJson: JSON.stringify({ invoiceNo: 'R-00123', invoiceDate: '2026-11-30', items: [
    { description: 'Fassung', quantity: 1, unitPrice: 119, vat: 19, lineTotalCents: 11900 }
  ] }),
  customerNo: 'K-00201', firstName: 'Ada', lastName: 'Muster', visus: 'private'
} } };
let exported = '';
const window = { sehviaAllOrdersIncludingTrash: () => [order],
  AndroidBridge: { saveTextWithCallback(_id, _name, _mime, content) { exported = content; } } };
const localStorage = {
  getItem: key => values.get(key) || null,
  setItem: (key, value) => values.set(key, String(value))
};
const navigator = { onLine: true };
let response = { status: 200, ok: true }, calls = 0;
const context = { window, localStorage, navigator, URL, AbortController, setTimeout, clearTimeout, console,
  document: { readyState: 'loading', addEventListener() {}, querySelector() { return null; } },
  fetch: async (url, options) => { calls++; assert.equal(url, 'https://api.example.test/invoices'); assert.equal(options.method, 'POST'); return response; }
};
vm.runInNewContext(source, context, { filename: 'sehvia-accounting-bridge.js' });
const bridge = window.sehviaAccountingBridge;
const record = bridge.records()[0];
assert.equal(record.number, 'R-00123');
assert.equal(record.amountCents, 11900);
assert.equal(bridge.payload(record).customer.name, 'Ada Muster');
assert.equal(JSON.stringify(bridge.payload(record)).includes('visus'), false);
values.set('sehviaAccountingDatevConfigV1', JSON.stringify({ adviser: '29098', client: '55003', debtor: '10000', revenue19: '8400', revenue7: '8300', revenue0: '8120' }));
const datev = bridge.datevRows();
assert.equal(datev.rows.length, 1);
assert.equal(datev.rows[0].length, 125);
assert.equal(datev.rows[0][0], '119,00');
assert.equal(datev.rows[0][6], '10000');
assert.equal(datev.rows[0][7], '8400');
assert.equal(datev.rows[0][9], '3011');
assert.equal(datev.rows[0][48], '19 %');
bridge.exportDatev({ textContent: '' });
const lines = exported.replace(/^\uFEFF/, '').split('\r\n');
assert.match(lines[0], /^"EXTF";700;21;"Buchungsstapel";13;/);
assert.equal(lines[1].split(';').length, 125);
assert.equal(lines[2].split(';').length, 125);
assert.match(lines[2], /^119,00;"S";"EUR";/);
values.set('sehviaAccountingModeV1', 'api');
values.set('sehviaAccountingApiConfigV1', JSON.stringify({ url: 'https://api.example.test/invoices', token: 'test-token', automatic: true }));
(async () => {
  navigator.onLine = false;
  await assert.rejects(bridge.send(record), /Offline/);
  navigator.onLine = true;
  response = { status: 401, ok: false };
  await assert.rejects(bridge.send(record), /Bearer-Token erneuern/);
  response = { status: 200, ok: true };
  assert.equal((await bridge.send(record)).state, 'sent');
  assert.equal((await bridge.send(record)).state, 'already-sent');
  assert.equal(calls, 2);
  await window.sehviaAccountingFinalize('order-1');
  assert.equal(calls, 2);
  console.log('accounting-bridge: records, DATEV, offline, token and idempotency ok');
})().catch(error => { console.error(error); process.exitCode = 1; });
