/* Portable device recovery. The existing IndexedDB and localStorage schemas are kept intact. */
(() => {
  'use strict';
  const FORMAT = 'sehvia-full-backup-v1';
  const DB_NAME = 'SehViaHausbesuchDB';
  const DB_STORE = 'kv';
  const LAST_KEY = 'sehviaFullBackupLastAtV1';
  const CATALOG_KEY = 'sehviaFullCatalogSnapshotV1';
  const VERSION = window.SehViaInstalledVersion || '3.14.118';
  const $ = id => document.getElementById(id);
  let busy = false;

  function checksum(value) {
    const source = JSON.stringify(value);
    let hash = 2166136261;
    for (let i = 0; i < source.length; i++) {
      hash ^= source.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return ('00000000' + (hash >>> 0).toString(16)).slice(-8);
  }
  function localSnapshot() {
    const values = {};
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      values[key] = localStorage.getItem(key);
    }
    return values;
  }
  function sanitizedLocal(values) {
    const copy = { ...values };
    for (const key of ['sehviaPapierkramLiveConfigV1', 'sehviaOneDriveConfigV1', 'sehviaSimplyBookConfigV1']) {
      if (!(key in copy)) continue;
      let config;
      try { config = JSON.parse(copy[key]); } catch { delete copy[key]; continue; }
      if (!config || typeof config !== 'object' || Array.isArray(config)) continue;
      for (const secret of ['token', 'accessToken', 'refreshToken', 'passphrase', 'password']) {
        if (secret in config) config[secret] = '';
      }
      copy[key] = JSON.stringify(config);
    }
    delete copy[LAST_KEY];
    for(const key of ['sehviaDeviceIdV1','sehviaDeviceNameV1','sehviaDeviceRegistryV1','sehviaLicenseCodeV1','sehviaDemoModeV1','sehviaSetupCompleteV1','sehviaSetupNeedsBusinessV1','sehviaPinConfigV1']) delete copy[key];
    return copy;
  }
  const b64=bytes=>btoa(String.fromCharCode(...bytes));
  const unb64=value=>Uint8Array.from(atob(value),c=>c.charCodeAt(0));
  async function encryptedPayload(payload,password){if(!crypto?.subtle)throw new Error('Verschlüsselung ist auf diesem Gerät nicht verfügbar.');if(password.length<12)throw new Error('Bitte mindestens 12 Zeichen für das Backup-Passwort verwenden.');const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12)),base=await crypto.subtle.importKey('raw',new TextEncoder().encode(password),'PBKDF2',false,['deriveKey']),key=await crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations:250000,hash:'SHA-256'},base,{name:'AES-GCM',length:256},false,['encrypt']),cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv},key,new TextEncoder().encode(JSON.stringify(payload)));return{format:'sehvia-full-backup-encrypted-v1',version:1,kdf:'PBKDF2-SHA256',iterations:250000,salt:b64(salt),iv:b64(iv),ciphertext:b64(new Uint8Array(cipher))}}
  async function decryptedPayload(wrapper,password){if(!password)throw new Error('Für dieses Backup ist das Verschlüsselungspasswort erforderlich.');if(wrapper.version!==1||wrapper.kdf!=='PBKDF2-SHA256'||wrapper.iterations!==250000)throw new Error('Unbekanntes Backup-Verschlüsselungsformat.');try{const base=await crypto.subtle.importKey('raw',new TextEncoder().encode(password),'PBKDF2',false,['deriveKey']),key=await crypto.subtle.deriveKey({name:'PBKDF2',salt:unb64(wrapper.salt),iterations:250000,hash:'SHA-256'},base,{name:'AES-GCM',length:256},false,['decrypt']),plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:unb64(wrapper.iv)},key,unb64(wrapper.ciphertext));return JSON.parse(new TextDecoder().decode(plain))}catch{throw new Error('Backup-Passwort falsch oder Sicherung beschädigt.')}}
  function openDb() {
    return new Promise((resolve, reject) => {
      if (!window.indexedDB) return reject(new Error('IndexedDB ist nicht verfügbar.'));
      const request = indexedDB.open(DB_NAME, 2);
      request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains(DB_STORE)) request.result.createObjectStore(DB_STORE,{keyPath:'key'}); if (!request.result.objectStoreNames.contains('heavy')) request.result.createObjectStore('heavy',{keyPath:'key'}); };
      request.onsuccess = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(DB_STORE)) { db.close(); reject(new Error('SehVia-Datenbank fehlt.')); }
        else resolve(db);
      };
      request.onerror = () => reject(request.error || new Error('Datenbank konnte nicht geöffnet werden.'));
      request.onblocked = () => reject(new Error('Datenbank ist blockiert.'));
    });
  }
  async function readDb() {
    const db = await openDb();
    try {
      return await new Promise((resolve, reject) => {
        const request = db.transaction(DB_STORE, 'readonly').objectStore(DB_STORE).getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error('Datenbank konnte nicht gelesen werden.'));
      });
    } finally { db.close(); }
  }
  async function readHeavyDb() {
    const db = await openDb();
    try {
      return await new Promise((resolve, reject) => {
        const request = db.transaction('heavy', 'readonly').objectStore('heavy').getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error('Schwere Kundendaten konnten nicht gelesen werden.'));
      });
    } finally { db.close(); }
  }
  async function replaceDb(entries, heavyEntries = []) {
    const db = await openDb();
    try {
      await new Promise((resolve, reject) => {
        const tx = db.transaction([DB_STORE, 'heavy'], 'readwrite');
        const store = tx.objectStore(DB_STORE);
        const heavy = tx.objectStore('heavy');
        store.clear();
        heavy.clear();
        entries.forEach(entry => store.put(entry));
        heavyEntries.forEach(entry => heavy.put(entry));
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error || new Error('Datenbank konnte nicht wiederhergestellt werden.'));
        tx.onabort = () => reject(tx.error || new Error('Wiederherstellung abgebrochen.'));
      });
    } finally { db.close(); }
  }
  function replaceLocal(values) {
    localStorage.clear();
    Object.entries(values).forEach(([key, value]) => localStorage.setItem(key, value));
  }
  function dataSummary(local, entries) {
    let customers = [];
    try { customers = local.sehviaCustomerMastersV1 ? JSON.parse(local.sehviaCustomerMastersV1) : (entries.find(entry => entry.key === 'sehviaCustomerMastersV1')?.value || []); } catch (_) {}
    const orders = entries.find(entry => entry.key === 'orders')?.value || [];
    return { customers: Array.isArray(customers) ? customers.length : 0, orders: Array.isArray(orders) ? orders.length : 0,
      trash: Array.isArray(orders) ? orders.filter(order => order?.recycleBin || order?.trash).length : 0 };
  }
  function validate(payload) {
    if (!payload || payload.format !== FORMAT || payload.version !== 1 || !payload.data ||
        !payload.data.localStorage || typeof payload.data.localStorage !== 'object' || Array.isArray(payload.data.localStorage) ||
        !Array.isArray(payload.data.indexedDb) || payload.data.dbName !== DB_NAME || payload.data.storeName !== DB_STORE ||
        !payload.data.catalog || !Array.isArray(payload.data.catalog.lensCatalog) || !Array.isArray(payload.data.catalog.brandProducts) ||
        !Number.isFinite(Date.parse(payload.createdAt)) || payload.checksum !== checksum(payload.data)) throw new Error('Die Datei ist keine gültige, vollständige SehVia-Komplettsicherung oder wurde verändert.');
    if (Object.entries(payload.data.localStorage).some(([key, value]) => typeof key !== 'string' || typeof value !== 'string') ||
        payload.data.indexedDb.some(entry => !entry || typeof entry.key !== 'string' || !('value' in entry)) ||
        (payload.data.heavyDb !== undefined && (!Array.isArray(payload.data.heavyDb) || payload.data.heavyDb.some(entry => !entry || typeof entry.key !== 'string' || !('value' in entry)))) ||
        !Array.isArray(payload.data.indexedDb.find(entry => entry.key === 'orders')?.value || []) ||
        (() => { try { return !Array.isArray(payload.data.localStorage.sehviaCustomerMastersV1 ? JSON.parse(payload.data.localStorage.sehviaCustomerMastersV1) : (payload.data.indexedDb.find(entry => entry.key === 'sehviaCustomerMastersV1')?.value || [])); } catch { return true; } })()) throw new Error('Kunden- oder Auftragsdaten der Sicherung haben ein ungültiges Format.');
    const customers=payload.data.indexedDb.find(entry=>entry.key==='sehviaCustomerMastersV1')?.value||[];
    if(JSON.stringify(customers).includes('"__sehviaMediaRefV1"')&&!payload.data.heavyDb?.some(entry=>entry.key==='sehviaCustomerMediaV1'&&entry.value&&typeof entry.value==='object'))throw new Error('Kundenbilder oder Anhänge fehlen in der Sicherung.');
    return dataSummary(payload.data.localStorage, payload.data.indexedDb);
  }
  function status(message, warning = false) {
    const element = $('fullBackupStatus');
    if (!element) return;
    element.textContent = message;
    element.classList.toggle('warn', warning);
  }
  function lastBackupStatus() {
    const last = localStorage.getItem(LAST_KEY);
    const age = last ? (Date.now() - Date.parse(last)) / 86400000 : Infinity;
    status(last && Number.isFinite(age) ? 'Letzte Komplettsicherung: ' + new Date(last).toLocaleString('de-DE') + (age > 7 ? ' · älter als 7 Tage – neue Sicherung empfohlen.' : '') : 'Noch keine Komplettsicherung erstellt.', age > 7);
  }
  function refreshBackupReminder() {
    let cloud={};
    try { cloud=JSON.parse(localStorage.getItem('sehviaOneDriveConfigV1')||'{}')||{}; } catch {}
    const connected=!!(cloud.refreshToken&&cloud.passphrase&&cloud.autoSync!==false);
    const last=localStorage.getItem(LAST_KEY),age=last?(Date.now()-Date.parse(last))/86400000:Infinity;
    let banner=document.getElementById('sehviaBackupReminder');
    if(!banner){
      banner=document.createElement('section');banner.id='sehviaBackupReminder';banner.setAttribute('role','status');
      banner.innerHTML='<strong>⚠️ Ihre Daten liegen nur auf diesem Gerät.</strong> Ohne Cloud-Sync bitte mindestens alle 7 Tage eine vollständige JSON-Datensicherung auf USB, NAS oder einem eigenen Cloud-Speicher ablegen.<div class="actions"><button type="button" class="btn primary" id="sehviaBackupReminderSave">Jetzt Datensicherung speichern</button><button type="button" class="btn secondary" id="sehviaBackupReminderCloud">Cloud-Sync einrichten</button></div>';
      const top=document.querySelector('.app > .top');if(top)top.after(banner);else document.body.prepend(banner);
      banner.querySelector('#sehviaBackupReminderSave').onclick=()=>{void exportBackup(false)};
      banner.querySelector('#sehviaBackupReminderCloud').onclick=()=>{document.querySelector('.nav [data-panel="settings"]')?.click();document.querySelector('[data-ux-settings="backup"]')?.click()};
    }
    banner.hidden=connected||(Number.isFinite(age)&&age<=7);
  }
  async function createPayload() {
    if (typeof orderWriteChain !== 'undefined') await orderWriteChain;
    await window.sehviaStorageService?.flush();
    if (typeof persistDraftNow === 'function' && typeof hasDraftContent === 'function' && hasDraftContent()) await persistDraftNow();
    window.SehViaFrames?.flushPending?.();
    const data = { dbName: DB_NAME, storeName: DB_STORE, localStorage: sanitizedLocal(localSnapshot()), indexedDb: await readDb(), heavyDb: await readHeavyDb(),
      catalog: { lensCatalog, brandProducts } };
    // JSON round-trip fails instead of silently omitting non-JSON values.
    const serialized = JSON.stringify(data);
    if (!serialized) throw new Error('Lokale Daten konnten nicht serialisiert werden.');
    const parsed = JSON.parse(serialized);
    return { format: FORMAT, version: 1, appVersion: VERSION, createdAt: new Date().toISOString(),
      notice: 'Enthält Kunden-, Gesundheits- und Rechnungsdaten. Papierkram-API-Token und Cloud-Zugang müssen auf dem neuen Gerät neu eingegeben werden.',
      data: parsed, checksum: checksum(parsed) };
  }
  function filename() {
    const day = new Date();
    return 'SehVia-Vollbackup-' + [day.getFullYear(), String(day.getMonth() + 1).padStart(2, '0'), String(day.getDate()).padStart(2, '0')].join('-') + '-v' + VERSION + '.json';
  }
  function nativeSave(name, content) {
    return new Promise((resolve, reject) => {
      const id = 'fullbackup-' + Date.now() + '-' + Math.random().toString(36).slice(2);
      const previous = window.sehviaNativeSaveTextResult;
      const timer = setTimeout(() => { window.sehviaNativeSaveTextResult = previous; reject(new Error('Der Speicherdialog hat keine Bestätigung geliefert.')); }, 300000);
      window.sehviaNativeSaveTextResult = (requestId, saved, message) => {
        if (requestId !== id) { if (typeof previous === 'function') previous(requestId, saved, message); return; }
        clearTimeout(timer); window.sehviaNativeSaveTextResult = previous;
        saved ? resolve() : reject(new Error(message || 'Speichern wurde abgebrochen.'));
      };
      try { AndroidBridge.saveTextWithCallback(id, name, 'application/json;charset=utf-8', content); }
      catch (error) { clearTimeout(timer); window.sehviaNativeSaveTextResult = previous; reject(error); }
    });
  }
  async function exportBackup(share = false) {
    if (busy) return;
    busy = true;
    try {
      status('Datensicherung wird erstellt …');
      await new Promise(resolve => setTimeout(resolve, 0));
      const payload = await createPayload();
      validate(payload);
      const password=$('fullBackupPassword')?.value||'';
      const content = JSON.stringify(password?await encryptedPayload(payload,password):payload);
      const name = filename();
      if (share && window.AndroidBridge?.shareBackup) {
        window.AndroidBridge.shareBackup(name, content);
        status('Android-Teilen geöffnet. Bitte einen Speicherort oder Empfänger auswählen.');
        return;
      }
      if (window.AndroidBridge?.saveTextWithCallback) await nativeSave(name, content);
      else {
        const blob = new Blob([content], { type: 'application/json' });
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob); link.download = name;
        document.body.append(link); link.click(); link.remove();
        setTimeout(() => URL.revokeObjectURL(link.href), 60000);
      }
      localStorage.setItem(LAST_KEY, payload.createdAt);
      lastBackupStatus();
      status('✓ Datensicherung gespeichert');
      refreshBackupReminder();
    } catch (error) { status('Sicherung fehlgeschlagen: ' + error.message, true); }
    finally { busy = false; }
  }
  async function restoreFile(file) {
    if (!file || busy) return;
    busy = true;
    try {
      status('Datensicherung wird importiert und geprüft …');
      await new Promise(resolve => setTimeout(resolve, 0));
      const raw = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error || new Error('Datei konnte nicht gelesen werden.'));
        reader.readAsText(file, 'UTF-8');
      });
      let payload = JSON.parse(raw);
      if(payload?.format==='sehvia-full-backup-encrypted-v1'){let password=$('fullBackupPassword')?.value||prompt('Passwort der verschlüsselten Sicherung eingeben:');payload=await decryptedPayload(payload,password)}
      const summary = validate(payload);
      const current = dataSummary(localSnapshot(), await readDb());
      if (current.customers || current.orders) throw new Error('Auf diesem Gerät sind bereits Kunden oder Aufträge vorhanden. Wiederherstellung ist nur auf einem neuen, leeren Gerät möglich.');
      if (String(payload.appVersion || '').localeCompare(VERSION, undefined, { numeric:true }) > 0) throw new Error('Das Backup stammt aus einer neueren App-Version. Bitte zuerst die aktuelle APK installieren.');
      const date = new Date(payload.createdAt).toLocaleString('de-DE');
      if (!confirm('Backup vom ' + date + ': ' + summary.customers + ' Kunden, ' + summary.orders + ' Aufträge, davon ' + summary.trash + ' im Papierkorb. Alle lokalen Daten dieses Geräts werden ersetzt. Papierkram- und Cloud-Zugangsdaten anschließend neu eingeben. Jetzt wiederherstellen?')) { lastBackupStatus(); return; }
      if (typeof autosaveTimer !== 'undefined' && autosaveTimer) clearTimeout(autosaveTimer);
      if (typeof orderWriteChain !== 'undefined') await orderWriteChain;
      const previousLocal = localSnapshot();
      const previousDb = await readDb(),previousHeavy = await readHeavyDb();
      try {
        await replaceDb(payload.data.indexedDb,payload.data.heavyDb || []);
        const deviceState=Object.fromEntries(['sehviaLicenseCodeV1','sehviaDeviceIdV1','sehviaDeviceNameV1','sehviaDeviceRegistryV1','sehviaSetupCompleteV1','sehviaPinConfigV1'].filter(key=>previousLocal[key]).map(key=>[key,previousLocal[key]]));
        replaceLocal({ ...payload.data.localStorage, ...deviceState, [CATALOG_KEY]: JSON.stringify(payload.data.catalog), [LAST_KEY]: payload.createdAt });
      } catch (error) {
        try { await replaceDb(previousDb,previousHeavy); replaceLocal(previousLocal); }
        catch (rollbackError) { throw new Error('Wiederherstellung fehlgeschlagen; auch die Rücknahme war nicht vollständig: ' + rollbackError.message); }
        throw error;
      }
      const result = '✓ Datensicherung eingespielt: ' + summary.customers + ' Kunden und ' + summary.orders + ' Aufträge.';
      try { sessionStorage.setItem('sehviaBackupRestoreResultV1', result); } catch {}
      status(result + ' App wird neu geladen.');
      location.reload();
    } catch (error) { status('Wiederherstellung fehlgeschlagen: ' + error.message, true); }
    finally { busy = false; $('fullBackupFile').value = ''; }
  }
  function init() {
    try {
      const snapshot = JSON.parse(localStorage.getItem(CATALOG_KEY) || 'null');
      if (snapshot && Array.isArray(snapshot.lensCatalog) && Array.isArray(snapshot.brandProducts)) {
        lensCatalog.splice(0, lensCatalog.length, ...snapshot.lensCatalog);
        brandProducts.splice(0, brandProducts.length, ...snapshot.brandProducts);
        if (typeof filterLensCatalog === 'function') filterLensCatalog();
      }
    } catch (error) { console.warn('Glaskatalog-Snapshot konnte nicht angewendet werden.', error); }
    const nav = document.querySelector('.nav');
    const main = document.querySelector('main');
    if (nav && main && !$('settings')) {
      const button = document.createElement('button');
      button.type = 'button'; button.dataset.panel = 'settings'; button.textContent = '⚙ Einstellungen';
      button.onclick = () => show('settings');
      nav.append(button);
      const panel = document.createElement('section');
      panel.className = 'panel'; panel.id = 'settings'; panel.hidden = true;
      panel.innerHTML = '<h1>Einstellungen · Datensicherung</h1><div class="notice">Die Komplettsicherung enthält Kunden-, Gesundheits- und Rechnungsdaten. Bitte nur an einem geschützten Ort speichern. Papierkram- und Cloud-Zugangsdaten werden aus Sicherheitsgründen ausgelassen und müssen auf dem neuen Tablet neu eingegeben werden.</div><div class="backup-card" id="fullBackupStatus" role="status"></div><div class="actions"><button type="button" class="btn primary" id="fullBackupCreate">Komplettsicherung für neues Tablet erstellen (.json)</button><button type="button" class="btn secondary" id="fullBackupRestore">Komplettsicherung wiederherstellen</button><button type="button" class="btn secondary" id="fullBackupShare">Per Android teilen</button><input type="file" id="fullBackupFile" accept=".json,application/json" hidden></div>';
      main.append(panel);
      if (!window.AndroidBridge?.shareBackup) $('fullBackupShare').hidden = true;
    }
    if($('fullBackupCreate')&&!$('fullBackupPassword')){const field=document.createElement('label');field.className='field';field.innerHTML='Optionales Passwort für verschlüsseltes JSON-Backup (mindestens 12 Zeichen)<input id="fullBackupPassword" type="password" autocomplete="new-password" placeholder="Leer lassen für unverschlüsselte Sicherung"><small>Das Passwort wird nicht gespeichert und kann nicht wiederhergestellt werden.</small>';$('fullBackupCreate').closest('.actions')?.before(field)}
    $('fullBackupCreate')?.addEventListener('click', () => exportBackup(false));
    $('fullBackupShare')?.addEventListener('click', () => exportBackup(true));
    $('fullBackupRestore')?.addEventListener('click', () => { const input=$('fullBackupFile'); if(input){input.value='';input.click()} });
    $('fullBackupFile')?.addEventListener('change', event => restoreFile(event.target.files?.[0]));
    lastBackupStatus();
    try { const restored=sessionStorage.getItem('sehviaBackupRestoreResultV1'); if(restored){sessionStorage.removeItem('sehviaBackupRestoreResultV1');status(restored)} } catch {}
    const style=document.createElement('style');style.textContent='#sehviaBackupReminder{padding:14px 20px;background:#fff1c9;color:#563900;border:2px solid #dda626;line-height:1.5}#sehviaBackupReminder[hidden]{display:none!important}#sehviaBackupReminder .actions{display:flex;gap:10px;flex-wrap:wrap;margin-top:10px}#sehviaBackupReminder button{min-height:44px}';document.head.append(style);
    setTimeout(refreshBackupReminder,0);
    window.addEventListener('sehvia-backup-data-changed',refreshBackupReminder);
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshBackupReminder()});
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true }); else init();
  window.SehViaFullBackup = { validate, createPayload, dataSummary, exportBackup, refreshBackupReminder };
})();
