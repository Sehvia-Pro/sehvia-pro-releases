(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.SehViaStatisticsCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var STATUS_CATALOG = Object.freeze(['Entwurf', 'Kostenvoranschlag', 'Auftragsbestätigung', 'Bestellt', 'Fertigung', 'Abholbereit', 'Versand', 'Ausgeliefert', 'Bezahlt', 'Storniert']);
  var REGULAR_STATUSES = new Set(STATUS_CATALOG.slice(2).filter(function (status) { return status !== 'Storniert'; }));
  var STATUS_ALIASES = Object.freeze({
    'entwurf': 'Entwurf', 'draft': 'Entwurf', 'neu': 'Entwurf',
    'kostenvoranschlag': 'Kostenvoranschlag', 'kva': 'Kostenvoranschlag', 'angebot': 'Kostenvoranschlag',
    'auftragsbestatigung': 'Auftragsbestätigung', 'bestatigt': 'Auftragsbestätigung',
    'bestellt': 'Bestellt',
    'fertigung': 'Fertigung', 'in fertigung': 'Fertigung', 'in bearbeitung': 'Fertigung', 'bearbeitung': 'Fertigung', 'in anpassung': 'Fertigung', 'anpassung': 'Fertigung',
    'eingetroffen': 'Abholbereit', 'fertig': 'Abholbereit', 'termin vereinbart': 'Abholbereit', 'abholbereit': 'Abholbereit',
    'versand': 'Versand', 'versandt': 'Versand', 'versendet': 'Versand', 'verschickt': 'Versand',
    'ausgeliefert': 'Ausgeliefert', 'abgegeben': 'Ausgeliefert', 'abgeschlossen': 'Ausgeliefert', 'completed': 'Ausgeliefert',
    'bezahlt': 'Bezahlt', 'paid': 'Bezahlt',
    'storniert': 'Storniert', 'storno': 'Storniert', 'cancelled': 'Storniert', 'canceled': 'Storniert'
  });

  function text(value) { return value == null ? '' : String(value).trim(); }
  function fold(value) {
    return text(value).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('de').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
  }
  function safeJson(value) {
    if (value && typeof value === 'object') return value;
    if (!text(value)) return null;
    try { var parsed = JSON.parse(value); return parsed && typeof parsed === 'object' ? parsed : null; }
    catch (_) { return null; }
  }
  function isoDate(value) {
    var raw = text(value), iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})/), german = raw.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
    if (iso) return iso[1] + '-' + iso[2] + '-' + iso[3];
    if (german) return german[3] + '-' + german[2] + '-' + german[1];
    return '';
  }
  function dateValue(value) { var date = isoDate(value); return date ? Date.parse(date + 'T00:00:00Z') : NaN; }
  function dateFromValue(value) { var date = isoDate(value); return date ? new Date(date + 'T00:00:00Z') : null; }
  function dateText(date) { return date.toISOString().slice(0, 10); }
  function addDays(date, count) { var result = new Date(date.getTime()); result.setUTCDate(result.getUTCDate() + count); return result; }
  function endOfMonth(year, month) { return new Date(Date.UTC(year, month + 1, 0)); }
  function daysBetween(from, to) {
    var left = dateValue(from), right = dateValue(to);
    return Number.isFinite(left) && Number.isFinite(right) && right >= left ? Math.round((right - left) / 86400000) : null;
  }
  function toCents(value) {
    if (typeof value === 'number') return Number.isFinite(value) ? Math.round(value * 100) : 0;
    var raw = text(value).replace(/\s|€|EUR/gi, '');
    if (!raw) return 0;
    if (raw.indexOf(',') >= 0) raw = raw.replace(/\./g, '').replace(',', '.');
    var number = Number(raw);
    return Number.isFinite(number) ? Math.round(number * 100) : 0;
  }
  function unique(values) { return Array.from(new Set(values.filter(function (value) { return value !== '' && value != null; }))); }
  function valuesOf(value) { return Array.isArray(value) ? value : value == null ? [] : [value]; }
  function fieldsOf(order) { return order && order.data && order.data.fields || {}; }
  function isTrash(order) { return !!(order && (order.recycleBin && order.recycleBin.deletedAt || order.trash && order.trash.deletedAt || order.deletedAt && order.deleted === true)); }
  function publicNumber(order) { var fields = fieldsOf(order); return text(fields.orderNo || fields.quoteNo || fields.draftNo || order && order.orderNo); }
  function rawWorkflow(order) { var fields = fieldsOf(order); return text(order && order.workflowStatus || fields.workflowStatus || fields.savedWorkflowStatus || order && order.status); }
  function statusInfo(order) {
    var raw = rawWorkflow(order), key = fold(raw), canonical = STATUS_ALIASES[key] || '', cancelled = canonical === 'Storniert';
    return { raw: raw, canonical: canonical, cancelled: cancelled, reviewRequired: !canonical };
  }
  function customerTechnicalId(value) {
    var fields = value && value.data ? fieldsOf(value) : value || {};
    return text(value && value.customerId || fields.customerId || fields.customer_id || fields.technicalId || fields.customerMasterId || fields.id);
  }
  function customerNumber(value) { var fields = value && value.data ? fieldsOf(value) : value || {}; return text(value && value.customerNo || fields.customerNo); }
  function customerKey(value) { return customerTechnicalId(value) || customerNumber(value); }
  function customerName(value) { var fields = value && value.data ? fieldsOf(value) : value || {}; return text([fields.firstName, fields.lastName].filter(Boolean).join(' ')); }
  function orderType(fields) {
    var type = fold(fields.orderType || fields.glassesType);
    if (/kontaktlin/.test(type)) return 'Kontaktlinsenauftrag';
    if (/reparatur/.test(type)) return 'Reparaturauftrag';
    if (/hausbesuch/.test(type) || Array.isArray(fields.houseVisitItems)) return 'Hausbesuchsauftrag';
    if (/brille|fern|lese|gleitsicht|bifokal|arbeitsplatz|sonnen/.test(type) || fields.frameBrand || fields.lensType) return 'Brillenauftrag';
    return text(fields.orderType || fields.glassesType) || 'Sonstige Auftragsart';
  }
  function productLabel(fields) {
    var value = text(fields.manualLensName || fields.lensName || fields.lensType || fields.brandProduct || fields.clRProduct || fields.clLProduct || fields.repairType || fields.frameBrand || fields.glassesType);
    return value || 'nicht klassifiziert';
  }
  function deliveredDate(order, status) {
    var fields = fieldsOf(order), events = valuesOf(order && (order.auditTrail || order.statusHistory || order.workflowHistory));
    var candidates = events.filter(function (event) { return STATUS_ALIASES[fold(event && (event.to || event.status || event.workflowStatus))] === 'Ausgeliefert'; }).map(function (event) { return isoDate(event.at || event.timestamp || event.changedAt); }).filter(Boolean).sort();
    return isoDate(order && order.deliveredAt || fields.deliveredAt || candidates[candidates.length - 1] || (status === 'Ausgeliefert' ? order && (order.workflowStatusUpdatedAt || order.updatedAt) : ''));
  }
  function statusStageHistory(order) {
    var events = valuesOf(order && (order.auditTrail || order.statusHistory || order.workflowHistory)).map(function (event) {
      return { status: STATUS_ALIASES[fold(event && (event.to || event.status || event.workflowStatus))] || '', date: isoDate(event && (event.at || event.timestamp || event.changedAt)) };
    }).filter(function (event) { return event.status && event.date; }).sort(function (left, right) { return left.date.localeCompare(right.date); });
    var stages = [];
    for (var index = 0; index < events.length - 1; index += 1) {
      var days = daysBetween(events[index].date, events[index + 1].date);
      if (days != null) stages.push({ status: events[index].status, days: days, from: events[index].date, to: events[index + 1].date });
    }
    return stages;
  }
  function additionalServices(fields) {
    var labels = [];
    [['serviceIopCharge', 'Augeninnendruck'], ['serviceVisionCharge', 'Sehtest'], ['travelCharge', 'Anfahrt'], ['customerFrameFee', 'Kundenfassung']].forEach(function (entry) { if (toCents(fields[entry[0]]) > 0) labels.push(entry[1]); });
    valuesOf(fields.houseVisitItems).forEach(function (item) { var label = text(item && (item.label || item.description || item.name)); if (label) labels.push(label); });
    return unique(labels);
  }
  function normalizeOrder(order, index) {
    var fields = fieldsOf(order), status = statusInfo(order), id = text(order && (order.id || order.recordId) || fields.recordId), created = isoDate(order && order.createdAt || fields.createdAt || fields.date || order && order.completedAt || order && order.updatedAt);
    return {
      entityType: 'order', source: order, id: id, sourceIndex: index, publicNo: publicNumber(order), orderNo: text(fields.orderNo), draftNo: text(fields.draftNo), quoteNo: text(fields.quoteNo),
      customerId: customerTechnicalId(order), customerNo: customerNumber(order), customerKey: customerKey(order), customerName: customerName(order), city: text(fields.city), postalCode: text(fields.postalCode),
      status: status.canonical, rawStatus: status.raw, statusReviewRequired: status.reviewRequired, cancelled: status.cancelled, trash: isTrash(order), kind: status.canonical === 'Entwurf' ? 'draft' : status.canonical === 'Kostenvoranschlag' ? 'quote' : REGULAR_STATUSES.has(status.canonical) ? 'regular' : 'review',
      type: orderType(fields), createdDate: created, deliveredDate: deliveredDate(order, status.canonical), dueDate: isoDate(fields.deliveryDate), totalCents: toCents(fields.totalPrice || fields.clPrice),
      product: productLabel(fields), glassesType: text(fields.glassesType) || 'nicht klassifiziert', lensType: text(fields.manualLensName || fields.lensType || fields.lensName) || 'nicht klassifiziert', manufacturer: text(fields.lensManufacturer || fields.manufacturer || fields.brandManufacturer) || 'nicht klassifiziert',
      productLine: text(fields.brandProduct || fields.productLine || fields.lensLine) || 'nicht klassifiziert', material: text(fields.manualMaterial || fields.lensMaterial) || 'nicht klassifiziert', coating: text(fields.manualCoating || fields.coating) || 'nicht klassifiziert',
      frame: text([fields.frameBrand, fields.frameModel].filter(Boolean).join(' ')) || 'nicht klassifiziert', contactProduct: text([fields.clRProduct, fields.clLProduct].filter(Boolean).join(' / ')) || 'nicht klassifiziert', repairType: text(fields.repairType) || 'nicht klassifiziert',
      originQuoteNo: text(fields.originQuoteNo), quoteApprovedAt: isoDate(fields.quoteApprovedAt), paymentPlan: safeJson(fields.paymentPlanJson), notes: text(fields.orderNotes || fields.notes),
      lastActivityDate: isoDate(order && order.updatedAt || fields.updatedAt || created), stageHistory: statusStageHistory(order), additionalServices: additionalServices(fields), productPriceCents: toCents(fields.lensPrice) + toCents(fields.framePrice) + toCents(fields.clPrice) + toCents(fields.otherPrice)
    };
  }
  function normalizeCustomer(customer, index) {
    var id = customerTechnicalId(customer), number = customerNumber(customer), created = isoDate(customer && (customer.createdAt || customer.created_at || customer.registeredAt || customer.updatedAt));
    return { entityType: 'customer', source: customer, id: id, sourceIndex: index, customerKey: id || number, customerNo: number, customerName: customerName(customer), createdDate: created, birth: isoDate(customer && customer.birth), city: text(customer && customer.city), postalCode: text(customer && customer.postalCode), facility: text(customer && (customer.facility || customer.careFacility || customer.institution || customer.notes)).match(/pflegeheim|einrichtung/i) ? 'Einrichtung' : '', simplyBookClientId: text(customer && customer.simplyBookClientId) };
  }
  function acceptedPayments(invoice) {
    var entries = [];
    ['payments', 'paymentEntries', 'paymentHistory'].forEach(function (key) { if (Array.isArray(invoice && invoice[key])) entries = entries.concat(invoice[key]); });
    return entries.filter(function (entry) { var status = fold(entry && entry.status); return entry && (entry.booked === true || entry.confirmed === true || /^(gebucht|bestatigt|confirmed|booked)$/.test(status)); }).map(function (entry) { return { date: isoDate(entry.bookedAt || entry.confirmedAt || entry.date || entry.paidAt || entry.createdAt), amountCents: toCents(entry.amount), method: text(entry.method || entry.paymentMethod || entry.type) || 'nicht klassifiziert' }; });
  }
  function normalizeInvoice(record, index) {
    var invoice = record && record.invoice || {}, payments = acceptedPayments(invoice), paymentDates = payments.map(function (payment) { return payment.date; }).filter(Boolean).sort(), paid = record && record.paid;
    return {
      entityType: 'invoice', source: record, id: text(record && (record.key || record.invoiceId || record.invoiceNo)), sourceIndex: index, invoiceNo: text(record && record.invoiceNo), invoiceDate: isoDate(record && record.invoiceDate), dueDate: isoDate(record && record.dueDate),
      orderIds: valuesOf(record && record.orderIds).map(String), orderNumbers: valuesOf(record && record.orderNumbers).map(text), customerNo: text(record && record.customerNo), customerId: customerTechnicalId(record && record.customer), customerKey: customerTechnicalId(record && record.customer) || text(record && record.customerNo), customerName: text(record && record.customerName), city: text(record && record.customer && record.customer.city), postalCode: text(record && record.customer && record.customer.postalCode),
      amountCents: toCents(record && record.amount), paidCents: paid == null ? null : toCents(paid), openCents: toCents(record && record.open), discountCents: toCents(record && record.discount), baseStatus: text(record && record.baseStatus) || 'open', sourceStatus: text(record && record.sourceStatus),
      cancelled: record && record.baseStatus === 'cancelled', corrected: /korrig|gutschrift/i.test(text(record && record.sourceStatus)), reviewRequired: !!(record && record.reviewRequired), reviewReasons: valuesOf(record && record.reviewReasons).map(text), plans: valuesOf(record && record.plans), paymentDates: paymentDates, payments: payments, paymentMethod: text(invoice.paymentMethod || invoice.paymentType) || (payments[0] && payments[0].method) || 'nicht klassifiziert',
      unconfirmedPaymentClaim: /bezahlt|paid/i.test(text(record && record.sourceStatus)) && paid == null
    };
  }
  function deriveInvoiceRecords(orders) {
    var map = new Map();
    orders.forEach(function (order) {
      var fields = fieldsOf(order.source || order), invoice = safeJson(fields.invoiceJson), invoiceNo = text(invoice && invoice.invoiceNo || fields.papierkramInvoiceNo || order.source && order.source.invoiceIdentity && order.source.invoiceIdentity.invoiceNo);
      if (!invoiceNo) return;
      var key = fold(invoiceNo), amount = invoice && (invoice.papierkramOriginalGross || invoice.total || invoice.gross), items = valuesOf(invoice && invoice.items), itemCents = items.reduce(function (sum, item) { return sum + Math.round((Number(item.quantity) || 0) * toCents(item.unitPrice)); }, 0), current = map.get(key);
      if (!current) current = { key: key, invoiceNo: invoiceNo, invoiceDate: invoice && invoice.invoiceDate || fields.papierkramInvoiceDate || fields.date, dueDate: invoice && invoice.dueDate || fields.invoiceDueDate, orderIds: [], orderNumbers: [], customerNo: fields.customerNo, customerName: customerName(fields), amount: (toCents(amount) || itemCents) / 100, paid: null, open: (toCents(amount) || itemCents) / 100, baseStatus: 'open', sourceStatus: invoice && (invoice.paymentStatus || invoice.status) || fields.papierkramInvoiceStatus, reviewRequired: !invoice, reviewReasons: invoice ? [] : ['Rechnungssnapshot fehlt oder ist unlesbar.'], plans: [], invoice: invoice || {}, customer: null };
      current.orderIds.push(order.id); if (order.orderNo) current.orderNumbers.push(order.orderNo); map.set(key, current);
    });
    return Array.from(map.values());
  }
  function normalizeAppointment(appointment, index) {
    return { entityType: 'appointment', source: appointment, id: text(appointment && appointment.id), sourceIndex: index, date: isoDate(appointment && appointment.start && appointment.start.date || appointment && appointment.date), customerKey: text(appointment && (appointment.customerMasterId || appointment.clientId)), customerName: text(appointment && (appointment.client || appointment.customerName)), service: text(appointment && appointment.service) || 'nicht klassifiziert', city: text(appointment && appointment.city), postalCode: text(appointment && appointment.postalCode), location: text(appointment && appointment.location) || 'nicht klassifiziert', status: text(appointment && appointment.status), cancelled: /abgesagt|storniert|cancel/i.test(text(appointment && appointment.status)), noShow: /nicht erschienen|no.?show/i.test(text(appointment && appointment.status)), houseVisit: /hausbesuch/i.test(text(appointment && appointment.location)) };
  }

  function rangeForPreset(preset, nowValue, customFrom, customTo) {
    var today = dateFromValue(nowValue) || new Date(), start, end;
    today = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
    if (preset === 'all') return { preset: 'all', from: '', to: '', label: 'Gesamter Datenbestand', comparable: false };
    if (preset === 'custom') {
      var from = dateFromValue(customFrom), to = dateFromValue(customTo);
      if (!from || !to || from > to) throw new Error('Der benutzerdefinierte Zeitraum ist ungültig.');
      return { preset: preset, from: dateText(from), to: dateText(to), label: dateText(from) + ' bis ' + dateText(to), comparable: true };
    }
    if (preset === 'today') start = end = today;
    else if (preset === 'week') { start = addDays(today, -((today.getUTCDay() + 6) % 7)); end = addDays(start, 6); }
    else if (preset === 'month') { start = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1)); end = endOfMonth(today.getUTCFullYear(), today.getUTCMonth()); }
    else if (preset === 'quarter') { var quarterMonth = Math.floor(today.getUTCMonth() / 3) * 3; start = new Date(Date.UTC(today.getUTCFullYear(), quarterMonth, 1)); end = endOfMonth(today.getUTCFullYear(), quarterMonth + 2); }
    else if (preset === 'lastYear') { start = new Date(Date.UTC(today.getUTCFullYear() - 1, 0, 1)); end = new Date(Date.UTC(today.getUTCFullYear() - 1, 11, 31)); }
    else { start = new Date(Date.UTC(today.getUTCFullYear(), 0, 1)); end = new Date(Date.UTC(today.getUTCFullYear(), 11, 31)); preset = 'year'; }
    return { preset: preset, from: dateText(start), to: dateText(end), label: dateText(start) + ' bis ' + dateText(end), comparable: true };
  }
  function comparisonRange(range, mode) {
    if (!range || !range.comparable) return null;
    var from = dateFromValue(range.from), to = dateFromValue(range.to);
    if (mode === 'year') {
      var previousFrom = new Date(Date.UTC(from.getUTCFullYear() - 1, from.getUTCMonth(), from.getUTCDate())), previousTo = new Date(Date.UTC(to.getUTCFullYear() - 1, to.getUTCMonth(), to.getUTCDate()));
      return { from: dateText(previousFrom), to: dateText(previousTo), label: 'Vorjahreszeitraum' };
    }
    var length = Math.round((to - from) / 86400000) + 1, previousEnd = addDays(from, -1), previousStart = addDays(previousEnd, -(length - 1));
    return { from: dateText(previousStart), to: dateText(previousEnd), label: 'Vorheriger gleich langer Zeitraum' };
  }
  function inRange(date, range) { if (!range || !range.from) return true; var value = isoDate(date); return !!value && value >= range.from && value <= range.to; }

  function groupDuplicates(records, getter) {
    var groups = new Map(); records.forEach(function (record) { var key = fold(getter(record)); if (!key) return; if (!groups.has(key)) groups.set(key, []); groups.get(key).push(record); });
    return Array.from(groups.values()).filter(function (group) { return group.length > 1; });
  }
  function qualityIssue(code, label, entity, detail) { return { code: code, label: label, entityType: entity && entity.entityType || 'data', entityId: entity && entity.id || '', publicNo: entity && (entity.publicNo || entity.invoiceNo || entity.customerNo) || '', detail: detail || '' }; }
  function buildQuality(model, sources) {
    var issues = [], activeOrders = model.orders.filter(function (order) { return !order.trash; }), activeIds = new Set(activeOrders.map(function (order) { return order.id; })), customerMatches = new Map();
    model.customers.forEach(function (customer) { var key = customer.customerKey; if (!key) return; if (!customerMatches.has(key)) customerMatches.set(key, []); customerMatches.get(key).push(customer); });
    model.orders.forEach(function (order) { if (!order.id) issues.push(qualityIssue('MISSING_TECHNICAL_ID', 'Datensatz ohne technische ID', order)); if (order.statusReviewRequired) issues.push(qualityIssue('UNKNOWN_STATUS', 'Ungültiger oder unbekannter Status', order, order.rawStatus)); if (!order.trash && (!order.customerKey || (customerMatches.get(order.customerKey) || []).length !== 1)) issues.push(qualityIssue('ORPHAN_ORDER_CUSTOMER', 'Auftrag ohne eindeutigen Kunden', order)); if (order.source && order.source.oneDriveMergeConflict && order.source.oneDriveMergeConflict.requiresReview) issues.push(qualityIssue('ONEDRIVE_CONFLICT', 'OneDrive-Konflikt', order)); if (order.trash) issues.push(qualityIssue('RECYCLE_BIN', 'Papierkorb-Datensatz', order)); if (order.product === 'nicht klassifiziert') issues.push(qualityIssue('UNCLASSIFIED_PRODUCT', 'Nicht klassifiziertes Produkt', order)); });
    model.customers.forEach(function (customer) { if (!customer.id) issues.push(qualityIssue('MISSING_TECHNICAL_ID', 'Datensatz ohne technische ID', customer)); });
    groupDuplicates(model.orders.filter(function (order) { return order.id; }), function (order) { return order.id; }).forEach(function (group) { group.forEach(function (order) { issues.push(qualityIssue('DUPLICATE_TECHNICAL_ID', 'Doppelte technische ID', order)); }); });
    groupDuplicates(model.customers.filter(function (customer) { return customer.id; }), function (customer) { return customer.id; }).forEach(function (group) { group.forEach(function (customer) { issues.push(qualityIssue('DUPLICATE_TECHNICAL_ID', 'Doppelte technische ID', customer)); }); });
    groupDuplicates(activeOrders.filter(function (order) { return order.orderNo; }), function (order) { return order.orderNo; }).forEach(function (group) { group.forEach(function (order) { issues.push(qualityIssue('DUPLICATE_ORDER_NUMBER', 'Doppelte Auftragsnummer', order)); }); });
    groupDuplicates(model.customers.filter(function (customer) { return customer.customerNo; }), function (customer) { return customer.customerNo; }).forEach(function (group) { group.forEach(function (customer) { issues.push(qualityIssue('DUPLICATE_CUSTOMER_NUMBER', 'Doppelte Kundennummer', customer)); }); });
    var rawInvoiceGroups = new Map();
    model.orders.forEach(function (order) { var fields = fieldsOf(order.source), invoice = safeJson(fields.invoiceJson), no = text(invoice && invoice.invoiceNo || fields.papierkramInvoiceNo || order.source && order.source.invoiceIdentity && order.source.invoiceIdentity.invoiceNo), identity = text(order.source && order.source.invoiceIdentity && order.source.invoiceIdentity.invoiceId); if (!no) return; var key = fold(no); if (!rawInvoiceGroups.has(key)) rawInvoiceGroups.set(key, []); rawInvoiceGroups.get(key).push({ order: order, identity: identity, amount: text(invoice && (invoice.papierkramOriginalGross || invoice.total || invoice.gross)) }); });
    rawInvoiceGroups.forEach(function (rows) { var identities = unique(rows.map(function (row) { return row.identity; })), amounts = unique(rows.map(function (row) { return row.amount; })); if (identities.length > 1 || amounts.length > 1) rows.forEach(function (row) { issues.push(qualityIssue('DUPLICATE_INVOICE_NUMBER', 'Doppelte Rechnungsnummer', row.order)); }); });
    model.invoices.forEach(function (invoice) {
      if (!invoice.id) issues.push(qualityIssue('MISSING_TECHNICAL_ID', 'Datensatz ohne technische ID', invoice));
      if (!invoice.orderIds.length || invoice.orderIds.some(function (id) { return !activeIds.has(String(id)); })) issues.push(qualityIssue('ORPHAN_INVOICE_ORDER', 'Rechnung ohne eindeutigen Auftrag', invoice));
      if (!invoice.customerKey || (customerMatches.get(invoice.customerKey) || []).length !== 1) issues.push(qualityIssue('ORPHAN_INVOICE_CUSTOMER', 'Rechnung ohne eindeutigen Kunden', invoice));
      if (invoice.reviewRequired) issues.push(qualityIssue('INVOICE_CONTRADICTION', 'Widersprüchliche Rechnungssumme oder Zuordnung', invoice, invoice.reviewReasons.join(' · ')));
      if (invoice.unconfirmedPaymentClaim) issues.push(qualityIssue('UNCONFIRMED_PAYMENT', 'Zahlungsangabe ohne Buchungsnachweis', invoice));
      if (invoice.paidCents != null && invoice.paidCents > 0 && !invoice.paymentDates.length) issues.push(qualityIssue('PAYMENT_DATE_MISSING', 'Zahlungsbuchung ohne eindeutiges Buchungsdatum', invoice));
    });
    var tombstones = sources && sources.tombstones && sources.tombstones.orders || {};
    Object.keys(tombstones || {}).forEach(function (id) { var order = activeOrders.find(function (item) { return String(item.id) === String(id); }); if (order) issues.push(qualityIssue('ACTIVE_WITH_TOMBSTONE', 'Aktiver Datensatz mit Tombstone', order)); });
    var customerTombstones = sources && sources.tombstones && sources.tombstones.customers || {};
    Object.keys(customerTombstones || {}).forEach(function (id) { var customer = model.customers.find(function (item) { return String(item.id) === String(id); }); if (customer) issues.push(qualityIssue('ACTIVE_WITH_TOMBSTONE', 'Aktiver Datensatz mit Tombstone', customer)); });
    return issues;
  }
  function finishModel(model, sources) { model.quality = buildQuality(model, sources || {}); return model; }
  function buildModel(sources) {
    sources = sources || {};
    var orders = valuesOf(sources.orders).map(normalizeOrder), customers = valuesOf(sources.customers).map(normalizeCustomer), rawInvoices = valuesOf(sources.invoices);
    if (!rawInvoices.length) rawInvoices = deriveInvoiceRecords(orders);
    return finishModel({ orders: orders, customers: customers, invoices: rawInvoices.map(normalizeInvoice), appointments: valuesOf(sources.appointments).map(normalizeAppointment) }, sources);
  }
  function yieldTask() { return new Promise(function (resolve) { setTimeout(resolve, 0); }); }
  async function chunkMap(items, mapper, hooks, phase) {
    var output = [], batch = Math.max(25, Number(hooks && hooks.batchSize) || 100), list = valuesOf(items);
    for (var index = 0; index < list.length; index += batch) {
      var end = Math.min(list.length, index + batch); for (var cursor = index; cursor < end; cursor += 1) output.push(mapper(list[cursor], cursor));
      if (hooks && typeof hooks.onProgress === 'function') hooks.onProgress({ phase: phase, completed: end, total: list.length });
      if (end < list.length) await yieldTask();
    }
    return output;
  }
  async function buildModelAsync(sources, hooks) {
    sources = sources || {}; hooks = hooks || {};
    var orders = await chunkMap(sources.orders, normalizeOrder, hooks, 'Aufträge'), customers = await chunkMap(sources.customers, normalizeCustomer, hooks, 'Kunden'), rawInvoices = valuesOf(sources.invoices);
    if (!rawInvoices.length) rawInvoices = deriveInvoiceRecords(orders);
    var invoices = await chunkMap(rawInvoices, normalizeInvoice, hooks, 'Rechnungen'), appointments = await chunkMap(sources.appointments, normalizeAppointment, hooks, 'Termine');
    await yieldTask();
    return finishModel({ orders: orders, customers: customers, invoices: invoices, appointments: appointments }, sources);
  }

  function contains(value, query) { return !query || fold(value).indexOf(fold(query)) >= 0; }
  function qualityEntitySets(quality) { var map = new Map(); quality.forEach(function (issue) { if (!map.has(issue.entityType)) map.set(issue.entityType, new Set()); map.get(issue.entityType).add(String(issue.entityId)); }); return map; }
  function dimensionFilter(model, filters) {
    filters = filters || {}; var qualitySets = qualityEntitySets(model.quality), paymentFilter = text(filters.payment), hasInvoiceFilter = !!(filters.invoiceNo || paymentFilter || filters.withRates), linkedInvoiceOrderIds = new Set();
    var invoices = model.invoices.filter(function (invoice) {
      if (!contains(invoice.invoiceNo, filters.invoiceNo) || !contains(invoice.customerName, filters.customer) || !contains(invoice.customerNo, filters.customerNo)) return false;
      if (filters.city && !contains(invoice.city, filters.city)) return false; if (filters.postalCode && !contains(invoice.postalCode, filters.postalCode)) return false;
      if (paymentFilter === 'paid' && invoice.baseStatus !== 'paid') return false; if (paymentFilter === 'partial' && invoice.baseStatus !== 'partial') return false; if (paymentFilter === 'open' && !['open', 'overdue'].includes(invoice.baseStatus)) return false; if (paymentFilter === 'overdue' && invoice.baseStatus !== 'overdue') return false; if (paymentFilter === 'cancelled' && invoice.baseStatus !== 'cancelled') return false;
      if (filters.withRates && !invoice.plans.length) return false; if (filters.quality && !(qualitySets.get('invoice') || new Set()).has(String(invoice.id))) return false;
      return true;
    });
    invoices.forEach(function (invoice) { invoice.orderIds.forEach(function (id) { linkedInvoiceOrderIds.add(String(id)); }); });
    var orders = model.orders.filter(function (order) {
      if (order.trash) return false;
      if (filters.orderStatus && order.status !== filters.orderStatus) return false; if (filters.orderType && order.type !== filters.orderType) return false;
      if (!contains(order.customerName, filters.customer) || !contains(order.customerNo, filters.customerNo) || !contains(order.publicNo, filters.orderNo)) return false;
      if (filters.city && !contains(order.city, filters.city)) return false; if (filters.postalCode && !contains(order.postalCode, filters.postalCode)) return false; if (filters.product && !contains([order.product, order.glassesType, order.lensType, order.frame, order.contactProduct, order.repairType].join(' '), filters.product)) return false;
      if (hasInvoiceFilter && !linkedInvoiceOrderIds.has(String(order.id))) return false; if (filters.quality && !(qualitySets.get('order') || new Set()).has(String(order.id))) return false;
      return true;
    });
    var orderIds = new Set(orders.map(function (order) { return String(order.id); }));
    if (filters.orderStatus || filters.orderType || filters.orderNo || filters.product || filters.city || filters.postalCode) invoices = invoices.filter(function (invoice) { return invoice.orderIds.some(function (id) { return orderIds.has(String(id)); }); });
    var keys = new Set(orders.map(function (order) { return order.customerKey; }).concat(invoices.map(function (invoice) { return invoice.customerKey; })).filter(Boolean));
    var customers = model.customers.filter(function (customer) { if (!contains(customer.customerName, filters.customer) || !contains(customer.customerNo, filters.customerNo)) return false; if (filters.city && !contains(customer.city, filters.city)) return false; if (filters.postalCode && !contains(customer.postalCode, filters.postalCode)) return false; if (filters.quality && !(qualitySets.get('customer') || new Set()).has(String(customer.id))) return false; if ((filters.orderStatus || filters.orderType || filters.orderNo || filters.invoiceNo || paymentFilter || filters.product || filters.withRates) && !keys.has(customer.customerKey)) return false; return true; });
    var appointments = model.appointments.filter(function (appointment) { if (!contains(appointment.customerName, filters.customer)) return false; if (filters.city && !contains(appointment.city, filters.city)) return false; if (filters.postalCode && !contains(appointment.postalCode, filters.postalCode)) return false; return true; });
    return { orders: orders, invoices: invoices, customers: customers, appointments: appointments };
  }
  function sum(records, getter) { return records.reduce(function (total, record) { return total + (getter(record) || 0); }, 0); }
  function average(records, getter) { return records.length ? Math.round(sum(records, getter) / records.length) : 0; }
  function category(records, getter, valueGetter) {
    var map = new Map(); records.forEach(function (record) { var key = text(getter(record)) || 'nicht klassifiziert', current = map.get(key) || { label: key, count: 0, valueCents: 0, records: [] }; current.count += 1; current.valueCents += valueGetter ? valueGetter(record) || 0 : 0; current.records.push(record); map.set(key, current); });
    return Array.from(map.values()).sort(function (left, right) { return right.count - left.count || right.valueCents - left.valueCents || left.label.localeCompare(right.label, 'de'); });
  }
  function metric(id, label, value, kind, explanation, records) { return { id: id, label: label, value: value, kind: kind || 'count', explanation: explanation, records: records || [], comparison: null }; }
  function compute(model, filters, range) {
    var selected = dimensionFilter(model, filters), orders = selected.orders.filter(function (order) { return inRange(order.createdDate, range); }), deliveries = selected.orders.filter(function (order) { return inRange(order.deliveredDate, range) && (order.status === 'Ausgeliefert' || order.status === 'Bezahlt'); }), invoices = selected.invoices.filter(function (invoice) { return inRange(invoice.invoiceDate, range); }), customers = selected.customers.filter(function (customer) { return inRange(customer.createdDate, range); }), appointments = selected.appointments.filter(function (appointment) { return inRange(appointment.date, range); });
    var regular = orders.filter(function (order) { return order.kind === 'regular' && !order.cancelled; }), paidOrders = regular.filter(function (order) { return order.status === 'Bezahlt'; }), drafts = orders.filter(function (order) { return order.kind === 'draft'; }), quotes = orders.filter(function (order) { return order.kind === 'quote'; }), cancelledOrders = orders.filter(function (order) { return order.cancelled; }), running = regular.filter(function (order) { return order.status !== 'Ausgeliefert' && order.status !== 'Bezahlt'; }), validInvoices = invoices.filter(function (invoice) { return !invoice.cancelled && !invoice.corrected && !invoice.reviewRequired && invoice.orderIds.length && invoice.customerKey; }), paidInvoices = validInvoices.filter(function (invoice) { return invoice.paidCents != null && (range && range.from ? invoice.paymentDates.some(function (date) { return inRange(date, range); }) : true); }), openInvoices = validInvoices.filter(function (invoice) { return invoice.openCents > 0; }), overdueInvoices = openInvoices.filter(function (invoice) { return invoice.baseStatus === 'overdue'; }), plans = validInvoices.filter(function (invoice) { return invoice.plans.length; });
    var activeKeys = new Set(orders.filter(function (order) { return !order.cancelled; }).map(function (order) { return order.customerKey; }).concat(appointments.map(function (appointment) { return appointment.customerKey; })).filter(Boolean)), activeCustomers = selected.customers.filter(function (customer) { return activeKeys.has(customer.customerKey); }), durationRows = deliveries.map(function (order) { return { order: order, days: daysBetween(order.createdDate, order.deliveredDate) }; }).filter(function (entry) { return entry.days != null; });
    var metrics = [
      metric('newCustomers', 'Neu angelegte Kunden', customers.length, 'count', 'Kundenakten mit einem Anlagedatum im gewählten Zeitraum.', customers),
      metric('activeCustomers', 'Aktive Kunden', activeCustomers.length, 'count', 'Eindeutige Kunden mit Vorgang oder lokal vorhandenem Termin im Zeitraum.', activeCustomers),
      metric('newTransactions', 'Neu angelegte Vorgänge', orders.length, 'count', 'Alle im Zeitraum angelegten Vorgänge, getrennt von ihrer Verbindlichkeit.', orders),
      metric('regularOrders', 'Reguläre Aufträge', regular.length, 'count', 'Nur Aufträge ab Auftragsbestätigung; Entwürfe, KVA und Stornierungen sind ausgeschlossen.', regular),
      metric('drafts', 'Entwürfe', drafts.length, 'count', 'Nicht verbindliche Entwürfe; ohne Umsatz- oder Forderungswirkung.', drafts),
      metric('quotes', 'Kostenvoranschläge', quotes.length, 'count', 'Noch nicht freigegebene Kostenvoranschläge; ohne Umsatz- oder Forderungswirkung.', quotes),
      metric('runningOrders', 'Bestätigte / laufende Aufträge', running.length, 'count', 'Reguläre, noch nicht ausgelieferte Aufträge.', running),
      metric('deliveredOrders', 'Ausgelieferte Aufträge', deliveries.length, 'count', 'Aufträge mit Auslieferungsdatum im gewählten Zeitraum.', deliveries),
      metric('cancelledOrders', 'Stornierungen', cancelledOrders.length, 'count', 'Historisch als storniert gekennzeichnete Vorgänge; sie erhöhen keinen Umsatz.', cancelledOrders),
      metric('orderValue', 'Umsatzbericht', sum(paidOrders, function (order) { return order.totalCents; }), 'money', 'Summe der festgeschriebenen Aufträge mit Status Bezahlt; Stornierungen sind ausgeschlossen.', paidOrders),
      metric('averageOrderValue', 'Durchschnittlicher bezahlter Auftragswert', average(paidOrders, function (order) { return order.totalCents; }), 'money', 'Umsatzbericht geteilt durch die Anzahl bezahlter Aufträge.', paidOrders),
      metric('invoicedRevenue', 'Fakturierter Umsatz', sum(validInvoices, function (invoice) { return invoice.amountCents; }), 'money', 'Nur eindeutige, nicht stornierte und nicht korrigierte Rechnungssnapshots.', validInvoices),
      metric('paidRevenue', 'Bezahlter Umsatz', sum(paidInvoices, function (invoice) { return invoice.paidCents; }), 'money', 'Nur nachgewiesene Zahlungen; im Zeitraum nur mit eindeutigem Buchungsdatum.', paidInvoices),
      metric('openReceivables', 'Offene Forderungen', sum(openInvoices, function (invoice) { return invoice.openCents; }), 'money', 'Offene Beträge eindeutiger, nicht stornierter Rechnungen.', openInvoices),
      metric('overdueReceivables', 'Überfällige Forderungen', sum(overdueInvoices, function (invoice) { return invoice.openCents; }), 'money', 'Offene Beträge nach gespeicherter überschrittener Fälligkeit.', overdueInvoices),
      metric('invoiceCount', 'Anzahl Rechnungen', invoices.filter(function (invoice) { return !invoice.cancelled; }).length, 'count', 'Vorhandene, nicht stornierte Rechnungssnapshots im Zeitraum.', invoices.filter(function (invoice) { return !invoice.cancelled; })),
      metric('unpaidInvoices', 'Unbezahlte Rechnungen', openInvoices.length, 'count', 'Eindeutige offene, teilweise bezahlte oder überfällige Rechnungen.', openInvoices),
      metric('installmentPlans', 'Ratenzahlungsvereinbarungen', plans.length, 'count', 'Rechnungen mit gespeichertem Ratenplan.', plans),
      metric('averageProcessingDays', 'Ø Bearbeitungsdauer', durationRows.length ? Math.round(sum(durationRows, function (entry) { return entry.days; }) / durationRows.length * 10) / 10 : 0, 'days', 'Kalendertage von Anlage bis dokumentierter Auslieferung.', durationRows.map(function (entry) { return entry.order; })),
      metric('averageDeliveryDays', 'Ø Zeit bis Auslieferung', durationRows.length ? Math.round(sum(durationRows, function (entry) { return entry.days; }) / durationRows.length * 10) / 10 : 0, 'days', 'Kalendertage bis Auslieferung; nur Aufträge mit beiden Datumswerten.', durationRows.map(function (entry) { return entry.order; }))
    ];
    return { selected: selected, orders: orders, deliveries: deliveries, invoices: invoices, customers: customers, appointments: appointments, regular: regular, paidOrders: paidOrders, drafts: drafts, quotes: quotes, validInvoices: validInvoices, metrics: metrics };
  }
  function metricComparison(current, previous) {
    if (!previous) return { available: false, absolute: null, percent: null, label: 'Kein sinnvoller Vergleich möglich' };
    var absolute = current - previous, percent = previous === 0 ? null : Math.round(absolute / Math.abs(previous) * 1000) / 10;
    return { available: true, absolute: absolute, percent: percent, label: percent == null ? 'Prozentvergleich bei Ausgangswert 0 nicht möglich' : '' };
  }
  function ageGroup(birth, nowValue) { var born = dateFromValue(birth), now = dateFromValue(nowValue) || new Date(); if (!born) return 'nicht klassifiziert'; var age = now.getUTCFullYear() - born.getUTCFullYear() - ((now.getUTCMonth() < born.getUTCMonth() || now.getUTCMonth() === born.getUTCMonth() && now.getUTCDate() < born.getUTCDate()) ? 1 : 0); return age < 18 ? 'unter 18' : age < 30 ? '18–29' : age < 45 ? '30–44' : age < 60 ? '45–59' : age < 75 ? '60–74' : '75+'; }
  function averageStageDurations(orders) {
    var map = new Map();
    orders.forEach(function (order) { order.stageHistory.forEach(function (stage) { var current = map.get(stage.status) || { label: stage.status, count: 0, totalDays: 0, records: [] }; current.count += 1; current.totalDays += stage.days; current.records.push(order); map.set(stage.status, current); }); });
    return Array.from(map.values()).map(function (entry) { return { label: entry.label, count: entry.count, valueDays: Math.round(entry.totalDays / entry.count * 10) / 10, valueCents: 0, records: entry.records }; }).sort(function (left, right) { return STATUS_CATALOG.indexOf(left.label) - STATUS_CATALOG.indexOf(right.label); });
  }
  function customerGroupForInvoice(invoice, customers, houseVisitKeys) {
    var customer = customers.find(function (item) { return item.customerKey && item.customerKey === invoice.customerKey; });
    if (!customer) return 'nicht klassifiziert';
    if (customer.facility) return 'Pflegeheim / Einrichtung';
    if (houseVisitKeys.has(customer.customerKey)) return 'Hausbesuchskunde';
    return 'Privatkunde';
  }
  function appointmentOrderLinks(appointments, orders) {
    var links = [];
    appointments.forEach(function (appointment) {
      if (!appointment.customerKey || !appointment.date || appointment.cancelled || appointment.noShow) return;
      var order = orders.filter(function (item) { return item.customerKey === appointment.customerKey && item.createdDate && item.createdDate >= appointment.date; }).sort(function (left, right) { return left.createdDate.localeCompare(right.createdDate); })[0];
      if (order) links.push({ appointment: appointment, order: order, days: daysBetween(appointment.date, order.createdDate) });
    });
    return links;
  }
  function reportFromModel(model, options) {
    options = options || {}; var range = options.range || rangeForPreset(options.period || 'year', options.now, options.customFrom, options.customTo), comparison = comparisonRange(range, options.comparison || 'previous'), current = compute(model, options.filters || {}, range), previous = comparison ? compute(model, options.filters || {}, comparison) : null, previousById = new Map((previous && previous.metrics || []).map(function (item) { return [item.id, item]; }));
    current.metrics.forEach(function (item) { item.comparison = metricComparison(item.value, previousById.has(item.id) ? previousById.get(item.id).value : null); });
    var quality = model.quality.filter(function (issue) { if (!(options.filters && options.filters.quality)) return true; return true; }), regularByCustomer = category(current.regular, function (order) { return order.customerKey || 'ohne eindeutigen Kunden'; }), customerOrders = new Map(); current.selected.orders.filter(function (order) { return order.kind === 'regular'; }).forEach(function (order) { if (!customerOrders.has(order.customerKey)) customerOrders.set(order.customerKey, []); customerOrders.get(order.customerKey).push(order); });
    var returningCustomers = current.selected.customers.filter(function (customer) { return (customerOrders.get(customer.customerKey) || []).length > 1; }), noOrderCustomers = current.selected.customers.filter(function (customer) { return !(customerOrders.get(customer.customerKey) || []).length; }), openOrderKeys = new Set(current.selected.orders.filter(function (order) { return order.kind === 'regular' && order.status !== 'Ausgeliefert' && order.status !== 'Bezahlt'; }).map(function (order) { return order.customerKey; })), openInvoiceKeys = new Set(current.selected.invoices.filter(function (invoice) { return invoice.openCents > 0 && !invoice.cancelled; }).map(function (invoice) { return invoice.customerKey; }));
    var acceptedQuotes = current.selected.orders.filter(function (order) { return order.kind === 'regular' && (order.originQuoteNo || order.quoteApprovedAt); }), orderTimeline = category(current.regular, function (order) { return order.createdDate ? order.createdDate.slice(0, 7) : 'ohne Datum'; }, function (order) { return order.totalCents; }), invoiceTimeline = category(current.validInvoices, function (invoice) { return invoice.invoiceDate ? invoice.invoiceDate.slice(0, 7) : 'ohne Datum'; }, function (invoice) { return invoice.amountCents; });
    var houseVisitKeys = new Set(current.selected.orders.filter(function (order) { return order.type === 'Hausbesuchsauftrag'; }).map(function (order) { return order.customerKey; })), appointmentLinks = appointmentOrderLinks(current.appointments, current.regular), paymentRows = [];
    current.validInvoices.forEach(function (invoice) { invoice.payments.forEach(function (payment) { if (!range.from || inRange(payment.date, range)) paymentRows.push({ entityType: 'payment', id: invoice.id + ':' + payment.date, invoiceNo: invoice.invoiceNo, customerName: invoice.customerName, date: payment.date, amountCents: payment.amountCents, method: payment.method }); }); });
    var lastActivity = current.selected.customers.map(function (customer) { var dates = [customer.createdDate]; current.selected.orders.forEach(function (order) { if (order.customerKey === customer.customerKey) dates.push(order.lastActivityDate || order.createdDate); }); current.selected.invoices.forEach(function (invoice) { if (invoice.customerKey === customer.customerKey) dates.push(invoice.invoiceDate); }); current.selected.appointments.forEach(function (appointment) { if (appointment.customerKey === customer.customerKey) dates.push(appointment.date); }); return { customer: customer, date: dates.filter(Boolean).sort().pop() || '' }; }).sort(function (left, right) { return right.date.localeCompare(left.date); });
    return {
      generatedAt: new Date().toISOString(), range: range, comparisonRange: comparison, filters: Object.assign({}, options.filters || {}), metrics: current.metrics,
      sections: {
        orders: { byStatus: category(current.orders, function (order) { return order.cancelled ? 'Storniert' : order.statusReviewRequired ? 'Statusprüfung erforderlich' : order.status; }, function (order) { return order.kind === 'regular' && !order.cancelled ? order.totalCents : 0; }), byType: category(current.regular, function (order) { return order.type; }, function (order) { return order.totalCents; }), averageByType: category(current.regular, function (order) { return order.type; }, function (order) { return order.totalCents; }).map(function (entry) { entry.averageCents = entry.count ? Math.round(entry.valueCents / entry.count) : 0; return entry; }), byCreated: orderTimeline, byDelivery: category(current.deliveries, function (order) { return order.deliveredDate ? order.deliveredDate.slice(0, 7) : 'ohne Datum'; }), stageDurations: averageStageDurations(current.regular), draftAge: category(current.drafts, function (order) { var days = daysBetween(order.createdDate, options.now || new Date().toISOString().slice(0, 10)); return days == null ? 'ohne Datum' : days <= 7 ? '0–7 Tage' : days <= 30 ? '8–30 Tage' : 'älter als 30 Tage'; }), quoteAge: category(current.quotes, function (order) { var days = daysBetween(order.createdDate, options.now || new Date().toISOString().slice(0, 10)); return days == null ? 'ohne Datum' : days <= 7 ? '0–7 Tage' : days <= 30 ? '8–30 Tage' : 'älter als 30 Tage'; }), acceptedQuotes: acceptedQuotes, unacceptedQuotes: current.quotes, open: current.selected.orders.filter(function (order) { return order.kind === 'regular' && order.status !== 'Ausgeliefert' && order.status !== 'Bezahlt'; }), overdue: current.selected.orders.filter(function (order) { return order.kind === 'regular' && order.status !== 'Ausgeliefert' && order.status !== 'Bezahlt' && order.dueDate && order.dueDate < (options.now || new Date().toISOString().slice(0, 10)); }) },
        invoices: { timeline: invoiceTimeline, byStatus: category(current.invoices, function (invoice) { return invoice.reviewRequired ? 'Prüfung erforderlich' : invoice.baseStatus; }, function (invoice) { return invoice.amountCents; }), largestOpen: current.invoices.filter(function (invoice) { return invoice.openCents > 0 && !invoice.cancelled; }).sort(function (a, b) { return b.openCents - a.openCents; }).slice(0, 10), byOrderType: category(current.validInvoices, function (invoice) { var linked = current.selected.orders.find(function (order) { return invoice.orderIds.includes(String(order.id)); }); return linked ? linked.type : 'nicht klassifiziert'; }, function (invoice) { return invoice.amountCents; }), byCustomerGroup: category(current.validInvoices, function (invoice) { return customerGroupForInvoice(invoice, current.selected.customers, houseVisitKeys); }, function (invoice) { return invoice.amountCents; }), byPaymentMethod: category(paymentRows, function (payment) { return payment.method; }, function (payment) { return payment.amountCents; }), paymentTimeline: category(paymentRows, function (payment) { return payment.date ? payment.date.slice(0, 7) : 'ohne Buchungsdatum'; }, function (payment) { return payment.amountCents; }), payments: paymentRows, averageInvoiceCents: average(current.validInvoices, function (invoice) { return invoice.amountCents; }), installmentVolumeCents: sum(current.validInvoices.filter(function (invoice) { return invoice.plans.length; }), function (invoice) { return invoice.amountCents; }), openInstallmentCents: sum(current.validInvoices.filter(function (invoice) { return invoice.plans.length; }), function (invoice) { return invoice.openCents; }) },
        customers: { total: current.selected.customers.length, newCount: current.customers.length, returning: returningCustomers, multipleOrders: returningCustomers, averageOrders: current.selected.customers.length ? Math.round(current.selected.orders.length / current.selected.customers.length * 100) / 100 : 0, averageRevenueCents: current.selected.customers.length ? Math.round(sum(current.validInvoices, function (invoice) { return invoice.amountCents; }) / current.selected.customers.length) : 0, withoutOrder: noOrderCustomers, withOpenOrder: current.selected.customers.filter(function (customer) { return openOrderKeys.has(customer.customerKey); }), withOpenInvoice: current.selected.customers.filter(function (customer) { return openInvoiceKeys.has(customer.customerKey); }), lastActivity: lastActivity, byAge: category(current.selected.customers, function (customer) { return ageGroup(customer.birth, options.now); }), byLocation: category(current.selected.customers, function (customer) { return [customer.postalCode, customer.city].filter(Boolean).join(' ') || 'nicht klassifiziert'; }), houseVisit: houseVisitKeys.size, facilities: current.selected.customers.filter(function (customer) { return customer.facility; }) },
        products: { glassesType: category(current.regular, function (order) { return order.glassesType; }), lensType: category(current.regular, function (order) { return order.lensType; }), manufacturer: category(current.regular, function (order) { return order.manufacturer; }), productLine: category(current.regular, function (order) { return order.productLine; }), material: category(current.regular, function (order) { return order.material; }), coating: category(current.regular, function (order) { return order.coating; }), frame: category(current.regular, function (order) { return order.frame; }), contact: category(current.regular.filter(function (order) { return order.type === 'Kontaktlinsenauftrag'; }), function (order) { return order.contactProduct; }), repairs: category(current.regular.filter(function (order) { return order.type === 'Reparaturauftrag'; }), function (order) { return order.repairType; }), additionalServices: category(current.regular.reduce(function (rows, order) { order.additionalServices.forEach(function (label) { rows.push({ label: label, order: order }); }); return rows; }, []), function (entry) { return entry.label; }), averageProductPriceCents: average(current.regular.filter(function (order) { return order.productPriceCents > 0; }), function (order) { return order.productPriceCents; }), averageTotalPriceCents: average(current.regular, function (order) { return order.totalCents; }), products: category(current.regular, function (order) { return order.product; }, function (order) { return order.totalCents; }) },
        appointments: { total: current.appointments.length, newCount: current.appointments.length, cancelled: current.appointments.filter(function (item) { return item.cancelled; }), noShow: current.appointments.filter(function (item) { return item.noShow; }), houseVisits: current.appointments.filter(function (item) { return item.houseVisit; }), byMonth: category(current.appointments, function (item) { return item.date ? item.date.slice(0, 7) : 'ohne Datum'; }), byService: category(current.appointments, function (item) { return item.service; }), byLocation: category(current.appointments, function (item) { return item.location; }), appointmentOrderLinks: appointmentLinks, averageAppointmentToOrderDays: appointmentLinks.length ? Math.round(sum(appointmentLinks, function (link) { return link.days; }) / appointmentLinks.length * 10) / 10 : null, appointmentToOrderRate: current.appointments.filter(function (item) { return !item.cancelled && !item.noShow; }).length ? Math.round(appointmentLinks.length / current.appointments.filter(function (item) { return !item.cancelled && !item.noShow; }).length * 1000) / 10 : null, quoteToOrderRate: current.quotes.length + acceptedQuotes.length ? Math.round(acceptedQuotes.length / (current.quotes.length + acceptedQuotes.length) * 1000) / 10 : null },
        quality: { issues: quality, byType: category(quality, function (issue) { return issue.label; }), trashCount: model.orders.filter(function (order) { return order.trash; }).length }
      },
      detailIndex: Object.fromEntries(current.metrics.map(function (item) { return [item.id, item.records]; })), filteredCounts: { orders: current.orders.length, invoices: current.invoices.length, customers: current.selected.customers.length, appointments: current.appointments.length }, modelCounts: { orders: model.orders.length, invoices: model.invoices.length, customers: model.customers.length, appointments: model.appointments.length }
    };
  }
  function aggregateExport(report) {
    return { format: 'sehvia-statistics-report-v1', generatedAt: report.generatedAt, range: report.range, comparisonRange: report.comparisonRange, filters: report.filters, metrics: report.metrics.map(function (item) { return { id: item.id, label: item.label, value: item.value, kind: item.kind, comparison: item.comparison, explanation: item.explanation }; }), distributions: { ordersByStatus: report.sections.orders.byStatus.map(stripCategory), ordersByType: report.sections.orders.byType.map(stripCategory), invoicesByStatus: report.sections.invoices.byStatus.map(stripCategory), products: report.sections.products.products.map(stripCategory), appointments: report.sections.appointments.byService.map(stripCategory), dataQuality: report.sections.quality.byType.map(stripCategory) }, counts: report.filteredCounts };
  }
  function stripCategory(item) { return { label: item.label, count: item.count, valueCents: item.valueCents }; }

  return Object.freeze({ STATUS_CATALOG: STATUS_CATALOG, toCents: toCents, isoDate: isoDate, rangeForPreset: rangeForPreset, comparisonRange: comparisonRange, statusInfo: statusInfo, buildModel: buildModel, buildModelAsync: buildModelAsync, reportFromModel: reportFromModel, aggregateExport: aggregateExport, dimensionFilter: dimensionFilter });
});
