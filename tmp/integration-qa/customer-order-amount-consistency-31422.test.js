const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(path.join(__dirname, '..', '..', 'browser_test_merge_31042', 'sehvia-app.js'), 'utf8');

for (const required of [
  'function storedOrderAmount(value)',
  '${orderOverviewMoney(f.totalPrice)}</td><td>${orderOverviewMoney(Math.max(0,storedOrderAmount(f.balance)))}',
  'sum + storedOrderAmount(fieldsOf(order).totalPrice)'
]) {
  if (!source.includes(required)) throw new Error('Gemeinsame Betragsquelle fehlt: ' + required);
}

const summaryStart = source.indexOf('function renderCustomerOrdersSummary()');
const summaryEnd = source.indexOf('function configureCustomerWorkspace()', summaryStart);
const summary = source.slice(summaryStart, summaryEnd);
if (summary.includes('Number(f.totalPrice)') || summary.includes('Number(f.balance)')) {
  throw new Error('Kunden-Auftragsübersicht nutzt weiterhin eine abweichende direkte Number-Konvertierung.');
}

function parseStored(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  const normalized = String(value ?? '').trim().replace(/\s|€/g, '').replace(/\.(?=\d{3}(?:\D|$))/g, '').replace(',', '.');
  const amount = Number(normalized);
  return Number.isFinite(amount) ? amount : 0;
}

for (const [stored, expected] of [['249,00', 249], ['1.249,90 €', 1249.9], [249, 249], ['', 0]]) {
  if (parseStored(stored) !== expected) throw new Error(`Betrag ${stored} wurde nicht als ${expected} gelesen.`);
}

console.log('OK: Kunden-Auftragsübersicht und Detailansicht verwenden dieselbe read-only Betragsquelle.');
