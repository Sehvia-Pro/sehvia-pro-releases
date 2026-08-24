(function () {
  'use strict';

  var overlay = null;
  var model = null;
  var report = null;
  var detailState = null;
  var cache = { signature: '', model: null };
  var calculationToken = 0;
  var filterTimer = 0;
  var opening = false;
  var lastFocus = null;
  var invoiceCore = null;
  var statsCore = null;

  function h(value) { return String(value == null ? '' : value).replace(/[&<>"']/g, function (character) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]; }); }
  function text(value) { return value == null ? '' : String(value).trim(); }
  function money(cents) { return (Number(cents || 0) / 100).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' }); }
  function number(value, decimals) { return Number(value || 0).toLocaleString('de-DE', { minimumFractionDigits: decimals || 0, maximumFractionDigits: decimals || 0 }); }
  function date(value) { var match = text(value).match(/^(\d{4})-(\d{2})-(\d{2})/); return match ? match[3] + '.' + match[2] + '.' + match[1] : '–'; }
  function formatMetric(metric) { return metric.kind === 'money' ? money(metric.value) : metric.kind === 'days' ? number(metric.value, 1) + ' Tage' : number(metric.value); }
  function isDeleted(order) { return !!(order && (order.recycleBin && order.recycleBin.deletedAt || order.trash && order.trash.deletedAt || order.deleted === true && order.deletedAt)); }
  function isRegularRaw(order) { var info = statsCore.statusInfo(order); return !isDeleted(order) && !info.cancelled && statsCore.STATUS_CATALOG.slice(2).indexOf(info.canonical) >= 0; }
  function actionAllowed(event, name) {
    if (window.sehviaActionForEvent) return !!window.sehviaActionForEvent(event, name);
    if (!event || event.isTrusted === false) return false;
    return true;
  }
  function sourceData() {
    if (typeof window.sehviaReadStatisticsData !== 'function') throw new Error('Die lokale Statistik-Datenquelle ist nicht verfügbar.');
    var source = window.sehviaReadStatisticsData() || {};
    source.orders = Array.isArray(source.orders) ? source.orders : [];
    source.customers = Array.isArray(source.customers) ? source.customers : [];
    source.appointments = Array.isArray(source.appointments) ? source.appointments : [];
    source.tombstones = source.tombstones || {};
    source.invoices = invoiceCore.buildRecords(source.orders.filter(isRegularRaw), source.customers, new Date().toISOString().slice(0, 10));
    return source;
  }
  function sourceSignature(source) {
    function part(items) {
      return items.map(function (item) {
        var fields = item && item.data && item.data.fields || item || {};
        return [item && (item.id || item.key || item.technicalId || item.customerNo), item && (item.updatedAt || item.deletedAt), fields.workflowStatus, fields.orderNo, fields.invoiceJson && String(fields.invoiceJson).length].join(':');
      }).join('|');
    }
    return [part(source.orders), part(source.customers), part(source.appointments), Object.keys(source.tombstones.orders || {}).sort().join(','), Object.keys(source.tombstones.customers || {}).sort().join(',')].join('||');
  }
  function ensureModules() {
    statsCore = window.SehViaStatisticsCore;
    invoiceCore = window.SehViaInvoiceCockpitCore;
    if (!statsCore || !invoiceCore) throw new Error('Die lokalen Statistikmodule konnten nicht geladen werden. Bitte die App vollständig schließen und erneut öffnen.');
  }
  function setBusy(busy, label, progress) {
    if (!overlay) return;
    overlay.setAttribute('aria-busy', busy ? 'true' : 'false');
    var loader = overlay.querySelector('#statsLoader');
    var labelNode = overlay.querySelector('#statsLoaderLabel');
    var bar = overlay.querySelector('#statsProgressBar');
    loader.hidden = !busy;
    if (labelNode) labelNode.textContent = label || 'Statistik wird schrittweise berechnet …';
    if (bar) bar.style.width = Math.max(4, Math.min(100, Number(progress || 4))) + '%';
  }
  function filterValues() {
    var value = function (id) { return overlay.querySelector('#' + id) && overlay.querySelector('#' + id).value || ''; };
    return {
      orderStatus: value('statsStatus'), orderType: value('statsType'), customer: value('statsCustomer'), customerNo: value('statsCustomerNo'), orderNo: value('statsOrderNo'), invoiceNo: value('statsInvoiceNo'), city: value('statsCity'), postalCode: value('statsPostal'), product: value('statsProduct'), payment: value('statsPayment'), withRates: overlay.querySelector('#statsRates').checked, quality: overlay.querySelector('#statsQualityOnly').checked
    };
  }
  function reportOptions() {
    return {
      period: overlay.querySelector('#statsPeriod').value,
      customFrom: overlay.querySelector('#statsFrom').value,
      customTo: overlay.querySelector('#statsTo').value,
      comparison: overlay.querySelector('#statsComparison').value,
      now: new Date().toISOString().slice(0, 10),
      filters: filterValues()
    };
  }
  async function calculate(forceModel) {
    var token = ++calculationToken;
    setBusy(true, 'Lokale Daten werden schrittweise gelesen …', 5);
    await new Promise(function (resolve) { requestAnimationFrame(function () { setTimeout(resolve, 0); }); });
    try {
      ensureModules();
      var source = sourceData();
      var signature = sourceSignature(source);
      if (forceModel || !cache.model || cache.signature !== signature) {
        model = await statsCore.buildModelAsync(source, {
          batchSize: 75,
          onProgress: function (state) {
            if (token !== calculationToken) return;
            var percent = state.total ? 8 + Math.round(state.completed / state.total * 70) : 50;
            setBusy(true, state.phase + ' werden ausgewertet …', percent);
          }
        });
        if (token !== calculationToken) return;
        cache = { signature: signature, model: model };
      } else model = cache.model;
      setBusy(true, 'Kennzahlen und Vergleich werden erstellt …', 88);
      await new Promise(function (resolve) { setTimeout(resolve, 0); });
      report = statsCore.reportFromModel(model, reportOptions());
      if (token !== calculationToken) return;
      detailState = null;
      renderReport();
      setBusy(false);
    } catch (error) {
      console.error('SehVia Statistik:', error);
      setBusy(false);
      var errorNode = overlay.querySelector('#statsError');
      errorNode.hidden = false;
      errorNode.textContent = error && error.message || 'Die Statistik konnte nicht berechnet werden.';
    }
  }
  function scheduleCalculate() {
    clearTimeout(filterTimer);
    filterTimer = setTimeout(function () { calculate(false); }, 260);
  }
  function resetFilters(event) {
    if (event && !actionAllowed(event, 'statistics-reset-filters')) return;
    ['statsStatus', 'statsType', 'statsCustomer', 'statsCustomerNo', 'statsOrderNo', 'statsInvoiceNo', 'statsCity', 'statsPostal', 'statsProduct', 'statsPayment'].forEach(function (id) { overlay.querySelector('#' + id).value = ''; });
    overlay.querySelector('#statsRates').checked = false;
    overlay.querySelector('#statsQualityOnly').checked = false;
    overlay.querySelector('#statsPeriod').value = 'year';
    overlay.querySelector('#statsComparison').value = 'previous';
    overlay.querySelector('#statsFrom').value = '';
    overlay.querySelector('#statsTo').value = '';
    updateCustomPeriod();
    calculate(false);
  }
  function updateCustomPeriod() {
    var custom = overlay.querySelector('#statsPeriod').value === 'custom';
    overlay.querySelector('#statsCustomRange').hidden = !custom;
  }
  function metricComparison(metric) {
    var comparison = metric.comparison || {};
    if (!comparison.available) return '<span class="stats-comparison neutral">Kein Vergleich möglich</span>';
    var absolute = metric.kind === 'money' ? money(comparison.absolute) : metric.kind === 'days' ? number(comparison.absolute, 1) + ' Tage' : number(comparison.absolute);
    var sign = comparison.absolute > 0 ? '+' : '';
    var percent = comparison.percent == null ? comparison.label : (comparison.percent > 0 ? '+' : '') + number(comparison.percent, 1) + ' %';
    return '<span class="stats-comparison ' + (comparison.absolute > 0 ? 'up' : comparison.absolute < 0 ? 'down' : 'neutral') + '">' + h(sign + absolute) + ' · ' + h(percent) + '</span>';
  }
  function renderMetrics() {
    overlay.querySelector('#statsMetrics').innerHTML = report.metrics.map(function (metric) {
      return '<article class="stats-kpi"><button type="button" data-stats-metric="' + h(metric.id) + '" aria-label="Details zu ' + h(metric.label) + '"><span>' + h(metric.label) + '</span><strong>' + h(formatMetric(metric)) + '</strong>' + metricComparison(metric) + '</button><details><summary>Berechnung erklären</summary><p>' + h(metric.explanation) + '</p></details></article>';
    }).join('');
  }
  function renderBars(target, rows, valueMode, emptyLabel) {
    var host = overlay.querySelector(target);
    var list = (rows || []).slice(0, 12);
    if (!list.length) { host.innerHTML = '<div class="stats-empty">' + h(emptyLabel || 'Keine Daten im gewählten Filter.') + '</div>'; return; }
    var max = Math.max.apply(Math, list.map(function (row) { return valueMode === 'money' ? row.valueCents : valueMode === 'days' ? row.valueDays : row.count; }).concat([1]));
    host.innerHTML = '<div class="stats-bars">' + list.map(function (row, index) {
      var value = valueMode === 'money' ? row.valueCents : valueMode === 'days' ? row.valueDays : row.count;
      var label = valueMode === 'money' ? money(value) + ' · ' + row.count : valueMode === 'days' ? number(value, 1) + ' Tage · ' + row.count + ' Übergänge' : number(row.count);
      return '<button type="button" class="stats-bar-row" data-stats-group="' + h(target) + '" data-stats-index="' + index + '"><span class="stats-bar-label">' + h(row.label) + '</span><span class="stats-bar-track"><span style="width:' + Math.max(2, Math.round(value / max * 100)) + '%"></span></span><strong>' + h(label) + '</strong></button>';
    }).join('') + '</div>';
  }
  function summaryCard(title, rows) {
    return '<article class="stats-summary-card"><h3>' + h(title) + '</h3><dl>' + rows.map(function (row) { return '<dt>' + h(row[0]) + '</dt><dd>' + h(row[1]) + '</dd>'; }).join('') + '</dl></article>';
  }
  function renderSections() {
    var sections = report.sections;
    renderBars('#statsOrdersStatus', sections.orders.byStatus, 'count');
    renderBars('#statsOrdersType', sections.orders.byType, 'money');
    renderBars('#statsOrderTimeline', sections.orders.byCreated, 'money');
    renderBars('#statsDeliveryTimeline', sections.orders.byDelivery, 'count');
    renderBars('#statsStageDurations', sections.orders.stageDurations, 'days');
    renderBars('#statsDraftAge', sections.orders.draftAge, 'count');
    renderBars('#statsQuoteAge', sections.orders.quoteAge, 'count');
    renderBars('#statsInvoiceTimeline', sections.invoices.timeline, 'money');
    renderBars('#statsInvoiceStatus', sections.invoices.byStatus, 'money');
    renderBars('#statsInvoiceOrderType', sections.invoices.byOrderType, 'money');
    renderBars('#statsInvoiceCustomerGroup', sections.invoices.byCustomerGroup, 'money');
    renderBars('#statsPaymentMethod', sections.invoices.byPaymentMethod, 'money', 'Keine eindeutig belegte Zahlungsart vorhanden.');
    renderBars('#statsPaymentTimeline', sections.invoices.paymentTimeline, 'money', 'Keine Zahlungseingänge mit Buchungsnachweis im Zeitraum.');
    renderBars('#statsCustomerLocation', sections.customers.byLocation, 'count');
    renderBars('#statsCustomerAge', sections.customers.byAge, 'count');
    renderBars('#statsProducts', sections.products.products, 'money');
    renderBars('#statsGlassesTypes', sections.products.glassesType, 'count');
    renderBars('#statsLensTypes', sections.products.lensType, 'count');
    renderBars('#statsManufacturers', sections.products.manufacturer, 'count');
    renderBars('#statsProductLines', sections.products.productLine, 'count');
    renderBars('#statsMaterials', sections.products.material, 'count');
    renderBars('#statsCoatings', sections.products.coating, 'count');
    renderBars('#statsFrames', sections.products.frame, 'count');
    renderBars('#statsContactProducts', sections.products.contact, 'count');
    renderBars('#statsRepairTypes', sections.products.repairs, 'count');
    renderBars('#statsAdditionalServices', sections.products.additionalServices, 'count');
    renderBars('#statsAppointments', sections.appointments.byService, 'count', 'Keine lokal vorhandenen Termindaten im gewählten Zeitraum.');
    renderBars('#statsAppointmentLocation', sections.appointments.byLocation, 'count', 'Keine lokal vorhandenen Termindaten im gewählten Zeitraum.');
    renderBars('#statsQuality', sections.quality.byType, 'count', 'Keine Datenqualitätsprobleme erkannt.');
    overlay.querySelector('#statsOrderSummary').innerHTML = summaryCard('Auftragsverlauf', [
      ['Offene Aufträge', sections.orders.open.length], ['Überfällige Aufträge', sections.orders.overdue.length], ['Entwürfe', report.metrics.find(function (item) { return item.id === 'drafts'; }).value], ['Kostenvoranschläge', report.metrics.find(function (item) { return item.id === 'quotes'; }).value], ['Angenommene KVA', sections.orders.acceptedQuotes.length], ['Nicht angenommene KVA', sections.orders.unacceptedQuotes.length]
    ]);
    overlay.querySelector('#statsInvoiceSummary').innerHTML = summaryCard('Rechnungen & Raten', [
      ['Größte offene Forderungen', sections.invoices.largestOpen.length], ['Ratenvolumen', money(sections.invoices.installmentVolumeCents)], ['Noch offene Raten', money(sections.invoices.openInstallmentCents)], ['Ø Rechnungsbetrag', money(sections.invoices.averageInvoiceCents)], ['Belegte Zahlungseingänge', sections.invoices.payments.length]
    ]);
    overlay.querySelector('#statsCustomerSummary').innerHTML = summaryCard('Kunden', [
      ['Gesamtkunden im Filter', sections.customers.total], ['Wiederkehrende Kunden', sections.customers.returning.length], ['Kunden ohne Auftrag', sections.customers.withoutOrder.length], ['Mit offenem Auftrag', sections.customers.withOpenOrder.length], ['Mit offener Rechnung', sections.customers.withOpenInvoice.length], ['Letzte dokumentierte Aktivität', sections.customers.lastActivity.length ? date(sections.customers.lastActivity[0].date) : 'nicht vorhanden'], ['Ø Aufträge je Kunde', number(sections.customers.averageOrders, 2)], ['Ø Umsatz je Kunde', money(sections.customers.averageRevenueCents)], ['Hausbesuchskunden', sections.customers.houseVisit], ['Einrichtungskunden', sections.customers.facilities.length]
    ]);
    overlay.querySelector('#statsAppointmentSummary').innerHTML = summaryCard('Termine & Hausbesuche', [
      ['Lokale Termine', sections.appointments.total], ['Abgesagt', sections.appointments.cancelled.length], ['Nicht wahrgenommen', sections.appointments.noShow.length], ['Hausbesuche', sections.appointments.houseVisits.length], ['Ø Termin bis Auftrag', sections.appointments.averageAppointmentToOrderDays == null ? 'nicht berechenbar' : number(sections.appointments.averageAppointmentToOrderDays, 1) + ' Tage'], ['Termin-zu-Auftrag-Quote', sections.appointments.appointmentToOrderRate == null ? 'nicht berechenbar' : number(sections.appointments.appointmentToOrderRate, 1) + ' %'], ['KVA-zu-Auftrag-Quote', sections.appointments.quoteToOrderRate == null ? 'nicht berechenbar' : number(sections.appointments.quoteToOrderRate, 1) + ' %']
    ]);
    overlay.querySelector('#statsProductSummary').innerHTML = summaryCard('Preise', [['Ø dokumentierter Produktpreis', money(sections.products.averageProductPriceCents)], ['Ø Gesamtpreis', money(sections.products.averageTotalPriceCents)]]);
  }
  function renderReport() {
    overlay.querySelector('#statsError').hidden = true;
    overlay.querySelector('#statsMain').hidden = false;
    overlay.querySelector('#statsDetail').hidden = true;
    overlay.querySelector('#statsRangeLabel').textContent = report.range.label + (report.comparisonRange ? ' · Vergleich: ' + report.comparisonRange.label : ' · Kein sinnvoller Vergleich');
    overlay.querySelector('#statsCounts').textContent = report.filteredCounts.orders + ' Vorgänge · ' + report.filteredCounts.invoices + ' Rechnungen · ' + report.filteredCounts.customers + ' Kunden · ' + report.filteredCounts.appointments + ' lokal vorhandene Termine';
    renderMetrics();
    renderSections();
  }
  function safeRecordRow(record) {
    return {
      type: record.entityType || 'data',
      id: record.id || '',
      number: record.publicNo || record.invoiceNo || record.customerNo || '',
      date: record.createdDate || record.invoiceDate || record.date || '',
      status: record.status || record.baseStatus || '',
      customer: record.customerName || '',
      amount: record.totalCents != null ? money(record.totalCents) : record.amountCents != null ? money(record.amountCents) : ''
    };
  }
  function entityButton(record) {
    if (record.entityType === 'order' && record.id) return '<button type="button" class="btn secondary" data-stats-entity="order" data-stats-id="' + h(record.id) + '">Auftrag öffnen</button>';
    if (record.entityType === 'invoice' && record.orderIds && record.orderIds.length) return '<button type="button" class="btn secondary" data-stats-entity="invoice" data-stats-id="' + h(record.orderIds[0]) + '">Rechnung öffnen</button>';
    if (record.entityType === 'customer' && record.id) return '<button type="button" class="btn secondary" data-stats-entity="customer" data-stats-id="' + h(record.id) + '">Kundenakte öffnen</button>';
    return '';
  }
  function openDetail(title, records, explanation) {
    detailState = { title: title, records: records || [], explanation: explanation || '' };
    overlay.querySelector('#statsMain').hidden = true;
    overlay.querySelector('#statsDetail').hidden = false;
    overlay.querySelector('#statsDetailTitle').textContent = title;
    overlay.querySelector('#statsDetailExplanation').textContent = explanation || 'Zugrunde liegende lokale Datensätze.';
    var body = overlay.querySelector('#statsDetailBody');
    body.innerHTML = (records || []).length ? records.map(function (record) {
      var row = safeRecordRow(record);
      return '<tr><td data-label="Art">' + h(row.type) + '</td><td data-label="Nummer"><strong>' + h(row.number || '–') + '</strong><br><small>' + h(row.id || 'ohne technische ID') + '</small></td><td data-label="Datum">' + h(date(row.date)) + '</td><td data-label="Kunde">' + h(row.customer || '–') + '</td><td data-label="Status">' + h(row.status || '–') + '</td><td data-label="Betrag">' + h(row.amount || '–') + '</td><td data-label="Aktion">' + entityButton(record) + '</td></tr>';
    }).join('') : '<tr><td colspan="7">Keine zugrunde liegenden Datensätze.</td></tr>';
    overlay.querySelector('#statsDetailBack').focus();
  }
  function metricDetail(id) {
    var metric = report.metrics.find(function (item) { return item.id === id; });
    if (metric) openDetail(metric.label, report.detailIndex[id] || [], metric.explanation);
  }
  function groupDetail(target, index) {
    var map = {
      '#statsOrdersStatus': report.sections.orders.byStatus,
      '#statsOrdersType': report.sections.orders.byType,
      '#statsOrderTimeline': report.sections.orders.byCreated,
      '#statsDeliveryTimeline': report.sections.orders.byDelivery,
      '#statsStageDurations': report.sections.orders.stageDurations,
      '#statsDraftAge': report.sections.orders.draftAge,
      '#statsQuoteAge': report.sections.orders.quoteAge,
      '#statsInvoiceTimeline': report.sections.invoices.timeline,
      '#statsInvoiceStatus': report.sections.invoices.byStatus,
      '#statsInvoiceOrderType': report.sections.invoices.byOrderType,
      '#statsInvoiceCustomerGroup': report.sections.invoices.byCustomerGroup,
      '#statsPaymentMethod': report.sections.invoices.byPaymentMethod,
      '#statsPaymentTimeline': report.sections.invoices.paymentTimeline,
      '#statsCustomerLocation': report.sections.customers.byLocation,
      '#statsCustomerAge': report.sections.customers.byAge,
      '#statsProducts': report.sections.products.products,
      '#statsGlassesTypes': report.sections.products.glassesType,
      '#statsLensTypes': report.sections.products.lensType,
      '#statsManufacturers': report.sections.products.manufacturer,
      '#statsProductLines': report.sections.products.productLine,
      '#statsMaterials': report.sections.products.material,
      '#statsCoatings': report.sections.products.coating,
      '#statsFrames': report.sections.products.frame,
      '#statsContactProducts': report.sections.products.contact,
      '#statsRepairTypes': report.sections.products.repairs,
      '#statsAdditionalServices': report.sections.products.additionalServices,
      '#statsAppointments': report.sections.appointments.byService,
      '#statsAppointmentLocation': report.sections.appointments.byLocation,
      '#statsQuality': report.sections.quality.byType
    };
    var row = (map[target] || [])[Number(index)];
    if (!row) return;
    openDetail(row.label, row.records || [], 'Gefilterte Detailansicht der ausgewählten Diagrammgruppe.');
  }
  function returnFromDetail() {
    detailState = null;
    overlay.querySelector('#statsDetail').hidden = true;
    overlay.querySelector('#statsMain').hidden = false;
    overlay.querySelector('#statsMetrics button') && overlay.querySelector('#statsMetrics button').focus();
  }
  function leaveForEntity(event, kind, id) {
    if (!actionAllowed(event, 'statistics-open-' + kind)) return;
    closeCockpit();
    if (!window.sehviaStatisticsOpenEntity || !window.sehviaStatisticsOpenEntity(kind, id, event)) alert('Der ausgewählte Datensatz konnte nicht eindeutig geöffnet werden.');
  }
  function csvCell(value) { var output = String(value == null ? '' : value).replace(/"/g, '""'); return '"' + output + '"'; }
  function currentCsv() {
    if (detailState) {
      var rows = detailState.records.map(safeRecordRow);
      return '\ufeffArt;Technische ID;Nummer;Datum;Status;Kunde;Betrag\r\n' + rows.map(function (row) { return [row.type, row.id, row.number, row.date, row.status, row.customer, row.amount].map(csvCell).join(';'); }).join('\r\n');
    }
    return '\ufeffKennzahl;Wert;Einheit;Vergleich absolut;Vergleich Prozent;Berechnungsgrundlage\r\n' + report.metrics.map(function (metric) { return [metric.label, metric.value, metric.kind, metric.comparison && metric.comparison.absolute, metric.comparison && metric.comparison.percent, metric.explanation].map(csvCell).join(';'); }).join('\r\n');
  }
  function saveText(filename, mime, content) {
    if (window.AndroidBridge && typeof window.AndroidBridge.saveTextFile === 'function') { window.AndroidBridge.saveTextFile(filename, mime, content); return; }
    var blob = new Blob([content], { type: mime });
    var url = URL.createObjectURL(blob);
    var link = document.createElement('a'); link.href = url; link.download = filename; document.body.append(link); link.click(); link.remove(); setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
  }
  function exportCsv(event) { if (!actionAllowed(event, 'statistics-export-csv')) return; saveText('SehVia-Statistik-' + new Date().toISOString().slice(0, 10) + '.csv', 'text/csv;charset=utf-8', currentCsv()); }
  function exportJson(event) { if (!actionAllowed(event, 'statistics-export-json')) return; saveText('SehVia-Statistik-' + new Date().toISOString().slice(0, 10) + '.json', 'application/json;charset=utf-8', JSON.stringify(statsCore.aggregateExport(report), null, 2)); }
  function printDocument() {
    var metrics = report.metrics.map(function (metric) { return '<tr><td>' + h(metric.label) + '</td><td>' + h(formatMetric(metric)) + '</td><td>' + h(metric.explanation) + '</td></tr>'; }).join('');
    return '<!doctype html><html><head><meta charset="utf-8"><style>@page{size:A4 portrait;margin:13mm}body{font-family:Arial,sans-serif;color:#17302d}h1,h2{color:#075c55}table{width:100%;border-collapse:collapse;font-size:10pt}th,td{border:1px solid #c9d8d5;padding:6px;text-align:left}small{color:#526762}.meta{margin-bottom:14px}.grid{display:grid;grid-template-columns:1fr 1fr;gap:8px}</style></head><body><h1>SehVia Statistik-Cockpit</h1><div class="meta">Zeitraum: ' + h(report.range.label) + '<br>Erstellt: ' + h(new Date(report.generatedAt).toLocaleString('de-DE')) + '</div><h2>Kennzahlen</h2><table><thead><tr><th>Kennzahl</th><th>Wert</th><th>Berechnung</th></tr></thead><tbody>' + metrics + '</tbody></table><h2>Datenqualität</h2><p>' + h(report.sections.quality.issues.length) + ' Prüfhinweise. Papierkorb: ' + h(report.sections.quality.trashCount) + ' Datensätze.</p></body></html>';
  }
  function printStats(event) {
    if (!actionAllowed(event, 'statistics-print')) return;
    var htmlDocument = printDocument();
    if (window.AndroidBridge && typeof window.AndroidBridge.printHtml === 'function') { window.AndroidBridge.printHtml('SehVia-Statistik-' + new Date().toISOString().slice(0, 10), htmlDocument, 'A4_PORTRAIT'); return; }
    var frame = document.createElement('iframe'); frame.hidden = true; frame.srcdoc = htmlDocument; document.body.append(frame); frame.onload = function () { try { frame.contentWindow.focus(); frame.contentWindow.print(); } finally { setTimeout(function () { frame.remove(); }, 1600); } };
  }
  function closeCockpit() {
    ++calculationToken;
    clearTimeout(filterTimer);
    if (!overlay) return;
    overlay.hidden = true;
    document.body.classList.toggle('workflow-overlay-open', Array.from(document.querySelectorAll('.order-start-overlay')).some(function (item) { return !item.hidden && item !== overlay && getComputedStyle(item).display !== 'none'; }));
    if (lastFocus && document.contains(lastFocus)) lastFocus.focus();
  }
  function keydown(event) {
    if (event.key === 'Escape') { if (detailState) returnFromDetail(); else closeCockpit(); }
    if (event.key === 'Tab') {
      var focusable = Array.from(overlay.querySelectorAll('button:not([disabled]),input:not([disabled]),select:not([disabled]),summary,[tabindex]:not([tabindex="-1"])')).filter(function (node) { return !node.closest('[hidden]'); });
      if (!focusable.length) return;
      var first = focusable[0], last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
  }
  function bind() {
    overlay.querySelector('#statsClose').addEventListener('click', function (event) { if (actionAllowed(event, 'statistics-close')) closeCockpit(); });
    overlay.querySelector('#statsReset').addEventListener('click', resetFilters);
    overlay.querySelector('#statsDetailBack').addEventListener('click', function (event) { if (actionAllowed(event, 'statistics-detail-back')) returnFromDetail(); });
    overlay.querySelector('#statsExportCsv').addEventListener('click', exportCsv);
    overlay.querySelector('#statsExportJson').addEventListener('click', exportJson);
    overlay.querySelector('#statsPrint').addEventListener('click', printStats);
    overlay.querySelector('#statsPeriod').addEventListener('change', function () { updateCustomPeriod(); scheduleCalculate(); });
    overlay.querySelectorAll('.stats-filter input,.stats-filter select').forEach(function (input) { if (input.id !== 'statsPeriod') input.addEventListener(input.type === 'text' ? 'input' : 'change', scheduleCalculate); });
    overlay.querySelector('#statsMetrics').addEventListener('click', function (event) { var button = event.target.closest('[data-stats-metric]'); if (button && actionAllowed(event, 'statistics-metric-detail')) metricDetail(button.dataset.statsMetric); });
    overlay.querySelector('#statsSections').addEventListener('click', function (event) { var button = event.target.closest('[data-stats-group]'); if (button && actionAllowed(event, 'statistics-group-detail')) groupDetail(button.dataset.statsGroup, button.dataset.statsIndex); });
    overlay.querySelector('#statsDetailBody').addEventListener('click', function (event) { var button = event.target.closest('[data-stats-entity]'); if (button) leaveForEntity(event, button.dataset.statsEntity, button.dataset.statsId); });
    overlay.addEventListener('click', function (event) { if (event.target === overlay && actionAllowed(event, 'statistics-backdrop-close')) closeCockpit(); });
    overlay.addEventListener('keydown', keydown);
  }
  function ensureCockpit() {
    if (overlay) return;
    overlay = document.createElement('div');
    overlay.id = 'statisticsCockpitOverlay';
    overlay.className = 'order-start-overlay stats-overlay';
    overlay.hidden = true;
    overlay.innerHTML = '<div class="order-start-dialog stats-dialog" role="dialog" aria-modal="true" aria-labelledby="statsTitle"><header class="stats-heading"><div><span class="section-kicker">Ausschließlich lesende Auswertung</span><h2 id="statsTitle">Statistik-Cockpit</h2><p>Lokale Kunden-, Auftrags-, Rechnungs-, Zahlungs-, Produkt- und Termindaten auswerten. Filtern und Exportieren verändert keine Nutzdaten.</p></div><button type="button" class="btn secondary" id="statsClose">Schließen</button></header>' +
      '<div id="statsLoader" class="stats-loader" role="status"><div><strong id="statsLoaderLabel">Statistik wird schrittweise berechnet …</strong><span>Die Oberfläche bleibt bedienbar.</span></div><div class="stats-progress"><span id="statsProgressBar"></span></div></div><div id="statsError" class="notice warn" hidden></div>' +
      '<section class="stats-filter" aria-label="Statistikfilter"><div class="field"><label for="statsPeriod">Zeitraum</label><select id="statsPeriod"><option value="today">heute</option><option value="week">diese Woche</option><option value="month">dieser Monat</option><option value="quarter">dieses Quartal</option><option value="year" selected>dieses Jahr</option><option value="lastYear">letztes Jahr</option><option value="custom">benutzerdefiniert</option><option value="all">gesamter Datenbestand</option></select></div><div id="statsCustomRange" class="stats-custom-range" hidden><div class="field"><label for="statsFrom">Von</label><input id="statsFrom" type="date"></div><div class="field"><label for="statsTo">Bis</label><input id="statsTo" type="date"></div></div><div class="field"><label for="statsComparison">Vergleich</label><select id="statsComparison"><option value="previous">vorheriger gleich langer Zeitraum</option><option value="year">Vorjahreszeitraum</option></select></div>' +
      '<div class="field"><label for="statsStatus">Auftragsstatus</label><select id="statsStatus"><option value="">alle Status</option>' + ['Entwurf', 'Kostenvoranschlag', 'Auftragsbestätigung', 'Bestellt', 'Fertigung', 'Abholbereit', 'Versand', 'Ausgeliefert'].map(function (status) { return '<option>' + status + '</option>'; }).join('') + '</select></div><div class="field"><label for="statsType">Auftragsart</label><select id="statsType"><option value="">alle Auftragsarten</option><option>Brillenauftrag</option><option>Kontaktlinsenauftrag</option><option>Reparaturauftrag</option><option>Hausbesuchsauftrag</option><option>Sonstige Auftragsart</option></select></div>' +
      '<div class="field"><label for="statsCustomer">Kundin / Kunde</label><input id="statsCustomer" type="text" autocomplete="off"></div><div class="field"><label for="statsCustomerNo">Kundennummer</label><input id="statsCustomerNo" type="text" autocomplete="off"></div><div class="field"><label for="statsOrderNo">Auftragsnummer</label><input id="statsOrderNo" type="text" autocomplete="off"></div><div class="field"><label for="statsInvoiceNo">Rechnungsnummer</label><input id="statsInvoiceNo" type="text" autocomplete="off"></div><div class="field"><label for="statsCity">Ort</label><input id="statsCity" type="text" autocomplete="off"></div><div class="field"><label for="statsPostal">Postleitzahl</label><input id="statsPostal" type="text" inputmode="numeric" autocomplete="off"></div><div class="field"><label for="statsProduct">Produktart</label><input id="statsProduct" type="text" autocomplete="off"></div><div class="field"><label for="statsPayment">Zahlung</label><select id="statsPayment"><option value="">alle Zahlungsstände</option><option value="paid">bezahlt</option><option value="partial">teilweise bezahlt</option><option value="open">offen</option><option value="overdue">überfällig</option><option value="cancelled">storniert / korrigiert</option></select></div><label class="stats-check"><input id="statsRates" type="checkbox"> mit Ratenzahlung</label><label class="stats-check"><input id="statsQualityOnly" type="checkbox"> mit Datenqualitätsproblem</label><button type="button" class="btn secondary" id="statsReset">Alle Filter zurücksetzen</button></section>' +
      '<div class="stats-actions"><div><strong id="statsRangeLabel"></strong><small id="statsCounts"></small></div><button type="button" class="btn secondary" id="statsExportCsv">CSV exportieren</button><button type="button" class="btn secondary" id="statsExportJson">Statistik-JSON</button><button type="button" class="btn primary" id="statsPrint">Drucken / PDF</button></div>' +
      '<main id="statsMain"><section><h3 class="stats-section-title">Zentrale Kennzahlen</h3><div id="statsMetrics" class="stats-metrics"></div></section><div id="statsSections"><section class="stats-section"><h3>Auftragsstatistik</h3><div class="stats-chart-grid"><article><h4>Aufträge nach Status</h4><div id="statsOrdersStatus"></div></article><article><h4>Auftragswert nach Auftragsart</h4><div id="statsOrdersType"></div></article><article><h4>Auftragswert nach Anlagezeitraum</h4><div id="statsOrderTimeline"></div></article><article><h4>Auslieferungen nach Zeitraum</h4><div id="statsDeliveryTimeline"></div></article><article><h4>Ø Dauer je Bearbeitungsstufe</h4><div id="statsStageDurations"></div></article><article><h4>Entwürfe nach Alter</h4><div id="statsDraftAge"></div></article><article><h4>Kostenvoranschläge nach Alter</h4><div id="statsQuoteAge"></div></article><div id="statsOrderSummary"></div></div></section><section class="stats-section"><h3>Umsatz und Rechnungen</h3><div class="stats-chart-grid"><article><h4>Fakturierter Umsatz nach Zeitraum</h4><div id="statsInvoiceTimeline"></div></article><article><h4>Rechnungen nach Zahlungsstand</h4><div id="statsInvoiceStatus"></div></article><article><h4>Umsatz nach Auftragsart</h4><div id="statsInvoiceOrderType"></div></article><article><h4>Umsatz nach Kundengruppe</h4><div id="statsInvoiceCustomerGroup"></div></article><article><h4>Belegte Zahlungseingänge</h4><div id="statsPaymentTimeline"></div></article><article><h4>Umsatz nach Zahlungsart</h4><div id="statsPaymentMethod"></div></article><div id="statsInvoiceSummary"></div></div></section><section class="stats-section"><h3>Kundenstatistik</h3><div class="stats-chart-grid"><article><h4>Kunden nach Ort / PLZ</h4><div id="statsCustomerLocation"></div></article><article><h4>Kunden nach Altersgruppe</h4><div id="statsCustomerAge"></div></article><div id="statsCustomerSummary"></div></div></section><section class="stats-section"><h3>Produkte und Versorgungen</h3><div class="stats-chart-grid"><article><h4>Häufigste Produkte</h4><div id="statsProducts"></div></article><article><h4>Brillenarten</h4><div id="statsGlassesTypes"></div></article><article><h4>Glasarten</h4><div id="statsLensTypes"></div></article><article><h4>Glashersteller</h4><div id="statsManufacturers"></div></article><article><h4>Produktlinien</h4><div id="statsProductLines"></div></article><article><h4>Materialien</h4><div id="statsMaterials"></div></article><article><h4>Beschichtungen</h4><div id="statsCoatings"></div></article><article><h4>Fassungen</h4><div id="statsFrames"></div></article><article><h4>Kontaktlinsenprodukte</h4><div id="statsContactProducts"></div></article><article><h4>Reparaturarten</h4><div id="statsRepairTypes"></div></article><article><h4>Zusatzleistungen</h4><div id="statsAdditionalServices"></div></article><div id="statsProductSummary"></div></div><p class="stats-footnote">Fehlende oder uneinheitliche Angaben werden als „nicht klassifiziert“ ausgewiesen.</p></section><section class="stats-section"><h3>Termine und Hausbesuche</h3><div class="stats-chart-grid"><article><h4>Termine nach Leistung</h4><div id="statsAppointments"></div></article><article><h4>Termine nach Ort</h4><div id="statsAppointmentLocation"></div></article><div id="statsAppointmentSummary"></div></div><p class="stats-footnote">Es werden nur bereits lokal vorhandene SimplyBook-Daten ausgewertet. Das Cockpit startet keine externe Abfrage.</p></section><section class="stats-section"><h3>Datenqualität</h3><div class="stats-chart-grid"><article><h4>Prüfhinweise</h4><div id="statsQuality"></div></article></div><p class="stats-footnote">Ausschließlich lesend: keine Reparatur, Zusammenführung, Löschung oder Migration.</p></section></div></main>' +
      '<section id="statsDetail" hidden><div class="stats-detail-heading"><button type="button" class="btn secondary" id="statsDetailBack">← Zurück zur Statistik</button><div><h3 id="statsDetailTitle"></h3><p id="statsDetailExplanation"></p></div></div><div class="stats-table-wrap"><table class="measure-table stats-detail-table"><thead><tr><th>Art</th><th>Nummer / ID</th><th>Datum</th><th>Kunde</th><th>Status</th><th>Betrag</th><th>Aktion</th></tr></thead><tbody id="statsDetailBody"></tbody></table></div></section></div>';
    document.body.append(overlay);
    var style = document.createElement('style');
    style.id = 'statisticsCockpitStyle';
    style.textContent = '.stats-dialog{width:min(1500px,100%);max-height:97vh;overflow:auto;background:#f7fbfa}.stats-heading{display:flex;justify-content:space-between;align-items:flex-start;gap:18px;position:sticky;top:0;z-index:8;background:#fff;border-bottom:1px solid #d8e4e1;padding:16px;margin:-18px -18px 14px}.stats-heading h2{margin:3px 0}.stats-heading p{margin:3px 0;max-width:900px}.stats-heading .btn,.stats-filter .btn,.stats-actions .btn,.stats-detail-heading .btn,.stats-detail-table .btn{min-height:48px}.stats-loader{display:grid;gap:9px;border:1px solid #bcd8d2;background:#edf8f5;padding:14px;border-radius:13px;margin-bottom:12px}.stats-loader[hidden]{display:none}.stats-loader span{display:block}.stats-progress{height:9px;background:#d7e7e4;border-radius:999px;overflow:hidden}.stats-progress span{height:100%;background:#0b786f;transition:width .12s}.stats-filter{display:grid;grid-template-columns:repeat(5,minmax(155px,1fr));gap:10px;align-items:end;padding:13px;background:#fff;border:1px solid #d4e1de;border-radius:14px}.stats-custom-range{display:grid;grid-template-columns:1fr 1fr;gap:8px;grid-column:span 2}.stats-check{min-height:48px;display:flex;align-items:center;gap:9px;padding:9px;border:1px solid #cadbd7;border-radius:10px;background:#fff;font-weight:700}.stats-check input{width:22px;height:22px}.stats-actions{display:flex;align-items:center;justify-content:flex-end;gap:9px;flex-wrap:wrap;margin:13px 0}.stats-actions>div{margin-right:auto}.stats-actions small{display:block;color:#566965}.stats-metrics{display:grid;grid-template-columns:repeat(5,minmax(160px,1fr));gap:10px}.stats-kpi{border:1px solid #cbdeda;border-radius:14px;background:#fff;overflow:hidden;box-shadow:0 5px 18px #093c3710}.stats-kpi>button{width:100%;min-height:132px;border:0;background:transparent;text-align:left;padding:14px;color:#16302d;cursor:pointer}.stats-kpi>button:hover,.stats-kpi>button:focus-visible{background:#edf8f5;outline:3px solid #0b786f;outline-offset:-3px}.stats-kpi button>span:first-child{display:block;font-size:.8rem;font-weight:800;color:#4e625f}.stats-kpi strong{display:block;font-size:1.45rem;color:#075c55;margin:7px 0}.stats-comparison{display:block;font-size:.73rem;font-weight:800}.stats-comparison.up{color:#087267}.stats-comparison.down{color:#9a3f13}.stats-comparison.neutral{color:#61706e}.stats-kpi details{border-top:1px solid #e0e9e7;padding:7px 12px;font-size:.76rem}.stats-kpi summary{cursor:pointer;font-weight:700}.stats-kpi p{margin:6px 0}.stats-section{margin-top:18px;border-top:1px solid #d1dfdc;padding-top:14px}.stats-section>h3,.stats-section-title{color:#075c55;margin:0 0 10px}.stats-chart-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}.stats-chart-grid>article,.stats-summary-card{background:#fff;border:1px solid #cededa;border-radius:14px;padding:14px;min-width:0}.stats-chart-grid h4,.stats-summary-card h3{margin:0 0 10px;color:#173f3b}.stats-bars{display:grid;gap:7px}.stats-bar-row{display:grid;grid-template-columns:minmax(95px,1fr) minmax(80px,1.4fr) auto;align-items:center;gap:8px;border:0;border-radius:8px;background:transparent;padding:6px;width:100%;min-height:43px;text-align:left;cursor:pointer}.stats-bar-row:hover,.stats-bar-row:focus-visible{background:#edf8f5;outline:2px solid #0b786f}.stats-bar-label{overflow:hidden;text-overflow:ellipsis}.stats-bar-track{height:13px;background:#e2ecea;border-radius:999px;overflow:hidden}.stats-bar-track span{display:block;height:100%;background:linear-gradient(90deg,#0b786f,#e98242)}.stats-bar-row strong{white-space:nowrap;font-size:.78rem}.stats-summary-card dl{display:grid;grid-template-columns:minmax(130px,1fr) auto;gap:7px 12px;margin:0}.stats-summary-card dt{color:#526763}.stats-summary-card dd{margin:0;font-weight:800;text-align:right}.stats-footnote{font-size:.82rem;color:#526763}.stats-empty{padding:14px;background:#f4f8f7;border-radius:10px;color:#586b67}.stats-detail-heading{display:flex;gap:14px;align-items:flex-start;position:sticky;top:84px;z-index:6;background:#f7fbfa;padding:8px 0}.stats-detail-heading h3{margin:0;color:#075c55}.stats-detail-heading p{margin:4px 0}.stats-table-wrap{overflow:auto;max-height:68vh}.stats-detail-table{min-width:1050px}.stats-detail-table td{text-align:left;vertical-align:top}.stats-detail-table .btn{white-space:nowrap}.stats-overlay[aria-busy="true"] .stats-filter,.stats-overlay[aria-busy="true"] .stats-actions{opacity:.82}.stats-overlay[aria-busy="true"] .stats-filter{pointer-events:auto}@media(max-width:1100px){.stats-filter{grid-template-columns:repeat(3,minmax(150px,1fr))}.stats-metrics{grid-template-columns:repeat(3,minmax(150px,1fr))}.stats-chart-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:760px){.stats-dialog{max-height:100vh}.stats-heading{padding:12px;margin:-18px -18px 10px}.stats-filter{grid-template-columns:1fr 1fr}.stats-custom-range{grid-column:1/-1}.stats-metrics{grid-template-columns:1fr 1fr}.stats-chart-grid{grid-template-columns:1fr}.stats-table-wrap{max-height:none}.stats-detail-table{min-width:0}.stats-detail-table thead{display:none}.stats-detail-table,.stats-detail-table tbody,.stats-detail-table tr,.stats-detail-table td{display:block;width:100%}.stats-detail-table tr{border:1px solid #cededa;border-radius:13px;margin:9px 0;padding:8px;background:#fff}.stats-detail-table td{border:0;border-bottom:1px solid #e4ecea;display:grid;grid-template-columns:105px minmax(0,1fr);gap:9px}.stats-detail-table td::before{content:attr(data-label);font-weight:800;color:#075c55}.stats-detail-table td:last-child{border:0}.stats-actions>div{width:100%}}@media(max-width:500px){.stats-filter,.stats-metrics{grid-template-columns:1fr}.stats-custom-range{grid-template-columns:1fr}.stats-heading{flex-direction:column}.stats-heading .btn{align-self:stretch}.stats-bar-row{grid-template-columns:minmax(90px,1fr) 1fr}.stats-bar-row strong{grid-column:2}.stats-detail-heading{top:125px;flex-direction:column}}@media print{.stats-overlay{position:static!important;background:#fff!important}.stats-dialog{max-height:none!important;overflow:visible!important}.stats-heading .btn,.stats-filter,.stats-actions,.stats-loader,.stats-detail{display:none!important}.stats-metrics{grid-template-columns:repeat(4,1fr)}.stats-chart-grid{grid-template-columns:1fr 1fr}.stats-kpi,.stats-chart-grid>article,.stats-summary-card{break-inside:avoid;box-shadow:none}}';
    document.head.append(style);
    bind();
  }
  async function openCockpit(event) {
    if (opening || event && !actionAllowed(event, 'statistics-open')) return false;
    opening = true;
    lastFocus = document.activeElement;
    try {
      ensureCockpit();
      overlay.hidden = false;
      document.body.classList.add('workflow-overlay-open');
      overlay.querySelector('#statsMain').hidden = true;
      overlay.querySelector('#statsDetail').hidden = true;
      setBusy(true, 'Statistik-Cockpit wird geöffnet …', 4);
      overlay.querySelector('#statsClose').focus();
      await calculate(false);
      return true;
    } finally { opening = false; }
  }
  function install() {
    ensureCockpit();
    var grid = document.querySelector('#dashboard .dashboard-grid');
    if (grid && !document.querySelector('#dashboardStatisticsCockpit')) {
      var tile = document.createElement('button');
      tile.id = 'dashboardStatisticsCockpit'; tile.type = 'button'; tile.className = 'dashboard-tile orange-tile';
      tile.innerHTML = '<span class="dashboard-icon">▥</span><span><b>Statistik-Cockpit</b><small>Kunden, Aufträge, Umsatz, Produkte, Termine und Datenqualität</small></span><span class="dashboard-arrow">→</span>';
      tile.addEventListener('click', openCockpit); grid.append(tile);
    }
    var actions = document.querySelector('#orders .actions');
    if (actions && !document.querySelector('#openStatisticsCockpit')) {
      var button = document.createElement('button'); button.id = 'openStatisticsCockpit'; button.type = 'button'; button.className = 'btn secondary'; button.textContent = 'Statistik-Cockpit'; button.addEventListener('click', openCockpit); actions.prepend(button);
    }
    window.sehviaOpenStatisticsCockpit = openCockpit;
    window.addEventListener('sehvia-storage-ready', function () { cache = { signature: '', model: null }; });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', install, { once: true }); else install();
})();
