'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.resolve(__dirname, '..', '..');
const navigationSource = fs.readFileSync(path.join(root, 'browser_test_merge_31042', 'sehvia-navigation.js'), 'utf8');
const indexSource = fs.readFileSync(path.join(root, 'browser_test_merge_31042', 'index.html'), 'utf8');
const appSource = fs.readFileSync(path.join(root, 'browser_test_merge_31042', 'sehvia-app.js'), 'utf8');
const coreIntegrationSource = fs.readFileSync(path.join(root, 'browser_test_merge_31042', 'sehvia-core-integration.js'), 'utf8');

class FakeDocument {
  constructor() {
    this.listeners = new Map();
    this.panels = ['dashboard', 'orders', 'customer'].map((id, index) => ({ id, active: index === 0 }));
  }
  addEventListener(type, listener, capture) {
    const list = this.listeners.get(type) || [];
    list.push({ listener, capture });
    this.listeners.set(type, list);
  }
  querySelector(selector) {
    if (selector === '.panel.active') return this.panels.find(panel => panel.active) || null;
    return null;
  }
  dispatchTrusted(type, target, handler) {
    const event = { type, target, isTrusted: true };
    for (const item of this.listeners.get(type) || []) if (item.capture) item.listener(event);
    handler?.(event);
    for (const item of this.listeners.get(type) || []) if (!item.capture) item.listener(event);
  }
}

class MemoryStorage {
  constructor(seed = {}) { this.values = new Map(Object.entries(seed)); }
  getItem(key) { return this.values.has(key) ? this.values.get(key) : null; }
  setItem(key, value) { this.values.set(key, String(value)); }
  removeItem(key) { this.values.delete(key); }
}

function createRuntime(storage = new MemoryStorage()) {
  const document = new FakeDocument();
  let baseCalls = 0;
  const context = {
    console: { info() {}, error() {} },
    document,
    sessionStorage: storage,
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
    dispatchEvent() {},
    queueMicrotask,
    Date,
    setTimeout,
    clearTimeout,
    module: { exports: {} },
    exports: {}
  };
  context.globalThis = context;
  context.show = id => {
    baseCalls += 1;
    document.panels.forEach(panel => { panel.active = panel.id === id; });
  };
  vm.runInNewContext(navigationSource, context, { filename: 'sehvia-navigation.js' });
  return { context, document, api: context.module.exports, baseCalls: () => baseCalls };
}

async function run() {
  const runtime = createRuntime();
  const { context, document, api } = runtime;

  assert.strictEqual(api.activeMask(), 'dashboard');
  assert.strictEqual(context.show('orders', { functionName: 'autosave', trigger: 'Autosave' }), false);
  assert.strictEqual(api.activeMask(), 'dashboard', 'Autosave darf die Maske nicht wechseln');
  assert.strictEqual(api.getEntries().at(-1).error, 'AUTOMATIC_NAVIGATION_BLOCKED');
  assert.strictEqual(api.getEntries().at(-1).userAction, false);

  for (const source of ['Bestandsdatenprüfung', 'Migration', 'Core-Shadow-Prüfung', 'Re-Render']) {
    assert.strictEqual(context.show('customer', { functionName: source, trigger: source }), false);
    assert.strictEqual(api.activeMask(), 'dashboard');
  }

  document.dispatchTrusted('click', { id: 'ordersButton', tagName: 'BUTTON' }, () => context.show('orders'));
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.strictEqual(api.activeMask(), 'orders', 'Vertrauenswürdiger Klick muss navigieren');
  const clickEntry = api.getEntries().at(-1);
  assert.strictEqual(clickEntry.userAction, true);
  assert.match(clickEntry.event, /^click:ordersButton$/);

  const callsAfterClick = runtime.baseCalls();
  document.dispatchTrusted('click', { id: 'ordersButton', tagName: 'BUTTON' }, () => context.show('orders'));
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.strictEqual(runtime.baseCalls(), callsAfterClick, 'Doppelauslösung derselben Maske darf keinen zweiten Wechsel ausführen');

  let asyncIntent;
  document.dispatchTrusted('click', { id: 'saveButton', tagName: 'BUTTON' }, () => {
    asyncIntent = api.captureIntent('Speichern abgeschlossen', 'saveHandler');
  });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.ok(asyncIntent);
  assert.strictEqual(context.show('customer', { intent: asyncIntent }), true);
  assert.strictEqual(api.activeMask(), 'customer');
  assert.strictEqual(context.show('orders', { intent: asyncIntent }), false, 'Intent darf nur einmal verwendet werden');

  const storage = new MemoryStorage();
  const first = createRuntime(storage);
  first.document.dispatchTrusted('click', { id: 'newCustomer', tagName: 'BUTTON' }, () => {
    assert.strictEqual(first.api.deferIntent('new-customer', 'Neuer Kunde', 'newCustomer'), true);
  });
  await new Promise(resolve => setTimeout(resolve, 0));
  const second = createRuntime(storage);
  const deferred = second.api.consumeDeferredIntent('new-customer');
  assert.ok(deferred, 'Expliziter Benutzer-Intent muss einen Reload einmalig überstehen');
  assert.strictEqual(second.context.show('customer', { intent: deferred }), true);
  assert.strictEqual(second.api.consumeDeferredIntent('new-customer'), null);

  assert.ok(indexSource.indexOf('sehvia-navigation.js') < indexSource.indexOf('sehvia-app.js'), 'Guard muss vor App-Initialisierung geladen werden');
  assert.ok(indexSource.includes('sehviaNavigationDebug?.request(id,perform,options)'), 'Die lexikalische show()-Grenze muss den Guard direkt verwenden');
  assert.ok(!appSource.includes("else if (typeof show === 'function') show('dashboard')"), 'Modulinstallation darf nicht zum Dashboard navigieren');
  assert.ok(appSource.includes("consumeDeferredIntent('new-customer')"), 'Reload-Navigation braucht einen gebundenen Benutzer-Intent');
  assert.ok(!/\bshow\s*\(/.test(coreIntegrationSource), 'Shadow-/Bestandsdatenprüfung darf keine Hauptmaske öffnen');

  const inlineScripts = [...indexSource.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)]
    .filter(match => !/\bsrc\s*=/.test(match[0]))
    .map(match => match[1]);
  inlineScripts.forEach((source, index) => new vm.Script(source, { filename: `index-inline-${index + 1}.js` }));
  assert.ok(inlineScripts.length >= 6, 'Alle Inline-Skripte müssen syntaktisch geprüft werden');

  console.log('SehVia navigation guard: 22/22 tests passed');
}

run().catch(error => {
  console.error(error.stack || error);
  process.exitCode = 1;
});
