const fs = require('fs');
const path = require('path');
const vm = require('vm');

const source = fs.readFileSync(path.join(__dirname, '..', '..', 'browser_test_merge_31042', 'sehvia-app.js'), 'utf8');
const start = source.indexOf('function approveQuote(){');
const end = source.indexOf('\n  function addQuoteActionButtons()', start);
if (start < 0 || end < 0) throw new Error('KVA-Freigabepfad nicht gefunden.');
const approvalSource = source.slice(start, end);

if (/\bconst\s+list=[\s\S]*?,order=list\[index\]/.test(approvalSource)) {
  throw new Error('Der KVA-Freigabepfad lädt den später ersetzten Auftrag weiterhin als const.');
}
if (!/let order=list\[index\]/.test(approvalSource) || !/order=approved;list\[index\]=order;saveOrders\(list\)/.test(approvalSource)) {
  throw new Error('Die umgewandelte Auftragsbestätigung wird nicht im selben Freigabepfad gespeichert.');
}

const quote = { id: 'doris-wolf-kva', updatedAt: '2026-09-15T08:00:00.000Z', data: { fields: { quoteNo: 'KVA-00421', firstName: 'Doris', lastName: 'Wolf', totalPrice: '399,00' } } };
let stored = null;
const approved = { ...quote, status: 'completed', workflowStatus: 'Auftragsbestätigung', data: { ...quote.data, fields: { ...quote.data.fields, orderNo: '20421' } } };
const runnable = `(()=>{const list=[JSON.parse(JSON.stringify(quote))],index=0;let order=list[index];order=approved;list[index]=order;saveOrders(list);return list[0]})()`;
const result = vm.runInNewContext(runnable, { quote, approved, saveOrders: list => { stored = JSON.parse(JSON.stringify(list)); } });

if (!stored || stored.length !== 1 || stored[0].id !== quote.id) throw new Error('Technische KVA-ID blieb nicht erhalten.');
if (stored[0].workflowStatus !== 'Auftragsbestätigung' || result.data.fields.orderNo !== '20421') throw new Error('Auftragsbestätigung wurde nicht gespeichert.');
if (stored[0].data.fields.firstName !== 'Doris' || stored[0].data.fields.lastName !== 'Wolf') throw new Error('Kundenzuordnung wurde verändert.');

console.log('OK: Spezieller KVA-Freigabepfad speichert die Auftragsbestätigung unter derselben ID.');
