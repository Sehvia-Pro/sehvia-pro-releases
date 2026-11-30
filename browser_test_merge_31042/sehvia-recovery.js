/*
 * SehVia safe local recovery mode.
 *
 * This file deliberately performs no network request and never restores data
 * automatically.  Its only automatic write is a create-once snapshot in a
 * separate IndexedDB key.  An order restore requires an export plus explicit
 * confirmation in the recovery overlay.
 */
(function installSehviaRecovery(global) {
  'use strict';

  const RECOVERY_VERSION = 'sehvia-recovery-v1';
  const DB_NAME = 'SehViaHausbesuchDB';
  const DB_STORE = 'kv';
  const SNAPSHOT_KEY = 'sehviaRecoveryPre31046V1';
  const RESOLVE_KEY = 'sehviaRecoveryResolved31046V1';
  const EXPLICIT_REQUEST_KEY = 'sehviaRecoveryExplicitRequest31057V1';
  const RESTORE_DONE_KEY = 'sehviaRecoveryRestoreDone31046V1';
  const EXPORT_PROOF_KEY = 'sehviaRecoveryExportReceipt31047V1';
  const PENDING_EXPORT_KEY = 'sehviaRecoveryPendingExport31047V1';
  const ONEDRIVE_CONFIG_KEY = 'sehviaOneDriveConfigV1';
  const TOMBSTONES_KEY = 'sehviaOneDriveDeletedOrdersV1';
  const PAPIERKRAM_REPORT_KEY = 'sehviaPapierkramImportReportV1';
  const LEGACY_COMPLETED_KEY = 'sehviaCompletedOrders';
  const LEGACY_V23_KEY = 'sehviaV23_orders';
  const CUSTOMER_MASTER_KEY = 'sehviaCustomerMastersV1';
  const guardedTasks = new Set([
    'onedrive',
    'onedrivesync',
    'initialonedrivesync',
    'scheduledonedrivesync',
    'checkappupdate',
    'papierkrammigration',
    'customermasterlifecycle',
    'startupautosave'
  ]);

  // The resolve key is unique to this recovery release. These markers are
  // intentionally resolved before any asynchronous work. The host page uses
  // them to stop startup migration/autosave/cloud paths.
  let recoveryActive = readLocalRaw(EXPLICIT_REQUEST_KEY) === '1' && readLocalRaw(RESOLVE_KEY) !== '1';
  global.SEHVIA_RECOVERY_MODE = recoveryActive;
  global.SEHVIA_RECOVERY_MARKER = RECOVERY_VERSION;
  global.SEHVIA_RECOVERY_RESOLVE_KEY = RESOLVE_KEY;
  global.__sehviaRecoveryBlocksNetwork = recoveryActive;

  function readLocalRaw(key) {
    try { return global.localStorage ? global.localStorage.getItem(key) : null; }
    catch (_) { return null; }
  }

  const preflightCapture = Object.freeze({
    capturedAt: new Date().toISOString(),
    legacyCompletedRaw: readLocalRaw(LEGACY_COMPLETED_KEY),
    legacyV23Raw: readLocalRaw(LEGACY_V23_KEY),
    customerMastersRaw: readLocalRaw(CUSTOMER_MASTER_KEY),
    tombstonesRaw: readLocalRaw(TOMBSTONES_KEY),
    papierkramReportRaw: readLocalRaw(PAPIERKRAM_REPORT_KEY)
  });

  function normalizeTaskName(value) {
    return String(value || '').toLocaleLowerCase('de').replace(/[^a-z0-9]+/g, '');
  }

  function shouldBlock(task) {
    return recoveryActive && guardedTasks.has(normalizeTaskName(task));
  }

  global.sehviaRecoveryShouldBlock = shouldBlock;

  const state = {
    phase: 'waiting',
    started: false,
    busy: false,
    storageReady: !!global.sehviaStorageReady,
    domReady: typeof document !== 'undefined' && document.readyState !== 'loading',
    inventory: null,
    snapshot: null,
    snapshotCreated: false,
    snapshotVerified: false,
    snapshotError: '',
    exportedAt: '',
    exportBinding: null,
    exportConfirmedThisSession: false,
    confirmationOpen: false,
    confirmationChecked: false,
    confirmationPhrase: '',
    restoredAt: safeParse(readLocalRaw(RESTORE_DONE_KEY), null)?.restoredAt || '',
    restoreResult: safeParse(readLocalRaw(RESTORE_DONE_KEY), null),
    error: ''
  };
  let adapters = {};
  let inventoryPromise = null;
  let resolveInventory;
  const nativeSaveRequests = new Map();
  const inventoryReady = new Promise(resolve => { resolveInventory = resolve; });

  const previousNativeSaveResult = global.sehviaNativeSaveTextResult;
  global.sehviaNativeSaveTextResult = function sehviaNativeSaveTextResult(requestId, saved, message) {
    const normalizedRequestId = String(requestId || '');
    const pending = nativeSaveRequests.get(normalizedRequestId);
    if (pending) {
      nativeSaveRequests.delete(normalizedRequestId);
      clearTimeout(pending.timer);
      clearPendingNativeExport(normalizedRequestId);
      if (saved) pending.resolve(true);
      else pending.reject(new Error(message || 'Die Rettungsdatei wurde nicht gespeichert.'));
    } else {
      const recovered = safeParse(readLocalRaw(PENDING_EXPORT_KEY), null);
      if (recovered && recovered.requestId === normalizedRequestId) {
        clearPendingNativeExport(normalizedRequestId);
        const binding = recovered.binding && typeof recovered.binding === 'object' ? recovered.binding : null;
        if (saved && binding && binding.format === 'sehvia-recovery-export-receipt-v1') {
          state.exportedAt = String(binding.confirmedAt || '');
          state.exportBinding = clone(binding);
          state.exportConfirmedThisSession = true;
          rememberExportProof(binding);
          state.error = '';
          if (state.phase === 'exporting' || state.phase === 'waiting') state.phase = state.restoredAt ? 'restored' : 'ready';
          renderOverlay();
        } else if (!saved) {
          state.error = message || 'Die Rettungsdatei wurde nicht gespeichert.';
          renderOverlay();
        }
      }
    }
    if (typeof previousNativeSaveResult === 'function') {
      try { previousNativeSaveResult(requestId, saved, message); } catch (_) {}
    }
  };

  function clearPendingNativeExport(requestId) {
    try {
      const current = safeParse(readLocalRaw(PENDING_EXPORT_KEY), null);
      if (!requestId || !current || current.requestId === String(requestId)) global.localStorage.removeItem(PENDING_EXPORT_KEY);
    } catch (_) {}
  }

  function clone(value) {
    if (value == null) return value;
    if (typeof global.structuredClone === 'function') {
      try { return global.structuredClone(value); }
      catch (_) {}
    }
    return JSON.parse(JSON.stringify(value));
  }

  function safeParse(raw, fallback) {
    if (raw == null || raw === '') return fallback;
    try { return JSON.parse(raw); }
    catch (_) { return fallback; }
  }

  function arrayValue(value) {
    return Array.isArray(value) ? value : [];
  }

  function objectValue(value) {
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  }

  function orderFields(order) {
    return objectValue(order && order.data && order.data.fields);
  }

  function isTrash(order) {
    return !!(order && ((order.recycleBin && order.recycleBin.deletedAt) || (order.trash && order.trash.deletedAt)));
  }

  function fnv1a(value) {
    const text = String(value || '');
    let hash = 2166136261;
    for (let index = 0; index < text.length; index += 1) {
      hash ^= text.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    return ('00000000' + (hash >>> 0).toString(16)).slice(-8);
  }

  function stableStringify(value) {
    const seen = new WeakSet();
    const normalize = input => {
      if (input == null || typeof input !== 'object') return input;
      if (seen.has(input)) return '[circular]';
      seen.add(input);
      if (Array.isArray(input)) return input.map(normalize);
      const result = {};
      Object.keys(input).sort().forEach(key => { result[key] = normalize(input[key]); });
      return result;
    };
    return JSON.stringify(normalize(value));
  }

  function exportPhase() {
    return state.restoreResult && state.restoredAt ? 'post-restore' : 'pre-restore';
  }

  function clearExportProof() {
    try { global.localStorage.removeItem(EXPORT_PROOF_KEY); } catch (_) {}
  }

  async function sha256Hex(value) {
    if (!global.crypto || !global.crypto.subtle || typeof global.TextEncoder !== 'function') return '';
    try {
      const bytes = new global.TextEncoder().encode(String(value == null ? '' : value));
      const digest = await global.crypto.subtle.digest('SHA-256', bytes);
      return Array.from(new Uint8Array(digest)).map(byte => byte.toString(16).padStart(2, '0')).join('');
    } catch (_) {
      return '';
    }
  }

  function recoveryRelevantInventory(inventory) {
    const source = inventory || {};
    const idb = source.idb || {};
    const local = source.local || {};
    const legacy = local.legacy || {};
    const legacyRaw = legacy.raw || {};
    const localCustomers = local.customers || {};
    const customerRaw = localCustomers.raw || {};
    return {
      idb: {
        orders: clone(arrayValue(idb.orders)),
        draft: clone(idb.draft == null ? null : idb.draft),
        backups: clone(objectValue(idb.backups))
      },
      runtimeRaw: clone(arrayValue(source.runtime && source.runtime.raw)),
      runtimeCustomers: clone(arrayValue(source.customers)),
      legacy: {
        completed: clone(arrayValue(legacyRaw.currentCompleted == null ? legacy.initialCompleted : legacy.currentCompleted)),
        v23: clone(arrayValue(legacyRaw.currentV23 == null ? legacy.initialV23 : legacy.currentV23))
      },
      localCustomers: clone(arrayValue(customerRaw.current == null ? localCustomers.initial : localCustomers.current)),
      tombstones: clone(local.tombstones || {}),
      papierkramReport: clone(local.papierkramReport || null),
      papierkram: clone(source.papierkram || {})
    };
  }

  async function createExportBinding(inventory, confirmedAt, fileName, exportId) {
    if (!state.snapshotVerified || !state.snapshot) return null;
    const snapshotSha256 = await sha256Hex(stableStringify(state.snapshot));
    const inventorySha256 = await sha256Hex(stableStringify(recoveryRelevantInventory(inventory)));
    if (!snapshotSha256 || !inventorySha256) return null;
    const phase = exportPhase();
    const restoreResultSha256 = phase === 'post-restore'
      ? await sha256Hex(stableStringify(state.restoreResult || {}))
      : '';
    if (phase === 'post-restore' && !restoreResultSha256) return null;
    return {
      format: 'sehvia-recovery-export-receipt-v1',
      recoveryVersion: RECOVERY_VERSION,
      snapshotKey: SNAPSHOT_KEY,
      snapshotSha256,
      inventorySha256,
      phase,
      generation: phase === 'pre-restore' ? 'pre:' + snapshotSha256 : 'post:' + restoreResultSha256,
      restoreResultSha256,
      restoredAt: state.restoredAt || '',
      exportId: String(exportId || ''),
      fileName: String(fileName || ''),
      confirmedAt: String(confirmedAt || '')
    };
  }

  function sameExportBinding(actual, expected) {
    if (!actual || !expected) return false;
    return [
      'format', 'recoveryVersion', 'snapshotKey', 'snapshotSha256', 'inventorySha256',
      'phase', 'generation', 'restoreResultSha256', 'restoredAt', 'exportId', 'fileName', 'confirmedAt'
    ].every(key => String(actual[key] || '') === String(expected[key] || ''));
  }

  function exportBindingTimeIsValid(binding) {
    const confirmed = Date.parse(binding && binding.confirmedAt || '');
    const snapshotCreated = Date.parse(state.snapshot && state.snapshot.createdAt || '');
    if (!Number.isFinite(confirmed) || (Number.isFinite(snapshotCreated) && confirmed < snapshotCreated)) return false;
    if (binding.phase !== 'post-restore') return true;
    const restored = Date.parse(state.restoredAt || '');
    return Number.isFinite(restored) && confirmed >= restored;
  }

  function rememberExportProof(binding) {
    if (!binding) return false;
    try {
      global.localStorage.setItem(EXPORT_PROOF_KEY, JSON.stringify(binding));
      return true;
    } catch (_) {
      return false;
    }
  }

  async function restoreValidExportProof(inventory) {
    if (!state.snapshotVerified || !state.snapshot) return false;
    const stored = safeParse(readLocalRaw(EXPORT_PROOF_KEY), null);
    const candidate = stored || state.exportBinding;
    if (!candidate) {
      if (state.exportConfirmedThisSession && state.exportedAt) return true;
      state.exportedAt = '';
      return false;
    }
    const expected = await createExportBinding(
      inventory,
      candidate.confirmedAt,
      candidate.fileName,
      candidate.exportId
    );
    const valid = !!expected && sameExportBinding(candidate, expected) && exportBindingTimeIsValid(candidate);
    if (!valid) {
      state.exportedAt = '';
      state.exportBinding = null;
      state.exportConfirmedThisSession = false;
      if (stored) clearExportProof();
      return false;
    }
    state.exportedAt = String(candidate.confirmedAt);
    state.exportBinding = clone(candidate);
    return true;
  }

  function comparableOrder(order) {
    const copy = clone(order || {});
    [
      'updatedAt',
      'restoredAt',
      'recoveryRestoredAt',
      'sehviaRecovery',
      'sehviaRecoveryConflict'
    ].forEach(key => { delete copy[key]; });
    return stableStringify(copy);
  }

  function derivedOrderId(order, sourceName, index) {
    const explicit = order && order.id;
    if (explicit != null && String(explicit).trim()) return String(explicit);
    const fields = orderFields(order);
    const basis = [
      fields.papierkramInvoiceFile,
      fields.papierkramInvoiceGroup,
      fields.orderNo,
      fields.customerNo,
      fields.date,
      fields.firstName,
      fields.lastName,
      sourceName,
      index
    ].filter(value => value != null && String(value).trim()).join('|');
    return 'recovered-' + fnv1a(basis || (sourceName + '|' + index + '|' + stableStringify(order)));
  }

  function openExistingDb() {
    return new Promise((resolve, reject) => {
      if (!global.indexedDB) {
        reject(new Error('IndexedDB ist nicht verfügbar.'));
        return;
      }
      let upgraded = false;
      const request = global.indexedDB.open(DB_NAME);
      request.onupgradeneeded = () => {
        upgraded = true;
        try { request.transaction.abort(); } catch (_) {}
      };
      request.onsuccess = () => {
        const db = request.result;
        if (upgraded || !db.objectStoreNames.contains(DB_STORE)) {
          try { db.close(); } catch (_) {}
          reject(new Error('Die vorhandene SehVia-Datenbank wurde nicht gefunden.'));
          return;
        }
        resolve(db);
      };
      request.onerror = () => reject(request.error || new Error('IndexedDB konnte nicht geöffnet werden.'));
      request.onblocked = () => reject(new Error('IndexedDB ist vorübergehend blockiert.'));
    });
  }

  function readAllEntries(db) {
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(DB_STORE, 'readonly');
      const store = transaction.objectStore(DB_STORE);
      if (typeof store.getAll === 'function') {
        const request = store.getAll();
        request.onsuccess = () => resolve(arrayValue(request.result));
        request.onerror = () => reject(request.error || transaction.error);
        return;
      }
      const entries = [];
      const request = store.openCursor();
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) { resolve(entries); return; }
        entries.push(cursor.value);
        cursor.continue();
      };
      request.onerror = () => reject(request.error || transaction.error);
    });
  }

  async function readIdbInventory() {
    const db = await openExistingDb();
    try {
      const records = await readAllEntries(db);
      const values = new Map(records.map(record => [String(record && record.key), record && record.value]));
      const backups = {};
      records.forEach(record => {
        const key = String(record && record.key || '');
        if (key !== SNAPSHOT_KEY && /backup|sicher/i.test(key)) backups[key] = clone(record.value);
      });
      return {
        orders: clone(arrayValue(values.get('orders'))),
        draft: clone(values.get('draft') == null ? null : values.get('draft')),
        lastBackupAt: values.get('lastBackupAt') || '',
        backups,
        entrySummary: records.map(record => ({
          key: String(record && record.key || ''),
          kind: Array.isArray(record && record.value) ? 'array' : typeof (record && record.value),
          count: Array.isArray(record && record.value) ? record.value.length : null
        }))
      };
    } finally {
      db.close();
    }
  }

  function putIfAbsent(key, value) {
    return openExistingDb().then(db => new Promise((resolve, reject) => {
      const transaction = db.transaction(DB_STORE, 'readwrite');
      const store = transaction.objectStore(DB_STORE);
      const request = store.get(key);
      let result;
      request.onsuccess = () => {
        if (request.result && request.result.value != null) {
          result = { value: request.result.value, created: false };
          return;
        }
        result = { value, created: true };
        store.put({ key, value });
      };
      request.onerror = () => reject(request.error || transaction.error);
      transaction.oncomplete = () => { db.close(); resolve(result); };
      transaction.onerror = () => { db.close(); reject(transaction.error || new Error('Snapshot konnte nicht gespeichert werden.')); };
      transaction.onabort = () => { db.close(); reject(transaction.error || new Error('Snapshot-Speicherung wurde abgebrochen.')); };
    }));
  }

  function writeIdbOrders(orders) {
    return openExistingDb().then(db => new Promise((resolve, reject) => {
      const transaction = db.transaction(DB_STORE, 'readwrite');
      transaction.objectStore(DB_STORE).put({ key: 'orders', value: clone(orders) });
      transaction.oncomplete = () => { db.close(); resolve(); };
      transaction.onerror = () => { db.close(); reject(transaction.error || new Error('Aufträge konnten nicht gespeichert werden.')); };
      transaction.onabort = () => { db.close(); reject(transaction.error || new Error('Auftragsspeicherung wurde abgebrochen.')); };
    }));
  }

  function currentLocalSources() {
    const initialCompleted = safeParse(preflightCapture.legacyCompletedRaw, []);
    const initialV23 = safeParse(preflightCapture.legacyV23Raw, []);
    const currentCompletedRaw = readLocalRaw(LEGACY_COMPLETED_KEY);
    const currentV23Raw = readLocalRaw(LEGACY_V23_KEY);
    const initialTombstones = objectValue(safeParse(preflightCapture.tombstonesRaw, {}));
    const currentTombstones = objectValue(safeParse(readLocalRaw(TOMBSTONES_KEY), {}));
    const currentCustomerMastersRaw = readLocalRaw(CUSTOMER_MASTER_KEY);
    return {
      legacy: {
        initialCompleted: clone(arrayValue(initialCompleted)),
        initialV23: clone(arrayValue(initialV23)),
        currentCompleted: clone(arrayValue(safeParse(currentCompletedRaw, []))),
        currentV23: clone(arrayValue(safeParse(currentV23Raw, []))),
        raw: {
          initialCompleted: preflightCapture.legacyCompletedRaw,
          initialV23: preflightCapture.legacyV23Raw,
          currentCompleted: currentCompletedRaw,
          currentV23: currentV23Raw
        }
      },
      customers: {
        initial: clone(arrayValue(safeParse(preflightCapture.customerMastersRaw, []))),
        current: clone(arrayValue(safeParse(currentCustomerMastersRaw, []))),
        raw: {
          initial: preflightCapture.customerMastersRaw,
          current: currentCustomerMastersRaw
        }
      },
      tombstones: { ...initialTombstones, ...currentTombstones },
      papierkramReport: clone(
        global.sehviaPapierkramMigrationReport ||
        safeParse(readLocalRaw(PAPIERKRAM_REPORT_KEY), null) ||
        safeParse(preflightCapture.papierkramReportRaw, null)
      )
    };
  }

  function embeddedPapierkram() {
    const source = global.SEHVIA_PAPIERKRAM_IMPORT;
    const orders = clone(arrayValue(source && source.orders));
    return {
      version: source && source.version || '',
      audit: clone(source && source.audit || null),
      contactCount: arrayValue(source && source.contacts).length,
      orderCount: orders.length,
      orderIds: orders.map((order, index) => derivedOrderId(order, 'papierkram', index)),
      orders
    };
  }

  async function runtimeOrders() {
    let raw = null;
    if (typeof adapters.readRawOrders === 'function') {
      try { raw = await adapters.readRawOrders(); } catch (_) {}
    }
    let visible = [];
    try {
      if (typeof global.getOrders === 'function') visible = clone(arrayValue(global.getOrders()));
    } catch (_) {}
    return { raw: clone(arrayValue(raw)), visible };
  }

  async function runtimeCustomers() {
    let customers = null;
    if (typeof adapters.readCustomerMasters === 'function') {
      try { customers = await adapters.readCustomerMasters(); } catch (_) {}
    }
    if (!Array.isArray(customers) && typeof global.loadCustomerMasters === 'function') {
      try { customers = global.loadCustomerMasters(); } catch (_) {}
    }
    return clone(arrayValue(customers));
  }

  function makeSnapshot(inventory) {
    return {
      format: RECOVERY_VERSION,
      immutableKey: SNAPSHOT_KEY,
      createdAt: new Date().toISOString(),
      reason: 'Lokaler Sicherungspunkt vor einer ausdrücklich bestätigten Auftragswiederherstellung',
      sources: {
        idb: clone(inventory.idb),
        runtime: clone(inventory.runtime),
        legacy: clone(inventory.local.legacy),
        customers: {
          local: clone(inventory.local.customers),
          runtime: clone(inventory.customers)
        },
        oneDrive: { deletedOrders: clone(inventory.local.tombstones) },
        papierkram: clone(inventory.papierkram)
      }
    };
  }

  function extractOrders(value, depth) {
    if (depth > 3 || value == null) return [];
    if (Array.isArray(value)) {
      if (!value.length) return [];
      if (value.some(item => item && typeof item === 'object' && (item.id != null || item.data))) return value;
      return [];
    }
    if (typeof value !== 'object') return [];
    for (const key of ['orders', 'completedOrders', 'orderList', 'items']) {
      const found = extractOrders(value[key], depth + 1);
      if (found.length) return found;
    }
    return [];
  }

  function collectCandidateSources(inventory, snapshot) {
    const sources = [];
    const add = (name, orders, priority) => {
      if (Array.isArray(orders) && orders.length) sources.push({ name, orders, priority });
    };
    add('Aktueller IDB-Rohbestand', inventory.idb.orders, 0);
    add('Aktueller Laufzeit-Rohbestand', inventory.runtime.raw, 1);
    add('Aktuell sichtbare Aufträge', inventory.runtime.visible, 2);
    Object.entries(inventory.idb.backups || {}).forEach(([key, value]) => add('IDB-Sicherung ' + key, extractOrders(value, 0), 3));
    add('Beim Start gesicherter V23-Bestand', inventory.local.legacy.initialV23, 4);
    add('Beim Start gesicherter Altbestand', inventory.local.legacy.initialCompleted, 5);
    add('Aktueller V23-Fallback', inventory.local.legacy.currentV23, 6);
    add('Aktueller localStorage-Altbestand', inventory.local.legacy.currentCompleted, 7);

    const snap = snapshot && snapshot.sources || {};
    add('Unveränderlicher Snapshot: IDB', snap.idb && snap.idb.orders, 8);
    add('Unveränderlicher Snapshot: Laufzeit', snap.runtime && snap.runtime.raw, 9);
    Object.entries(snap.idb && snap.idb.backups || {}).forEach(([key, value]) => add('Snapshot-Sicherung ' + key, extractOrders(value, 0), 10));
    add('Unveränderlicher Snapshot: V23', snap.legacy && snap.legacy.initialV23, 11);
    add('Unveränderlicher Snapshot: Altbestand', snap.legacy && snap.legacy.initialCompleted, 12);
    add('Eingebettete Papierkram-Aufträge', inventory.papierkram.orders, 13);
    add('Snapshot: Papierkram-Aufträge', snap.papierkram && snap.papierkram.orders, 14);
    return sources;
  }

  function groupCandidates(inventory, snapshot) {
    const groups = new Map();
    const sources = collectCandidateSources(inventory, snapshot);
    sources.forEach(source => {
      source.orders.forEach((input, index) => {
        if (!input || typeof input !== 'object') return;
        const record = clone(input);
        const id = derivedOrderId(record, source.name, index);
        record.id = record.id == null || String(record.id).trim() === '' ? id : record.id;
        const candidate = {
          id,
          record,
          source: source.name,
          priority: source.priority,
          index,
          comparable: comparableOrder(record)
        };
        if (!groups.has(id)) groups.set(id, []);
        groups.get(id).push(candidate);
      });
    });
    return { groups, sources };
  }

  function restorePreview(inventory, snapshot) {
    const grouped = groupCandidates(inventory, snapshot);
    const currentIds = new Set(arrayValue(inventory.idb.orders).map((order, index) => derivedOrderId(order, 'current', index)));
    let conflicts = 0;
    grouped.groups.forEach(candidates => {
      const distinct = new Set(candidates.map(candidate => candidate.comparable));
      conflicts += Math.max(0, distinct.size - 1);
    });
    const ids = [...grouped.groups.keys()];
    const tombstones = inventory.local.tombstones || {};
    return {
      sourceCount: grouped.sources.length,
      currentRawCount: inventory.idb.orders.length,
      candidateUniqueCount: ids.length,
      missingCount: ids.filter(id => !currentIds.has(id)).length,
      conflictCount: conflicts,
      tombstoneMatches: ids.filter(id => tombstones[id]).length,
      finalMinimumCount: ids.length,
      sources: grouped.sources.map(source => ({ name: source.name, count: source.orders.length }))
    };
  }

  function buildRestoredUnion(inventory, snapshot, restoredAt) {
    const now = restoredAt || new Date().toISOString();
    const { groups } = groupCandidates(inventory, snapshot);
    const output = [];
    const usedIds = new Set();
    const originalIds = new Set();
    let conflictCopies = 0;

    const reserveId = requested => {
      let id = String(requested);
      let suffix = 2;
      while (usedIds.has(id)) { id = String(requested) + '-' + suffix; suffix += 1; }
      usedIds.add(id);
      return id;
    };

    groups.forEach((unsorted, groupId) => {
      const candidates = unsorted.slice().sort((left, right) => left.priority - right.priority || left.index - right.index);
      const distinct = [];
      const signatures = new Set();
      candidates.forEach(candidate => {
        if (signatures.has(candidate.comparable)) return;
        signatures.add(candidate.comparable);
        distinct.push(candidate);
      });
      if (!distinct.length) return;

      const primaryCandidate = distinct[0];
      const primary = clone(primaryCandidate.record);
      const originalUpdatedAt = primary.updatedAt || primary.completedAt || '';
      primary.id = reserveId(groupId);
      primary.restoredAt = now;
      primary.updatedAt = now;
      primary.sehviaRecovery = {
        version: RECOVERY_VERSION,
        restoredAt: now,
        originalId: groupId,
        originalUpdatedAt,
        sources: [...new Set(candidates.map(candidate => candidate.source))],
        quarantinedConflictIds: []
      };
      output.push(primary);
      originalIds.add(groupId);

      distinct.slice(1).forEach(candidate => {
        const conflict = clone(candidate.record);
        const conflictId = reserveId(groupId + '__recovery_conflict_' + fnv1a(candidate.comparable));
        const fields = orderFields(conflict);
        const previousWorkflowStatus = conflict.workflowStatus || fields.workflowStatus || (conflict.status === 'draft' ? 'Entwurf' : 'Auftragsbestätigung');
        const previousStatus = conflict.status || (previousWorkflowStatus === 'Entwurf' ? 'draft' : 'completed');
        conflict.id = conflictId;
        if (!isTrash(conflict)) {
          conflict.recycleBin = {
            deletedAt: now,
            previousStatus,
            previousWorkflowStatus,
            previousFieldsWorkflowStatus: fields.workflowStatus || previousWorkflowStatus,
            recoveryConflict: true
          };
          conflict.status = 'recycle-bin';
          conflict.workflowStatus = 'Papierkorb';
          conflict.workflowStatusUpdatedAt = now;
          fields.workflowStatus = 'Papierkorb';
        }
        conflict.restoredAt = now;
        conflict.updatedAt = now;
        conflict.sehviaRecoveryConflict = {
          version: RECOVERY_VERSION,
          restoredAt: now,
          originalId: groupId,
          source: candidate.source,
          note: 'Abweichende Variante wurde verlustfrei und ohne Statistik-Wirkung im kontrollierten Papierkorb abgelegt.'
        };
        primary.sehviaRecovery.quarantinedConflictIds.push(conflictId);
        output.push(conflict);
        conflictCopies += 1;
      });
    });

    return { orders: output, originalIds: [...originalIds], conflictCopies, restoredAt: now };
  }

  function countInventory(inventory, snapshot) {
    const raw = arrayValue(inventory.idb.orders);
    const preview = restorePreview(inventory, snapshot);
    return {
      raw: raw.length,
      active: raw.filter(order => !isTrash(order)).length,
      trash: raw.filter(isTrash).length,
      visible: inventory.runtime.visible.length,
      legacyCompleted: inventory.local.legacy.initialCompleted.length,
      legacyV23: inventory.local.legacy.initialV23.length,
      customers: Math.max(inventory.local.customers.initial.length, inventory.local.customers.current.length, inventory.customers.length),
      papierkram: inventory.papierkram.orderCount,
      tombstones: Object.keys(inventory.local.tombstones || {}).length,
      ...preview
    };
  }

  async function collectInventory() {
    if (inventoryPromise) return inventoryPromise;
    inventoryPromise = (async () => {
      state.phase = 'inventory';
      const errors = [];
      let idb;
      try { idb = await readIdbInventory(); }
      catch (error) {
        idb = { orders: [], draft: null, lastBackupAt: '', backups: {}, entrySummary: [] };
        errors.push(error && error.message || String(error));
      }
      const local = currentLocalSources();
      const runtime = await runtimeOrders();
      const customers = await runtimeCustomers();
      if (!runtime.raw.length && idb.orders.length) runtime.raw = clone(idb.orders);
      const inventory = {
        collectedAt: new Date().toISOString(),
        idb,
        runtime,
        customers,
        local,
        papierkram: embeddedPapierkram(),
        errors
      };

      const proposed = makeSnapshot(inventory);
      try {
        const stored = await putIfAbsent(SNAPSHOT_KEY, proposed);
        state.snapshot = clone(stored.value);
        state.snapshotCreated = stored.created;
        const valid = state.snapshot && state.snapshot.format === RECOVERY_VERSION && state.snapshot.immutableKey === SNAPSHOT_KEY && state.snapshot.sources && state.snapshot.sources.idb && Array.isArray(state.snapshot.sources.idb.orders);
        if (!valid) throw new Error('Der gespeicherte Recovery-Snapshot hat ein unerwartetes Format.');
        state.snapshotVerified = true;
        state.snapshotError = '';
        await restoreValidExportProof(inventory);
      } catch (error) {
        state.snapshot = proposed;
        state.snapshotCreated = false;
        state.snapshotVerified = false;
        state.snapshotError = error && error.message || String(error);
        errors.push('Dauerhafter Recovery-Snapshot: ' + state.snapshotError);
      }

      inventory.counts = countInventory(inventory, state.snapshot);
      state.inventory = inventory;
      state.phase = 'ready';
      state.error = '';
      renderOverlay();
      resolveInventory(inventory);
      global.dispatchEvent(new CustomEvent('sehvia-recovery-ready', { detail: clone(inventory.counts) }));
      return inventory;
    })().catch(error => {
      state.phase = 'error';
      state.error = error && error.message || String(error);
      renderOverlay();
      throw error;
    });
    return inventoryPromise;
  }

  function downloadJson(name, value) {
    const content = JSON.stringify(value, null, 2);
    if (global.AndroidBridge && typeof global.AndroidBridge.saveTextWithCallback === 'function') {
      const requestId = 'sehvia-recovery-' + Date.now() + '-' + Math.random().toString(16).slice(2);
      return new Promise((resolve, reject) => {
        const pendingRecord = {
          format: 'sehvia-recovery-pending-export-v1',
          requestId,
          createdAt: new Date().toISOString(),
          fileName: String(name || ''),
          binding: clone(value && value.exportBinding || null)
        };
        try { global.localStorage.setItem(PENDING_EXPORT_KEY, JSON.stringify(pendingRecord)); } catch (_) {}
        const timer = setTimeout(() => {
          nativeSaveRequests.delete(requestId);
          reject(new Error('Die Speicherung der Rettungsdatei wurde nicht bestätigt. Bitte erneut exportieren.'));
        }, 300000);
        nativeSaveRequests.set(requestId, { resolve, reject, timer });
        try { global.AndroidBridge.saveTextWithCallback(requestId, name, 'application/json;charset=utf-8', content); }
        catch (error) {
          clearTimeout(timer);
          nativeSaveRequests.delete(requestId);
          clearPendingNativeExport(requestId);
          reject(error);
        }
      });
    }
    if (global.AndroidBridge && typeof global.AndroidBridge.saveText === 'function') {
      return Promise.reject(new Error('Diese App-Version kann das erfolgreiche Speichern der Rettungsdatei nicht bestätigen. Bitte das Recovery-Update erneut installieren.'));
    }
    const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 1500);
    return Promise.resolve(true);
  }

  async function exportRecovery() {
    if (state.busy) throw new Error('Ein Recovery-Vorgang läuft bereits.');
    inventoryPromise = null;
    const inventory = await collectInventory();
    const exportedAt = new Date().toISOString();
    const fileName = 'SehVia-Datenrettung-' + exportedAt.replace(/[:.]/g, '-') + '.json';
    const exportId = 'sehvia-export-' + Date.now() + '-' + Math.random().toString(16).slice(2);
    const binding = await createExportBinding(inventory, exportedAt, fileName, exportId);
    const payload = {
      format: 'sehvia-recovery-export-v1',
      exportedAt,
      automaticRestorePerformed: false,
      guardsRemainActive: true,
      exportBinding: clone(binding),
      immutableSnapshot: clone(state.snapshot),
      currentInventory: clone(inventory),
      restorePreview: restorePreview(inventory, state.snapshot)
    };
    state.busy = true;
    state.phase = 'exporting';
    renderOverlay();
    try {
      await downloadJson(fileName, payload);
      state.exportedAt = exportedAt;
      state.exportBinding = clone(binding);
      state.exportConfirmedThisSession = true;
      if (binding) rememberExportProof(binding);
      state.phase = state.restoredAt ? 'restored' : 'ready';
      return payload;
    } finally {
      state.busy = false;
      renderOverlay();
    }
  }

  async function writeRawOrders(orders) {
    if (typeof adapters.writeRawOrders === 'function') {
      await adapters.writeRawOrders(clone(orders));
      return 'adapter';
    }
    if (typeof global.saveOrders === 'function') {
      global.__sehviaCloudMergeRaw = true;
      try { await global.saveOrders(clone(orders)); }
      finally { global.__sehviaCloudMergeRaw = false; }
      return 'saveOrders';
    }
    await writeIdbOrders(orders);
    return 'idb-direct';
  }

  function removeMatchingTombstones(ids) {
    const before = objectValue(safeParse(readLocalRaw(TOMBSTONES_KEY), {}));
    const after = { ...before };
    let removed = 0;
    ids.forEach(id => {
      if (!Object.prototype.hasOwnProperty.call(after, String(id))) return;
      delete after[String(id)];
      removed += 1;
    });
    try { global.localStorage.setItem(TOMBSTONES_KEY, JSON.stringify(after)); }
    catch (error) { return { removed: 0, error: error && error.message || String(error), before, after: before }; }
    return { removed, error: '', before, after };
  }

  async function performRestore(confirmation) {
    if (state.busy) throw new Error('Die Wiederherstellung läuft bereits.');
    const approval = restoreConfirmationStatus(confirmation);
    if (!approval.exportReady) throw new Error('Bitte zuerst die Rettungsdatei als JSON speichern und den erfolgreichen Export abwarten.');
    if (!approval.checked) throw new Error('Bitte das Kontrollkästchen zur ausdrücklichen Wiederherstellung aktivieren.');
    if (!approval.phraseReady) throw new Error('Bitte exakt WIEDERHERSTELLEN in das Bestätigungsfeld eingeben.');
    state.busy = true;
    state.phase = 'restoring';
    state.error = '';
    renderOverlay();
    try {
      // Re-read current data immediately before the explicit write.  The first
      // snapshot remains immutable and is never replaced. The export receipt
      // is checked again against this fresh, complete inventory.
      inventoryPromise = null;
      const inventory = await collectInventory();
      const currentApproval = restoreConfirmationStatus(confirmation);
      if (!currentApproval.exportReady) {
        throw new Error('Der lokale Datenbestand hat sich seit dem Export geändert. Bitte die Rettungsdatei erneut exportieren.');
      }
      const result = buildRestoredUnion(inventory, state.snapshot, new Date().toISOString());
      if (!result.orders.length) throw new Error('Es wurden keine wiederherstellbaren Auftragsdaten gefunden.');
      const writer = await writeRawOrders(result.orders);
      const tombstones = removeMatchingTombstones([...result.originalIds, ...result.orders.map(order => String(order.id))]);
      if (typeof adapters.refresh === 'function') {
        try { await adapters.refresh(); } catch (_) {}
      } else {
        ['renderOrders', 'renderCustomerHistory', 'renderCustomerOrdersSummary', 'renderBusinessCenter', 'renderDashboard'].forEach(name => {
          try { if (typeof global[name] === 'function') global[name](); } catch (_) {}
        });
      }
      state.restoredAt = result.restoredAt;
      const preRestoreExportedAt = state.exportedAt;
      state.restoreResult = {
        restoredAt: result.restoredAt,
        preRestoreExportedAt,
        orderCount: result.orders.length,
        conflictCopies: result.conflictCopies,
        tombstonesRemoved: tombstones.removed,
        tombstoneError: tombstones.error,
        writer,
        cloudSyncStillBlocked: true
      };
      try { global.localStorage.setItem(RESTORE_DONE_KEY, JSON.stringify(state.restoreResult)); }
      catch (_) {}
      // Require a second, natively confirmed export of the restored raw state
      // before recovery mode can be resolved.
      state.exportedAt = '';
      state.exportBinding = null;
      state.exportConfirmedThisSession = false;
      clearExportProof();
      state.confirmationOpen = false;
      state.confirmationChecked = false;
      state.confirmationPhrase = '';
      state.phase = 'restored';
      state.inventory = {
        ...inventory,
        idb: { ...inventory.idb, orders: clone(result.orders) },
        runtime: { raw: clone(result.orders), visible: result.orders.filter(order => !isTrash(order)) }
      };
      state.inventory.local = currentLocalSources();
      state.inventory.counts = countInventory(state.inventory, state.snapshot);
      inventoryPromise = null;
      renderOverlay();
      global.dispatchEvent(new CustomEvent('sehvia-recovery-restored', { detail: clone(state.restoreResult) }));
      return clone(state.restoreResult);
    } catch (error) {
      state.phase = 'ready';
      state.error = error && error.message || String(error);
      renderOverlay();
      throw error;
    } finally {
      state.busy = false;
      renderOverlay();
    }
  }

  function restoreConfirmationStatus(confirmation) {
    const value = confirmation && typeof confirmation === 'object' ? confirmation : {};
    const phrase = String(value.phrase || '').trim().toLocaleUpperCase('de');
    const result = {
      exportReady: !!state.exportedAt,
      checked: value.checked === true,
      phraseReady: phrase === 'WIEDERHERSTELLEN'
    };
    result.ready = result.exportReady && result.checked && result.phraseReady;
    return result;
  }

  async function continueLocally(options) {
    if (state.busy) throw new Error('Ein Recovery-Vorgang läuft bereits.');
    if (!state.restoreResult || !state.restoredAt) throw new Error('Der lokale Auftragsbestand wurde noch nicht wiederhergestellt.');
    if (!state.exportedAt) throw new Error('Bitte vor dem lokalen Normalbetrieb noch einmal eine Rettungsdatei exportieren.');
    state.busy = true;
    state.error = '';
    renderOverlay();
    try {
      inventoryPromise = null;
      await collectInventory();
      if (!state.exportedAt) {
        throw new Error('Der lokale Datenbestand hat sich seit dem zweiten Export geändert. Bitte erneut exportieren.');
      }
      const config = objectValue(safeParse(readLocalRaw(ONEDRIVE_CONFIG_KEY), {}));
      config.autoSync = false;
      global.localStorage.setItem(ONEDRIVE_CONFIG_KEY, JSON.stringify(config));
      global.localStorage.setItem(RESOLVE_KEY, '1');
      clearExportProof();
      recoveryActive = false;
      global.SEHVIA_RECOVERY_MODE = false;
      global.__sehviaRecoveryBlocksNetwork = false;
      disableRecoverySurfaces();
      if (typeof document !== 'undefined' && document.documentElement) {
        document.documentElement.dataset.sehviaRecoveryMode = 'false';
        document.documentElement.dataset.sehviaRecoveryResolved = 'true';
      }
      const result = { resolved: true, oneDriveAutoSync: false, resolveKey: RESOLVE_KEY };
      if (!options || options.reload !== false) global.location.reload();
      return result;
    } catch (error) {
      state.error = error && error.message || String(error);
      throw error;
    } finally {
      state.busy = false;
      if (recoveryActive) renderOverlay();
    }
  }

  function html(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, character => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[character]));
  }

  function setRecoveryOverlayVisible(overlay, visible) {
    if (!overlay) return;
    overlay.hidden = !visible;
    overlay.setAttribute('aria-hidden', visible ? 'false' : 'true');
    overlay.style.display = visible ? 'block' : 'none';
    overlay.style.pointerEvents = visible ? 'auto' : 'none';
  }

  function disableRecoverySurfaces() {
    if (typeof document === 'undefined') return;
    const overlay = document.querySelector('#sehviaRecoveryOverlay');
    const opener = document.querySelector('#sehviaRecoveryOpen');
    setRecoveryOverlayVisible(overlay, false);
    if (opener) {
      opener.hidden = true;
      opener.style.display = 'none';
      opener.style.pointerEvents = 'none';
    }
  }

  function ensureOverlay() {
    if (typeof document === 'undefined' || !document.body) return null;
    let overlay = document.querySelector('#sehviaRecoveryOverlay');
    if (!recoveryActive) {
      disableRecoverySurfaces();
      return null;
    }
    if (overlay) return overlay;
    const style = document.createElement('style');
    style.id = 'sehvia-recovery-style';
    style.textContent = `
      #sehviaRecoveryOverlay{position:fixed;inset:0;z-index:2147483000;background:rgba(13,30,29,.78);padding:16px;overflow:auto;font:15px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif;color:#172321}
      #sehviaRecoveryOverlay[hidden],#sehviaRecoveryOpen[hidden]{display:none!important;pointer-events:none!important}
      #sehviaRecoveryDialog{width:min(980px,100%);margin:0 auto;background:#fff;border:3px solid #0a5d56;border-radius:18px;box-shadow:0 24px 70px #0007;padding:20px}
      #sehviaRecoveryDialog h1{margin:0 0 6px;color:#0a5d56;font-size:1.55rem}#sehviaRecoveryDialog h2{font-size:1.05rem;margin:18px 0 8px}
      .sehvia-recovery-warning{background:#fff4d7;border:1px solid #d69c24;border-radius:12px;padding:12px}.sehvia-recovery-ok{background:#e8f7f1;border:1px solid #2b8c72;border-radius:12px;padding:12px}.sehvia-recovery-error{background:#fff0f0;border:1px solid #b84040;border-radius:12px;padding:12px;color:#7e1717}
      .sehvia-recovery-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:9px;margin:14px 0}.sehvia-recovery-card{border:1px solid #d7dfdc;border-radius:11px;padding:10px;background:#f7faf9}.sehvia-recovery-card strong{display:block;font-size:1.35rem;color:#0a5d56}.sehvia-recovery-card span{font-size:.79rem;color:#53615e}
      .sehvia-recovery-table{width:100%;border-collapse:collapse;font-size:.88rem}.sehvia-recovery-table th,.sehvia-recovery-table td{text-align:left;border-bottom:1px solid #dfe5e3;padding:7px}.sehvia-recovery-table td:last-child,.sehvia-recovery-table th:last-child{text-align:right}
      .sehvia-recovery-actions{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:9px;margin-top:16px}.sehvia-recovery-button{appearance:none;border:1px solid #0a5d56;border-radius:9px;background:#fff;color:#0a5d56;padding:10px 13px;font-weight:700;cursor:pointer}.sehvia-recovery-button.primary{background:#0a5d56;color:#fff}.sehvia-recovery-button:disabled{opacity:.45;cursor:not-allowed}
      #sehviaRecoveryConfirm{margin-top:14px;padding:13px;border:2px solid #bf7b17;border-radius:12px;background:#fffaf0}#sehviaRecoveryConfirm input[type=text]{width:100%;box-sizing:border-box;padding:10px;margin-top:7px;border:1px solid #899793;border-radius:8px}
      #sehviaRecoveryRequirements{margin-top:10px;padding:9px 11px;border:1px solid #d69c24;border-radius:9px;background:#fff4d7}#sehviaRecoveryRequirements.ready{border-color:#2b8c72;background:#e8f7f1}#sehviaRecoveryRequirements.error{border-color:#b84040;background:#fff0f0;color:#7e1717}#sehviaRecoveryRequirements ul{margin:6px 0 0;padding-left:20px}
      #sehviaRecoveryOpen{position:fixed;z-index:2147482999;right:14px;bottom:14px;border:0;border-radius:999px;background:#8f2e20;color:#fff;padding:12px 16px;font-weight:800;box-shadow:0 8px 24px #0005}
      @media(max-width:720px){#sehviaRecoveryOverlay{padding:7px}#sehviaRecoveryDialog{padding:14px}.sehvia-recovery-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
    `;
    document.head.append(style);
    overlay = document.createElement('div');
    overlay.id = 'sehviaRecoveryOverlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.innerHTML = '<div id="sehviaRecoveryDialog"></div>';
    document.body.append(overlay);
    let opener = document.querySelector('#sehviaRecoveryOpen');
    if (!opener) {
      opener = document.createElement('button');
      opener.id = 'sehviaRecoveryOpen';
      opener.type = 'button';
      opener.textContent = 'Datenrettung öffnen';
      opener.hidden = true;
      opener.onclick = () => { setRecoveryOverlayVisible(overlay, true); opener.hidden = true; opener.style.display = 'none'; opener.style.pointerEvents = 'none'; renderOverlay(); };
      document.body.append(opener);
    }
    return overlay;
  }

  function renderOverlay() {
    const overlay = ensureOverlay();
    if (!overlay) return;
    setRecoveryOverlayVisible(overlay, true);
    const host = overlay.querySelector('#sehviaRecoveryDialog');
    const inventory = state.inventory;
    const counts = inventory && inventory.counts;
    const loading = !counts;
    const sourceRows = counts ? counts.sources.map(source => '<tr><td>' + html(source.name) + '</td><td>' + html(source.count) + '</td></tr>').join('') : '';
    const snapshotNote = state.snapshotError
      ? '<div class="sehvia-recovery-error"><strong>Snapshot konnte nicht dauerhaft abgelegt werden:</strong> ' + html(state.snapshotError) + '. Bitte die JSON-Sicherung unbedingt exportieren und nichts wiederherstellen.</div>'
      : state.snapshotCreated
        ? '<div class="sehvia-recovery-ok">Ein unveränderlicher lokaler Sicherungspunkt wurde unter <code>' + SNAPSHOT_KEY + '</code> angelegt.</div>'
        : '<div class="sehvia-recovery-ok">Der bereits vorhandene unveränderliche Sicherungspunkt wurde geladen und nicht überschrieben.</div>';
    const status = state.error
      ? '<div class="sehvia-recovery-error"><strong>Vorgang nicht ausgeführt:</strong> ' + html(state.error) + '</div>'
      : state.restoreResult
        ? '<div class="sehvia-recovery-ok"><strong>Lokale Wiederherstellung abgeschlossen.</strong> ' + html(state.restoreResult.orderCount) + ' Rohdatensätze gespeichert; ' + html(state.restoreResult.conflictCopies) + ' abweichende Varianten sicher im Papierkorb abgelegt; ' + html(state.restoreResult.tombstonesRemoved) + ' passende Löschvermerke entfernt. OneDrive bleibt weiterhin gesperrt.</div>'
        : '';

    host.innerHTML = `
      <h1>SehVia · sichere Auftragswiederherstellung</h1>
      <p>Diese Recovery-Version erhält die aktuellen Funktionen, hält aber automatische Migration, Start-Autospeicherung und OneDrive-Synchronisierung an.</p>
      <div class="sehvia-recovery-warning"><strong>Es wurde nichts automatisch wiederhergestellt.</strong><br>Prüfe zuerst die gefundenen Bestände und exportiere die unveränderte Rettungsdatei. OneDrive bleibt während der gesamten Datenrettung deaktiviert.</div>
      <div style="margin-top:12px">${snapshotNote}</div>
      ${status}
      ${loading ? '<p><strong>Lokale Datenquellen werden schreibgeschützt geprüft …</strong></p>' : `
        <div class="sehvia-recovery-grid">
          <div class="sehvia-recovery-card"><strong>${html(counts.raw)}</strong><span>IDB-Rohbestand aktuell</span></div>
          <div class="sehvia-recovery-card"><strong>${html(counts.active)}</strong><span>davon aktiv</span></div>
          <div class="sehvia-recovery-card"><strong>${html(counts.trash)}</strong><span>davon im Papierkorb</span></div>
          <div class="sehvia-recovery-card"><strong>${html(counts.missingCount)}</strong><span>zusätzlich auffindbare Kennungen</span></div>
          <div class="sehvia-recovery-card"><strong>${html(counts.legacyCompleted + counts.legacyV23)}</strong><span>beim Start gesicherte Altbestände</span></div>
          <div class="sehvia-recovery-card"><strong>${html(counts.customers)}</strong><span>lokale Kundenstämme (Export)</span></div>
          <div class="sehvia-recovery-card"><strong>${html(counts.papierkram)}</strong><span>eingebettete Papierkram-Aufträge</span></div>
          <div class="sehvia-recovery-card"><strong>${html(counts.conflictCount)}</strong><span>abweichende Varianten</span></div>
          <div class="sehvia-recovery-card"><strong>${html(counts.tombstoneMatches)}</strong><span>passende OneDrive-Löschvermerke</span></div>
        </div>
        <h2>Gefundene Auftragsquellen</h2>
        <div style="max-height:230px;overflow:auto"><table class="sehvia-recovery-table"><thead><tr><th>Quelle</th><th>Datensätze</th></tr></thead><tbody>${sourceRows || '<tr><td colspan="2">Keine Auftragsquelle gefunden.</td></tr>'}</tbody></table></div>
        <p><strong>Vorschau:</strong> mindestens ${html(counts.finalMinimumCount)} eindeutige Kennungen. Abweichende Varianten werden nicht überschrieben, sondern als kontrollierbare Konfliktkopien im Papierkorb erhalten.</p>
      `}
      <div id="sehviaRecoveryConfirm" ${state.confirmationOpen ? '' : 'hidden'}>
        <strong>Wiederherstellung ausdrücklich freigeben</strong>
        <p>Alle Quellen werden lokal vereinigt. Bestehende Papierkorb-Datensätze bleiben im Papierkorb. Abweichende Varianten werden verlustfrei in den Papierkorb gelegt. Passende Löschvermerke werden neutralisiert.</p>
        <label><input type="checkbox" id="sehviaRecoveryAcknowledge" ${state.confirmationChecked ? 'checked' : ''}> Ich habe die Rettungsdatei exportiert und möchte den lokalen Auftragsbestand jetzt wiederherstellen.</label>
        <label style="display:block;margin-top:9px">Zur Bestätigung <strong>WIEDERHERSTELLEN</strong> eingeben:<input type="text" id="sehviaRecoveryPhrase" autocomplete="off" value="${html(state.confirmationPhrase)}"></label>
        <div id="sehviaRecoveryRequirements" role="status" aria-live="polite"></div>
        <div class="sehvia-recovery-actions"><button type="button" class="sehvia-recovery-button" id="sehviaRecoveryCancel">Abbrechen</button><button type="button" class="sehvia-recovery-button" id="sehviaRecoveryCommit" aria-describedby="sehviaRecoveryRequirements" ${state.busy ? 'disabled' : ''}>Jetzt lokal wiederherstellen</button></div>
      </div>
      <div class="sehvia-recovery-actions">
        <button type="button" class="sehvia-recovery-button" id="sehviaRecoveryMinimize">Nur prüfen · minimieren</button>
        <button type="button" class="sehvia-recovery-button" id="sehviaRecoveryExport" ${loading || state.busy ? 'disabled' : ''}>Rettungsdatei als JSON exportieren</button>
        <button type="button" class="sehvia-recovery-button primary" id="sehviaRecoveryPrepare" ${loading || state.busy || !!state.snapshotError || !!state.restoredAt ? 'disabled' : ''}>Wiederherstellung vorbereiten</button>
        ${state.restoreResult ? '<button type="button" class="sehvia-recovery-button primary" id="sehviaRecoveryContinue" ' + (!state.exportedAt || state.busy ? 'disabled' : '') + '>Lokalen Normalbetrieb starten</button>' : ''}
      </div>
    `;

    host.querySelector('#sehviaRecoveryMinimize').onclick = () => {
      setRecoveryOverlayVisible(overlay, false);
      const opener = document.querySelector('#sehviaRecoveryOpen');
      if (opener) { opener.hidden = false; opener.style.display = ''; opener.style.pointerEvents = 'auto'; }
    };
    const exportButton = host.querySelector('#sehviaRecoveryExport');
    if (exportButton) exportButton.onclick = () => {
      state.error = '';
      exportRecovery().catch(error => { state.error = error && error.message || String(error); renderOverlay(); });
    };
    const prepare = host.querySelector('#sehviaRecoveryPrepare');
    if (prepare) prepare.onclick = () => {
      state.confirmationOpen = true;
      const confirmation = host.querySelector('#sehviaRecoveryConfirm');
      confirmation.hidden = false;
      confirmation.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    };
    const cancel = host.querySelector('#sehviaRecoveryCancel');
    if (cancel) cancel.onclick = () => {
      state.confirmationOpen = false;
      state.confirmationChecked = false;
      state.confirmationPhrase = '';
      host.querySelector('#sehviaRecoveryConfirm').hidden = true;
    };
    const acknowledge = host.querySelector('#sehviaRecoveryAcknowledge');
    const phrase = host.querySelector('#sehviaRecoveryPhrase');
    const commit = host.querySelector('#sehviaRecoveryCommit');
    const requirements = host.querySelector('#sehviaRecoveryRequirements');
    const syncCommitState = () => {
      if (!commit || !acknowledge || !phrase || !requirements) return null;
      state.confirmationChecked = acknowledge.checked;
      state.confirmationPhrase = phrase.value;
      const approval = restoreConfirmationStatus({ checked: acknowledge.checked, phrase: phrase.value });
      commit.classList.toggle('primary', approval.ready);
      requirements.className = approval.ready ? 'ready' : '';
      requirements.innerHTML = approval.ready
        ? '<strong>Alle drei Freigabeschritte sind erfüllt.</strong> Die Wiederherstellung kann jetzt gestartet werden.'
        : '<strong>Noch erforderlich:</strong><ul>'
          + '<li>' + (approval.exportReady ? '✓ Rettungsdatei wurde erfolgreich gespeichert.' : '1. Rettungsdatei als JSON speichern und den erfolgreichen Export abwarten.') + '</li>'
          + '<li>' + (approval.checked ? '✓ Kontrollkästchen wurde aktiviert.' : '2. Kontrollkästchen aktivieren.') + '</li>'
          + '<li>' + (approval.phraseReady ? '✓ Bestätigungswort stimmt.' : '3. Exakt WIEDERHERSTELLEN eingeben.') + '</li></ul>';
      return approval;
    };
    if (acknowledge) acknowledge.onchange = syncCommitState;
    if (phrase) phrase.oninput = syncCommitState;
    const showMissingRequirement = approval => {
      if (!requirements) return;
      requirements.className = 'error';
      let target = null;
      if (!approval.exportReady) {
        requirements.textContent = 'Die Wiederherstellung wurde nicht gestartet: Bitte zuerst „Rettungsdatei als JSON exportieren“ wählen und das Speichern erfolgreich abschließen.';
        target = exportButton;
      } else if (!approval.checked) {
        requirements.textContent = 'Die Wiederherstellung wurde nicht gestartet: Bitte das Kontrollkästchen aktivieren.';
        target = acknowledge;
      } else if (!approval.phraseReady) {
        requirements.textContent = 'Die Wiederherstellung wurde nicht gestartet: Bitte exakt WIEDERHERSTELLEN eingeben.';
        target = phrase;
      }
      requirements.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
        try { target.focus({ preventScroll: true }); } catch (_) { target.focus(); }
      }
    };
    if (commit) commit.onclick = () => {
      const approval = syncCommitState();
      if (!approval || !approval.ready) {
        if (approval) showMissingRequirement(approval);
        return;
      }
      performRestore({ checked: acknowledge.checked, phrase: phrase.value }).catch(error => {
        state.error = error && error.message || String(error);
        renderOverlay();
      });
    };
    if (phrase) phrase.onkeydown = event => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      if (commit) commit.click();
    };
    syncCommitState();
    const continueButton = host.querySelector('#sehviaRecoveryContinue');
    if (continueButton) continueButton.onclick = () => {
      continueLocally().catch(error => {
        state.error = error && error.message || String(error);
        renderOverlay();
      });
    };
  }

  function configureAdapters(next) {
    if (!next || typeof next !== 'object') return;
    ['readRawOrders', 'writeRawOrders', 'readCustomerMasters', 'refresh'].forEach(name => {
      if (typeof next[name] === 'function') adapters[name] = next[name];
    });
  }

  function openOverlay() {
    if (!recoveryActive) return;
    if (!state.snapshotVerified && !state.snapshotError) {
      collectInventory().then(openOverlay).catch(() => renderOverlay());
      return;
    }
    const overlay = ensureOverlay();
    if (overlay) {
      setRecoveryOverlayVisible(overlay, true);
      const opener = document.querySelector('#sehviaRecoveryOpen');
      if (opener) { opener.hidden = true; opener.style.display = 'none'; opener.style.pointerEvents = 'none'; }
      renderOverlay();
    }
  }

  const api = {
    version: RECOVERY_VERSION,
    get active() { return recoveryActive; },
    get networkAllowed() { return !recoveryActive; },
    snapshotKey: SNAPSHOT_KEY,
    resolveKey: RESOLVE_KEY,
    explicitRequestKey: EXPLICIT_REQUEST_KEY,
    preflightCapture,
    guards: Object.freeze({
      oneDriveSync: true,
      papierkramMigration: true,
      customerMasterLifecycle: true,
      startupAutosave: true
    }),
    shouldBlock,
    configureAdapters,
    collectInventory,
    inventoryReady,
    open: openOverlay,
    export: exportRecovery,
    restore: performRestore,
    continueLocally,
    getState: () => clone(state),
    inspect: Object.freeze({
      isTrash,
      restorePreview,
      buildRestoredUnion,
      stableStringify
    })
  };
  global.sehviaRecovery = api;

  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.dataset.sehviaRecoveryMode = recoveryActive ? 'true' : 'false';
    document.documentElement.dataset.sehviaRecoveryVersion = RECOVERY_VERSION;
  }

  function maybeStart() {
    if (!recoveryActive || !state.storageReady || !state.domReady || state.started) return;
    state.started = true;
    setTimeout(() => {
      collectInventory().then(openOverlay).catch(error => {
        state.error = error && error.message || String(error);
        renderOverlay();
      });
    }, 0);
  }

  global.addEventListener('sehvia-storage-ready', () => {
    state.storageReady = true;
    maybeStart();
  });
  if (typeof document !== 'undefined') {
    document.addEventListener('DOMContentLoaded', () => {
      state.domReady = true;
      maybeStart();
    }, { once: true });
  }
  maybeStart();
})(window);
