'use strict';

const fs = require('node:fs');
const vm = require('node:vm');
const { generateKeyPairSync, sign } = require('node:crypto');
const testKeys = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const testLicense = { v: 1, licenseId: 'test-license-31474', business: 'SehVia Test', issuedAt: '2026-01-01T00:00:00.000Z', maxDevices: 1 };
const testPayload = Buffer.from(JSON.stringify(testLicense)).toString('base64url');
const testCode = 'SV1.' + testPayload + '.' + sign('sha256', Buffer.from(testPayload), { key: testKeys.privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url');

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function memoryStorage() {
  const values = new Map();
  return {
    getItem(key) {
      return values.has(String(key)) ? values.get(String(key)) : null;
    },
    setItem(key, value) {
      values.set(String(key), String(value));
    },
    removeItem(key) {
      values.delete(String(key));
    },
    clear() {
      values.clear();
    }
  };
}

function createDomStub() {
  const byId = new Map();
  let document;

  function classList() {
    const classes = new Set();
    return {
      add(...names) { names.forEach(name => classes.add(name)); },
      remove(...names) { names.forEach(name => classes.delete(name)); },
      contains(name) { return classes.has(name); },
      toggle(name, force) {
        if (force === true) classes.add(name);
        else if (force === false) classes.delete(name);
        else if (classes.has(name)) classes.delete(name);
        else classes.add(name);
        return classes.has(name);
      }
    };
  }

  function registerIds(markup) {
    const expression = /\bid=["']([^"']+)["']/g;
    let match;
    while ((match = expression.exec(String(markup)))) {
      if (!byId.has(match[1])) {
        const child = createElement('div');
        child.id = match[1];
        byId.set(match[1], child);
      }
    }
  }

  function createElement(tagName) {
    let markup = '';
    const element = {
      tagName: String(tagName || 'div').toUpperCase(),
      id: '',
      hidden: false,
      value: '',
      textContent: '',
      dataset: {},
      style: { removeProperty() {} },
      classList: classList(),
      children: [],
      parentNode: null,
      append(...nodes) {
        nodes.forEach(node => {
          if (node && typeof node === 'object') {
            node.parentNode = element;
            element.children.push(node);
            if (node.id) byId.set(node.id, node);
          }
        });
      },
      prepend(...nodes) { element.append(...nodes); },
      before() {},
      remove() {
        if (element.id) byId.delete(element.id);
      },
      addEventListener() {},
      removeEventListener() {},
      setAttribute(name, value) {
        if (name === 'id') {
          element.id = String(value);
          byId.set(element.id, element);
        }
      },
      querySelector(selector) { return document.querySelector(selector); },
      querySelectorAll() { return []; },
      closest() { return null; },
      insertAdjacentElement(_position, node) { element.append(node); return node; },
      click() {}
    };
    Object.defineProperty(element, 'innerHTML', {
      get() { return markup; },
      set(value) {
        markup = String(value);
        registerIds(markup);
      }
    });
    return element;
  }

  document = {
    hidden: false,
    createElement,
    querySelector(selector) {
      const match = String(selector || '').match(/^#([A-Za-z0-9_-]+)$/);
      return match ? (byId.get(match[1]) || null) : null;
    },
    querySelectorAll() { return []; },
    addEventListener() {},
    removeEventListener() {},
    body: null,
    head: null,
    documentElement: null
  };
  document.body = createElement('body');
  document.head = createElement('head');
  document.documentElement = createElement('html');
  return document;
}

function loadSehviaAppInternals(options) {
  const appPath = options.appPath;
  const domain = options.domain;
  let rawOrders = clone(options.orders || []);
  const confirmations = [];
  const confirmAnswers = [];
  const localStorage = memoryStorage();
  const sessionStorage = memoryStorage();
  const document = createDomStub();
  let timerId = 0;

  const context = {
    console,
    document,
    localStorage,
    sessionStorage,
    navigator: { userAgent: 'SehVia-Node-Harness' },
    location: { protocol: 'file:', href: '' },
    URL: { createObjectURL() { return 'blob:harness'; }, revokeObjectURL() {} },
    Blob: class Blob {},
    Map,
    Set,
    Date,
    Math,
    JSON,
    Number,
    String,
    Boolean,
    Array,
    Object,
    RegExp,
    Error,
    Promise,
    Intl,
    TextEncoder,
    TextDecoder,
    Uint8Array,
    crypto: globalThis.crypto,
    atob: value => Buffer.from(String(value), 'base64').toString('binary'),
    btoa: value => Buffer.from(String(value), 'binary').toString('base64'),
    setTimeout() { timerId += 1; return timerId; },
    clearTimeout() {},
    setInterval() { timerId += 1; return timerId; },
    clearInterval() {},
    alert() {},
    prompt() { return null; },
    confirm(message) {
      confirmations.push(String(message));
      return confirmAnswers.length ? confirmAnswers.shift() : true;
    },
    getOrders() { return clone(rawOrders); },
    saveOrders(records) {
      rawOrders = clone(records || []);
      return clone(rawOrders);
    },
    saveCustomerMasters() {},
    loadCustomerMasters() { return []; },
    syncCustomerMasters() { return []; }
  };
  context.window = context;
  context.globalThis = context;
  context.window.SehViaDomain = domain;
  context.window.SehViaLicense = { verify: async () => testLicense, publicKey: testKeys.publicKey.export({ format: 'jwk' }) };
  localStorage.setItem('sehviaLicenseCodeV1', testCode);
  context.window.addEventListener = () => {};
  context.window.removeEventListener = () => {};
  context.window.open = () => null;
  context.window.print = () => {};

  const marker = "  document.querySelector('#createInvoice')?.addEventListener";
  const original = fs.readFileSync(appPath, 'utf8');
  if (!original.includes(marker)) {
    throw new Error('Harness-Instrumentierung fehlgeschlagen: Initialisierungsmarker nicht gefunden.');
  }
  const exposure = [
    '  window.__SEHVIA_NODE_HARNESS__ = Object.freeze({',
    '    domainInputOrder, domainOperationId, domainOrderContent, domainStatusTransition,',
    '    orderWorkflow, isCountedOrder, isOrderInRecycleBin, allOrdersIncludingTrash,',
    '    recycleBinOrders, moveOrderToRecycleBin, restoreOrderFromRecycleBin, installOrderRecycleBin,',
    '    oneDriveSnapshot, oneDriveSnapshotDigest, markOneDriveConflict, normalizeOneDriveOrder,',
    '    mergeOrderEntry, mergeCloudData, resolveOneDriveConflict, resolveAllLocalOneDriveConflicts, renderOneDriveConflicts, oneDriveConflictDetails, oneDriveStatusTarget, oneDriveHttp, oneDriveConfig, oneDriveAccessToken, currentCloudPayload, syncOneDrive, scheduleOneDriveSync, installOneDriveSync, encryptCloudPayload, decryptCloudPayload, newOneDriveRecoveryCode, normalizeOneDriveRecoveryCode, unwrapOneDriveSecret, oneDriveMaster, changeOneDrivePassword, showOneDriveRecoverySheet, oneDriveRecoveryDocument, ensureOneDriveDialog, openOneDriveDialog, setOneDrivePasswordVisible,',
    '    invoiceCustomerNumber, validatedStoredInvoice, invoiceDocument, reconstructedPaidInvoice, printStoredInvoiceSnapshot',
    '  });',
    '  return;',
    marker
  ].join('\n');
  const instrumented = original.replace(marker, exposure);
  vm.createContext(context);
  vm.runInContext(instrumented, context, { filename: appPath });

  if (!context.__SEHVIA_NODE_HARNESS__) {
    throw new Error('Die isolierten App-Schnittstellen wurden nicht bereitgestellt.');
  }

  return {
    api: context.__SEHVIA_NODE_HARNESS__,
    context,
    getRawOrders: () => clone(rawOrders),
    setRawOrders: records => { rawOrders = clone(records || []); },
    confirmations,
    answerConfirmations: (...answers) => { confirmAnswers.push(...answers.map(Boolean)); }
  };
}

module.exports = { loadSehviaAppInternals };
