/* Optional business profile, accounting export and local appointments. */
(() => {
  'use strict';
  const PROFILE_KEY = 'sehviaBusinessProfileV1';
  const ACCOUNTING_KEY = 'sehviaAccountingModeV1';
  const CALENDAR_KEY = 'sehviaCalendarModeV1';
  const ICS_URL_KEY = 'sehviaCalendarIcsUrlV1';
  const ICS_EVENTS_KEY = 'sehviaCalendarIcsEventsV1';
  const LOCAL_EVENTS_KEY = 'sehviaLocalAppointmentsV1';
  const INVOICE_KEY = 'sehviaInvoiceSequenceV1';
  const CUSTOMER_KEY = 'sehviaCustomerSequenceV1';
  const P_KEY = 'sehviaPapierkramPSequenceV1';
  const $ = selector => document.querySelector(selector);
  const escape = value => String(value ?? '').replace(/[&<>"']/g, character => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[character]));
  const read = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key) || 'null') ?? fallback; } catch { return fallback; } };
  window.sehviaScaleLogo = file => new Promise((resolve, reject) => {
    if (!/^image\/(png|jpeg|webp)$/.test(file?.type) || file.size > 20000000) { reject(new Error('Bitte ein PNG-, JPEG- oder WebP-Bild bis 20 MB wählen.')); return; }
    const url = URL.createObjectURL(file), image = new Image();
    image.onload = () => { URL.revokeObjectURL(url); setTimeout(() => {
      try {
        let scale = Math.min(1, 800 / Math.max(image.naturalWidth, image.naturalHeight));
        const canvas = document.createElement('canvas'); let data='';
        for(let attempt=0;attempt<12;attempt++){
          canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));
          const context=canvas.getContext('2d');context.drawImage(image,0,0,canvas.width,canvas.height);
          data=canvas.toDataURL('image/webp',Math.max(0.55,0.82-attempt*0.04));
          if(!data.startsWith('data:image/webp')){context.globalCompositeOperation='destination-over';context.fillStyle='#fff';context.fillRect(0,0,canvas.width,canvas.height);data=canvas.toDataURL('image/jpeg',Math.max(0.55,0.82-attempt*0.04))}
          if((data.length-data.indexOf(',')-1)*0.75<=60000||Math.max(canvas.width,canvas.height)<=64)break;
          scale*=0.82;
        }
        resolve(data);
      } catch (error) { reject(error); }
    }, 50); };
    image.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Bild konnte nicht gelesen werden.')); };
    image.src = url;
  });
  const defaults = {name:'SehVia Leipzig',owner:'Jennifer Gruhne',street:'Papiermühlstraße 10A',postalCode:'04299',city:'Leipzig',phone:'0176 / 215 44 200',email:'kontakt@sehvia.com',website:'www.sehvia.com',taxId:'DE 2922 410 77',iban:'DE88 8607 0407 0069 8431 00',bic:'',invoiceFooter:'',logo:''};
  const profile = () => ({...defaults,...read(PROFILE_KEY,{})});
  const accountingMode = () => localStorage.getItem(ACCOUNTING_KEY) || (read('sehviaPapierkramLiveConfigV1',{}).token ? 'papierkram' : 'internal');
  const calendarMode = () => localStorage.getItem(CALENDAR_KEY) || (read('sehviaSimplyBookConfigV1',{}).user ? 'simplybook' : 'internal');
  const plain = value => String(value ?? '').trim();
  const contactLine = p => [p.phone,p.email,p.website].filter(Boolean).join(' · ');
  const businessLine = p => [p.street,[p.postalCode,p.city].filter(Boolean).join(' ')].filter(Boolean).join(' · ');

  function brandDocument(source) {
    if (!source || typeof DOMParser !== 'function') return source;
    const p = profile(), doc = new DOMParser().parseFromString(source,'text/html');
    const set = (selector, value) => doc.querySelectorAll(selector).forEach(node => { node.textContent = value; });
    set('.invoice-brand,.roll-brand,.pass-brand', p.name);
    set('.invoice-sender,.combined-invoice .sender', p.name+' | '+businessLine(p));
    set('.roll-business',businessLine(p)+'\n'+contactLine(p)+'\n'+(p.taxId ? 'USt-ID / Steuernummer: '+p.taxId : ''));
    set('.roll-footer',p.invoiceFooter || p.name);
    set('.roll-sign-label', 'Stempel / Unterschrift '+p.name);
    set('.gp-back-contact',[p.website,p.email,businessLine(p),p.phone].filter(Boolean).join('\n'));
    doc.querySelectorAll('.roll-business,.gp-back-contact').forEach(node => { node.innerHTML=escape(node.textContent).replace(/\n/g,'<br>'); });
    set('.gp-services b',p.name);
    set('.gp-action span',p.website);
    set('.pass-brand small',p.name);
    set('.phead b',p.name+' · Auftragsbestätigung');
    set('.combined-invoice header strong',p.name);
    const invoiceFoot = [...doc.querySelectorAll('.invoice-footer,.combined-invoice footer')];
    invoiceFoot.forEach(footer => { footer.innerHTML = '<div><b>Firma</b>'+escape(p.name)+'<br>'+escape(p.street)+'<br>'+escape([p.postalCode,p.city].filter(Boolean).join(' '))+'</div><div><b>Kontakt</b>'+escape(contactLine(p)).replace(/ · /g,'<br>')+'</div><div><b>Bank & Steuer</b>'+escape(p.owner)+(p.iban?'<br>IBAN: '+escape(p.iban):'')+(p.bic?'<br>BIC: '+escape(p.bic):'')+(p.taxId?'<br>USt-ID / Steuernummer: '+escape(p.taxId):'')+(p.invoiceFooter?'<br>'+escape(p.invoiceFooter):'')+'</div>'; });
    if (p.logo) {
      doc.querySelectorAll('.gp-brand img,.gp-back-logo img,.combined-invoice header img').forEach(img => { img.src = p.logo; img.alt = p.name; });
      doc.querySelectorAll('.invoice-top-logo,.invoice-footer-logo').forEach(node => { if (node.tagName === 'IMG') node.src = p.logo; else { node.style.backgroundImage = 'url("'+p.logo+'")'; node.style.backgroundSize='contain'; node.style.backgroundRepeat='no-repeat'; } });
      doc.querySelectorAll('.head .brand,.roll-head .roll-brand,.pass-head .pass-brand,.house-visit-print-sheet header b').forEach(node=>{const img=doc.createElement('img');img.src=p.logo;img.alt='';img.style.cssText='display:block;max-width:28mm;max-height:9mm;object-fit:contain;margin-bottom:1mm';node.prepend(img);});
      const style = doc.createElement('style'); style.textContent = '.invoice-top-logo{background-image:url("'+p.logo+'")!important;background-size:contain!important;background-repeat:no-repeat!important}.invoice-footer-logo{object-fit:contain}'; doc.head.append(style);
    } else if (p.name !== defaults.name) {
      doc.querySelectorAll('.gp-brand img,.gp-back-logo img,.combined-invoice header img,.invoice-footer-logo,.invoice-qr,.gp-action img,.roll-stamp,.roll-signature').forEach(node => node.remove());
      set('.gp-brand,.gp-back-logo',p.name);
      const style=doc.createElement('style'); style.textContent='.invoice-top-logo{background-image:none!important}';doc.head.append(style);
    }
    // Some older documents use plain text instead of dedicated branding nodes.
    if (p.website !== defaults.website || p.name !== defaults.name) doc.querySelectorAll('.invoice-qr,.gp-action img').forEach(node => node.remove());
    const replacements = [
      [/SehVia(?: Leipzig)? · Mobile Augenoptik/g,p.name],
      [/Papiermühlstraße 10A(?: · |, )04299 Leipzig/g,businessLine(p)],
      [/0176 \/ 215 44 200 · kontakt@sehvia.com/g,[p.phone,p.email].filter(Boolean).join(' · ')],
      [/0176\s*\/\s*215\s*44\s*200/g,p.phone],
      [/kontakt@sehvia\.com/g,p.email],
      [/www\.sehvia\.com/gi,p.website],
      [/SehVia(?: Leipzig)?/g,p.name],
      [/SEHVIA/g,p.name],
      [/Stempel \/ Unterschrift SehVia/g,'Stempel / Unterschrift '+p.name]
    ];
    const walker = doc.createTreeWalker(doc.body,4); let node;
    while ((node=walker.nextNode())) { if (node.parentElement?.closest('.invoice-recipient,.roll-customer,.gp-person,.pass-person')) continue; let value=node.nodeValue; for(const [pattern,replacement] of replacements)value=value.replace(pattern,replacement); node.nodeValue=value; }
    return '<!doctype html>'+doc.documentElement.outerHTML;
  }
  window.sehviaWhiteLabel = {profile,accountingMode,calendarMode,brandDocument};

  async function defaultLogo() {
    const saved=read(PROFILE_KEY,null); if (saved?.logo || saved?.logoRemoved) return;
    try { const response=await fetch('sehvia-logo-transparent.png'); if(!response.ok) return; const blob=await response.blob(),logo=await window.sehviaScaleLogo(blob),current=read(PROFILE_KEY,{});if(!current.logo&&!current.logoRemoved)localStorage.setItem(PROFILE_KEY,JSON.stringify({...current,logo})); } catch (_) {}
  }
  function branding() {
    const p=profile(),brand=$('.top .brand'),title=$('#dashboard .dashboard-hero h1');
    if(brand){brand.textContent='SehVia PRO';const appIcon=document.createElement('img');appIcon.src='icon-192.png';appIcon.alt='';appIcon.style.cssText='width:34px;height:34px;object-fit:contain;margin-right:8px;vertical-align:middle';brand.prepend(appIcon)}
    if(title)title.textContent='Guten Tag bei '+p.name;
    const printHead=$('.print-page .phead b'); if(printHead)printHead.textContent=p.name+' · Auftragsbestätigung';
    const old=$('#sehviaBusinessHeaderLogo'); if(old)old.remove();
    if(p.logo&&brand){const img=document.createElement('img');img.id='sehviaBusinessHeaderLogo';img.src=p.logo;img.alt='';img.style.cssText='max-width:58px;max-height:35px;object-fit:contain;margin-right:8px;vertical-align:middle';brand.prepend(img);}
  }
  function field(label,key,type='text') {return '<label class="field">'+label+'<input data-business="'+key+'" type="'+type+'" autocomplete="off"></label>';}
  function installProfile() {
    const pane=$('#uxSettingsBusiness'); if(!pane)return;
    const profilePane=document.createElement('section');profilePane.id='sehviaBusinessProfile';pane.prepend(profilePane);profilePane.innerHTML='<h2>Mein Betrieb & Branding</h2><div class="grid three">'+[
      ['Betriebsname','name'],['Inhaber / Augenoptikermeister','owner'],['Straße & Hausnummer','street'],['PLZ','postalCode'],['Ort','city'],['Telefon','phone'],['E-Mail','email'],['Website','website'],['Steuernummer / USt-ID','taxId'],['IBAN','iban'],['BIC','bic']
    ].map(([label,key])=>field(label,key,key==='email'?'email':'text')).join('')+'</div><label class="field">Rechnungs-Fußzeile<textarea data-business="invoiceFooter" rows="2"></textarea></label><div class="field"><label for="sehviaBusinessLogo">Firmenlogo (PNG, JPEG oder WebP)</label><input type="file" id="sehviaBusinessLogo" accept="image/png,image/jpeg,image/webp"><small>Das Logo wird lokal gespeichert und ist in der Vollsicherung enthalten.</small><img id="sehviaBusinessLogoPreview" alt="Firmenlogo" style="display:block;max-width:220px;max-height:90px;object-fit:contain;margin:8px 0"><button type="button" class="btn secondary" id="sehviaBusinessLogoRemove">Logo entfernen</button></div><div class="actions"><button type="button" class="btn primary" id="sehviaBusinessSave">Betriebsprofil speichern</button><span id="sehviaBusinessStatus" role="status"></span></div>';
    const fill=()=>{const p=profile();profilePane.querySelectorAll('[data-business]').forEach(input=>input.value=p[input.dataset.business]||'');$('#sehviaBusinessLogoPreview').src=p.logo||'';};fill();
    $('#sehviaBusinessLogo').onchange=async event=>{const file=event.target.files?.[0];if(!file)return;try{profilePane.dataset.pendingLogo=await window.sehviaScaleLogo(file);$('#sehviaBusinessLogoPreview').src=profilePane.dataset.pendingLogo;$('#sehviaBusinessStatus').textContent='Logo auf maximal 800 × 800 Pixel optimiert.';}catch(error){$('#sehviaBusinessStatus').textContent=error.message;event.target.value='';}};
    $('#sehviaBusinessLogoRemove').onclick=()=>{profilePane.dataset.pendingLogo='removed';$('#sehviaBusinessLogoPreview').removeAttribute('src');};
    $('#sehviaBusinessSave').onclick=()=>{const next={...profile()};profilePane.querySelectorAll('[data-business]').forEach(input=>next[input.dataset.business]=input.value.trim());if(!next.name||!next.street||!next.postalCode||!next.city){$('#sehviaBusinessStatus').textContent='Bitte Betriebsname und Anschrift ausfüllen.';return;}if(profilePane.dataset.pendingLogo){next.logo=profilePane.dataset.pendingLogo==='removed'?'':profilePane.dataset.pendingLogo;next.logoRemoved=profilePane.dataset.pendingLogo==='removed';delete profilePane.dataset.pendingLogo;}try{localStorage.setItem(PROFILE_KEY,JSON.stringify(next));branding();$('#sehviaBusinessStatus').textContent='Betriebsprofil gespeichert.';}catch(error){$('#sehviaBusinessStatus').textContent='Speichern fehlgeschlagen: '+error.message;}};
  }

  function installAccounting() {
    const pane=$('#uxSettingsBusiness');if(!pane)return;
    const mode=document.createElement('div');mode.className='field';mode.innerHTML='<label for="sehviaAccountingMode">Buchhaltungs-Provider</label><select id="sehviaAccountingMode"><option value="internal">Nur interne Rechnungen</option><option value="papierkram">Papierkram Live-API (API-Token)</option><option value="datev">DATEV Steuerberater-Export</option><option value="api">Universelle REST-API / Webhook</option><option value="file">Universeller Datei-Austausch (CSV / JSON)</option><option value="export">Bisheriger Steuerberater-CSV-Export</option></select><p class="small">Die vorhandene Papierkram-Konfiguration bleibt gespeichert. Beim Wechsel in einen anderen Modus erfolgen keine Papierkram-API-Aufrufe.</p><button type="button" class="btn secondary" id="sehviaInvoiceExport">Alle Rechnungen als CSV exportieren</button><span id="sehviaInvoiceExportStatus" role="status"></span>';
    pane.prepend(mode);const select=$('#sehviaAccountingMode');select.value=accountingMode();select.onchange=()=>{localStorage.setItem(ACCOUNTING_KEY,select.value);$('#sehviaInvoiceExport').hidden=select.value!=='export';};select.dispatchEvent(new Event('change'));
    $('#sehviaInvoiceExport').onclick=exportInvoices;
    const oldButton=[...pane.querySelectorAll('button')].find(button=>button.textContent==='Kunden- und Rechnungsnummern einstellen');if(oldButton)oldButton.hidden=true;
    pane.querySelectorAll('p').forEach(note=>{if(note.textContent.includes('K- und R-Nummern'))note.hidden=true;});
    const form=document.createElement('div');form.id='sehviaSequenceForm';form.className='grid three';form.innerHTML=field('Nächste Kundennummer (K-)','customerNext')+field('Nächste Rechnungsnummer (R-)','invoiceNext')+field('Nächste P-Nummer','pNext')+'<div class="actions"><button class="btn primary" type="button" id="sehviaSequenceSave">Nummernkreise speichern</button><span id="sehviaSequenceStatus" role="status"></span></div>';
    pane.append(form);const input=key=>form.querySelector('[data-business="'+key+'"]');
    const records=window.sehviaAllOrdersIncludingTrash?.()||[],numbers=(values,prefix,start)=>prefix+'-'+String(Math.max(start,...values.map(value=>Number(String(value||'').match(new RegExp('^'+prefix+'-(\\d+)$','i'))?.[1])||0))+1).padStart(5,'0');
    input('customerNext').value=localStorage.getItem(CUSTOMER_KEY)||numbers([...customers().map(item=>item.customerNo),...records.map(item=>item.data?.fields?.customerNo)],'K',200);
    input('invoiceNext').value=localStorage.getItem(INVOICE_KEY)||numbers(records.map(item=>item.data?.fields?.invoiceNo||item.invoiceIdentity?.invoiceNo),'R',0);
    input('pNext').value=localStorage.getItem(P_KEY)||window.sehviaPapierkramLive?.nextPNumber?.()||'P-00239';
    const oldP=$('#uxPNumberMessage');if(oldP){oldP.previousElementSibling?.remove();oldP.remove();}
    const pField=$('#papierkramPNext')?.closest('.field');if(pField)pField.hidden=true;
    $('#sehviaSequenceSave').onclick=()=>{const customer=input('customerNext').value.trim(),invoice=input('invoiceNext').value.trim(),p=input('pNext').value.trim();if(!/^(?:K-)?\d{1,9}$/i.test(customer)||!/^R-\d{1,9}$/i.test(invoice)||!/^P-\d{1,9}$/i.test(p)){ $('#sehviaSequenceStatus').textContent='Ungültiges Format. Beispiele: K-00201, R-00001, P-00239.';return;}const customerNumber=/^\d+$/.test(customer)?customer:'K-'+String(Number(customer.slice(2))).padStart(Math.max(5,customer.length-2),'0');const invoiceNumber='R-'+String(Number(invoice.slice(2))).padStart(Math.max(5,invoice.length-2),'0'),pNumber='P-'+String(Number(p.slice(2))).padStart(Math.max(5,p.length-2),'0');if([customerNumber,invoiceNumber,pNumber].some(value=>/-(?:0+)$/.test(value))){$('#sehviaSequenceStatus').textContent='Nummern müssen größer als 0 sein.';return;}localStorage.setItem(CUSTOMER_KEY,customerNumber);localStorage.setItem(INVOICE_KEY,invoiceNumber);localStorage.setItem(P_KEY,pNumber);if($('#papierkramPNext'))$('#papierkramPNext').value=pNumber;$('#sehviaSequenceStatus').textContent='Alle drei Nummernkreise gespeichert.';};
  }
  function exportInvoices() {
    const status=$('#sehviaInvoiceExportStatus'),orders=window.sehviaAllOrdersIncludingTrash?.()||[],rows=[],seen=new Set(),issues=[];
    for(const order of orders){
      if(order?.recycleBin||order?.trash)continue;
      const f=order?.data?.fields||{};let invoice;
      try{invoice=JSON.parse(f.invoiceJson||'null')||order.invoiceIdentity?.snapshot;}catch{}
      const no=plain(invoice?.invoiceNo||order?.invoiceIdentity?.invoiceNo||f.invoiceNo||f.papierkramInvoiceNo);
      if(!no)continue;
      if(seen.has(no))issues.push('doppelte Rechnungsnummer '+no);seen.add(no);
      const items=invoice?.items||[],line=item=>Number.isSafeInteger(item?.lineTotalCents)?item.lineTotalCents/100:(Number(item.quantity)||0)*(Number(item.unitPrice)||0);
      const gross=items.length?items.reduce((sum,item)=>sum+line(item),0):Number(f.totalPrice)||0;
      const net=items.length?items.reduce((sum,item)=>sum+line(item)/(1+(Number(item.vat)||0)/100),0):gross/1.19,tax=gross-net;
      const rates=[...new Set(items.map(item=>Number(item.vat)||0))];if(rates.some(rate=>rate!==19))issues.push('Steuersatz bei '+no+' prüfen');
      if(!items.length)issues.push('Rechnungssnapshot fehlt bei '+no);
      rows.push([no,invoice?.invoiceDate||f.invoiceDate||f.papierkramInvoiceDate||f.date||'',invoice?.serviceDate||f.date||'',invoice?.customerNo||f.customerNo||'',invoice?.customerName||[f.firstName,f.lastName].filter(Boolean).join(' '),gross.toFixed(2).replace('.',','),net.toFixed(2).replace('.',','),tax.toFixed(2).replace('.',','),rates.length?rates.join('/'):'19',items.length?'Rechnungssnapshot':'Auftragswert ohne Rechnungssnapshot']);
    }
    if(!rows.length){status.textContent='Keine Rechnungen mit Rechnungsnummer gefunden.';return;}
    const cell=value=>'"'+String(value??'').replace(/"/g,'""')+'"',header=['Rechnungsnummer','Rechnungsdatum','Leistungsdatum','Kundennummer','Kunde','Brutto EUR','Netto EUR','USt EUR','USt Prozent','Datenquelle'],csv='\uFEFF'+[header,...rows].map(row=>row.map(cell).join(';')).join('\r\n');
    const name='Rechnungen-Steuerberater-'+new Date().toISOString().slice(0,10)+'.csv';
    if(window.AndroidBridge?.saveTextWithCallback){const id='invoice-export-'+Date.now(),previous=window.sehviaNativeSaveTextResult;window.sehviaNativeSaveTextResult=(requestId,saved,message)=>{if(requestId!==id){previous?.(requestId,saved,message);return;}window.sehviaNativeSaveTextResult=previous;status.textContent=saved?rows.length+' Rechnungen exportiert'+(issues.length?' · '+issues.length+' Prüfhilfe(n).':''):message||'Export abgebrochen.';};window.AndroidBridge.saveTextWithCallback(id,name,'text/csv;charset=utf-8',csv);}else{const blob=new Blob([csv],{type:'text/csv;charset=utf-8'}),url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download=name;document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);status.textContent=rows.length+' Rechnungen exportiert'+(issues.length?' · '+issues.length+' Prüfhilfe(n).':'');}
  }
  function installGlassGuard() {
    const button=[...document.querySelectorAll('#uxSettingsGlass button')].find(node=>node.textContent.includes('Glasauswahl im Auftrag öffnen'));if(!button)return;
    button.addEventListener('click',event=>{const hasOrder=!!document.querySelector('#orderNo')?.value.trim()||!!document.querySelector('#repairOrderOverlay:not([hidden])');if(hasOrder)return;event.preventDefault();event.stopImmediatePropagation();alert('Bitte zuerst einen Brillen- oder Reparaturauftrag öffnen, um Gläser für einen Kunden auszuwählen.');},true);
  }

  const calendarEvents = () => read(LOCAL_EVENTS_KEY,[]);
  const icsEvents = () => read(ICS_EVENTS_KEY,[]);
  const customers = () => (window.sehviaStorageService?window.sehviaStorageService.getCustomersSync():read('sehviaCustomerMastersV1',[]));
  const customerName = id => {const c=customers().find(item=>String(item.id||item.customerNo)===String(id));return c?[c.firstName,c.lastName].filter(Boolean).join(' '):'';};
  const customerOptions = selected => '<option value="">Ohne Kundenzuordnung</option>'+customers().map(c=>'<option value="'+escape(c.id||c.customerNo)+'"'+(String(c.id||c.customerNo)===String(selected)?' selected':'')+'>'+escape([c.customerNo,[c.firstName,c.lastName].filter(Boolean).join(' ')].filter(Boolean).join(' · '))+'</option>').join('');
  function installCalendar() {
    const settings=$('#uxSettingsCalendar'),panel=$('#simplyBook');if(!settings||!panel)return;
    settings.innerHTML='<h2>Terminkalender</h2><label class="field">Kalender-Modus<select id="sehviaCalendarMode"><option value="internal">Nur interner App-Kalender</option><option value="simplybook">SimplyBook.me Live-Sync</option><option value="ics">Universal-Kalender-Import (.ics-Link)</option></select></label><p class="small">Der interne Kalender bleibt in jedem Modus nutzbar. SimplyBook-Zugangsdaten bleiben beim Wechsel gespeichert.</p><div id="sehviaIcsSettings"><label class="field">Öffentliche oder freigegebene HTTPS-ICS-URL<input id="sehviaIcsUrl" type="url" placeholder="https://…/calendar.ics" autocomplete="off"></label><button class="btn secondary" type="button" id="sehviaIcsRefresh">Kalender einlesen</button><span id="sehviaIcsStatus" role="status"></span></div>';
    $('#sehviaIcsUrl').value=localStorage.getItem(ICS_URL_KEY)||'';
    const local=document.createElement('section');local.id='sehviaLocalCalendar';local.innerHTML='<h2>Interner App-Kalender</h2><div class="grid three"><label class="field">Datum<input type="date" id="sehviaEventDate"></label><label class="field">Beginn<input type="time" id="sehviaEventTime" value="09:00"></label><label class="field">Ende<input type="time" id="sehviaEventEnd" value="10:00"></label><label class="field">Titel<input id="sehviaEventTitle" placeholder="z. B. Sehtest"></label><label class="field">Kunde<select id="sehviaEventCustomer"></select></label><label class="field">Ort<input id="sehviaEventPlace"></label></div><label class="field">Notiz<textarea id="sehviaEventNote" rows="2"></textarea></label><div class="actions"><button class="btn primary" id="sehviaEventSave" type="button">Termin speichern</button><button class="btn secondary" id="sehviaEventCancel" type="button" hidden>Bearbeiten abbrechen</button><span id="sehviaEventStatus" role="status"></span></div><h3>Termine</h3><div style="overflow:auto"><table class="measure-table"><thead><tr><th>Datum</th><th>Titel / Ort</th><th>Kunde</th><th>Aktionen</th></tr></thead><tbody id="sehviaLocalEventsBody"></tbody></table></div><div id="sehviaIcsList" hidden><h3>Importierte Kalendertermine</h3><div style="overflow:auto"><table class="measure-table"><thead><tr><th>Datum</th><th>Titel / Ort</th><th>Kunde zuordnen</th></tr></thead><tbody id="sehviaIcsEventsBody"></tbody></table></div></div>';
    panel.insertBefore(local,panel.children[1]||null);
    $('#sehviaEventDate').value=new Date().toISOString().slice(0,10);
    const original=[...panel.children].filter(node=>node!==local&&node.tagName!=='H1');
    const mode=$('#sehviaCalendarMode');mode.value=calendarMode();
    const updateMode=()=>{const value=mode.value;localStorage.setItem(CALENDAR_KEY,value);$('#sehviaIcsSettings').hidden=value!=='ics';$('#sehviaIcsList').hidden=value!=='ics';original.forEach(node=>node.hidden=value!=='simplybook');panel.querySelector('h1').textContent='Termine';renderCalendar();};
    mode.onchange=updateMode;updateMode();
    $('#sehviaIcsRefresh').onclick=refreshIcs;
    $('#sehviaEventSave').onclick=saveEvent;
    $('#sehviaEventCancel').onclick=resetEvent;
    renderCalendar();
  }
  function resetEvent(){const section=$('#sehviaLocalCalendar');delete section.dataset.editId;['sehviaEventTitle','sehviaEventPlace','sehviaEventNote'].forEach(id=>$('#'+id).value='');$('#sehviaEventDate').value=new Date().toISOString().slice(0,10);$('#sehviaEventTime').value='09:00';$('#sehviaEventEnd').value='10:00';$('#sehviaEventCustomer').value='';$('#sehviaEventCancel').hidden=true;}
  function saveEvent(){const date=$('#sehviaEventDate').value,start=$('#sehviaEventTime').value,end=$('#sehviaEventEnd').value,title=$('#sehviaEventTitle').value.trim(),status=$('#sehviaEventStatus');if(!date||!start||!end||!title||end<=start){status.textContent='Bitte Datum, Titel und gültige Uhrzeiten eingeben.';return;}const list=calendarEvents(),id=$('#sehviaLocalCalendar').dataset.editId||'local-'+Date.now()+'-'+Math.random().toString(36).slice(2,8),entry={id,date,start,end,title,customerId:$('#sehviaEventCustomer').value,place:$('#sehviaEventPlace').value.trim(),note:$('#sehviaEventNote').value.trim()};const index=list.findIndex(item=>item.id===id);if(index<0)list.push(entry);else list[index]=entry;localStorage.setItem(LOCAL_EVENTS_KEY,JSON.stringify(list));status.textContent='Termin gespeichert.';resetEvent();renderCalendar();}
  function renderCalendar(){if(!$('#sehviaLocalEventsBody'))return;$('#sehviaEventCustomer').innerHTML=customerOptions($('#sehviaEventCustomer').value);const today=new Date().toISOString().slice(0,10),list=calendarEvents().filter(item=>item.date>=today).sort((a,b)=>(a.date+a.start).localeCompare(b.date+b.start));$('#sehviaLocalEventsBody').innerHTML=list.length?list.map(item=>'<tr><td>'+escape(item.date)+'<br>'+escape(item.start)+'–'+escape(item.end)+'</td><td><b>'+escape(item.title)+'</b><br>'+escape(item.place||'')+'</td><td>'+escape(customerName(item.customerId)||'–')+'</td><td><button class="btn secondary" data-local-edit="'+escape(item.id)+'" type="button">Bearbeiten</button> <button class="btn secondary" data-local-delete="'+escape(item.id)+'" type="button">Löschen</button></td></tr>').join(''):'<tr><td colspan="4">Keine anstehenden internen Termine.</td></tr>';
    $('#sehviaLocalEventsBody').querySelectorAll('[data-local-edit]').forEach(button=>button.onclick=()=>{const item=calendarEvents().find(event=>event.id===button.dataset.localEdit);if(!item)return;$('#sehviaLocalCalendar').dataset.editId=item.id;for(const [id,key] of [['sehviaEventDate','date'],['sehviaEventTime','start'],['sehviaEventEnd','end'],['sehviaEventTitle','title'],['sehviaEventPlace','place'],['sehviaEventNote','note']])$('#'+id).value=item[key]||'';$('#sehviaEventCustomer').value=item.customerId||'';$('#sehviaEventCancel').hidden=false;$('#sehviaEventTitle').focus();});
    $('#sehviaLocalEventsBody').querySelectorAll('[data-local-delete]').forEach(button=>button.onclick=()=>{if(!confirm('Diesen internen Termin löschen?'))return;localStorage.setItem(LOCAL_EVENTS_KEY,JSON.stringify(calendarEvents().filter(item=>item.id!==button.dataset.localDelete)));renderCalendar();});
    const imported=icsEvents().filter(item=>item.date>=today).sort((a,b)=>(a.date+a.start).localeCompare(b.date+b.start));$('#sehviaIcsEventsBody').innerHTML=imported.length?imported.map(item=>'<tr><td>'+escape(item.date)+'<br>'+escape(item.start||'ganztägig')+'</td><td><b>'+escape(item.title)+'</b><br>'+escape(item.place||'')+'</td><td><select data-ics-customer="'+escape(item.id)+'">'+customerOptions(item.customerId)+'</select></td></tr>').join(''):'<tr><td colspan="3">Noch keine importierten Termine.</td></tr>';
    $('#sehviaIcsEventsBody').querySelectorAll('[data-ics-customer]').forEach(select=>select.onchange=()=>{const items=icsEvents(),item=items.find(event=>event.id===select.dataset.icsCustomer);if(item){item.customerId=select.value;localStorage.setItem(ICS_EVENTS_KEY,JSON.stringify(items));}});
  }
  const decodeIcs = value => value.replace(/\\n/gi,'\n').replace(/\\,/g,',').replace(/\\;/g,';').replace(/\\\\/g,'\\');
  function parseIcs(source) {
    if(!/BEGIN:VCALENDAR/i.test(source))throw new Error('Keine gültige iCalendar-Datei.');
    const lines=source.replace(/\r\n?/g,'\n').replace(/\n[ \t]/g,'').split('\n'),events=[];let raw=null;
    for(const line of lines){if(line==='BEGIN:VEVENT'){raw={};continue;}if(line==='END:VEVENT'){if(raw)events.push(raw);raw=null;continue;}if(!raw)continue;const colon=line.indexOf(':');if(colon<0)continue;const key=line.slice(0,colon).split(';')[0].toUpperCase();if(['UID','DTSTART','DTEND','SUMMARY','LOCATION','DESCRIPTION','RRULE','STATUS'].includes(key))raw[key]=line.slice(colon+1);}
    const dateValue=value=>{const match=String(value||'').match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2}))?/);return match?{date:match[1]+'-'+match[2]+'-'+match[3],time:match[4]?match[4]+':'+match[5]:'',utc:/Z$/.test(value)}:null;};
    const result=[];for(const rawEvent of events){if(rawEvent.STATUS==='CANCELLED')continue;const start=dateValue(rawEvent.DTSTART);if(!start)continue;const end=dateValue(rawEvent.DTEND),base={title:decodeIcs(rawEvent.SUMMARY||'Termin'),place:decodeIcs(rawEvent.LOCATION||''),note:decodeIcs(rawEvent.DESCRIPTION||''),start:start.time,end:end?.time||'',date:start.date};if(start.utc&&start.time){const date=new Date(rawEvent.DTSTART.replace(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?Z$/,'$1-$2-$3T$4:$5:$6Z'));if(!Number.isNaN(date.valueOf())){base.date=[date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');base.start=[date.getHours(),date.getMinutes()].map(n=>String(n).padStart(2,'0')).join(':');}}const uid=rawEvent.UID||rawEvent.SUMMARY+'-'+rawEvent.DTSTART;result.push({...base,id:uid+'|'+base.date});
      if(rawEvent.RRULE){const rule=Object.fromEntries(rawEvent.RRULE.split(';').map(part=>part.split('=',2))),frequency=rule.FREQ,limit=Math.min(400,Number(rule.COUNT)||400),until=dateValue(rule.UNTIL)?.date||new Date(Date.now()+366*86400000).toISOString().slice(0,10),step=Number(rule.INTERVAL)||1;if(['DAILY','WEEKLY'].includes(frequency)){for(let n=1;n<limit;n++){const date=new Date(base.date+'T12:00:00');date.setDate(date.getDate()+n*step*(frequency==='WEEKLY'?7:1));const next=date.toISOString().slice(0,10);if(next>until)break;result.push({...base,date:next,id:uid+'|'+next});}}}
    }
    return result;
  }
  function nativeIcs(url){return new Promise((resolve,reject)=>{const id='ics-'+Date.now(),timer=setTimeout(()=>{delete window.sehviaCalendarFetchResult;reject(new Error('Zeitüberschreitung beim Kalenderabruf.'));},25000);window.sehviaCalendarFetchResult=(requestId,status,body)=>{if(requestId!==id)return;clearTimeout(timer);delete window.sehviaCalendarFetchResult;status===200?resolve(body):reject(new Error(body||'Kalenderabruf fehlgeschlagen ('+status+').'));};window.AndroidBridge.fetchCalendarIcs(id,url);});}
  async function refreshIcs(){const status=$('#sehviaIcsStatus'),url=$('#sehviaIcsUrl').value.trim();if(!/^https:\/\/[^\s]+$/i.test(url)){status.textContent='Bitte eine HTTPS-ICS-URL eingeben.';return;}status.textContent='Kalender wird geladen …';try{const source=window.AndroidBridge?.fetchCalendarIcs?await nativeIcs(url):await (async()=>{const response=await fetch(url,{cache:'no-store'});if(!response.ok)throw new Error('HTTP '+response.status);return response.text();})(),existing=new Map(icsEvents().map(item=>[item.id,item.customerId])),events=parseIcs(source).map(item=>({...item,customerId:existing.get(item.id)||''}));localStorage.setItem(ICS_URL_KEY,url);localStorage.setItem(ICS_EVENTS_KEY,JSON.stringify(events));status.textContent=events.length+' Termine eingelesen.';renderCalendar();}catch(error){status.textContent='Import fehlgeschlagen: '+error.message;}}
  function installSettingsTabs() {
    const tabs=$('#settings .ux-tabs'),panes=$('#uxSettingsPanes');if(!tabs||!panes)return;
    const add=(id,label)=>{const button=document.createElement('button');button.type='button';button.className='btn secondary';button.textContent=label;button.dataset.uxSettings=id;button.setAttribute('role','tab');const pane=document.createElement('section');pane.id='uxSettings'+id[0].toUpperCase()+id.slice(1);pane.className='ux-settings-pane';pane.setAttribute('role','tabpanel');pane.hidden=true;tabs.append(button);panes.append(pane);button.onclick=()=>{tabs.querySelectorAll('[data-ux-settings]').forEach(tab=>tab.setAttribute('aria-selected',tab===button?'true':'false'));panes.querySelectorAll('.ux-settings-pane').forEach(item=>item.hidden=item!==pane);};};
    const calendar=document.createElement('section');calendar.id='uxSettingsCalendar';calendar.className='resultbox';$('#uxSettingsBusiness')?.append(calendar);
    const numbers=tabs.querySelector('[data-ux-settings="numbers"]');if(numbers)numbers.textContent='Buchhaltung & Nummernkreise';
  }
  function init(){
    installSettingsTabs();installProfile();installAccounting();installCalendar();installGlassGuard();branding();void defaultLogo().then(branding);
    if(typeof window.orderConfirmationPdfHtml==='function'){const original=window.orderConfirmationPdfHtml;window.orderConfirmationPdfHtml=function(...args){return brandDocument(original(...args));};}
    if(typeof window.sehviaBuildOrderAndInvoicePdf==='function'){const original=window.sehviaBuildOrderAndInvoicePdf;window.sehviaBuildOrderAndInvoicePdf=function(...args){const result=original(...args);return {...result,html:brandDocument(result.html)};};}
    if(typeof window.buildReceipts==='function'){const original=window.buildReceipts;window.buildReceipts=function(...args){const result=original(...args);const receipt=$('#pReceiptCustomer');if(receipt){const doc=new DOMParser().parseFromString(brandDocument('<html><body>'+receipt.innerHTML+'</body></html>'),'text/html');receipt.innerHTML=doc.body.innerHTML;}return result;};window.buildReceipts();}
    new (window.SehViaUiObserver||MutationObserver)(records=>records.forEach(record=>record.addedNodes.forEach(node=>{if(node.nodeType!==1||!node.matches?.('.house-visit-print-sheet'))return;const doc=new DOMParser().parseFromString(brandDocument('<html><body>'+node.innerHTML+'</body></html>'),'text/html'),p=profile();node.innerHTML=doc.body.innerHTML;if(p.logo){const target=node.querySelector('header b');if(target){const img=document.createElement('img');img.src=p.logo;img.alt='';img.style.cssText='display:block;max-width:28mm;max-height:9mm;object-fit:contain';target.prepend(img);}}if(p.name!==defaults.name)node.querySelectorAll('.hv-sign img').forEach(img=>img.remove());})),'.house-visit-print-sheet').observe(document.body,{childList:true});
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
})();
