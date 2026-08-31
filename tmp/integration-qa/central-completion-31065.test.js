const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..', '..');
const html = fs.readFileSync(path.join(root, 'browser_test_merge_31042', 'index.html'), 'utf8');
const app = fs.readFileSync(path.join(root, 'browser_test_merge_31042', 'sehvia-app.js'), 'utf8');
const domain = require(path.join(root, 'browser_test_merge_31042', 'sehvia-domain.js'));

function sourceHas(value) {
  assert.ok(html.includes(value), `index.html fehlt: ${value}`);
}

test('zentraler Abschlussdialog bündelt Hinweise und besitzt genau eine primäre Aktion', () => {
  sourceHas("id='completionOverlay'");
  sourceHas('Technisch zwingend zu korrigieren');
  sourceHas('Fachlich zu prüfen');
  sourceHas('Optionale Information');
  sourceHas('Bereits für diesen unveränderten Stand bestätigt');
  sourceHas('Fachlich geprüft und Auftrag abschließen');
  assert.equal((html.match(/id="completionConfirm"/g) || []).length, 1);
  assert.match(html, /max-height:94vh;overflow:auto/);
});

test('Abschluss bleibt benutzerinitiiert, idempotent und ohne automatische Feldnavigation', () => {
  sourceHas("const id=String(currentOrderId||Date.now()),key='complete:'+id;if(!beginOrderAction(key))return");
  sourceHas('completionReturnContext=true;closeCompletionDialog();show(jump.dataset.completionPanel)');
  sourceHas("if(jump){");
  sourceHas("else if(event.target===overlay)closeCompletionDialog()");
  assert.doesNotMatch(app, /button\.id==='completeOrder'.*QUOTE_STATUS/);
  assert.doesNotMatch(app, /\(button\.id==='completeOrder'\|\|button\.id==='createInvoice'\)/);
});

test('Begründung ist in Abschluss, Fachfreigabe und KVA optional', () => {
  sourceHas('Begründung <span class="small">(optional)</span>');
  sourceHas('Fachlich bestätigt – keine Begründung angegeben.');
  assert.doesNotMatch(html, /Bitte die fachliche Entscheidung begründen/);
  assert.doesNotMatch(app, /Bitte die Freigabe begründen/);
  assert.doesNotMatch(html + app, /Begründung \*/);
  assert.match(app, /const auditReason=reason\|\|'Fachlich bestätigt – keine Begründung angegeben\.'/);
});

test('Jennifer Gruhne ist vorausgewählt, aber Freigabe entsteht nur im Klickpfad', () => {
  sourceHas('<option value="admin-jennifer-gruhne" selected>Jennifer Gruhne · Administratorin</option>');
  sourceHas("confirm.onclick=()=>saveCentralCompletion(overlay._assessment)");
  sourceHas("approvedBy:'Jennifer Gruhne'");
  sourceHas("approverUserId:'admin-jennifer-gruhne'");
  sourceHas("sourceMask:'Auftragsabschluss'");
  const openBlock = html.match(/function openCompletionDialog\([\s\S]*?\nfunction saveCentralCompletion/)?.[0] || '';
  assert.doesNotMatch(openBlock, /createProfessionalApproval/);
});

test('fachliche Freigabe mit leerer Begründung ist auditierbar und fingerprint-stabil', () => {
  const base = domain.normalizeOrder({
    id: 'order-central-1',
    workflowStatus: 'Auftragsbestätigung',
    status: 'completed',
    data: { fields: { orderNo: 'A-90001', customerNo: 'K-1' } }
  });
  const input = {
    conflictType: 'order-completion-review',
    values: { fingerprint: 'values-a' },
    previousStatus: 'Entwurf',
    newStatus: 'Auftragsbestätigung',
    approvedBy: 'Jennifer Gruhne',
    approverUserId: 'admin-jennifer-gruhne',
    identityConfirmed: true,
    confirmed: true,
    reason: '',
    sourceMask: 'Auftragsabschluss',
    appVersion: '3.10.66',
    operationId: 'completion-approval-1',
    at: '2026-08-24T12:00:00.000Z'
  };
  const approved = domain.createProfessionalApproval(base, input);
  assert.equal(approved.professionalApprovals.length, 1);
  assert.equal(approved.professionalApprovals[0].reason, 'Fachlich bestätigt – keine Begründung angegeben.');
  assert.ok(domain.hasProfessionalApproval(approved, { ...input, previousStatus: 'Auftragsbestätigung' }));
  assert.equal(domain.hasProfessionalApproval(approved, { ...input, values: { fingerprint: 'values-b' } }), false);
  assert.equal(domain.getWorkflowStatus(approved), 'Auftragsbestätigung');
});

test('nur technische Integritätsfehler bleiben hart; fachliche Hinweise sind gesammelt freigebbar', () => {
  sourceHas("const technicalHardValidationNames=new Set(['Kundenidentität','Technische Datenintegrität','Technische Eingabeprüfung','Prisma','Datenspeicherung'])");
  sourceHas("{name:'Dublettenprüfung',ok:duplicate.ok,level:'review'");
  sourceHas("confirm.hidden=assessment.technical.length>0");
  sourceHas("const reviewed=[...latestAssessment.professional,...latestAssessment.optional]");
  sourceHas("completionApproved)return {allowed:true,reason:'completion-approved'");
});

test('bewusster Abschluss wandelt einen Entwurf in Auftragsbestätigung um und lässt spätere Status unverändert', () => {
  sourceHas("wasDraft&&requestedStatus==='Entwurf'?'Auftragsbestätigung':requestedStatus");
  sourceHas('if(selectedStatus!==current)');
  sourceHas("$('#workflowStatus').value=api.getWorkflowStatus(entry)");
  sourceHas("const quoteConversion=!!(originalPrevious&&api.getWorkflowStatus(originalPrevious)==='Kostenvoranschlag')");
  assert.doesNotMatch(html, /saveCentralCompletion[\s\S]*?selectedStatus\s*=\s*['\"]Ausgeliefert['\"]/);
  assert.doesNotMatch(html, /saveCentralCompletion[\s\S]*?selectedStatus\s*=\s*['\"]Bezahlt['\"]/);
});

test('Abbrechen und technische Fehler bleiben im Dialog; Erfolg schließt mit eindeutiger Meldung', () => {
  sourceHas("$('#completionCancel').onclick=closeCompletionDialog");
  sourceHas('Der Entwurf wurde als Auftrag gespeichert.');
  sourceHas('Der Auftrag konnte technisch nicht gespeichert werden.');
  sourceHas('closeCompletionDialog();showCompletionSuccess(');
  sourceHas("overlay.hidden=false;overlay.style.display='grid'");
});

test('fachliche Abschlussfreigabe bleibt bei systemischer Nummern- und Statusvergabe gültig', () => {
  sourceHas("signatureRelevantFieldIds.filter(id=>id!=='orderNo')");
  const fingerprintBlock = html.match(/function completionFingerprint\(items\)[\s\S]*?\n}/)?.[0] || '';
  assert.doesNotMatch(fingerprintBlock, /status:val\('workflowStatus'\)/);
  assert.doesNotMatch(fingerprintBlock, /orderFingerprint\(\)/);
});

test('Rechnung lädt nach dem Abschluss vorrangig den gespeicherten Auftrag', () => {
  const source = app.match(/function invoiceOrder\(id\)\{[\s\S]*?\n  \}/)?.[0] || '';
  assert.ok(source, 'invoiceOrder konnte nicht aus dem aktuellen App-Code gelesen werden');
  const saved = { id: 'saved-4711', status: 'completed', workflowStatus: 'Auftragsbestätigung', data: { fields: { orderNo: '10471' } } };
  const invoiceOrder = Function('currentOrderId', 'getOrders', 'state', `${source};return invoiceOrder;`)(
    saved.id,
    () => [saved],
    () => ({ recordId: saved.id, fields: { orderNo: 'LIVE-DRAFT' } })
  );
  assert.equal(invoiceOrder(null), saved);
  assert.equal(invoiceOrder(saved.id), saved);
  assert.equal(invoiceOrder(null).status, 'completed');
});

test('Rechnungserstellung übergibt die aktuelle Auftrags-ID und nennt reale technische Fehler', () => {
  assert.match(app, /openInvoice\(typeof currentOrderId!=='undefined'\?currentOrderId:null\)/);
  assert.doesNotMatch(app, /openInvoice\(null\).*Bitte den Auftrag zunächst speichern und erneut versuchen/);
  assert.match(app, /Die Rechnung konnte nicht geöffnet werden: /);
});
