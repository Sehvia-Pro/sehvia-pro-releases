(() => {
  'use strict';
  const STORAGE_KEY = 'sehviaEmployeesV1';
  const SESSION_KEY = 'sehviaEmployeeSessionV1';
  let employees = [];
  let activeId = '';
  let storageError = '';
  const $ = selector => document.querySelector(selector);

  // A local four-digit PIN is an attribution aid, not protection against access to device storage.
  function pinDigest(pin, salt) {
    let value = salt + ':' + pin;
    for (let round = 0; round < 20000; round++) {
      let hash = 2166136261;
      for (let i = 0; i < value.length; i++) hash = Math.imul(hash ^ value.charCodeAt(i), 16777619);
      value = (hash >>> 0).toString(16) + salt;
    }
    return value;
  }
  function randomId() {
    if (window.crypto?.getRandomValues) {
      const bytes = new Uint8Array(16);
      window.crypto.getRandomValues(bytes);
      return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
    }
    return Date.now().toString(36) + Math.random().toString(36).slice(2);
  }
  function saveEmployees(next) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    employees = next;
    updateHeader();
  }
  function active() { return employees.find(employee => employee.id === activeId && employee.active !== false) || null; }
  function setActive(employee) {
    activeId = employee?.id || '';
    try { if (activeId) sessionStorage.setItem(SESSION_KEY, activeId); else sessionStorage.removeItem(SESSION_KEY); } catch (_) {}
    updateHeader();
  }
  function updateHeader() {
    const button = $('#employeeSwitch');
    if (button) button.textContent = active() ? active().initials + ' · ' + active().name : 'PIN anmelden';
    const manage = $('#employeeManageOpen');
    if (manage) manage.hidden = !!employees.length && active()?.role !== 'Inhaber/Meister';
  }
  function openLogin() {
    ensureDialog();
    const dialog = $('#employeeLoginOverlay');
    const select = $('#employeeLoginSelect');
    select.replaceChildren();
    employees.filter(employee => employee.active !== false).forEach(employee => select.add(new Option(employee.name + ' (' + employee.initials + ')', employee.id)));
    select.value = active() ? activeId : (employees.find(employee => employee.active !== false)?.id || '');
    $('#employeeLoginPin').value = '';
    $('#employeeLoginMessage').textContent = '';
    $('#employeeLogout').hidden = !active();
    $('#employeeLoginForm').hidden = !employees.some(employee => employee.active !== false);
    $('#employeeLoginEmpty').hidden = employees.some(employee => employee.active !== false);
    dialog.hidden = false;
    document.body.classList.add('workflow-overlay-open');
    (employees.some(employee => employee.active !== false) ? $('#employeeLoginPin') : $('#employeeManageOpen')).focus();
  }
  function closeLogin() {
    $('#employeeLoginOverlay').hidden = true;
    if ($('#employeeManageOverlay').hidden) document.body.classList.remove('workflow-overlay-open');
  }
  function openManage() {
    if (employees.length && active()?.role !== 'Inhaber/Meister') return;
    ensureDialog();
    $('#employeeManageOverlay').hidden = false;
    $('#employeeManageMessage').textContent = employees.length ? '' : 'Das erste Konto muss Inhaber/Meister sein; danach sind weitere Rollen frei wählbar.';
    resetForm();
    renderEmployees();
    document.body.classList.add('workflow-overlay-open');
    $('#employeeName').focus();
  }
  function closeManage() {
    $('#employeeManageOverlay').hidden = true;
    if ($('#employeeLoginOverlay').hidden) document.body.classList.remove('workflow-overlay-open');
  }
  function resetForm() {
    $('#employeeEditId').value = '';
    $('#employeeForm').reset();
    $('#employeePin').required = true;
    $('#employeeRole').value = employees.length ? 'Augenoptiker' : 'Inhaber/Meister';
    $('#employeeRole').disabled = false;
    updateRoleChoices();
    $('#employeeFormTitle').textContent = 'Mitarbeiter anlegen';
  }
  function updateRoleChoices() {
    document.querySelectorAll('[data-employee-role]').forEach(button => {
      button.setAttribute('aria-pressed', String(button.dataset.employeeRole === $('#employeeRole').value));
    });
  }
  function renderEmployees() {
    const host = $('#employeeList');
    host.replaceChildren();
    employees.forEach(employee => {
      const row = document.createElement('div');
      row.className = 'employee-row';
      const label = document.createElement('span');
      label.textContent = employee.name + ' · ' + employee.initials + ' · ' + employee.role + (employee.active === false ? ' · deaktiviert' : '');
      const edit = document.createElement('button');
      edit.type = 'button'; edit.className = 'btn secondary'; edit.textContent = 'Bearbeiten';
      edit.onclick = () => {
        $('#employeeEditId').value = employee.id;
        $('#employeeName').value = employee.name;
        $('#employeeInitials').value = employee.initials;
        $('#employeePin').value = '';
        $('#employeePin').required = false;
        $('#employeeRole').disabled = false;
        $('#employeeRole').value = employee.role;
        updateRoleChoices();
        $('#employeeFormTitle').textContent = 'Mitarbeiter bearbeiten';
        $('#employeeName').focus();
      };
      const remove = document.createElement('button');
      remove.type = 'button'; remove.className = 'btn secondary'; remove.textContent = employee.active === false ? 'Aktivieren' : 'Deaktivieren';
      remove.disabled = employee.active !== false && employee.role === 'Inhaber/Meister' && employees.filter(item => item.role === 'Inhaber/Meister' && item.active !== false).length === 1;
      remove.onclick = () => {
        if (!confirm(employee.name + (employee.active === false ? ' aktivieren?' : ' deaktivieren?'))) return;
        try {
          saveEmployees(employees.map(item => item.id === employee.id ? { ...item, active: employee.active === false, updatedAt: new Date().toISOString() } : item));
          if (activeId === employee.id && employee.active !== false) setActive(null);
          renderEmployees(); resetForm();
        } catch (error) { $('#employeeManageMessage').textContent = 'Speichern fehlgeschlagen: ' + error.message; }
      };
      row.append(label, edit, remove); host.append(row);
    });
  }
  function saveForm(event) {
    event.preventDefault();
    const message = $('#employeeManageMessage');
    message.textContent = '';
    if (storageError) { message.textContent = storageError; return; }
    if (employees.length && active()?.role !== 'Inhaber/Meister') { message.textContent = 'Nur Inhaber/Meister können Mitarbeiter verwalten.'; return; }
    const id = $('#employeeEditId').value;
    const previous = employees.find(item => item.id === id);
    const name = $('#employeeName').value.trim();
    const initials = $('#employeeInitials').value.trim().toUpperCase();
    const pin = $('#employeePin').value;
    const role = $('#employeeRole').value;
    if (!name || !/^[A-ZÄÖÜ0-9]{2,4}$/.test(initials) || (pin && !/^\d{4}$/.test(pin)) || (!previous && !/^\d{4}$/.test(pin))) {
      message.textContent = 'Name, Kürzel (2–4 Zeichen) und eine vierstellige PIN eingeben.'; return;
    }
    if (!employees.length && role !== 'Inhaber/Meister') { message.textContent = 'Das erste Konto muss Inhaber/Meister sein. Danach kannst du weitere Rollen vergeben.'; return; }
    if (employees.some(item => item.id !== id && item.initials === initials)) { message.textContent = 'Dieses Kürzel ist bereits vergeben.'; return; }
    if (pin && employees.some(item => item.id !== id && pinDigest(pin, item.salt) === item.pinDigest)) { message.textContent = 'Diese PIN ist bereits vergeben.'; return; }
    if (previous?.role === 'Inhaber/Meister' && role !== 'Inhaber/Meister' && previous.active !== false && employees.filter(item => item.role === 'Inhaber/Meister' && item.active !== false).length === 1) {
      message.textContent = 'Der letzte aktive Inhaber/Meister muss erhalten bleiben.'; return;
    }
    const salt = pin ? randomId() : previous.salt;
    const employee = { id: previous?.id || randomId(), name, initials, role, active: previous?.active !== false, salt, pinDigest: pin ? pinDigest(pin, salt) : previous.pinDigest, updatedAt: new Date().toISOString() };
    const next = previous ? employees.map(item => item.id === id ? employee : item) : [...employees, employee];
    try {
      saveEmployees(next);
      if (!previous && next.length === 1) setActive(employee);
      renderEmployees(); resetForm();
      message.textContent = 'Mitarbeiter gespeichert.';
    } catch (error) { message.textContent = 'Speichern fehlgeschlagen: ' + error.message; }
  }
  function ensureDialog() {
    if ($('#employeeLoginOverlay')) return;
    const login = document.createElement('div');
    login.id = 'employeeLoginOverlay'; login.className = 'employee-overlay'; login.hidden = true;
    login.innerHTML = '<div class="employee-dialog" role="dialog" aria-modal="true" aria-labelledby="employeeLoginTitle"><h2 id="employeeLoginTitle">Mitarbeiter anmelden</h2><p id="employeeLoginEmpty">Noch keine Mitarbeiter angelegt. Lege zuerst eine Administration an.</p><form id="employeeLoginForm"><label for="employeeLoginSelect">Mitarbeiter</label><select id="employeeLoginSelect"></select><label for="employeeLoginPin">Vierstellige PIN</label><input id="employeeLoginPin" type="password" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" autocomplete="off" required><p id="employeeLoginMessage" role="status"></p><div class="actions"><button type="submit" class="btn primary">Anmelden / wechseln</button><button type="button" class="btn secondary" id="employeeLogout">Abmelden</button></div></form><div class="actions"><button type="button" class="btn secondary" id="employeeManageOpen">Mitarbeiter verwalten</button><button type="button" class="btn secondary" id="employeeLoginClose">Schließen</button></div></div>';
    const manage = document.createElement('div');
    manage.id = 'employeeManageOverlay'; manage.className = 'employee-overlay'; manage.hidden = true;
    manage.innerHTML = '<div class="employee-dialog" role="dialog" aria-modal="true" aria-labelledby="employeeManageTitle"><h2 id="employeeManageTitle">Mitarbeiterverwaltung</h2><div id="employeeList"></div><h3 id="employeeFormTitle">Mitarbeiter anlegen</h3><form id="employeeForm"><input type="hidden" id="employeeEditId"><label for="employeeName">Name</label><input id="employeeName" maxlength="80" required><label for="employeeInitials">Kürzel</label><input id="employeeInitials" maxlength="4" minlength="2" required><label for="employeePin">Vierstellige PIN</label><input id="employeePin" type="password" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" autocomplete="new-password" required><small>Beim Bearbeiten leer lassen, um die PIN zu behalten.</small><label for="employeeRole">Rolle</label><select id="employeeRole"><option>Inhaber/Meister</option><option>Augenoptiker</option><option>Verkauf</option></select><p id="employeeManageMessage" role="status"></p><div class="actions"><button type="submit" class="btn primary">Speichern</button><button type="button" class="btn secondary" id="employeeFormReset">Zurücksetzen</button><button type="button" class="btn secondary" id="employeeManageClose">Schließen</button></div></form></div>';
    document.body.append(login, manage);
    const roleChoices = document.createElement('div');
    roleChoices.className = 'employee-role-options';
    roleChoices.setAttribute('role', 'group');
    roleChoices.setAttribute('aria-label', 'Rolle direkt auswählen');
    ['Inhaber/Meister', 'Augenoptiker', 'Verkauf'].forEach(role => {
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'btn secondary'; button.dataset.employeeRole = role; button.textContent = role;
      button.onclick = () => { $('#employeeRole').value = role; updateRoleChoices(); };
      roleChoices.append(button);
    });
    $('#employeeRole').after(roleChoices);
    $('#employeeRole').addEventListener('change', updateRoleChoices);
    updateRoleChoices();
    $('#employeeLoginForm').onsubmit = event => {
      event.preventDefault();
      const employee = employees.find(item => item.id === $('#employeeLoginSelect').value);
      if (!employee || employee.active === false || pinDigest($('#employeeLoginPin').value, employee.salt) !== employee.pinDigest) {
        $('#employeeLoginMessage').textContent = 'PIN stimmt nicht.'; $('#employeeLoginPin').value = ''; return;
      }
      setActive(employee); closeLogin();
      if (typeof autosave === 'function' && typeof currentOrderId !== 'undefined' && currentOrderId) autosave();
    };
    $('#employeeLogout').onclick = () => { setActive(null); openLogin(); };
    $('#employeeManageOpen').onclick = openManage;
    $('#employeeLoginClose').onclick = closeLogin;
    $('#employeeManageClose').onclick = closeManage;
    $('#employeeFormReset').onclick = resetForm;
    $('#employeeForm').onsubmit = saveForm;
    [login, manage].forEach(overlay => overlay.addEventListener('click', event => { if (event.target === overlay) (overlay === login ? closeLogin : closeManage)(); }));
    updateHeader();
  }
  function requireActive() {
    if (!employees.length) return null;
    const employee = active();
    if (employee) return employee;
    openLogin();
    throw new Error('Bitte zuerst mit der Mitarbeiter-PIN anmelden.');
  }
  function contentOf(order) {
    if (!order) return '';
    const copy = { ...order };
    delete copy.employeeActivity; delete copy.updatedAt; delete copy.domainConsistencyError;
    return JSON.stringify(copy);
  }
  function mergeForSync(remote) {
    const merged = new Map(employees.map(employee => [employee.id, employee]));
    if (Array.isArray(remote)) remote.forEach(employee => {
      if (!employee || typeof employee.id !== 'string' || typeof employee.name !== 'string' || typeof employee.initials !== 'string' || typeof employee.pinDigest !== 'string' || typeof employee.salt !== 'string') return;
      const local = merged.get(employee.id);
      if (!local || String(employee.updatedAt || '') > String(local.updatedAt || '')) merged.set(employee.id, employee);
    });
    return [...merged.values()];
  }
  function applySynced(remote) {
    const merged = mergeForSync(remote);
    if (JSON.stringify(merged) !== JSON.stringify(employees)) saveEmployees(merged);
    return merged;
  }
  function mergeOrderActivity(...orders) {
    const events = new Map();
    orders.forEach(order => (Array.isArray(order?.employeeActivity) ? order.employeeActivity : []).forEach(event => {
      if (!event?.timestamp || !event?.employeeId) return;
      events.set([event.timestamp, event.employeeId, event.action].join('|'), event);
    }));
    return [...events.values()].sort((a, b) => String(a.timestamp).localeCompare(String(b.timestamp)));
  }
  function annotate(order, previous) {
    if (!order || contentOf(order) === contentOf(previous)) return order;
    const employee = requireActive();
    if (!employee) return order;
    const beforeStatus = previous?.data?.fields?.workflowStatus || previous?.workflowStatus || '';
    const status = order.data?.fields?.workflowStatus || order.workflowStatus || '';
    const beforeFields = previous?.data?.fields || {}, fields = order.data?.fields || {};
    const actions = !previous ? ['Angelegt'] : [];
    if (previous && beforeStatus !== status) actions.push(/^(In )?Fertigung$/.test(status) ? 'Fertigung' : status === 'Auftragsbestätigung' ? 'Abgeschlossen' : 'Statuswechsel: ' + (beforeStatus || '–') + ' → ' + (status || '–'));
    if (previous && beforeFields.invoiceJson !== fields.invoiceJson && fields.invoiceJson) actions.push('Rechnung bearbeitet');
    if (previous && beforeFields.multiGlassesJson !== fields.multiGlassesJson) {
      try {
        const before=JSON.parse(beforeFields.multiGlassesJson||'[]'),after=JSON.parse(fields.multiGlassesJson||'[]');
        if(Array.isArray(after)) after.forEach(glass=>{if(!before.some(item=>Number(item.index)===Number(glass.index)))actions.push('Brille '+glass.index+' hinzugefügt');});
        if(!actions.some(action=>action.startsWith('Brille ')))actions.push('Zusatzbrillen bearbeitet');
      } catch { actions.push('Zusatzbrillen bearbeitet'); }
    }
    if (previous && beforeFields.multiInvoicesJson !== fields.multiInvoicesJson) {
      try {
        const before=JSON.parse(beforeFields.multiInvoicesJson||'[]'),after=JSON.parse(fields.multiInvoicesJson||'[]');
        if(Array.isArray(after)) after.forEach(entry=>{if(!before.some(item=>item.number===entry.number))actions.push((entry.kind==='cancellation'?'Stornobeleg ':'Teilrechnung ')+entry.number);});
      } catch { actions.push('Teilrechnung bearbeitet'); }
    }
    if (previous && beforeFields.clHistory !== fields.clHistory && fields.clHistory) {
      try { const entries = JSON.parse(fields.clHistory); if (Array.isArray(entries) && entries.some(entry => entry?.clVisitType === 'Reklamation') && entries.length > (JSON.parse(beforeFields.clHistory || '[]')?.length || 0)) actions.push('Reklamation erfasst'); } catch (_) {}
    }
    if (!actions.length) actions.push('Geändert');
    const timestamp = new Date().toISOString();
    const events = actions.map(action => ({ action, employeeId: employee.id, employeeName: employee.name, employeeInitials: employee.initials, timestamp }));
    return { ...order, employeeActivity: [...(Array.isArray(previous?.employeeActivity) ? previous.employeeActivity : []), ...events] };
  }
  function annotateList(list, previous, options = {}) {
    if (!Array.isArray(list) || options.oneDriveMerge || window.__sehviaDemoSeeding) return list;
    const byId = new Map((previous || []).map(order => [String(order.id), order]));
    return list.map(order => annotate(order, byId.get(String(order.id))));
  }
  function renderOrderActivity(order, host) {
    if (!host) return;
    const events = Array.isArray(order?.employeeActivity) ? order.employeeActivity : [];
    const section = document.createElement('section');
    section.id = 'employeeOrderActivity'; section.className = 'notice';
     const title = document.createElement('strong'); title.textContent = 'Mitarbeiter- & Bearbeitungsverlauf';
    section.append(title);
     if (!events.length) { const empty = document.createElement('p'); empty.textContent = 'Für diesen älteren Auftrag ist noch kein Bearbeitungsverlauf gespeichert.'; section.append(empty); }
    else {
      const list = document.createElement('ol');
       events.slice().sort((a, b) => String(a.timestamp || '').localeCompare(String(b.timestamp || ''))).forEach(entry => {
        const item = document.createElement('li');
        const date = new Date(entry.timestamp);
        item.textContent = entry.action + ' · ' + entry.employeeName + ' (' + entry.employeeInitials + ') · ' + (Number.isNaN(date.getTime()) ? entry.timestamp : date.toLocaleString('de-DE'));
        list.append(item);
      });
      section.append(list);
    }
    host.append(section);
  }
  function orderActivitySummary(order) {
    const events = Array.isArray(order?.employeeActivity) ? order.employeeActivity.filter(entry => entry?.timestamp) : [];
    const owner = events.find(entry => entry.action === 'Angelegt') || events[0];
    const latest = events.slice().sort((a, b) => String(b.timestamp).localeCompare(String(a.timestamp)))[0];
    const date = latest && new Date(latest.timestamp);
    const at = date && !Number.isNaN(date.getTime()) ? date.toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : latest?.timestamp || '';
    return 'MA: ' + (owner?.employeeInitials || '–') + ' · Zuletzt: ' + (latest ? (latest.employeeInitials || '–') + ' (' + at + ')' : '–');
  }
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
    if (!Array.isArray(stored)) throw new Error('Ungültige Mitarbeiterdaten.');
    employees = stored;
    try { activeId = sessionStorage.getItem(SESSION_KEY) || ''; } catch (_) {}
  } catch (error) { storageError = 'Mitarbeiterdaten können nicht gelesen werden: ' + error.message; }
  const style = document.createElement('style');
  style.textContent = '.employee-overlay{position:fixed;inset:0;z-index:35000;background:#0008;padding:16px;display:grid;place-items:center}.employee-overlay[hidden]{display:none}.employee-dialog{width:min(540px,100%);max-height:94vh;overflow:auto;background:#fff;border-radius:16px;padding:20px}.employee-dialog h2{margin-top:0}#employeeRole{position:relative;z-index:2;pointer-events:auto}.employee-role-options{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px;position:relative;z-index:2}.employee-role-options .btn{padding:9px 12px}.employee-role-options .btn[aria-pressed=true]{background:var(--green);color:#fff}.employee-dialog label{display:block;margin:12px 0 5px}.employee-dialog .actions{margin-bottom:0}.employee-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:8px 0;border-bottom:1px solid #ddd}.employee-row span{flex:1 1 170px}.employee-row .btn{padding:8px 12px}#employeeOrderActivity ol{margin:8px 0 0;padding-left:22px}#employeeSwitch{max-width:190px;overflow:hidden;text-overflow:ellipsis;padding:8px 11px;min-height:38px;font-size:.82rem}@media(max-width:700px){#employeeSwitch{max-width:125px}.top .brand{white-space:nowrap}}';
  document.head.append(style);
  $('#employeeSwitch')?.addEventListener('click', openLogin);
  updateHeader();
  const originalSaveOrders = saveOrders;
  saveOrders = function(list, options = {}) { return originalSaveOrders(annotateList(list, getOrders(), options), options); };
  const originalRenderOrders = renderOrders;
  renderOrders = function(...args) {
    const result = originalRenderOrders.apply(this, args);
    const byId = new Map(getOrders().map(order => [String(order.id), order]));
    document.querySelectorAll('#ordersBody tr').forEach(row => {
      const order = byId.get(String(row.querySelector('[data-open]')?.dataset.open || ''));
      const cell = row.cells[3];
      if (!order || !cell) return;
      const summary = document.createElement('small');
      summary.className = 'employee-order-summary';
      summary.style.display = 'block';
      summary.textContent = orderActivitySummary(order);
      cell.append(summary);
    });
    return result;
  };
  if (document.querySelector('#ordersBody tr')) renderOrders();
  window.sehviaEmployees = { annotate, annotateList, active, renderOrderActivity, orderActivitySummary, openLogin, openManage, exportForSync: () => employees.map(employee => ({ ...employee })), mergeForSync, applySynced, mergeOrderActivity };
})();
