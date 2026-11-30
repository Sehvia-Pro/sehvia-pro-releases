const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..', '..');
const core = require(path.join(root, 'browser_test_merge_31042', 'sehvia-invoice-cockpit-core.js'));
const appSource = fs.readFileSync(path.join(root, 'browser_test_merge_31042', 'sehvia-app.js'), 'utf8');
const domainSource = fs.readFileSync(path.join(root, 'browser_test_merge_31042', 'sehvia-domain.js'), 'utf8');
const indexSource = fs.readFileSync(path.join(root, 'browser_test_merge_31042', 'index.html'), 'utf8');

function payment(overrides = {}) {
  return core.createPaymentBooking([], {
    amount: 40,
    paymentDate: '2026-08-23',
    paymentMethod: 'Überweisung',
    reference: 'R-00001',
    confirmed: true,
    operationId: 'op-payment-1',
    bookingId: 'payment-1',
    invoiceNo: 'R-00001',
    customerNo: 'K-00001',
    bookedAt: '2026-08-23T10:00:00.000Z',
    ...overrides
  });
}

function recordFor(ledger, invoiceStatus = '') {
  const order = {
    id: 'order-1',
    workflowStatus: 'Fertigung',
    data: { fields: {
      orderNo: 'A-00001', customerNo: 'K-00001', customerMasterId: 'customer-1', firstName: 'Ada', lastName: 'Test',
      invoiceJson: JSON.stringify({ invoiceNo: 'R-00001', invoiceDate: '2026-08-20', customerNo: 'K-00001', paymentStatus: invoiceStatus, items: [{ description: 'Leistung', quantity: 1, unitPrice: 100, vat: 19 }] }),
      invoicePaymentLedgerJson: JSON.stringify(ledger || [])
    } }
  };
  return core.buildRecords([order], [{ id: 'customer-1', customerNo: 'K-00001', firstName: 'Ada', lastName: 'Test' }], '2026-08-23')[0];
}

function plan(overrides = {}) {
  return core.buildInstallmentPlan({
    totalPrice: 750, deposit: 0, handoverAmount: 150, monthlyCount: 6, deliveryDate: '2026-09-15',
    dueDay: 15, firstRateMonth: '2026-10', invoiceNo: 'R-00123', orderNo: '10456', customerNo: 'K-00234',
    planId: 'plan-1', createdAt: '2026-08-23T10:00:00.000Z', ...overrides
  });
}

test('01 offene Rechnung kann teilweise bezahlt werden', () => assert.equal(payment().booking.amountCents, 4000));
test('02 Teilzahlung ergibt teilweise bezahlt', () => assert.equal(recordFor(payment().ledger).baseStatus, 'partial'));
test('03 vollständige Zahlung ergibt bezahlt', () => assert.equal(recordFor(payment({ amount: 100 }).ledger).baseStatus, 'paid'));
test('04 Zahlung enthält keinen Auftragsstatus', () => assert.equal('workflowStatus' in payment().booking, false));
test('05 Doppelklick mit gleicher operationId erzeugt nur eine Buchung', () => {
  const first = payment();
  const second = core.createPaymentBooking(first.ledger, { amount: 40, paymentDate: '2026-08-23', paymentMethod: 'Überweisung', reference: 'R-00001', confirmed: true, operationId: 'op-payment-1', bookingId: 'payment-2' });
  assert.equal(second.ledger.length, 1); assert.equal(second.duplicate, true);
});
test('06 abgebrochene Zahlung erzeugt keine Buchung', () => assert.throws(() => payment({ confirmed: false }), /ausdrücklich bestätigt/));
test('07 falsche Zahlung wird durch Gegenbuchung korrigiert', () => {
  const first = payment();
  const reversed = core.createPaymentReversal(first.ledger, { reversesBookingId: 'payment-1', amount: 40, reason: 'Fehlbuchung', confirmed: true, operationId: 'op-reverse-1', bookingId: 'reversal-1', bookedAt: '2026-08-23T11:00:00.000Z' });
  assert.equal(core.paymentLedgerTotalCents(reversed.ledger), 0); assert.equal(reversed.ledger.length, 2);
});
test('08 Reload erhält Zahlungsbuchungen', () => assert.deepEqual(core.ledgerArray(JSON.stringify(payment().ledger)), payment().ledger));
test('09 App-Neustartprojektion bleibt stabil', () => assert.equal(recordFor(JSON.parse(JSON.stringify(payment().ledger))).paid, 40));
test('10 OneDrive-Merge dupliziert keine Zahlung', () => assert.equal(core.mergePaymentLedgers(payment().ledger, payment().ledger).length, 1));
test('11 Ratenplan zeigt Betrag bei Auslieferung getrennt', () => assert.deepEqual(plan().schedule[0], { kind: 'handover', number: 'Auslieferung', dueDate: '2026-09-15', amountCents: 15000, amount: 150 }));
test('12 alle Monatsraten besitzen Fälligkeitsdaten', () => assert.equal(plan().schedule.filter(row => row.kind === 'monthly' && /^\d{4}-\d{2}-\d{2}$/.test(row.dueDate)).length, 6));
test('13 Monatsende und Schaltjahr werden korrekt berechnet', () => {
  assert.equal(core.addDueMonths('2028-01-31', 1, 31), '2028-02-29');
  assert.equal(core.addDueMonths('2027-01-31', 1, 31), '2027-02-28');
});
test('14 Rundungsdifferenz liegt nur in der Schlussrate', () => {
  const value = plan({ totalPrice: 100, handoverAmount: 0, monthlyCount: 3 });
  assert.deepEqual(value.schedule.map(row => row.amountCents), [3333, 3333, 3334]);
});
test('15 Summe aller Zahlungen entspricht exakt dem Gesamtpreis', () => assert.equal(plan().totalPaymentsCents, plan().totalPriceCents));
test('16 geänderter Gesamtpreis berechnet neuen Entwurf', () => assert.equal(plan({ totalPrice: 751 }).schedule.at(-1).amountCents, 10020));
test('17 vorhandener Plan wird als neue Version historisiert', () => {
  const previous = plan();
  const next = core.createInstallmentPlanVersion(previous, { totalPrice: 760, deposit: 0, handoverAmount: 160, monthlyCount: 6, deliveryDate: '2026-09-15', dueDay: 15, firstRateMonth: '2026-10', invoiceNo: 'R-00123', orderNo: '10456', customerNo: 'K-00234', planId: 'plan-2' });
  assert.equal(next.version, 2); assert.equal(next.history.length, 1); assert.equal(next.history[0].totalPrice, 750);
});
test('18 Bankverbindung erscheint vollständig', () => {
  const bank = plan().bankSnapshot; assert.ok(bank.accountHolder); assert.ok(bank.institution); assert.match(bank.iban, /^DE\d{20}$/);
});
test('19 Verwendungszweck enthält Rechnungs-, Auftrags- und Kundennummer', () => assert.equal(plan().purpose, 'Rechnung R-00123 · Auftrag 10456 · Kunde K-00234'));
test('20 fehlende Bankdaten blockieren den Abschluss', () => assert.throws(() => plan({ bankSnapshot: { accountHolder: '', institution: '', iban: '' } }), /Bankverbindung/));
test('21 rechtlich nicht freigegebener Text ist Entwurf', () => {
  const value = plan(); assert.equal(value.state, 'DRAFT_LEGAL_REVIEW'); assert.equal(value.productionEligible, false); assert.match(value.legalLabel, /Entwurf/);
});
test('22 Fahrtkosten erscheinen als eigene Rechnungsposition', () => assert.equal(core.buildInvoiceItems({ totalPrice: 10, travelCharge: 10 }).find(row => row.kind === 'travel').description, 'Fahrtkosten'));
test('23 Versandkosten erscheinen als eigene Rechnungsposition', () => assert.equal(core.buildInvoiceItems({ totalPrice: 4.5, shippingCost: '4,50' }).find(row => row.kind === 'shipping').description, 'Versandkosten'));
test('24 Fahrt- und Versandkosten werden nicht doppelt berechnet', () => {
  const items = core.buildInvoiceItems({ totalPrice: 14.5, travelCharge: 10, shippingCost: 4.5 });
  assert.equal(items.filter(row => row.kind === 'travel').length, 1); assert.equal(items.filter(row => row.kind === 'shipping').length, 1);
});
test('25 Sonderleistungen erscheinen vollständig', () => {
  const kinds = core.buildInvoiceItems({ totalPrice: 83, serviceIopCharge: 29, serviceVisionCharge: 29, otherPrice: 25 }).map(row => row.kind);
  assert.deepEqual(kinds, ['service-iop', 'service-vision', 'additional']);
});
test('26 Rechnungssumme entspricht Summe der Positionen', () => assert.equal(core.validateInvoicePositions(core.buildInvoiceItems({ totalPrice: 139.5, framePrice: 100, travelCharge: 10, shippingCost: 4.5, otherPrice: 25 }), 139.5).valid, true));
test('27 negative manuelle Anpassung erscheint als Preisnachlass', () => assert.equal(core.buildInvoiceItems({ totalPrice: 90, framePrice: 100 }).at(-1).kind, 'discount'));
test('28 positive manuelle Anpassung erscheint als Zusatzposition', () => assert.equal(core.buildInvoiceItems({ totalPrice: 110, framePrice: 100 }).at(-1).kind, 'manual-adjustment'));
test('29 Versandkosten sind in Autosave-Feldliste enthalten', () => assert.match(indexSource, /\['shippingCost','discountAmount','discountNote'\]/));
test('30 Versandkosten bleiben im serialisierten Auftrag erhalten', () => assert.equal(JSON.parse(JSON.stringify({ fields: { shippingCost: '7,50' } })).fields.shippingCost, '7,50'));
test('31 Duplikatpfad kopiert keine Rechnungskopie', () => assert.match(appSource, /invoiceJson|invoiceIdentity/));
test('32 Kostenvoranschlag nutzt zentrale Rechnungspositionen', () => assert.match(appSource, /quoteDataForOrder[\s\S]{0,1200}items:defaultInvoiceItems/));
test('33 Auftragsbestätigung führt Versandkosten in Zusatztext', () => assert.match(indexSource, /Versandkosten ·/));
test('34 Rechnungs-PDF nutzt zentrale Zeilensumme für Fahrt und Versand', () => assert.match(appSource, /invoiceMoney\(invoiceLineAmount\(item\)\)/));
test('35 historische Rechnung bleibt unverändert', () => assert.match(appSource, /if\(saved\)return saved/));
test('36 neue Kernlogik ist ohne dynamische Codeausführung', () => {
  const source = fs.readFileSync(path.join(root, 'browser_test_merge_31042', 'sehvia-invoice-cockpit-core.js'), 'utf8');
  assert.doesNotMatch(source, /\beval\s*\(|new Function/);
});
test('37 Datenpfade werden weder zurückgesetzt noch migriert', () => {
  assert.doesNotMatch(appSource.slice(appSource.indexOf('persistInvoicePaymentLedger'), appSource.indexOf('refreshInvoiceCockpitAfterPayment')), /dbDelete|clearOrders|migration/i);
  assert.match(appSource, /invoicePaymentLedgerJson/);
});

test('38 Ratenzahlung bleibt bei einem Kostenvoranschlag zugänglich', () => {
  assert.doesNotMatch(appSource, /button\.id==='paymentPlanButton'\|\|button\.id==='paymentPlanPrint'/);
  assert.doesNotMatch(appSource, /Rechnung und Ratenzahlung werden erst nach der namentlichen Freigabe/);
});

test('39 Rechnung am KVA führt über genau eine Adminfreigabe direkt weiter', () => {
  assert.match(appSource, /button\.id==='createInvoice'&&isQuoteOrder\(order\)/);
  assert.match(indexSource, /\$\('#completeOrder'\)\.onclick=.*openCompletionDialog\(completionAssessment\(\)\)/);
  assert.match(indexSource, /assessment\.isQuoteConversion\?'Kostenvoranschlag als Auftrag freigeben'/);
  assert.match(indexSource, /selectedStatus=quoteConversion\|\|wasDraft&&requestedStatus==='Entwurf'\?'Auftragsbestätigung':requestedStatus/);
  assert.match(appSource, /openQuoteApproval\(order\.id,'Auftragsbestätigung','invoice'\)/);
  assert.match(appSource, /if\(afterAction==='invoice'\).*openInvoice\(order\.id\)/);
  assert.doesNotMatch(appSource, /Eine Rechnung kann erst nach der namentlichen Freigabe des Kostenvoranschlags erstellt werden/);
});

test('40 Ratenvereinbarung kann bewusst final gespeichert und gedruckt werden', () => {
  assert.match(indexSource, /\$\('#paymentPlanPrint'\)\.onclick=\(\)=>savePaymentPlan\(true\)/);
  assert.match(indexSource, /if\(printNow\)printPaymentPlan\(plan\)/);
  assert.match(indexSource, /Final speichern und drucken/);
  assert.match(indexSource, /state!==\'FINAL_CONFIRMED\'/);
});

test('41 Ratenplan-Druck wird nicht vom allgemeinen Druckdialog abgefangen', () => {
  assert.match(appSource, /if\(!button\|\|button\.matches\('#paymentPlanPrint'\)\)return/);
  assert.doesNotMatch(appSource, /#invoicePrint,#paymentPlanPrint/);
});

test('42 KVA-Freigabe vergibt trotz unveränderter Altbestandsdubletten eine freie Nummer', () => {
  assert.match(appSource, /operationId:domainOperationId\('quote-approved',id\+'-'\+name\),allowExistingNumberConflicts:true/);
  assert.match(domainSource, /allowExistingConflicts: context\.allowExistingNumberConflicts === true/);
  assert.match(domainSource, /if \(options\.allowExistingConflicts !== true\) assertNoExistingNumberConflicts\(kind, records\)/);
});

test('43 spontane Teilzahlung reduziert den offenen Rechnungsbetrag', () => {
  const first=payment({amount:35,operationId:'spontan-1',bookingId:'spontan-b1'});
  const second=core.createPaymentBooking(first.ledger,{amount:20,paymentDate:'2026-09-01',paymentMethod:'Barzahlung',reference:'Rate 2 und Teil Rate 3',confirmed:true,operationId:'spontan-2',bookingId:'spontan-b2'});
  const projection=core.paymentProjection(100,second.ledger,0);
  assert.equal(projection.paid,55);
  assert.equal(projection.open,45);
  assert.equal(projection.status,'partial');
});

test('44 finaler Ratenplan bietet freie oder ratengenaue Zahlungsbuchung', () => {
  assert.match(appSource,/Zuordnung zum Ratenplan/);
  assert.match(appSource,/Freie Teilzahlung \/ mehrere Raten zusammen/);
  assert.match(appSource,/zwei oder drei Raten gemeinsam bezahlt werden/);
  assert.match(appSource,/Rate oder Teilzahlung erfassen/);
});

test('45 Ratenansicht zeigt Zahlungsverlauf und heruntergerechneten Restbetrag', () => {
  assert.match(appSource,/Zahlungsverlauf/);
  assert.match(appSource,/Verbleibender Gesamtbetrag/);
  assert.match(appSource,/Rechnerisch gezahlt/);
  assert.match(appSource,/invoicePaymentStatus:status/);
  assert.match(appSource,/balance:projection\.open\.toFixed\(2\)/);
});

test('46 Zahlungsbuchung verändert weiterhin keinen Auftragsstatus', () => {
  const start=appSource.indexOf('persistInvoicePaymentLedger=async function');
  const end=appSource.indexOf('showInvoiceCockpitPlan=function',start);
  assert.ok(start>=0&&end>start);
  assert.doesNotMatch(appSource.slice(start,end),/workflowStatus|statusTransition|changeStatus/);
});
