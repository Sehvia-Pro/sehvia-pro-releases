const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..', '..');
const core = require(path.join(root, 'browser_test_merge_31042', 'sehvia-invoice-cockpit-core.js'));
const indexSource = fs.readFileSync(path.join(root, 'browser_test_merge_31042', 'index.html'), 'utf8');

function input(overrides = {}) {
  return {
    totalPrice: 750,
    deposit: 100,
    handoverAmount: 50,
    deliveryDate: '2026-09-15',
    monthlyCount: 6,
    dueDay: 15,
    firstRateMonth: '2026-10',
    orderId: 'order-1',
    orderNo: '10147-1',
    customerId: 'customer-1',
    customerNo: 'K-00204',
    customerName: 'Test Kundin',
    bankSnapshot: core.bankConfig(),
    createdAt: '2026-08-28T10:00:00.000Z',
    ...overrides
  };
}

test('unbestätigte Pläne bleiben Entwurf', () => {
  const plan = core.buildInstallmentPlan(input());
  assert.equal(plan.state, 'DRAFT_LEGAL_REVIEW');
  assert.equal(plan.productionEligible, false);
});

test('bewusste Bestätigung erzeugt eine finale dokumentierte Version', () => {
  const plan = core.createInstallmentPlanVersion(null, input({ finalConfirmed: true, finalizedBy: 'Jennifer Gruhne' }));
  assert.equal(plan.state, 'FINAL_CONFIRMED');
  assert.equal(plan.productionEligible, true);
  assert.equal(plan.finalizedBy, 'Jennifer Gruhne');
  assert.equal(plan.finalizedAt, '2026-08-28T10:00:00.000Z');
  assert.equal(plan.totalPaymentsCents, 75000);
  assert.equal(plan.schedule.reduce((sum, row) => sum + row.amountCents, 0) + plan.depositCents, 75000);
});

test('neue Version verändert die vorherige finale Version nicht', () => {
  const first = core.createInstallmentPlanVersion(null, input({ finalConfirmed: true }));
  const snapshot = JSON.stringify(first);
  const second = core.createInstallmentPlanVersion(first, input({ finalConfirmed: true, handoverAmount: 100 }));
  assert.equal(second.version, 2);
  assert.equal(second.history.length, 1);
  assert.equal(JSON.stringify(first), snapshot);
  assert.notEqual(second.integrityProof, first.integrityProof);
});

test('Oberfläche speichert und druckt ausdrücklich final', () => {
  assert.match(indexSource, /Final speichern und drucken/);
  assert.match(indexSource, /finalConfirmed:\$\('#paymentPlanConfirmed'\)/);
  assert.match(indexSource, /plan\.state!==\'FINAL_CONFIRMED\'/);
  assert.match(indexSource, /Dokumentationsvorlage – keine Rechtsberatung/);
  assert.doesNotMatch(indexSource, /Entwurf speichern und Vorschau drucken/);
});

test('finaler Druck entfernt den Entwurfskasten und erklärt Zahlungsverzug korrekt', () => {
  assert.match(indexSource, /if\(isFinal\).*replace\(\/<div class="warning">/);
  assert.match(indexSource, /nicht allein durch das Ausbleiben einer einzelnen Rate automatisch sofort fällig/);
  assert.match(indexSource, /gesetzlichen Verzugsregelungen/);
  assert.match(indexSource, /erforderliche Zahlungsfrist erfolglos abgelaufen/);
});
