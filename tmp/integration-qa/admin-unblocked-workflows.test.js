'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const domain = require('../../browser_test_merge_31042/sehvia-domain.js');

const root = path.resolve(__dirname, '..', '..');
const html = fs.readFileSync(path.join(root, 'browser_test_merge_31042', 'index.html'), 'utf8');
const app = fs.readFileSync(path.join(root, 'browser_test_merge_31042', 'sehvia-app.js'), 'utf8');

test('Druck- und Rechnungswege werden nicht mehr global von fachlichen Reparaturwarnungen umwickelt', () => {
  assert.doesNotMatch(app, /__sehviaRepairSignGate/);
  assert.match(app, /function installGlobalPrintChooserValidationGate\(\)\{\s*return true;\s*\}/);
  assert.match(app, /openInvoice=function\(id\).*hasHistoricalInvoice/);
  assert.doesNotMatch(app, /Eine Rechnung kann erst nach der namentlichen Freigabe/);
});

test('der aktive Auftragsdruck startet ohne fachliches Abschlussgate und ohne Rücknavigation', () => {
  const active = app.slice(app.lastIndexOf('installOrderConfirmationPrint=function'), app.indexOf('installWorkshopPrismOutput();', app.lastIndexOf('installOrderConfirmationPrint=function')));
  assert.match(active, /refreshPrintData/);
  assert.doesNotMatch(active, /sehviaValidationGate|confirm\(|show\('finish'\)|sehviaFocusValidationGateBlock/);
  const openCompleted = html.slice(html.indexOf('function openCompleted'), html.indexOf('function newOrderForCustomer'));
  assert.match(openCompleted, /if\(printNow\)\{refreshPrintData\(\);setTimeout\(\(\)=>window\.print\(\),50\)\}/);
  assert.doesNotMatch(openCompleted, /sehviaValidationGate|focusValidationGateBlock/);
});

test('KVA kann mit einem einzigen Admin-Dialog in jeden regulären Zielstatus übernommen werden', () => {
  assert.match(html, /current==='Kostenvoranschlag'&&api\?\.isRegularOrder\(next\).*quote-approval/);
  assert.match(html, /current==='Kostenvoranschlag'\)catalog\.filter\(status=>api\?\.isRegularOrder\(status\)\)/);
  assert.match(app, /openQuoteApproval\(id,targetStatus='Auftragsbestätigung',afterAction=''\)/);
  assert.match(app, /if\(domainApi\(\)\.isRegularOrder\(canonical\)\)\{openQuoteApproval\(id,canonical\);return true\}/);
  assert.match(app, /for\(let step=start\+1;step<=end;step\+\+\)approved=domainStatusTransition/);
  assert.doesNotMatch(html, /if\(!needsReason\)/);
  assert.match(html, /renderCustomerHistory.*renderCustomerOrdersSummary.*renderDashboard.*renderBusinessCenter/);
});

test('direkte KVA-Adminfreigabe erreicht den gewählten späteren Status ohne zweite Bestätigung', () => {
  const at = '2026-08-24T12:00:00.000Z';
  const quote = domain.normalizeOrder({
    id: 'admin-kva-target', workflowStatus: 'Kostenvoranschlag', status: 'draft', updatedAt: at,
    data: { fields: { workflowStatus: 'Kostenvoranschlag', quoteNo: 'KVA-00991', customerNo: 'K-7', totalPrice: '399.00' } }
  });
  let order = domain.transitionOrder(quote, 'Auftragsbestätigung', {
    operationId: 'admin-kva-approved', action: 'quote-approved', approvedBy: 'Jennifer Gruhne', actor: 'Jennifer Gruhne',
    actorUserId: 'admin-jennifer-gruhne', actorRole: 'Administratorin', sourceMask: 'Statusdialog', reason: 'Fachlich bestätigt – keine Begründung angegeben.', at, records: [quote]
  });
  ['Bestellt', 'Fertigung', 'Abholbereit', 'Versand'].forEach((status, index) => {
    order = domain.transitionOrder(order, status, {
      operationId: `admin-kva-followup-${index}`, action: 'status-selected', actor: 'Jennifer Gruhne',
      actorUserId: 'admin-jennifer-gruhne', actorRole: 'Administratorin', sourceMask: 'Statusdialog', reason: 'Fachlich bestätigt – keine Begründung angegeben.', at
    });
  });
  assert.equal(domain.getWorkflowStatus(order), 'Versand');
  assert.equal(order.id, quote.id);
  assert.equal(order.data.fields.quoteNo, 'KVA-00991');
  assert.ok(order.data.fields.orderNo);
  assert.equal(order.auditTrail.filter(event => ['quote-approved', 'status-selected'].includes(event.action)).length, 5);
});

test('Rechnungsklick auf KVA führt nach derselben Freigabe direkt zur Rechnung', () => {
  assert.match(app, /openQuoteApproval\(order\.id,'Auftragsbestätigung','invoice'\)/);
  assert.match(app, /if\(afterAction==='invoice'\)\{setTimeout\(\(\)=>openInvoice\(order\.id\),0\);return\}/);
  assert.match(app, /if\(action==='invoice'&&selected==='Kostenvoranschlag'\)\{openQuoteApproval\(entry\.id,'Auftragsbestätigung','invoice'\)/);
});

test('einmalige fachliche Abschlussfreigabe bleibt fingerprintgebunden, technische Fehler bleiben hart', () => {
  assert.match(html, /hasProfessionalApproval\(order,approvalInput\)/);
  assert.match(html, /items\.filter\(item=>!item\.ok&&item\.level==='hard'\)/);
  assert.match(html, /latestAssessment\.technical\.length/);
  assert.match(app, /validatedStoredInvoice\(order,saved\)/);
  assert.match(app, /ensureInvoiceIdentity/);
  assert.match(app, /validateInvoicePositions/);
});
