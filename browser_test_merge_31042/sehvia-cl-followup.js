(() => {
  'use strict';
  const $ = selector => document.querySelector(selector);
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const zones = [...Array.from({length:12}, (_, index) => `${index + 1} Uhr`), 'Zentrum', 'Limbus', 'Bindehaut', 'Oberlid', 'Unterlid'];
  const findings = [
    ['Gefäßeinsprossung / Neovaskularisation','#d33f3f'],
    ['Pigmentierung / Ablagerung','#885b36'],
    ['Stippen / Fluoreszein-Anfärbung (Staining)','#12a267'],
    ['Hornhautödem / Trübung','#638cbe'],
    ['Bindehautinjektion / Rötung','#dc654f'],
    ['Linsensitz & Beweglichkeit','#7a55b3']
  ];
  const color = name => findings.find(item => item[0] === name)?.[1] || '#555';
  const field = () => $('#clFollowupFindings');
  let selected = -1;
  function read() {
    try {
      const records = JSON.parse(field()?.value || '[]');
      return Array.isArray(records) ? records.filter(item => ['R','L'].includes(item.eye) && zones.includes(item.zone) && typeof item.finding === 'string') : [];
    } catch { return []; }
  }
  function write(records) { field().value = JSON.stringify(records); field().dispatchEvent(new Event('change', { bubbles: true })); render(); }
  function point(zone) {
    const hour = Number.parseInt(zone,10);
    if (Number.isInteger(hour) && hour >= 1 && hour <= 12) {
      const radians = hour * Math.PI / 6 - Math.PI / 2;
      return {x:150 + 108 * Math.cos(radians),y:150 + 108 * Math.sin(radians)};
    }
    return {Zentrum:{x:150,y:150},Limbus:{x:200,y:148},Bindehaut:{x:246,y:188},Oberlid:{x:150,y:45},Unterlid:{x:150,y:255}}[zone];
  }
  function eyeSvg(eye, records = read(), interactive = true) {
    const sectors = zones.slice(0,12).map((zone,index) => {
      const angle = (index + 1) * Math.PI / 6 - Math.PI / 2;
      const x = 150 + 109 * Math.cos(angle), y = 150 + 109 * Math.sin(angle);
      return `<g data-cl-eye="${eye}" data-cl-zone="${zone}" role="button" tabindex="${interactive ? '0' : '-1'}" aria-label="${eye}: ${zone}"><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="17" fill="#fff" stroke="#748d9c"/><text x="${x.toFixed(1)}" y="${(y+5).toFixed(1)}" text-anchor="middle" font-size="14" fill="#123">${index+1}</text></g>`;
    }).join('');
    const markers = records.map((item,index) => ({item,index})).filter(entry => entry.item.eye === eye).map(({item,index}) => {
      const location = point(item.zone), x = location.x + (index % 3) * 4, y = location.y + Math.floor(index / 3) * 4;
      return `<circle class="cl-marker" data-cl-edit="${index}" cx="${x}" cy="${y}" r="9" fill="${color(item.finding)}" stroke="#fff" stroke-width="2" aria-label="${escape(eye + ': ' + item.zone + ' – ' + item.finding)}"/>`;
    }).join('');
    return `<svg class="cl-eye-svg" viewBox="0 0 300 300" role="img" aria-label="Vorderabschnitt ${eye === 'R' ? 'rechts' : 'links'}"><ellipse cx="150" cy="150" rx="135" ry="117" fill="#fff9f3" stroke="#536d7f" stroke-width="3"/><circle cx="150" cy="150" r="91" fill="#e8f4f5" stroke="#507b8a" stroke-width="3"/><circle cx="150" cy="150" r="59" fill="#b9d5cb" stroke="#426b69" stroke-width="2"/><circle cx="150" cy="150" r="26" fill="#334754"/><path d="M 22 115 Q 150 7 278 115 M 22 185 Q 150 291 278 185" fill="none" stroke="#89766f" stroke-width="8"/>${sectors}${markers}</svg>`;
  }
  function itemText(item) {
    const extras = [item.depthMm && `Tiefe ${item.depthMm} mm`,item.fit,item.movementMm && `Bewegung ${item.movementMm} mm`,item.wetting,item.note].filter(Boolean);
    return `${item.eye}: ${item.zone} – ${item.finding}${extras.length ? ' · ' + extras.join(' · ') : ''}`;
  }
  function render() {
    const host = $('#clFollowupSchema'); if (!host) return;
    const records = read();
    ['R','L'].forEach(eye => { const canvas = host.querySelector(`[data-cl-canvas="${eye}"]`); if (canvas) canvas.innerHTML = eyeSvg(eye,records); });
    $('#clFollowupList').innerHTML = records.length ? records.map((item,index) => `<div class="cl-finding" style="border-left:5px solid ${color(item.finding)}"><span>${escape(itemText(item))}</span><button type="button" data-cl-edit="${index}" aria-label="Befund bearbeiten">Bearbeiten</button><button type="button" data-cl-remove="${index}" aria-label="Befund entfernen">Entfernen</button></div>`).join('') : '<p>Keine Befunde erfasst.</p>';
    const editor = $('#clFindingEditor'); editor.hidden = selected < 0 || !records[selected];
    if (!editor.hidden) {
      const item = records[selected]; $('#clSelectedZone').textContent = `${item.eye}: ${item.zone} – ${item.finding}`;
      $('#clDepthField').hidden = item.finding !== findings[0][0]; $('#clFitFields').hidden = item.finding !== findings[5][0];
      $('#clDepthMm').value = item.depthMm || ''; $('#clFit').value = item.fit || ''; $('#clMovementMm').value = item.movementMm || ''; $('#clWetting').value = item.wetting || ''; $('#clFindingNote').value = item.note || '';
    }
    host.hidden = $('#clVisitType')?.value !== 'Nachkontrolle';
  }
  function add(eye,zone) {
    const records = read(); records.push({eye,zone,finding:$('#clFinding').value}); selected = records.length-1; write(records);
  }
  function print(html) {
    $('.contact-print-sheet')?.remove();
    const sheet = document.createElement('div'); sheet.className = 'contact-print-sheet'; sheet.innerHTML = html; document.body.append(sheet);
    document.body.classList.add('print-contact');
    if (window.AndroidBridge?.printPage) window.AndroidBridge.printPage(); else window.print();
    setTimeout(() => document.body.classList.remove('print-contact'), 5000);
  }
  function passHtml() {
    const value = id => escape($('#' + id)?.value || '–');
    const row = (label,right,left) => `<tr><th>${label}</th><td>${value(right)}</td><td>${value(left)}</td></tr>`;
    return `<h1>SehVia · Kontaktlinsen-Pass</h1><p>${value('firstName')} ${value('lastName')} · ${value('clVisitDate')}</p><table><tr><th>Parameter</th><th>Rechts</th><th>Links</th></tr>${row('Produkt / Linsentyp','clRProduct','clLProduct')}${row('Material','clRMaterial','clLMaterial')}${row('BC','clRBc','clLBc')}${row('DIA','clRDia','clLDia')}${row('SPH','clRSph','clLSph')}${row('CYL','clRCyl','clLCyl')}${row('ACH','clRAxis','clLAxis')}${row('ADD','clRAdd','clLAdd')}</table><p>Wechselintervall: ${value('clReplacement')} · Tragezeit/Tag: ${value('clWearTime')}</p><p>Pflegemittel: ${value('clCare')} · Nächste Kontrolle: ${value('clNextCheck')}</p>`;
  }
  function followupHtml() {
    const value = id => escape($('#' + id)?.value || '–');
    const rows = read().map(item => `<tr><td>${escape(item.eye)}</td><td>${escape(item.zone)}</td><td>${escape(item.finding)}</td><td>${escape([item.depthMm && 'Tiefe '+item.depthMm+' mm',item.fit,item.movementMm && 'Bewegung '+item.movementMm+' mm',item.wetting,item.note].filter(Boolean).join(' · '))}</td></tr>`).join('');
    return `<h1>SehVia · Kontaktlinsen-Nachkontrolle</h1><p>${value('firstName')} ${value('lastName')} · ${value('clVisitDate')} · nächste Kontrolle ${value('clNextCheck')}</p><div class="cl-print-eyes"><div><h2>Rechts (R)</h2>${eyeSvg('R',read(),false)}</div><div><h2>Links (L)</h2>${eyeSvg('L',read(),false)}</div></div><table><tr><th>Auge</th><th>Bereich</th><th>Befund</th><th>Details</th></tr>${rows || '<tr><td colspan="4">Keine Befunde erfasst.</td></tr>'}</table><p>Notizen: ${value('clNotes')}</p>`;
  }
  function receiptHtml() {
    const value = id => escape($('#' + id)?.value || '–');
    const status = $('#workflowStatus')?.value || '';
    if (status !== 'Bezahlt') { alert('Eine Quittung kann erst für einen bezahlten Auftrag gedruckt werden.'); return null; }
    return `<h1>SehVia · Quittung Kontaktlinsen</h1><p>Auftrag ${value('orderNo')} · ${value('firstName')} ${value('lastName')}</p><p>Kontaktlinsen rechts: ${value('clRProduct')} · links: ${value('clLProduct')}</p><p>Gesamtbetrag: ${value('clPrice')} €</p><p>Status: Bezahlt</p>`;
  }
  function isContactLensOrder(order) {
    const fields = order?.data?.fields || order?.fields || {};
    if (order?.type === 'contact_lens' || order?.data?.type === 'contact_lens' || order?.workflow === 'contact' || fields.type === 'contact_lens' || fields.orderType === 'Kontaktlinsen' || fields.glassesType === 'Kontaktlinsen') return true;
    return ['clRProduct','clLProduct','clRBc','clLBc','clRDia','clLDia','clRSph','clLSph','clRCyl','clLCyl','clRAxis','clLAxis','clRAdd','clLAdd','clCare','clWearTime'].some(key => String(fields[key] || '').trim() !== '');
  }
  function openContactLensPrintPreview(id = null) {
    if (id != null && typeof getOrders === 'function' && typeof applyState === 'function') {
      const order = getOrders().find(item => String(item.id) === String(id)); if (order) applyState(order.data);
    }
    if (typeof validateCustomer === 'function' && !validateCustomer(true)) { if (typeof show === 'function') show('customer'); return; }
    $('#clPrintMask')?.remove();
    const overlay = document.createElement('div'); overlay.id = 'clPrintMask'; overlay.className = 'order-start-overlay'; overlay.style.display = 'grid';
    overlay.innerHTML = '<div class="order-start-dialog" role="dialog" aria-modal="true"><h2>Kontaktlinsen-Druckmaske</h2><p>Dokument auswählen</p><div class="actions"><button type="button" class="btn secondary" data-cl-print="pass">Kontaktlinsen-Pass</button><button type="button" class="btn secondary" data-cl-print="bag">Kontaktlinsen-Auftragstasche / Bestellschein</button><button type="button" class="btn secondary" data-cl-print="followup">KL-Nachkontroll-Druckbogen</button><button type="button" class="btn secondary" data-cl-print="invoice">Rechnung</button><button type="button" class="btn secondary" data-cl-print="receipt">Quittung</button></div><button type="button" class="btn secondary" data-cl-close>Schließen</button></div>';
    document.body.append(overlay);
    overlay.querySelector('[data-cl-close]').onclick = () => overlay.remove();
    overlay.querySelectorAll('[data-cl-print]').forEach(button => button.onclick = () => {
      const choice = button.dataset.clPrint; overlay.remove();
      if (choice === 'invoice') { const orderId=id ?? (typeof currentOrderId !== 'undefined' ? currentOrderId : null); if (!orderId || (typeof getOrders === 'function' && !getOrders().some(order => String(order.id) === String(orderId)))) { alert('Bitte den Kontaktlinsenauftrag zuerst speichern.'); return; } if (typeof window.sehviaOpenInvoice !== 'function') { alert('Die Rechnungsansicht ist nicht verfügbar.'); return; } window.sehviaOpenInvoice(orderId); return; }
      if (choice === 'bag') { if (typeof prepareClOrder === 'function') prepareClOrder(); print(typeof contactPrintHtml === 'function' ? contactPrintHtml() : ''); return; }
      const html = choice === 'pass' ? passHtml() : choice === 'receipt' ? receiptHtml() : followupHtml(); if (html) print(html);
    });
  }
  function install() {
    const panel = $('#contactLenses'); if (!panel || field()) return;
    const hidden = document.createElement('input'); hidden.type = 'hidden'; hidden.id = 'clFollowupFindings'; panel.append(hidden);
    if (typeof clFieldIds !== 'undefined') clFieldIds.push(hidden.id);
    if (typeof ids !== 'undefined' && !ids.includes(hidden.id)) ids.push(hidden.id);
    const section = document.createElement('section'); section.id = 'clFollowupSchema';
    section.innerHTML = `<h2>Kontaktlinsen-Nachkontrolle · Vorderabschnitt</h2><p>Wählen Sie den Befund und tippen Sie auf den Uhrzeitsektor oder einen Bereich.</p><label class="field">Befund-Werkzeug<select id="clFinding">${findings.map(([name]) => `<option>${escape(name)}</option>`).join('')}</select></label><div class="cl-eyes">${['R','L'].map(eye => `<div class="cl-eye"><h3>${eye === 'R' ? 'Rechts (R)' : 'Links (L)'}</h3><div data-cl-canvas="${eye}"></div><div class="cl-zones">${zones.slice(12).map(zone => `<button type="button" data-cl-eye="${eye}" data-cl-zone="${zone}">${zone}</button>`).join('')}</div></div>`).join('')}</div><div id="clFindingEditor" class="resultbox" hidden><h3 id="clSelectedZone"></h3><label id="clDepthField" class="field">Einsprossungstiefe (mm)<input id="clDepthMm" type="number" min="0" step="0.1" inputmode="decimal"></label><div id="clFitFields"><label class="field">Linsensitz<select id="clFit"><option value="">Nicht beurteilt</option><option>zentriert</option><option>dezentriert</option></select></label><label class="field">Beweglichkeit (mm)<input id="clMovementMm" type="number" min="0" step="0.1" inputmode="decimal"></label><label class="field">Benetzung<input id="clWetting"></label></div><label class="field">Zusatznotiz<input id="clFindingNote"></label></div><div id="clFollowupList" aria-live="polite"></div><button type="button" class="btn secondary" id="printClFollowup">KL-Nachkontroll-Druckbogen</button>`;
    panel.querySelector('.checks')?.before(section);
    const style = document.createElement('style'); style.textContent = '#clFollowupSchema{margin:24px 0}.cl-eyes,.cl-print-eyes{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}.cl-eye{border:1px solid #b4c3ce;border-radius:12px;padding:16px}.cl-eye-svg{display:block;width:min(100%,300px);height:auto;margin:auto}.cl-eye-svg [data-cl-zone]{cursor:pointer}.cl-eye-svg [data-cl-zone]:focus{outline:3px solid #ffb300}.cl-zones{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px}.cl-zones button,.cl-finding button{min-width:44px;min-height:44px}.cl-finding{display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:6px;border-bottom:1px solid #ccd}.cl-finding span{flex:1}.cl-print-eyes svg{max-width:75mm}@media(max-width:700px){.cl-eyes{grid-template-columns:1fr}}@media print{.cl-print-eyes{display:grid!important;grid-template-columns:1fr 1fr!important}}'; document.head.append(style);
    section.addEventListener('click', event => {
      const zone = event.target.closest('[data-cl-zone]'); if (zone) { add(zone.dataset.clEye,zone.dataset.clZone); return; }
      const edit = event.target.closest('[data-cl-edit]'); if (edit) { selected = Number(edit.dataset.clEdit); render(); $('#clFindingEditor').scrollIntoView({block:'nearest'}); return; }
      const remove = event.target.closest('[data-cl-remove]'); if (remove) { const records = read(); records.splice(Number(remove.dataset.clRemove),1); selected = -1; write(records); }
    });
    section.addEventListener('keydown', event => { if ((event.key === 'Enter' || event.key === ' ') && event.target.matches('[data-cl-zone]')) { event.preventDefault(); add(event.target.dataset.clEye,event.target.dataset.clZone); } });
    ['clDepthMm','clFit','clMovementMm','clWetting','clFindingNote'].forEach(id => $('#' + id).addEventListener('change', () => {
      const records = read(), item = records[selected]; if (!item) return;
      item.depthMm = $('#clDepthMm').value; item.fit = $('#clFit').value; item.movementMm = $('#clMovementMm').value; item.wetting = $('#clWetting').value; item.note = $('#clFindingNote').value; write(records);
    }));
    $('#clVisitType').addEventListener('change', render);
    $('#printClFollowup').onclick = () => print(followupHtml());
    $('#printClVisit').textContent = 'Kontaktlinsen-Druckmaske öffnen';
    $('#printClVisit').onclick = () => openContactLensPrintPreview(typeof currentOrderId !== 'undefined' ? currentOrderId : null);
    window.openContactLensPrintPreview = openContactLensPrintPreview;
    window.sehviaOpenContactPrintMask = openContactLensPrintPreview;
    window.sehviaIsContactLensOrder = isContactLensOrder;
    window.sehviaRenderClFollowup = render;
    render();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', install, {once:true}); else install();
})();
