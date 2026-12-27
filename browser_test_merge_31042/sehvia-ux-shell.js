/* Presentation-only A–Z workspace. Existing order, print and sync handlers stay in place. */
(() => {
  'use strict';
  const $ = selector => document.querySelector(selector);
  const areaFor = panel => ({ dashboard:'start', customerHistory:'customers', orders:'orders', finance:'finance', simplyBook:'appointments', settings:'settings', business:'business', inventory:'inventory' })[panel] || (['customer','needs','vision','screenTests','refraction','advice','product','contactLenses','finish'].includes(panel) ? 'orders' : 'start');
  const workflowPanels = ['customer','needs','vision','screenTests','refraction','product','contactLenses','finish'];
  const baseSteps = [
    { id:'customer', group:1, label:'Kundendaten' },
    { id:'needs', group:2, label:'Bedarf & Anamnese' },
    { id:'vision', group:2, label:'Sehtafel' },
    { id:'screenTests', group:2, label:'Zusatztests' },
    { id:'refraction', group:3, label:'Refraktion & Zentrierung' },
    { id:'product', group:4, label:'Beratung, Glas & Fassung' },
    { id:'finish', group:5, label:'Abschluss & Dokumente' }
  ];
  const stepsFor = () => {
    const type = document.body.dataset.orderWorkflow;
    if (type === 'contact') return [baseSteps[0], { id:'contactLenses', group:2, label:'Kontaktlinsen' }, { ...baseSteps[6], group:3, label:'Abschluss' }];
    if (type === 'repair' || type === 'house') return [baseSteps[0], { id:type === 'repair' ? 'repairOrderOverlay' : 'houseVisitOverlay', group:2, label:type === 'repair' ? 'Reparaturauftrag' : 'Hausbesuch' }];
    return baseSteps;
  };
  let orderTab = 'all', activeSettingsTab = 'business', lastPanel = '', adviceFromOrder = false, workflowDirty = false, workflowSnapshot = null;
  const mainViewStamps = new Map();
  const orderViewVersions = new WeakMap();
  let nextOrderViewVersion = 0;
  const mainViewStamp = panel => {
    const records = panel === 'orders' && typeof orderCache !== 'undefined' && Array.isArray(orderCache) ? orderCache : window.getOrders?.() || [];
    if (!orderViewVersions.has(records)) orderViewVersions.set(records, ++nextOrderViewVersion);
    const filters = panel === 'orders' ? [$('#orderSearch')?.value,$('#statusFilter')?.value,$('#orderSort')?.value,$('#openBalanceOnly')?.checked,orderTab] : [$('#businessCustomerSearch')?.value,new Date().toISOString().slice(0,10),window.sehviaStorageService?.getCustomersSync?.().length];
    return JSON.stringify([orderViewVersions.get(records),filters]);
  };
  window.sehviaMainViewNeedsRender = panel => !mainViewStamps.has(panel) || mainViewStamps.get(panel) !== mainViewStamp(panel);

  function navigate(panel, event, source) {
    if (source === 'main-navigation' && workflowDirty && workflowPanels.includes($('.panel.active')?.id)) {
      const actionId=window.sehviaActionForEvent?.(event,'main-navigation');
      showLeaveDialog(async choice=>{
        if (choice==='stay') return;
        if (choice==='save') {window.sehviaUxFlushDraft?.();if (document.body.dataset.orderWorkflow!=='contact') await window.persistDraftNow?.();}
        if (choice==='discard' && workflowSnapshot) {
          if (workflowSnapshot.kind==='glasses') {window.applyState?.(workflowSnapshot.data);await window.persistDraftNow?.();}
          if (workflowSnapshot.kind==='contact') {workflowSnapshot.data.forEach(([id,value,checked])=>{const input=document.getElementById(id);if (!input) return;input.value=value;if (input.type==='checkbox'||input.type==='radio') input.checked=checked});$('#contactLenses input[id]')?.dispatchEvent(new Event('change',{bubbles:true}));window.sehviaUxFlushDraft?.();}
        }
        workflowDirty=false;workflowSnapshot=null;
        await window.navigateTo?.(panel,{source:'main-navigation',trigger:'ux-workspace',userInitiated:true,eventType:event?.type||'click',actionId,preserveDraft:choice==='save'});
      });
      return false;
    }
    if (!workflowPanels.includes(panel) && panel!=='advice') {workflowDirty=false;workflowSnapshot=null;}
    return window.sehviaNavigateFromEvent?.(panel, event, { source, trigger:'ux-workspace' });
  }
  function showLeaveDialog(onChoice) {
    let overlay=$('#uxLeaveDialog');if (!overlay) {overlay=document.createElement('div');overlay.id='uxLeaveDialog';overlay.className='ux-leave-dialog';overlay.hidden=true;overlay.innerHTML='<div role="dialog" aria-modal="true" aria-labelledby="uxLeaveTitle"><h2 id="uxLeaveTitle">Ungespeicherte Änderungen im Auftrag</h2><p>Wie möchtest du fortfahren?</p><div class="actions"></div></div>';document.body.append(overlay)}
    const actions=overlay.querySelector('.actions');actions.replaceChildren();
    [['Zwischenstand speichern & wechseln','save'],['Verwerfen','discard'],['Bleiben','stay']].forEach(([label,value])=>actions.append(makeButton(label,()=>{overlay.hidden=true;void onChoice(value)},value==='save'?'btn primary':'btn secondary')));
    overlay.hidden=false;actions.lastElementChild?.focus();
  }
  function installLeaveGuard() {
    const mark=event=>{if (workflowPanels.includes(event.target?.closest('.panel')?.id)) workflowDirty=true};
    document.addEventListener('input',mark,true);document.addEventListener('change',mark,true);
  }
  function captureWorkflowSnapshot() {
    return document.body.dataset.orderWorkflow==='contact' ? {kind:'contact',data:[...document.querySelectorAll('#contactLenses input[id],#contactLenses select[id],#contactLenses textarea[id]')].map(input=>[input.id,input.value,input.checked])} : {kind:'glasses',data:typeof window.state==='function' ? JSON.parse(JSON.stringify(window.state())) : null};
  }
  function installSpecialProgress() {
    const watch=()=>[['repairOrderOverlay','repair','Reparaturauftrag'],['houseVisitOverlay','house','Hausbesuch']].forEach(([id,type,label])=>{
      const overlay=$('#'+id);if (!overlay || overlay.dataset.uxProgressObserved) return;overlay.dataset.uxProgressObserved='1';
      const update=()=>{if (!overlay.hidden) {let progress=overlay.querySelector('.ux-special-progress');if (!progress) {progress=document.createElement('div');progress.className='ux-steps ux-special-progress';progress.style.gridTemplateColumns='repeat(2,minmax(0,1fr))';overlay.querySelector('.order-start-dialog')?.prepend(progress)}progress.innerHTML='<span class="ux-step done">1. Kundendaten</span><span class="ux-step active" aria-current="step">2. '+label+'</span>';} else if ($('.panel.active')?.id==='customer' && document.body.dataset.orderWorkflow===type) {workflowDirty=false;workflowSnapshot=null;void window.sehviaBack?.({source:'special-return',trigger:'special-dialog-closed'});}};
      new (window.SehViaUiObserver||MutationObserver)(update).observe(overlay,{attributes:true,attributeFilter:['hidden']});update();
    });
    let watchTimer=0;new (window.SehViaUiObserver||MutationObserver)(()=>{clearTimeout(watchTimer);watchTimer=setTimeout(watch,250)},'#repairOrderOverlay,#houseVisitOverlay').observe(document.body,{childList:true});watch();
  }
  function makeButton(label, onClick, className = 'btn secondary') {
    const button = document.createElement('button'); button.type = 'button'; button.className = className; button.textContent = label; button.addEventListener('click', onClick); return button;
  }
  function style() {
    const sheet = document.createElement('style'); sheet.id = 'sehviaUxShellStyle';
    sheet.textContent = `
      .nav,body.dashboard-view .nav{display:grid!important;grid-template-columns:repeat(8,minmax(0,1fr));gap:6px;overflow:visible!important}
      .nav>.ux-legacy-nav{display:none!important}.nav>.ux-nav{min-width:0;white-space:normal;min-height:48px;padding:8px 5px;font-weight:700;touch-action:manipulation}.nav>.ux-nav.ux-touch-pressed{background:var(--orange);color:#fff}
      #dashboard .dashboard-body>.dashboard-grid{grid-template-columns:repeat(2,minmax(0,1fr))}
      .ux-start-actions,.ux-finance-cards{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;margin:16px 0}
      .ux-start-actions button,.ux-finance-cards button{min-height:72px;text-align:left}
      .ux-start-more{margin:14px 0}.ux-start-more>summary{cursor:pointer;font-weight:700;color:var(--green)}
      #workflowNavigator{display:none!important}.ux-workflow{position:sticky;bottom:0;z-index:90;background:#fff;border:1px solid #bed2cd;border-radius:14px;padding:10px;margin:12px 0;box-shadow:0 -5px 20px #1232}
      .ux-workflow[hidden]{display:none!important}.ux-steps{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:5px;margin-bottom:9px}.ux-step{border-radius:8px;background:#eef3f2;padding:7px 5px;text-align:center;font-size:.78rem;color:#52635f}.ux-step.active{background:var(--green);color:#fff;font-weight:800}.ux-step.done{background:#d9f2e9;color:var(--green)}
      .ux-step-controls{display:flex;align-items:center;justify-content:space-between;gap:8px}.ux-step-controls span{font-weight:700;color:var(--green)}
      .ux-status-badge{display:inline-block;border-radius:999px;padding:3px 9px;font-weight:800}.ux-tone-yellow{background:#fff1b8;color:#674c00}.ux-tone-blue{background:#dbeaff;color:#15446d}.ux-tone-green{background:#d7f4df;color:#175b34}.ux-tone-gray{background:#e8eaec;color:#4b545c}.ux-tone-red{background:#ffe0dd;color:#8d2922}
      .top{display:flex;flex-wrap:nowrap}.top small{display:none!important}.top .ux-quick-search{position:relative;flex:1 1 220px;min-width:0;max-width:none}.top .ux-quick-search input{width:100%;padding:9px 11px;border:1px solid #a8c5be;border-radius:9px}.ux-search-results{position:absolute;top:100%;left:0;right:0;z-index:120;max-height:55vh;overflow:auto;background:#fff;border:1px solid #a8c5be;border-radius:9px;box-shadow:0 10px 25px #1233}.ux-search-results[hidden]{display:none!important}.ux-search-results h3{font-size:.8rem;margin:8px 10px 3px;color:var(--green)}.ux-search-results button{display:block;width:100%;text-align:left;padding:9px 10px;border:0;background:#fff;color:#263b38}.ux-search-results button:hover,.ux-search-results button:focus{background:#eaf5f1}
      .ux-last-supply{margin:12px 0;padding:12px;border:1px solid #c6d9d4;border-radius:10px;background:#f5faf8}.ux-last-supply button{margin-left:10px}.ux-sync-indicator{flex:0 0 auto;font-size:.78rem;font-weight:700;white-space:nowrap}.ux-leave-dialog{position:fixed;inset:0;z-index:250;display:grid;place-items:center;background:#102d2980;padding:16px}.ux-leave-dialog[hidden]{display:none!important}.ux-leave-dialog>div{background:#fff;border-radius:14px;padding:20px;max-width:460px;width:100%}.ux-leave-dialog .actions{display:flex;flex-wrap:wrap;gap:8px}
      #finish>.actions{padding:16px;border:1px solid var(--line);border-radius:12px;background:#fff}
      #customer>.actions>.next,#needs>.actions>.next,#needs>.actions>.guarded-next,#vision>.actions>.next,#screenTests>.actions>.next,#refraction>.actions>.next,#product>.actions>.next,#contactLenses>.actions>.next,#finish>.actions>.next{display:none!important}
      body[data-order-workflow] #customer .customer-command [data-customer-action="back"],#advice>.actions>.next{display:none!important}
      .ux-tabs{display:flex;gap:6px;flex-wrap:wrap;margin:14px 0}.ux-tabs button{border:1px solid #b8d0ca;border-radius:9px;padding:9px 12px;background:#fff;color:var(--green);font-weight:700;cursor:pointer}.ux-tabs button[aria-selected="true"]{background:var(--green);color:#fff}
      @media(hover:none){.nav>.ux-nav:hover,.ux-tabs button:hover{transform:none}.nav>.ux-nav:active,.ux-tabs button:active,.btn:active{filter:brightness(.92)}}
      .ux-settings-pane[hidden]{display:none!important}.ux-settings-pane{padding:12px;border:1px solid var(--line);border-radius:12px;background:#fff}
      #sehviaLicenceKeyField[hidden],#sehviaSetupKeyField[hidden]{display:none!important}
      #orders .ux-orders-toolbar{margin-top:8px}#ordersBody tr[hidden]{display:none!important}
      #ordersBody td:last-child>details{display:inline-block;vertical-align:middle}#ordersBody td:last-child>details>summary{display:inline-block;list-style:none;cursor:pointer;border:1px solid #b7cec8;border-radius:8px;padding:8px;color:var(--green);font-weight:700}#ordersBody td:last-child>details>summary::-webkit-details-marker{display:none}
      #ordersBody td:last-child>details[open]{position:relative}#ordersBody td:last-child>details>.ux-document-actions{position:absolute;right:0;z-index:95;min-width:230px;max-width:85vw;display:grid;gap:6px;padding:10px;background:#fff;border:1px solid #b7cec8;border-radius:10px;box-shadow:0 8px 24px #1233}#ordersBody td:last-child>details>.ux-document-actions>button{width:100%;text-align:left}
      @media(max-width:760px){.nav,body.dashboard-view .nav{grid-template-columns:repeat(4,minmax(0,1fr))}.nav>.ux-nav{font-size:.82rem}#dashboard .dashboard-body>.dashboard-grid,.ux-start-actions,.ux-finance-cards{grid-template-columns:1fr}.ux-steps{gap:3px}.ux-step{font-size:.66rem;padding:6px 2px}.ux-step-controls span{display:none}.top{height:98px;min-height:98px;flex-wrap:wrap;align-content:center}.top .ux-quick-search{order:10;max-width:none;flex-basis:100%}.nav{top:98px}}
      @media print{.ux-workflow,.ux-tabs,.ux-start-more{display:none!important}}
    `;
    document.head.append(sheet);
  }
  function installNavigation() {
    const nav = $('.nav'); if (!nav) return;
    [...nav.children].forEach(button => button.classList.add('ux-legacy-nav'));
    const destinations = [
      ['start','⌂ Start','dashboard'], ['customers','👥 Kunden','customerHistory'], ['orders','📋 Aufträge','orders'],
      ['finance','💶 Rechnungen & Zahlungen','finance'], ['appointments','📅 Termine','simplyBook'], ['inventory','🕶 Lagerverwaltung','inventory'], ['business','📊 Auswertung & Betrieb','business'], ['settings','⚙ Einstellungen','settings']
    ];
    destinations.forEach(([area,label,panel]) => {
      let touchStart=null,lastTouch=0;
      const button = makeButton(label, event => {if(Date.now()-lastTouch<700)return;navigate(panel,event,'main-navigation')}, 'ux-nav');
      button.addEventListener('pointerdown',event=>{if(event.pointerType!=='touch'||!event.isPrimary)return;touchStart={x:event.clientX,y:event.clientY};button.classList.add('ux-touch-pressed')},{passive:true});
      button.addEventListener('pointerup',event=>{button.classList.remove('ux-touch-pressed');if(event.pointerType!=='touch'||!event.isPrimary||!touchStart)return;const moved=Math.hypot(event.clientX-touchStart.x,event.clientY-touchStart.y);touchStart=null;if(moved>12)return;lastTouch=Date.now();navigate(panel,event,'main-navigation')},{passive:true});
      button.addEventListener('pointercancel',()=>{touchStart=null;button.classList.remove('ux-touch-pressed')},{passive:true});
      button.dataset.uxArea = area; button.setAttribute('aria-label',label); nav.append(button);
    });
  }
  function renderWorkflow(panel) {
    const host = $('#uxWorkflow'), steps = stepsFor(), index = steps.findIndex(step => step.id === panel);
    if (!host) return;
    host.hidden = index < 0;
    if (index < 0) return;
    const current = steps[index], type = document.body.dataset.orderWorkflow, labels = type === 'contact' ? ['Kundendaten','Kontaktlinsen','Abschluss'] : type === 'repair' ? ['Kundendaten','Reparaturauftrag'] : type === 'house' ? ['Kundendaten','Hausbesuch'] : ['Kundendaten','Bedarf & Sehtests','Refraktion & Zentrierung','Beratung, Glas & Fassung','Abschluss & Dokumente'];
    host.querySelector('.ux-steps').style.gridTemplateColumns = `repeat(${labels.length},minmax(0,1fr))`;
    host.querySelector('.ux-steps').innerHTML = labels.map((label, i) => `<span class="ux-step${i+1===current.group?' active':i+1<current.group?' done':''}"${i+1===current.group?' aria-current="step"':''}>${i+1}. ${label}</span>`).join('');
    host.querySelector('.ux-step-current').textContent = current.label;
    const back = host.querySelector('.ux-back'), next = host.querySelector('.ux-next');
    back.disabled = index === 0; next.hidden = index === steps.length-1;
    if (index < steps.length-1) next.textContent = 'Weiter zu ' + steps[index+1].label + ' →';
  }
  function installWorkflow() {
    const main = $('main'); if (!main) return;
    const host = document.createElement('div'); host.id = 'uxWorkflow'; host.className = 'ux-workflow'; host.hidden = true;
    host.innerHTML = '<div class="ux-steps" aria-label="Auftragsfortschritt"></div><div class="ux-step-controls"><button type="button" class="btn secondary ux-back">← Zurück</button><span class="ux-step-current"></span><button type="button" class="btn primary ux-next">Weiter →</button></div>';
    main.append(host);
    host.addEventListener('click', event => {
      const button = event.target.closest('.ux-back,.ux-next'); if (!button) return;
      const panel = $('.panel.active')?.id, steps = stepsFor(), index = steps.findIndex(step => step.id === panel), delta = button.classList.contains('ux-back') ? -1 : 1, target = steps[index+delta]?.id;
      if (!target) return;
      if (panel === 'customer' && delta > 0 && !['glasses','contact'].includes(document.body.dataset.orderWorkflow)) {
        if (window.sehviaPendingNewCustomerWorkflow) { $('[data-customer-action="save"]')?.click(); return; }
        if (typeof window.validateCustomer === 'function' && !window.validateCustomer(true)) return;
      }
      if (panel === 'needs' && delta > 0 && typeof window.validateRedFlags === 'function' && !window.validateRedFlags(true)) return;
      if (panel === 'customer' && delta > 0 && ['repair','house'].includes(document.body.dataset.orderWorkflow)) { window.sehviaApplyWorkflow?.(document.body.dataset.orderWorkflow,{ navigationContext:{ actionId:window.sehviaActionForEvent?.(event,'order-stepper') } }); return; }
      navigate(target,event,'order-stepper');
    });
    const product = $('#product');
    if (product && !$('#uxAdviceOpen')) {
      const button = makeButton('Beratungscenter öffnen', event => navigate('advice',event,'optional-advice'));
      button.id = 'uxAdviceOpen'; product.querySelector('.actions')?.before(button);
    }
    const advice = $('#advice');
    if (advice && !$('#uxAdviceReturn')) {
      const button = makeButton('✓ Zurück zum Auftrag', event => navigate(adviceFromOrder ? 'product' : 'dashboard',event,'advice-return'), 'btn primary');
      button.id = 'uxAdviceReturn'; advice.querySelector('.actions')?.before(button);
    }
    const labels = { completeOrder:'Speichern und abschließen', createQuote:'Kostenvoranschlag (KVA) mailen', paymentPlanButton:'Ratenzahlung vereinbaren', createInvoice:'Rechnung' };
    Object.entries(labels).forEach(([id,label]) => { const button = $('#'+id); if (button) button.textContent = label; });
    const print = $('#print'); if (print) print.textContent = 'A5-Auftragsbestätigung drucken';
    const finishActions=$('#finish>.actions'); if (finishActions && !$('#uxFinishActionsHeading')) { const heading=document.createElement('h2'); heading.id='uxFinishActionsHeading'; heading.textContent='Z · Abschluss & Dokumente'; finishActions.before(heading); }
  }
  function installStart() {
    const dashboard = $('#dashboard'), grid = $('#dashboard .dashboard-grid'); if (!dashboard || !grid) return;
    dashboard.querySelector('.dashboard-title h2').textContent = 'A · Neuen Vorgang starten';
    const four = ['glasses','contact','repair','house'];
    four.forEach(type => { const tile = grid.querySelector('[data-dashboard-new="'+type+'"]'); if (tile) grid.append(tile); });
    const more = document.createElement('details'); more.className = 'ux-start-more'; more.innerHTML = '<summary>Weitere Arbeitsbereiche</summary><div class="dashboard-grid"></div>';
    grid.after(more);
    [...grid.children].filter(tile => !four.includes(tile.dataset.dashboardNew)).forEach(tile => more.querySelector('.dashboard-grid').append(tile));
    const daily = document.createElement('div'); daily.className='ux-start-actions';
    daily.append(makeButton('🕶 Lagerverwaltung öffnen',event=>navigate('inventory',event,'start-inventory'),'btn primary'),makeButton('📊 Auswertung & Betrieb öffnen',event=>navigate('business',event,'start-business'),'btn primary'));
    more.before(daily);
    const dataCenter=$('#dashboardDataCenter'); if (dataCenter) dataCenter.onclick=event => { selectSettings('backup'); navigate('settings',event,'start-data-center'); };
    const today = document.createElement('section'); today.className = 'resultbox'; today.id = 'uxToday'; today.innerHTML = '<h2>Heute prüfen</h2><div id="uxTodayList"></div>';
    more.before(today);
    const renderToday = () => {
      const all = typeof window.getOrders === 'function' ? window.getOrders() : [], now = new Date().toISOString().slice(0,10);
      const due = all.filter(order => { const f=order.data?.fields||{}, status=order.workflowStatus||f.workflowStatus||''; return order.status === 'draft' || (f.deliveryDate && f.deliveryDate <= now && !['Ausgeliefert','Bezahlt','Storniert'].includes(status)); }).slice(0,8);
      const list = $('#uxTodayList'); if (!list) return;
      list.textContent = '';
      if (!due.length) { list.textContent = 'Keine fälligen Entwürfe oder Auslieferungen.'; return; }
      due.forEach(order => { const f=order.data?.fields||{}, button=makeButton((f.orderNo||f.draftNo||'Auftrag')+' · '+[f.firstName,f.lastName].filter(Boolean).join(' ')+' · '+(order.status==='draft'?'Entwurf':'Fertigstellung '+f.deliveryDate),() => window.sehviaOpenOrderOverview?.(order.id));button.classList.add('ux-tone-'+statusTone(order.workflowStatus||f.workflowStatus||'Entwurf',order));list.append(button); });
    };
    window.sehviaUxRenderToday=renderToday; window.addEventListener('sehvia-storage-ready',renderToday); renderToday();
  }
  function installFinance() {
    const panel = document.createElement('section'); panel.id = 'finance'; panel.className = 'panel'; panel.hidden = true;
    panel.innerHTML = '<h1>Rechnungen & Zahlungen</h1><p>Rechnungen, Zahlungen und Raten an einem Ort.</p><div class="ux-finance-cards"></div>';
    $('main')?.append(panel);
    const cards = panel.querySelector('.ux-finance-cards'), cockpit = $('#openInvoiceCockpit');
    if (cockpit) { cockpit.textContent = 'Rechnungscockpit öffnen'; cards.append(cockpit); }
  }
  function installInventory() {
    const panel=document.createElement('section'); panel.id='inventory';panel.className='panel';panel.hidden=true;
    panel.innerHTML='<h1>Lagerverwaltung</h1><p>Fassungen, Gläser und Bestand.</p>';
    $('main')?.append(panel);
    const glass=document.createElement('section');glass.id='uxSettingsGlass';glass.className='ux-settings-pane';glass.innerHTML='<h2>Glaskatalog & Lieferbereiche</h2>';panel.append(glass);
  }
  function installSettings() {
    const panel = $('#settings'); if (!panel) return;
    panel.querySelector('h1').textContent = 'Einstellungen';
    const tabs = document.createElement('div'); tabs.className = 'ux-tabs'; tabs.setAttribute('role','tablist'); tabs.setAttribute('aria-label','Einstellungen');
    const names = [ ['business','Betrieb & Schnittstellen'],['employees','Mitarbeiter'],['backup','Sync & Datensicherung'] ];
    const panes = document.createElement('div'); panes.id = 'uxSettingsPanes';
    names.forEach(([id,label]) => {
      const button = makeButton(label,() => selectSettings(id)); button.dataset.uxSettings = id; button.setAttribute('role','tab'); tabs.append(button);
      const pane = document.createElement('section'); pane.className = 'ux-settings-pane'; pane.id = 'uxSettings'+id[0].toUpperCase()+id.slice(1); pane.setAttribute('role','tabpanel'); pane.hidden = true; panes.append(pane);
    });
    panel.querySelector('h1').after(tabs,panes);
    const business = $('#uxSettingsBusiness'), paper = business, backup = $('#uxSettingsBackup');
    const employees = $('#uxSettingsEmployees');
    employees.append(makeButton('Mitarbeiter verwalten',() => window.sehviaEmployees?.openManage(),'btn primary'));
    const employeeInfo = document.createElement('p'); employeeInfo.textContent = 'Name, Kürzel, Rolle und PIN verwalten. Deaktivierte Konten bleiben im Auftragsverlauf erhalten.'; employees.append(employeeInfo);
    const openNumbers=() => [...document.querySelectorAll('#customerHistory .toolbar button')].find(button => button.textContent.includes('Nummernkreise einstellen'))?.click();
    business.append(makeButton('Kunden- und Rechnungsnummern einstellen',openNumbers,'btn primary'));
    const numberInfo=document.createElement('p'); numberInfo.textContent='K- und R-Nummern im Nummernkreis-Dialog; die nächste P-Nummer lässt sich unten direkt speichern.'; business.append(numberInfo);
    const paperInfo=document.createElement('p'); paperInfo.textContent='Subdomain, API-Token, Zahlungsbedingung und Live-Abgleich.'; paper.append(paperInfo);
    const paperImport = $('#importPapierkram'); if (paperImport) paper.append(paperImport);
    const paperFile = $('#papierkramImportFile'); if (paperFile) paper.append(paperFile);
    const paperLink = makeButton('Nummernkreise öffnen',openNumbers); paper.append(paperLink);
    const backupNotice = [...panel.children].find(node => node.classList?.contains('notice')); if (backupNotice) backup.append(backupNotice);
    const backupStatus = $('#fullBackupStatus'); if (backupStatus) backup.append(backupStatus);
    const storageCard=document.createElement('div');storageCard.id='sehviaStorageUsage';storageCard.className='backup-card';storageCard.innerHTML='<strong>Speicherbelegung</strong><p id="sehviaStorageUsageText">Wird ermittelt …</p><progress id="sehviaStorageUsageBar" max="100" value="0" style="width:100%"></progress><div class="actions"><button type="button" class="btn secondary" id="sehviaStorageCleanup">Alte Zwischenstände aufräumen</button><span id="sehviaStorageCleanupStatus" role="status"></span></div>';backup.append(storageCard);
    const updateStorageUsage=async()=>{let localBytes=0;try{for(let i=0;i<localStorage.length;i++){const key=localStorage.key(i);localBytes+=2*(key.length+(localStorage.getItem(key)||'').length)}}catch{}const localMb=(localBytes/1048576).toLocaleString('de-DE',{maximumFractionDigits:2});try{const estimate=await navigator.storage?.estimate?.();if(estimate?.quota>0){const percent=Math.min(100,Math.round(100*(estimate.usage||0)/estimate.quota));$('#sehviaStorageUsageBar').value=percent;$('#sehviaStorageUsageText').textContent='App-Speicher: '+percent+' % genutzt · lokale Daten ca. '+localMb+' MB';return}}catch{}$('#sehviaStorageUsageBar').hidden=true;$('#sehviaStorageUsageText').textContent='Lokale Daten ca. '+localMb+' MB · Gerätequote nicht verfügbar';};
    $('#sehviaStorageCleanup').onclick=()=>{window.SehViaFrames?.flushPending?.();$('#sehviaStorageCleanupStatus').textContent='Keine alten automatischen Zwischenstände vorhanden; der geschützte Recovery-Snapshot bleibt erhalten.';void updateStorageUsage()};
    $('[data-ux-settings="backup"]')?.addEventListener('click',()=>void updateStorageUsage());
    const backupActions = $('#fullBackupCreate')?.closest('.actions'); if (backupActions) backup.append(backupActions);
    const oneDrive = $('#oneDriveSettings'); if (oneDrive) backup.append(oneDrive);
    const recoverySheetButton=makeButton('Notfall-Wiederherstellungsblatt drucken / als PDF speichern',() => window.sehviaPrintOneDriveRecoverySheet?.(),'btn secondary'); recoverySheetButton.id='oneDriveRecoverySettingsButton'; backup.append(recoverySheetButton);
    const dataHeading = $('#dataCenterHeading'); if (dataHeading) { const note=dataHeading.nextElementSibling; dataHeading.textContent = 'CSV-Exporte & Datenrettung'; backup.append(dataHeading); if (note?.classList.contains('notice')) backup.append(note); }
    const exportActions = document.createElement('div'); exportActions.className = 'actions'; backup.append(exportActions);
    ['exportOrdersCsv','exportCustomersCsv','exportCompleteJson','exportOrders','importOrders','importFile','deleteAllOrders'].forEach(id => { const node=$('#'+id); if (node) exportActions.append(node); });
    const glassRules = $('#glassRuleSelect')?.closest('.resultbox'); if (glassRules) $('#uxSettingsGlass')?.append(glassRules);
    $('#uxSettingsGlass')?.append(makeButton('Glasauswahl im Auftrag öffnen',event => navigate('product',event,'glass-settings')));
    const statistics = $('#openStatisticsCockpit'); if (statistics) $('#business')?.append(statistics);
    const calibration = $('#calibrateGlassesPassBatch'); if (calibration) business.append(calibration);
    selectSettings(activeSettingsTab);
    const movePNumber = () => { const field=$('#papierkramPNext')?.closest('.field'); if (!field || field.parentElement === business) return; business.append(field); const message=document.createElement('p'); message.id='uxPNumberMessage'; message.setAttribute('role','status'); business.append(makeButton('P-Nummer speichern',() => { const value=$('#papierkramPNext').value.trim(), key=window.sehviaPapierkramLive?.keys?.P_SEQUENCE_KEY; if (!/^P-\d+$/.test(value) || !key) { message.textContent='Bitte eine gültige P-Nummer wie P-00239 eingeben.'; return; } localStorage.setItem(key,value); message.textContent='Nächste P-Nummer gespeichert: '+value; },'btn primary'),message); };
    movePNumber(); let pNumberTimer=0;new (window.SehViaUiObserver||MutationObserver)(()=>{clearTimeout(pNumberTimer);pNumberTimer=setTimeout(movePNumber,250)}).observe(paper,{childList:true});
  }
  function selectSettings(id) {
    activeSettingsTab = id;
    document.querySelectorAll('[data-ux-settings]').forEach(button => button.setAttribute('aria-selected',button.dataset.uxSettings===id?'true':'false'));
    document.querySelectorAll('#uxSettingsPanes > .ux-settings-pane').forEach(pane => { pane.hidden = pane.id !== 'uxSettings'+id[0].toUpperCase()+id.slice(1); });
  }
  function installOrders() {
    const panel = $('#orders'); if (!panel) return;
    panel.querySelector('h1').textContent = 'Aufträge';
    const backup=$('#uxSettingsBackup');
    if (backup) { const notice=panel.querySelector(':scope > .notice'), status=$('#backupStatusCard'), actions=panel.querySelector(':scope > .actions'), target=backup.querySelector('.actions:last-child'); if (notice) backup.append(notice); if (status) backup.append(status); if (actions && target) { [...actions.children].forEach(node=>target.append(node)); actions.hidden=true; } }
    const tabs = document.createElement('div'); tabs.className = 'ux-tabs'; tabs.setAttribute('role','tablist'); tabs.setAttribute('aria-label','Auftragsstatus');
    [['all','Alle'],['open','Offen / Entwurf'],['ordered','Bestellt'],['production','Fertigung'],['done','Abgeschlossen'],['trash','Papierkorb']].forEach(([id,label]) => tabs.append(makeButton(label,event => {
      if (id==='trash') { $('#orderRecycleBinButton')?.click(); return; }
      orderTab=id; tabs.querySelectorAll('button').forEach(button => button.setAttribute('aria-selected',button.dataset.uxOrderTab===id?'true':'false'));
      const previousRow=$('#ordersBody tr');
      const filter=$('#statusFilter'), balance=$('#openBalanceOnly'); if (filter) { filter.value=''; filter.dispatchEvent(new Event('change',{bubbles:true})); } if (balance) balance.checked=false;
      if (previousRow && !previousRow.isConnected) return;
      if (typeof window.renderOrders==='function') window.renderOrders(); else applyOrderTab();
    })));
    [...tabs.children].forEach((button,i) => { button.dataset.uxOrderTab=['all','open','ordered','production','done','trash'][i]; button.setAttribute('role','tab'); });
    panel.querySelector('h1').after(tabs); tabs.firstElementChild.setAttribute('aria-selected','true');
    const batch = $('#printGlassesPassBatch'); if (batch) { batch.textContent = 'Brillenpässe gesammelt drucken'; tabs.after(batch); }
    const toolbar=panel.querySelector('.toolbar'); if (toolbar) { toolbar.classList.add('ux-orders-toolbar'); const advanced=document.createElement('details'); advanced.className='ux-start-more'; advanced.innerHTML='<summary>Weitere Filter und Sortierung</summary><div class="toolbar"></div>'; toolbar.after(advanced); ['statusFilter','orderSort','openBalanceOnly'].forEach(id=>{const control=$('#'+id); if (control) advanced.querySelector('.toolbar').append(control.closest('.field,.check')||control); }); }
    const table = $('#ordersBody'); if (table) {let pending=0;new (window.SehViaUiObserver||MutationObserver)(() => {clearTimeout(pending);mainViewStamps.set('orders',mainViewStamp('orders'));pending=setTimeout(()=>{pending=0;decorateOrderRows();applyOrderTab()},250)}).observe(table,{childList:true});}
    decorateOrderRows(); applyOrderTab();
  }
  function applyOrderTab() {
    const records = new Map((typeof window.getOrders==='function'?window.getOrders():[]).map(order => [String(order.id),order]));
    let visible = 0;
    $('#ordersBody')?.querySelectorAll('tr').forEach(row => {
      const id=row.querySelector('[data-open]')?.dataset.open, order=records.get(String(id)), raw=order?.workflowStatus||order?.data?.fields?.workflowStatus||'', status=normalizedStatus(raw), draft=order?.status==='draft'||['Entwurf','Kostenvoranschlag'].includes(status);
      row.hidden = orderTab==='open' ? !(draft||status==='Auftragsbestätigung') : orderTab==='ordered' ? !['Bestellt','Fertigung','Abholbereit','Versand'].includes(status) : orderTab==='production' ? status!=='Fertigung' : orderTab==='done' ? !['Ausgeliefert','Bezahlt','Storniert'].includes(status) : false;
      if (!row.hidden) visible++;
      const badge=row.querySelector('td:first-child strong'); if (badge) badge.className='ux-status-badge ux-tone-'+statusTone(raw,order);
      const numberCell=row.children[2], events=order?.employeeActivity, last=Array.isArray(events)?events[events.length-1]:null;
      let marker=numberCell?.querySelector('.ux-employee-activity');
      if (status==='Fertigung' && last && numberCell) {
        if (!marker) { marker=document.createElement('small'); marker.className='ux-employee-activity'; marker.style.display='block'; numberCell.append(marker); }
        const label=last.employeeName+' ('+last.employeeInitials+') · '+new Date(last.timestamp).toLocaleString('de-DE');
        if (marker.textContent!==label) marker.textContent=label;
      } else if (marker) marker.remove();
    });
    const empty=$('#ordersEmpty'); if (empty) { empty.dataset.uxOriginal ||= empty.textContent; empty.hidden=visible>0; empty.textContent=orderTab==='all' ? empty.dataset.uxOriginal : 'Keine Aufträge im Status „'+({open:'Offen / Entwurf',ordered:'Bestellt',production:'Fertigung',done:'Abgeschlossen'}[orderTab]||orderTab)+'“.'; }
  }
  function normalizedStatus(value) { try { return window.SehViaDomain?.normalizeWorkflowStatus(value) || value; } catch { return value; } }
  function statusTone(value,order) {
    const raw=String(value||'').toLocaleLowerCase('de'), status=normalizedStatus(value);
    if (order?.syncPending || order?.oneDriveMergeConflict?.requiresReview || /überfällig|sync ausstehend/.test(raw) || Number(order?.data?.fields?.balance)>0 && ['Ausgeliefert','Bezahlt'].includes(status)) return 'red';
    if (['Entwurf','Kostenvoranschlag','Auftragsbestätigung'].includes(status) || /beratung|klärung/.test(raw)) return 'yellow';
    if (/eingetroffen|termin vereinbart/.test(raw) || status==='Abholbereit') return 'green';
    if (['Bestellt','Fertigung','Versand'].includes(status)) return 'blue';
    if (['Ausgeliefert','Bezahlt','Storniert'].includes(status)) return 'gray';
    return 'yellow';
  }
  function decorateOrderRows() {
    const records=new Map((window.getOrders?.()||[]).map(order=>[String(order.id),order]));
    $('#ordersBody')?.querySelectorAll('tr').forEach(row => {
      const cell=row.lastElementChild, open=cell?.querySelector('[data-open]'), del=cell?.querySelector('[data-delete]'); if (!cell||!open) return;
      if (open.textContent!=='Öffnen') open.textContent='Öffnen'; if (del && del.textContent!=='Löschen') del.textContent='Löschen';
      let details=cell.querySelector(':scope > details.ux-documents');
      if (!details) { details=document.createElement('details'); details.className='ux-documents'; details.innerHTML='<summary>Dokumente & Druck</summary><div class="ux-document-actions"></div>'; open.after(details); }
      const actions=details.querySelector('.ux-document-actions');
      [...cell.children].filter(node => node !== open && node !== del && node !== details && node.tagName==='BUTTON').forEach(button => actions.append(button));
      const id=open.dataset.open, order=records.get(String(id)), f=order?.data?.fields||{};
      if (!actions.querySelector('[data-ux-overview]')) { const button=makeButton('Auftragsdetails ansehen',() => window.sehviaOpenOrderOverview?.(id)); button.dataset.uxOverview='1'; actions.prepend(button); }
      const retry=actions.querySelector('[data-ux-papierkram-resend]'), allowed=!!window.sehviaPapierkramLive?.canResendDeletedDraft?.(order);
      if (retry && !allowed) retry.remove();
      if (allowed && !retry) { const button=makeButton('Erneut als Entwurf an Papierkram senden',async () => { try { const result=await window.sehviaPapierkramLive.resendDeletedDraft(id); if (result.state!=='cancelled') alert(result.state==='draft'?'Neuer Papierkram-Entwurf angelegt.':result.message||'Übertragung nicht abgeschlossen.'); } catch(error) { alert(error?.message||String(error)); } }); button.dataset.uxPapierkramResend='1'; actions.append(button); }
      const send=actions.querySelector('[data-ux-papierkram-send]'), canSend=!!window.sehviaPapierkramLive?.canSendDraft?.(order);
      if (send && !canSend) send.remove();
      if (canSend && !send) { const button=makeButton('Als Entwurf an Papierkram senden',async () => { button.disabled=true; try { await window.sehviaPapierkramLive.sendDraft(id); } finally { button.disabled=false; } }); button.dataset.uxPapierkramSend='1'; actions.append(button); }
    });
  }
  function installQuickSearch() {
    const header=$('.top'); if (!header || $('#uxQuickSearch')) return;
    const host=document.createElement('div'); host.id='uxQuickSearch'; host.className='ux-quick-search';
    const input=document.createElement('input'); input.type='search'; input.placeholder='Kunde, Auftrag oder Termin suchen'; input.setAttribute('aria-label','Globale Schnellsuche'); input.setAttribute('autocomplete','off');
    const results=document.createElement('div'); results.className='ux-search-results'; results.hidden=true;
    host.append(input,results); header.querySelector('#autosaveStatus')?.before(host);
    const norm=value=>String(value||'').toLocaleLowerCase('de').normalize('NFD').replace(/[\u0300-\u036f]/g,'');
    const row=(label,action)=>{const button=makeButton(label,event=>{results.hidden=true;input.value='';action(event);}); results.append(button);};
    const group=(label,items,format,open)=>{if (!items.length) return; const heading=document.createElement('h3');heading.textContent=label;results.append(heading);items.slice(0,6).forEach(item=>row(format(item),event=>open(item,event)));};
    const firstMatches=(items,matches)=>{
      const hits=[];
      for(const item of items){
        if(matches(item))hits.push(item);
        if(hits.length===6)break;
      }
      return hits;
    };
    const render=()=>{
      const query=norm(input.value.trim()); results.textContent=''; if (query.length<2) { results.hidden=true; return; }
      const sources=window.sehviaUxSearchSources, customers=firstMatches(sources?.customers?.()||[],item=>norm([item.firstName,item.lastName,item.customerNo].join(' ')).includes(query));
      const orders=firstMatches(window.getOrders?.()||[],item=>{const f=item.data?.fields||{};return norm([f.firstName,f.lastName,f.orderNo,f.draftNo,f.quoteNo].join(' ')).includes(query)});
      const appointments=firstMatches(sources?.appointments?.()||[],item=>norm([item.client,item.id,item.phone,item.email].join(' ')).includes(query));
      group('Kunden',customers,item=>[item.customerNo,[item.firstName,item.lastName].filter(Boolean).join(' ')].filter(Boolean).join(' · '),(item,event)=>sources.openCustomer(item,event));
      group('Aufträge',orders,item=>{const f=item.data?.fields||{};return [f.orderNo||f.draftNo||f.quoteNo,[f.firstName,f.lastName].filter(Boolean).join(' ')].filter(Boolean).join(' · ')},item=>sources?.openOrder(item.id));
      group('Termine',appointments,item=>[item.start?.date,item.start?.time,item.client].filter(Boolean).join(' · '),item=>sources.openAppointment(item.id));
      if (!results.children.length) {const message=document.createElement('p');message.textContent='Keine Treffer.';results.append(message)}
      results.hidden=false;
    };
    let quickSearchTimer=0;input.addEventListener('input',()=>{clearTimeout(quickSearchTimer);quickSearchTimer=setTimeout(render,200)}); input.addEventListener('focus',render);
    input.addEventListener('keydown',event=>{if (event.key==='Escape') results.hidden=true; if (event.key==='Enter' && !results.hidden) results.querySelector('button')?.click()});
    document.addEventListener('click',event=>{if (!host.contains(event.target)) results.hidden=true});
  }
  function renderLastSupply() {
    const product=$('#product'), type=$('#glassesType'); if (!product || !type) return;
    if (!type.value) { const addition=['rAdd','lAdd'].some(id=>Number(String($('#'+id)?.value||'').replace(',','.'))>0); type.value=addition?'Gleitsichtbrille':'Fernbrille'; type.dispatchEvent(new Event('change',{bubbles:true})); }
    let card=$('#uxLastSupply'); if (!card) {card=document.createElement('div');card.id='uxLastSupply';card.className='ux-last-supply';product.querySelector('h1')?.after(card)}
    const customerNo=$('#customerNo')?.value?.trim(), masterId=$('#customerMasterId')?.value?.trim(), currentNo=$('#orderNo')?.value?.trim();
    const previous=(window.getOrders?.()||[]).filter(order=>{const f=order.data?.fields||{};return order.status==='completed' && (customerNo && f.customerNo===customerNo || masterId && f.customerMasterId===masterId) && f.orderNo!==currentNo && !['Kontaktlinsen','Reparatur','Hausbesuch'].includes(f.orderType) && !!(f.lensType||f.manualLensName)}).sort((a,b)=>String(b.data?.fields?.date||b.createdAt||'').localeCompare(String(a.data?.fields?.date||a.createdAt||'')))[0];
    if (!previous) {card.hidden=true;return} card.hidden=false;
    const f=previous.data.fields, label=document.createElement('span');label.textContent='Letzte Versorgung: '+[f.manualLensName||f.lensType,f.manualCoating||f.coating].filter(Boolean).join(' · ')+' vom '+(f.date||String(previous.createdAt||'').slice(0,10)||'unbekannt');
    const copy=makeButton('Mit 1 Klick übernehmen',()=>{
      const select=(id,value)=>{const input=$('#'+id);if (!input || !value) return true;if (input.tagName==='SELECT' && ![...input.options].some(option=>option.value===String(value))) return false;input.value=value;input.dispatchEvent(new Event('change',{bubbles:true}));return true};
      select('glassesType',f.glassesType); select('lensLine',f.lensLine); select('lensIndexFilter',f.lensIndexFilter);
      if (!select('lensType',f.lensType)) {alert('Das frühere Glasprodukt ist im aktuellen Katalog nicht verfügbar. Bitte die Glasauswahl prüfen.');return}
      ['brandVariant','coating','progressionLength','manualLensName','manualMaterial','manualCoating'].forEach(id=>select(id,f[id]));
    }); card.replaceChildren(label,copy);
  }
  let syncIndicatorFrame=0;
  function scheduleSyncIndicator(){
    if(!syncIndicatorFrame)syncIndicatorFrame=requestAnimationFrame(()=>{syncIndicatorFrame=0;updateSyncIndicator()});
  }
  function updateSyncIndicator() {
    const host=$('#uxSyncIndicator'); if (!host) return;
    const state=window.sehviaUxSyncState?.()||{}, licensed=!!localStorage.getItem('sehviaLicenseCodeV1');
    if (!navigator.onLine) {host.textContent='🟡 Offline – wird später übertragen';host.title='Keine Internetverbindung';return}
    if (state.authRequired) {host.textContent='🔴 Anmeldung erforderlich';host.title='Microsoft-Anmeldung muss erneuert werden';return}
    if (state.conflicts || state.error || state.retryPending || $('#oneDriveStatus')?.classList.contains('error')) {host.textContent='🟡 Sync prüfen';host.title='OneDrive-Konflikt oder Synchronisierungsfehler prüfen';return}
    if (state.oneDriveBusy) {host.textContent='🟡 Synchronisiere …';host.title='OneDrive-Abgleich läuft';return}
    if (state.oneDriveReady && licensed && state.lastSyncAt) {host.textContent='🟢 Synchronisiert';host.title='Zuletzt synchronisiert: '+new Date(state.lastSyncAt).toLocaleString('de-DE');return}
    host.textContent='🟡 Sync einrichten';host.title='OneDrive oder Lizenz ist noch nicht vollständig eingerichtet';
  }
  function paintCustomerStatuses() {
    const rows=[...document.querySelectorAll('#customerOrdersBody tr,#customerHistoryList .history-table tbody tr')];
    if(!rows.length)return;
    const records=window.getOrders?.()||[];
    const ordersById=new Map(records.map(order=>[String(order.id),order]));
    let position=0;
    const paintNext=()=>{
    const end=Math.min(position+30,rows.length);
    for(;position<end;position++){
      const row=rows[position];
      if(row.closest('#customerHistoryList')){
        const id=row.querySelector('[data-history-open]')?.dataset.historyOpen,order=ordersById.get(String(id)),cell=row.querySelector('td:nth-child(4)');if(!order||!cell)continue;
        let badge=cell.querySelector('.ux-status-badge');if(!badge){badge=document.createElement('span');badge.textContent=cell.textContent;cell.replaceChildren(badge)}
        badge.className='ux-status-badge ux-tone-'+statusTone(order.workflowStatus||order.data?.fields?.workflowStatus,order);
        continue;
      }
      const id=row.querySelector('[data-customer-order-open],[data-unified-view],[data-history-open]')?.dataset.customerOrderOpen||row.querySelector('[data-unified-view]')?.dataset.unifiedView||row.querySelector('[data-history-open]')?.dataset.historyOpen;
      const order=ordersById.get(String(id)), cell=row.querySelector('td:nth-child(4)'); if (!cell || !order) continue;
      let badge=cell.querySelector('.ux-status-badge');if (!badge) {badge=document.createElement('span');badge.className='ux-status-badge';badge.textContent=cell.textContent;cell.replaceChildren(badge)}
      badge.className='ux-status-badge ux-tone-'+statusTone(order.workflowStatus||order.data?.fields?.workflowStatus,order);
    }
    if(position<rows.length)requestAnimationFrame(paintNext);
    };
    requestAnimationFrame(paintNext);
  }
  function installSyncIndicator() {
    const header=$('.top'); if (!header || $('#uxSyncIndicator')) return;const indicator=document.createElement('span');indicator.id='uxSyncIndicator';indicator.className='ux-sync-indicator';header.querySelector('#autosaveStatus')?.before(indicator);
    window.addEventListener('online',scheduleSyncIndicator);window.addEventListener('offline',scheduleSyncIndicator);window.addEventListener('sehvia-storage-ready',scheduleSyncIndicator);window.addEventListener('sehvia-licence-activated',scheduleSyncIndicator);window.addEventListener('sehvia-onedrive-status',scheduleSyncIndicator);(window.sehviaUiInterval||setInterval)(scheduleSyncIndicator,10000);updateSyncIndicator();
  }
  let panelSyncToken=0;
  let statusPaintTimer=0;const scheduleStatusPaint=()=>{clearTimeout(statusPaintTimer);statusPaintTimer=setTimeout(()=>{statusPaintTimer=0;paintCustomerStatuses()},250)};
  function sync(panel = $('.panel.active')?.id || 'dashboard') {
    if (!panel) return;
    if (workflowPanels.includes(panel) && !workflowSnapshot) workflowSnapshot=captureWorkflowSnapshot();
    if (panel === 'advice') { adviceFromOrder = lastPanel === 'product'; const button = $('#uxAdviceReturn'); if (button) button.textContent = adviceFromOrder ? '✓ Zurück zum Auftrag' : '← Zurück zur Übersicht'; }
    lastPanel = panel;
    const area=areaFor(panel);
    document.querySelectorAll('.ux-nav').forEach(button => { const active=button.dataset.uxArea===area; button.classList.toggle('active',active); button.setAttribute('aria-current',active?'page':'false'); });
    renderWorkflow(panel);
    if (panel==='product') renderLastSupply();
    const token=++panelSyncToken;
    requestAnimationFrame(()=>requestAnimationFrame(()=>setTimeout(()=>{
      if(token!==panelSyncToken||$('.panel.active')?.id!==panel)return;
      if(panel==='customerHistory'||panel==='customer')scheduleStatusPaint();
      scheduleSyncIndicator();
      if(panel==='dashboard')window.sehviaUxRenderToday?.();
    },0)));
  }
  function init() {
    if ($('#sehviaUxShellStyle')) return;
    style(); installNavigation(); installFinance(); installInventory(); installSettings(); installOrders(); installStart(); installWorkflow(); installQuickSearch(); installSyncIndicator(); installLeaveGuard(); installSpecialProgress();
    const main=$('main'); if (main) {const panelObserver=new (window.SehViaUiObserver||MutationObserver)(records=>{const active=records.find(record=>record.target.classList.contains('active'))?.target;if(active&&active.id!==lastPanel)sync(active.id)});const observePanel=panel=>panelObserver.observe(panel,{attributes:true,attributeFilter:['class']});main.querySelectorAll('.panel').forEach(observePanel);new (window.SehViaUiObserver||MutationObserver)(records=>records.forEach(record=>record.addedNodes.forEach(node=>{if(node.nodeType===1&&node.classList.contains('panel'))observePanel(node)}))).observe(main,{childList:true});}

    const statusObserver=new (window.SehViaUiObserver||MutationObserver)(scheduleStatusPaint);
    const customerOrders=$('#customerOrdersBody');if (customerOrders) statusObserver.observe(customerOrders,{childList:true});
    const customerHistory=$('#customerHistoryList');if (customerHistory) statusObserver.observe(customerHistory,{childList:true});
    const businessKpis=$('#businessKpis');if(businessKpis){let pending=0;new (window.SehViaUiObserver||MutationObserver)(()=>{clearTimeout(pending);pending=setTimeout(()=>{pending=0;mainViewStamps.set('business',mainViewStamp('business'))},250)}).observe(businessKpis,{childList:true});}
    sync();
  }
  if (document.readyState==='loading') document.addEventListener('DOMContentLoaded',init,{once:true}); else init();
})();
