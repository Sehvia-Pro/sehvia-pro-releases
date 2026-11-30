const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..', '..');
const app = fs.readFileSync(path.join(root, 'browser_test_merge_31042', 'sehvia-app.js'), 'utf8');
const index = fs.readFileSync(path.join(root, 'browser_test_merge_31042', 'index.html'), 'utf8');

assert.match(app, /window\.sehviaPrepareDraftDeletion=prepareDraftDeletion/);
assert.match(app, /ist noch nicht in der Kundenkartei gespeichert/);
assert.match(app, /ist bereits in der Kundenkartei gespeichert/);
assert.match(app, /appendStandaloneRefraction\(existing,fields\)/);
assert.match(app, /source:'draft-deletion'/);
assert.match(app, /Gespeicherte Refraktionen/);
assert.match(app, /refractionStarterOrders\(context\.id\)\.find/);
assert.match(index, /await window\.sehviaPrepareDraftDeletion\(order\)/);
assert.match(index, /await saveOrders\(getOrders\(\)\.filter/);
assert.match(app, /async function moveOrderToRecycleBin\(id\)/);
assert.match(app, /await prepareDraftDeletion\(existing\[index\]\)/);
assert.ok(app.indexOf('await prepareDraftDeletion(existing[index])') < app.indexOf("all[index]={...saved,recycleBin:meta}"), 'Refraktion muss vor dem Verschieben in den Papierkorb gesichert werden');
assert.match(app, /function isDraftWorkflow\(order\)/);
assert.match(app, /orderWorkflow\(order\)==='Entwurf'/);
assert.doesNotMatch(app, /prepareDraftDeletion[\s\S]{0,1800}(?:nextOrderNo|allocatePublicNumber\('order')/);

console.log('draft-delete-refraction-preservation: ok');
