(function (root) {
  'use strict';
  const toCents = value => Math.round((Number(value) || 0) * 100);
  const euros = value => (value / 100).toFixed(2);
  const parseArray = value => {
    if (Array.isArray(value)) return value;
    try { const parsed = JSON.parse(value || '[]'); return Array.isArray(parsed) ? parsed : []; }
    catch { return []; }
  };
  const extrasOf = fields => parseArray(fields?.multiGlassesJson);
  const ledgerOf = fields => parseArray(fields?.multiInvoicesJson);
  const subNumber = (orderNo, index) => `${orderNo}-${index}`;
  function glassesOf(order) {
    const fields = order?.data?.fields || {}, extras = extrasOf(fields);
    const extraCents = extras.reduce((sum, glass) => sum + toCents(glass.price), 0);
    const first = {
      index: 1, designation: fields.glassesType || 'Brille', price: euros(toCents(fields.totalPrice) - extraCents), vat: 19,
      frameBrand: fields.frameBrand, frameModel: fields.frameModel, frameColor: fields.frameColor, frameSize: fields.frameSize,
      lensName: fields.manualLensName || fields.lensProductName || fields.lensType,
      lensMaterial: fields.manualMaterial || fields.lensMaterial, lensCoating: fields.manualCoating || fields.coating, tint: fields.tint,
      rSph: fields.rSph, rCyl: fields.rCyl, rAxis: fields.rAxis, rAdd: fields.rAdd, rPd: fields.rPd, rH: fields.rH,
      lSph: fields.lSph, lCyl: fields.lCyl, lAxis: fields.lAxis, lAdd: fields.lAdd, lPd: fields.lPd, lH: fields.lH
    };
    return [first, ...extras].map(glass => ({ ...glass, subNo: subNumber(fields.orderNo || '', glass.index) }));
  }
  function billedOf(order) {
    const fields = order?.data?.fields || {}, ledger = ledgerOf(fields);
    const cancelled = new Set(ledger.filter(entry => entry.kind === 'cancellation').map(entry => entry.referenceNo));
    const billed = new Map();
    ledger.filter(entry => entry.kind === 'invoice' && !cancelled.has(entry.number)).forEach(entry => {
      (Array.isArray(entry.glasses) ? entry.glasses : []).forEach(index => billed.set(Number(index), entry.number));
    });
    try { const legacy = JSON.parse(fields.invoiceJson || 'null'); if (legacy?.invoiceNo) billed.set(1, legacy.invoiceNo); } catch {}
    return billed;
  }
  function lineCents(item) {
    return Number.isSafeInteger(Number(item?.lineTotalCents)) ? Number(item.lineTotalCents) : Math.round(Number(item?.quantity || 0) * Number(item?.unitPrice || 0) * 100);
  }
  function totals(items) {
    return items.reduce((sum, item) => {
      const gross = lineCents(item), vat = Number(item.vat);
      if (!Number.isFinite(vat) || vat < 0 || vat > 100) throw new Error('Ungültiger Umsatzsteuersatz.');
      const net = Math.sign(gross) * Math.round(Math.abs(gross) / (1 + vat / 100));
      return { gross: sum.gross + gross, net: sum.net + net, tax: sum.tax + gross - net };
    }, { gross: 0, net: 0, tax: 0 });
  }
  function totalsByRate(items) {
    const groups = new Map();
    items.forEach(item => {
      const rate = Number(item.vat), gross = lineCents(item);
      if (!Number.isFinite(rate) || rate < 0 || rate > 100) throw new Error('Ungültiger Umsatzsteuersatz.');
      const net = Math.sign(gross) * Math.round(Math.abs(gross) / (1 + rate / 100));
      const group = groups.get(rate) || { rate, gross:0, net:0, tax:0 };
      group.gross += gross; group.net += net; group.tax += gross - net;
      groups.set(rate, group);
    });
    return [...groups.values()].sort((left, right) => left.rate - right.rate);
  }
  function invoiceData(order, indices, mode, number, itemBuilder, today) {
    const fields = order.data.fields, all = glassesOf(order), selected = all.filter(glass => indices.includes(Number(glass.index)));
    if (!String(fields.customerNo || '').trim() || !String(fields.firstName || fields.lastName || '').trim()) throw new Error('Für die Rechnung fehlen Kundennummer oder Name.');
    if (selected.length !== indices.length || !selected.length || indices.some(index => billedOf(order).has(index))) throw new Error('Bitte nur noch nicht abgerechnete Brillen wählen.');
    const items = [];
    selected.forEach(glass => {
      const amount = toCents(glass.price), vat = Number(glass.vat);
      if (!String(glass.designation || '').trim() || amount <= 0 || !Number.isFinite(vat) || vat < 0 || vat > 100) throw new Error('Jede Brille benötigt Bezeichnung, positiven Preis und einen gültigen Umsatzsteuersatz.');
      const details = {
        frame: [glass.frameBrand, glass.frameModel, glass.frameColor, glass.frameSize].filter(Boolean).join(' · '),
        lenses: [glass.lensName, glass.lensMaterial, glass.lensCoating, glass.tint].filter(Boolean).join(' · '),
        right: ['Sph','Cyl','Axis','Add','Pd','H'].map(key => glass['r' + key] || '–').join(' / '),
        left: ['Sph','Cyl','Axis','Add','Pd','H'].map(key => glass['l' + key] || '–').join(' / ')
      };
      if (Number(glass.index) === 1) {
        const primary = itemBuilder({ ...fields, totalPrice: euros(amount) });
        if (primary.reduce((sum, item) => sum + lineCents(item), 0) !== amount) throw new Error('Die Positionen von Brille 1 stimmen nicht mit ihrem Preis überein.');
        primary.forEach(item => items.push({ ...item, description: glass.subNo + ' · ' + item.description, details }));
      } else items.push({ description: glass.subNo + ' · ' + glass.designation, quantity: 1, unit: 'Stück', vat, unitPrice: amount / 100, lineTotalCents: amount, details });
    });
    return {
      kind: 'invoice', invoiceNo: number, orderNo: fields.orderNo, glasses: indices.slice(), mode,
      invoiceDate: today, serviceDate: fields.date || today, customerNo: fields.customerNo || '',
      customerName: [fields.firstName, fields.lastName].filter(Boolean).join(' '),
      street: fields.street || '', houseNo: fields.houseNo || '', postalCode: fields.postalCode || '', city: fields.city || '',
      items, totals: totals(items)
    };
  }
  function cancellationData(original, number, today) {
    const items = original.items.map(item => ({ ...item, unitPrice: -Number(item.unitPrice), lineTotalCents: -lineCents(item) }));
    return { ...original, kind: 'cancellation', invoiceNo: number, referenceNo: original.invoiceNo, invoiceDate: today, items, totals: totals(items) };
  }
  const core = Object.freeze({ toCents, parseArray, extrasOf, ledgerOf, subNumber, glassesOf, billedOf, totals, totalsByRate, invoiceData, cancellationData });
  root.SehViaMultiGlassesCore = core;
  if (typeof module !== 'undefined' && module.exports) module.exports = core;
  if (typeof document === 'undefined') return;

  const $ = selector => document.querySelector(selector);
  const safe = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[character]);
  const money = value => (Number(value) || 0).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const rxFields = ['rSph','rCyl','rAxis','rAdd','rPrism','rPrismBase','rPd','rH','lSph','lCyl','lAxis','lAdd','lPrism','lPrismBase','lPd','lH','hsa','panto','wrapAngle','frameLensWidth','frameLensHeight'];
  const lensFields = ['LensLine','LensIndexFilter','LensType','LensVariant','LensCoating','LensName','LensMaterial','LensUnitPrice','ManualCatalogPrice','Tint'];
  const extraFields = ['designation',...rxFields,'frameBrand','frameModel','frameColor','frameSize','frameInventoryId','framePrice','lensName','lensMaterial','lensCoating','tint','lensPrice','otherPrice','price','vat',...['r','l'].flatMap(side => lensFields.map(key => side + key))];
  const liveExtras = () => parseArray($('#multiGlassesJson')?.value);
  const lookup = id => getOrders().find(order => String(order.id) === String(id));
  const displayedOrderNo = () => $('#orderNo')?.value || 'Auftrag';
  root.sehviaMultiGlassesTotal = () => liveExtras().reduce((sum, glass) => sum + toCents(glass.price), 0) / 100;

  function input(label, key, value, number = false) {
    return `<label class="field"><span>${safe(label)}</span><input data-glass-field="${key}" ${number ? 'type="number" min="0" step="0.01"' : 'type="text"'} value="${safe(value)}"></label>`;
  }
  const choices = (key, value, options) => `<label class="field"><span>${safe(key)}</span><select data-glass-field="${safe(value.key)}">${options.map(([code,label]) => `<option value="${safe(code)}" ${String(code) === String(value.value || '') ? 'selected' : ''}>${safe(label)}</option>`).join('')}</select></label>`;
  const glassTypes = ['', 'Fernbrille','Lesebrille','Gleitsichtbrille','Bifokalbrille','Arbeitsplatzbrille'];
  const lensLines = [['oclever','O’Clever'],['brand','optovision Marke'],['retina','Retina-Care'],['manual','Sonderglas / manuell']];
  const lensIndices = [['','Alle Materialien'],...['kunststoff-1.5','kunststoff-1.54','kunststoff-1.6','kunststoff-1.67','kunststoff-1.74','mineral-1.5','mineral-1.6'].map(key => [key,key.replace('-',' ')])];
  const sideLabel = side => side === 'r' ? 'Rechts' : 'Links';
  function lensProducts(glass, side) {
    const line = glass[side+'LensLine'] || 'oclever', type = glass.designation, index = glass[side+'LensIndexFilter'] || '';
    if (line === 'manual') return [['manual','Sonderglas / manuell']];
    if (line === 'brand') return brandProducts.filter(product => product.glasses.includes(type) && (!index || availableBrandVariants(product,index.split('-').pop()).length)).map(product => ['b:'+product.id,'optovision '+product.name]);
    const products = lensCatalog.flatMap((product, number) => {
      if (line === 'retina' ? !isRetinaProduct(product) || !product[3].glasses.includes(type) : isRetinaProduct(product) || !lensMatchesType(product,type)) return [];
      return lensMatchesIndex(product,index) ? [[String(number),(line === 'retina' ? '' : 'O’Clever ')+product[0]]] : [];
    });
    if (line === 'oclever') products.push(['manual','O’Clever Sonderglas / manuell']);
    return products;
  }
  function lensCoatings(glass, side) {
    const type = glass[side+'LensType'] || '', line = glass[side+'LensLine'] || 'oclever';
    if (!type || type === 'manual') return [];
    if (line === 'brand') {
      const product = brandProducts.find(item => 'b:'+item.id === type);
      return product?.fixedCoating ? [[product.fixedCoating,product.fixedCoating]] : ['i-Protection NT+','i-Protection Pure HT+','i-Protection Blue GT+','i-Protection Sun','i-Protection S','i-Protection S Back','Orgadur'].map(value => [value,value]);
    }
    return Object.keys(lensCatalog[Number(type)]?.[2] || {}).map(value => [value,value]);
  }
  function lensVariants(glass, side) {
    const product = brandProducts.find(item => 'b:'+item.id === glass[side+'LensType']);
    const index = (glass[side+'LensIndexFilter'] || '').split('-').pop();
    return product ? availableBrandVariants(product,index).map(value => [value,variantLabels[value] || value]) : [];
  }
  function lensUnit(glass, side) {
    const line = glass[side+'LensLine'] || 'oclever', type = glass[side+'LensType'] || '', coating = glass[side+'LensCoating'] || '';
    let base = 0, name = '', material = '';
    if (type === 'manual' || line === 'manual') {
      base = Number(glass[side+'ManualCatalogPrice']) || 0; name = glass[side+'LensName'] || ''; material = glass[side+'LensMaterial'] || '';
    } else if (line === 'brand') {
      const product = brandProducts.find(item => 'b:'+item.id === type), index = (glass[side+'LensIndexFilter'] || '').split('-').pop();
      base = brandPrice(product,index,glass[side+'LensVariant'] || 'clear') || 0;
      if (!product?.fixedCoating) base += ({'i-Protection S':-29.5,'i-Protection S Back':-54,'Orgadur':-108.5})[coating] || 0;
      name = product ? 'optovision '+product.name : ''; material = index ? 'Kunststoff '+index : '';
    } else {
      const product = lensCatalog[Number(type)];
      if (type !== '' && product) { base = Number(product[2]?.[coating]) || 0; name = (line === 'retina' ? '' : 'O’Clever ')+product[0]; material = product[1]; }
    }
    return { price:Math.max(0,Math.round(Math.max(0,base)*120)/100),name,material,coating };
  }
  function reprice(glass) {
    if (!glass.rLensType && !glass.lLensType && !glass.lensPrice && glass.price) return;
    const right = lensUnit(glass,'r'), left = lensUnit(glass,'l');
    ['r','l'].forEach((side,index) => { const item = index ? left : right; glass[side+'LensUnitPrice'] = item.price ? item.price.toFixed(2) : ''; if (glass[side+'LensType'] !== 'manual') { glass[side+'LensName'] = item.name; glass[side+'LensMaterial'] = item.material; } });
    glass.lensPrice = euros(toCents(right.price)+toCents(left.price));
    glass.lensName = [right.name && 'R: '+right.name,left.name && 'L: '+left.name].filter(Boolean).join(' · ');
    glass.lensMaterial = [right.material && 'R: '+right.material,left.material && 'L: '+left.material].filter(Boolean).join(' · ');
    glass.lensCoating = [right.coating && 'R: '+right.coating,left.coating && 'L: '+left.coating].filter(Boolean).join(' · ');
    glass.tint = [glass.rTint && 'R: '+glass.rTint,glass.lTint && 'L: '+glass.lTint].filter(Boolean).join(' · ');
    glass.price = euros(toCents(glass.lensPrice)+toCents(glass.framePrice)+toCents(glass.otherPrice));
  }
  function lensEditor(glass, side) {
    const productOptions = lensProducts(glass,side), coatings = lensCoatings(glass,side), variants = lensVariants(glass,side), prefix = sideLabel(side);
    return `<h4>${prefix}</h4><div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:8px">
      ${choices('Glaslinie',{key:side+'LensLine',value:glass[side+'LensLine'] || 'oclever'},lensLines)}
      ${choices('Glasindex',{key:side+'LensIndexFilter',value:glass[side+'LensIndexFilter']},lensIndices)}
      ${choices('Glasprodukt',{key:side+'LensType',value:glass[side+'LensType']},[['','Bitte Produkt wählen'],...productOptions])}
      ${variants.length ? choices('Ausführung',{key:side+'LensVariant',value:glass[side+'LensVariant']},variants) : ''}
      ${choices('Beschichtung',{key:side+'LensCoating',value:glass[side+'LensCoating']},[['','Bitte wählen'],...coatings])}
      ${input('Glasname '+prefix,side+'LensName',glass[side+'LensName'] || '')}
      ${input('Material / Index '+prefix,side+'LensMaterial',glass[side+'LensMaterial'] || '')}
      ${input('Tönung '+prefix,side+'Tint',glass[side+'Tint'] || '')}
      ${glass[side+'LensType'] === 'manual' || glass[side+'LensLine'] === 'manual' ? input('Ausgangspreis je Glas (€)',side+'ManualCatalogPrice',glass[side+'ManualCatalogPrice'] || '',true) : ''}
      ${input('VK-Preis Glas '+prefix+' (€)',side+'LensUnitPrice',glass[side+'LensUnitPrice'] || '',true)}
    </div>`;
  }
  function rxEditor(glass) {
    const eye = side => `<h4>${sideLabel(side)}</h4><div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:8px">${[['Sph','Sphäre'],['Cyl','Zylinder'],['Axis','Achse'],['Add','Addition'],['Prism','Prisma'],['PrismBase','Prismabasis'],['Pd','PD'],['H','Einschleifhöhe']].map(([suffix,label]) => input(label,side+suffix,glass[side+suffix] || '')).join('')}</div>`;
    return eye('r')+eye('l')+`<div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;margin-top:8px">${[['hsa','HSA (mm)'],['panto','Vorneigung (°)'],['wrapAngle','Fassungsscheibenwinkel (°)'],['frameLensWidth','Scheibenbreite (mm)'],['frameLensHeight','Scheibenhöhe (mm)']].map(([key,label]) => input(label,key,glass[key] || '')).join('')}</div>`;
  }
  function frameChoices(card) {
    const host = card.querySelector('[data-frame-results]'), query = String(card.querySelector('[data-frame-search]')?.value || '').toLocaleLowerCase('de');
    const items = root.SehViaFrames?.all?.().filter(item => !item.deletedAt && [item.brand,item.model,item.color,item.colorCode,item.article].join(' ').toLocaleLowerCase('de').includes(query)).slice(0,50) || [];
    host.innerHTML = items.length ? items.map(item => `<button type="button" class="btn secondary" data-frame-pick="${safe(item.id)}">${safe([item.brand,item.model,item.color,item.size].join(' · '))} · ${money(item.price)} €</button>`).join('') : '<span class="small">Keine passende Fassung im Katalog.</span>';
  }
  function latestCustomerRx() {
    const customerNo = $('#customerNo')?.value?.trim(), currentId = typeof currentOrderId !== 'undefined' ? String(currentOrderId || '') : '';
    if (!customerNo) return null;
    return getOrders().filter(order => String(order.id) !== currentId && String(order.data?.fields?.customerNo || '').trim() === customerNo && order.data?.fields?.rSph).sort((a,b) => String(b.updatedAt || b.completedAt || '').localeCompare(String(a.updatedAt || a.completedAt || '')))[0]?.data?.fields || null;
  }
  function copyRx(glass, source) { rxFields.forEach(key => { glass[key] = source?.[key] ?? ''; }); }
  function renderEditor() {
    if (!$('#multiGlassesHost')) return;
    const order = lookup(typeof currentOrderId !== 'undefined' ? currentOrderId : ''), billed = order ? billedOf(order) : new Map();
    $('#multiGlassPrimary').textContent = `Brille 1 · ${subNumber(displayedOrderNo(), 1)} · Hauptbrille (Felder oben)`;
    $('#multiGlassList').innerHTML = liveExtras().map(glass => {
      const index = Number(glass.index), locked = billed.has(index);
      return `<details class="product-card" data-glass-index="${index}" open><summary><strong>Brille ${index} · ${safe(subNumber(displayedOrderNo(), index))}</strong> · ${safe(glass.designation || 'Bezeichnung fehlt')} · ${money(glass.price)} €${locked ? ' · abgerechnet: ' + safe(billed.get(index)) : ''}</summary><fieldset ${locked ? 'disabled' : ''} style="border:0;padding:0"><div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:8px;margin-top:12px">${choices('Brillenart',{key:'designation',value:glass.designation},glassTypes.map(value => [value,value || 'Bitte wählen']))}${input('Preis brutto (€)','price',glass.price || '',true)}${input('USt. (%)','vat',glass.vat ?? 19,true)}</div><h3>Refraktion und Zentrierung</h3><div class="actions"><button type="button" class="btn secondary" data-rx-source="first">Refraktionsdaten aus Erstbrille (Brille 1) übernehmen</button><button type="button" class="btn secondary" data-rx-source="last" ${latestCustomerRx() ? '' : 'disabled'}>Refraktionsdaten aus letztem Kundenauftrag übernehmen</button><button type="button" class="btn secondary" data-rx-source="empty">Leere Refraktion starten</button></div>${rxEditor(glass)}<h3>Fassung</h3><div class="field"><label>Fassung im Katalog suchen</label><input data-frame-search placeholder="Marke, Modell, Farbe oder Artikel"></div><div data-frame-results class="actions"></div><div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:8px">${[['frameBrand','Marke'],['frameModel','Modell'],['frameColor','Farbe'],['frameSize','Größe']].map(([key,label]) => input(label,key,glass[key] || '')).join('')}${input('Fassung VK (€)','framePrice',glass.framePrice || '',true)}</div><h3>Gläser</h3>${lensEditor(glass,'r')}${lensEditor(glass,'l')}<div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:8px;margin-top:10px">${input('Gläser gesamt (€)','lensPrice',glass.lensPrice || '',true)}${input('Weitere Leistungen (€)','otherPrice',glass.otherPrice || '',true)}</div><div class="actions"><button type="button" class="btn secondary" data-remove-glass="${index}">Brille ${index} entfernen</button></div></fieldset></details>`;
    }).join('');
  }
  function installEditor() {
    const marker = $('#product .diagnostics-head'); if (!marker) return;
    const section = document.createElement('section'); section.id = 'multiGlassesHost'; section.className = 'product-card';
    section.innerHTML = '<h2>Brillen in diesem Auftrag</h2><p id="multiGlassPrimary" class="notice"></p><div id="multiGlassList"></div><button type="button" class="btn secondary" id="multiGlassAdd">+ Weitere Brille hinzufügen (2., 3., 4. Brille ...)</button><div id="multiGlassRxChoice" class="notice" hidden><strong>Refraktion für die neue Brille</strong><div class="actions"><button type="button" class="btn secondary" data-new-rx="first">Refraktionsdaten aus Erstbrille (Brille 1) übernehmen</button><button type="button" class="btn secondary" data-new-rx="last">Refraktionsdaten aus letztem Kundenauftrag übernehmen</button><button type="button" class="btn secondary" data-new-rx="empty">Leere Refraktion starten</button><button type="button" class="btn secondary" data-new-rx="cancel">Abbrechen</button></div></div>';
    marker.before(section);
    section.querySelector('#multiGlassAdd').onclick = () => {
      const order = lookup(typeof currentOrderId !== 'undefined' ? currentOrderId : '');
      if (order && sehviaDomain().getWorkflowStatus(order) === 'Bezahlt') { alert('Bezahlte Aufträge sind festgeschrieben.'); return; }
      section.querySelector('[data-new-rx="last"]').disabled = !latestCustomerRx();
      section.querySelector('#multiGlassRxChoice').hidden = false;
    };
    section.querySelector('#multiGlassRxChoice').onclick = event => {
      const action = event.target.closest('[data-new-rx]')?.dataset.newRx; if (!action) return;
      section.querySelector('#multiGlassRxChoice').hidden = true;
      if (action === 'cancel') return;
      const source = action === 'last' ? latestCustomerRx() : null;
      if (action === 'last' && !source) return;
      const entries = liveExtras(), index = Math.max(1, ...entries.map(entry => Number(entry.index) || 1)) + 1;
      const glass = { index, designation:'', price:'', vat:'19' };
      copyRx(glass,action === 'first' ? Object.fromEntries(rxFields.map(key => [key,$('#'+key)?.value || ''])) : source);
      entries.push(glass); $('#multiGlassesJson').value = JSON.stringify(entries); renderEditor(); calc(); autosave();
      section.querySelector(`[data-glass-index="${index}"] [data-glass-field="designation"]`)?.focus();
    };
    const editGlass = event => {
      const card = event.target.closest('[data-glass-index]'), key = event.target.dataset.glassField;
      if (!card || !extraFields.includes(key)) return;
      const order = lookup(typeof currentOrderId !== 'undefined' ? currentOrderId : '');
      if (order && billedOf(order).has(Number(card.dataset.glassIndex))) { renderEditor(); return; }
      const entries = liveExtras(), entry = entries.find(item => Number(item.index) === Number(card.dataset.glassIndex)); if (!entry) return;
      entry[key] = event.target.value;
      const catalogKey = /^(r|l)Lens(Line|IndexFilter|Type|Variant|Coating|ManualCatalogPrice)$/.test(key);
      const selectionKey = /^(r|l)Lens(Line|IndexFilter|Type|Variant)$/.test(key) || key === 'designation';
      if (key === 'designation') ['r','l'].forEach(side => { entry[side+'LensType']=''; entry[side+'LensVariant']=''; entry[side+'LensCoating']=''; });
      if (/^(r|l)Lens(Line|IndexFilter)$/.test(key)) { const side = key[0]; entry[side+'LensType']=''; entry[side+'LensVariant']=''; entry[side+'LensCoating']=''; }
      if (/^(r|l)Lens(Type|Variant)$/.test(key)) { const side = key[0]; entry[side+'LensCoating']=''; if (key.endsWith('LensType') && entry[side+'LensLine'] === 'brand') entry[side+'LensVariant'] = 'clear'; }
      if (catalogKey || ['framePrice','otherPrice'].includes(key) || /^(r|l)Lens(Name|Material)$/.test(key)) reprice(entry);
      if (/^(r|l)LensUnitPrice$/.test(key)) { entry.lensPrice=euros(toCents(entry.rLensUnitPrice)+toCents(entry.lLensUnitPrice)); entry.price=euros(toCents(entry.lensPrice)+toCents(entry.framePrice)+toCents(entry.otherPrice)); }
      if (key === 'lensPrice') entry.price=euros(toCents(entry.lensPrice)+toCents(entry.framePrice)+toCents(entry.otherPrice));
      if (/^(r|l)Tint$/.test(key)) entry.tint=[entry.rTint && 'R: '+entry.rTint,entry.lTint && 'L: '+entry.lTint].filter(Boolean).join(' · ');
      if (['frameBrand','frameModel','frameColor','frameSize'].includes(key)) entry.frameInventoryId='';
      $('#multiGlassesJson').value = JSON.stringify(entries);
      card.querySelector('summary').innerHTML = `<strong>Brille ${entry.index} · ${safe(subNumber(displayedOrderNo(), entry.index))}</strong> · ${safe(entry.designation || 'Bezeichnung fehlt')} · ${money(entry.price)} €`;
      if (catalogKey || ['framePrice','otherPrice','lensPrice'].includes(key) || /^(r|l)Lens(Name|Material|UnitPrice)$/.test(key)) ['price','lensPrice','rLensUnitPrice','lLensUnitPrice'].forEach(field => { const node=card.querySelector(`[data-glass-field="${field}"]`); if (node) node.value=entry[field] || ''; });
      if (selectionKey) renderEditor();
      calc(); autosave();
    };
    const inputTimers = new WeakMap();
    section.addEventListener('input', event => { if (event.target.matches('input[data-glass-field]')) { const target=event.target; clearTimeout(inputTimers.get(target)); inputTimers.set(target,setTimeout(()=>{inputTimers.delete(target);editGlass(event)},220)); } if (event.target.matches('[data-frame-search]')) { const target=event.target; clearTimeout(inputTimers.get(target)); inputTimers.set(target,setTimeout(()=>{inputTimers.delete(target);frameChoices(target.closest('[data-glass-index]'))},220)); } });
    section.addEventListener('focusin', event => { if (event.target.matches('[data-frame-search]')) frameChoices(event.target.closest('[data-glass-index]')); });
    section.addEventListener('change', event => { if (event.target.matches('input[data-glass-field],[data-frame-search]')) { clearTimeout(inputTimers.get(event.target)); inputTimers.delete(event.target); if (event.target.matches('[data-frame-search]')) frameChoices(event.target.closest('[data-glass-index]')); else editGlass(event); } if (event.target.matches('select[data-glass-field]')) editGlass(event); });
    section.addEventListener('focusout', event => { const timer=inputTimers.get(event.target); if (!timer) return; clearTimeout(timer); inputTimers.delete(event.target); if (event.target.matches('[data-frame-search]')) frameChoices(event.target.closest('[data-glass-index]')); else if (event.target.matches('input[data-glass-field]')) editGlass(event); });
    section.addEventListener('click', event => {
      const card = event.target.closest('[data-glass-index]');
      const pick = event.target.closest('[data-frame-pick]');
      if (card && pick) {
        const order = lookup(typeof currentOrderId !== 'undefined' ? currentOrderId : '');
        if (order && billedOf(order).has(Number(card.dataset.glassIndex))) return;
        const item = root.SehViaFrames?.all?.().find(frame => frame.id === pick.dataset.framePick && !frame.deletedAt);
        const entries = liveExtras(), entry = entries.find(glass => Number(glass.index) === Number(card.dataset.glassIndex));
        if (!item || !entry) return;
        Object.assign(entry,{frameBrand:item.brand,frameModel:item.model,frameColor:item.color,frameSize:item.size,frameInventoryId:item.id,framePrice:Number(item.price).toFixed(2)});
        reprice(entry); $('#multiGlassesJson').value=JSON.stringify(entries); renderEditor(); calc(); autosave(); return;
      }
      const rx = event.target.closest('[data-rx-source]');
      if (card && rx) {
        const order = lookup(typeof currentOrderId !== 'undefined' ? currentOrderId : '');
        if (order && billedOf(order).has(Number(card.dataset.glassIndex))) return;
        const source = rx.dataset.rxSource === 'last' ? latestCustomerRx() : rx.dataset.rxSource === 'first' ? Object.fromEntries(rxFields.map(key => [key,$('#'+key)?.value || ''])) : null;
        if (rx.dataset.rxSource === 'last' && !source) return;
        const entries = liveExtras(), entry = entries.find(glass => Number(glass.index) === Number(card.dataset.glassIndex));
        if (!entry) return;
        copyRx(entry,source); $('#multiGlassesJson').value=JSON.stringify(entries); renderEditor(); autosave(); return;
      }
      const button = event.target.closest('[data-remove-glass]'); if (!button) return;
      const index = Number(button.dataset.removeGlass), order = lookup(typeof currentOrderId !== 'undefined' ? currentOrderId : '');
      if (order && billedOf(order).has(index)) { alert('Diese Brille wurde bereits abgerechnet. Zuerst die zugehörige Rechnung stornieren.'); return; }
      if (!confirm(`Brille ${index} aus diesem Auftrag entfernen?`)) return;
      $('#multiGlassesJson').value = JSON.stringify(liveExtras().filter(item => Number(item.index) !== index)); renderEditor(); calc(); autosave();
    });
    const originalApplyState = applyState;
    applyState = function (data) {
      if (!data) return originalApplyState(data);
      if (!data?.fields?.multiGlassesJson) $('#multiGlassesJson').value = '';
      if (!data?.fields?.multiInvoicesJson) $('#multiInvoicesJson').value = '';
      const result = originalApplyState(data); renderEditor(); calc(); return result;
    };
    const originalCalc = calc;
    calc = function () {
      const result = originalCalc(), extra = root.sehviaMultiGlassesTotal();
      if (!extra || typeof isContactOrderActive === 'function' && isContactOrderActive()) return result;
      const total = toCents($('#totalPrice')?.value) + toCents(extra);
      $('#totalPrice').value = euros(total);
      $('#balance').value = euros(Math.max(0, total - toCents($('#deposit')?.value)));
      renderProductQuickSummary();
      return result;
    };
    $('#orderNo')?.addEventListener('change', renderEditor);
    const originalSyncPublicNumberDisplay = syncPublicNumberDisplay;
    syncPublicNumberDisplay = function (fields) { const result = originalSyncPublicNumberDisplay(fields); renderEditor(); return result; };
    renderEditor();
  }

  function nextNumber() {
    const records = typeof allOrdersIncludingTrash === 'function' ? allOrdersIncludingTrash() : getOrders();
    const allocated = sehviaDomain().allocatePublicNumber('invoice', records, { allowExistingConflicts:true });
    const sequence = localStorage.getItem('sehviaInvoiceSequenceV1') || '';
    const pattern = /^([A-Za-z][A-Za-z0-9-]*-)(\d{1,9})$/, a = pattern.exec(allocated), s = pattern.exec(sequence);
    const prefix = s?.[1] || a?.[1] || 'R-'; let value = s ? Number(s[2]) : Number(a?.[2] || 1);
    if (a && a[1].toUpperCase() === prefix.toUpperCase()) value = Math.max(value, Number(a[2]));
    for (let count = 0; count < 100000; count++, value++) {
      const number = prefix + String(value).padStart(5, '0');
      try { sehviaDomain().assertPublicNumberUnique('invoice', number, records); return number; }
      catch (error) { if (error?.code !== 'DUPLICATE_PUBLIC_NUMBER') throw error; }
    }
    throw new Error('Keine freie Rechnungsnummer gefunden.');
  }
  function advanceNumber(number) {
    const match = /^([A-Za-z][A-Za-z0-9-]*-)(\d{1,9})$/.exec(number);
    if (match) localStorage.setItem('sehviaInvoiceSequenceV1', match[1] + String(Number(match[2]) + 1).padStart(5, '0'));
  }
  const today = () => new Date().toISOString().slice(0, 10);
  let activeOrder = null, busy = false;
  async function appendEntry(order, entry) {
    const latest = lookup(order.id);
    if (!latest || String(latest.updatedAt) !== String(order.updatedAt)) throw new Error('Der Auftrag hat sich geändert. Bitte den Dialog erneut öffnen.');
    if (ledgerOf(latest.data.fields).some(saved => saved.number === entry.number)) throw new Error('Diese Belegnummer ist bereits vergeben.');
    sehviaDomain().assertPublicNumberUnique('invoice', entry.number, typeof allOrdersIncludingTrash === 'function' ? allOrdersIncludingTrash() : getOrders());
    const updated = sehviaDomain().saveOrderContent(latest, { fields:{ multiInvoicesJson:JSON.stringify([...ledgerOf(latest.data.fields),entry]) } }, { at:new Date().toISOString(), expectedUpdatedAt:latest.updatedAt, allowLockedContentEdit:true });
    const list = getOrders().slice(), index = list.findIndex(item => String(item.id) === String(order.id));
    list[index] = updated;
    await saveOrders(list, { throwOnError:true, allowInvoiceNumberCorrectionIds:[String(order.id)] });
    advanceNumber(entry.number);
    if (String(typeof currentOrderId !== 'undefined' ? currentOrderId : '') === String(order.id)) { $('#multiInvoicesJson').value = updated.data.fields.multiInvoicesJson; renderEditor(); }
    return lookup(order.id);
  }
  function invoiceHtml(data) {
    const total = data.totals, cancellation = data.kind === 'cancellation';
    const rows = data.items.map((item, index) => `<tr><td>${index + 1}</td><td>${safe(item.description)}${item.details ? `<small>Fassung: ${safe(item.details.frame || '–')}<br>Gläser: ${safe(item.details.lenses || '–')}<br>R (Sph / Cyl / Achse / Add / PD / H): ${safe(item.details.right)}<br>L: ${safe(item.details.left)}</small>` : ''}</td><td>${safe(item.quantity)}</td><td>${safe(item.vat)} %</td><td>${money(lineCents(item) / 100)} €</td></tr>`).join('');
    return `<!doctype html><html lang="de"><head><meta charset="utf-8"><style>@page{size:A4;margin:18mm}body{font:11pt Arial,sans-serif;color:#172421}h1{color:#075c55}header{border-bottom:2px solid #075c55;padding-bottom:12px}.meta{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin:25px 0}table{width:100%;border-collapse:collapse;margin-top:24px}th,td{border-bottom:1px solid #aaa;padding:8px;text-align:left;vertical-align:top}td:last-child,th:last-child{text-align:right}small{display:block;color:#555;margin-top:5px;font-size:8pt;line-height:1.3}.totals{width:45%;margin-left:auto}.totals td:first-child{border:0}footer{position:fixed;bottom:0;border-top:1px solid #777;padding-top:8px;font-size:8pt;width:100%}</style></head><body><header><strong>SehVia · Papiermühlstraße 10A · 04299 Leipzig</strong><h1>${cancellation ? 'Stornobeleg' : 'Rechnung'}</h1></header><p>${safe(data.customerName)}<br>${safe(data.street)} ${safe(data.houseNo)}<br>${safe(data.postalCode)} ${safe(data.city)}</p><div class="meta"><div><b>Belegnummer:</b> ${safe(data.invoiceNo)}</div><div><b>Auftrag:</b> ${safe(data.orderNo)}</div><div><b>Datum:</b> ${safe(data.invoiceDate)}</div><div><b>Leistungsdatum:</b> ${safe(data.serviceDate)}</div><div><b>Kundennummer:</b> ${safe(data.customerNo)}</div>${cancellation ? `<div><b>Stornierte Rechnung:</b> ${safe(data.referenceNo)}</div>` : ''}</div><table><thead><tr><th>Pos.</th><th>Beschreibung</th><th>Menge</th><th>USt.</th><th>Brutto</th></tr></thead><tbody>${rows}</tbody></table><table class="totals"><tr><td>Netto</td><td>${money(total.net / 100)} €</td></tr><tr><td>USt.</td><td>${money(total.tax / 100)} €</td></tr><tr><td><b>Gesamt</b></td><td><b>${money(total.gross / 100)} €</b></td></tr></table><footer>SehVia · Telefon 0176 / 215 44 200 · kontakt@sehvia.com · USt-IdNr. DE 2922 410 77</footer></body></html>`;
  }
  function printData(data) {
    const taxRows = totalsByRate(data.items).map(group => `<tr><td>${safe(group.rate)} %</td><td>${money(group.net / 100)} €</td><td>${money(group.tax / 100)} €</td><td>${money(group.gross / 100)} €</td></tr>`).join('');
    const taxTable = `<table><thead><tr><th>Steuersatz</th><th>Netto</th><th>USt.</th><th>Brutto</th></tr></thead><tbody>${taxRows}</tbody></table>`;
    const markup = invoiceHtml(data).replace('<table class="totals">', taxTable + '<table class="totals">');
    if (root.AndroidBridge?.printHtml) { root.AndroidBridge.printHtml(`SehVia-${data.kind === 'cancellation' ? 'Storno' : 'Rechnung'}-${data.invoiceNo}`, markup, 'A4_PORTRAIT'); return; }
    $('#multiInvoicePrint')?.remove();
    const frame = document.createElement('iframe'); frame.id = 'multiInvoicePrint'; frame.style.cssText = 'position:fixed;left:-10000px;width:1px;height:1px;border:0'; document.body.append(frame);
    frame.onload = () => { frame.contentWindow.focus(); frame.contentWindow.print(); setTimeout(() => frame.remove(), 30000); };
    frame.srcdoc = markup;
  }
  function renderInvoiceDialog() {
    const order = activeOrder, rows = glassesOf(order), billed = billedOf(order), open = rows.filter(glass => !billed.has(Number(glass.index)));
    const entries = ledgerOf(order.data.fields), cancelled = new Set(entries.filter(entry => entry.kind === 'cancellation').map(entry => entry.referenceNo));
    $('#multiInvoiceGlasses').innerHTML = rows.map(glass => `<div>${safe(glass.subNo)} · ${safe(glass.designation)} · ${money(glass.price)} € · ${billed.has(Number(glass.index)) ? `<strong>abgerechnet: ${safe(billed.get(Number(glass.index)))}</strong>` : '<strong>offen</strong>'}</div>`).join('');
    $('#multiInvoiceSingle').innerHTML = open.map(glass => `<option value="${glass.index}">${safe(glass.subNo)} · ${safe(glass.designation)}</option>`).join('');
    $('#multiInvoiceNumber').value = open.length ? nextNumber() : '';
    $('#multiInvoiceCreate').disabled = !open.length;
    $('#multiInvoiceExisting').innerHTML = entries.map(entry => `<div class="notice">${safe(entry.number)} · ${entry.kind === 'cancellation' ? 'Stornobeleg zu ' + safe(entry.referenceNo) : entry.mode === 'collective' ? 'Sammelrechnung' : 'Einzelrechnung'}${entry.kind === 'invoice' && cancelled.has(entry.number) ? ' · storniert' : ''}<div class="actions"><button type="button" class="btn secondary" data-print-entry="${safe(entry.number)}">Drucken</button>${entry.kind === 'invoice' && entry.mode === 'collective' && !cancelled.has(entry.number) ? `<button type="button" class="btn secondary" data-cancel-entry="${safe(entry.number)}">Sammelrechnung stornieren & einzeln abrechnen</button>` : ''}</div></div>`).join('') || '<p class="small">Noch keine Teilrechnung.</p>';
  }
  async function createInvoice() {
    if (busy || !activeOrder) return; busy = true;
    try {
      const billed = billedOf(activeOrder), open = glassesOf(activeOrder).filter(glass => !billed.has(Number(glass.index))), mode = $('#multiInvoiceMode').value;
      const indices = mode === 'collective' ? open.map(glass => Number(glass.index)) : [Number($('#multiInvoiceSingle').value)];
      const number = nextNumber(), data = invoiceData(activeOrder, indices, mode, number, fields => root.SehViaInvoiceCockpitCore.buildInvoiceItems(fields), today());
      activeOrder = await appendEntry(activeOrder, { kind:'invoice', number, mode, glasses:indices, data, at:new Date().toISOString() });
      renderInvoiceDialog(); printData(data);
    } catch (error) { console.error(error); alert(error?.message || String(error)); } finally { busy = false; }
  }
  async function cancelCollective(number) {
    if (busy || !activeOrder) return;
    const entries = ledgerOf(activeOrder.data.fields), original = entries.find(entry => entry.kind === 'invoice' && entry.mode === 'collective' && entry.number === number);
    if (!original || entries.some(entry => entry.kind === 'cancellation' && entry.referenceNo === number)) return;
    const payments = parseArray(activeOrder.data.fields.invoicePaymentLedgerJson);
    if (payments.some(payment => payment.invoiceNo === number && payment.state !== 'VOID') || sehviaDomain().getWorkflowStatus(activeOrder) === 'Bezahlt') {
      alert('Zu dieser Sammelrechnung bestehen Zahlungen oder ein bezahlter Auftrag. Bitte die Zahlungen vor der Stornierung im Buchungsverlauf klären.'); return;
    }
    if (!confirm(`Sammelrechnung ${number} vollständig stornieren und die Brillen wieder freigeben?`)) return;
    busy = true;
    try {
      const cancellation = cancellationData(original.data, nextNumber(), today());
      activeOrder = await appendEntry(activeOrder, { kind:'cancellation', number:cancellation.invoiceNo, referenceNo:number, data:cancellation, at:new Date().toISOString() });
      $('#multiInvoiceMode').value = 'single'; $('#multiInvoiceSingleWrap').hidden = false;
      renderInvoiceDialog(); printData(cancellation);
    } catch (error) { console.error(error); alert(error?.message || String(error)); } finally { busy = false; }
  }
  function installInvoiceDialog() {
    const overlay = document.createElement('div'); overlay.id = 'multiInvoiceOverlay'; overlay.className = 'order-start-overlay'; overlay.hidden = true;
    overlay.innerHTML = '<div class="order-start-dialog" role="dialog" aria-modal="true" style="width:min(800px,100%);max-height:96vh;overflow:auto"><h2>Brillen abrechnen</h2><p>Bereits abgerechnete Brillen sind gesperrt. Rechnung und Stornobeleg erhalten fortlaufende Nummern.</p><div id="multiInvoiceGlasses" class="notice"></div><div class="field"><label for="multiInvoiceMode">Abrechnung</label><select id="multiInvoiceMode"><option value="collective">Sammelrechnung · alle offenen Brillen</option><option value="single">Einzelrechnung · ausgewählte Brille</option></select></div><div class="field" id="multiInvoiceSingleWrap" hidden><label for="multiInvoiceSingle">Brille wählen</label><select id="multiInvoiceSingle"></select></div><div class="field"><label for="multiInvoiceNumber">Nächste Rechnungsnummer</label><input id="multiInvoiceNumber" readonly></div><div class="actions"><button type="button" class="btn primary" id="multiInvoiceCreate">Rechnung speichern & drucken</button><button type="button" class="btn secondary" id="multiInvoiceClose">Schließen</button></div><h3>Bisherige Belege</h3><div id="multiInvoiceExisting"></div></div>';
    document.body.append(overlay);
    $('#multiInvoiceClose').onclick = () => { overlay.hidden = true; document.body.classList.remove('workflow-overlay-open'); };
    $('#multiInvoiceMode').onchange = () => { $('#multiInvoiceSingleWrap').hidden = $('#multiInvoiceMode').value !== 'single'; };
    $('#multiInvoiceCreate').onclick = createInvoice;
    overlay.addEventListener('click', event => {
      const print = event.target.closest('[data-print-entry]'), cancel = event.target.closest('[data-cancel-entry]');
      if (print) { const entry = ledgerOf(activeOrder.data.fields).find(item => item.number === print.dataset.printEntry); if (entry) printData(entry.data); }
      if (cancel) void cancelCollective(cancel.dataset.cancelEntry);
    });
  }
  root.sehviaOpenMultiInvoice = id => {
    const order = lookup(id); if (!order || !extrasOf(order.data.fields).length) return false;
    activeOrder = order;
    $('#globalPrintChooser')?.setAttribute('hidden',''); $('#orderOverviewOverlay')?.setAttribute('hidden','');
    if (!$('#multiInvoiceOverlay')) installInvoiceDialog();
    renderInvoiceDialog(); $('#multiInvoiceOverlay').hidden = false; document.body.classList.add('workflow-overlay-open');
    return true;
  };
  installEditor();
})(typeof window !== 'undefined' ? window : globalThis);
