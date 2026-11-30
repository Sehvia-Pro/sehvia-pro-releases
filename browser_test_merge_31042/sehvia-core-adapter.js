/*
 * SehViaCoreAdapter 2.0.0-shadow.1
 *
 * Read-only bridge between the existing SehVia browser persistence and the
 * canonical SehViaCore.  The adapter is deliberately shadow-first:
 *
 * - existing records are never updated, deleted, merged or renumbered;
 * - OneDrive is never contacted and its local cache is never written;
 * - the only allowed write is a create-once, read-back-verified safety
 *   snapshot in the existing IndexedDB key/value store;
 * - Core write activation is not implemented here.  A successful gate may
 *   enable Core reads for comparison, while the legacy application remains
 *   authoritative.
 */
(function (root, factory) {
  'use strict';

  var core = root && root.SehViaCore;
  if (typeof module === 'object' && module.exports) {
    if (!core && typeof require === 'function') {
      try { core = require('./sehvia-core.js'); } catch (_) {}
    }
    module.exports = factory(core);
  } else if (root) {
    root.SehViaCoreAdapter = factory(core);
  }
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function (defaultCore) {
  'use strict';

  var ADAPTER_VERSION = '2.0.0-shadow.1';
  var SNAPSHOT_FORMAT = 'sehvia-core-pre-integration-snapshot-v1';
  var PROJECTION_FORMAT = 'sehvia-core-shadow-projection-v1';
  var RAW_FORMAT = 'sehvia-legacy-raw-inventory-v1';
  var SNAPSHOT_KEY = 'sehviaCorePreIntegrationSnapshotV1';
  var DB_NAME = 'SehViaHausbesuchDB';
  var DB_STORE = 'kv';

  var LOCAL_KEYS = Object.freeze({
    customers: 'sehviaCustomerMastersV1',
    oneDriveConfig: 'sehviaOneDriveConfigV1',
    oneDriveTombstones: 'sehviaOneDriveDeletedOrdersV1',
    customerTombstones: 'sehviaOneDriveDeletedCustomersV1',
    bases: 'sehviaOneDriveOrderBasesV1'
  });

  var DEFAULT_FLAGS = Object.freeze({
    shadowMode: true,
    compareOnLoad: true,
    coreReads: false,
    coreWrites: false
  });

  function AdapterError(code, message, details) {
    this.name = 'AdapterError';
    this.code = code;
    this.message = message;
    this.details = details || {};
    if (Error.captureStackTrace) Error.captureStackTrace(this, AdapterError);
  }
  AdapterError.prototype = Object.create(Error.prototype);
  AdapterError.prototype.constructor = AdapterError;

  function fail(code, message, details) {
    throw new AdapterError(code, message, details);
  }

  function own(value, key) {
    return Object.prototype.hasOwnProperty.call(value, key);
  }

  function isObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  function array(value) {
    return Array.isArray(value) ? value : [];
  }

  function object(value) {
    return isObject(value) ? value : {};
  }

  function text(value) {
    return value == null ? '' : String(value);
  }

  function clean(value) {
    return text(value).trim();
  }

  function nullable(value) {
    return value === undefined || value === null || value === '' ? null : clone(value);
  }

  function clone(value) {
    if (value === undefined) return undefined;
    if (value === null || typeof value !== 'object') return value;
    if (typeof structuredClone === 'function') {
      try { return structuredClone(value); } catch (_) {}
    }
    return JSON.parse(JSON.stringify(value));
  }

  function deepFreeze(value, seen) {
    if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
    seen = seen || [];
    if (seen.indexOf(value) !== -1) return value;
    seen.push(value);
    Object.keys(value).forEach(function (key) { deepFreeze(value[key], seen); });
    return Object.freeze(value);
  }

  function canonicalize(value, ancestors) {
    if (value === null || typeof value !== 'object') {
      if (typeof value === 'number' && !Number.isFinite(value)) return String(value);
      if (value === undefined) return '[undefined]';
      return value;
    }
    ancestors = ancestors || [];
    if (ancestors.indexOf(value) !== -1) return '[circular]';
    var nextAncestors = ancestors.concat([value]);
    if (Array.isArray(value)) return value.map(function (entry) { return canonicalize(entry, nextAncestors); });
    var result = {};
    Object.keys(value).sort().forEach(function (key) {
      if (key === '__proto__' || key === 'prototype' || key === 'constructor') return;
      result[key] = canonicalize(value[key], nextAncestors);
    });
    return result;
  }

  function stableStringify(value) {
    return JSON.stringify(canonicalize(value));
  }

  function utf8Bytes(value) {
    var input = String(value == null ? '' : value);
    if (typeof TextEncoder === 'function') return Array.prototype.slice.call(new TextEncoder().encode(input));
    var encoded = unescape(encodeURIComponent(input));
    var bytes = [];
    for (var index = 0; index < encoded.length; index += 1) bytes.push(encoded.charCodeAt(index));
    return bytes;
  }

  // Small synchronous SHA-256 implementation keeps projection fingerprints,
  // snapshot digests and conservative shadow IDs identical in Browser,
  // Android WebView and CommonJS.
  function sha256(value) {
    var bytes = utf8Bytes(value);
    var bitLength = bytes.length * 8;
    bytes.push(0x80);
    while ((bytes.length % 64) !== 56) bytes.push(0);
    var high = Math.floor(bitLength / 0x100000000);
    var low = bitLength >>> 0;
    for (var highShift = 24; highShift >= 0; highShift -= 8) bytes.push((high >>> highShift) & 0xff);
    for (var lowShift = 24; lowShift >= 0; lowShift -= 8) bytes.push((low >>> lowShift) & 0xff);

    var constants = [
      0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
      0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
      0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
      0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
      0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
      0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
      0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
      0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
    ];
    var hash = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    var words = new Array(64);
    function rotateRight(number, amount) { return (number >>> amount) | (number << (32 - amount)); }

    for (var offset = 0; offset < bytes.length; offset += 64) {
      var index;
      for (index = 0; index < 16; index += 1) {
        var base = offset + index * 4;
        words[index] = ((bytes[base] << 24) | (bytes[base + 1] << 16) | (bytes[base + 2] << 8) | bytes[base + 3]) >>> 0;
      }
      for (index = 16; index < 64; index += 1) {
        var word15 = words[index - 15];
        var word2 = words[index - 2];
        var sigma0 = rotateRight(word15, 7) ^ rotateRight(word15, 18) ^ (word15 >>> 3);
        var sigma1 = rotateRight(word2, 17) ^ rotateRight(word2, 19) ^ (word2 >>> 10);
        words[index] = (words[index - 16] + sigma0 + words[index - 7] + sigma1) >>> 0;
      }
      var a = hash[0], b = hash[1], c = hash[2], d = hash[3];
      var e = hash[4], f = hash[5], g = hash[6], h = hash[7];
      for (index = 0; index < 64; index += 1) {
        var upper1 = rotateRight(e, 6) ^ rotateRight(e, 11) ^ rotateRight(e, 25);
        var choose = (e & f) ^ ((~e) & g);
        var temporary1 = (h + upper1 + choose + constants[index] + words[index]) >>> 0;
        var upper0 = rotateRight(a, 2) ^ rotateRight(a, 13) ^ rotateRight(a, 22);
        var majority = (a & b) ^ (a & c) ^ (b & c);
        var temporary2 = (upper0 + majority) >>> 0;
        h = g; g = f; f = e; e = (d + temporary1) >>> 0;
        d = c; c = b; b = a; a = (temporary1 + temporary2) >>> 0;
      }
      hash[0] = (hash[0] + a) >>> 0; hash[1] = (hash[1] + b) >>> 0;
      hash[2] = (hash[2] + c) >>> 0; hash[3] = (hash[3] + d) >>> 0;
      hash[4] = (hash[4] + e) >>> 0; hash[5] = (hash[5] + f) >>> 0;
      hash[6] = (hash[6] + g) >>> 0; hash[7] = (hash[7] + h) >>> 0;
    }
    return hash.map(function (word) { return ('00000000' + word.toString(16)).slice(-8); }).join('');
  }

  function digestValue(value) {
    return 'sha256:' + sha256(stableStringify(value));
  }

  function digestFragment(value, length) {
    return sha256(stableStringify(value)).slice(0, length || 24);
  }

  function safeJson(raw, fallback) {
    if (raw == null || raw === '') return clone(fallback);
    if (typeof raw !== 'string') return clone(raw);
    try { return JSON.parse(raw); } catch (_) { return clone(fallback); }
  }

  function readLocalSnapshotValue(storage, key, fallback, errors) {
    if (!storage || typeof storage.getItem !== 'function') return clone(fallback);
    var raw;
    try { raw = storage.getItem(key); }
    catch (error) {
      errors.push({ code: 'LOCAL_STORAGE_READ_FAILED', key: key, message: error.message || String(error) });
      return clone(fallback);
    }
    if (raw == null || raw === '') return clone(fallback);
    try { return JSON.parse(raw); }
    catch (error) {
      errors.push({ code: 'LOCAL_STORAGE_JSON_INVALID', key: key, message: error.message || String(error) });
      return clone(fallback);
    }
  }

  function identifier(value) {
    var result = clean(value);
    return result === '__proto__' || result === 'prototype' || result === 'constructor' ? '' : result;
  }

  function firstIdentifier(values) {
    for (var index = 0; index < values.length; index += 1) {
      var result = identifier(values[index]);
      if (result) return result;
    }
    return '';
  }

  function unique(values) {
    var seen = Object.create(null);
    var result = [];
    values.forEach(function (value) {
      var key = String(value);
      if (own(seen, key)) return;
      seen[key] = true;
      result.push(value);
    });
    return result;
  }

  function sorted(values) {
    return values.slice().sort(function (left, right) {
      return String(left).localeCompare(String(right), 'de');
    });
  }

  function isoTimestamp(value, fallback) {
    var parsed = new Date(value || fallback || 0);
    return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : new Date(0).toISOString();
  }

  function moneyMinor(value) {
    if (value == null || value === '') return 0;
    if (typeof value === 'number') return Number.isFinite(value) ? Math.round(value * 100) : 0;
    var raw = clean(value).replace(/\s/g, '').replace(/€/g, '');
    if (!raw) return 0;
    var comma = raw.lastIndexOf(',');
    var dot = raw.lastIndexOf('.');
    if (comma > dot) raw = raw.replace(/\./g, '').replace(',', '.');
    else if (dot > comma && comma >= 0) raw = raw.replace(/,/g, '');
    else if (comma >= 0) raw = raw.replace(',', '.');
    var number = Number(raw);
    return Number.isFinite(number) ? Math.round(number * 100) : 0;
  }

  function fieldsOf(order) {
    return object(order && order.data && order.data.fields);
  }

  function issue(code, severity, message, details) {
    return {
      code: code,
      severity: severity,
      message: message,
      details: details ? clone(details) : null
    };
  }

  function sortIssues(items) {
    return items.sort(function (left, right) {
      return left.code.localeCompare(right.code, 'de') || stableStringify(left.details).localeCompare(stableStringify(right.details), 'de');
    });
  }

  function normalizeLegacyStatus(value) {
    return clean(value).toLocaleLowerCase('de').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  }

  function classifyLegacyStatus(value) {
    var normalized = normalizeLegacyStatus(value);
    var result = {
      input: clean(value),
      normalized: normalized,
      known: true,
      lifecycle_status: 'DRAFT',
      fulfilment_status: 'NOT_ORDERED',
      document_type: null,
      lossy: false
    };
    if (!normalized || normalized === 'entwurf' || normalized === 'draft') return result;
    if (['kostenvoranschlag', 'kosten voranschlag', 'kva', 'kv', 'angebot'].indexOf(normalized) !== -1) {
      result.document_type = 'COST_ESTIMATE';
      return result;
    }
    if (['auftragsbestatigung', 'auftrags bestatigung', 'auftrag bestatigt', 'completed', 'bestatigt'].indexOf(normalized) !== -1) {
      result.lifecycle_status = 'CONFIRMED';
      result.document_type = 'ORDER_CONFIRMATION';
      return result;
    }
    if (['bestellt', 'order placed'].indexOf(normalized) !== -1) {
      result.lifecycle_status = 'CONFIRMED';
      result.fulfilment_status = 'ORDERED';
      return result;
    }
    if (['fertigung', 'in fertigung', 'in bearbeitung', 'bearbeitung', 'anpassung', 'in anpassung'].indexOf(normalized) !== -1) {
      result.lifecycle_status = 'CONFIRMED';
      result.fulfilment_status = 'IN_PRODUCTION';
      return result;
    }
    if (['abholbereit', 'abhol bereit', 'eingetroffen', 'termin vereinbart', 'fertig', 'bereit'].indexOf(normalized) !== -1) {
      result.lifecycle_status = 'CONFIRMED';
      result.fulfilment_status = 'READY_FOR_HANDOVER';
      return result;
    }
    if (['versand', 'im versand', 'versandt', 'verschickt'].indexOf(normalized) !== -1) {
      result.lifecycle_status = 'CONFIRMED';
      result.fulfilment_status = 'READY_FOR_HANDOVER';
      result.lossy = true;
      return result;
    }
    if (['ausgeliefert', 'abgegeben', 'abgeschlossen'].indexOf(normalized) !== -1) {
      // Handover is a fulfilment fact.  It does not prove that every
      // operational task was closed (Core E2E-18).
      result.lifecycle_status = 'CONFIRMED';
      result.fulfilment_status = 'HANDED_OVER';
      return result;
    }
    if (['bezahlt', 'paid'].indexOf(normalized) !== -1) {
      result.lifecycle_status = 'CONFIRMED';
      result.fulfilment_status = 'HANDED_OVER';
      return result;
    }
    if (['storniert', 'storno', 'cancelled', 'canceled'].indexOf(normalized) !== -1) {
      result.lifecycle_status = 'CANCELLED';
      // Cancellation must not erase an already reached fulfilment fact.  The
      // owning order projection resolves this from its append-only history.
      result.fulfilment_status = null;
      result.requires_previous_fulfilment = true;
      return result;
    }
    if (normalized === 'papierkorb' || normalized === 'recycle bin') {
      result.known = false;
      result.lifecycle_status = 'DRAFT';
      result.record_state = 'TRASH';
      return result;
    }
    result.known = false;
    return result;
  }

  function legacyOrderStatus(order) {
    var fields = fieldsOf(order);
    var recycle = object(order && (order.recycleBin || order.trash));
    return recycle.previousWorkflowStatus || recycle.previousFieldsWorkflowStatus || order.workflowStatus || fields.workflowStatus ||
      (order.status === 'draft' ? 'Entwurf' : order.status === 'completed' ? 'Auftragsbestätigung' : order.status);
  }

  function cancellationFulfilment(order) {
    var fields = fieldsOf(order);
    var sources = [order.auditTrail, order.statusHistory, order.workflowHistory, fields.statusHistory, fields.workflowStatusHistory];
    var events = [];
    sources.forEach(function (source) { array(source).forEach(function (entry) { if (isObject(entry)) events.push(entry); }); });
    events.sort(function (left, right) { return clean(left.at).localeCompare(clean(right.at)); });
    for (var index = events.length - 1; index >= 0; index -= 1) {
      var event = events[index];
      var target = normalizeLegacyStatus(event.to || event.status || event.workflowStatus);
      if (['storniert', 'storno', 'cancelled', 'canceled'].indexOf(target) === -1) continue;
      var previousRaw = event.from || event.previousStatus || event.previousWorkflowStatus;
      if (!clean(previousRaw)) continue;
      var previous = classifyLegacyStatus(previousRaw);
      if (previous.known && previous.lifecycle_status !== 'CANCELLED' && previous.fulfilment_status) return previous.fulfilment_status;
    }
    var explicitRaw =
      order.cancelledFromWorkflowStatus ||
      (order.cancellationMetadata && order.cancellationMetadata.previousWorkflowStatus) ||
      (order.cancellation_metadata && order.cancellation_metadata.previous_workflow_status);
    if (!clean(explicitRaw)) return null;
    var explicitPrevious = classifyLegacyStatus(explicitRaw);
    return explicitPrevious.known && explicitPrevious.lifecycle_status !== 'CANCELLED' ? explicitPrevious.fulfilment_status : null;
  }

  function customerIdentity(customer) {
    return [customer.lastName, customer.firstName, customer.birth].map(function (part) {
      return clean(part).toLocaleLowerCase('de').replace(/\s+/g, ' ');
    }).join('|');
  }

  function redactOneDriveConfig(value) {
    var source = object(value);
    var result = {};
    var credentialFields = [];
    Object.keys(source).forEach(function (key) {
      if (/token|passphrase|secret|password|authorization/i.test(key)) {
        result[key] = source[key] ? '[redacted]' : source[key];
        if (source[key]) credentialFields.push(key);
      } else result[key] = clone(source[key]);
    });
    result._credentialFieldsPresent = sorted(credentialFields);
    return result;
  }

  function backupSourceMaterial(raw) {
    raw = object(raw);
    return {
      idb: clone(raw.idb || {}),
      local: clone(raw.local || {}),
      runtime: clone(raw.runtime || {}),
      boundaries: clone(raw.boundaries || {}),
      errors: clone(raw.errors || [])
    };
  }

  function sourceMaterial(raw) {
    var material = backupSourceMaterial(raw);
    // The live draft is an autosave buffer, not a committed business fact. It
    // is retained byte-for-byte in the immutable initial safety snapshot, but
    // must not invalidate an otherwise stable activation/reconciliation run.
    if (isObject(material.idb)) {
      delete material.idb.draft;
      material.idb.entries = array(material.idb.entries).filter(function (record) {
        return String(record && record.key || '') !== 'draft';
      });
    }
    return material;
  }

  function selectOrders(raw) {
    var idbOrders = array(raw && raw.idb && raw.idb.orders);
    return clone(idbOrders.length ? idbOrders : array(raw && raw.runtime && raw.runtime.orders));
  }

  function selectCustomers(raw) {
    var localCustomers = array(raw && raw.local && raw.local.customers);
    return clone(localCustomers.length ? localCustomers : array(raw && raw.runtime && raw.runtime.customers));
  }

  function parseInvoice(order, blockers) {
    var fields = fieldsOf(order);
    if (!fields.invoiceJson && !order.invoice) return null;
    var parsed = order.invoice || safeJson(fields.invoiceJson, null);
    if (!isObject(parsed)) {
      blockers.push(issue('INVOICE_JSON_UNREADABLE', 'blocker', 'Gespeicherte Rechnungsdaten sind kein lesbares Objekt.', { orderId: identifier(order.id) }));
      return null;
    }
    return parsed;
  }

  function invoiceTotalMinor(invoice, fields) {
    var items = array(invoice && invoice.items);
    if (items.length) {
      return items.reduce(function (sum, item) {
        var quantity = Number(item.quantity == null ? 1 : item.quantity);
        if (!Number.isFinite(quantity)) quantity = 1;
        return sum + Math.round(quantity * moneyMinor(item.unitPrice == null ? item.price : item.unitPrice));
      }, 0);
    }
    if (invoice && invoice.total != null) return moneyMinor(invoice.total);
    if (invoice && invoice.grandTotal != null) return moneyMinor(invoice.grandTotal);
    return moneyMinor(fields.totalPrice || fields.clPrice);
  }

  function paymentStatus(value) {
    var normalized = normalizeLegacyStatus(value);
    if (normalized === 'bezahlt' || normalized === 'paid') return 'PAID';
    if (normalized === 'teilbezahlt' || normalized === 'teil bezahlt' || normalized === 'partially paid') return 'PARTIALLY_PAID';
    if (normalized === 'storniert' || normalized === 'cancelled') return 'CANCELLED';
    return 'UNPAID';
  }

  function duplicateFindings(entities, idField, kind, blockers) {
    var seen = Object.create(null);
    entities.forEach(function (entity, index) {
      var id = entity[idField];
      if (!id) return;
      if (own(seen, id)) {
        blockers.push(issue('DUPLICATE_' + kind.toUpperCase() + '_ID', 'blocker', 'Eine technische ID ist mehrfach belegt.', {
          id: id,
          firstIndex: seen[id],
          secondIndex: index
        }));
      } else seen[id] = index;
    });
  }

  function addDocumentMarker(projection, order, orderId, type, number, source, warnings, relatedType, relatedId, explicitOverride) {
    var explicit = object(order.documents);
    var explicitList = Array.isArray(order.documents)
      ? order.documents
      : ((explicit.document_id || explicit.id) ? [explicit] : Object.keys(explicit).map(function (key) { return explicit[key]; }));
    var existing = explicitOverride || explicitList.find(function (document) {
      return clean(document && (document.document_type || document.type)).toUpperCase() === type;
    });
    var id = firstIdentifier([
      existing && (existing.document_id || existing.id),
      'shadow-document-' + digestFragment({ orderId: orderId, documentType: type, number: clean(number) })
    ]);
    var synthetic = !(existing && (existing.document_id || existing.id));
    var storageReference = existing && (existing.storage_reference || existing.storageReference);
    var contentHash = existing && (existing.content_hash || existing.contentHash);
    var explicitFinal = !!(existing && clean(existing.content_status || existing.contentStatus || existing.status).toUpperCase() === 'FINAL' && storageReference && contentHash && !synthetic);
    var document = {
      document_id: id,
      document_number: clean(existing && (existing.document_number || existing.number) || number) || null,
      document_type: type,
      related_entity_type: relatedType || 'ORDER',
      related_entity_id: relatedId || orderId,
      content_status: explicitFinal ? 'FINAL' : 'LEGACY_EVIDENCE',
      storage_reference: storageReference || null,
      content_hash: contentHash || null,
      synthetic_id: synthetic,
      evidence_kind: existing ? 'explicit_document' : source,
      legacy_raw: clone(existing || { status: legacyOrderStatus(order) })
    };
    projection.documents.push(document);
    // This is an order-to-produced-document navigation edge.  The canonical
    // ownership remains the embedded related_entity_type/id; Invoice PDFs are
    // therefore related to INVOICE/invoice_id and never masquerade as an Order
    // document merely because the invoice originated from an Order.
    projection.links.orderDocuments.push({ order_id: orderId, document_id: id });
    if (synthetic) warnings.push(issue('LEGACY_DOCUMENT_MARKER', 'warning', 'Dokumentsemantik wurde aus Altstatus/-daten abgeleitet; kein PDF wurde erfunden.', {
      orderId: orderId,
      documentType: type,
      documentId: id
    }));
    else if (!explicitFinal) warnings.push(issue('DOCUMENT_ARTIFACT_UNVERIFIED', 'warning', 'Vorhandene Dokumentmetadaten beweisen kein unveränderlich finalisiertes Artefakt.', {
      orderId: orderId,
      documentType: type,
      documentId: id
    }));
    return document;
  }

  function makeProjectionSkeleton(sourceDigest) {
    return {
      format: PROJECTION_FORMAT,
      adapterVersion: ADAPTER_VERSION,
      sourceDigest: sourceDigest,
      customers: [],
      appointments: [],
      refractions: [],
      orders: [],
      fulfilments: [],
      invoices: [],
      payments: [],
      documents: [],
      links: {
        customerOrders: [],
        customerAppointments: [],
        customerRefractions: [],
        orderInvoices: [],
        orderDocuments: [],
        invoicePayments: []
      },
      counts: {},
      issues: { blockers: [], warnings: [] },
      coreValidation: null,
      coreState: null,
      digest: ''
    };
  }

  function projectCustomers(raw, projection) {
    var blockers = projection.issues.blockers;
    var warnings = projection.issues.warnings;
    selectCustomers(raw).forEach(function (legacy, index) {
      legacy = object(legacy);
      var customerNumber = firstIdentifier([legacy.customer_number, legacy.customerNo]);
      var legacyId = firstIdentifier([legacy.id, legacy.customerMasterId]);
      var rawId = firstIdentifier([
        legacy.customer_id,
        legacyId && (!customerNumber || legacyId.toLocaleUpperCase('de') !== customerNumber.toLocaleUpperCase('de')) ? legacyId : ''
      ]);
      var id = rawId || 'shadow-customer-' + digestFragment({ source: 'local:' + LOCAL_KEYS.customers, record: legacy });
      var synthetic = !rawId;
      if (synthetic) warnings.push(issue('SYNTHETIC_CUSTOMER_ID', 'warning', 'Kundenstammsatz besitzt keine technische ID; Shadow-ID wurde deterministisch abgeleitet.', { index: index, customerId: id }));
      if (!customerNumber) warnings.push(issue('CUSTOMER_NUMBER_MISSING', 'warning', 'Kundenstammsatz besitzt keine öffentliche Kundennummer.', { customerId: id }));
      projection.customers.push({
        customer_id: id,
        customer_number: customerNumber || null,
        person_or_organisation_type: clean(legacy.companyName || legacy.company_name) && !clean(legacy.lastName || legacy.last_name) ? 'ORGANISATION' : 'PERSON',
        salutation: clean(legacy.salutation) || null,
        first_name: clean(legacy.first_name || legacy.firstName) || null,
        last_name: clean(legacy.last_name || legacy.lastName) || null,
        company_name: clean(legacy.company_name || legacy.companyName) || null,
        birth_date: clean(legacy.birth_date || legacy.birth) || null,
        addresses: [{
          customer_address_id: 'shadow-address-' + digestFragment({ customerId: id, kind: 'address' }),
          street: clean(legacy.street) || null,
          house_number: clean(legacy.houseNo || legacy.house_number) || null,
          postal_code: clean(legacy.postalCode || legacy.postal_code) || null,
          city: clean(legacy.city) || null
        }],
        contact_points: [
          clean(legacy.phone) ? { contact_point_id: 'shadow-phone-' + digestFragment({ customerId: id, kind: 'phone' }), type: 'PHONE', value: clean(legacy.phone) } : null,
          clean(legacy.email) ? { contact_point_id: 'shadow-email-' + digestFragment({ customerId: id, kind: 'email' }), type: 'EMAIL', value: clean(legacy.email) } : null
        ].filter(Boolean),
        synthetic_id: synthetic,
        legacy_raw: clone(legacy)
      });
    });
    duplicateFindings(projection.customers, 'customer_id', 'customer', blockers);
    var numbers = Object.create(null);
    projection.customers.forEach(function (customer, index) {
      if (!customer.customer_number) return;
      var key = customer.customer_number.toLocaleUpperCase('de');
      if (own(numbers, key) && projection.customers[numbers[key]].customer_id !== customer.customer_id) {
        blockers.push(issue('DUPLICATE_CUSTOMER_NUMBER', 'blocker', 'Eine Kundennummer ist mehreren technischen Kunden-IDs zugeordnet.', {
          customerNumber: customer.customer_number,
          customerIds: [projection.customers[numbers[key]].customer_id, customer.customer_id]
        }));
      } else numbers[key] = index;
    });
  }

  function projectAppointmentsAndRefractions(raw, projection) {
    var appointments = array(raw && raw.runtime && raw.runtime.appointments);
    var refractions = array(raw && raw.runtime && raw.runtime.refractions);
    var indexes = customerIndexes(projection);
    appointments.forEach(function (legacy, index) {
      legacy = object(legacy);
      var id = firstIdentifier([legacy.appointment_id, legacy.id]);
      var customer = resolveCustomerReference(
        firstIdentifier([legacy.customer_id, legacy.customerId, legacy.customerMasterId]),
        firstIdentifier([legacy.customer_number, legacy.customerNo]),
        projection,
        indexes,
        'APPOINTMENT',
        id || String(index)
      );
      var customerId = customer ? customer.customer_id : firstIdentifier([legacy.customer_id, legacy.customerId, legacy.customerMasterId, legacy.customerNo]);
      if (!id) {
        id = 'shadow-appointment-' + digestFragment({ source: 'runtime:appointments', record: legacy });
        projection.issues.warnings.push(issue('SYNTHETIC_APPOINTMENT_ID', 'warning', 'Termin-ID wurde nur für den Shadow-Vergleich abgeleitet.', { appointmentId: id }));
      }
      projection.appointments.push({
        appointment_id: id,
        customer_id: customerId || null,
        appointment_status: clean(legacy.appointment_status || legacy.status).toUpperCase() || 'LEGACY_UNKNOWN',
        starts_at: legacy.starts_at || legacy.start || null,
        ends_at: legacy.ends_at || legacy.end || null,
        legacy_raw: clone(legacy)
      });
      if (customer) projection.links.customerAppointments.push({ customer_id: customer.customer_id, appointment_id: id });
    });
    refractions.forEach(function (legacy, index) {
      legacy = object(legacy);
      var id = firstIdentifier([legacy.refraction_id, legacy.id]);
      var customer = resolveCustomerReference(
        firstIdentifier([legacy.customer_id, legacy.customerId, legacy.customerMasterId]),
        firstIdentifier([legacy.customer_number, legacy.customerNo]),
        projection,
        indexes,
        'REFRACTION',
        id || String(index)
      );
      var customerId = customer ? customer.customer_id : firstIdentifier([legacy.customer_id, legacy.customerId, legacy.customerMasterId, legacy.customerNo]);
      if (!id) {
        id = 'shadow-refraction-' + digestFragment({ source: 'runtime:refractions', record: legacy });
        projection.issues.warnings.push(issue('SYNTHETIC_REFRACTION_ID', 'warning', 'Refraktions-ID wurde nur für den Shadow-Vergleich abgeleitet.', { refractionId: id }));
      }
      projection.refractions.push({
        refraction_id: id,
        customer_id: customerId || null,
        measured_at: legacy.measured_at || legacy.date || null,
        values: clone(legacy.values || legacy.refraction || legacy),
        legacy_raw: clone(legacy)
      });
      if (customer) projection.links.customerRefractions.push({ customer_id: customer.customer_id, refraction_id: id });
    });
    duplicateFindings(projection.appointments, 'appointment_id', 'appointment', projection.issues.blockers);
    duplicateFindings(projection.refractions, 'refraction_id', 'refraction', projection.issues.blockers);
  }

  function customerIndexes(projection) {
    var byId = Object.create(null);
    var numberOwners = Object.create(null);
    projection.customers.forEach(function (customer) {
      byId[customer.customer_id] = customer;
      if (customer.customer_number) {
        var number = customer.customer_number.toLocaleUpperCase('de');
        if (!numberOwners[number]) numberOwners[number] = [];
        numberOwners[number].push(customer);
      }
    });
    var byNumber = Object.create(null);
    Object.keys(numberOwners).forEach(function (number) {
      if (numberOwners[number].length === 1) byNumber[number] = numberOwners[number][0];
    });
    return { byId: byId, byNumber: byNumber };
  }

  function resolveCustomerReference(technical, number, projection, indexes, entityKind, entityId) {
    technical = firstIdentifier([technical]);
    number = firstIdentifier([number]);
    var byTechnical = technical && indexes.byId[technical];
    var byNumber = number && indexes.byNumber[number.toLocaleUpperCase('de')];
    // Older SehVia records called a public customer number customerMasterId.
    // Use it as a number only when it is not a technical ID and has exactly one
    // owner; duplicate numbers remain blocked and are never silently fused.
    if (!byTechnical && !byNumber && technical) byNumber = indexes.byNumber[technical.toLocaleUpperCase('de')];
    if (byTechnical && byNumber && byTechnical.customer_id !== byNumber.customer_id) {
      projection.issues.blockers.push(issue(entityKind + '_CUSTOMER_LINK_CONFLICT', 'blocker', 'Technische Kunden-ID und Kundennummer verweisen auf verschiedene Kunden.', {
        entityId: entityId,
        technicalCustomerId: byTechnical.customer_id,
        numberedCustomerId: byNumber.customer_id
      }));
      return null;
    }
    var customer = byTechnical || byNumber;
    if (!customer) {
      var missing = !technical && !number;
      projection.issues.blockers.push(issue(missing ? entityKind + '_CUSTOMER_MISSING' : 'ORPHAN_' + entityKind + '_CUSTOMER_REFERENCE', 'blocker', 'Datensatz kann keinem vorhandenen Kunden exakt zugeordnet werden.', {
        entityId: entityId,
        customerId: technical || null,
        customerNumber: number || null
      }));
      return null;
    }
    return customer;
  }

  function resolveOrderCustomer(order, projection, indexes) {
    var fields = fieldsOf(order);
    var technical = firstIdentifier([order.customer_id, order.customerId, fields.customerMasterId]);
    var number = firstIdentifier([fields.customerNo, order.customerNo]);
    return resolveCustomerReference(technical, number, projection, indexes, 'ORDER', identifier(order.id));
  }

  function explicitPayments(order, invoice) {
    var fields = fieldsOf(order);
    var fieldPayments = safeJson(fields.paymentsJson || fields.paymentJson, []);
    return array(invoice && invoice.payments).concat(array(order && order.payments), array(fieldPayments));
  }

  function invoiceArtifact(order, invoice) {
    var fields = fieldsOf(order);
    var fieldArtifact = safeJson(fields.invoiceDocumentJson, null);
    var documentContainer = order && order.documents;
    var explicitDocuments = Array.isArray(documentContainer)
      ? documentContainer
      : (isObject(documentContainer) ? Object.keys(documentContainer).map(function (key) { return documentContainer[key]; }) : []);
    var explicitInvoiceDocument = explicitDocuments.find(function (document) {
      return clean(document && (document.document_type || document.type)).toUpperCase() === 'INVOICE';
    });
    var candidates = [
      invoice && invoice.final_document,
      invoice && invoice.finalDocument,
      invoice && invoice.document,
      order && order.invoiceDocument,
      fieldArtifact,
      explicitInvoiceDocument
    ];
    for (var index = 0; index < candidates.length; index += 1) if (isObject(candidates[index])) return clone(candidates[index]);
    return null;
  }

  function verifiedFinalInvoice(invoice, artifact, invoiceId, invoiceNumber) {
    if (!invoice || !artifact) return false;
    var invoiceFinalized = !!(invoice.finalized_at || invoice.finalizedAt) || ['FINAL', 'FINALIZED'].indexOf(clean(invoice.invoice_status || invoice.status).toUpperCase()) !== -1;
    var artifactFinal = clean(artifact.content_status || artifact.contentStatus || artifact.status).toUpperCase() === 'FINAL';
    var artifactType = clean(artifact.document_type || artifact.type).toUpperCase();
    var relatedType = clean(artifact.related_entity_type || artifact.relatedEntityType).toUpperCase();
    var relatedId = firstIdentifier([artifact.related_entity_id, artifact.relatedEntityId]);
    var artifactNumber = firstIdentifier([artifact.document_number, artifact.number]);
    return invoiceFinalized && artifactFinal && !!firstIdentifier([artifact.document_id, artifact.id]) &&
      artifactType === 'INVOICE' && relatedType === 'INVOICE' && relatedId === invoiceId &&
      (!artifactNumber || !invoiceNumber || artifactNumber === invoiceNumber) &&
      !!clean(artifact.storage_reference || artifact.storageReference) && !!clean(artifact.content_hash || artifact.contentHash);
  }

  function projectedExplicitPaymentStatus(payments, invoiceTotal) {
    if (!payments.length) return 'UNKNOWN';
    var paid = payments.reduce(function (sum, payment) { return sum + payment.amount_minor; }, 0);
    if (paid <= 0) return 'UNPAID';
    if (paid < invoiceTotal) return 'PARTIALLY_PAID';
    if (paid === invoiceTotal) return 'PAID';
    return 'OVERPAID';
  }

  function projectOrders(raw, projection) {
    var indexes = customerIndexes(projection);
    selectOrders(raw).forEach(function (legacy, index) {
      legacy = object(legacy);
      var fields = fieldsOf(legacy);
      var rawId = firstIdentifier([legacy.order_id, legacy.id, legacy.recordId, legacy.data && legacy.data.recordId]);
      var orderNumber = firstIdentifier([legacy.order_number, fields.orderNo]);
      var orderId = rawId || 'shadow-order-' + digestFragment({ source: 'idb:orders', record: legacy });
      var synthetic = !rawId;
      if (synthetic) projection.issues.warnings.push(issue('SYNTHETIC_ORDER_ID', 'warning', 'Auftrags-ID wurde für den Shadow-Vergleich deterministisch abgeleitet.', { orderId: orderId, index: index }));
      if (!orderNumber) projection.issues.blockers.push(issue('ORDER_NUMBER_MISSING', 'blocker', 'Auftrag besitzt keine öffentliche Auftragsnummer.', { orderId: orderId }));
      var customer = resolveOrderCustomer(legacy, projection, indexes);
      var classified = classifyLegacyStatus(legacyOrderStatus(legacy));
      if (classified.requires_previous_fulfilment) {
        classified.fulfilment_status = cancellationFulfilment(legacy);
        if (!classified.fulfilment_status) {
          classified.fulfilment_status = 'LEGACY_UNKNOWN';
          projection.issues.blockers.push(issue('CANCELLED_FULFILMENT_UNRESOLVED', 'blocker', 'Storno darf den zuvor erreichten Fulfilment-Zustand nicht löschen; die Althistorie enthält jedoch keinen eindeutigen Vorgänger.', { orderId: orderId }));
        }
      }
      if (!classified.known && classified.record_state !== 'TRASH') {
        projection.issues.blockers.push(issue(classified.inconsistent_payment_workflow ? 'PAYMENT_USED_AS_WORKFLOW_STATUS' : 'UNKNOWN_LEGACY_STATUS', 'blocker', 'Auftragsstatus ist nicht eindeutig auf den kanonischen Core abbildbar.', {
          orderId: orderId,
          status: classified.input
        }));
      }
      if (classified.lossy) projection.issues.warnings.push(issue('LOSSY_SHIPMENT_STATUS_MAPPING', 'warning', 'Legacy-Status Versand besitzt im Core keinen eigenen Fulfilment-Zustand und bleibt als Legacy-Fakt erhalten.', { orderId: orderId }));
      var isTrash = !!((legacy.recycleBin && legacy.recycleBin.deletedAt) || (legacy.trash && legacy.trash.deletedAt) || classified.record_state === 'TRASH');
      var total = moneyMinor(fields.totalPrice || fields.clPrice);
      var order = {
        order_id: orderId,
        order_number: orderNumber || null,
        customer_id: customer ? customer.customer_id : firstIdentifier([legacy.customer_id, fields.customerMasterId, fields.customerNo]) || null,
        lifecycle_status: classified.lifecycle_status,
        fulfilment_status: classified.fulfilment_status,
        legacy_workflow_status: classified.input,
        record_state: isTrash ? 'TRASH' : 'ACTIVE',
        total_minor: total,
        currency: 'EUR',
        synthetic_id: synthetic,
        refraction_snapshot: clone({
          right: { sph: nullable(fields.rSph), cyl: nullable(fields.rCyl), axis: nullable(fields.rAxis), add: nullable(fields.rAdd), prism: nullable(fields.rPrism), base: nullable(fields.rPrismBase) },
          left: { sph: nullable(fields.lSph), cyl: nullable(fields.lCyl), axis: nullable(fields.lAxis), add: nullable(fields.lAdd), prism: nullable(fields.lPrism), base: nullable(fields.lPrismBase) }
        }),
        legacy_raw: clone(legacy)
      };
      projection.orders.push(order);
      projection.fulfilments.push({
        fulfilment_id: 'shadow-fulfilment-' + digestFragment({ orderId: orderId, kind: 'fulfilment' }),
        order_id: orderId,
        fulfilment_status: classified.fulfilment_status,
        handover_mode: clean(fields.deliveryMethod || fields.handoverMode).toLocaleUpperCase('de') || 'OTHER',
        legacy_raw: clone({ workflowStatus: classified.input, deliveryDate: fields.deliveryDate, deliveryNote: fields.deliveryNote })
      });
      if (customer) projection.links.customerOrders.push({ customer_id: customer.customer_id, order_id: orderId });
      if (classified.document_type) addDocumentMarker(projection, legacy, orderId, classified.document_type, classified.document_type === 'COST_ESTIMATE' ? fields.quoteNo : orderNumber, 'legacy_status', projection.issues.warnings);

      var invoice = parseInvoice(legacy, projection.issues.blockers);
      if (!invoice) return;
      var invoiceNumber = firstIdentifier([invoice.invoice_number, invoice.invoiceNo]);
      var rawInvoiceId = firstIdentifier([invoice.invoice_id, invoice.invoiceId, invoice.id]);
      var invoiceId = rawInvoiceId || 'shadow-invoice-' + digestFragment({ orderId: orderId, invoiceNumber: invoiceNumber, invoice: invoice });
      var invoiceCustomerNumber = firstIdentifier([invoice.customer_number, invoice.customerNo]);
      if (customer && invoiceCustomerNumber && customer.customer_number && invoiceCustomerNumber.toLocaleUpperCase('de') !== customer.customer_number.toLocaleUpperCase('de')) {
        projection.issues.blockers.push(issue('INVOICE_CUSTOMER_MISMATCH', 'blocker', 'Rechnung und Auftrag sind unterschiedlichen Kundennummern zugeordnet.', {
          orderId: orderId,
          invoiceId: invoiceId,
          orderCustomerNumber: customer.customer_number,
          invoiceCustomerNumber: invoiceCustomerNumber
        }));
      }
      var invoiceTotal = invoiceTotalMinor(invoice, fields);
      var artifact = invoiceArtifact(legacy, invoice);
      var invoiceFinalVerified = verifiedFinalInvoice(invoice, artifact, invoiceId, invoiceNumber);
      var paymentInputs = explicitPayments(legacy, invoice);
      var paymentEvidence = paymentInputs.map(function (legacyPayment) {
        legacyPayment = object(legacyPayment);
        var rawPaymentId = firstIdentifier([legacyPayment.payment_id, legacyPayment.paymentId, legacyPayment.id]);
        var amount = moneyMinor(legacyPayment.amount == null ? legacyPayment.amount_minor / 100 : legacyPayment.amount);
        var paymentId = rawPaymentId || 'shadow-payment-' + digestFragment({ source: 'legacy:explicit-payment', invoiceId: invoiceId, payment: legacyPayment });
        var occurredAt = legacyPayment.occurred_at || legacyPayment.date || null;
        var method = clean(legacyPayment.method) || null;
        var paymentSource = clean(legacyPayment.source) || null;
        if (!rawPaymentId) projection.issues.warnings.push(issue('SYNTHETIC_PAYMENT_ID', 'warning', 'Expliziter Zahlungsdatensatz besitzt keine technische ID; Shadow-ID wurde abgeleitet.', { paymentId: paymentId, invoiceId: invoiceId }));
        var validPayment = !!rawPaymentId && amount > 0 && !!occurredAt && !!method && !!paymentSource;
        if (!validPayment) projection.issues.blockers.push(issue('INVALID_EXPLICIT_PAYMENT', 'blocker', 'Expliziter Zahlungsdatensatz benötigt stabile ID, positiven Betrag, Zeitpunkt, Zahlungsart und Quelle.', {
          paymentId: paymentId,
          invoiceId: invoiceId,
          hasStableId: !!rawPaymentId,
          amountMinor: amount,
          hasOccurredAt: !!occurredAt,
          hasMethod: !!method,
          hasSource: !!paymentSource
        }));
        return {
          payment_id: paymentId,
          invoice_id: invoiceId,
          amount_minor: amount,
          currency: clean(legacyPayment.currency).toUpperCase() || clean(invoice.currency).toUpperCase() || 'EUR',
          occurred_at: occurredAt,
          method: method,
          source: paymentSource,
          reference: clean(legacyPayment.reference) || null,
          validated: validPayment,
          synthetic_id: !rawPaymentId,
          legacy_raw: clone(legacyPayment)
        };
      });
      // Invalid legacy rows remain preserved in order/invoice legacy_raw and in
      // the blocking finding above.  They are not promoted into canonical
      // Payment entities and cannot influence the ledger projection.
      var projectedPayments = paymentEvidence.filter(function (payment) { return payment.validated === true; });
      var reportedPaymentStatus = paymentStatus(legacy.paymentStatus || fields.paymentStatus);
      var depositMinor = moneyMinor(fields.deposit);
      var reportedOutstandingMinor = fields.balance == null || fields.balance === '' ? Math.max(0, invoiceTotal - depositMinor) : moneyMinor(fields.balance);
      var explicitPaidMinor = projectedPayments.reduce(function (sum, payment) { return sum + payment.amount_minor; }, 0);
      var canonicalOutstandingMinor = projectedPayments.length ? invoiceTotal - explicitPaidMinor : null;
      if (!projectedPayments.length && (reportedPaymentStatus !== 'UNPAID' || depositMinor > 0 || reportedOutstandingMinor < invoiceTotal)) {
        projection.issues.blockers.push(issue('PAYMENT_LEDGER_EVIDENCE_MISSING', 'blocker', 'Zahlungsstatus/Anzahlung/Restbetrag belegen keine append-only Ledgertransaktion.', {
          invoiceId: invoiceId,
          reportedStatus: reportedPaymentStatus,
          depositMinor: depositMinor,
          outstandingMinor: reportedOutstandingMinor
        }));
      }
      if (invoiceNumber && !invoiceFinalVerified) {
        projection.issues.blockers.push(issue('INVOICE_FINALIZATION_UNVERIFIED', 'blocker', 'Eine Rechnungsnummer allein beweist keine unveränderlich finalisierte Rechnung.', { invoiceId: invoiceId, invoiceNumber: invoiceNumber }));
      }
      var projectedInvoice = {
        invoice_id: invoiceId,
        invoice_number: invoiceNumber || null,
        customer_id: customer ? customer.customer_id : order.customer_id,
        order_id: orderId,
        invoice_status: invoiceFinalVerified ? 'FINALIZED' : (invoiceNumber ? 'LEGACY_UNVERIFIED' : 'DRAFT'),
        grand_total_minor: invoiceTotal,
        currency: clean(invoice.currency).toUpperCase() || 'EUR',
        payment_summary: {
          status: projectedExplicitPaymentStatus(projectedPayments, invoiceTotal),
          reported_status: reportedPaymentStatus,
          deposit_minor: null,
          reported_deposit_minor: depositMinor,
          paid_minor: projectedPayments.length ? explicitPaidMinor : null,
          outstanding_minor: canonicalOutstandingMinor,
          reported_outstanding_minor: reportedOutstandingMinor,
          authoritative: invoiceFinalVerified && projectedPayments.length > 0 && projectedPayments.every(function (payment) { return payment.validated === true; })
        },
        synthetic_id: !rawInvoiceId,
        legacy_raw: clone(invoice)
      };
      projection.invoices.push(projectedInvoice);
      projection.links.orderInvoices.push({ order_id: orderId, invoice_id: invoiceId });
      if (artifact && invoiceFinalVerified) artifact.content_status = 'FINAL';
      addDocumentMarker(projection, legacy, orderId, 'INVOICE', invoiceNumber, 'invoice_json', projection.issues.warnings, 'INVOICE', invoiceId, artifact);

      projectedPayments.forEach(function (payment) {
        projection.payments.push(payment);
        projection.links.invoicePayments.push({ invoice_id: invoiceId, payment_id: payment.payment_id });
      });
    });
    duplicateFindings(projection.orders, 'order_id', 'order', projection.issues.blockers);
    duplicateFindings(projection.invoices, 'invoice_id', 'invoice', projection.issues.blockers);
    duplicateFindings(projection.payments, 'payment_id', 'payment', projection.issues.blockers);
    duplicateFindings(projection.documents, 'document_id', 'document', projection.issues.blockers);
    [
      ['orders', 'order_number', 'DUPLICATE_ORDER_NUMBER'],
      ['invoices', 'invoice_number', 'DUPLICATE_INVOICE_NUMBER']
    ].forEach(function (definition) {
      var seen = Object.create(null);
      projection[definition[0]].forEach(function (entity) {
        if (!entity[definition[1]]) return;
        var normalized = entity[definition[1]].toLocaleUpperCase('de');
        if (own(seen, normalized) && seen[normalized] !== entity[definition[0] === 'orders' ? 'order_id' : 'invoice_id']) {
          projection.issues.blockers.push(issue(definition[2], 'blocker', 'Eine öffentliche Geschäftsnummer ist mehrfach belegt.', {
            number: entity[definition[1]],
            firstId: seen[normalized],
            secondId: entity[definition[0] === 'orders' ? 'order_id' : 'invoice_id']
          }));
        } else seen[normalized] = entity[definition[0] === 'orders' ? 'order_id' : 'invoice_id'];
      });
    });
  }

  function validateLinks(projection) {
    var customers = new Set(projection.customers.map(function (entry) { return entry.customer_id; }));
    var appointments = new Set(projection.appointments.map(function (entry) { return entry.appointment_id; }));
    var refractions = new Set(projection.refractions.map(function (entry) { return entry.refraction_id; }));
    var orders = new Set(projection.orders.map(function (entry) { return entry.order_id; }));
    var invoices = new Set(projection.invoices.map(function (entry) { return entry.invoice_id; }));
    var payments = new Set(projection.payments.map(function (entry) { return entry.payment_id; }));
    var documents = new Set(projection.documents.map(function (entry) { return entry.document_id; }));
    projection.links.customerOrders.forEach(function (link) {
      if (!customers.has(link.customer_id) || !orders.has(link.order_id)) projection.issues.blockers.push(issue('INVALID_CUSTOMER_ORDER_LINK', 'blocker', 'Shadow-Link Kunde/Auftrag besitzt ein fehlendes Ziel.', link));
    });
    projection.links.orderInvoices.forEach(function (link) {
      if (!orders.has(link.order_id) || !invoices.has(link.invoice_id)) projection.issues.blockers.push(issue('INVALID_ORDER_INVOICE_LINK', 'blocker', 'Shadow-Link Auftrag/Rechnung besitzt ein fehlendes Ziel.', link));
    });
    projection.links.customerAppointments.forEach(function (link) {
      if (!customers.has(link.customer_id) || !appointments.has(link.appointment_id)) projection.issues.blockers.push(issue('INVALID_CUSTOMER_APPOINTMENT_LINK', 'blocker', 'Shadow-Link Kunde/Termin besitzt ein fehlendes Ziel.', link));
    });
    projection.links.customerRefractions.forEach(function (link) {
      if (!customers.has(link.customer_id) || !refractions.has(link.refraction_id)) projection.issues.blockers.push(issue('INVALID_CUSTOMER_REFRACTION_LINK', 'blocker', 'Shadow-Link Kunde/Refraktion besitzt ein fehlendes Ziel.', link));
    });
    projection.links.orderDocuments.forEach(function (link) {
      if (!orders.has(link.order_id) || !documents.has(link.document_id)) projection.issues.blockers.push(issue('INVALID_ORDER_DOCUMENT_LINK', 'blocker', 'Shadow-Link Auftrag/Dokument besitzt ein fehlendes Ziel.', link));
    });
    projection.links.invoicePayments.forEach(function (link) {
      if (!invoices.has(link.invoice_id) || !payments.has(link.payment_id)) projection.issues.blockers.push(issue('INVALID_INVOICE_PAYMENT_LINK', 'blocker', 'Shadow-Link Rechnung/Zahlung besitzt ein fehlendes Ziel.', link));
    });
    projection.appointments.forEach(function (appointment) {
      if (!customers.has(appointment.customer_id)) projection.issues.blockers.push(issue('INVALID_APPOINTMENT_CUSTOMER_FK', 'blocker', 'Termin besitzt keine gültige Kunden-FK.', { appointmentId: appointment.appointment_id, customerId: appointment.customer_id }));
    });
    projection.refractions.forEach(function (refraction) {
      if (!customers.has(refraction.customer_id)) projection.issues.blockers.push(issue('INVALID_REFRACTION_CUSTOMER_FK', 'blocker', 'Refraktion besitzt keine gültige Kunden-FK.', { refractionId: refraction.refraction_id, customerId: refraction.customer_id }));
    });
    projection.fulfilments.forEach(function (fulfilment) {
      if (!orders.has(fulfilment.order_id)) projection.issues.blockers.push(issue('INVALID_FULFILMENT_ORDER_FK', 'blocker', 'Fulfilment besitzt keine gültige Auftrags-FK.', { fulfilmentId: fulfilment.fulfilment_id, orderId: fulfilment.order_id }));
    });
    projection.invoices.forEach(function (invoice) {
      if (!orders.has(invoice.order_id) || !customers.has(invoice.customer_id)) projection.issues.blockers.push(issue('INVALID_INVOICE_FOREIGN_KEY', 'blocker', 'Rechnung besitzt keine gültige Auftrags-/Kunden-FK.', { invoiceId: invoice.invoice_id, orderId: invoice.order_id, customerId: invoice.customer_id }));
    });
    projection.payments.forEach(function (payment) {
      if (!invoices.has(payment.invoice_id)) projection.issues.blockers.push(issue('INVALID_PAYMENT_INVOICE_FK', 'blocker', 'Zahlung besitzt keine gültige Rechnungs-FK.', { paymentId: payment.payment_id, invoiceId: payment.invoice_id }));
    });
    projection.documents.forEach(function (document) {
      var validRelation = document.related_entity_type === 'ORDER' ? orders.has(document.related_entity_id) :
        document.related_entity_type === 'INVOICE' ? invoices.has(document.related_entity_id) : true;
      if (!validRelation) projection.issues.blockers.push(issue('INVALID_DOCUMENT_RELATED_ENTITY_FK', 'blocker', 'Dokument besitzt keine gültige Geschäftsobjekt-FK.', { documentId: document.document_id, relatedEntityType: document.related_entity_type, relatedEntityId: document.related_entity_id }));
    });
  }

  function detectOneDriveConflicts(raw, projection) {
    projection.issues.warnings.push(issue('ONEDRIVE_REMOTE_NOT_READ', 'warning', 'OneDrive wurde im Shadow-Lauf bewusst nicht kontaktiert; nur lokale Cache-Metadaten wurden inventarisiert.'));
    var bases = object(raw && raw.local && raw.local.bases);
    Object.keys(bases).forEach(function (id) {
      var entry = object(bases[id]);
      if (entry.conflict === true || entry.conflicted === true || (entry.localDigest && entry.remoteDigest && entry.localDigest !== entry.remoteDigest)) {
        projection.issues.blockers.push(issue('ONEDRIVE_CACHED_CONFLICT', 'blocker', 'Lokaler OneDrive-Basisdatensatz enthält einen ungelösten Inhaltskonflikt.', { id: id }));
      }
      if (entry.etag && entry.remoteEtag && entry.etag !== entry.remoteEtag) {
        projection.issues.blockers.push(issue('ONEDRIVE_ETAG_CONFLICT', 'blocker', 'Lokaler OneDrive-Basisdatensatz enthält widersprüchliche ETags.', { id: id, etag: entry.etag, remoteEtag: entry.remoteEtag }));
      }
    });
  }

  function commandEnvelope(type, id, occurredAt, payload, expectedVersion) {
    return {
      type: type,
      commandId: 'shadow-command-' + id,
      correlationId: 'shadow-correlation-' + id,
      actor: { id: 'sehvia-core-adapter', source: 'LEGACY_SHADOW_PROJECTION' },
      expectedVersion: expectedVersion == null ? 0 : expectedVersion,
      occurredAt: occurredAt,
      payload: payload
    };
  }

  function coreDocumentInput(document, orderId) {
    return {
      document_id: document.document_id,
      document_number: document.document_number,
      document_revision: 1,
      storage_reference: document.storage_reference,
      content_hash: document.content_hash,
      mime_type: clean(document.legacy_raw && (document.legacy_raw.mime_type || document.legacy_raw.mimeType)) || 'application/octet-stream'
    };
  }

  function progressFor(itemId, status) {
    var rank = { NOT_ORDERED: 0, ORDERED: 1, IN_PRODUCTION: 2, READY_FOR_HANDOVER: 3, HANDED_OVER: 4 }[status] || 0;
    var result = {};
    result[itemId] = {
      procurement_required: true,
      ordered: rank >= 1,
      in_production: rank >= 2,
      ready: rank >= 3,
      quality_checked: rank >= 3,
      evidence: { source: 'legacy-shadow', legacyRank: rank }
    };
    return result;
  }

  function validateProjectionWithCore(projection, coreApi) {
    if (!coreApi || typeof coreApi.createStore !== 'function') return { ok: false, available: false, errors: [{ code: 'CORE_UNAVAILABLE' }], validatedCounts: {} };
    var store = coreApi.createStore();
    var errors = [];
    var validatedCounts = { customers: 0, orders: 0, documents: 0 };
    var customerIds = new Set();
    projection.customers.forEach(function (customer) {
      try {
        var at = isoTimestamp(customer.legacy_raw && customer.legacy_raw.updatedAt, '2000-01-01T00:00:00.000Z');
        store.execute(commandEnvelope('CREATE_CUSTOMER', customer.customer_id, at, { customer: {
          customer_id: customer.customer_id,
          customer_number: customer.customer_number,
          person_or_organisation_type: customer.person_or_organisation_type,
          salutation: customer.salutation,
          first_name: customer.first_name,
          last_name: customer.last_name,
          company_name: customer.company_name,
          birth_date: customer.birth_date,
          addresses: customer.addresses,
          contact_points: customer.contact_points,
          notes: [],
          consents: []
        } }, 0));
        customerIds.add(customer.customer_id);
        validatedCounts.customers += 1;
      } catch (error) {
        errors.push({ entity: 'customer', id: customer.customer_id, code: error.code || 'CORE_REJECTED', message: error.message });
      }
    });
    projection.orders.forEach(function (order) {
      if (!order.customer_id || !customerIds.has(order.customer_id) || !order.order_number || order.record_state === 'TRASH') return;
      try {
        var at = isoTimestamp(fieldsOf(order.legacy_raw).date || order.legacy_raw.updatedAt, '2000-01-02T00:00:00.000Z');
        var revisionId = 'shadow-revision-' + digestFragment({ orderId: order.order_id, kind: 'revision' });
        var itemId = 'shadow-item-' + digestFragment({ orderId: order.order_id, kind: 'item' });
        store.execute(commandEnvelope('CREATE_ORDER', order.order_id, at, { order: {
          order_id: order.order_id,
          order_number: order.order_number,
          customer_id: order.customer_id,
          fulfilment_id: 'shadow-fulfilment-' + digestFragment({ orderId: order.order_id, kind: 'fulfilment' }),
          handover_mode: 'OTHER',
          revision: {
            order_revision_id: revisionId,
            revision_number: 1,
            commercial_snapshot: { legacy_workflow_status: order.legacy_workflow_status, legacy_shadow: true, requires_refraction: false },
            order_refraction_snapshot: null,
            totals: { currency: order.currency, subtotal_minor: order.total_minor, tax_total_minor: 0, grand_total_minor: order.total_minor },
            items: [{
              order_item_id: itemId,
              item_type: 'OTHER',
              description_snapshot: 'Unveränderte Legacy-Auftragssumme (Shadow)',
              quantity: 1,
              unit: 'Vorgang',
              unit_price_minor: order.total_minor,
              line_total_minor: order.total_minor,
              currency: order.currency,
              tax_profile_id: 'legacy-tax-unknown',
              configuration_snapshot: { procurement_required: true, legacy_raw_preserved: true }
            }],
            adjustments: []
          }
        } }, 0));
        var version = 1;
        var confirmation = projection.documents.find(function (document) {
          return document.related_entity_id === order.order_id && document.document_type === 'ORDER_CONFIRMATION' && document.content_status === 'FINAL';
        });
        var cancelledAfterProgress = order.lifecycle_status === 'CANCELLED' && order.fulfilment_status !== 'NOT_ORDERED' && order.fulfilment_status !== 'LEGACY_UNKNOWN';
        if ((order.lifecycle_status !== 'DRAFT' && order.lifecycle_status !== 'CANCELLED') || cancelledAfterProgress) {
          var confirmationPayload = {
            order_id: order.order_id,
            reason: 'Legacy-Status im Shadow'
          };
          if (confirmation) confirmationPayload.confirmation_document = coreDocumentInput(confirmation, order.order_id);
          store.execute(commandEnvelope('CONFIRM_ORDER', order.order_id + '-confirm', at, confirmationPayload, version));
          version += 1;
          if (confirmation) validatedCounts.documents += 1;
        } else if (order.lifecycle_status === 'CANCELLED') {
          if (order.fulfilment_status === 'NOT_ORDERED') {
            store.execute(commandEnvelope('CANCEL_ORDER', order.order_id + '-cancel', at, { order_id: order.order_id, reason: 'Legacy-Status im Shadow', confirmed: true }, version));
            version += 1;
          }
        }
        var fulfilmentPath = [];
        if (order.fulfilment_status === 'ORDERED') fulfilmentPath = ['ORDERED'];
        if (order.fulfilment_status === 'IN_PRODUCTION') fulfilmentPath = ['ORDERED', 'IN_PRODUCTION'];
        if (order.fulfilment_status === 'READY_FOR_HANDOVER') fulfilmentPath = ['ORDERED', 'READY_FOR_HANDOVER'];
        if (order.fulfilment_status === 'HANDED_OVER') fulfilmentPath = ['ORDERED', 'READY_FOR_HANDOVER', 'HANDED_OVER'];
        fulfilmentPath.forEach(function (status, pathIndex) {
          var payload = {
            order_id: order.order_id,
            fulfilment_status: status,
            evidence: { source: 'legacy-shadow', status: order.legacy_workflow_status },
            item_progress: progressFor(itemId, status)
          };
          if (status === 'HANDED_OVER') payload.handover = {
            handed_over_at: at,
            handover_mode: 'OTHER',
            recipient_snapshot: { source: 'legacy-shadow', customer_id: order.customer_id }
          };
          store.execute(commandEnvelope('TRANSITION_FULFILMENT', order.order_id + '-fulfil-' + pathIndex, at, payload, version));
          version += 1;
        });
        if (cancelledAfterProgress) {
          store.execute(commandEnvelope('CANCEL_ORDER', order.order_id + '-cancel', at, { order_id: order.order_id, reason: 'Legacy-Status im Shadow', confirmed: true }, version));
          version += 1;
        }
        if (order.lifecycle_status === 'CLOSED') {
          store.execute(commandEnvelope('CLOSE_ORDER', order.order_id + '-close', at, { order_id: order.order_id, no_open_operational_tasks: true, reason: 'Legacy-Abschluss im Shadow' }, version));
        }
        if (order.lifecycle_status === 'DRAFT') {
          var estimate = projection.documents.find(function (document) { return document.related_entity_id === order.order_id && document.document_type === 'COST_ESTIMATE'; });
          if (estimate && estimate.content_status === 'FINAL') {
            store.execute(commandEnvelope('CREATE_DOCUMENT', order.order_id + '-estimate-create', at, { document: {
              document_id: estimate.document_id,
              document_number: estimate.document_number,
              document_type: 'COST_ESTIMATE',
              related_entity_type: 'ORDER',
              related_entity_id: order.order_id,
              source_revision_id: revisionId,
              document_revision: 1
            } }, 0));
            store.execute(commandEnvelope('FINALIZE_DOCUMENT', order.order_id + '-estimate-final', at, {
              document_id: estimate.document_id,
              storage_reference: estimate.storage_reference,
              content_hash: estimate.content_hash,
              mime_type: clean(estimate.legacy_raw && (estimate.legacy_raw.mime_type || estimate.legacy_raw.mimeType)) || 'application/octet-stream'
            }, 1));
            validatedCounts.documents += 1;
          }
        }
        validatedCounts.orders += 1;
      } catch (error) {
        errors.push({ entity: 'order', id: order.order_id, code: error.code || 'CORE_REJECTED', message: error.message, details: clone(error.details || null) });
      }
    });
    return {
      ok: errors.length === 0,
      available: true,
      errors: errors,
      validatedCounts: validatedCounts,
      stateDigest: errors.length ? null : digestValue(store.getState()),
      state: errors.length ? null : store.getState()
    };
  }

  function projectionDigestMaterial(projection) {
    return {
      format: projection.format,
      sourceDigest: projection.sourceDigest,
      customers: projection.customers,
      appointments: projection.appointments,
      refractions: projection.refractions,
      orders: projection.orders,
      fulfilments: projection.fulfilments,
      invoices: projection.invoices,
      payments: projection.payments,
      documents: projection.documents,
      links: projection.links,
      counts: projection.counts,
      issues: projection.issues
    };
  }

  function projectLegacySnapshot(raw, options) {
    raw = object(raw);
    options = options || {};
    var sourceDigest = raw.digests && raw.digests.source || digestValue(sourceMaterial(raw));
    var projection = makeProjectionSkeleton(sourceDigest);
    array(raw.errors).forEach(function (error) {
      projection.issues.blockers.push(issue('SOURCE_READ_FAILED', 'blocker', 'Eine Bestandsdatenquelle konnte nicht vollständig gelesen werden.', { error: clean(error && error.message || error) }));
    });
    projectCustomers(raw, projection);
    projectAppointmentsAndRefractions(raw, projection);
    projectOrders(raw, projection);
    validateLinks(projection);
    detectOneDriveConflicts(raw, projection);
    ['customers', 'appointments', 'refractions', 'orders', 'fulfilments', 'invoices', 'payments', 'documents'].forEach(function (name) {
      projection.counts[name] = projection[name].length;
    });
    projection.issues.blockers = sortIssues(projection.issues.blockers);
    projection.issues.warnings = sortIssues(projection.issues.warnings);
    projection.digest = digestValue(projectionDigestMaterial(projection));
    if (!options.skipCoreValidation) {
      projection.coreValidation = validateProjectionWithCore(projection, options.core || defaultCore);
      projection.coreState = projection.coreValidation.state || null;
      if (!projection.coreValidation.ok) {
        projection.issues.blockers.push(issue('CORE_PROJECTION_REJECTED', 'blocker', 'Mindestens ein projizierter Datensatz wurde vom kanonischen Core abgelehnt.', {
          errors: projection.coreValidation.errors
        }));
        projection.issues.blockers = sortIssues(projection.issues.blockers);
        projection.digest = digestValue(projectionDigestMaterial(projection));
      }
    } else projection.coreValidation = { ok: true, skipped: true, available: !!(options.core || defaultCore), validatedCounts: {} };
    return projection;
  }

  function factList(projection, kind) {
    var map = {
      customers: function (entry) { return entry.customer_id; },
      appointments: function (entry) { return entry.appointment_id; },
      refractions: function (entry) { return entry.refraction_id; },
      orders: function (entry) { return entry.order_id; },
      fulfilments: function (entry) { return entry.fulfilment_id; },
      invoices: function (entry) { return entry.invoice_id; },
      payments: function (entry) { return entry.payment_id; },
      documents: function (entry) { return entry.document_id; }
    };
    return sorted(projection[kind].map(map[kind]));
  }

  function reconciliationFacts(projection) {
    var facts = { counts: clone(projection.counts), ids: {}, links: {}, amounts: {}, statuses: {}, documents: [] };
    Object.keys(projection.counts).forEach(function (kind) { facts.ids[kind] = factList(projection, kind); });
    Object.keys(projection.links).forEach(function (kind) {
      facts.links[kind] = sorted(projection.links[kind].map(stableStringify));
    });
    // Reconcile both the declared link tables and the foreign keys embedded in
    // entities.  This prevents a tampered entity from passing merely because
    // its stale link-table entry still matches the legacy source.
    facts.links.entityCustomerOrders = sorted(projection.orders.map(function (order) {
      return stableStringify({ customer_id: order.customer_id, order_id: order.order_id });
    }));
    facts.links.entityOrderFulfilments = sorted(projection.fulfilments.map(function (fulfilment) {
      return stableStringify({ order_id: fulfilment.order_id, fulfilment_id: fulfilment.fulfilment_id });
    }));
    facts.links.entityOrderInvoices = sorted(projection.invoices.map(function (invoice) {
      return stableStringify({ order_id: invoice.order_id, invoice_id: invoice.invoice_id, customer_id: invoice.customer_id });
    }));
    facts.links.entityInvoicePayments = sorted(projection.payments.map(function (payment) {
      return stableStringify({ invoice_id: payment.invoice_id, payment_id: payment.payment_id });
    }));
    facts.amounts.invoices = sorted(projection.invoices.map(function (invoice) { return invoice.invoice_id + '|' + invoice.grand_total_minor + '|' + invoice.currency; }));
    facts.amounts.payments = sorted(projection.payments.map(function (payment) { return payment.payment_id + '|' + payment.amount_minor + '|' + payment.currency; }));
    facts.statuses.orders = sorted(projection.orders.map(function (order) {
      return order.order_id + '|' + order.lifecycle_status + '|' + order.fulfilment_status + '|' + order.legacy_workflow_status;
    }));
    facts.statuses.invoices = sorted(projection.invoices.map(function (invoice) { return invoice.invoice_id + '|' + invoice.invoice_status + '|' + invoice.payment_summary.status; }));
    facts.documents = sorted(projection.documents.map(function (document) {
      return document.document_id + '|' + document.document_type + '|' + document.related_entity_id + '|' + document.content_status;
    }));
    return facts;
  }

  function reconcileLegacySnapshot(raw, projection) {
    var expectedProjection = projectLegacySnapshot(raw, { skipCoreValidation: true });
    var expected = reconciliationFacts(expectedProjection);
    var actual = reconciliationFacts(projection);
    var mismatches = [];
    ['counts', 'ids', 'links', 'amounts', 'statuses', 'documents'].forEach(function (category) {
      if (stableStringify(expected[category]) !== stableStringify(actual[category])) {
        mismatches.push({
          code: 'RECONCILIATION_' + category.toUpperCase() + '_MISMATCH',
          category: category,
          expected: expected[category],
          actual: actual[category]
        });
      }
    });
    if (projection.sourceDigest !== expectedProjection.sourceDigest) mismatches.push({
      code: 'RECONCILIATION_SOURCE_DIGEST_MISMATCH',
      category: 'sourceDigest',
      expected: expectedProjection.sourceDigest,
      actual: projection.sourceDigest
    });
    mismatches.sort(function (left, right) { return left.code.localeCompare(right.code, 'de'); });
    var blockers = array(projection.issues && projection.issues.blockers);
    var ok = mismatches.length === 0 && blockers.length === 0;
    return {
      ok: ok,
      verdict: ok ? 'green' : 'blocked',
      counts: clone(actual.counts),
      ids: clone(actual.ids),
      links: clone(actual.links),
      amounts: clone(actual.amounts),
      statuses: clone(actual.statuses),
      documents: clone(actual.documents),
      mismatches: mismatches,
      blockers: clone(blockers),
      sourceDigest: expectedProjection.sourceDigest,
      projectionDigest: projection.digest
    };
  }

  function readAllEntries(db) {
    return new Promise(function (resolve, reject) {
      var transaction = db.transaction(DB_STORE, 'readonly');
      var store = transaction.objectStore(DB_STORE);
      if (typeof store.getAll === 'function') {
        var all = store.getAll();
        all.onsuccess = function () { resolve(array(all.result)); };
        all.onerror = function () { reject(all.error || transaction.error); };
        return;
      }
      var entries = [];
      var cursorRequest = store.openCursor();
      cursorRequest.onsuccess = function () {
        var cursor = cursorRequest.result;
        if (!cursor) { resolve(entries); return; }
        entries.push(cursor.value);
        cursor.continue();
      };
      cursorRequest.onerror = function () { reject(cursorRequest.error || transaction.error); };
    });
  }

  function openExistingDb(indexedDBApi) {
    return new Promise(function (resolve, reject) {
      if (!indexedDBApi) { reject(new AdapterError('INDEXEDDB_UNAVAILABLE', 'IndexedDB ist nicht verfügbar.')); return; }
      var upgraded = false;
      var request = indexedDBApi.open(DB_NAME);
      request.onupgradeneeded = function () {
        upgraded = true;
        try { request.transaction.abort(); } catch (_) {}
      };
      request.onsuccess = function () {
        var db = request.result;
        if (upgraded || !db.objectStoreNames.contains(DB_STORE)) {
          try { db.close(); } catch (_) {}
          reject(new AdapterError('EXISTING_DATABASE_NOT_FOUND', 'Die vorhandene SehVia-Datenbank wurde nicht gefunden.'));
          return;
        }
        resolve(db);
      };
      request.onerror = function () { reject(request.error || new AdapterError('INDEXEDDB_READ_FAILED', 'IndexedDB konnte nicht geöffnet werden.')); };
      request.onblocked = function () { reject(new AdapterError('INDEXEDDB_BLOCKED', 'IndexedDB ist vorübergehend blockiert.')); };
    });
  }

  function browserPersistence(indexedDBApi) {
    return {
      readEntries: function () {
        return openExistingDb(indexedDBApi).then(function (db) {
          return readAllEntries(db).finally(function () { db.close(); });
        });
      },
      putIfAbsent: function (key, value) {
        return openExistingDb(indexedDBApi).then(function (db) {
          return new Promise(function (resolve, reject) {
            var transaction = db.transaction(DB_STORE, 'readwrite');
            var store = transaction.objectStore(DB_STORE);
            var request = store.get(key);
            var result;
            request.onsuccess = function () {
              if (request.result && request.result.value != null) {
                result = { created: false, value: clone(request.result.value) };
                return;
              }
              var immutable = deepFreeze(clone(value));
              result = { created: true, value: immutable };
              store.put({ key: key, value: immutable });
            };
            request.onerror = function () { reject(request.error || transaction.error); };
            transaction.oncomplete = function () { db.close(); resolve(result); };
            transaction.onerror = function () { db.close(); reject(transaction.error || new AdapterError('BACKUP_WRITE_FAILED', 'Sicherungspunkt konnte nicht gespeichert werden.')); };
            transaction.onabort = function () { db.close(); reject(transaction.error || new AdapterError('BACKUP_WRITE_ABORTED', 'Sicherungspunkt wurde nicht gespeichert.')); };
          });
        });
      }
    };
  }

  function valuesFromEntries(entries) {
    var values = Object.create(null);
    array(entries).forEach(function (record) {
      if (!record || record.key == null) return;
      values[String(record.key)] = clone(record.value);
    });
    return values;
  }

  function callReader(runtime, name) {
    if (!runtime || typeof runtime[name] !== 'function') return Promise.resolve([]);
    return Promise.resolve().then(function () { return runtime[name](); }).then(function (value) { return clone(array(value)); });
  }

  function createAdapter(options) {
    options = options || {};
    var globalObject = options.global || (typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : {}));
    var indexedDBApi = options.indexedDB || globalObject.indexedDB;
    var localStorageApi = options.localStorage || globalObject.localStorage;
    var persistence = options.persistence || browserPersistence(indexedDBApi);
    var runtime = options.runtime || {};
    var coreApi = options.core || defaultCore;
    var now = typeof options.now === 'function' ? options.now : function () { return new Date().toISOString(); };
    var flags = clone(DEFAULT_FLAGS);
    var lastRun = null;
    var mode = 'shadow';
    var initialBackupCache = null;
    var initialBackupWasEstablished = false;

    function collectRawSnapshot() {
      var errors = [];
      var entriesPromise = Promise.resolve().then(function () {
        if (!persistence || typeof persistence.readEntries !== 'function') fail('PERSISTENCE_READER_REQUIRED', 'Ein lesender Persistenzadapter ist erforderlich.');
        return persistence.readEntries();
      }).catch(function (error) {
        errors.push({ code: error.code || 'PERSISTENCE_READ_FAILED', message: error.message || String(error) });
        return [];
      });
      return Promise.all([
        entriesPromise,
        callReader(runtime, 'readOrders').catch(function (error) { errors.push({ code: 'RUNTIME_ORDERS_READ_FAILED', message: error.message || String(error) }); return []; }),
        callReader(runtime, 'readCustomers').catch(function (error) { errors.push({ code: 'RUNTIME_CUSTOMERS_READ_FAILED', message: error.message || String(error) }); return []; }),
        callReader(runtime, 'readAppointments').catch(function (error) { errors.push({ code: 'RUNTIME_APPOINTMENTS_READ_FAILED', message: error.message || String(error) }); return []; }),
        callReader(runtime, 'readRefractions').catch(function (error) { errors.push({ code: 'RUNTIME_REFRACTIONS_READ_FAILED', message: error.message || String(error) }); return []; })
      ]).then(function (values) {
        // The adapter's own create-once snapshot is deliberately excluded
        // from the source inventory. Otherwise its first safe write would
        // change the next run's source digest and make stable reloads
        // impossible even though no business record changed.
        var allEntries = array(values[0]);
        var initialRecord = allEntries.find(function (record) { return String(record && record.key || '') === SNAPSHOT_KEY; });
        if (initialRecord && initialRecord.value != null) {
          initialBackupCache = clone(initialRecord.value);
          initialBackupWasEstablished = true;
        } else {
          initialBackupCache = null;
          if (initialBackupWasEstablished) errors.push({ code: 'INITIAL_BACKUP_MISSING', message: 'Der bereits etablierte Initial-Sicherungspunkt ist nicht mehr vorhanden.' });
        }
        var legacyGenerationKeys = sorted(allEntries.filter(function (record) {
          return String(record && record.key || '').indexOf(SNAPSHOT_KEY + ':') === 0;
        }).map(function (record) { return String(record.key); }));
        var entries = allEntries.filter(function (record) { return String(record && record.key || '').indexOf(SNAPSHOT_KEY) !== 0; });
        var idbValues = valuesFromEntries(entries);
        var rawConfig = readLocalSnapshotValue(localStorageApi, LOCAL_KEYS.oneDriveConfig, {}, errors);
        var raw = {
          format: RAW_FORMAT,
          adapterVersion: ADAPTER_VERSION,
          collectedAt: isoTimestamp(now(), now()),
          source: { dbName: DB_NAME, storeName: DB_STORE, fallback: false },
          idb: {
            entries: clone(entries),
            orders: clone(array(idbValues.orders)),
            draft: clone(idbValues.draft == null ? null : idbValues.draft),
            appointments: clone(array(idbValues.appointments)),
            refractions: clone(array(idbValues.refractions))
          },
          local: {
            customers: clone(array(readLocalSnapshotValue(localStorageApi, LOCAL_KEYS.customers, [], errors))),
            oneDriveConfig: redactOneDriveConfig(rawConfig),
            oneDriveTombstones: clone(object(readLocalSnapshotValue(localStorageApi, LOCAL_KEYS.oneDriveTombstones, {}, errors))),
            customerTombstones: clone(object(readLocalSnapshotValue(localStorageApi, LOCAL_KEYS.customerTombstones, {}, errors))),
            bases: clone(object(readLocalSnapshotValue(localStorageApi, LOCAL_KEYS.bases, {}, errors)))
          },
          runtime: {
            orders: values[1],
            customers: values[2],
            appointments: values[3].length ? values[3] : clone(array(idbValues.appointments)),
            refractions: values[4].length ? values[4] : clone(array(idbValues.refractions))
          },
          boundaries: {
            oneDrive: {
              networkReadAttempted: false,
              networkWriteAttempted: false,
              localWriteAttempted: false,
              remoteCompared: false
            }
          },
          checkpoints: {
            initialPresent: !!initialRecord,
            legacyGenerationKeys: legacyGenerationKeys
          },
          errors: errors,
          digests: {}
        };
        raw.digests.source = digestValue(sourceMaterial(raw));
        raw.digests.backupSource = digestValue(backupSourceMaterial(raw));
        raw.digests.idb = digestValue(raw.idb);
        raw.digests.local = digestValue(raw.local);
        raw.digests.runtime = digestValue(raw.runtime);
        return raw;
      });
    }

    function requireCompleteSource(inventory) {
      if (array(inventory && inventory.errors).length) {
        fail('SOURCE_INCOMPLETE', 'Für einen unvollständig gelesenen Bestandsstand wird kein Sicherungspunkt verwendet oder geschrieben.', {
          errors: clone(inventory.errors)
        });
      }
    }

    function activationSourceDigest(inventory) {
      return digestValue(sourceMaterial(inventory));
    }

    function fullBackupSourceDigest(inventory) {
      return digestValue(backupSourceMaterial(inventory));
    }

    function snapshotIntegrityMaterial(snapshot) {
      var material = clone(snapshot);
      if (material) delete material.integrityDigest;
      return material;
    }

    function buildInitialSnapshot(inventory, reason) {
      var snapshot = {
        format: SNAPSHOT_FORMAT,
        immutableKey: SNAPSHOT_KEY,
        adapterVersion: ADAPTER_VERSION,
        createdAt: isoTimestamp(now(), now()),
        reason: reason,
        // Activation intentionally excludes the volatile autosave draft.
        sourceDigest: activationSourceDigest(inventory),
        // The immutable safety copy still contains and protects that draft.
        backupSourceDigest: fullBackupSourceDigest(inventory),
        sources: backupSourceMaterial(inventory)
      };
      snapshot.integrityDigest = digestValue(snapshot);
      return deepFreeze(snapshot);
    }

    function verifyInitialSnapshot(storedValue) {
      storedValue = clone(storedValue);
      if (!storedValue || storedValue.format !== SNAPSHOT_FORMAT || storedValue.immutableKey !== SNAPSHOT_KEY) {
        fail('BACKUP_VERIFICATION_FAILED', 'Der gelesene Initial-Sicherungspunkt besitzt ein unerwartetes Format.', { key: SNAPSHOT_KEY });
      }
      if (storedValue.integrityDigest && storedValue.integrityDigest !== digestValue(snapshotIntegrityMaterial(storedValue))) {
        fail('BACKUP_VERIFICATION_FAILED', 'Der Initial-Sicherungspunkt wurde nach seiner Erstellung verändert.', { key: SNAPSHOT_KEY });
      }
      var actualFullDigest = digestValue(storedValue.sources);
      var expectedFullDigest = storedValue.backupSourceDigest || storedValue.sourceDigest;
      if (actualFullDigest !== expectedFullDigest) {
        fail('BACKUP_VERIFICATION_FAILED', 'Der Inhalt des Initial-Sicherungspunkts stimmt nicht mit seinem Volldigest überein.', {
          key: SNAPSHOT_KEY,
          expectedBackupSourceDigest: expectedFullDigest,
          actualBackupSourceDigest: actualFullDigest
        });
      }
      var actualActivationDigest = digestValue(sourceMaterial(storedValue.sources));
      if (storedValue.backupSourceDigest && storedValue.sourceDigest !== actualActivationDigest) {
        fail('BACKUP_VERIFICATION_FAILED', 'Der Aktivierungsdigest des Initial-Sicherungspunkts ist inkonsistent.', {
          key: SNAPSHOT_KEY,
          expectedSourceDigest: storedValue.sourceDigest,
          actualSourceDigest: actualActivationDigest
        });
      }
      return {
        value: deepFreeze(storedValue),
        digest: digestValue(storedValue),
        sourceDigest: storedValue.backupSourceDigest ? storedValue.sourceDigest : actualActivationDigest,
        backupSourceDigest: actualFullDigest,
        legacyFormat: !storedValue.backupSourceDigest
      };
    }

    function persistentBackupResult(storedValue, created, currentSourceDigest) {
      var verified = verifyInitialSnapshot(storedValue);
      initialBackupCache = clone(verified.value);
      initialBackupWasEstablished = true;
      return {
        ok: true,
        created: created === true,
        verified: true,
        sourceMatches: verified.sourceDigest === currentSourceDigest,
        key: SNAPSHOT_KEY,
        digest: verified.digest,
        checkpointSourceDigest: verified.sourceDigest,
        backupSourceDigest: verified.backupSourceDigest,
        snapshot: verified.value,
        persistent: true,
        ephemeral: false,
        generation: false,
        legacyFormat: verified.legacyFormat,
        writePerformed: created === true
      };
    }

    function failSourceMismatch(backup, currentSourceDigest) {
      fail('BACKUP_SOURCE_MISMATCH', 'Der unveränderliche Initial-Sicherungspunkt gehört zu einem anderen fachlichen Bestandsstand.', {
        key: SNAPSHOT_KEY,
        expectedSourceDigest: backup.checkpointSourceDigest,
        actualSourceDigest: currentSourceDigest
      });
    }

    function backupForKey(inventory, reason) {
      if (!persistence || typeof persistence.putIfAbsent !== 'function') fail('BACKUP_STORE_REQUIRED', 'Create-once Backup-Store ist erforderlich.');
      requireCompleteSource(inventory);
      var currentSourceDigest = activationSourceDigest(inventory);
      var snapshot = buildInitialSnapshot(inventory, reason);
      return Promise.resolve(persistence.putIfAbsent(SNAPSHOT_KEY, snapshot)).then(function (stored) {
        stored = object(stored);
        var result = persistentBackupResult(stored.value, stored.created === true, currentSourceDigest);
        if (stored.created === true && result.digest !== digestValue(snapshot)) {
          fail('BACKUP_VERIFICATION_FAILED', 'Der neu geschriebene Initial-Sicherungspunkt wurde nicht byte-stabil zurückgelesen.', { key: SNAPSHOT_KEY });
        }
        if (!result.sourceMatches) failSourceMismatch(result, currentSourceDigest);
        return result;
      });
    }

    function inspectOrCreateInitialBackup(inventory, allowSourceMismatch) {
      requireCompleteSource(inventory);
      var currentSourceDigest = activationSourceDigest(inventory);
      if (!initialBackupCache) {
        return backupForKey(inventory, 'Unveränderlicher initialer Sicherungspunkt vor Phase 2 – Safe Integration').catch(function (error) {
          if (allowSourceMismatch && error && error.code === 'BACKUP_SOURCE_MISMATCH' && initialBackupCache) {
            return persistentBackupResult(initialBackupCache, false, currentSourceDigest);
          }
          throw error;
        });
      }
      var result = persistentBackupResult(initialBackupCache, false, currentSourceDigest);
      if (!result.sourceMatches && !allowSourceMismatch) failSourceMismatch(result, currentSourceDigest);
      return Promise.resolve(result);
    }

    function ensureImmutableBackup(raw) {
      var rawPromise = raw ? Promise.resolve(clone(raw)) : collectRawSnapshot();
      return rawPromise.then(function (inventory) {
        return inspectOrCreateInitialBackup(inventory, false);
      });
    }

    function ensureRunBackup(raw) {
      return Promise.resolve().then(function () {
        return inspectOrCreateInitialBackup(raw, true);
      }).then(function (initial) {
        if (initial.sourceMatches) return initial;
        var currentSourceDigest = activationSourceDigest(raw);
        var checkpoint = {
          format: 'sehvia-core-ephemeral-reconciliation-checkpoint-v1',
          adapterVersion: ADAPTER_VERSION,
          persistent: false,
          initialBackupKey: SNAPSHOT_KEY,
          initialBackupDigest: initial.digest,
          sourceDigest: currentSourceDigest,
          sources: sourceMaterial(raw)
        };
        checkpoint.integrityDigest = digestValue(checkpoint);
        checkpoint = deepFreeze(checkpoint);
        if (digestValue(checkpoint.sources) !== checkpoint.sourceDigest || checkpoint.integrityDigest !== digestValue(snapshotIntegrityMaterial(checkpoint))) {
          fail('EPHEMERAL_CHECKPOINT_VERIFICATION_FAILED', 'Der flüchtige Reconciliation-Sicherungspunkt konnte nicht verifiziert werden.');
        }
        return {
          ok: true,
          created: false,
          verified: true,
          sourceMatches: true,
          key: SNAPSHOT_KEY,
          digest: digestValue(checkpoint),
          checkpointSourceDigest: currentSourceDigest,
          backupSourceDigest: digestValue(checkpoint.sources),
          snapshot: checkpoint,
          persistent: false,
          ephemeral: true,
          generation: false,
          writePerformed: false,
          initialBackupPreserved: true,
          initialBackupVerified: true,
          initialBackupDigest: initial.digest,
          initialBackupSourceDigest: initial.checkpointSourceDigest,
          sourceChangedSinceInitial: true
        };
      });
    }

    function evaluateActivationGate(run) {
      run = run || lastRun;
      var backup = run && run.backup || {};
      var projection = run && run.projection || {};
      var reconciliation = run && run.reconciliation || {};
      var telemetry = run && run.writeTelemetry || {};
      var boundary = run && run.raw && run.raw.boundaries && run.raw.boundaries.oneDrive || {};
      var checks = {
        backupVerified: { ok: backup.verified === true, code: 'BACKUP_NOT_VERIFIED' },
        backupSourceMatches: { ok: backup.sourceMatches === true, code: 'BACKUP_SOURCE_MISMATCH' },
        sourceStable: { ok: !!(run && run.source && run.source.stable === true && backup.snapshot && run.source.digest === (backup.checkpointSourceDigest || backup.snapshot.sourceDigest)), code: 'SOURCE_CHANGED_DURING_SHADOW' },
        projectionValidated: { ok: !!(projection.coreValidation && projection.coreValidation.ok), code: 'CORE_PROJECTION_INVALID' },
        reconciliationGreen: { ok: reconciliation.ok === true && reconciliation.verdict === 'green', code: 'RECONCILIATION_FAILED' },
        noBlockers: { ok: array(projection.issues && projection.issues.blockers).length === 0, code: 'SHADOW_BLOCKERS' },
        shadowNoWrites: { ok: telemetry.legacyWrites === 0 && telemetry.oneDriveWrites === 0 && telemetry.coreWrites === 0, code: 'SHADOW_WRITE_DETECTED' },
        oneDriveReadOnly: { ok: boundary.networkReadAttempted === false && boundary.networkWriteAttempted === false && boundary.localWriteAttempted === false, code: 'ONEDRIVE_BOUNDARY_VIOLATION' },
        coreWritesDisabled: { ok: flags.coreWrites === false, code: 'CORE_WRITES_ENABLED' }
      };
      var reasons = sorted(Object.keys(checks).filter(function (name) { return !checks[name].ok; }).map(function (name) { return checks[name].code; }));
      return { allowed: reasons.length === 0, checks: checks, reasons: reasons };
    }

    function runShadow() {
      var telemetry = { legacyWrites: 0, oneDriveWrites: 0, coreWrites: 0, backupWrites: 0 };
      return collectRawSnapshot().then(function (raw) {
        var projection = projectLegacySnapshot(raw, { core: coreApi });
        return ensureRunBackup(raw).then(function (backup) {
          telemetry.backupWrites = backup.created ? 1 : 0;
          return collectRawSnapshot().then(function (rawAfter) {
            var reconciliation = reconcileLegacySnapshot(raw, projection);
            var run = {
              mode: 'shadow',
              adapterVersion: ADAPTER_VERSION,
              raw: raw,
              source: {
                digest: raw.digests.source,
                t0Digest: raw.digests.source,
                t1Digest: rawAfter.digests.source,
                stable: raw.digests.source === rawAfter.digests.source
              },
              backup: backup,
              projection: projection,
              reconciliation: reconciliation,
              writeTelemetry: telemetry,
              gate: null
            };
            run.gate = evaluateActivationGate(run);
            lastRun = deepFreeze(clone(run));
            return clone(lastRun);
          });
        }).catch(function (error) {
          projection.issues.blockers.push(issue(error.code || 'BACKUP_FAILED', 'blocker', error.message || 'Sicherungspunkt konnte nicht verifiziert werden.', error.details));
          projection.issues.blockers = sortIssues(projection.issues.blockers);
          var reconciliation = reconcileLegacySnapshot(raw, projection);
          return collectRawSnapshot().catch(function () { return raw; }).then(function (rawAfter) {
            var run = {
              mode: 'shadow',
              adapterVersion: ADAPTER_VERSION,
              raw: raw,
              source: {
                digest: raw.digests.source,
                t0Digest: raw.digests.source,
                t1Digest: rawAfter.digests && rawAfter.digests.source || null,
                stable: !!(rawAfter.digests && raw.digests.source === rawAfter.digests.source)
              },
              backup: { ok: false, created: false, verified: false, sourceMatches: false, key: SNAPSHOT_KEY, digest: null, snapshot: null, error: { code: error.code || 'BACKUP_FAILED', message: error.message } },
              projection: projection,
              reconciliation: reconciliation,
              writeTelemetry: telemetry,
              gate: null
            };
            run.gate = evaluateActivationGate(run);
            lastRun = deepFreeze(clone(run));
            return clone(lastRun);
          });
        });
      });
    }

    function requestReadActivation(request) {
      request = object(request);
      if (!lastRun) fail('ACTIVATION_BLOCKED', 'Vor der Aktivierung ist ein vollständiger Shadow-Lauf erforderlich.', { reasons: ['SHADOW_RUN_REQUIRED'] });
      var gate = evaluateActivationGate(lastRun);
      var reasons = gate.reasons.slice();
      if (request.approved !== true) reasons.push('EXPLICIT_APPROVAL_REQUIRED');
      if (request.confirmation !== 'AKTIVIERE_CORE_LESEN') reasons.push('CONFIRMATION_MISMATCH');
      if (request.expectedSourceDigest !== lastRun.source.digest) reasons.push('SOURCE_DIGEST_MISMATCH');
      if (request.expectedProjectionDigest !== lastRun.projection.digest) reasons.push('PROJECTION_DIGEST_MISMATCH');
      if (request.expectedBackupDigest !== lastRun.backup.digest) reasons.push('BACKUP_DIGEST_MISMATCH');
      reasons = sorted(unique(reasons));
      if (reasons.length) fail('ACTIVATION_BLOCKED', 'Core-Leseaktivierung wurde geschlossen blockiert.', { reasons: reasons, gate: gate });
      flags.coreReads = true;
      flags.coreWrites = false;
      mode = 'core-read-shadow';
      return { ok: true, activated: true, mode: mode, featureFlags: clone(flags), gate: gate };
    }

    function setFeatureFlags(next) {
      next = object(next);
      if (next.coreWrites === true) fail('WRITE_ACTIVATION_FORBIDDEN', 'Dieser Shadow-Adapter kann Core-Schreibzugriffe nicht aktivieren.');
      if (next.coreReads === true && !flags.coreReads) fail('ACTIVATION_BLOCKED', 'Core-Lesen darf nur über requestReadActivation aktiviert werden.');
      if (own(next, 'shadowMode')) flags.shadowMode = next.shadowMode !== false;
      if (own(next, 'compareOnLoad')) flags.compareOnLoad = next.compareOnLoad !== false;
      if (next.coreReads === false) { flags.coreReads = false; mode = 'shadow'; }
      flags.coreWrites = false;
      return clone(flags);
    }

    return Object.freeze({
      collectRawSnapshot: collectRawSnapshot,
      ensureImmutableBackup: ensureImmutableBackup,
      runShadow: runShadow,
      evaluateActivationGate: evaluateActivationGate,
      requestReadActivation: requestReadActivation,
      getState: function () { return { mode: mode, featureFlags: clone(flags), lastRun: clone(lastRun) }; },
      getFeatureFlags: function () { return clone(flags); },
      setFeatureFlags: setFeatureFlags,
      getCoreState: function () { return lastRun && lastRun.projection ? clone(lastRun.projection.coreState) : null; }
    });
  }

  return Object.freeze({
    ADAPTER_VERSION: ADAPTER_VERSION,
    SNAPSHOT_FORMAT: SNAPSHOT_FORMAT,
    SNAPSHOT_KEY: SNAPSHOT_KEY,
    DEFAULT_FLAGS: DEFAULT_FLAGS,
    AdapterError: AdapterError,
    createAdapter: createAdapter,
    projectLegacySnapshot: projectLegacySnapshot,
    reconcileLegacySnapshot: reconcileLegacySnapshot,
    classifyLegacyStatus: classifyLegacyStatus,
    stableStringify: stableStringify,
    digestValue: digestValue
  });
});
