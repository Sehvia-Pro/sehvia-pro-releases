(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.SehViaNavigation = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  const MAX_ENTRIES = 250;
  const entries = [];
  const validIntents = new WeakSet();
  let activeUserEvent = null;

  function activeMask() {
    return root.document?.querySelector?.('.panel.active')?.id || '';
  }

  function eventName(event) {
    const target = event?.target;
    const marker = target?.id || target?.dataset?.panel || target?.dataset?.to || target?.tagName || '';
    return [event?.type || '', marker].filter(Boolean).join(':');
  }

  function append(entry) {
    entries.push(Object.freeze(entry));
    if (entries.length > MAX_ENTRIES) entries.splice(0, entries.length - MAX_ENTRIES);
    const method = entry.allowed ? 'info' : 'error';
    root.console?.[method]?.('[SehVia Navigation]', entry);
    try { root.dispatchEvent?.(new root.CustomEvent('sehvia-navigation-debug', { detail: entry })); } catch (_) {}
    return entry;
  }

  function beginEvent(event) {
    if (!event?.isTrusted) return;
    const context = { event: eventName(event), at: new Date().toISOString() };
    activeUserEvent = context;
    setTimeout(() => { if (activeUserEvent === context) activeUserEvent = null; }, 0);
  }

  function captureIntent(trigger, functionName) {
    if (!activeUserEvent) return null;
    const intent = Object.freeze({
      trigger: String(trigger || activeUserEvent.event || 'Benutzeraktion'),
      event: activeUserEvent.event,
      functionName: String(functionName || '')
    });
    validIntents.add(intent);
    return intent;
  }

  function deferIntent(key, trigger, functionName) {
    const intent = captureIntent(trigger, functionName);
    if (!intent || !root.sessionStorage) return false;
    root.sessionStorage.setItem('sehviaNavigationIntent:' + key, JSON.stringify({
      trigger: intent.trigger,
      event: intent.event,
      functionName: intent.functionName,
      createdAt: Date.now()
    }));
    return true;
  }

  function consumeDeferredIntent(key) {
    if (!root.sessionStorage) return null;
    const storageKey = 'sehviaNavigationIntent:' + key;
    const raw = root.sessionStorage.getItem(storageKey);
    root.sessionStorage.removeItem(storageKey);
    if (!raw) return null;
    try {
      const saved = JSON.parse(raw);
      if (!Number.isFinite(saved.createdAt) || Date.now() - saved.createdAt > 15000) return null;
      const intent = Object.freeze({ trigger: saved.trigger, event: saved.event, functionName: saved.functionName });
      validIntents.add(intent);
      return intent;
    } catch (_) { return null; }
  }

  function browserHistoryIntent() {
    const intent = Object.freeze({ trigger: 'Browser-Zurück/Vorwärts', event: 'popstate', functionName: 'popstate' });
    validIntents.add(intent);
    return intent;
  }

  function request(id, perform, options) {
      const from = activeMask();
      const to = String(id || '');
      const intent = options?.intent;
      const explicitIntent = !!intent && validIntents.has(intent);
      const userAction = !!activeUserEvent || explicitIntent;
      const sameMask = !!to && from === to;
      const initialDashboard = !from && to === 'dashboard';
      const allowed = sameMask || initialDashboard || userAction;
      const event = activeUserEvent?.event || intent?.event || String(options?.event || '');
      const trigger = activeUserEvent?.event || intent?.trigger || String(options?.trigger || 'Direkter Funktionsaufruf');
      const functionName = intent?.functionName || String(options?.functionName || 'show');
      const entry = append({
        timestamp: new Date().toISOString(),
        previousMask: from,
        newMask: to,
        trigger,
        userAction,
        event,
        function: functionName,
        allowed,
        error: allowed ? '' : 'AUTOMATIC_NAVIGATION_BLOCKED'
      });
      if (!allowed) return false;
      if (explicitIntent) validIntents.delete(intent);
      if (sameMask) return true;
      perform?.();
      return entry.allowed;
  }

  function install(baseShow) {
    if (typeof baseShow !== 'function') return baseShow;
    if (baseShow.__sehviaNavigationGuard) return baseShow;
    const guarded = function (id, options) {
      return request(id, () => baseShow.call(this, id), options);
    };
    guarded.__sehviaNavigationGuard = true;
    guarded.__sehviaBaseShow = baseShow;
    return guarded;
  }

  function getEntries() { return entries.slice(); }
  function clear() { entries.length = 0; }

  root.document?.addEventListener?.('click', beginEvent, true);
  root.document?.addEventListener?.('change', beginEvent, true);
  root.document?.addEventListener?.('keydown', beginEvent, true);

  const api = Object.freeze({ install, request, captureIntent, deferIntent, consumeDeferredIntent, browserHistoryIntent, getEntries, clear, activeMask });
  root.sehviaNavigationDebug = api;
  if (typeof root.show === 'function') root.show = install(root.show);
  return api;
});
