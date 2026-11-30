(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.SehViaInvoiceCockpitCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function text(value) { return value == null ? '' : String(value).trim(); }
  function normalized(value) { return text(value).toLocaleLowerCase('de').replace(/\s+/g, ' '); }
  function unique(values) { return Array.from(new Set(values.filter(Boolean))); }
  function safeJson(value) {
    if (value && typeof value === 'object') return value;
    if (!text(value)) return null;
    try { var parsed = JSON.parse(value); return parsed && typeof parsed === 'object' ? parsed : null; }
    catch (_) { return null; }
  }
  function clone(value) { return value == null ? value : JSON.parse(JSON.stringify(value)); }
  var BANK_CONFIG = Object.freeze({
    accountHolder: 'Jennifer Gruhne',
    institution: 'FYRST / Deutsche Bank AG',
    iban: 'DE88860704070069843100',
    bic: ''
  });
  var INSTALLMENT_LEGAL_CONFIG = Object.freeze({
    approved: false,
    approvalReference: '',
    textVersion: 'SEHVIA-RATE-DRAFT-DE-2026-08-23-01',
    label: 'Entwurf – rechtliche Freigabe ausstehend'
  });
  function parseMoney(value) {
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    var raw = text(value).replace(/\s|€|EUR/gi, '');
    if (!raw) return null;
    if (raw.indexOf(',') >= 0) raw = raw.replace(/\./g, '').replace(',', '.');
    var number = Number(raw);
    return Number.isFinite(number) ? number : null;
  }
  function toCents(value) {
    var parsed = parseMoney(value);
    return parsed == null ? null : Math.round(parsed * 100);
  }
  function cents(value) { return Math.round(Number(value) || 0) / 100; }
  function canonicalJson(value) {
    if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
    if (value && typeof value === 'object') return '{' + Object.keys(value).sort().map(function (key) { return JSON.stringify(key) + ':' + canonicalJson(value[key]); }).join(',') + '}';
    return JSON.stringify(value);
  }
  function isoDate(value) {
    var raw = text(value), iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})/), german = raw.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
    if (iso) return iso[1] + '-' + iso[2] + '-' + iso[3];
    if (german) return german[3] + '-' + german[2] + '-' + german[1];
    return '';
  }
  function invoiceTotal(invoice) {
    var original = parseMoney(invoice && invoice.papierkramOriginalGross);
    if (original != null) return original;
    return cents(invoiceItemsTotal(Array.isArray(invoice && invoice.items) ? invoice.items : []));
  }
  function invoiceItemCents(item) {
    var stored = Number(item && item.lineTotalCents);
    if (Number.isSafeInteger(stored)) return stored;
    return Math.round((parseMoney(item && item.quantity) || 0) * (parseMoney(item && item.unitPrice) || 0) * 100);
  }
  function invoiceItemsTotal(items) {
    return (Array.isArray(items) ? items : []).reduce(function (sum, item) { return sum + invoiceItemCents(item); }, 0);
  }
  function validateInvoicePositions(items, total) {
    var expected = toCents(total);
    if (expected == null) expected = 0;
    var actual = invoiceItemsTotal(items), difference = expected - actual;
    return { valid: difference === 0, expectedCents: expected, actualCents: actual, differenceCents: difference, expected: cents(expected), actual: cents(actual), difference: cents(difference) };
  }
  function completeInvoiceItemsForTotal(items, total) {
    var completed = clone(Array.isArray(items) ? items : []), expected = toCents(total) || 0, actual = invoiceItemsTotal(completed), difference = expected - actual;
    if (!difference) return completed;
    completed.push(line(difference < 0 ? 'discount' : 'order-total-reconciliation', difference < 0 ? 'Preisnachlass / Korrektur laut Auftragsendbetrag' : 'Weitere Auftragsposition laut Auftragsendbetrag', 1, 'Position', cents(difference), 'stored-invoice-total-reconciliation', 19, difference));
    return completed;
  }
  function invoiceItemsForCurrentOrder(savedItems, currentItems, total) {
    var saved = clone(Array.isArray(savedItems) ? savedItems : []), current = clone(Array.isArray(currentItems) ? currentItems : []);
    if (!saved.length) return completeInvoiceItemsForTotal(current, total);
    if (!validateInvoicePositions(saved, total).valid) return completeInvoiceItemsForTotal(current, total);
    var structuredCurrent = current.filter(function (item) { return text(item && item.origin) !== 'totalPrice-difference' && text(item && item.origin) !== 'stored-invoice-total-reconciliation'; });
    var changed = structuredCurrent.some(function (expected) {
      var origin = text(expected && expected.origin), kind = text(expected && expected.kind), actual = saved.find(function (item) { return origin && text(item && item.origin) === origin || !origin && kind && text(item && item.kind) === kind; });
      return !actual || invoiceItemCents(actual) !== invoiceItemCents(expected);
    });
    return changed ? completeInvoiceItemsForTotal(current, total) : saved;
  }
  function line(kind, description, quantity, unit, unitPrice, origin, vat, lineTotalCents) {
    var item = { kind: kind, description: text(description), quantity: Number(quantity) || 0, unit: text(unit) || 'Leistung', vat: vat == null ? 19 : Number(vat), unitPrice: Number(unitPrice) || 0, origin: text(origin) };
    if (Number.isSafeInteger(lineTotalCents)) item.lineTotalCents = lineTotalCents;
    return item;
  }
  function buildInvoiceItems(fields) {
    var f = fields || {}, items = [], amount = function (value) { return parseMoney(value) || 0; }, push = function (kind, description, quantity, unit, price, origin, vat, storedTotal) {
      var totalCents = storedTotal == null ? Math.round((Number(quantity) || 0) * (Number(price) || 0) * 100) : toCents(storedTotal);
      if (!totalCents) return;
      items.push(line(kind, description, quantity, unit, price, origin, vat, totalCents));
    };
    var orderType = text(f.orderType), total = amount(f.totalPrice) || amount(f.clPrice), discount = Math.max(0, amount(f.discountAmount)), grossBeforeDiscount = Math.max(0, total + discount), isContact = orderType === 'Kontaktlinsen' || text(f.glassesType) === 'Kontaktlinsen', isRepair = orderType === 'Reparatur', isHouse = orderType === 'Hausbesuch' || Array.isArray(f.houseVisitItems), customerFrameFee = amount(f.customerFrameFee), isCustomerFrame = /eigene Kundenfassung/i.test([f.frame, f.frameBrand, f.frameModel].filter(Boolean).join(' '));
    if (isHouse) {
      (Array.isArray(f.houseVisitItems) ? f.houseVisitItems : []).forEach(function (item, index) {
        var description = text(item && (item.label || item.description)) || 'Hausbesuchsleistung';
        if (/(fahrt|versand)/i.test(description)) return;
        var quantity = Math.max(0, amount(item && item.quantity) || 1), unitPrice = amount(item && (item.unitPrice != null ? item.unitPrice : item.amount));
        push('house-visit', description, quantity, text(item && item.unit) || 'Leistung', unitPrice, 'houseVisitItems[' + index + ']', item && item.vat, item && item.totalPrice);
      });
      push('house-visit-service', text(f.houseVisitServiceLabel) || 'Hausbesuchsleistung', 1, 'Leistung', amount(f.houseVisitServicePrice), 'houseVisitServicePrice');
    } else if (isContact) {
      ['R', 'L'].forEach(function (side) {
        var quantity = Math.max(0, amount(f['cl' + side + 'Quantity'])), storedTotal = amount(f['cl' + side + 'TotalPrice']), unitPrice = amount(f['cl' + side + 'UnitPrice']);
        if (!(quantity > 0 && (storedTotal > 0 || unitPrice > 0))) return;
        if (!unitPrice && storedTotal) unitPrice = storedTotal / quantity;
        push('contact-lens-' + side.toLowerCase(), ['Kontaktlinse ' + (side === 'R' ? 'rechts' : 'links'), f['cl' + side + 'Product'], f['cl' + side + 'Material'], f.clReplacement].filter(Boolean).join(' · '), quantity, 'Packung', unitPrice, 'cl' + side, 19, storedTotal || null);
      });
      push('contact-care', ['Pflegemittel', f.clCare].filter(Boolean).join(' · '), 1, 'Stück', amount(f.clCarePrice), 'clCarePrice');
      push('contact-additional', text(f.clAdditionalServices) || 'Zusatzleistung Kontaktlinsenversorgung', 1, 'Leistung', amount(f.clAdditionalPrice), 'clAdditionalPrice');
      if (!items.length) push('contact-lenses', ['Kontaktlinsenversorgung', f.clBrand, f.clProduct].filter(Boolean).join(' · '), 1, 'Versorgung', grossBeforeDiscount, 'clPrice');
    } else if (isRepair) {
      push('repair-glass', ['Brillenglas', f.glassSide, f.glassSelection].filter(Boolean).join(' · '), 1, 'Position', amount(f.glassPrice), 'glassPrice');
      push('repair-grinding', 'Einschleifgebühr · vorhandene Fassung', 1, 'Leistung', amount(f.grindingFee), 'grindingFee');
      push('repair-labor', text(f.repairType) || 'Reparaturleistung', 1, 'Leistung', amount(f.laborPrice), 'laborPrice');
      push('repair-part', text(f.replacementPart) || 'Ersatzteil', 1, 'Stück', amount(f.partPrice), 'partPrice');
      push('repair-visit', 'Hausbesuchsleistung', 1, 'Leistung', amount(f.repairVisitFee), 'repairVisitFee');
    } else {
      if (!isCustomerFrame) push('frame', [f.frameBrand, f.frameModel, f.frameColor, f.frameSize].filter(Boolean).join(' · ') || f.frame || 'Brillenfassung', 1, 'Stück', amount(f.framePrice), 'framePrice');
      var lensTotal = amount(f.lensPrice);
      push('lenses', [f.manualLensName || f.lensType || 'Brillengläser', f.manualMaterial || f.lensMaterial, f.manualCoating || f.coating].filter(Boolean).join(' · '), 2, 'Stück', lensTotal / 2, 'lensPrice', 19, lensTotal);
      push('customer-frame-fee', 'Bearbeitungsgebühr eigene Kundenfassung', 1, 'Leistung', customerFrameFee, 'customerFrameFee');
    }
    push('service-iop', 'Augeninnendruckmessung', 1, 'Leistung', amount(f.serviceIopCharge), 'serviceIopCharge');
    push('service-vision', 'Alleiniger Sehtest', 1, 'Leistung', amount(f.serviceVisionCharge), 'serviceVisionCharge');
    push('travel', 'Fahrtkosten', 1, 'Leistung', amount(f.travelCharge), 'travelCharge');
    push('shipping', 'Versandkosten', 1, 'Leistung', amount(f.shippingCost), 'shippingCost');
    push('additional', text(f.otherPriceDescription) || 'Zusatzleistung / manuelle Zusatzposition', 1, 'Leistung', amount(f.otherPrice), 'otherPrice');
    (Array.isArray(f.manualInvoiceItems) ? f.manualInvoiceItems : []).forEach(function (item, index) {
      var quantity = amount(item && item.quantity) || 1, unitPrice = amount(item && item.unitPrice);
      push('manual', text(item && item.description) || 'Manuelle Zusatzposition', quantity, text(item && item.unit) || 'Leistung', unitPrice, 'manualInvoiceItems[' + index + ']', item && item.vat, item && item.totalPrice);
    });
    if (!items.length && grossBeforeDiscount) push('order-service', text(f.invoiceSubject) || text(f.glassesType) || text(f.orderType) || 'Versorgung / Leistung', 1, 'Leistung', grossBeforeDiscount, 'totalPrice-before-discount');
    if (discount) items.push(line('discount', ['Gutschein / Gutschrift', text(f.discountNote)].filter(Boolean).join(' · '), 1, 'Position', -discount, 'discountAmount', 19, -toCents(discount)));
    var covered = invoiceItemsTotal(items), totalCents = toCents(total) || 0, delta = totalCents - covered;
    if (delta) items.push(line(delta < 0 ? 'discount' : 'manual-adjustment', delta < 0 ? 'Preisnachlass / manuelle Gesamtpreisanpassung' : 'Manuelle Gesamtpreisanpassung', 1, 'Position', cents(delta), 'totalPrice-difference', 19, delta));
    return items;
  }
  function bookedPayments(invoice) {
    var entries = [];
    ['payments', 'paymentEntries', 'paymentHistory'].forEach(function (key) {
      if (Array.isArray(invoice && invoice[key])) entries = entries.concat(invoice[key]);
    });
    var accepted = entries.filter(function (entry) {
      var status = normalized(entry && entry.status);
      return entry && (entry.booked === true || entry.confirmed === true || /^(gebucht|bestätigt|bestaetigt|confirmed|booked)$/.test(status));
    });
    if (!accepted.length) return null;
    return accepted.reduce(function (sum, entry) { return sum + (parseMoney(entry.amount) || 0); }, 0);
  }
  function ledgerArray(value) {
    var parsed = safeJson(value);
    if (Array.isArray(value)) parsed = value;
    if (parsed && Array.isArray(parsed.entries)) parsed = parsed.entries;
    return Array.isArray(parsed) ? parsed.filter(function (entry) { return entry && typeof entry === 'object'; }).map(clone) : [];
  }
  function mergePaymentLedgers() {
    var entries = [], byId = new Map(), byOperation = new Map();
    Array.prototype.slice.call(arguments).forEach(function (source) { ledgerArray(source).forEach(function (entry) {
      var id = text(entry.id || entry.bookingId), operationId = text(entry.operationId);
      if (!id || !operationId) throw new Error('Jede Zahlungsbuchung benötigt eine technische Buchungs-ID und eine Vorgangs-ID.');
      var canonical = canonicalJson(entry), existing = byId.get(id) || byOperation.get(operationId);
      if (existing) {
        if (canonicalJson(existing) !== canonical) throw new Error('Widersprüchliche Zahlungsbuchung mit gleicher ID erkannt. Prüfung erforderlich.');
        return;
      }
      var frozen = clone(entry); frozen.id = id; frozen.operationId = operationId;
      byId.set(id, frozen); byOperation.set(operationId, frozen); entries.push(frozen);
    }); });
    return entries.sort(function (a, b) { return text(a.bookedAt || a.createdAt).localeCompare(text(b.bookedAt || b.createdAt)) || text(a.id).localeCompare(text(b.id)); });
  }
  function paymentLedgerTotalCents(ledger) {
    return ledgerArray(ledger).reduce(function (sum, entry) {
      if (text(entry.state || 'BOOKED').toUpperCase() !== 'BOOKED') return sum;
      var stored = Number(entry.amountCents);
      return sum + (Number.isSafeInteger(stored) ? stored : (toCents(entry.amount) || 0));
    }, 0);
  }
  function generatedId(prefix) {
    var cryptoApi = typeof globalThis !== 'undefined' && globalThis.crypto;
    if (cryptoApi && typeof cryptoApi.randomUUID === 'function') return prefix + '-' + cryptoApi.randomUUID();
    return prefix + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12);
  }
  function createPaymentBooking(existing, input) {
    input = input || {};
    if (input.confirmed !== true) throw new Error('Die Zahlungszusammenfassung muss vor dem Buchen ausdrücklich bestätigt werden.');
    var amountCents = toCents(input.amount), date = isoDate(input.paymentDate), method = text(input.paymentMethod), reference = text(input.reference), operationId = text(input.operationId) || generatedId('payment-op'), id = text(input.bookingId) || generatedId('payment');
    if (!(amountCents > 0)) throw new Error('Der Zahlbetrag muss größer als 0,00 € sein.');
    if (!date) throw new Error('Bitte ein gültiges Zahlungsdatum angeben.');
    if (!method) throw new Error('Bitte eine Zahlungsart auswählen.');
    if (!reference) throw new Error('Bitte eine Buchungsreferenz beziehungsweise einen Verwendungszweck angeben.');
    var ledger = mergePaymentLedgers(existing), duplicate = ledger.find(function (entry) { return entry.operationId === operationId; });
    if (duplicate) return { ledger: ledger, booking: duplicate, duplicate: true };
    var booking = {
      id: id, bookingId: id, operationId: operationId, type: 'PAYMENT', state: 'BOOKED', amountCents: amountCents, amount: cents(amountCents),
      paymentDate: date, paymentMethod: method, reference: reference, note: text(input.note), invoiceNo: text(input.invoiceNo),
      customerNo: text(input.customerNo), customerId: text(input.customerId), bookedAt: text(input.bookedAt) || new Date().toISOString(),
      bookedBy: text(input.bookedBy) || 'Benutzer', audit: { action: 'PAYMENT_BOOKED', at: text(input.bookedAt) || new Date().toISOString() }
    };
    return { ledger: mergePaymentLedgers(ledger, [booking]), booking: booking, duplicate: false };
  }
  function createPaymentReversal(existing, input) {
    input = input || {};
    if (input.confirmed !== true) throw new Error('Die Gegenbuchung muss vor dem Speichern ausdrücklich bestätigt werden.');
    var ledger = mergePaymentLedgers(existing), referenceId = text(input.reversesBookingId), original = ledger.find(function (entry) { return entry.id === referenceId && entry.type === 'PAYMENT'; });
    if (!original) throw new Error('Die ursprüngliche Zahlungsbuchung wurde nicht eindeutig gefunden.');
    var alreadyReversed = ledger.filter(function (entry) { return entry.type === 'REVERSAL' && entry.reversesBookingId === referenceId; }).reduce(function (sum, entry) { return sum + Math.abs(Number(entry.amountCents) || 0); }, 0), originalCents = Math.abs(Number(original.amountCents) || toCents(original.amount) || 0), requested = toCents(input.amount == null ? cents(originalCents - alreadyReversed) : input.amount), reason = text(input.reason);
    if (!(requested > 0) || requested > originalCents - alreadyReversed) throw new Error('Die Gegenbuchung darf den noch nicht stornierten Zahlbetrag nicht überschreiten.');
    if (!reason) throw new Error('Bitte die Korrektur begründen.');
    var operationId = text(input.operationId) || generatedId('reversal-op'), duplicate = ledger.find(function (entry) { return entry.operationId === operationId; });
    if (duplicate) return { ledger: ledger, booking: duplicate, duplicate: true };
    var id = text(input.bookingId) || generatedId('reversal'), now = text(input.bookedAt) || new Date().toISOString(), booking = {
      id: id, bookingId: id, operationId: operationId, type: 'REVERSAL', state: 'BOOKED', amountCents: -requested, amount: cents(-requested),
      paymentDate: isoDate(input.paymentDate) || new Date().toISOString().slice(0, 10), paymentMethod: text(input.paymentMethod) || original.paymentMethod,
      reference: text(input.reference) || ('Gegenbuchung zu ' + referenceId), note: text(input.note), reason: reason, reversesBookingId: referenceId,
      invoiceNo: text(input.invoiceNo || original.invoiceNo), customerNo: text(input.customerNo || original.customerNo), customerId: text(input.customerId || original.customerId),
      bookedAt: now, bookedBy: text(input.bookedBy) || 'Benutzer', audit: { action: 'PAYMENT_REVERSED', at: now, reason: reason, reversesBookingId: referenceId }
    };
    return { ledger: mergePaymentLedgers(ledger, [booking]), booking: booking, duplicate: false };
  }
  function paymentProjection(invoiceAmount, ledger, baselinePaid) {
    var amountCents = toCents(invoiceAmount) || 0, baselineCents = baselinePaid == null ? 0 : toCents(baselinePaid) || 0, ledgerCents = paymentLedgerTotalCents(ledger), paidCents = baselineCents + ledgerCents, openCents = Math.max(0, amountCents - paidCents), status = paidCents < 0 || paidCents > amountCents ? 'overpaid' : paidCents === 0 ? 'open' : paidCents < amountCents ? 'partial' : 'paid';
    return { amountCents: amountCents, baselinePaidCents: baselineCents, ledgerPaidCents: ledgerCents, paidCents: paidCents, openCents: openCents, amount: cents(amountCents), paid: cents(paidCents), open: cents(openCents), status: status };
  }
  function validBankSnapshot(bank) {
    var value = bank || {};
    return !!(text(value.accountHolder) && text(value.institution) && /^DE\d{20}$/.test(text(value.iban).replace(/\s/g, '')));
  }
  function paymentPurpose(input) {
    return ['Rechnung ' + (text(input && input.invoiceNo) || '–'), 'Auftrag ' + (text(input && input.orderNo) || '–'), 'Kunde ' + (text(input && input.customerNo) || '–')].join(' · ');
  }
  function monthDueDate(year, monthIndex, dueDay) {
    var last = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate(), date = new Date(Date.UTC(year, monthIndex, Math.min(Math.max(1, dueDay), last)));
    return date.toISOString().slice(0, 10);
  }
  function addDueMonths(dateValue, months, dueDay) {
    var match = isoDate(dateValue).match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return '';
    return monthDueDate(Number(match[1]), Number(match[2]) - 1 + months, dueDay == null ? Number(match[3]) : Number(dueDay));
  }
  function buildInstallmentPlan(input) {
    input = input || {};
    var totalCents = toCents(input.totalPrice), depositCents = toCents(input.deposit) || 0, handoverCents = toCents(input.handoverAmount) || 0, count = Math.floor(Number(input.monthlyCount) || 0), deliveryDate = isoDate(input.deliveryDate), dueDay = Math.floor(Number(input.dueDay) || 0), manualFirst = isoDate(input.firstRateDate), firstMonth = text(input.firstRateMonth), bank = clone(input.bankSnapshot || BANK_CONFIG);
    if (!(totalCents > 0)) throw new Error('Der Gesamtpreis muss größer als 0,00 € sein.');
    if (depositCents < 0 || handoverCents < 0) throw new Error('Anzahlung und Betrag bei Auslieferung dürfen nicht negativ sein.');
    if (depositCents + handoverCents > totalCents) throw new Error('Anzahlung und Auslieferungsbetrag dürfen den Gesamtpreis nicht überschreiten.');
    if (!deliveryDate) throw new Error('Für den Zahlungsplan ist ein gültiges Auslieferungsdatum erforderlich.');
    if (!validBankSnapshot(bank)) throw new Error('Die zentrale geschäftliche Bankverbindung ist unvollständig. Der Entwurf kann nicht abgeschlossen werden.');
    var financeCents = totalCents - depositCents - handoverCents;
    if (financeCents > 0 && (count < 1 || count > 60)) throw new Error('Bitte eine gültige Anzahl anschließender Monatsraten angeben.');
    if (financeCents === 0) count = 0;
    if (count && !(dueDay >= 1 && dueDay <= 31)) throw new Error('Der monatliche Fälligkeitstag muss zwischen 1 und 31 liegen.');
    var firstDate = manualFirst;
    if (count && !firstDate) {
      var seed = /^\d{4}-\d{2}$/.test(firstMonth) ? firstMonth + '-01' : addDueMonths(deliveryDate, 1, 1);
      firstDate = addDueMonths(seed, 0, dueDay);
    }
    if (count && firstDate <= deliveryDate) firstDate = addDueMonths(deliveryDate, 1, dueDay);
    var schedule = [], baseCents = count ? Math.floor(financeCents / count) : 0;
    if (handoverCents) schedule.push({ kind: 'handover', number: 'Auslieferung', dueDate: deliveryDate, amountCents: handoverCents, amount: cents(handoverCents) });
    for (var index = 0; index < count; index += 1) {
      var rateCents = index === count - 1 ? financeCents - baseCents * (count - 1) : baseCents;
      if (rateCents < 0 || rateCents > financeCents) throw new Error('Der berechnete Ratenbetrag ist unzulässig.');
      schedule.push({ kind: 'monthly', number: index + 1, dueDate: addDueMonths(firstDate, index, dueDay), amountCents: rateCents, amount: cents(rateCents) });
    }
    var scheduleCents = schedule.reduce(function (sum, entry) { return sum + entry.amountCents; }, 0), allPaymentsCents = depositCents + scheduleCents;
    if (allPaymentsCents !== totalCents) throw new Error('Der Zahlungsplan stimmt nicht centgenau mit dem Gesamtpreis überein.');
    var now = text(input.createdAt) || new Date().toISOString(), id = text(input.planId) || generatedId('installment'), finalConfirmed = input.finalConfirmed === true;
    return {
      id: id, planId: id, version: Math.max(1, Number(input.version) || 1), state: finalConfirmed ? 'FINAL_CONFIRMED' : 'DRAFT_LEGAL_REVIEW', legalApprovalStatus: finalConfirmed ? 'BUSINESS_CONFIRMED' : 'PENDING', productionEligible: finalConfirmed,
      legalLabel: finalConfirmed ? 'Finale Ratenzahlungsvereinbarung' : INSTALLMENT_LEGAL_CONFIG.label, legalTextVersion: finalConfirmed ? 'SEHVIA-RATE-FINAL-DE-2026-08-28-02' : INSTALLMENT_LEGAL_CONFIG.textVersion, createdAt: now, updatedAt: now,
      finalizedAt: finalConfirmed ? now : '', finalizedBy: finalConfirmed ? (text(input.finalizedBy) || 'Jennifer Gruhne') : '', finalizationSource: finalConfirmed ? 'Ratenzahlungsdialog' : '',
      totalPriceCents: totalCents, totalPrice: cents(totalCents), depositCents: depositCents, deposit: cents(depositCents), handoverAmountCents: handoverCents,
      handoverAmount: cents(handoverCents), financedAmountCents: financeCents, financedAmount: cents(financeCents), monthlyCount: count,
      regularRateCents: baseCents, regularRate: cents(baseCents), firstRateDate: firstDate, dueDay: dueDay, deliveryDate: deliveryDate,
      schedule: schedule, totalPaymentsCents: allPaymentsCents, totalPayments: cents(allPaymentsCents), interestCents: 0, interest: 0, feesCents: 0, fees: 0,
      annualPercentageRate: 0, zeroInterestAndFees: true, startDate: deliveryDate, endDate: schedule.length ? schedule[schedule.length - 1].dueDate : deliveryDate,
      bankSnapshot: bank, purpose: paymentPurpose(input), invoiceNo: text(input.invoiceNo), orderNo: text(input.orderNo), customerNo: text(input.customerNo),
      customerName: text(input.customerName), customerAddress: text(input.customerAddress), subject: text(input.subject), note: text(input.note),
      customerApproval: clone(input.customerApproval || null), providerApproval: clone(input.providerApproval || null), externalTransmissionAllowed: false
    };
  }
  function createInstallmentPlanVersion(existing, input) {
    var previous = existing && typeof existing === 'object' ? clone(existing) : null, nextInput = Object.assign({}, input || {}), history = previous ? (Array.isArray(previous.history) ? previous.history.slice() : []).concat([Object.assign({}, previous, { history: undefined })]) : [];
    nextInput.version = previous ? Math.max(1, Number(previous.version) || 1) + 1 : 1;
    var plan = buildInstallmentPlan(nextInput);
    plan.previousVersionId = previous ? text(previous.planId || previous.id) : '';
    plan.history = history;
    plan.documentId = text(nextInput.documentId) || generatedId('installment-document');
    plan.documentNo = text(nextInput.documentNo) || ('RZV-' + String(plan.createdAt).slice(0, 10).replace(/-/g, '') + '-' + String(plan.documentId).replace(/[^a-zA-Z0-9]/g, '').slice(-8).toUpperCase());
    plan.orderId = text(nextInput.orderId);
    plan.customerId = text(nextInput.customerId);
    plan.customerBirth = text(nextInput.customerBirth);
    plan.customerAddress = text(nextInput.customerAddress);
    var integritySource = JSON.stringify({ documentId: plan.documentId, documentNo: plan.documentNo, version: plan.version, orderId: plan.orderId, orderNo: plan.orderNo, customerId: plan.customerId, customerNo: plan.customerNo, totalPriceCents: plan.totalPriceCents, depositCents: plan.depositCents, handoverAmountCents: plan.handoverAmountCents, schedule: plan.schedule, bankSnapshot: plan.bankSnapshot, legalTextVersion: plan.legalTextVersion, customerApproval: plan.customerApproval, providerApproval: plan.providerApproval, createdAt: plan.createdAt });
    var hash = 2166136261;
    for (var index = 0; index < integritySource.length; index += 1) { hash ^= integritySource.charCodeAt(index); hash = Math.imul(hash, 16777619); }
    plan.integrityProof = 'FNV1A32-' + ('00000000' + (hash >>> 0).toString(16)).slice(-8).toUpperCase();
    return plan;
  }
  function itemKey(item) {
    return [item && item.originalPosition, normalized(item && item.description), parseMoney(item && item.quantity), parseMoney(item && item.unitPrice)].join('|');
  }
  function normalizePhone(value, defaultCountry) {
    var raw = text(value), country = text(defaultCountry || '49').replace(/\D/g, '');
    if (!raw) return '';
    if (/[^\d\s()+\-/.]/.test(raw)) return '';
    var plus = raw.charAt(0) === '+', digits = raw.replace(/\D/g, '');
    if (digits.indexOf('00') === 0) digits = digits.slice(2);
    else if (plus) digits = digits;
    else if (digits.charAt(0) === '0') digits = country + digits.slice(1);
    else if (digits.indexOf(country) !== 0) digits = country + digits;
    return digits.length >= 8 && digits.length <= 15 ? digits : '';
  }
  function validEmail(value) {
    var email = text(value);
    return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) ? email : '';
  }
  function amountValues(rows, selector) {
    return unique(rows.map(selector).filter(function (value) { return value != null; }).map(function (value) { return Number(value).toFixed(2); })).map(Number);
  }
  function buildRecords(orders, customers, nowValue) {
    var groups = new Map(), today = isoDate(nowValue) || new Date().toISOString().slice(0, 10);
    var customersById = new Map(), customersByNumber = new Map();
    (Array.isArray(customers) ? customers : []).forEach(function (customer) {
      var id = text(customer.technicalId || customer.customerMasterId || customer.customerId || customer.id), number = normalized(customer.customerNo);
      if (id) { if (!customersById.has(id)) customersById.set(id, []); customersById.get(id).push(customer); }
      if (number) { if (!customersByNumber.has(number)) customersByNumber.set(number, []); customersByNumber.get(number).push(customer); }
    });
    (Array.isArray(orders) ? orders : []).forEach(function (order) {
      var fields = order && order.data && order.data.fields || {}, hadInvoiceJson = !!text(fields.invoiceJson), invoice = safeJson(fields.invoiceJson), invoiceNo = text(invoice && invoice.invoiceNo || fields.papierkramInvoiceNo || order && order.invoiceIdentity && order.invoiceIdentity.invoiceNo);
      if (!invoiceNo) return;
      var key = normalized(invoiceNo), csv = safeJson(fields.papierkramInvoiceCsvJson), ledger = ledgerArray(fields.invoicePaymentLedgerJson), row = { order: order, fields: fields, invoice: invoice, csv: csv, ledger: ledger, invalidInvoiceJson: hadInvoiceJson && !invoice };
      if (!groups.has(key)) groups.set(key, { key: key, invoiceNo: invoiceNo, rows: [] });
      groups.get(key).rows.push(row);
    });
    return Array.from(groups.values()).map(function (group) {
      var rows = group.rows, reasons = [], invoices = rows.map(function (row) { return row.invoice; }).filter(Boolean), invoice = clone(invoices[0] || {}), firstFields = rows[0].fields;
      if (!invoices.length) reasons.push('Rechnungssnapshot fehlt oder ist unlesbar.');
      if (rows.some(function (row) { return row.invalidInvoiceJson; })) reasons.push('Mindestens ein Rechnungssnapshot ist kein gültiges JSON.');
      var invoiceNumbers = unique(rows.map(function (row) { return text(row.invoice && row.invoice.invoiceNo || row.fields.papierkramInvoiceNo); }).map(normalized));
      if (invoiceNumbers.length > 1) reasons.push('Die verknüpften Datensätze enthalten unterschiedliche Rechnungsnummern.');
      var itemMap = new Map();
      invoices.forEach(function (entry) { (Array.isArray(entry.items) ? entry.items : []).forEach(function (item) { if (!itemMap.has(itemKey(item))) itemMap.set(itemKey(item), clone(item)); }); });
      invoice.items = Array.from(itemMap.values());
      invoice.invoiceNo = group.invoiceNo;
      var csvGross = amountValues(rows, function (row) { return parseMoney(row.csv && (row.csv.Brutto || row.csv.Gesamt)); });
      var originalGross = amountValues(rows, function (row) { return parseMoney(row.invoice && row.invoice.papierkramOriginalGross); });
      var snapshotGross = amountValues(rows, function (row) { return row.invoice ? invoiceTotal(row.invoice) : null; });
      if (csvGross.length > 1 || originalGross.length > 1) reasons.push('Für dieselbe Rechnung sind unterschiedliche Rechnungsbeträge gespeichert.');
      var amount = csvGross[0] != null ? csvGross[0] : originalGross[0] != null ? originalGross[0] : snapshotGross[0] || 0;
      var csvPaid = amountValues(rows, function (row) { return parseMoney(row.csv && row.csv.Bezahlt); }), csvDiscount = amountValues(rows, function (row) { return parseMoney(row.csv && row.csv.Skonto); });
      if (csvPaid.length > 1 || csvDiscount.length > 1) reasons.push('Für dieselbe Rechnung sind unterschiedliche Zahlungsbeträge gespeichert.');
      var ledger = [];
      try { ledger = mergePaymentLedgers.apply(null, rows.map(function (row) { return row.ledger; })); }
      catch (ledgerError) { reasons.push(ledgerError.message); }
      var explicitPaid = bookedPayments(invoice), baselinePaid = csvPaid[0] != null ? csvPaid[0] : explicitPaid, projection = paymentProjection(amount, ledger, baselinePaid), paid = baselinePaid == null && !ledger.length ? null : projection.paid, discount = csvDiscount[0] || 0;
      if (paid != null && paid > amount + 0.01) reasons.push('Der gebuchte Zahlbetrag ist höher als der Rechnungsbetrag.');
      if (paid != null && paid < -0.01) reasons.push('Die Gegenbuchungen übersteigen die bestätigten Zahlungen.');
      var sourceStatuses = unique(rows.map(function (row) { return text(row.csv && row.csv.Status || row.invoice && (row.invoice.paymentStatus || row.invoice.status) || row.fields.papierkramInvoiceStatus); }));
      if (sourceStatuses.length > 1) reasons.push('Für dieselbe Rechnung sind unterschiedliche Rechnungsstatus gespeichert.');
      var sourceStatus = sourceStatuses[0] || '', statusText = normalized(sourceStatus), cancelled = /(storn|korrig|cancel|gutschrift)/.test(statusText);
      var claimedPaid = /^(bezahlt|paid)$/.test(statusText) || rows.some(function (row) { return normalized(row.order && row.order.paymentStatus || row.fields.paymentStatus || row.order && row.order.workflowStatus || row.fields.workflowStatus) === 'bezahlt'; });
      if (claimedPaid && paid == null) reasons.push('Der Status lautet „Bezahlt“, aber es ist kein Buchungsnachweis gespeichert.');
      if (claimedPaid && paid != null && paid + discount < amount - 0.01) reasons.push('Der Status lautet „Bezahlt“, der belegte Zahlbetrag gleicht die Rechnung jedoch nicht aus.');
      var overpaid = paid != null && paid + discount > amount + 0.01;
      if (overpaid) reasons.push('Die nachgewiesenen Buchungen übersteigen den Rechnungsbetrag.');
      var settled = paid != null && paid + discount >= amount - 0.01 && !overpaid, open = cancelled ? 0 : settled ? 0 : Math.max(0, amount - (paid || 0) - discount);
      var invoiceDates = unique(rows.map(function (row) { return isoDate(row.invoice && row.invoice.invoiceDate || row.fields.papierkramInvoiceDate); }));
      if (invoiceDates.length > 1) reasons.push('Für dieselbe Rechnung sind unterschiedliche Rechnungsdaten gespeichert.');
      var dueDates = unique(rows.map(function (row) { return isoDate(row.invoice && (row.invoice.dueDate || row.invoice.paymentDueDate) || row.csv && row.csv['Fälligkeitsdatum'] || row.fields.invoiceDueDate); }));
      if (dueDates.length > 1) reasons.push('Für dieselbe Rechnung sind unterschiedliche Fälligkeiten gespeichert.');
      var invoiceDate = invoiceDates[0] || isoDate(firstFields.date), dueDate = dueDates[0] || '', baseStatus = cancelled ? 'cancelled' : overpaid ? 'overpaid' : settled ? 'paid' : paid != null && paid > 0 ? 'partial' : dueDate && dueDate < today && open > 0 ? 'overdue' : 'open';
      var customerNumbers = unique(rows.map(function (row) { return normalized(row.invoice && row.invoice.customerNo || row.fields.customerNo); }));
      if (customerNumbers.length > 1) reasons.push('Die Rechnung ist unterschiedlichen Kundennummern zugeordnet.');
      var customerNo = text(invoice.customerNo || firstFields.customerNo), technicalIds = unique(rows.map(function (row) { return text(row.fields.customerMasterId || row.fields.customerId); }));
      var candidateSet = new Set();
      technicalIds.forEach(function (id) { (customersById.get(id) || []).forEach(function (customer) { candidateSet.add(customer); }); });
      (customersByNumber.get(normalized(customerNo)) || []).forEach(function (customer) { candidateSet.add(customer); });
      var candidates = Array.from(candidateSet);
      var candidateIds = unique(candidates.map(function (customer) { return text(customer.technicalId || customer.customerMasterId || customer.customerId || customer.id || customer.customerNo); }));
      if (!candidates.length) reasons.push('Keine eindeutige Kundenakte zur Rechnung gefunden.');
      if (candidateIds.length > 1) reasons.push('Mehrere Kundenakten passen zur Rechnung.');
      var customer = candidates.length === 1 ? candidates[0] : null;
      if (customer && customerNo && normalized(customer.customerNo) !== normalized(customerNo)) reasons.push('Kundennummer von Rechnung und Kundenakte widersprechen sich.');
      rows.forEach(function (row) { var number = text(row.fields.customerNo); if (number && customerNo && normalized(number) !== normalized(customerNo)) reasons.push('Kundennummer von Rechnung und Auftrag widersprechen sich.'); });
      var orderNumbers = unique(rows.map(function (row) { return text(row.fields.orderNo); })), plans = rows.map(function (row) { return { orderId: row.order.id, orderNo: text(row.fields.orderNo), plan: safeJson(row.fields.paymentPlanJson) }; }).filter(function (entry) { return entry.plan; });
      var name = text(invoice.customerName || [firstFields.firstName, firstFields.lastName].filter(Boolean).join(' ')), email = text(customer && customer.email || invoice.email || firstFields.email), phone = text(customer && customer.phone || firstFields.phone);
      reasons = unique(reasons);
      return {
        key: group.key, invoiceNo: group.invoiceNo, invoiceDate: invoiceDate, dueDate: dueDate, orderIds: rows.map(function (row) { return String(row.order.id); }), orderNumbers: orderNumbers,
        customerNo: customerNo, customerName: name, amount: amount, paid: paid, discount: discount, open: open, baseStatus: baseStatus,
        paymentStatus: overpaid ? 'Überbezahlt / Prüfung erforderlich' : reasons.length ? 'Prüfung erforderlich' : ({ open: 'Offen', partial: 'Teilweise bezahlt', paid: 'Bezahlt', overdue: 'Überfällig', cancelled: sourceStatus || 'Storniert / korrigiert' }[baseStatus]),
        sourceStatus: sourceStatus, reviewRequired: reasons.length > 0, reviewReasons: reasons, plans: plans, invoice: invoice, customer: customer, paymentLedger: ledger,
        email: email, validEmail: validEmail(email), phone: phone, whatsappPhone: normalizePhone(phone, '49'), rows: rows
      };
    });
  }
  function compareNullable(left, right, direction) {
    var a = left == null || left === '' ? null : left, b = right == null || right === '' ? null : right;
    if (a == null && b == null) return 0;
    if (a == null) return 1;
    if (b == null) return -1;
    var result = typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b), 'de', { numeric: true, sensitivity: 'base' });
    return direction === 'asc' ? result : -result;
  }
  function filterSort(records, options) {
    options = options || {};
    var query = normalized(options.query), status = options.status || 'all', sort = options.sort || 'invoiceDate', direction = options.direction === 'asc' ? 'asc' : 'desc';
    var filtered = (Array.isArray(records) ? records : []).filter(function (record) {
      var searchable = normalized([record.customerName, record.customerNo, record.invoiceNo].concat(record.orderNumbers || []).join(' '));
      if (query && searchable.indexOf(query) < 0) return false;
      if (status === 'all') return true;
      if (status === 'review') return record.reviewRequired;
      if (status === 'open') return record.baseStatus === 'open' || record.baseStatus === 'overdue';
      return record.baseStatus === status;
    });
    var getter = { invoiceDate: function (record) { return record.invoiceDate; }, dueDate: function (record) { return record.dueDate; }, amount: function (record) { return record.amount; }, customerName: function (record) { return normalized(record.customerName); } }[sort] || function (record) { return record.invoiceDate; };
    return filtered.slice().sort(function (left, right) { return compareNullable(getter(left), getter(right), direction) || compareNullable(left.invoiceNo, right.invoiceNo, direction); });
  }
  return Object.freeze({
    safeJson: safeJson, parseMoney: parseMoney, toCents: toCents, cents: cents, isoDate: isoDate, normalizePhone: normalizePhone, validEmail: validEmail,
    bankConfig: function () { return clone(BANK_CONFIG); }, installmentLegalConfig: function () { return clone(INSTALLMENT_LEGAL_CONFIG); },
    invoiceTotal: invoiceTotal, invoiceItemCents: invoiceItemCents, invoiceItemsTotal: invoiceItemsTotal, validateInvoicePositions: validateInvoicePositions, completeInvoiceItemsForTotal: completeInvoiceItemsForTotal, invoiceItemsForCurrentOrder: invoiceItemsForCurrentOrder, buildInvoiceItems: buildInvoiceItems,
    ledgerArray: ledgerArray, mergePaymentLedgers: mergePaymentLedgers, paymentLedgerTotalCents: paymentLedgerTotalCents, paymentProjection: paymentProjection,
    createPaymentBooking: createPaymentBooking, createPaymentReversal: createPaymentReversal,
    paymentPurpose: paymentPurpose, addDueMonths: addDueMonths, buildInstallmentPlan: buildInstallmentPlan, createInstallmentPlanVersion: createInstallmentPlanVersion,
    buildRecords: buildRecords, filterSort: filterSort
  });
});
