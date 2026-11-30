/* Optional accounting providers. Existing order and Papierkram stores stay authoritative. */
(() => {
  'use strict';
  const MODE_KEY = 'sehviaAccountingModeV1';
  const API_KEY = 'sehviaAccountingApiConfigV1';
  const DELIVERY_KEY = 'sehviaAccountingApiDeliveryV1';
  const DATEV_KEY = 'sehviaAccountingDatevConfigV1';
  const FILE_IMPORT_KEY = 'sehviaAccountingFileImportV1';
  const PAPER_CONFIG_KEY = 'sehviaPapierkramLiveConfigV1';
  const PAPER_REPORT_KEY = 'sehviaPapierkramSyncReportV1';
  const $ = selector => document.querySelector(selector);
  const read = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key) || 'null') ?? fallback; } catch { return fallback; } };
  const write = (key, value) => localStorage.setItem(key, JSON.stringify(value));
  const mode = () => localStorage.getItem(MODE_KEY) || (read(PAPER_CONFIG_KEY, {}).token ? 'papierkram' : 'internal');
  const clean = value => String(value ?? '').trim();
  const cents = value => Math.round(Number(value || 0) * 100);
  const date = value => {
    const text = clean(value);
    const found = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
    return found ? found[1] + found[2] + found[3] : '';
  };
  const csvCell = value => '"' + String(value ?? '').replace(/"/g, '""').replace(/^[=+@\t\r]/, "'$&") + '"';
  const csv = rows => '\uFEFF' + rows.map(row => row.map(csvCell).join(';')).join('\r\n');
  function parseCsv(source) {
    const rows = [], row = [];
    let value = '', quoted = false;
    for (let index = 0; index < source.length; index++) {
      const character = source[index];
      if (character === '"' && quoted && source[index + 1] === '"') { value += '"'; index++; }
      else if (character === '"') quoted = !quoted;
      else if (character === ';' && !quoted) { row.push(value); value = ''; }
      else if ((character === '\n' || character === '\r') && !quoted) {
        if (character === '\r' && source[index + 1] === '\n') index++;
        row.push(value); rows.push(row.splice(0)); value = '';
      } else value += character;
    }
    if (quoted) throw new Error('CSV enthält ein nicht geschlossenes Textfeld.');
    if (value || row.length) { row.push(value); rows.push(row); }
    return rows;
  }
  const orders = () => (window.sehviaAllOrdersIncludingTrash?.() || []).filter(order => !order?.recycleBin && !order?.trash);
  function records() {
    return orders().map(order => {
      const fields = order?.data?.fields || {};
      let invoice = {};
      try { invoice = JSON.parse(fields.invoiceJson || 'null') || order.invoiceIdentity?.snapshot || {}; } catch {}
      const number = clean(invoice.invoiceNo || order.invoiceIdentity?.invoiceNo || fields.invoiceNo || fields.papierkramInvoiceNo);
      if (!number || order.status !== 'completed') return null;
      const items = Array.isArray(invoice.items) ? invoice.items : [];
      const amount = items.length ? items.reduce((sum, item) => sum + (Number.isSafeInteger(item.lineTotalCents) ? item.lineTotalCents : cents((Number(item.quantity) || 0) * (Number(item.unitPrice) || 0))), 0) : cents(invoice.total || invoice.gross || fields.totalPrice);
      if (!Number.isSafeInteger(amount) || amount <= 0) return null;
      return { id: clean(order.id), number, date: date(invoice.invoiceDate || fields.invoiceDate || fields.papierkramInvoiceDate || fields.date), customerNo: clean(invoice.customerNo || fields.customerNo), customerName: clean(invoice.customerName || [fields.firstName, fields.lastName].filter(Boolean).join(' ')), amountCents: amount, items, invoice };
    }).filter(Boolean);
  }
  function download(name, mime, content, status) {
    if (window.AndroidBridge?.saveTextWithCallback) {
      const id = 'accounting-' + Date.now() + '-' + Math.random().toString(36).slice(2);
      const previous = window.sehviaNativeSaveTextResult;
      window.sehviaNativeSaveTextResult = (requestId, saved, message) => {
        if (requestId !== id) { previous?.(requestId, saved, message); return; }
        window.sehviaNativeSaveTextResult = previous;
        status.textContent = saved ? 'Datei gespeichert.' : message || 'Speichern abgebrochen.';
      };
      window.AndroidBridge.saveTextWithCallback(id, name, mime, content);
      return;
    }
    const url = URL.createObjectURL(new Blob([content], { type: mime }));
    const link = document.createElement('a');
    link.href = url; link.download = name; document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    status.textContent = 'Datei bereitgestellt.';
  }
  function validEndpoint(value) {
    let url;
    try { url = new URL(value); } catch { throw new Error('Bitte eine vollständige HTTPS-URL eingeben.'); }
    if (url.protocol !== 'https:' || url.username || url.password || url.hash) throw new Error('Nur HTTPS-URLs ohne eingebettete Zugangsdaten sind zulässig.');
    return url.href;
  }
  function payload(record) {
    return { schema: 'sehvia.accounting.v1', invoice: { number: record.number, date: record.date, amountCents: record.amountCents, currency: 'EUR', items: record.items.map(item => ({ description: clean(item.description || item.name), quantity: Number(item.quantity) || 0, unitPrice: Number(item.unitPrice) || 0, taxRate: Number(item.vat) || 0 })) }, customer: { number: record.customerNo, name: record.customerName } };
  }
  const fingerprint = record => JSON.stringify(payload(record));
  const busy = new Set();
  async function send(record, force = false) {
    if (mode() !== 'api') return { state: 'disabled' };
    const config = read(API_KEY, {});
    if (!config.url || !config.token) throw new Error('API-URL und Bearer-Token fehlen.');
    if (navigator.onLine === false) throw new Error('Offline: Übertragung ausstehend. Nach Wiederverbindung erneut senden.');
    const url = validEndpoint(config.url), key = record.number, signature = fingerprint(record);
    if (!force && read(DELIVERY_KEY, {})[key]?.fingerprint === signature) return { state: 'already-sent' };
    if (busy.has(key)) return { state: 'busy' };
    busy.add(key);
    const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 20000);
    try {
      const response = await fetch(url, { method: 'POST', mode: 'cors', cache: 'no-store', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + config.token, 'X-SehVia-Invoice': record.number }, body: signature, signal: controller.signal });
      if (response.status === 401 || response.status === 403) throw new Error('API-Zugang abgelaufen oder nicht berechtigt. Bitte Bearer-Token erneuern.');
      if (!response.ok) throw new Error('API HTTP ' + response.status + ': Übertragung nicht bestätigt.');
      const delivered = read(DELIVERY_KEY, {});
      delivered[key] = { fingerprint: signature, at: Date.now(), url };
      write(DELIVERY_KEY, delivered);
      return { state: 'sent' };
    } catch (error) {
      if (error?.name === 'AbortError') throw new Error('Zeitüberschreitung. Bitte den Status beim Anbieter prüfen, bevor erneut gesendet wird.');
      if (error?.name === 'TypeError') throw new Error('Netzwerk- oder CORS-Fehler. Der API-Endpunkt muss Anfragen dieser App zulassen.');
      throw error;
    } finally { clearTimeout(timer); busy.delete(key); }
  }
  async function finalize(id) {
    if (mode() !== 'api' || !read(API_KEY, {}).automatic) return;
    const record = records().find(item => item.id === clean(id));
    if (!record) return;
    try { await send(record); setStatus('API: Rechnung ' + record.number + ' übertragen.'); }
    catch (error) { setStatus('API: Rechnung ' + record.number + ' ausstehend – ' + error.message); }
  }
  function setStatus(message) {
    const target = $('#sehviaAccountingStatus');
    if (target) target.textContent = message;
  }
  function datevRows() {
    const config = read(DATEV_KEY, {});
    if (!/^\d{1,7}$/.test(config.adviser || '') || !/^\d{1,5}$/.test(config.client || '')) throw new Error('Beraternummer und Mandantennummer für DATEV eintragen.');
    const source = records();
    if (!source.length) throw new Error('Keine abgeschlossenen Rechnungen vorhanden.');
    const rows = [], issues = [];
    const numbers = new Set();
    for (const record of source) {
      if (numbers.has(record.number)) { issues.push(record.number + ': doppelte Rechnungsnummer'); continue; }
      numbers.add(record.number);
      if (!record.date) { issues.push(record.number + ': Belegdatum fehlt'); continue; }
      if (!record.items.length) { issues.push(record.number + ': Rechnungssnapshot fehlt'); continue; }
      const groups = new Map();
      for (const item of record.items) {
        const rate = Number(item.vat);
        if (![0, 7, 19].includes(rate)) { issues.push(record.number + ': Steuersatz ' + rate + ' nicht zugeordnet'); continue; }
        const value = Number.isSafeInteger(item.lineTotalCents) ? item.lineTotalCents : cents((Number(item.quantity) || 0) * (Number(item.unitPrice) || 0));
        groups.set(rate, (groups.get(rate) || 0) + value);
      }
      for (const [rate, value] of groups) {
        const revenue = clean(config['revenue' + rate]), debtor = clean(config.debtor);
        if (!/^\d{4,8}$/.test(revenue) || !/^\d{4,8}$/.test(debtor)) { issues.push(record.number + ': Kontenzuordnung fehlt'); continue; }
        if (value <= 0) { issues.push(record.number + ': Buchungsbetrag muss positiv sein'); continue; }
        const row = Array(125).fill('');
        row[0] = (value / 100).toFixed(2).replace('.', ',');
        row[1] = 'S'; row[2] = 'EUR'; row[6] = debtor; row[7] = revenue;
        row[9] = record.date.slice(6, 8) + record.date.slice(4, 6);
        row[10] = record.number.slice(0, 36); row[13] = ('Rechnung ' + record.number).slice(0, 60);
        row[47] = 'SehVia USt'; row[48] = rate + ' %';
        rows.push(row);
      }
    }
    if (issues.length) throw new Error('Export gestoppt: ' + issues.slice(0, 3).join('; ') + (issues.length > 3 ? ' … (' + issues.length + ' Fälle)' : ''));
    const years = [...new Set(source.map(item => item.date.slice(0, 4)))];
    if (years.length !== 1) throw new Error('Bitte Rechnungen je Wirtschaftsjahr getrennt exportieren.');
    if (rows.length > 99999) throw new Error('DATEV-Buchungsstapel überschreitet 99.999 Buchungen.');
    return { config, year: years[0], rows };
  }
  function exportDatev(status) {
    const { config, year, rows } = datevRows();
    const now = new Date().toISOString().replace(/\D/g, '').slice(0, 17);
    const header = ['EXTF', 700, 21, 'Buchungsstapel', 13, now, '', 'RE', '', '', Number(config.adviser), Number(config.client), Number(year + '0101'), 4, Number(year + '0101'), Number(year + '1231'), 'SehVia Rechnungen', 'WD', 1, 0, 0, 'EUR', '', '', '', '', '03', '', '', '', '', ''];
    const columns = ['Umsatz (ohne Soll/Haben-Kz)', 'Soll/Haben-Kennzeichen', 'WKZ Umsatz', 'Kurs', 'Basis-Umsatz', 'WKZ Basis-Umsatz', 'Konto', 'Gegenkonto (ohne BU-Schlüssel)', 'BU-Schlüssel', 'Belegdatum', 'Belegfeld 1', 'Belegfeld 2', 'Skonto', 'Buchungstext', 'Postensperre', 'Diverse Adressnummer', 'Geschäftspartnerbank', 'Sachverhalt', 'Zinssperre', 'Beleglink'];
    for (let number = 1; number <= 8; number++) columns.push('Beleginfo - Art ' + number, 'Beleginfo - Inhalt ' + number);
    columns.push('KOST1 - Kostenstelle', 'KOST2 - Kostenstelle', 'Kost-Menge', 'EU-Land u. UStID (Bestimmung)', 'EU-Steuersatz (Bestimmung)', 'Abw. Versteuerungsart', 'Sachverhalt L+L', 'Funktionsergänzung L+L', 'BU 49 Hauptfunktionstyp', 'BU 49 Hauptfunktionsnummer', 'BU 49 Funktionsergänzung');
    for (let number = 1; number <= 20; number++) columns.push('Zusatzinformation - Art ' + number, 'Zusatzinformation- Inhalt ' + number);
    columns.push('Stück', 'Gewicht', 'Zahlweise', 'Forderungsart', 'Veranlagungsjahr', 'Zugeordnete Fälligkeit', 'Skontotyp', 'Auftragsnummer', 'Buchungstyp', 'USt-Schlüssel (Anzahlungen)', 'EU-Land (Anzahlungen)', 'Sachverhalt L+L (Anzahlungen)', 'EU-Steuersatz (Anzahlungen)', 'Erlöskonto (Anzahlungen)', 'Herkunft-Kz', 'Buchungs GUID', 'KOST-Datum', 'SEPA-Mandatsreferenz', 'Skontosperre', 'Gesellschaftername', 'Beteiligtennummer', 'Identifikationsnummer', 'Zeichnernummer', 'Postensperre bis', 'Bezeichnung SoBil-Sachverhalt', 'Kennzeichen SoBil-Buchung', 'Festschreibung', 'Leistungsdatum', 'Datum Zuord. Steuerperiode', 'Fälligkeit', 'Generalumkehr (GU)', 'Steuersatz', 'Land', 'Abrechnungsreferenz', 'BVV-Position', 'EU-Land u. UStID (Ursprung)', 'EU-Steuersatz (Ursprung)', 'Abw. Skontokonto');
    if (columns.length !== 125 || rows.some(row => row.length !== 125)) throw new Error('DATEV-Spaltenzahl ist ungültig.');
    const headerLine = header.map((value, index) => typeof value === 'number' || index === 5 ? String(value) : value === '' ? '' : csvCell(value)).join(';');
    const rowLine = row => row.map((value, index) => value === '' ? '' : [0, 6, 7, 9].includes(index) ? value : csvCell(value)).join(';');
    download('EXTF_Buchungsstapel_SehVia_' + year + '.csv', 'text/csv;charset=utf-8', '\uFEFF' + headerLine + '\r\n' + columns.join(';') + '\r\n' + rows.map(rowLine).join('\r\n'), status);
  }
  function exportFile(type, status) {
    const entries = records().map(payload), known = new Set(entries.map(item => item.invoice.number));
    for (const item of read(FILE_IMPORT_KEY, {}).entries || []) if (!known.has(item.invoice.number)) { entries.push(item); known.add(item.invoice.number); }
    if (!entries.length) throw new Error('Keine abgeschlossenen Rechnungen vorhanden.');
    const day = new Date().toISOString().slice(0, 10);
    if (type === 'json') download('SehVia-Buchhaltung-' + day + '.json', 'application/json;charset=utf-8', JSON.stringify({ schema: 'sehvia.accounting.v1', exportedAt: new Date().toISOString(), entries }, null, 2), status);
    else download('SehVia-Buchhaltung-' + day + '.csv', 'text/csv;charset=utf-8', csv([['Rechnungsnummer', 'Belegdatum', 'Kundennummer', 'Kunde', 'Betrag Cent', 'Währung'], ...entries.map(item => [item.invoice.number, item.invoice.date, item.customer.number, item.customer.name, item.invoice.amountCents, 'EUR'])]), status);
  }
  function install() {
    const pane = $('#uxSettingsBusiness'), selector = $('#sehviaAccountingMode');
    if (!pane || !selector || $('#sehviaAccountingBridge')) return;
    const section = document.createElement('section');
    section.id = 'sehviaAccountingBridge'; section.className = 'resultbox';
    section.innerHTML = '<h3>Universelle Buchhaltungs-Schnittstelle</h3><p id="sehviaAccountingStatus" role="status"></p><div id="sehviaPaperPanel"><p id="sehviaPaperStatus" role="status"></p><div class="actions"><button type="button" class="btn secondary" id="sehviaPaperDisconnect">Papierkram trennen</button><button type="button" class="btn secondary" id="sehviaPaperSync">Jetzt live synchronisieren</button></div><div id="sehviaPaperReport" class="small"></div></div><div id="sehviaDatevPanel"><div class="grid three"><label class="field">Beraternummer<input id="sehviaDatevAdviser" inputmode="numeric"></label><label class="field">Mandantennummer<input id="sehviaDatevClient" inputmode="numeric"></label><label class="field">Debitorenkonto<input id="sehviaDatevDebtor" inputmode="numeric"></label><label class="field">Erlöskonto 19 %<input id="sehviaDatevRevenue19" inputmode="numeric"></label><label class="field">Erlöskonto 7 %<input id="sehviaDatevRevenue7" inputmode="numeric"></label><label class="field">Erlöskonto 0 %<input id="sehviaDatevRevenue0" inputmode="numeric"></label></div><div class="actions"><button type="button" class="btn secondary" id="sehviaDatevSave">Konten speichern</button><button type="button" class="btn primary" id="sehviaDatevExport">DATEV-Buchungsdaten exportieren</button></div></div><div id="sehviaApiPanel"><label class="field">Webhook-/API-URL (HTTPS)<input id="sehviaApiUrl" type="url" autocomplete="url"></label><label class="field">Bearer-Token<input id="sehviaApiToken" type="password" autocomplete="off"></label><label class="check"><input id="sehviaApiAutomatic" type="checkbox"> Abgeschlossene Rechnungen nach dem Speichern automatisch senden</label><p class="small">JSON enthält nur Rechnungsnummer, Datum, Beträge, Positionen sowie Kundennummer und Name. Der Server muss CORS für die App erlauben.</p><div class="actions"><button type="button" class="btn secondary" id="sehviaApiSave">API-Zugang speichern</button><button type="button" class="btn primary" id="sehviaApiSend">Offene Rechnungen jetzt senden</button></div></div><div id="sehviaFilePanel"><div class="actions"><button type="button" class="btn secondary" id="sehviaFileCsv">CSV exportieren</button><button type="button" class="btn secondary" id="sehviaFileJson">JSON exportieren</button><button type="button" class="btn secondary" id="sehviaFileImport">CSV / JSON importieren</button><input id="sehviaFileInput" type="file" accept="application/json,text/csv,.json,.csv" hidden></div><p class="small">Importierte Buchhaltungsdaten werden getrennt von Kunden und Aufträgen lokal gespeichert und bei den nächsten Datei-Exporten berücksichtigt.</p></div>';
    selector.closest('.field')?.after(section);
    const paper = $('#papierkramLiveSettings');
    if (paper) $('#sehviaPaperPanel').prepend(paper);
    const api = read(API_KEY, {}), datev = read(DATEV_KEY, {});
    $('#sehviaApiUrl').value = api.url || ''; $('#sehviaApiToken').value = api.token || ''; $('#sehviaApiAutomatic').checked = !!api.automatic;
    for (const [id, key] of [['Adviser', 'adviser'], ['Client', 'client'], ['Debtor', 'debtor'], ['Revenue19', 'revenue19'], ['Revenue7', 'revenue7'], ['Revenue0', 'revenue0']]) $('#sehviaDatev' + id).value = datev[key] || '';
    const show = () => {
      const selected = selector.value;
      for (const [id, value] of [['sehviaPaperPanel', 'papierkram'], ['sehviaDatevPanel', 'datev'], ['sehviaApiPanel', 'api'], ['sehviaFilePanel', 'file']]) $('#' + id).hidden = selected !== value;
      $('#sehviaInvoiceExport').hidden = selected !== 'export';
      if (selected === 'papierkram') showPaper();
    };
    function showPaper() {
      const config = read(PAPER_CONFIG_KEY, {}), report = read(PAPER_REPORT_KEY, null);
      $('#sehviaPaperStatus').textContent = navigator.onLine === false ? 'Offline: Papierkram-Live-Abgleich derzeit nicht möglich.' : config.token ? 'Papierkram verbunden: ' + (config.subdomain || 'unbekannte Subdomain') + (report?.syncedAt ? ' · Letzter Abgleich: ' + new Date(report.syncedAt).toLocaleString('de-DE') : '') : 'Papierkram nicht verbunden. Subdomain und API-Token unten eingeben und Zugang speichern.';
      $('#sehviaPaperDisconnect').hidden = !config.token;
      $('#sehviaPaperReport').textContent = report && report.account === config.subdomain ? 'Sync-Bericht: ' + (report.linked?.length || 0) + ' verknüpft, ' + (report.keptLocal?.length || 0) + ' lokal belassen, ' + (report.conflicts?.length || 0) + ' Konflikte, ' + (report.ambiguous?.length || 0) + ' mehrdeutig.' : 'Noch kein Sync-Bericht für diese Verbindung.';
    }
    selector.addEventListener('change', show); show();
    $('#sehviaPaperDisconnect').onclick = () => { const config = read(PAPER_CONFIG_KEY, {}); write(PAPER_CONFIG_KEY, { ...config, token: '', autoTransfer: false }); const token = $('#papierkramToken'); if (token) token.value = ''; showPaper(); setStatus('Papierkram getrennt. Vorhandener Cache und Sync-Bericht bleiben erhalten.'); };
    $('#sehviaPaperSync').onclick = async event => { const button = event.currentTarget; button.disabled = true; setStatus(navigator.onLine === false ? 'Offline: Live-Abgleich derzeit nicht möglich.' : 'Papierkram-Abgleich läuft im Hintergrund …'); try { if (navigator.onLine === false) return; const result = await window.sehviaPapierkramLive.sync(true); if (result.state === 'disabled' || !read(PAPER_CONFIG_KEY, {}).token) throw new Error('Bitte zuerst Papierkram-Zugang speichern.'); showPaper(); setStatus('Papierkram-Abgleich abgeschlossen.'); } catch (error) { setStatus(/HTTP 401|HTTP 403/.test(error.message) ? 'Papierkram-Token abgelaufen oder ungültig. Bitte erneuern.' : 'Papierkram-Abgleich fehlgeschlagen: ' + error.message); } finally { button.disabled = false; } };
    $('#sehviaDatevSave').onclick = () => { const next = {}; for (const [id, key] of [['Adviser', 'adviser'], ['Client', 'client'], ['Debtor', 'debtor'], ['Revenue19', 'revenue19'], ['Revenue7', 'revenue7'], ['Revenue0', 'revenue0']]) next[key] = $('#sehviaDatev' + id).value.trim(); if (!/^\d{1,7}$/.test(next.adviser) || !/^\d{1,5}$/.test(next.client) || !['debtor', 'revenue19', 'revenue7', 'revenue0'].every(key => /^\d{4,8}$/.test(next[key]))) { setStatus('DATEV: Bitte Berater-, Mandanten- und alle vier Kontonummern prüfen.'); return false; } write(DATEV_KEY, next); setStatus('DATEV-Kontenzuordnung gespeichert.'); return true; };
    $('#sehviaDatevExport').onclick = () => { try { if (!$('#sehviaDatevSave').onclick()) return; exportDatev($('#sehviaAccountingStatus')); } catch (error) { setStatus('DATEV: ' + error.message); } };
    $('#sehviaApiSave').onclick = () => { try { const url = validEndpoint($('#sehviaApiUrl').value.trim()), token = $('#sehviaApiToken').value.trim(); if (!token || /[\r\n]/.test(token)) throw new Error('Bearer-Token fehlt oder ist ungültig.'); write(API_KEY, { url, token, automatic: $('#sehviaApiAutomatic').checked }); setStatus('API-Zugang lokal gespeichert.'); return true; } catch (error) { setStatus('API: ' + error.message); return false; } };
    $('#sehviaApiSend').onclick = async event => { if (!$('#sehviaApiSave').onclick()) return; const button = event.currentTarget; button.disabled = true; let sent = 0, failed = 0; try { for (const record of records()) { try { const result = await send(record); if (result.state === 'sent') sent++; } catch (error) { failed++; setStatus('API: ' + record.number + ': ' + error.message); } } if (!failed) setStatus('API: ' + sent + ' Rechnungen übertragen; bereits bestätigte Rechnungen übersprungen.'); } finally { button.disabled = false; } };
    $('#sehviaFileCsv').onclick = () => { try { exportFile('csv', $('#sehviaAccountingStatus')); } catch (error) { setStatus(error.message); } };
    $('#sehviaFileJson').onclick = () => { try { exportFile('json', $('#sehviaAccountingStatus')); } catch (error) { setStatus(error.message); } };
    $('#sehviaFileImport').onclick = () => $('#sehviaFileInput').click();
    $('#sehviaFileInput').onchange = async event => { const file = event.target.files?.[0]; if (!file) return; try { if (file.size > 2000000) throw new Error('Datei ist größer als 2 MB.'); const source = await file.text(); let entries; if (/\.csv$/i.test(file.name)) { const rows = parseCsv(source.replace(/^\uFEFF/, '')); const expected = ['Rechnungsnummer', 'Belegdatum', 'Kundennummer', 'Kunde', 'Betrag Cent', 'Währung']; if (rows[0]?.join(';') !== expected.join(';')) throw new Error('CSV-Spalten stimmen nicht mit dem SehVia-Austauschformat überein.'); entries = rows.slice(1).filter(row => row.some(Boolean)).map(row => ({ invoice: { number: row[0], date: row[1], amountCents: Number(row[4]), currency: row[5], items: [] }, customer: { number: row[2], name: row[3] } })); } else { const data = JSON.parse(source); if (data?.schema !== 'sehvia.accounting.v1') throw new Error('Unbekanntes Buchhaltungsformat.'); entries = data.entries; } if (!Array.isArray(entries) || entries.length > 10000 || entries.some(item => !clean(item?.invoice?.number) || !Number.isSafeInteger(item?.invoice?.amountCents) || item.invoice.amountCents <= 0 || item.invoice.currency !== 'EUR')) throw new Error('Ungültige Buchhaltungsdatensätze.'); const safe = entries.map(item => ({ schema: 'sehvia.accounting.v1', invoice: { number: clean(item.invoice.number), date: clean(item.invoice.date), amountCents: item.invoice.amountCents, currency: 'EUR', items: (Array.isArray(item.invoice.items) ? item.invoice.items : []).map(line => ({ description: clean(line.description), quantity: Number(line.quantity) || 0, unitPrice: Number(line.unitPrice) || 0, taxRate: Number(line.taxRate) || 0 })) }, customer: { number: clean(item.customer?.number), name: clean(item.customer?.name) } })); write(FILE_IMPORT_KEY, { importedAt: Date.now(), entries: safe }); setStatus(safe.length + ' Buchhaltungsdatensätze eingelesen. Die lokalen Kunden und Aufträge bleiben unverändert.'); } catch (error) { setStatus('Dateiimport: ' + error.message); } finally { event.target.value = ''; } };
  }
  window.sehviaAccountingFinalize = finalize;
  window.sehviaAccountingBridge = { records, payload, send, datevRows, exportDatev };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => setTimeout(install, 0), { once: true });
  else setTimeout(install, 0);
})();
