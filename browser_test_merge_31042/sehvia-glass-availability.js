/* Editable optical delivery ranges. Product and price lists remain in index.html. */
(() => {
  'use strict';
  const KEY = 'sehviaGlassAvailabilityV1';
  const TIMES_KEY = 'sehviaOneDriveGlassRuleTimesV1';
  const $ = id => document.getElementById(id);
  const number = value => { if (value == null || String(value).trim() === '') return NaN; const n = Number(String(value).replace(',', '.')); return Number.isFinite(n) ? n : NaN; };
  const range = (diameter, min_sph, max_sph, max_cyl) => ({ diameter, min_sph, max_sph, max_cyl });
  const rows = (triples, maxCyl) => triples.map(([d, min, max, cyl]) => range(d, min, max, cyl ?? maxCyl));
  const seed = {};
  const put = (key, triples, maxCyl, maxPrism, addition = null, extra = {}) => {
    seed[key] = { diameters: rows(triples, maxCyl), max_prism: maxPrism, ...(addition || {}), ...extra };
  };
  put('Lager Einstärken 1.5 UV 400', [[55,0,8,2],[60,0,8,2],[65,-6,4,3],[70,-6,2,3]], 3, 0,
    null, { coatingRanges: { 'Hart SET Lotus': [[65,-2,6,2],[70,-6,0,2]], 'Hart SET Lotus Blue': [[65,-2,6,2],[70,-6,0,2]] } });
  put('Lager Einstärken 1.5 UV 420', [[65,0,4,2],[70,-6,0,2]], 2, 0);
  put('Lager Einstärken 1.5 Sonne Uni', [[65,0,6,2],[70,-4,6,2],[75,-6,2,2],[80,-3,-0.25,1]], 2, 0);
  put('Lager Einstärken 1.6', [[60,4.25,6,2],[65,-2,4,3],[70,-10,0,3],[75,-6,0,3]], 3, 0);
  put('Lager Einstärken 1.67 AS', [[65,-2,6,3],[70,-10,0,3],[75,-6,0,3]], 3, 0);
  put('RX Einstärken 1.5 UV 400', [[70,-6,6],[80,-4,4]], 4, 3);
  ['RX Einstärken 1.5 UV 420','RX Einstärken 1.6','RX Einstärken 1.6 UV 420'].forEach(name => put(name, [[70,-6,6],[75,-4,4]], 4, 3));
  put('RX Digital 1.5 UV 400', [[70,-4,4]], 4, 3, { allowed_additions: [0.5,0.8] });
  put('RX Digital 1.6', [[70,-6,6]], 4, 3, { allowed_additions: [0.5,0.8] });
  ['Sport RX NG 1.5 UV 400','Sport RX NG 1.6'].forEach(name => put(name, [[70,-3.25,4]], 4, 3));
  ['VD Free 1.5 UV 400','VD Free 1.6','Gleitsicht Free 1.5 UV 400'].forEach(name => put(name, [[70,-6,6],[75,-6,6],[80,-4,4]], 4, 3, { min_add:1, max_add:3 }));
  put('Gleitsicht Free 1.6', [[70,-8,6],[75,-8,6],[80,-4,4]], 4, 3, { min_add:1, max_add:3 });
  put('Gleitsicht Free 1.67', [[70,-10,6],[75,-10,6]], 4, 3, { min_add:1, max_add:3 });
  put('PD Free 1.5 UV 400', [[65,-8,6],[70,-8,6],[75,-8,6],[80,-4,4]], 6, 3, { min_add:.75, max_add:3.5 });
  ['PD Free 1.6 UV 400','PD Free 1.67 UV 400','PD Free 1.67 UV 420'].forEach(name => put(name,
    [[65,-10,6],[70,-10,6],[75,-10,6],[80,name.endsWith('UV 420') ? -4 : -6,4]], 6, 3, { min_add:.75, max_add:3.5 }));
  put('Readers 1.5', [[70,-2,4]], 4, 3, { allowed_additions:[.75,1.25] });
  put('Bifo C28 1.5', [[70,-6,6],[75,-6,6]], 4, 3, { min_add:1, max_add:3 });
  put('Bifo C28 1.6', [[65,-6,6],[70,-6,6]], 4, 3, { min_add:1, max_add:3 });
  const orgalit = {
    '1.67': [[65,-12,13],[70,-12,8],[75,-6,6]],
    '1.6': [[65,-10,10],[70,-10,8],[75,-6,6]],
    '1.5': [[65,-8,8],[70,-8,6],[75,-4,4]]
  };
  Object.entries(orgalit).forEach(([index, diameters]) => put('brand:Orgalit:' + index, diameters, 6, 6));
  put('brand:Orgalit:1.67:care', [[65,-10,8],[70,-10,6],[75,-4,4]], 6, 6);
  put('brand:Orgalit:1.6:care', [[65,-10,10],[70,-10,8],[75,-6,6]], 6, 6);
  put('brand:Orgalit:1.5:care', [[65,-8,8],[70,-8,6],[75,-4,4]], 6, 6);
  let overrides = {};
  try { const value = JSON.parse(localStorage.getItem(KEY) || '{}'); if (value && typeof value === 'object' && !Array.isArray(value)) overrides = value; } catch (_) {}
  const allRules = () => ({ ...seed, ...overrides });
  const ruleFor = key => overrides[key] || seed[key] || null;
  const fmt = value => Number(value).toFixed(2).replace('.', ',');

  function validateRule(rule) {
    if (!rule || !Array.isArray(rule.diameters) || !rule.diameters.length || !Number.isFinite(number(rule.max_prism))) throw new Error('Durchmesser und maximales Prisma fehlen.');
    const diameters = new Set();
    rule.diameters.forEach(row => {
      if (![row.diameter,row.min_sph,row.max_sph,row.max_cyl].every(v => Number.isFinite(number(v))) ||
          number(row.diameter) < 55 || number(row.diameter) > 80 || number(row.min_sph) > number(row.max_sph) || number(row.max_cyl) < 0 || diameters.has(number(row.diameter))) throw new Error('Ungültige oder doppelte Durchmesser-/Stärkengrenze.');
      diameters.add(number(row.diameter));
    });
    if (number(rule.max_prism) < 0 || (rule.min_add != null && (!Number.isFinite(number(rule.max_add)) || number(rule.min_add) > number(rule.max_add)))) throw new Error('Addition oder Prisma ist ungültig.');
    if (rule.allowed_additions && (!Array.isArray(rule.allowed_additions) || rule.allowed_additions.some(v => !Number.isFinite(number(v))))) throw new Error('Die Additionsliste ist ungültig.');
    return rule;
  }
  function eyes() {
    return ['r','l'].map(side => ({ side: side.toUpperCase(), sph: number($(side+'Sph')?.value), cyl: number($(side+'Cyl')?.value), add: number($(side+'Add')?.value || 0),
      prism: $(side+'PrismEnabled')?.checked ? number($(side+'Prism')?.value) : 0 }));
  }
  function check(rule, rx, coating = '', color = '') {
    if (!rule) return { verified:false, diameters:[], reasons:['Lieferbereich nicht hinterlegt – Herstellerangaben prüfen'] };
    if (!Number.isFinite(rx.sph) || !Number.isFinite(rx.cyl)) return { verified:true, pending:true, diameters:[], reasons:['Sphäre und Zylinder für R/L eingeben'] };
    const reasons = [];
    if (!Number.isFinite(rx.prism) || Math.abs(rx.prism) > number(rule.max_prism)) reasons.push(number(rule.max_prism) === 0 ? 'Kein Prisma bei Lagerglas möglich' : 'Prisma > ' + fmt(rule.max_prism) + ' Δ');
    if (rule.allowed_additions && !rule.allowed_additions.some(value => Math.abs(number(value) - rx.add) < .001)) reasons.push('Addition nicht in der Liste zulässig');
    else if (rule.min_add != null && (rx.add < number(rule.min_add) || rx.add > number(rule.max_add))) reasons.push('Addition außerhalb ' + fmt(rule.min_add) + '–' + fmt(rule.max_add) + ' dpt');
    else if (rx.add > 0 && rule.min_add == null && !rule.allowed_additions) reasons.push('Einstärkenglas ohne Addition');
    const material = String(rule.material || '').toLowerCase();
    const isPhoto = /photo 400|colormatic/.test(material);
    const isPolar = /polalit|polarisierend/.test(material);
    const isUv420 = /uv 420/.test(material);
    const isPd167 = /pd free 1\.67/.test(material);
    const isKidPhoto = /my-kid colormatic/.test(material);
    const hasTint = !!(color && color !== '0') || /sonne uni|polarisierend|grundfarbe|tönung/i.test(material + ' ' + coating);
    const blue = /lotus blue|blue gt\+/i.test(coating);
    const rear = /hart rset|i-protection s back/i.test(coating);
    if (blue && (rule.allow_blue === false || (rule.allow_blue !== true && (isPhoto || isPolar || isKidPhoto)))) reasons.push('Blaufilter mit diesem Material nicht möglich');
    if (rear && (rule.allow_rear === false || (rule.allow_rear !== true && (!hasTint || isUv420 || isPhoto || isPd167 || isKidPhoto)))) reasons.push('Rückflächen-ET erfordert zulässige Tönung');
    if (color && color !== '0' && (rule.allow_color === false || (rule.allow_color !== true && (isUv420 || isPhoto || isPolar || /readers|bifo c28|mineral optolux 1\.[89]/.test(material))))) reasons.push('Farbe mit diesem Glas nicht möglich');
    if (Array.isArray(rule.blockedCoatings) && rule.blockedCoatings.includes(coating)) reasons.push('Beschichtung laut Katalogregel nicht möglich');
    if (Array.isArray(rule.blockedColors) && rule.blockedColors.includes(color)) reasons.push('Farbe laut Katalogregel nicht möglich');
    const configured = rule.coatingRanges?.[coating];
    const diameters = (configured ? rows(configured, 0) : rule.diameters).filter(row =>
      Math.abs(rx.cyl) <= number(row.max_cyl) &&
      rx.sph >= number(row.min_sph) && rx.sph <= number(row.max_sph) &&
      rx.sph + rx.cyl >= number(row.min_sph) && rx.sph + rx.cyl <= number(row.max_sph)).map(row => number(row.diameter));
    if (!diameters.length) {
      const maxCyl = Math.max(...rule.diameters.map(row => number(row.max_cyl)));
      reasons.push(Math.abs(rx.cyl) > maxCyl ? 'Zylinder > ' + fmt(maxCyl) + ' dpt' : 'Ein Hauptschnitt außerhalb des Lieferbereichs');
    }
    return { verified:true, diameters: reasons.length ? [] : diameters, reasons };
  }
  function keyFor(value) {
    if (!value || value === 'manual') return '';
    if (value.startsWith('b:')) {
      const product = brandProducts.find(item => item.id === value.slice(2));
      if (!product || !/Orgalit/.test(product.name) || product.name.includes('Lager')) return '';
      const index = typeof indexKey === 'function' ? indexKey() : '';
      const variant = $('brandVariant')?.value;
      return 'brand:Orgalit:' + index + (variant === 'care' ? ':care' : '');
    }
    return lensCatalog[Number(value)]?.[0] || '';
  }
  function resultFor(value, coating = '') {
    const key = keyFor(value), rule = ruleFor(key);
    const named = rule ? { ...rule, material: key + ' ' + (value.startsWith('b:') ? variantLabels[$('brandVariant')?.value] || '' : lensCatalog[Number(value)]?.[1] || '') } : null;
    const productCoating = value === $('lensType')?.value ? $('coating')?.value || '' : value.startsWith('b:') ? '' : Object.keys(lensCatalog[Number(value)]?.[2] || {})[0] || '';
    const results = eyes().map(rx => check(named, rx, coating || productCoating, value === $('lensType')?.value ? $('colorSurcharge')?.value || '0' : '0'));
    if (results.some(result => result.pending)) return { pending:true, text:'Stärken R/L eingeben', available:true };
    if (results.some(result => !result.verified)) return { unverified:true, text:'Lieferbereich nicht hinterlegt', available:true };
    const both = results[0].diameters.filter(d => results[1].diameters.includes(d));
    const reasons = [...new Set(results.flatMap((result, i) => result.reasons.map(reason => (i ? 'L: ' : 'R: ') + reason)))];
    return { available:!!both.length && !reasons.length, diameters:both, text:both.length && !reasons.length ? 'Lieferbar: ' + both.map(d => 'Ø ' + d).join(', ') : reasons.join('; ') || 'Kein gemeinsamer Durchmesser für R/L' };
  }
  function render() {
    const select = $('lensType');
    if (!select) return;
    const checked = $('onlyAvailableGlasses')?.checked !== false;
    [...select.options].forEach(option => {
      if (!option.value || option.value === 'manual') return;
      const result = resultFor(option.value);
      if (!option.dataset.availabilityBase) option.dataset.availabilityBase = option.textContent;
      option.textContent = option.dataset.availabilityBase + ' · ' + result.text;
      option.hidden = checked && !result.available && option.value !== select.value;
      option.disabled = checked && !result.available && option.value !== select.value;
    });
    const result = select.value && select.value !== 'manual' ? resultFor(select.value) : null;
    const note = $('glassAvailabilityResult');
    const orderedDiameter = number($('orderDiameter')?.value);
    const diameterInvalid = !!(result?.diameters?.length && Number.isFinite(orderedDiameter) && !result.diameters.includes(orderedDiameter));
    if (note) { note.textContent = (result?.text || 'Glas auswählen und Refraktionswerte eingeben.') + (diameterInvalid ? ' · Gewählter Bestelldurchmesser Ø ' + orderedDiameter + ' nicht lieferbar.' : ''); note.classList.toggle('warn', (!!result && !result.available) || diameterInvalid); }
    const key = keyFor(select.value), rule = ruleFor(key), material = key + ' ' + (select.value && !select.value.startsWith('b:') ? lensCatalog[Number(select.value)]?.[1] || '' : variantLabels[$('brandVariant')?.value] || '');
    const color = $('colorSurcharge');
    if (color) [...color.options].forEach(option => { if (option.value === '0') return; option.disabled = rule?.allow_color === false || (rule?.allow_color !== true && /uv 420|photo 400|colormatic|polalit|polarisierend|readers|bifo c28|mineral optolux 1\.[89]/i.test(material)); });
    const coating = $('coating');
    if (coating) [...coating.options].forEach(option => {
      const name = option.value;
      const blue = /lotus blue|blue gt\+/i.test(name);
      const rear = /hart rset|i-protection s back/i.test(name);
      option.disabled = (blue && (rule?.allow_blue === false || (rule?.allow_blue !== true && /photo 400|colormatic|polalit|polarisierend|my-kid colormatic/i.test(material)))) ||
        (rear && (rule?.allow_rear === false || (rule?.allow_rear !== true && ($('colorSurcharge')?.value === '0' && !/sonne uni|polarisierend|grundfarbe|tönung/i.test(material + ' ' + name) || /uv 420|photo 400|pd free 1\.67|my-kid colormatic/i.test(material))))) ||
        !!rule?.blockedCoatings?.includes(name);
    });
  }
  function init() {
    const product = $('product');
    const select = $('lensType');
    if (!product || !select) return;
    const control = document.createElement('label');
    control.className = 'check';
    control.innerHTML = '<input id="onlyAvailableGlasses" type="checkbox" checked><span>Nur lieferbare Gläser anzeigen</span>';
    select.closest('.field')?.after(control);
    const output = document.createElement('div'); output.id = 'glassAvailabilityResult'; output.className = 'backup-card';
    control.after(output);
    control.addEventListener('change', render);
    ['rSph','rCyl','rAdd','rPrism','lSph','lCyl','lAdd','lPrism','orderDiameter','brandVariant','coating','colorSurcharge'].forEach(id => $(id)?.addEventListener('change', render));
    select.addEventListener('change', render);
    const original = window.filterLensCatalog;
    if (typeof original === 'function') window.filterLensCatalog = function (...args) { const value = original.apply(this,args); render(); return value; };
    const originalSupplyStatus = window.supplyStatus;
    if (typeof originalSupplyStatus === 'function') window.supplyStatus = function (...args) {
      const status = originalSupplyStatus.apply(this, args);
      const selected = $('lensType')?.value;
      const result = selected && selected !== 'manual' ? resultFor(selected) : null;
      if (result && !result.pending && !result.unverified && !result.available) status.ok = false;
      const diameter = number($('orderDiameter')?.value);
      if (result?.diameters?.length && Number.isFinite(diameter) && !result.diameters.includes(diameter)) status.ok = false;
      return status;
    };
    const settings = $('settings');
    if (settings) {
      const section = document.createElement('div'); section.className = 'resultbox';
      section.innerHTML = '<h2>Glaskatalog · Lieferbereiche</h2><p>Herstellergrenzen prüfen und pro Glas anpassen. Nicht hinterlegte Produkte bleiben als „Lieferbereich nicht hinterlegt“ gekennzeichnet.</p><label>Glas<select id="glassRuleSelect"></select></label><label>Lieferbereich und Kombinationsregeln (JSON)<textarea id="glassRuleJson" rows="12" style="width:100%;font-family:monospace"></textarea></label><div class="actions"><button type="button" class="btn primary" id="glassRuleSave">Regel speichern</button><button type="button" class="btn secondary" id="glassRuleReset">Auf Startwert zurücksetzen</button></div><p id="glassRuleMessage" role="status"></p>';
      settings.append(section);
      const selector = $('glassRuleSelect');
      const keys = [...new Set([...lensCatalog.map(item => item[0]), ...Object.keys(seed).filter(key => key.startsWith('brand:'))])];
      keys.forEach(key => { const option = document.createElement('option'); option.value = key; option.textContent = key; selector.append(option); });
      const load = () => { $('glassRuleJson').value = JSON.stringify(ruleFor(selector.value) || { diameters:[], max_prism:0 }, null, 2); $('glassRuleMessage').textContent = ''; };
      selector.addEventListener('change', load);
      const markChanged = deleted => { const times = JSON.parse(localStorage.getItem(TIMES_KEY) || '{}'); times[selector.value] = { at: new Date().toISOString(), deleted }; localStorage.setItem(TIMES_KEY, JSON.stringify(times)); window.dispatchEvent(new Event('sehvia-glass-rules-changed')); };
      $('glassRuleSave').onclick = () => { try { const rule = validateRule(JSON.parse($('glassRuleJson').value)); overrides[selector.value] = rule; localStorage.setItem(KEY, JSON.stringify(overrides)); markChanged(false); $('glassRuleMessage').textContent = 'Gespeichert.'; render(); } catch (error) { $('glassRuleMessage').textContent = error.message; } };
      $('glassRuleReset').onclick = () => { delete overrides[selector.value]; localStorage.setItem(KEY, JSON.stringify(overrides)); markChanged(true); load(); render(); };
      load();
    }
    render();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once:true }); else init();
  window.SehViaGlassAvailability = { check, validateRule, ruleFor, resultFor, reload: () => { try { overrides = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { overrides = {}; } render(); } };
})();
