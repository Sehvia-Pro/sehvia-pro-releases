const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const html = fs.readFileSync('browser_test_merge_31042/index.html', 'utf8');

test('Abschluss eines Entwurfs setzt als bewusste Standardaktion Auftragsbestätigung', () => {
  assert.match(html, /currentStatus==='Entwurf'&&val\('workflowStatus'\)==='Entwurf'.*statusInput\.value='Auftragsbestätigung'/s);
  assert.match(html, /workflowOf\(previous\)==='Entwurf'&&requestedStatus==='Entwurf'\?'Auftragsbestätigung':requestedStatus/);
});

test('eigener Autosave verwirft eine geöffnete Fachfreigabe nicht mehr über updatedAt', () => {
  const override = html.slice(html.indexOf('requestProfessionalApproval=function'), html.indexOf('function clearProfessionalReview'));
  assert.ok(override.length > 100);
  assert.doesNotMatch(override, /latest\.updatedAt|openedOrder\.updatedAt|Der Auftrag wurde inzwischen geändert/);
  assert.match(override, /createProfessionalApproval\(latest,approvalInput\)/);
});

test('bereits feldbezogen bestätigte fachliche Abweichungen werden beim Abschluss anerkannt', () => {
  assert.match(html, /fieldReviewConfirmed=validation\.professionalReviewOk&&validation\.mixedSignReviewOk&&optional\.length===0/);
  assert.match(html, /fieldReviewConfirmed\|\|!!\(order&&sehviaDomain\(\)\?\.hasProfessionalApproval/);
});

test('erfolgreiche Umwandlung liest den zentral gespeicherten Status zurück', () => {
  assert.match(html, /\$\('#workflowStatus'\)\.value=api\.getWorkflowStatus\(entry\)/);
  assert.match(html, /renderOrders\(\).*renderCustomerHistory/s);
});
