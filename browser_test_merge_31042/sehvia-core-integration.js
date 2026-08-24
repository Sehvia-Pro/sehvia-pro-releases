/*
 * SehVia Core browser integration 1.0.3
 *
 * Read-authority bootstrap for the isolated SehViaCore and
 * SehViaCoreAdapter. The integration never writes domain data, never calls
 * OneDrive and never replaces the legacy application as writer. It observes
 * the lowest browser write boundaries only to invalidate and rebuild its
 * read-only projection.
 */
(function (root, factory) {
  'use strict';

  var api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root && root.document) root.sehviaCoreIntegration = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function (root) {
  'use strict';

  var VERSION = '1.0.3';
  var BUILD_FLAG = 'SEHVIA_CORE_READ_AUTHORITY_APPROVED';
  var CUSTOMER_STORAGE_KEY = 'sehviaCustomerMastersV1';
  var FALLBACK_DRAFT_STORAGE_KEY = 'sehviaV23_draft';
  var TRACKED_LOCAL_KEYS = Object.freeze([
    CUSTOMER_STORAGE_KEY,
    'sehviaOneDriveConfigV1',
    'sehviaOneDriveDeletedOrdersV1',
    'sehviaOneDriveDeletedCustomersV1',
    'sehviaOneDriveOrderBasesV1'
  ]);
  var RETRY_FAST_MS = 120;
  var RETRY_SLOW_MS = 1200;
  var AUTO_REFRESH_DELAY_MS = 1500;
  var AUTO_REFRESH_MAX_PROJECTED_ENTITIES = 250;
  var AUTO_REFRESH_MAX_INCOMING_ORDERS = 100;
  var AUTO_REFRESH_MAX_INCOMING_CUSTOMERS = 250;
  var MAX_VISIBLE_REVIEW_ROWS = 4;

  var adapter = null;
  var projection = null;
  var lastRun = null;
  var refreshPromise = null;
  var refreshQueued = false;
  var refreshQueuedManual = false;
  var refreshTimer = null;
  var bootstrapTimer = null;
  var bootstrapAttempts = 0;
  var mutationGeneration = 0;
  var boundaryInstallations = [];
  var panel = null;

  var integrationState = {
    version: VERSION,
    phase: 'WAITING_DEPENDENCIES',
    installed: false,
    authoritative: false,
    stale: true,
    manualRefreshRequired: false,
    manualRefreshReason: null,
    autoRefreshEligible: false,
    projectedEntityCount: 0,
    autoRefreshDelayMs: AUTO_REFRESH_DELAY_MS,
    autoRefreshMaxProjectedEntities: AUTO_REFRESH_MAX_PROJECTED_ENTITIES,
    autoRefreshMaxIncomingOrders: AUTO_REFRESH_MAX_INCOMING_ORDERS,
    autoRefreshMaxIncomingCustomers: AUTO_REFRESH_MAX_INCOMING_CUSTOMERS,
    buildFlag: BUILD_FLAG,
    buildApproved: false,
    coreWrites: false,
    sourceDigest: null,
    projectionDigest: null,
    backupDigest: null,
    gateAllowed: false,
    reviewCount: 0,
    counts: {},
    lastCheckedAt: null,
    reason: 'Core und Adapter werden geladen.',
    error: null
  };

  function own(value, key) {
    return Object.prototype.hasOwnProperty.call(value, key);
  }

  function array(value) {
    return Array.isArray(value) ? value : [];
  }

  function object(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {};
  }

  function text(value) {
    return value == null ? '' : String(value);
  }

  function clean(value) {
    return text(value).trim();
  }

  function clone(value) {
    if (value === undefined) return undefined;
    if (value === null || typeof value !== 'object') return value;
    if (typeof structuredClone === 'function') {
      try { return structuredClone(value); } catch (_) {}
    }
    try { return JSON.parse(JSON.stringify(value)); } catch (_) { return null; }
  }

  function nowIso() {
    return new Date().toISOString();
  }

  function errorView(error) {
    return error ? {
      code: clean(error.code) || 'CORE_INTEGRATION_ERROR',
      message: clean(error.message) || String(error)
    } : null;
  }

  function buildApproved() {
    return !!(root && root[BUILD_FLAG] === true);
  }

  function safeCall(callback, fallback) {
    try { return callback(); } catch (_) { return fallback; }
  }

  function safeArrayReader(callback) {
    return function () {
      return clone(array(safeCall(callback, [])));
    };
  }

  function parseStoredArray(key) {
    if (!root || !root.localStorage) return [];
    try {
      var value = JSON.parse(root.localStorage.getItem(key) || '[]');
      return clone(array(value));
    } catch (_) {
      return [];
    }
  }

  function runtimeReaders() {
    return {
      readOrders: safeArrayReader(function () {
        if (typeof root.sehviaAllOrdersIncludingTrash === 'function') return root.sehviaAllOrdersIncludingTrash();
        if (typeof root.getOrders === 'function') return root.getOrders();
        return [];
      }),
      readCustomers: safeArrayReader(function () { return parseStoredArray(CUSTOMER_STORAGE_KEY); }),
      readAppointments: safeArrayReader(function () {
        if (typeof root.sehviaReadAppointments === 'function') return root.sehviaReadAppointments();
        if (Array.isArray(root.sehviaAppointments)) return root.sehviaAppointments;
        return [];
      }),
      readRefractions: safeArrayReader(function () {
        if (typeof root.sehviaReadRefractions === 'function') return root.sehviaReadRefractions();
        if (Array.isArray(root.sehviaRefractions)) return root.sehviaRefractions;
        return [];
      })
    };
  }

  function dispatchStatus() {
    if (!root || typeof root.dispatchEvent !== 'function' || typeof root.CustomEvent !== 'function') return;
    try {
      root.dispatchEvent(new root.CustomEvent('sehvia-core-integration-status', { detail: getStatus() }));
    } catch (_) {}
  }

  function updateState(next) {
    Object.keys(next || {}).forEach(function (key) { integrationState[key] = next[key]; });
    integrationState.buildApproved = buildApproved();
    integrationState.coreWrites = false;
    renderPanel();
    dispatchStatus();
  }

  function dependenciesReady() {
    return !!(root && root.SehViaCore && typeof root.SehViaCore.createStore === 'function' &&
      root.SehViaCoreAdapter && typeof root.SehViaCoreAdapter.createAdapter === 'function');
  }

  function runtimeReady() {
    return !!(root && root.sehviaStorageReady === true &&
      typeof root.getOrders === 'function' &&
      typeof root.sehviaAllOrdersIncludingTrash === 'function' &&
      typeof root.writeOrdersSnapshot === 'function' &&
      typeof root.dbSet === 'function');
  }

  function forceCoreWritesOff() {
    if (!adapter || typeof adapter.setFeatureFlags !== 'function') return true;
    try {
      adapter.setFeatureFlags({ coreWrites: false });
      var flags = typeof adapter.getFeatureFlags === 'function' ? adapter.getFeatureFlags() : {};
      return flags.coreWrites !== true;
    } catch (_) {
      return false;
    }
  }

  function disableAdapterReadMode() {
    if (!adapter || typeof adapter.setFeatureFlags !== 'function') return forceCoreWritesOff();
    try {
      adapter.setFeatureFlags({ coreReads: false, coreWrites: false });
      var flags = typeof adapter.getFeatureFlags === 'function' ? adapter.getFeatureFlags() : {};
      return flags.coreReads !== true && flags.coreWrites !== true;
    } catch (_) {
      return false;
    }
  }

  function scheduleBootstrap() {
    if (!root || !root.document || integrationState.installed || bootstrapTimer) return;
    var delay = bootstrapAttempts < 250 ? RETRY_FAST_MS : RETRY_SLOW_MS;
    bootstrapTimer = root.setTimeout(function () {
      bootstrapTimer = null;
      attemptBootstrap();
    }, delay);
  }

  function attemptBootstrap() {
    if (!root || !root.document || integrationState.installed) return;
    bootstrapAttempts += 1;
    if (!dependenciesReady()) {
      updateState({ phase: 'WAITING_DEPENDENCIES', reason: 'Core und Adapter werden geladen.', error: null });
      scheduleBootstrap();
      return;
    }
    if (root.sehviaStorageReady !== true) {
      updateState({ phase: 'WAITING_STORAGE', reason: 'Lokale SehVia-Daten werden geladen.', error: null });
      scheduleBootstrap();
      return;
    }
    if (!runtimeReady()) {
      updateState({ phase: 'WAITING_RUNTIME', reason: 'Die schreibgeschützten App-Schnittstellen werden geladen.', error: null });
      scheduleBootstrap();
      return;
    }
    try {
      adapter = root.SehViaCoreAdapter.createAdapter({
        core: root.SehViaCore,
        global: root,
        indexedDB: root.indexedDB,
        localStorage: root.localStorage,
        runtime: runtimeReaders()
      });
      if (!adapter || typeof adapter.runShadow !== 'function' || typeof adapter.requestReadActivation !== 'function') {
        throw new Error('Der SehVia-Core-Adapter besitzt nicht den erwarteten Read-Authority-Vertrag.');
      }
      if (!forceCoreWritesOff()) throw new Error('Core-Schreibzugriffe konnten nicht sicher deaktiviert werden.');
      installWriteObservers();
      integrationState.installed = true;
      updateState({
        phase: 'CHECKING',
        installed: true,
        stale: true,
        authoritative: false,
        reason: 'Bestandsdaten werden unverändert geprüft.',
        error: null
      });
      void refresh('initial');
    } catch (error) {
      adapter = null;
      updateState({
        phase: 'BLOCKED',
        installed: false,
        stale: true,
        authoritative: false,
        reason: 'Die sichere Core-Leseintegration konnte nicht gestartet werden.',
        error: errorView(error)
      });
    }
  }

  function trackedLocalKey(key) {
    key = String(key == null ? '' : key);
    if (key === FALLBACK_DRAFT_STORAGE_KEY) return false;
    return TRACKED_LOCAL_KEYS.indexOf(key) !== -1 || key.indexOf('sehviaV23_') === 0;
  }

  function projectedEntityCount(counts) {
    counts = object(counts);
    return ['customers', 'appointments', 'refractions', 'orders', 'fulfilments', 'invoices', 'payments', 'documents']
      .reduce(function (total, name) {
        var value = Number(counts[name]);
        return total + (Number.isFinite(value) && value > 0 ? Math.floor(value) : 0);
      }, 0);
  }

  function clearAutomaticRefresh() {
    if (!refreshTimer || !root || typeof root.clearTimeout !== 'function') return;
    root.clearTimeout(refreshTimer);
    refreshTimer = null;
  }

  function automaticRefreshDecision(boundary, args) {
    if (integrationState.autoRefreshEligible !== true) {
      var phase = clean(integrationState.phase).toUpperCase();
      return {
        allowed: false,
        reason: integrationState.manualRefreshRequired === true && clean(integrationState.manualRefreshReason)
          ? integrationState.manualRefreshReason
          : (phase === 'REVIEW_REQUIRED' || phase === 'BLOCKED'
          ? 'PREVIOUS_PROJECTION_NOT_GREEN'
          : (integrationState.projectedEntityCount > AUTO_REFRESH_MAX_PROJECTED_ENTITIES
            ? 'LARGE_PROJECTED_DATASET'
            : 'READ_AUTHORITY_NOT_ACTIVE'))
      };
    }
    args = array(args);
    if ((boundary === 'writeOrdersSnapshot' && Array.isArray(args[0]) && args[0].length > AUTO_REFRESH_MAX_INCOMING_ORDERS) ||
        (boundary === 'dbSet' && clean(args[0]) === 'orders' && Array.isArray(args[1]) && args[1].length > AUTO_REFRESH_MAX_INCOMING_ORDERS)) {
      return { allowed: false, reason: 'LARGE_INCOMING_ORDER_SET' };
    }
    if (boundary === 'localStorage.setItem' && clean(args[0]) === CUSTOMER_STORAGE_KEY) {
      try {
        var customers = JSON.parse(text(args[1]));
        if (Array.isArray(customers) && customers.length > AUTO_REFRESH_MAX_INCOMING_CUSTOMERS) {
          return { allowed: false, reason: 'LARGE_INCOMING_CUSTOMER_SET' };
        }
      } catch (_) {}
    }
    return { allowed: true, reason: null };
  }

  function afterLegacyWrite(result, boundary, decision) {
    var rebuild = function () {
      if (decision && decision.allowed === true) scheduleAutomaticRefresh('legacy-write:' + boundary);
    };
    try {
      if (result && typeof result.then === 'function') result.then(rebuild, rebuild);
      else if (root && typeof root.queueMicrotask === 'function') root.queueMicrotask(rebuild);
      else if (root && typeof root.setTimeout === 'function') root.setTimeout(rebuild, 0);
    } catch (_) {
      try { rebuild(); } catch (_) {}
    }
    return result;
  }

  function markStale(reason, decision) {
    decision = decision || { allowed: false, reason: 'AUTO_REFRESH_NOT_ELIGIBLE' };
    if (decision.allowed !== true) clearAutomaticRefresh();
    mutationGeneration += 1;
    if (adapter && typeof adapter.setFeatureFlags === 'function') {
      try { adapter.setFeatureFlags({ coreReads: false, coreWrites: false }); } catch (_) {}
    }
    updateState({
      phase: 'STALE',
      authoritative: false,
      stale: true,
      gateAllowed: false,
      manualRefreshRequired: decision.allowed !== true,
      manualRefreshReason: decision.allowed === true ? null : decision.reason,
      autoRefreshEligible: decision.allowed === true,
      reason: decision.allowed === true
        ? 'Bestandsdaten wurden geändert; nach ' + AUTO_REFRESH_DELAY_MS + ' ms Ruhezeit wird die Leseansicht gebündelt neu geprüft (' + reason + ').'
        : 'Bestandsdaten wurden geändert; die automatische Vollprüfung ist ausgesetzt (' + decision.reason + '). Bitte „Erneut prüfen“ verwenden (' + reason + ').',
      error: null
    });
  }

  function wrapGlobalBoundary(name, shouldTrack) {
    var original = root && root[name];
    if (typeof original !== 'function' || original.__sehviaCoreReadObserver === true) return false;
    var wrapped = function () {
      var args = Array.prototype.slice.call(arguments);
      var tracked = true;
      var decision = null;
      try { tracked = shouldTrack ? shouldTrack(args) !== false : true; } catch (_) { tracked = true; }
      if (tracked) {
        try {
          decision = automaticRefreshDecision(name, args);
          markStale(name, decision);
        } catch (_) {
          decision = { allowed: false, reason: 'AUTO_REFRESH_POLICY_FAILED' };
        }
      }
      var result;
      try {
        result = original.apply(this, args);
      } catch (error) {
        if (tracked && decision && decision.allowed === true) {
          try { scheduleAutomaticRefresh('legacy-write-threw:' + name); } catch (_) {}
        }
        throw error;
      }
      return tracked ? afterLegacyWrite(result, name, decision) : result;
    };
    try {
      Object.defineProperty(wrapped, '__sehviaCoreReadObserver', { value: true });
      Object.defineProperty(wrapped, '__sehviaCoreReadOriginal', { value: original });
    } catch (_) {
      wrapped.__sehviaCoreReadObserver = true;
    }
    root[name] = wrapped;
    boundaryInstallations.push({ kind: 'global', name: name });
    return true;
  }

  function wrapStorageBoundary(methodName, shouldTrack) {
    if (!root || !root.Storage || !root.Storage.prototype) return false;
    var prototype = root.Storage.prototype;
    var original = prototype[methodName];
    if (typeof original !== 'function' || original.__sehviaCoreReadObserver === true) return false;
    var wrapped = function () {
      var args = Array.prototype.slice.call(arguments);
      var tracked = false;
      var decision = null;
      try { tracked = this === root.localStorage && shouldTrack(args) === true; } catch (_) { tracked = false; }
      if (tracked) {
        try {
          decision = automaticRefreshDecision('localStorage.' + methodName, args);
          markStale('localStorage.' + methodName, decision);
        } catch (_) {
          decision = { allowed: false, reason: 'AUTO_REFRESH_POLICY_FAILED' };
        }
      }
      var result;
      try {
        result = original.apply(this, args);
      } catch (error) {
        if (tracked && decision && decision.allowed === true) {
          try { scheduleAutomaticRefresh('legacy-write-threw:localStorage.' + methodName); } catch (_) {}
        }
        throw error;
      }
      return tracked ? afterLegacyWrite(result, 'localStorage.' + methodName, decision) : result;
    };
    try {
      Object.defineProperty(wrapped, '__sehviaCoreReadObserver', { value: true });
      Object.defineProperty(wrapped, '__sehviaCoreReadOriginal', { value: original });
      prototype[methodName] = wrapped;
      boundaryInstallations.push({ kind: 'storage', name: methodName });
      return true;
    } catch (_) {
      return false;
    }
  }

  function installWriteObservers() {
    wrapGlobalBoundary('writeOrdersSnapshot');
    wrapGlobalBoundary('dbSet', function (args) {
      var key = clean(args[0]);
      return key === 'orders';
    });
    wrapStorageBoundary('setItem', function (args) { return trackedLocalKey(args[0]); });
    wrapStorageBoundary('removeItem', function (args) { return trackedLocalKey(args[0]); });
    wrapStorageBoundary('clear', function () { return true; });

    if (root && typeof root.addEventListener === 'function') {
      root.addEventListener('storage', function (event) {
        if (event.storageArea === root.localStorage && (event.key == null || trackedLocalKey(event.key))) {
          var decision = automaticRefreshDecision('localStorage.setItem', [event.key, event.newValue]);
          markStale('cross-window-storage', decision);
          if (decision.allowed === true) scheduleAutomaticRefresh('cross-window-storage');
        }
      });
    }
  }

  function scheduleAutomaticRefresh(reason) {
    if (!integrationState.installed || !root || typeof root.setTimeout !== 'function') return;
    if (integrationState.autoRefreshEligible !== true || integrationState.manualRefreshRequired === true) return;
    clearAutomaticRefresh();
    refreshTimer = root.setTimeout(function () {
      refreshTimer = null;
      if (integrationState.autoRefreshEligible === true && integrationState.manualRefreshRequired !== true) {
        void refresh(reason || 'automatic');
      }
    }, AUTO_REFRESH_DELAY_MS);
  }

  function reviewItemsFrom(sourceProjection) {
    var issues = object(sourceProjection && sourceProjection.issues);
    return array(issues.blockers).concat(array(issues.warnings)).map(function (entry) {
      entry = object(entry);
      return {
        severity: clean(entry.severity) || (array(issues.blockers).indexOf(entry) !== -1 ? 'blocker' : 'warning'),
        code: clean(entry.code) || 'REVIEW_REQUIRED',
        message: clean(entry.message) || 'Dieser Datensatz muss geprüft werden.',
        details: clone(entry.details)
      };
    });
  }

  function exactGreen(run) {
    var reasons = [];
    var source = object(run && run.source);
    var backup = object(run && run.backup);
    var candidateProjection = object(run && run.projection);
    var reconciliation = object(run && run.reconciliation);
    var gate = object(run && run.gate);
    var blockers = array(candidateProjection.issues && candidateProjection.issues.blockers);
    var validation = object(candidateProjection.coreValidation);
    if (source.stable !== true) reasons.push('SOURCE_NOT_STABLE');
    if (source.t0Digest && source.t1Digest && source.t0Digest !== source.t1Digest) reasons.push('SOURCE_DIGEST_DRIFT');
    if (backup.verified !== true || backup.sourceMatches !== true) reasons.push('BACKUP_NOT_VERIFIED');
    if (reconciliation.ok !== true || reconciliation.verdict !== 'green') reasons.push('RECONCILIATION_NOT_GREEN');
    if (validation.ok !== true) reasons.push('CORE_PROJECTION_NOT_GREEN');
    if (blockers.length) reasons.push('PROJECTION_HAS_BLOCKERS');
    if (gate.allowed !== true) reasons.push('ADAPTER_GATE_NOT_GREEN');
    if (!forceCoreWritesOff()) reasons.push('CORE_WRITES_NOT_DISABLED');
    return { ok: reasons.length === 0, reasons: reasons, gate: gate };
  }

  function activateReadMode(run, green) {
    if (!buildApproved()) {
      if (!disableAdapterReadMode()) throw new Error('Core-Lesemodus konnte ohne Build-Freigabe nicht deaktiviert werden.');
      return {
        active: false,
        phase: 'SHADOW_GREEN',
        reason: 'Prüfung grün; die freigegebene Build-Flag für Core-Lesen ist nicht gesetzt.'
      };
    }
    var result = adapter.requestReadActivation({
      approved: true,
      confirmation: 'AKTIVIERE_CORE_LESEN',
      expectedSourceDigest: run.source.digest,
      expectedProjectionDigest: run.projection.digest,
      expectedBackupDigest: run.backup.digest
    });
    var flags = object(result && result.featureFlags);
    if (!result || result.activated !== true || flags.coreReads !== true || flags.coreWrites === true || !green.ok) {
      throw new Error('Der Adapter hat die ausschließlich lesende Aktivierung nicht bestätigt.');
    }
    return { active: true, phase: 'READ_ACTIVE', reason: 'Kanonische Leseansicht aktiv; Legacy bleibt alleiniger Writer.' };
  }

  function commitRun(run, generationAtStart) {
    var green = exactGreen(run);
    var items = reviewItemsFrom(run.projection);
    if (generationAtStart !== mutationGeneration) {
      var automatic = integrationState.autoRefreshEligible === true && integrationState.manualRefreshRequired !== true;
      refreshQueued = automatic;
      updateState({
        phase: 'STALE',
        authoritative: false,
        stale: true,
        gateAllowed: false,
        manualRefreshRequired: !automatic,
        manualRefreshReason: automatic ? null : (integrationState.manualRefreshReason || 'DATA_CHANGED_DURING_FULL_CHECK'),
        reason: automatic
          ? 'Während der Prüfung wurden Bestandsdaten geändert; das Ergebnis wurde verworfen und nach der Ruhezeit gebündelt neu geprüft.'
          : 'Während der Prüfung wurden Bestandsdaten geändert; das Ergebnis wurde verworfen. Bitte „Erneut prüfen“ verwenden.',
        error: null
      });
      return;
    }
    lastRun = clone(run);
    projection = clone(run.projection);
    if (!green.ok) {
      forceCoreWritesOff();
      var reviewEntityCount = projectedEntityCount(run.projection && run.projection.counts);
      updateState({
        phase: 'REVIEW_REQUIRED',
        authoritative: false,
        stale: false,
        manualRefreshRequired: false,
        manualRefreshReason: null,
        autoRefreshEligible: false,
        projectedEntityCount: reviewEntityCount,
        sourceDigest: run.source && run.source.digest || null,
        projectionDigest: run.projection && run.projection.digest || null,
        backupDigest: run.backup && run.backup.digest || null,
        gateAllowed: false,
        reviewCount: items.length,
        counts: clone(run.projection && run.projection.counts || {}),
        lastCheckedAt: nowIso(),
        reason: 'Core-Lesen bleibt geschlossen, bis alle Sicherheitsprüfungen grün sind: ' + green.reasons.join(', '),
        error: null
      });
      return;
    }
    var activation = activateReadMode(run, green);
    var entityCount = projectedEntityCount(run.projection && run.projection.counts);
    var autoRefreshEligible = activation.active === true && entityCount <= AUTO_REFRESH_MAX_PROJECTED_ENTITIES;
    updateState({
      phase: activation.phase,
      authoritative: activation.active,
      stale: false,
      manualRefreshRequired: false,
      manualRefreshReason: null,
      autoRefreshEligible: autoRefreshEligible,
      projectedEntityCount: entityCount,
      sourceDigest: run.source.digest,
      projectionDigest: run.projection.digest,
      backupDigest: run.backup.digest,
      gateAllowed: true,
      reviewCount: items.length,
      counts: clone(run.projection.counts || {}),
      lastCheckedAt: nowIso(),
      reason: activation.reason,
      error: null
    });
  }

  function refresh(reason) {
    if (!integrationState.installed || !adapter) {
      attemptBootstrap();
      return Promise.resolve(getStatus());
    }
    var manualRequest = !reason || reason === 'manual';
    if (refreshPromise) {
      if (manualRequest) refreshQueuedManual = true;
      else if (integrationState.autoRefreshEligible === true && integrationState.manualRefreshRequired !== true) refreshQueued = true;
      return refreshPromise;
    }
    clearAutomaticRefresh();
    var generationAtStart = mutationGeneration;
    updateState({
      phase: 'CHECKING',
      authoritative: false,
      stale: true,
      gateAllowed: false,
      manualRefreshRequired: false,
      manualRefreshReason: null,
      reason: 'Bestandsdaten werden zweimal gelesen und abgeglichen' + (reason ? ' (' + reason + ')' : '') + '.',
      error: null
    });
    refreshPromise = Promise.resolve().then(function () {
      if (!disableAdapterReadMode()) throw new Error('Der Adapter konnte vor der Neuprüfung nicht sicher auf Shadow-Lesen zurückgesetzt werden.');
      return adapter.runShadow();
    }).then(function (run) {
      commitRun(run, generationAtStart);
      return getStatus();
    }).catch(function (error) {
      disableAdapterReadMode();
      updateState({
        phase: 'BLOCKED',
        authoritative: false,
        stale: true,
        gateAllowed: false,
        manualRefreshRequired: true,
        manualRefreshReason: 'FULL_CHECK_FAILED',
        autoRefreshEligible: false,
        lastCheckedAt: nowIso(),
        reason: 'Die Leseprojektion wurde sicher geschlossen. Bitte „Erneut prüfen“ verwenden.',
        error: errorView(error)
      });
      return getStatus();
    }).finally(function () {
      refreshPromise = null;
      var queuedManual = refreshQueuedManual;
      var queuedAutomatic = refreshQueued;
      refreshQueuedManual = false;
      refreshQueued = false;
      if (queuedManual && root && typeof root.setTimeout === 'function') {
        root.setTimeout(function () { void refresh('manual'); }, 0);
      } else if (queuedAutomatic) scheduleAutomaticRefresh('queued');
    });
    return refreshPromise;
  }

  function normalizeStatus(value) {
    return clean(value).toLocaleLowerCase('de').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  }

  function orderDocuments(sourceProjection, order) {
    var orderId = clean(order && order.order_id);
    var invoiceIds = new Set(array(sourceProjection && sourceProjection.links && sourceProjection.links.orderInvoices)
      .filter(function (link) { return clean(link.order_id) === orderId; })
      .map(function (link) { return clean(link.invoice_id); }));
    return array(sourceProjection && sourceProjection.documents).filter(function (document) {
      var relatedType = clean(document.related_entity_type).toUpperCase();
      var relatedId = clean(document.related_entity_id);
      return (relatedType === 'ORDER' && relatedId === orderId) || (relatedType === 'INVOICE' && invoiceIds.has(relatedId));
    });
  }

  function issueReferences(issue, ids) {
    var details = object(issue && issue.details);
    var fields = [
      'id', 'entityId', 'entity_id', 'orderId', 'order_id', 'customerId', 'customer_id', 'invoiceId', 'invoice_id',
      'documentId', 'document_id', 'fulfilmentId', 'fulfilment_id', 'orderIds', 'customerIds',
      'invoiceIds', 'documentIds', 'fulfilmentIds', 'technicalCustomerId', 'numberedCustomerId'
    ];
    return fields.some(function (field) {
      if (!own(details, field)) return false;
      var value = details[field];
      if (Array.isArray(value)) return value.some(function (entry) { return ids.has(clean(entry)); });
      return ids.has(clean(value));
    });
  }

  function issueRequiresQuarantine(issue) {
    var code = clean(issue && issue.code).toUpperCase();
    return clean(issue && issue.severity).toLowerCase() === 'blocker' ||
      /AMBIGUOUS|CONFLICT|UNKNOWN|UNRESOLVED|UNVERIFIED|REVIEW|MISMATCH|ORPHAN|MISSING/.test(code);
  }

  function displayStatus(order, fulfilment, documents, reviewItems) {
    var lifecycle = clean(order.lifecycle_status).toUpperCase();
    var fulfilmentStatus = clean((fulfilment && fulfilment.fulfilment_status) || order.fulfilment_status).toUpperCase();
    var raw = normalizeStatus(order.legacy_workflow_status);
    var preservedLegacyLabels = {
      'entwurf': 'Entwurf',
      'draft': 'Entwurf',
      'kostenvoranschlag': 'Kostenvoranschlag',
      'kosten voranschlag': 'Kostenvoranschlag',
      'kva': 'Kostenvoranschlag',
      'kv': 'Kostenvoranschlag',
      'angebot': 'Kostenvoranschlag',
      'auftragsbestatigung': 'Auftragsbestätigung',
      'auftrags bestatigung': 'Auftragsbestätigung',
      'auftrag bestatigt': 'Auftragsbestätigung',
      'completed': 'Auftragsbestätigung',
      'bestatigt': 'Auftragsbestätigung',
      'bestellt': 'Bestellt',
      'order placed': 'Bestellt',
      'fertigung': 'In Fertigung',
      'in fertigung': 'In Fertigung',
      'in bearbeitung': 'In Fertigung',
      'bearbeitung': 'In Fertigung',
      'anpassung': 'In Fertigung',
      'in anpassung': 'In Fertigung',
      'eingetroffen': 'Eingetroffen',
      'termin vereinbart': 'Termin vereinbart',
      'abholbereit': 'Abholbereit',
      'abhol bereit': 'Abholbereit',
      'fertig': 'Abholbereit',
      'bereit': 'Abholbereit',
      'versand': 'Versand',
      'im versand': 'Versand',
      'versandt': 'Versand',
      'verschickt': 'Versand',
      'ausgeliefert': 'Ausgeliefert',
      'abgegeben': 'Ausgeliefert',
      'abgeschlossen': 'Ausgeliefert',
      'bezahlt': 'Bezahlt',
      'paid': 'Bezahlt',
      'storniert': 'Storniert',
      'storno': 'Storniert',
      'cancelled': 'Storniert',
      'canceled': 'Storniert'
    };
    var hasEstimate = documents.some(function (document) { return clean(document.document_type).toUpperCase() === 'COST_ESTIMATE'; });
    if (preservedLegacyLabels[raw]) return preservedLegacyLabels[raw];
    if (lifecycle === 'CANCELLED') return 'Storniert';
    if (lifecycle === 'DRAFT' && hasEstimate) return 'Kostenvoranschlag';
    if (lifecycle === 'DRAFT') return 'Entwurf';
    if (lifecycle === 'CLOSED') return 'Abgeschlossen';
    if (raw === 'versand' || raw === 'im versand' || raw === 'versandt' || raw === 'verschickt' ||
        reviewItems.some(function (item) { return /SHIPMENT|VERSAND/.test(item.code); })) return 'Versand · Prüfung';
    if (lifecycle === 'CONFIRMED' && fulfilmentStatus === 'HANDED_OVER') return 'Ausgeliefert/Übergeben';
    if (lifecycle === 'CONFIRMED' && fulfilmentStatus === 'READY_FOR_HANDOVER') return 'Abholbereit';
    if (lifecycle === 'CONFIRMED' && fulfilmentStatus === 'PARTIALLY_READY') return 'Teilweise bereit';
    if (lifecycle === 'CONFIRMED' && fulfilmentStatus === 'IN_PRODUCTION') return 'In Fertigung';
    if (lifecycle === 'CONFIRMED' && fulfilmentStatus === 'ORDERED') return 'Bestellt';
    if (lifecycle === 'CONFIRMED' && fulfilmentStatus === 'PARTIALLY_ORDERED') return 'Teilbestellt';
    if (lifecycle === 'CONFIRMED') return 'Auftragsbestätigung';
    return 'Prüfung erforderlich';
  }

  function canonicalOrderViews() {
    if (!projection) return [];
    var allReview = reviewItemsFrom(projection);
    var fulfilments = new Map(array(projection.fulfilments).map(function (entry) { return [clean(entry.order_id), entry]; }));
    var invoiceLinks = array(projection.links && projection.links.orderInvoices);
    return array(projection.orders).map(function (order) {
      var orderId = clean(order.order_id);
      var documents = orderDocuments(projection, order);
      var invoiceIds = invoiceLinks.filter(function (link) { return clean(link.order_id) === orderId; })
        .map(function (link) { return clean(link.invoice_id); });
      var ids = new Set([orderId, clean(order.customer_id)].concat(invoiceIds).concat(documents.map(function (document) { return clean(document.document_id); })));
      var reviews = allReview.filter(function (item) { return issueReferences(item, ids); });
      var quarantined = reviews.some(issueRequiresQuarantine);
      var fulfilment = fulfilments.get(orderId) || null;
      var documentView = documents.map(function (document) {
        return {
          document_id: clean(document.document_id) || null,
          document_type: clean(document.document_type).toUpperCase() || null,
          content_status: clean(document.content_status).toUpperCase() || null,
          evidence_kind: clean(document.evidence_kind) || null,
          final: clean(document.content_status).toUpperCase() === 'FINAL',
          storage_reference: document.storage_reference || null,
          content_hash: document.content_hash || null
        };
      });
      return {
        order_id: orderId || null,
        order_number: order.order_number || null,
        customer_id: order.customer_id || null,
        lifecycle_status: order.lifecycle_status || null,
        fulfilment_status: (fulfilment && fulfilment.fulfilment_status) || order.fulfilment_status || null,
        display_status: displayStatus(order, fulfilment, documents, reviews),
        cost_estimate_evidence: documentView.filter(function (document) { return document.document_type === 'COST_ESTIMATE'; }),
        order_confirmation_evidence: documentView.filter(function (document) { return document.document_type === 'ORDER_CONFIRMATION'; }),
        invoice_ids: invoiceIds,
        documents: documentView,
        record_state: order.record_state || 'ACTIVE',
        quarantined: quarantined,
        authoritative: integrationState.authoritative === true && integrationState.stale === false && !quarantined,
        review_items: reviews
      };
    });
  }

  function getStatus() {
    return clone(integrationState);
  }

  function getProjection() {
    return clone(projection);
  }

  function getCanonicalOrderView(orderId) {
    var views = canonicalOrderViews();
    if (orderId == null || orderId === '') return clone(views);
    var match = views.find(function (entry) { return String(entry.order_id) === String(orderId); });
    return clone(match || null);
  }

  function getReviewItems() {
    return clone(reviewItemsFrom(projection));
  }

  function phaseLabel() {
    if (integrationState.phase === 'STALE' && integrationState.manualRefreshRequired === true) {
      return 'Manuelle Datenprüfung erforderlich';
    }
    var labels = {
      WAITING_DEPENDENCIES: 'Datenprüfung wartet',
      WAITING_STORAGE: 'Daten werden geladen',
      WAITING_RUNTIME: 'App wird geladen',
      CHECKING: 'Datenprüfung läuft',
      SHADOW_GREEN: 'Datenprüfung abgeschlossen · Freigabe aus',
      READ_ACTIVE: 'Sichere Datenansicht aktiv',
      REVIEW_REQUIRED: 'Altbestand geprüft',
      STALE: 'Datenansicht wird erneuert',
      BLOCKED: 'Sichere Datenansicht geschlossen'
    };
    return labels[integrationState.phase] || integrationState.phase;
  }

  function phaseColor() {
    if (integrationState.phase === 'READ_ACTIVE') return '#0b746b';
    if (integrationState.phase === 'SHADOW_GREEN') return '#42627a';
    if (integrationState.phase === 'REVIEW_REQUIRED') return '#42627a';
    if (integrationState.phase === 'BLOCKED' || integrationState.manualRefreshRequired === true) return '#9a4d00';
    return '#66736f';
  }

  function aggregateReviewItems(items) {
    var groups = [];
    var byKey = Object.create(null);
    array(items).forEach(function (item) {
      item = object(item);
      var code = clean(item.code) || 'REVIEW_REQUIRED';
      var message = clean(item.message) || 'Dieser Datensatz muss geprüft werden.';
      var key = code + '\u0000' + message;
      var group = byKey[key];
      if (!group) {
        group = byKey[key] = { code: code, message: message, count: 0 };
        groups.push(group);
      }
      group.count += 1;
    });
    return groups.sort(function (left, right) {
      return right.count - left.count || left.code.localeCompare(right.code, 'de');
    });
  }

  function reviewTopic(code) {
    var topics = {
      CANCELLED_FULFILMENT_UNRESOLVED: {
        label: 'Stornierte Aufträge',
        message: 'Der letzte Bearbeitungsstand vor der Stornierung ist nicht eindeutig.'
      },
      CORE_PROJECTION_REJECTED: {
        label: 'Nicht eindeutig übernehmbare Bestandsdaten',
        message: 'Mindestens ein Datensatz kann nicht eindeutig in die sichere Datenansicht übernommen werden.'
      },
      DUPLICATE_INVOICE_NUMBER: {
        label: 'Doppelte Rechnungsnummern',
        message: 'Eine Rechnungsnummer kommt mehrfach vor und muss eindeutig zugeordnet werden.'
      },
      INVOICE_FINALIZATION_UNVERIFIED: {
        label: 'Rechnungsabschluss',
        message: 'Es ist nicht eindeutig belegt, ob diese Rechnungen endgültig abgeschlossen wurden.'
      },
      PAYMENT_LEDGER_EVIDENCE_MISSING: {
        label: 'Zahlungsnachweise',
        message: 'Für diese Zahlungen fehlt ein eindeutiger Buchungsnachweis.'
      },
      PAYMENT_USED_AS_WORKFLOW_STATUS: {
        label: 'Zahlungs- und Auftragsstatus',
        message: 'Zahlungsstand und Bearbeitungsstand wurden vermischt und müssen getrennt geprüft werden.'
      }
    };
    return topics[clean(code).toUpperCase()] || null;
  }

  function reviewCountLabel(count) {
    return count === 1 ? '1 Hinweis' : count + ' Hinweise';
  }

  function reviewCountDativeLabel(count) {
    return count === 1 ? '1 Hinweis' : count + ' Hinweisen';
  }

  function panelMessage(groupCount) {
    var reviewCount = Number(integrationState.reviewCount) || 0;
    if (integrationState.phase === 'REVIEW_REQUIRED') {
      return 'Die bestehende App arbeitet unverändert weiter. ' + groupCount +
        (groupCount === 1 ? ' Altbestands-Thema bleibt' : ' Altbestands-Themen bleiben') +
        ' sicher im Hintergrundprotokoll; es wurden keine Daten verändert.';
    }
    if (integrationState.phase === 'READ_ACTIVE') {
      return 'Die sichere Datenansicht ist aktiv. Speichern erfolgt weiterhin über die bestehende App.';
    }
    if (integrationState.phase === 'SHADOW_GREEN') {
      return 'Die Prüfung ist abgeschlossen. Die neue Leseansicht ist noch nicht freigeschaltet.';
    }
    if (integrationState.phase === 'STALE' && integrationState.manualRefreshRequired === true) {
      return 'Seit der letzten Prüfung wurden Daten geändert. Bitte starten Sie die Prüfung erneut.';
    }
    if (integrationState.phase === 'STALE') {
      return 'Änderungen werden gesammelt; danach wird die sichere Leseansicht erneut geprüft.';
    }
    if (integrationState.phase === 'BLOCKED') {
      return 'Die neue sichere Datenansicht bleibt ausgeschaltet. Ihre bestehende App und Ihre Daten bleiben verfügbar.';
    }
    if (integrationState.phase === 'CHECKING') {
      return 'Bestandsdaten werden sicher geprüft. Dabei werden keine Daten verändert.';
    }
    return 'Die sichere Datenprüfung wird vorbereitet. Dabei werden keine Daten verändert.';
  }

  function ensurePanel() {
    if (!root || !root.document || !root.document.body) return null;
    if (panel && panel.isConnected) return panel;
    var existing = root.document.getElementById('sehviaCoreIntegrationPanel');
    if (existing) { panel = existing; return panel; }
    var style = root.document.createElement('style');
    style.id = 'sehviaCoreIntegrationStyle';
    style.textContent = '#sehviaCoreIntegrationPanel{position:fixed;right:10px;bottom:10px;z-index:2147482000;max-width:calc(100vw - 20px);font:12px/1.35 Arial,sans-serif;color:#23312e;background:#fff;border:1px solid #b9c9c5;border-radius:10px;box-shadow:0 7px 22px #1233}#sehviaCoreIntegrationPanel.sehvia-core-expanded{width:min(300px,calc(100vw - 20px))}#sehviaCoreIntegrationPanel.sehvia-core-collapsed{width:auto;border-radius:999px}#sehviaCoreIntegrationPanel details>summary{box-sizing:border-box;cursor:pointer;list-style:none;display:flex;align-items:center;min-height:44px;padding:8px 10px;font-weight:800;color:#fff;border-radius:9px}#sehviaCoreIntegrationPanel.sehvia-core-collapsed details>summary{max-width:calc(100vw - 20px);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;border-radius:999px}#sehviaCoreIntegrationPanel details[open]>summary{border-radius:9px 9px 0 0}#sehviaCoreIntegrationPanel summary::-webkit-details-marker{display:none}#sehviaCoreIntegrationBody{padding:9px 10px;max-height:32vh;overflow:auto}#sehviaCoreIntegrationBody p{margin:0 0 7px}#sehviaCoreIntegrationBody ul{margin:5px 0 8px;padding-left:18px}#sehviaCoreIntegrationBody li{margin-bottom:5px}#sehviaCoreIntegrationBody button{box-sizing:border-box;min-height:44px;padding:8px 12px;border:1px solid #0b746b;border-radius:7px;background:#eef8f6;color:#075b54;font:inherit;font-weight:700;cursor:pointer}@media print{#sehviaCoreIntegrationPanel{display:none!important}}';
    root.document.head.appendChild(style);
    panel = root.document.createElement('aside');
    panel.id = 'sehviaCoreIntegrationPanel';
    panel.setAttribute('aria-label', 'Status der sicheren Datenprüfung');
    var details = root.document.createElement('details');
    details.open = false;
    var summary = root.document.createElement('summary');
    summary.id = 'sehviaCoreIntegrationSummary';
    summary.setAttribute('aria-label', 'Prüfdetails anzeigen');
    var body = root.document.createElement('div');
    body.id = 'sehviaCoreIntegrationBody';
    var message = root.document.createElement('p');
    message.id = 'sehviaCoreIntegrationMessage';
    var list = root.document.createElement('ul');
    list.id = 'sehviaCoreIntegrationReviews';
    var refreshButton = root.document.createElement('button');
    refreshButton.id = 'sehviaCoreIntegrationRefresh';
    refreshButton.type = 'button';
    refreshButton.textContent = 'Erneut prüfen';
    refreshButton.addEventListener('click', function () { void refresh('manual'); });
    details.addEventListener('toggle', renderPanel);
    body.appendChild(message);
    body.appendChild(list);
    body.appendChild(refreshButton);
    details.appendChild(summary);
    details.appendChild(body);
    panel.appendChild(details);
    root.document.body.appendChild(panel);
    return panel;
  }

  function renderPanel() {
    if (!root || !root.document || !root.document.body) return;
    var host = ensurePanel();
    if (!host) return;
    var summary = host.querySelector('#sehviaCoreIntegrationSummary');
    var message = host.querySelector('#sehviaCoreIntegrationMessage');
    var list = host.querySelector('#sehviaCoreIntegrationReviews');
    var refreshButton = host.querySelector('#sehviaCoreIntegrationRefresh');
    var details = summary && summary.parentNode;
    var reviewItems = getReviewItems();
    var groups = aggregateReviewItems(reviewItems);
    if (summary) {
      var expanded = !!(details && details.open);
      var topicSuffix = integrationState.phase === 'REVIEW_REQUIRED' && groups.length
        ? ' · ' + groups.length + (groups.length === 1 ? ' Thema' : ' Themen')
        : '';
      var countSuffix = integrationState.phase !== 'REVIEW_REQUIRED' && integrationState.reviewCount
        ? ' · ' + reviewCountLabel(integrationState.reviewCount)
        : '';
      summary.textContent = '● ' + phaseLabel() + topicSuffix + countSuffix + (expanded ? ' · schließen' : ' · anzeigen');
      summary.setAttribute('aria-label', expanded ? 'Prüfdetails schließen' : 'Prüfdetails anzeigen');
      summary.style.background = phaseColor();
      host.className = expanded ? 'sehvia-core-expanded' : 'sehvia-core-collapsed';
    }
    if (message) {
      message.textContent = panelMessage(groups.length);
    }
    if (list) {
      while (list.firstChild) list.removeChild(list.firstChild);
      var visibleGroupCount = groups.length > MAX_VISIBLE_REVIEW_ROWS ? MAX_VISIBLE_REVIEW_ROWS - 1 : groups.length;
      groups.slice(0, visibleGroupCount).forEach(function (group) {
        var row = root.document.createElement('li');
        var topic = reviewTopic(group.code);
        row.textContent = (group.count > 1 ? group.count + '× ' : '') +
          (topic ? topic.label : 'Weitere Altbestandsprüfung');
        row.setAttribute('data-review-code', group.code);
        list.appendChild(row);
      });
      if (groups.length > visibleGroupCount) {
        var remainingGroups = groups.slice(visibleGroupCount);
        var remainingItems = remainingGroups.reduce(function (sum, group) { return sum + group.count; }, 0);
        var remaining = root.document.createElement('li');
        remaining.textContent = 'Weitere ' + remainingGroups.length + (remainingGroups.length === 1 ? ' Thema mit ' : ' Themen mit ') +
          reviewCountDativeLabel(remainingItems) + ' sind im Prüfprotokoll erhalten.';
        list.appendChild(remaining);
      }
      list.hidden = !list.childNodes.length;
    }
    if (refreshButton) {
      refreshButton.textContent = integrationState.manualRefreshRequired === true ? 'Jetzt manuell prüfen' : 'Erneut prüfen';
    }
  }

  function installBrowserListeners() {
    if (!root || !root.document || typeof root.addEventListener !== 'function') return;
    root.addEventListener('sehvia-storage-ready', attemptBootstrap);
    root.addEventListener('load', attemptBootstrap);
    if (root.document.readyState === 'loading') root.document.addEventListener('DOMContentLoaded', attemptBootstrap, { once: true });
    else root.setTimeout(attemptBootstrap, 0);
  }

  var publicApi = Object.freeze({
    version: VERSION,
    buildFlag: BUILD_FLAG,
    getStatus: getStatus,
    getProjection: getProjection,
    getCanonicalOrderView: getCanonicalOrderView,
    getReviewItems: getReviewItems,
    refresh: refresh
  });

  installBrowserListeners();
  return publicApi;
});
