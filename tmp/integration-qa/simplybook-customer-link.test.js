const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..', '..');
const source = fs.readFileSync(path.join(root, 'browser_test_merge_31042', 'sehvia-app.js'), 'utf8');
const start = source.indexOf('function simplyCustomerMatch(');
const end = source.indexOf('\n  async function syncSimplyBookClients', start);
assert.ok(start >= 0 && end > start, 'Zuordnungsfunktion wurde nicht gefunden');
const context = { text: value => String(value ?? ''), duplicateCustomerBirthKey: value => String(value ?? '') };
vm.runInNewContext(source.slice(start, end) + '\nthis.match = simplyCustomerMatch; this.suggest = simplyNameSuggestion;', context);

const masters = [
  { id: 'K-1', firstName: 'Virginia', lastName: 'Gruhne', email: 'kontakt@sehvia.com', phone: '034100000', simplyBookClientId: '11' },
  { id: 'K-2', firstName: 'Beate', lastName: 'Lauk', email: 'kontakt@sehvia.com', phone: '+49 341 3013363' }
];

test('gemeinsame E-Mail-Adresse verknüpft keinen falschen Kunden', () => {
  const result = context.match(masters, { firstName: 'Beate', lastName: 'Lauk', email: 'kontakt@sehvia.com', phone: '+49 341 3013363', simplyBookClientId: '22' });
  assert.equal(result.id, 'K-2');
});

test('abweichender Name verwirft eine alte falsche SimplyBook-ID-Zuordnung', () => {
  const result = context.match(masters, { firstName: 'Beate', lastName: 'Lauk', email: 'kontakt@sehvia.com', phone: '+49 341 3013363', simplyBookClientId: '11' });
  assert.equal(result.id, 'K-2');
});

test('mehrdeutige gemeinsame E-Mail ohne weitere Identität erzeugt keine Zuordnung', () => {
  const result = context.match(masters, { email: 'kontakt@sehvia.com' });
  assert.equal(result, null);
});

test('vertauschte Namensreihenfolge bietet den eindeutigen Bestandskunden an', () => {
  const suggestion = context.suggest([{ id: 'K-3', firstName: 'Ingrid', lastName: 'Starke', birth: '01.02.1950' }], { firstName: 'Starke', lastName: 'Ingrid', birth: '01.02.1950' });
  assert.equal(suggestion.id, 'K-3');
  assert.equal(context.suggest([{ id: 'K-3', firstName: 'Ingrid', lastName: 'Starke', birth: '01.02.1950' }], { firstName: 'Starke', lastName: 'Ingrid', birth: '03.04.1960' }), null);
});

test('Terminaktionen verwenden die gespeicherte technische Verknüpfung', () => {
  assert.match(source, /booking\.customerMasterId=assigned\?\.id\|\|''/);
  assert.match(source, /masters\.find\(master=>String\(master\.id\)===String\(booking\.customerMasterId\)\)\|\|simplyCustomerMatch/);
  assert.match(source, /search\.value=masterId/);
});
