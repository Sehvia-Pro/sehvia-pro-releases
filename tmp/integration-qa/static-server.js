'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../../browser_test_merge_31042');
const port = Number(process.argv[2] || 8772);
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml' };

function invoiceCockpitFixturePage() {
  const customers = [
    { id: 'K-1', customerNo: 'K-1', firstName: 'Anna', lastName: 'Eins', email: 'anna@example.de', phone: '0176 12345678' },
    { id: 'K-2', customerNo: 'K-2', firstName: 'Berta', lastName: 'Zwei', email: 'berta@example.de', phone: '+49 171 2345678' },
    { id: 'K-3', customerNo: 'K-3', firstName: 'Carla', lastName: 'Drei', email: '', phone: '' },
    { id: 'K-4', customerNo: 'K-4', firstName: 'Dora', lastName: 'Vier', email: 'ungueltig@', phone: 'keine Nummer' }
  ];
  const order = ({ id, invoiceNo, orderNo, customerNo, firstName, lastName, date, dueDate, gross, paid, status, plan = null, invoiceCustomerNo = customerNo }) => ({
    id,
    status: 'completed',
    workflowStatus: status === 'Bezahlt' ? 'Bezahlt' : 'Ausgeliefert',
    createdAt: `${date}T08:00:00.000Z`,
    updatedAt: `${date}T09:00:00.000Z`,
    data: { schemaVersion: 34, recordId: id, checks: {}, results: {}, fields: {
      orderNo, customerNo, customerMasterId: customerNo, firstName, lastName,
      email: customers.find(item => item.customerNo === customerNo)?.email || '',
      phone: customers.find(item => item.customerNo === customerNo)?.phone || '',
      date, totalPrice: String(gross), balance: String(Math.max(0, gross - paid)),
      invoiceJson: JSON.stringify({ invoiceNo, customerNo: invoiceCustomerNo, customerName: `${firstName} ${lastName}`, invoiceDate: date, dueDate, items: [{ description: 'Optische Versorgung', quantity: 1, unitPrice: gross, vat: 19 }] }),
      papierkramInvoiceCsvJson: JSON.stringify({ 'Rechnungsnr.': invoiceNo, Datum: date, Fälligkeitsdatum: dueDate, Brutto: String(gross).replace('.', ','), Bezahlt: String(paid).replace('.', ','), Status: status }),
      paymentPlanJson: plan ? JSON.stringify(plan) : ''
    } }
  });
  const orders = [
    order({ id: 'qa-o1', invoiceNo: 'R-100', orderNo: 'A-10', customerNo: 'K-1', firstName: 'Anna', lastName: 'Eins', date: '2026-08-01', dueDate: '01.09.2026', gross: 100, paid: 0, status: 'Unbezahlt' }),
    order({ id: 'qa-o2', invoiceNo: 'R-101', orderNo: 'A-11', customerNo: 'K-1', firstName: 'Anna', lastName: 'Eins', date: '2026-08-02', dueDate: '02.09.2026', gross: 200, paid: 50, status: 'Teilbezahlt', plan: { count: 3, schedule: [{ dueDate: '2026-09-02', amount: 50 }] } }),
    order({ id: 'qa-o3', invoiceNo: 'R-102', orderNo: 'A-12', customerNo: 'K-2', firstName: 'Berta', lastName: 'Zwei', date: '2026-07-01', dueDate: '10.07.2026', gross: 300, paid: 300, status: 'Bezahlt' }),
    order({ id: 'qa-o4', invoiceNo: 'R-103', orderNo: 'A-13', customerNo: 'K-3', firstName: 'Carla', lastName: 'Drei', date: '2026-06-01', dueDate: '10.06.2026', gross: 400, paid: 0, status: 'Unbezahlt' }),
    order({ id: 'qa-o5', invoiceNo: 'R-104', orderNo: 'A-14', customerNo: 'K-2', firstName: 'Berta', lastName: 'Zwei', date: '2026-05-01', dueDate: '10.05.2026', gross: 50, paid: 0, status: 'Storniert' }),
    order({ id: 'qa-o6', invoiceNo: 'R-105', orderNo: 'A-15', customerNo: 'K-4', firstName: 'Dora', lastName: 'Vier', date: '2026-08-03', dueDate: '03.09.2026', gross: 80, paid: 0, status: 'Unbezahlt' }),
    order({ id: 'qa-o7', invoiceNo: 'R-106', orderNo: 'A-16', customerNo: 'K-1', firstName: 'Anna', lastName: 'Eins', date: '2026-08-04', dueDate: '04.09.2026', gross: 90, paid: 0, status: 'Unbezahlt', invoiceCustomerNo: 'K-2' })
  ];
  return `<!doctype html><meta charset="utf-8"><title>Rechnungscockpit QA</title><script>
  localStorage.clear();sessionStorage.clear();
  localStorage.setItem('sehviaRecoveryResolved31046V1','1');
  localStorage.setItem('sehviaPapierkramImport20260820V1','qa-skip');
  localStorage.setItem('sehviaOneDriveConfigV1',JSON.stringify({autoSync:false,refreshToken:'',passphrase:''}));
  localStorage.setItem('sehviaCustomerMastersV1',${JSON.stringify(JSON.stringify(customers))});
  const request=indexedDB.deleteDatabase('SehViaHausbesuchDB');
  request.onsuccess=request.onerror=request.onblocked=()=>{
    const open=indexedDB.open('SehViaHausbesuchDB',1);
    open.onupgradeneeded=()=>open.result.createObjectStore('kv',{keyPath:'key'});
    open.onsuccess=()=>{const db=open.result,tx=db.transaction('kv','readwrite');tx.objectStore('kv').put({key:'orders',value:${JSON.stringify(orders)}});tx.oncomplete=()=>{db.close();location.replace('/')};tx.onerror=()=>document.body.textContent='QA-Daten konnten nicht gespeichert werden.'};
  };
  </script>`;
}

http.createServer((request, response) => {
  const pathname = decodeURIComponent(new URL(request.url, `http://127.0.0.1:${port}`).pathname);
  if (pathname === '/qa-resolve-recovery') {
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    response.end('<!doctype html><meta charset="utf-8"><script>localStorage.setItem("sehviaRecoveryResolved31046V1","1");localStorage.setItem("sehviaPapierkramImport20260820V1","qa-skip");localStorage.setItem("sehviaOneDriveConfigV1",JSON.stringify({autoSync:false,refreshToken:"",passphrase:""}));location.replace("/")</script>');
    return;
  }
  if (pathname === '/qa-invoice-cockpit') {
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    response.end(invoiceCockpitFixturePage());
    return;
  }
  const target = path.resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
  if (!target.startsWith(root + path.sep) && target !== root) {
    response.writeHead(403).end('Forbidden');
    return;
  }
  fs.readFile(target, (error, content) => {
    if (error) {
      response.writeHead(error.code === 'ENOENT' ? 404 : 500).end(error.code || 'Error');
      return;
    }
    response.writeHead(200, { 'Content-Type': types[path.extname(target).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    response.end(content);
  });
}).listen(port, '127.0.0.1', () => process.stdout.write(`READY ${port}\n`));
