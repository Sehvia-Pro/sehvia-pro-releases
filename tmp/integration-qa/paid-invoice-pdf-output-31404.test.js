'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const source=fs.readFileSync(path.resolve(__dirname,'../../browser_test_merge_31042/sehvia-app.js'),'utf8');

const snapshot=source.match(/function paidInvoiceOutputSnapshot\(\)[^\r\n]+/)?.[0]||'';
const finish=source.match(/function finishInvoice\(action\)[^\r\n]+/)?.[0]||'';
assert.match(snapshot,/orderWorkflow\(activeInvoiceOrder\)!=='Bezahlt'/,'Sonderweg darf ausschließlich für bezahlte Aufträge gelten');
assert.match(snapshot,/invoiceJson/,'bezahlte Rechnung muss vorrangig aus dem gespeicherten historischen Snapshot stammen');
assert.match(snapshot,/invoiceIdentity\?\.snapshot/,'ein vorhandener unveränderlicher Identitätssnapshot muss als Fallback lesbar sein');
assert.match(snapshot,/validatedStoredInvoice/,'gespeicherte Kunden- und Rechnungszuordnung muss geprüft bleiben');
assert.doesNotMatch(snapshot,/saveOrderContent|saveOrders|saveInvoice/,'reine Ausgabe eines bezahlten Auftrags darf nichts schreiben');
assert.match(snapshot,/reconstructedPaidInvoice/,'Altaufträge ohne Snapshot müssen bei bestehender Rechnungsnummer read-only ausgabefähig sein');
assert.match(finish,/if\(paidSnapshot\)data=paidSnapshot;else if\(!saveInvoice\(data\)\)return/,'nur nicht bezahlte Rechnungen dürfen den bisherigen Speicherweg verwenden');
assert.match(finish,/composeEmailWithPdf\(data\.email[\s\S]*invoiceDocument\(data\)\)/,'derselbe unveränderte Snapshot muss als E-Mail-PDF verwendet werden');
assert.match(finish,/printInvoice\(data\)/,'derselbe unveränderte Snapshot muss gedruckt beziehungsweise als PDF ausgegeben werden');
console.log('paid-invoice-pdf-output-31404: ok');
