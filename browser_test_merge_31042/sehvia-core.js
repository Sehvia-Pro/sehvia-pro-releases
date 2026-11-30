/*
 * SehViaCore 1.0.0
 *
 * Isolated canonical transaction core. This module is intentionally not wired
 * into the current product UI and performs no I/O (no localStorage, IndexedDB,
 * network, filesystem, migration, numbering or ID generation).
 *
 * UMD/CommonJS exports:
 *   createStore(initialState?) -> { execute(command), getState(), getEntity(kind, id) }
 *   DomainError               -> Error subclass with code/details
 *   SCHEMA_VERSION            -> numeric persisted-state schema version
 *   CORE_VERSION              -> module version
 *   COMMAND_TYPES             -> supported command type constants (incl. aliases)
 *   derivePaymentProjection   -> pure payment/refund projection helper
 *   canonicalStringify        -> deterministic JSON fingerprint helper
 *
 * Command envelope:
 *   { type, commandId, correlationId, actor:{ id?, source },
 *     expectedVersion, occurredAt, payload }
 *
 * Every externally meaningful technical ID and every business number is
 * supplied by the caller. Audit IDs are deterministic derivatives of the
 * caller-supplied commandId; the core never guesses a production numbering
 * scheme. All monetary values use integer minor units plus ISO-4217 currency.
 */
(function (root, factory) {
  'use strict';

  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.SehViaCore = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';

  var CORE_VERSION = '1.0.0';
  var SCHEMA_VERSION = 1;

  var COMMAND_TYPES = Object.freeze({
    CREATE_CUSTOMER: 'CREATE_CUSTOMER',
    UPDATE_CUSTOMER: 'UPDATE_CUSTOMER',
    ARCHIVE_CUSTOMER: 'ARCHIVE_CUSTOMER',
    CREATE_APPOINTMENT: 'CREATE_APPOINTMENT',
    REQUEST_APPOINTMENT: 'REQUEST_APPOINTMENT',
    CONFIRM_APPOINTMENT: 'CONFIRM_APPOINTMENT',
    RESCHEDULE_APPOINTMENT: 'RESCHEDULE_APPOINTMENT',
    CANCEL_APPOINTMENT: 'CANCEL_APPOINTMENT',
    NO_SHOW_APPOINTMENT: 'NO_SHOW_APPOINTMENT',
    MARK_APPOINTMENT_NO_SHOW: 'MARK_APPOINTMENT_NO_SHOW',
    CHECK_IN_APPOINTMENT: 'CHECK_IN_APPOINTMENT',
    START_APPOINTMENT: 'START_APPOINTMENT',
    COMPLETE_APPOINTMENT: 'COMPLETE_APPOINTMENT',
    ADD_REFRACTION_VERSION: 'ADD_REFRACTION_VERSION',
    CREATE_ORDER: 'CREATE_ORDER',
    CREATE_ORDER_FROM_APPOINTMENT: 'CREATE_ORDER_FROM_APPOINTMENT',
    SAVE_ORDER_DRAFT: 'SAVE_ORDER_DRAFT',
    CONFIRM_ORDER: 'CONFIRM_ORDER',
    REVISE_CONFIRMED_ORDER: 'REVISE_CONFIRMED_ORDER',
    DUPLICATE_ORDER: 'DUPLICATE_ORDER',
    CANCEL_ORDER: 'CANCEL_ORDER',
    CLOSE_ORDER: 'CLOSE_ORDER',
    TRANSITION_FULFILMENT: 'TRANSITION_FULFILMENT',
    SET_FULFILMENT_STATUS: 'SET_FULFILMENT_STATUS',
    CREATE_DOCUMENT: 'CREATE_DOCUMENT',
    CREATE_DOCUMENT_DRAFT: 'CREATE_DOCUMENT_DRAFT',
    FINALIZE_DOCUMENT: 'FINALIZE_DOCUMENT',
    CREATE_INVOICE: 'CREATE_INVOICE',
    FINALIZE_INVOICE: 'FINALIZE_INVOICE',
    CREATE_INVOICE_CORRECTION: 'CREATE_INVOICE_CORRECTION',
    FINALIZE_INVOICE_CORRECTION: 'FINALIZE_INVOICE_CORRECTION',
    RECORD_PAYMENT: 'RECORD_PAYMENT',
    REVERSE_PAYMENT: 'REVERSE_PAYMENT',
    RECORD_REFUND: 'RECORD_REFUND',
    REVERSE_REFUND: 'REVERSE_REFUND'
  });

  var MAP_NAMES = [
    'customers', 'appointments', 'refractions', 'orders', 'documents',
    'invoices', 'payments', 'refunds', 'paymentLedgers',
    'correctionRelations', 'auditEvents', 'idempotency',
    'reservedTechnicalIds'
  ];

  var ENTITY_KIND_ALIASES = Object.freeze({
    customer: 'customers', customers: 'customers',
    appointment: 'appointments', appointments: 'appointments',
    refraction: 'refractions', refractions: 'refractions',
    order: 'orders', orders: 'orders',
    document: 'documents', documents: 'documents',
    invoice: 'invoices', invoices: 'invoices',
    payment: 'payments', payments: 'payments',
    refund: 'refunds', refunds: 'refunds',
    paymentLedger: 'paymentLedgers', paymentLedgers: 'paymentLedgers',
    correctionRelation: 'correctionRelations', correctionRelations: 'correctionRelations',
    auditEvent: 'auditEvents', auditEvents: 'auditEvents'
  });

  function DomainError(code, message, details) {
    this.name = 'DomainError';
    this.code = code;
    this.message = message;
    this.details = details || {};
    if (Error.captureStackTrace) Error.captureStackTrace(this, DomainError);
  }
  DomainError.prototype = Object.create(Error.prototype);
  DomainError.prototype.constructor = DomainError;

  function fail(code, message, details) {
    throw new DomainError(code, message, details);
  }

  function own(object, key) {
    return Object.prototype.hasOwnProperty.call(object, key);
  }

  function isObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  function assertSafeObjectKey(key, path) {
    if (key === '__proto__' || key === 'prototype' || key === 'constructor') {
      fail('UNSAFE_OBJECT_KEY', 'Prototype-sensitive object key is not allowed.', { path: path, key: key });
    }
  }

  function deepClone(value, seen) {
    if (value === null || typeof value !== 'object') return value;
    if (value instanceof Date) return new Date(value.getTime());
    seen = seen || new Map();
    if (seen.has(value)) return seen.get(value);
    var clone = Array.isArray(value) ? [] : {};
    seen.set(value, clone);
    Object.keys(value).forEach(function (key) {
      assertSafeObjectKey(key, 'clone.' + key);
      clone[key] = deepClone(value[key], seen);
    });
    return clone;
  }

  function assertJsonValue(value, path, seen) {
    var type = typeof value;
    if (value === null || type === 'string' || type === 'boolean') return;
    if (type === 'number') {
      if (!Number.isFinite(value)) fail('INVALID_COMMAND', 'Non-finite number is not allowed.', { path: path });
      return;
    }
    if (type === 'undefined' || type === 'function' || type === 'symbol' || type === 'bigint') {
      fail('INVALID_COMMAND', 'Command must contain JSON-compatible values only.', { path: path, type: type });
    }
    seen = seen || new Set();
    if (seen.has(value)) fail('INVALID_COMMAND', 'Cyclic command payload is not allowed.', { path: path });
    seen.add(value);
    if (Array.isArray(value)) {
      value.forEach(function (entry, index) { assertJsonValue(entry, path + '[' + index + ']', seen); });
    } else {
      if (!isObject(value) || Object.getPrototypeOf(value) !== Object.prototype) {
        fail('INVALID_COMMAND', 'Only plain objects are accepted in commands.', { path: path });
      }
      Object.keys(value).forEach(function (key) {
        assertSafeObjectKey(key, path + '.' + key);
        assertJsonValue(value[key], path + '.' + key, seen);
      });
    }
    seen.delete(value);
  }

  function canonicalize(value) {
    if (Array.isArray(value)) return value.map(canonicalize);
    if (!isObject(value)) return value;
    var result = {};
    Object.keys(value).sort().forEach(function (key) {
      assertSafeObjectKey(key, 'canonical.' + key);
      result[key] = canonicalize(value[key]);
    });
    return result;
  }

  function canonicalStringify(value) {
    return JSON.stringify(canonicalize(value));
  }

  function hasText(value) {
    return typeof value === 'string' && value.trim() !== '';
  }

  function requiredText(value, path) {
    if (!hasText(value)) fail('VALIDATION_ERROR', 'Required text value is missing.', { path: path });
    return String(value).trim();
  }

  function safeIdentifier(value, path) {
    var id = requiredText(value, path);
    if (id === '__proto__' || id === 'prototype' || id === 'constructor') {
      fail('VALIDATION_ERROR', 'Unsafe identifier is not allowed.', { path: path, value: id });
    }
    return id;
  }

  function optionalText(value) {
    if (value === undefined || value === null || String(value).trim() === '') return null;
    return String(value).trim();
  }

  function requiredObject(value, path) {
    if (!isObject(value)) fail('VALIDATION_ERROR', 'Object value is required.', { path: path });
    return value;
  }

  function requiredArray(value, path) {
    if (!Array.isArray(value)) fail('VALIDATION_ERROR', 'Array value is required.', { path: path });
    return value;
  }

  function integer(value, path, minimum) {
    if (!Number.isSafeInteger(value) || (minimum !== undefined && value < minimum)) {
      fail('VALIDATION_ERROR', 'Integer value is invalid.', { path: path, value: value, minimum: minimum });
    }
    return value;
  }

  function minorUnits(value, path, allowNegative) {
    if (!Number.isSafeInteger(value) || (!allowNegative && value < 0)) {
      fail('UNSAFE_MONEY_AMOUNT', 'Money must be a safe integer amount in minor units.', {
        path: path,
        value: value,
        allowNegative: Boolean(allowNegative)
      });
    }
    return value;
  }

  function safeAdd(left, right, path) {
    if (!Number.isSafeInteger(left) || !Number.isSafeInteger(right) || !Number.isSafeInteger(left + right)) {
      fail('MONEY_OVERFLOW', 'Integer arithmetic exceeds the safe minor-unit range.', { path: path, left: left, right: right });
    }
    return left + right;
  }

  function safeMultiply(left, right, path) {
    if (!Number.isSafeInteger(left) || !Number.isSafeInteger(right) || !Number.isSafeInteger(left * right)) {
      fail('MONEY_OVERFLOW', 'Integer multiplication exceeds the safe minor-unit range.', { path: path, left: left, right: right });
    }
    return left * right;
  }

  function incrementVersion(entity, path) {
    entity.version = safeAdd(entity.version, 1, path + '.version');
    return entity.version;
  }

  function currency(value, path) {
    var normalized = requiredText(value, path).toUpperCase();
    if (!/^[A-Z]{3}$/.test(normalized)) {
      fail('VALIDATION_ERROR', 'Currency must be an ISO-4217 alpha-3 code.', { path: path, value: value });
    }
    return normalized;
  }

  function timestamp(value, path) {
    if (!hasText(value)) fail('VALIDATION_ERROR', 'UTC timestamp is required.', { path: path });
    var parsed = new Date(value);
    if (!Number.isFinite(parsed.getTime())) fail('VALIDATION_ERROR', 'Timestamp is invalid.', { path: path, value: value });
    return parsed.toISOString();
  }

  function enumValue(value, allowed, path) {
    var normalized = requiredText(value, path).toUpperCase();
    if (allowed.indexOf(normalized) === -1) {
      fail('VALIDATION_ERROR', 'Value is outside the controlled vocabulary.', {
        path: path,
        value: value,
        allowed: allowed.slice()
      });
    }
    return normalized;
  }

  function cloneOptionalObject(value, path) {
    if (value === undefined || value === null) return null;
    return deepClone(requiredObject(value, path));
  }

  function normalizeBusinessNumber(value, path) {
    var text = requiredText(value, path);
    return text.normalize ? text.normalize('NFKC').trim().toUpperCase() : text.trim().toUpperCase();
  }

  function emptyState() {
    return {
      schemaVersion: SCHEMA_VERSION,
      stateVersion: 0,
      customers: {},
      appointments: {},
      refractions: {},
      orders: {},
      documents: {},
      invoices: {},
      payments: {},
      refunds: {},
      paymentLedgers: {},
      correctionRelations: {},
      auditEvents: {},
      idempotency: {},
      reservedTechnicalIds: {},
      reservedBusinessNumbers: {
        customer: {},
        appointment: {},
        order: {},
        document: {},
        invoice: {}
      }
    };
  }

  function assertMap(value, path) {
    if (!isObject(value)) fail('INVALID_INITIAL_STATE', 'State map is missing or invalid.', { path: path });
  }

  function validateInitialStateShape(input) {
    if (!isObject(input)) fail('INVALID_INITIAL_STATE', 'Initial state must be an object.');
    if (input.schemaVersion !== SCHEMA_VERSION) {
      fail('STATE_SCHEMA_UNSUPPORTED', 'Unsupported state schema version.', {
        expected: SCHEMA_VERSION,
        actual: input.schemaVersion
      });
    }
    integer(input.stateVersion, 'state.stateVersion', 0);
    MAP_NAMES.forEach(function (name) { assertMap(input[name], 'state.' + name); });
    assertMap(input.reservedBusinessNumbers, 'state.reservedBusinessNumbers');
    ['customer', 'appointment', 'order', 'document', 'invoice'].forEach(function (name) {
      assertMap(input.reservedBusinessNumbers[name], 'state.reservedBusinessNumbers.' + name);
    });
  }

  function assertInitialJsonValue(value, path, ancestors) {
    var type = typeof value;
    if (value === null || type === 'string' || type === 'boolean') return;
    if (type === 'number') {
      if (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value))) {
        fail('INVALID_INITIAL_STATE', 'Initial state contains a non-finite or unsafe integer number.', { path: path, value: value });
      }
      return;
    }
    if (type === 'undefined' || type === 'function' || type === 'symbol' || type === 'bigint') {
      fail('INVALID_INITIAL_STATE', 'Initial state must be fully JSON-compatible.', { path: path, type: type });
    }
    if (value instanceof Date) fail('INVALID_INITIAL_STATE', 'Date objects are not canonical persisted timestamps.', { path: path });
    if (!Array.isArray(value) && (!isObject(value) || Object.getPrototypeOf(value) !== Object.prototype)) {
      fail('INVALID_INITIAL_STATE', 'Initial state accepts only arrays and plain objects.', { path: path });
    }
    ancestors = ancestors || new Set();
    if (ancestors.has(value)) fail('INVALID_INITIAL_STATE', 'Initial state contains a cyclic reference.', { path: path });
    ancestors.add(value);
    if (Object.getOwnPropertySymbols(value).length) fail('INVALID_INITIAL_STATE', 'Initial state contains symbol-keyed data that JSON would discard.', { path: path });
    if (Array.isArray(value)) {
      var arrayKeys = Object.keys(value);
      if (arrayKeys.length !== value.length) fail('INVALID_INITIAL_STATE', 'Initial state arrays must be dense and contain no custom properties.', { path: path });
      for (var index = 0; index < value.length; index += 1) {
        if (!own(value, String(index))) fail('INVALID_INITIAL_STATE', 'Initial state arrays cannot contain holes.', { path: path, index: index });
        assertInitialJsonValue(value[index], path + '[' + index + ']', ancestors);
      }
    } else {
      var propertyNames = Object.getOwnPropertyNames(value);
      if (propertyNames.length !== Object.keys(value).length) fail('INVALID_INITIAL_STATE', 'Initial state plain objects cannot contain non-enumerable data.', { path: path });
      Object.keys(value).forEach(function (key) {
        if (key === '__proto__' || key === 'prototype' || key === 'constructor') {
          fail('UNSAFE_OBJECT_KEY', 'Initial state contains a prototype-sensitive key.', { path: path + '.' + key, key: key });
        }
        var descriptor = Object.getOwnPropertyDescriptor(value, key);
        if (!descriptor || descriptor.get || descriptor.set) fail('INVALID_INITIAL_STATE', 'Initial state cannot contain accessor properties.', { path: path + '.' + key });
        assertInitialJsonValue(value[key], path + '.' + key, ancestors);
      });
    }
    ancestors.delete(value);
  }

  function assertEntityMapKeys(state, mapName, idField) {
    Object.keys(state[mapName]).forEach(function (key) {
      var entity = state[mapName][key];
      if (!isObject(entity) || entity[idField] !== key) {
        fail('INVALID_INITIAL_STATE', 'Entity map key does not equal its immutable technical ID.', {
          map: mapName,
          key: key,
          idField: idField,
          actual: entity && entity[idField]
        });
      }
      integer(entity.version, 'state.' + mapName + '.' + key + '.version', mapName === 'paymentLedgers' ? 0 : 1);
    });
  }

  function assertReservation(state, id, kind, ownerId) {
    var reservation = state.reservedTechnicalIds[id];
    if (!reservation || reservation.kind !== kind || reservation.owner_id !== ownerId) {
      fail('INVALID_INITIAL_STATE', 'Technical ID reservation is missing or inconsistent.', {
        id: id,
        kind: kind,
        ownerId: ownerId,
        reservation: reservation || null
      });
    }
  }

  function assertBusinessReservation(state, type, number, entityId) {
    if (number === undefined || number === null || number === '') return;
    var normalized = normalizeBusinessNumber(number, 'state.' + type + '.businessNumber');
    var reservation = state.reservedBusinessNumbers[type][normalized];
    if (!reservation || reservation.entity_id !== entityId) {
      fail('INVALID_INITIAL_STATE', 'Business-number reservation is missing or inconsistent.', {
        type: type,
        number: number,
        entityId: entityId
      });
    }
  }

  function validateInitialState(input) {
    assertInitialJsonValue(input, 'state');
    validateInitialStateShape(input);
    var state = deepClone(input);
    assertEntityMapKeys(state, 'customers', 'customer_id');
    assertEntityMapKeys(state, 'appointments', 'appointment_id');
    assertEntityMapKeys(state, 'refractions', 'refraction_id');
    assertEntityMapKeys(state, 'orders', 'order_id');
    assertEntityMapKeys(state, 'documents', 'document_id');
    assertEntityMapKeys(state, 'invoices', 'invoice_id');
    assertEntityMapKeys(state, 'payments', 'payment_id');
    assertEntityMapKeys(state, 'refunds', 'refund_id');
    assertEntityMapKeys(state, 'paymentLedgers', 'invoice_id');
    assertEntityMapKeys(state, 'correctionRelations', 'invoice_correction_relation_id');
    assertEntityMapKeys(state, 'auditEvents', 'event_id');

    [
      ['customer', 'customers', 'customer_number'],
      ['appointment', 'appointments', 'appointment_number'],
      ['order', 'orders', 'order_number'],
      ['document', 'documents', 'document_number'],
      ['invoice', 'invoices', 'invoice_number']
    ].forEach(function (definition) {
      var seenNumbers = {};
      Object.keys(state[definition[1]]).forEach(function (entityId) {
        var number = state[definition[1]][entityId][definition[2]];
        if (!number) return;
        var normalized = normalizeBusinessNumber(number, 'state.' + definition[1] + '.' + entityId + '.' + definition[2]);
        if (seenNumbers[normalized] && seenNumbers[normalized] !== entityId) {
          fail('BUSINESS_NUMBER_RESERVED', 'Initial state contains a duplicate business number.', {
            type: definition[0], number: number, firstEntityId: seenNumbers[normalized], secondEntityId: entityId
          });
        }
        seenNumbers[normalized] = entityId;
      });
    });

    Object.keys(state.customers).forEach(function (id) {
      var entity = state.customers[id];
      assertReservation(state, id, 'customer', id);
      assertBusinessReservation(state, 'customer', entity.customer_number, id);
    });
    Object.keys(state.appointments).forEach(function (id) {
      var entity = state.appointments[id];
      assertReservation(state, id, 'appointment', id);
      if (!own(state.customers, entity.customer_id)) fail('INVALID_INITIAL_STATE', 'Appointment customer FK is missing.', { appointment_id: id });
      assertBusinessReservation(state, 'appointment', entity.appointment_number, id);
    });
    Object.keys(state.refractions).forEach(function (id) {
      var entity = state.refractions[id];
      assertReservation(state, id, 'refraction', id);
      if (!own(state.customers, entity.customer_id)) fail('INVALID_INITIAL_STATE', 'Refraction customer FK is missing.', { refraction_id: id });
      assertMap(entity.versions, 'state.refractions.' + id + '.versions');
      requiredArray(entity.version_order, 'state.refractions.' + id + '.version_order');
      Object.keys(entity.versions).forEach(function (versionId) {
        var version = entity.versions[versionId];
        if (!version || version.refraction_version_id !== versionId || version.refraction_id !== id) {
          fail('INVALID_INITIAL_STATE', 'RefractionVersion ownership is inconsistent.', { refraction_id: id, version_id: versionId });
        }
        assertReservation(state, versionId, 'refractionVersion', id);
      });
    });
    Object.keys(state.orders).forEach(function (id) {
      var order = state.orders[id];
      assertReservation(state, id, 'order', id);
      assertBusinessReservation(state, 'order', order.order_number, id);
      if (!own(state.customers, order.customer_id)) fail('INVALID_INITIAL_STATE', 'Order customer FK is missing.', { order_id: id });
      if (order.source_appointment_id && !own(state.appointments, order.source_appointment_id)) {
        fail('INVALID_INITIAL_STATE', 'Order appointment FK is missing.', { order_id: id });
      }
      if (order.source_appointment_id && state.appointments[order.source_appointment_id].customer_id !== order.customer_id) {
        fail('INVALID_INITIAL_STATE', 'Order and source Appointment must reference the same Customer.', {
          order_id: id,
          appointment_id: order.source_appointment_id,
          order_customer_id: order.customer_id,
          appointment_customer_id: state.appointments[order.source_appointment_id].customer_id
        });
      }
      if (order.duplicated_from_order_id) {
        var duplicatedSource = state.orders[order.duplicated_from_order_id];
        if (!duplicatedSource || duplicatedSource.order_id === order.order_id || duplicatedSource.customer_id !== order.customer_id) {
          fail('INVALID_INITIAL_STATE', 'Order duplicate provenance is missing or belongs to another Customer.', {
            order_id: id,
            duplicated_from_order_id: order.duplicated_from_order_id
          });
        }
      }
      assertMap(order.revisions, 'state.orders.' + id + '.revisions');
      if (!own(order.revisions, order.active_revision_id)) fail('INVALID_INITIAL_STATE', 'Order active revision is missing.', { order_id: id });
      if (!isObject(order.fulfilment) || order.fulfilment.order_id !== id) fail('INVALID_INITIAL_STATE', 'Order fulfilment ownership is invalid.', { order_id: id });
      assertReservation(state, order.fulfilment.fulfilment_id, 'fulfilment', id);
      Object.keys(order.revisions).forEach(function (revisionId) {
        var revision = order.revisions[revisionId];
        if (!revision || revision.order_revision_id !== revisionId || revision.order_id !== id) {
          fail('INVALID_INITIAL_STATE', 'OrderRevision ownership is inconsistent.', { order_id: id, revision_id: revisionId });
        }
        assertReservation(state, revisionId, 'orderRevision', id);
        if (revision.revision_status === 'FROZEN' && !revision.frozen_at) {
          fail('INVALID_INITIAL_STATE', 'Frozen revision lacks frozen_at.', { revision_id: revisionId });
        }
      });
      if (order.lifecycle_status === 'CONFIRMED') {
        if (!order.confirmed_revision_id || !own(order.revisions, order.confirmed_revision_id) || order.revisions[order.confirmed_revision_id].revision_status !== 'FROZEN') {
          fail('INVALID_INITIAL_STATE', 'Confirmed order lacks a frozen confirmed revision.', { order_id: id });
        }
      }
    });
    Object.keys(state.documents).forEach(function (id) {
      var document = state.documents[id];
      assertReservation(state, id, 'document', id);
      assertBusinessReservation(state, 'document', document.document_number, id);
      if (document.content_status === 'FINAL' && (!document.storage_reference || !document.content_hash || !document.mime_type || !document.finalized_at)) {
        fail('INVALID_INITIAL_STATE', 'Final document artifact/hash is incomplete.', { document_id: id });
      }
    });
    Object.keys(state.invoices).forEach(function (id) {
      var invoice = state.invoices[id];
      assertReservation(state, id, 'invoice', id);
      assertBusinessReservation(state, 'invoice', invoice.invoice_number, id);
      if (!own(state.customers, invoice.customer_id)) fail('INVALID_INITIAL_STATE', 'Invoice customer FK is missing.', { invoice_id: id });
      if (!isObject(invoice.lines) || Object.keys(invoice.lines).length === 0) fail('INVALID_INITIAL_STATE', 'Invoice lines are missing.', { invoice_id: id });
      if (invoice.invoice_status === 'FINALIZED' && (!invoice.invoice_number || !invoice.finalized_at || !invoice.final_document_id)) {
        fail('INVALID_INITIAL_STATE', 'Finalized invoice invariants are incomplete.', { invoice_id: id });
      }
      if (!own(state.paymentLedgers, id)) fail('INVALID_INITIAL_STATE', 'Invoice payment ledger is missing.', { invoice_id: id });
    });
    Object.keys(state.payments).forEach(function (id) {
      var payment = state.payments[id];
      assertReservation(state, id, 'payment', id);
      if (!own(state.invoices, payment.invoice_id)) fail('INVALID_INITIAL_STATE', 'Payment invoice FK is missing.', { payment_id: id });
      validateInitialLedgerTransaction(state, payment, 'payment', id);
    });
    Object.keys(state.refunds).forEach(function (id) {
      var refund = state.refunds[id];
      assertReservation(state, id, 'refund', id);
      if (!own(state.invoices, refund.invoice_id)) fail('INVALID_INITIAL_STATE', 'Refund invoice FK is missing.', { refund_id: id });
      if (refund.payment_id && !own(state.payments, refund.payment_id)) fail('INVALID_INITIAL_STATE', 'Refund payment FK is missing.', { refund_id: id });
      validateInitialLedgerTransaction(state, refund, 'refund', id);
    });

    validateDeepStateInvariants(state);

    Object.keys(state.idempotency).forEach(function (commandId) {
      var entry = state.idempotency[commandId];
      if (!entry || !hasText(entry.fingerprint) || !isObject(entry.result) || entry.result.commandId !== commandId) {
        fail('INVALID_INITIAL_STATE', 'Idempotency record is malformed.', { commandId: commandId });
      }
      if (!Array.isArray(entry.result.auditEventIds) || !entry.result.auditEventIds.length || !entry.result.auditEventIds.every(function (eventId) {
        return own(state.auditEvents, eventId) && state.auditEvents[eventId].idempotency_key === commandId;
      })) {
        fail('INVALID_INITIAL_STATE', 'Idempotency result audit references are incomplete.', { commandId: commandId });
      }
      if (!isObject(entry.result.entity) || !state[entry.result.entity.kind] || !own(state[entry.result.entity.kind], entry.result.entity.id)) {
        fail('INVALID_INITIAL_STATE', 'Idempotency result primary entity reference is missing.', { commandId: commandId });
      }
      if (!Number.isSafeInteger(entry.result.stateVersion) || entry.result.stateVersion < 1 || entry.result.stateVersion > state.stateVersion) {
        fail('INVALID_INITIAL_STATE', 'Idempotency result stateVersion is invalid.', { commandId: commandId });
      }
    });
    if (state.stateVersion !== Object.keys(state.idempotency).length) {
      fail('INVALID_INITIAL_STATE', 'stateVersion must equal the number of committed idempotent command records.', {
        stateVersion: state.stateVersion,
        commandCount: Object.keys(state.idempotency).length
      });
    }
    return state;
  }

  function initialFailure(message, details) {
    fail('INVALID_INITIAL_STATE', message, details || {});
  }

  function initialEnum(value, allowed, path) {
    if (allowed.indexOf(value) === -1) initialFailure('Persisted controlled status/value is invalid.', { path: path, value: value, allowed: allowed });
  }

  function initialTimestamp(value, path, optional) {
    if ((value === null || value === undefined || value === '') && optional) return;
    if (!hasText(value)) initialFailure('Persisted timestamp is missing.', { path: path, value: value });
    var parsed = new Date(value);
    if (!Number.isFinite(parsed.getTime()) || parsed.toISOString() !== value) {
      initialFailure('Persisted timestamp must be a canonical UTC ISO instant.', { path: path, value: value });
    }
  }

  function initialIsoDate(value, path) {
    if (!hasText(value) || !/^\d{4}-\d{2}-\d{2}$/.test(value)) initialFailure('Persisted business date must use YYYY-MM-DD.', { path: path, value: value });
    var parsed = new Date(value + 'T00:00:00.000Z');
    if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) initialFailure('Persisted business date is invalid.', { path: path, value: value });
  }

  function initialNonEmptyObject(value, path) {
    if (!isObject(value) || Object.keys(value).length === 0) {
      initialFailure('Persisted structured snapshot/evidence must be a non-empty object.', { path: path });
    }
  }

  function validateInitialLedgerTransaction(state, transaction, kind, id) {
    var path = kind + 's.' + id;
    var invoice = state.invoices[transaction.invoice_id];
    if (!Number.isSafeInteger(transaction.amount_minor) || transaction.amount_minor <= 0) {
      initialFailure('Persisted ledger transaction amount must be a positive safe integer.', { path: path + '.amount_minor', value: transaction.amount_minor });
    }
    if (!invoice || !hasText(transaction.currency) || transaction.currency !== invoice.currency) {
      initialFailure('Persisted ledger transaction Invoice/currency ownership is invalid.', { path: path, invoice_id: transaction.invoice_id });
    }
    if (!hasText(transaction.method) || !hasText(transaction.source) || !hasText(transaction.idempotency_key)) {
      initialFailure('Persisted ledger transaction method/source/idempotency metadata is incomplete.', { path: path });
    }
    if (transaction.reference !== null && !hasText(transaction.reference)) {
      initialFailure('Persisted ledger transaction reference must be null or non-empty text.', { path: path + '.reference' });
    }
    initialTimestamp(transaction.occurred_at, path + '.occurred_at', false);
    initialTimestamp(transaction.created_at, path + '.created_at', false);
    if (!isObject(transaction.created_by) || !hasText(transaction.created_by.source)) {
      initialFailure('Persisted ledger transaction actor metadata is incomplete.', { path: path + '.created_by' });
    }
    if (transaction.version !== 1) initialFailure('Append-only ledger transaction version must remain 1.', { path: path + '.version', value: transaction.version });
    var idempotency = state.idempotency[transaction.idempotency_key];
    if (!idempotency || !isObject(idempotency.result) || !isObject(idempotency.result.entity) ||
        idempotency.result.entity.kind !== kind + 's' || idempotency.result.entity.id !== id) {
      initialFailure('Persisted ledger transaction is not owned by its idempotent command result.', { path: path, idempotency_key: transaction.idempotency_key });
    }
    if (kind === 'payment') {
      if (transaction.reversal_of_payment_id) {
        var originalPayment = state.payments[transaction.reversal_of_payment_id];
        if (!originalPayment || originalPayment.reversal_of_payment_id || originalPayment.invoice_id !== transaction.invoice_id || originalPayment.currency !== transaction.currency || !hasText(transaction.reason)) {
          initialFailure('Persisted Payment reversal relation/reason is invalid.', { path: path, reversal_of_payment_id: transaction.reversal_of_payment_id });
        }
      } else if (transaction.reason !== null) {
        initialFailure('Original Payment cannot contain reversal reason metadata.', { path: path + '.reason' });
      }
    } else {
      if (!hasText(transaction.reason)) initialFailure('Persisted Refund requires a non-empty reason.', { path: path + '.reason' });
      if (transaction.reversal_of_refund_id) {
        var originalRefund = state.refunds[transaction.reversal_of_refund_id];
        if (!originalRefund || originalRefund.reversal_of_refund_id || originalRefund.invoice_id !== transaction.invoice_id || originalRefund.currency !== transaction.currency || originalRefund.payment_id !== transaction.payment_id) {
          initialFailure('Persisted Refund reversal relation is invalid.', { path: path, reversal_of_refund_id: transaction.reversal_of_refund_id });
        }
      }
    }
  }

  function assertOrderedMap(order, map, path) {
    if (!Array.isArray(order) || !isObject(map)) initialFailure('Persisted ordered map is malformed.', { path: path });
    var seen = {};
    order.forEach(function (id) {
      if (seen[id] || !own(map, id)) initialFailure('Persisted ordered-map membership is inconsistent.', { path: path, id: id });
      seen[id] = true;
    });
    Object.keys(map).forEach(function (id) {
      if (!seen[id]) initialFailure('Persisted ordered map omits a member.', { path: path, id: id });
    });
  }

  function initialRelatedEntityExists(state, type, id) {
    if (type === 'CUSTOMER') return own(state.customers, id);
    if (type === 'APPOINTMENT') return own(state.appointments, id);
    if (type === 'REFRACTION') return own(state.refractions, id);
    if (type === 'ORDER') return own(state.orders, id);
    if (type === 'INVOICE') return own(state.invoices, id);
    if (type === 'ORDER_REVISION') return Boolean(findRevision(state, id));
    return false;
  }

  function validateDeepStateInvariants(state) {
    Object.keys(state.customers).forEach(function (customerId) {
      var customer = state.customers[customerId];
      initialEnum(customer.person_or_organisation_type, ['PERSON', 'ORGANISATION'], 'customers.' + customerId + '.person_or_organisation_type');
      if (customer.person_or_organisation_type === 'PERSON' && !hasText(customer.first_name) && !hasText(customer.last_name)) {
        initialFailure('Persisted PERSON Customer requires at least first_name or last_name.', { customer_id: customerId });
      }
      if (customer.person_or_organisation_type === 'ORGANISATION' && !hasText(customer.company_name)) {
        initialFailure('Persisted ORGANISATION Customer requires company_name.', { customer_id: customerId });
      }
      initialTimestamp(customer.created_at, 'customers.' + customerId + '.created_at', false);
      initialTimestamp(customer.updated_at, 'customers.' + customerId + '.updated_at', false);
      if (customer.archived_at) {
        initialTimestamp(customer.archived_at, 'customers.' + customerId + '.archived_at', false);
        if (!hasText(customer.archive_reason)) initialFailure('Archived Customer lacks archive_reason.', { customer_id: customerId });
      } else if (customer.archive_reason) initialFailure('Active Customer contains archive_reason.', { customer_id: customerId });
      [
        ['addresses', 'customer_address_id', 'customerAddress'],
        ['contact_points', 'contact_point_id', 'contactPoint'],
        ['notes', 'customer_note_id', 'customerNote'],
        ['consents', 'customer_consent_id', 'customerConsent']
      ].forEach(function (definition) {
        if (!Array.isArray(customer[definition[0]])) initialFailure('Customer child collection is malformed.', { customer_id: customerId, collection: definition[0] });
        var seen = {};
        customer[definition[0]].forEach(function (child) {
          var childId = child && child[definition[1]];
          if (!childId || seen[childId] || child.customer_id !== customerId) initialFailure('Customer child ownership is inconsistent.', { customer_id: customerId, child_id: childId });
          seen[childId] = true;
          assertReservation(state, childId, definition[2], customerId);
        });
      });
    });

    Object.keys(state.appointments).forEach(function (appointmentId) {
      var appointment = state.appointments[appointmentId];
      initialEnum(appointment.appointment_status, ['REQUESTED', 'CONFIRMED', 'CHECKED_IN', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'NO_SHOW'], 'appointments.' + appointmentId + '.appointment_status');
      initialEnum(appointment.location_type, ['STORE', 'HOME_VISIT', 'OTHER'], 'appointments.' + appointmentId + '.location_type');
      initialTimestamp(appointment.start_at, 'appointments.' + appointmentId + '.start_at', false);
      initialTimestamp(appointment.end_at, 'appointments.' + appointmentId + '.end_at', false);
      initialTimestamp(appointment.created_at, 'appointments.' + appointmentId + '.created_at', false);
      initialTimestamp(appointment.updated_at, 'appointments.' + appointmentId + '.updated_at', false);
      if (!hasText(appointment.timezone) || !hasText(appointment.source) || !hasText(appointment.appointment_service_id)) {
        initialFailure('Persisted Appointment timezone/source/service identity is incomplete.', { appointment_id: appointmentId });
      }
      if (Date.parse(appointment.end_at) <= Date.parse(appointment.start_at)) initialFailure('Appointment slot is invalid.', { appointment_id: appointmentId });
      if (!Number.isSafeInteger(appointment.reschedule_count) || appointment.reschedule_count < 0 || !Array.isArray(appointment.reschedule_history) || appointment.reschedule_count !== appointment.reschedule_history.length) {
        initialFailure('Appointment reschedule history/count is inconsistent.', { appointment_id: appointmentId });
      }
      appointment.reschedule_history.forEach(function (entry, index) {
        var historyPath = 'appointments.' + appointmentId + '.reschedule_history[' + index + ']';
        if (!isObject(entry) || !hasText(entry.previous_timezone) || !hasText(entry.new_timezone) || !hasText(entry.reason) || !isObject(entry.changed_by) || !hasText(entry.changed_by.source)) {
          initialFailure('Appointment reschedule history entry is incomplete.', { appointment_id: appointmentId, index: index });
        }
        initialTimestamp(entry.previous_start_at, historyPath + '.previous_start_at', false);
        initialTimestamp(entry.previous_end_at, historyPath + '.previous_end_at', false);
        initialTimestamp(entry.new_start_at, historyPath + '.new_start_at', false);
        initialTimestamp(entry.new_end_at, historyPath + '.new_end_at', false);
        initialTimestamp(entry.changed_at, historyPath + '.changed_at', false);
        if (Date.parse(entry.previous_end_at) <= Date.parse(entry.previous_start_at) || Date.parse(entry.new_end_at) <= Date.parse(entry.new_start_at)) {
          initialFailure('Appointment reschedule history contains an invalid slot.', { appointment_id: appointmentId, index: index });
        }
        if (index > 0) {
          var prior = appointment.reschedule_history[index - 1];
          if (entry.previous_start_at !== prior.new_start_at || entry.previous_end_at !== prior.new_end_at || entry.previous_timezone !== prior.new_timezone) {
            initialFailure('Appointment reschedule history is not a continuous slot chain.', { appointment_id: appointmentId, index: index });
          }
        }
      });
      if (appointment.reschedule_history.length) {
        var latestReschedule = appointment.reschedule_history[appointment.reschedule_history.length - 1];
        if (appointment.start_at !== latestReschedule.new_start_at || appointment.end_at !== latestReschedule.new_end_at || appointment.timezone !== latestReschedule.new_timezone) {
          initialFailure('Appointment current slot differs from its latest reschedule history.', { appointment_id: appointmentId });
        }
      }
      if (appointment.appointment_status === 'CANCELLED') {
        if (!isObject(appointment.cancellation) || ['REQUESTED', 'CONFIRMED'].indexOf(appointment.cancellation.previous_status) === -1 || !hasText(appointment.cancellation.source)) {
          initialFailure('Cancelled appointment lacks valid cancellation metadata.', { appointment_id: appointmentId });
        }
        initialTimestamp(appointment.cancellation.cancelled_at, 'appointments.' + appointmentId + '.cancellation.cancelled_at', false);
      }
      if (appointment.appointment_status !== 'CANCELLED' && appointment.cancellation) initialFailure('Non-cancelled appointment contains cancellation metadata.', { appointment_id: appointmentId });
      if (appointment.appointment_status === 'NO_SHOW') {
        if (!isObject(appointment.no_show) || !appointment.no_show.recorded_at) initialFailure('NO_SHOW appointment lacks no-show metadata.', { appointment_id: appointmentId });
        initialTimestamp(appointment.no_show.recorded_at, 'appointments.' + appointmentId + '.no_show.recorded_at', false);
      } else if (appointment.no_show) initialFailure('Non-NO_SHOW appointment contains no-show metadata.', { appointment_id: appointmentId });
      if (appointment.appointment_status === 'COMPLETED') {
        if (!isObject(appointment.completion) || !appointment.completion.completed_at) initialFailure('COMPLETED appointment lacks completion metadata.', { appointment_id: appointmentId });
        initialTimestamp(appointment.completion.completed_at, 'appointments.' + appointmentId + '.completion.completed_at', false);
      } else if (appointment.completion) initialFailure('Non-completed appointment contains completion metadata.', { appointment_id: appointmentId });
      if (appointment.location_type === 'HOME_VISIT' && !isObject(appointment.location_snapshot)) initialFailure('Home visit appointment lacks location snapshot.', { appointment_id: appointmentId });
    });

    Object.keys(state.refractions).forEach(function (refractionId) {
      var refraction = state.refractions[refractionId];
      initialTimestamp(refraction.created_at, 'refractions.' + refractionId + '.created_at', false);
      assertOrderedMap(refraction.version_order, refraction.versions, 'refractions.' + refractionId + '.versions');
      refraction.version_order.forEach(function (versionId, index) {
        var version = refraction.versions[versionId];
        if (version.version_number !== index + 1) initialFailure('Refraction version sequence is inconsistent.', { refraction_id: refractionId, version_id: versionId });
        initialTimestamp(version.measured_at, 'refractions.' + refractionId + '.versions.' + versionId + '.measured_at', false);
        initialTimestamp(version.created_at, 'refractions.' + refractionId + '.versions.' + versionId + '.created_at', false);
        if (!hasText(version.measured_by) || !hasText(version.source) || !isObject(version.right_eye_values) || !isObject(version.left_eye_values)) {
          initialFailure('Persisted RefractionVersion measurement provenance/eye values are incomplete.', { refraction_id: refractionId, version_id: versionId });
        }
        ['binocular_values', 'centering_values', 'prism_values'].forEach(function (field) {
          if (version[field] !== null && !isObject(version[field])) initialFailure('Persisted optional RefractionVersion values must be null or objects.', { refraction_id: refractionId, version_id: versionId, field: field });
        });
        if (!Array.isArray(version.validation_acknowledgements)) initialFailure('Persisted RefractionVersion validation acknowledgements must be an array.', { refraction_id: refractionId, version_id: versionId });
      });
    });

    Object.keys(state.orders).forEach(function (orderId) {
      var order = state.orders[orderId];
      initialEnum(order.lifecycle_status, ['DRAFT', 'CONFIRMED', 'CANCELLED', 'CLOSED'], 'orders.' + orderId + '.lifecycle_status');
      initialTimestamp(order.created_at, 'orders.' + orderId + '.created_at', false);
      initialTimestamp(order.updated_at, 'orders.' + orderId + '.updated_at', false);
      initialEnum(order.fulfilment.fulfilment_status, Object.keys(FULFILMENT_TRANSITIONS), 'orders.' + orderId + '.fulfilment.fulfilment_status');
      initialEnum(order.fulfilment.handover_mode, HANDOVER_MODES, 'orders.' + orderId + '.fulfilment.handover_mode');
      integer(order.fulfilment.version, 'orders.' + orderId + '.fulfilment.version', 1);
      initialTimestamp(order.fulfilment.created_at, 'orders.' + orderId + '.fulfilment.created_at', false);
      initialTimestamp(order.fulfilment.updated_at, 'orders.' + orderId + '.fulfilment.updated_at', false);
      if (order.fulfilment.readiness_at) initialTimestamp(order.fulfilment.readiness_at, 'orders.' + orderId + '.fulfilment.readiness_at', false);
      var revisionNumbers = {};
      Object.keys(order.revisions).forEach(function (revisionId) {
        var revision = order.revisions[revisionId];
        initialEnum(revision.revision_status, ['EDITABLE', 'FROZEN'], 'orders.' + orderId + '.revisions.' + revisionId + '.revision_status');
        initialTimestamp(revision.created_at, 'orders.' + orderId + '.revisions.' + revisionId + '.created_at', false);
        if (!isObject(revision.created_by) || !hasText(revision.created_by.source)) initialFailure('OrderRevision actor metadata is incomplete.', { revision_id: revisionId });
        if (!isObject(revision.commercial_snapshot)) initialFailure('OrderRevision commercial_snapshot is missing.', { revision_id: revisionId });
        if (revision.revision_status === 'FROZEN') initialTimestamp(revision.frozen_at, 'orders.' + orderId + '.revisions.' + revisionId + '.frozen_at', false);
        else if (revision.frozen_at !== null) initialFailure('Editable OrderRevision contains frozen_at.', { revision_id: revisionId });
        if (!Number.isSafeInteger(revision.revision_number) || revision.revision_number < 1 || revisionNumbers[revision.revision_number]) initialFailure('Order revision_number is duplicate/invalid.', { order_id: orderId, revision_id: revisionId });
        revisionNumbers[revision.revision_number] = revisionId;
        if (revision.revision_number > 1 && (!revision.predecessor_revision_id || !own(order.revisions, revision.predecessor_revision_id))) initialFailure('Order revision predecessor is missing.', { revision_id: revisionId });
        assertOrderedMap(revision.item_order, revision.items, 'orders.' + orderId + '.revisions.' + revisionId + '.items');
        assertOrderedMap(revision.adjustment_order, revision.adjustments, 'orders.' + orderId + '.revisions.' + revisionId + '.adjustments');
        var itemSum = 0;
        revision.item_order.forEach(function (itemId) {
          var item = revision.items[itemId];
          if (item.order_item_id !== itemId || item.order_revision_id !== revisionId) initialFailure('Order item ownership is inconsistent.', { order_id: orderId, item_id: itemId });
          assertReservation(state, itemId, 'orderItem', revisionId);
          initialEnum(item.item_type, ORDER_ITEM_TYPES, 'orders.' + orderId + '.items.' + itemId + '.item_type');
          if (!hasText(item.description_snapshot) || !hasText(item.unit) || !hasText(item.tax_profile_id)) {
            initialFailure('Persisted OrderItem description/unit/tax profile identity is incomplete.', { order_id: orderId, item_id: itemId });
          }
          if (safeMultiply(integer(item.quantity, 'item.quantity', 1), minorUnits(item.unit_price_minor, 'item.unit_price_minor', false), 'item.line_total') !== minorUnits(item.line_total_minor, 'item.line_total_minor', false)) initialFailure('Order item arithmetic is inconsistent.', { item_id: itemId });
          if (item.currency !== revision.totals.currency) initialFailure('Order item currency differs from revision.', { item_id: itemId });
          itemSum = safeAdd(itemSum, item.line_total_minor, 'initial.order.itemSum');
        });
        var adjustmentSum = 0;
        revision.adjustment_order.forEach(function (adjustmentId) {
          var adjustment = revision.adjustments[adjustmentId];
          if (adjustment.order_price_adjustment_id !== adjustmentId || adjustment.order_revision_id !== revisionId) initialFailure('Order adjustment ownership is inconsistent.', { adjustment_id: adjustmentId });
          assertReservation(state, adjustmentId, 'orderPriceAdjustment', revisionId);
          initialEnum(adjustment.kind, ['PERCENT', 'ABSOLUTE'], 'orders.' + orderId + '.adjustments.' + adjustmentId + '.kind');
          minorUnits(adjustment.basis_amount_minor, 'orders.' + orderId + '.adjustments.' + adjustmentId + '.basis_amount_minor', false);
          minorUnits(adjustment.amount_minor, 'orders.' + orderId + '.adjustments.' + adjustmentId + '.amount_minor', true);
          if (!(Number.isSafeInteger(adjustment.value) || hasText(adjustment.value))) initialFailure('Order adjustment value is invalid.', { adjustment_id: adjustmentId });
          if (adjustment.order_item_id && !own(revision.items, adjustment.order_item_id)) initialFailure('Order adjustment item FK is invalid.', { adjustment_id: adjustmentId });
          adjustmentSum = safeAdd(adjustmentSum, minorUnits(adjustment.amount_minor, 'adjustment.amount_minor', true), 'initial.order.adjustmentSum');
        });
        var totals = validateTotals(revision.totals, 'orders.' + orderId + '.revisions.' + revisionId + '.totals', false);
        if (safeAdd(itemSum, adjustmentSum, 'initial.order.grandTotal') !== totals.grand_total_minor) initialFailure('Order revision totals do not match items/adjustments.', { revision_id: revisionId });
        if (revision.order_refraction_snapshot && revision.order_refraction_snapshot.source_refraction_version_id) {
          var source = findRefractionVersion(state, revision.order_refraction_snapshot.source_refraction_version_id);
          if (!source || source.refraction.customer_id !== order.customer_id) initialFailure('Order refraction source ownership is invalid.', { revision_id: revisionId });
          ['measured_at', 'source', 'right_eye_values', 'left_eye_values', 'binocular_values', 'centering_values', 'prism_values'].forEach(function (field) {
            var snapshotValue = revision.order_refraction_snapshot[field] === undefined ? null : revision.order_refraction_snapshot[field];
            var sourceValue = source.version[field] === undefined ? null : source.version[field];
            if (canonicalStringify(snapshotValue) !== canonicalStringify(sourceValue)) initialFailure('Order refraction snapshot contradicts source version.', { revision_id: revisionId, field: field });
          });
        }
        if (revision.order_refraction_snapshot) {
          var refractionSnapshot = revision.order_refraction_snapshot;
          initialTimestamp(refractionSnapshot.measured_at, 'orders.' + orderId + '.revisions.' + revisionId + '.order_refraction_snapshot.measured_at', false);
          if (!hasText(refractionSnapshot.source) || !isObject(refractionSnapshot.right_eye_values) || !isObject(refractionSnapshot.left_eye_values) ||
              !Number.isSafeInteger(refractionSnapshot.snapshot_schema_version) || refractionSnapshot.snapshot_schema_version < 1 || !hasText(refractionSnapshot.snapshot_hash)) {
            initialFailure('OrderRevision refraction snapshot is incomplete.', { revision_id: revisionId });
          }
        }
      });
      Object.keys(order.revisions).forEach(function (revisionId) {
        var revision = order.revisions[revisionId];
        if (revision.revision_number === 1) {
          if (revision.predecessor_revision_id) initialFailure('First OrderRevision cannot have a predecessor.', { revision_id: revisionId });
        } else {
          var predecessor = order.revisions[revision.predecessor_revision_id];
          if (!predecessor || predecessor.order_revision_id === revisionId || predecessor.revision_number !== revision.revision_number - 1) {
            initialFailure('OrderRevision predecessor must be the immediately preceding revision of the same Order.', { revision_id: revisionId });
          }
        }
      });
      var fulfilmentStatus = order.fulfilment.fulfilment_status;
      if (fulfilmentStatus === 'NOT_ORDERED') {
        if (order.fulfilment.item_progress) {
          Object.keys(order.fulfilment.item_progress).forEach(function (itemId) {
            var progress = order.fulfilment.item_progress[itemId];
            if (progress.ordered || progress.in_production || progress.ready) initialFailure('NOT_ORDERED item progress contains advanced facts.', { order_id: orderId, item_id: itemId });
          });
        }
      } else {
        if (!order.confirmed_revision_id || !own(order.revisions, order.confirmed_revision_id)) initialFailure('Advanced fulfilment lacks confirmed revision.', { order_id: orderId });
        var confirmedRevision = order.revisions[order.confirmed_revision_id];
        var progressMap = order.fulfilment.item_progress;
        if (!isObject(progressMap)) initialFailure('Advanced fulfilment lacks structured item progress.', { order_id: orderId });
        var expectedProgressIds = confirmedRevision.item_order.slice().sort();
        if (canonicalStringify(expectedProgressIds) !== canonicalStringify(Object.keys(progressMap).sort())) initialFailure('Fulfilment item progress membership differs from confirmed revision.', { order_id: orderId });
        var requiredCount = 0;
        var orderedCount = 0;
        var productionCount = 0;
        var readyCount = 0;
        expectedProgressIds.forEach(function (itemId) {
          var progress = progressMap[itemId];
          ['procurement_required', 'ordered', 'in_production', 'ready', 'quality_checked'].forEach(function (field) {
            if (typeof progress[field] !== 'boolean') initialFailure('Fulfilment item progress field is not boolean.', { order_id: orderId, item_id: itemId, field: field });
          });
          var configured = confirmedRevision.items[itemId].configuration_snapshot && confirmedRevision.items[itemId].configuration_snapshot.procurement_required;
          if (typeof configured === 'boolean' && configured !== progress.procurement_required) initialFailure('Fulfilment procurement requirement conflicts with frozen item.', { order_id: orderId, item_id: itemId });
          if (!progress.procurement_required && progress.ordered) initialFailure('Non-procured item is marked ordered.', { order_id: orderId, item_id: itemId });
          if (progress.procurement_required && (progress.in_production || progress.ready) && !progress.ordered) initialFailure('Advanced item lost required ordered fact.', { order_id: orderId, item_id: itemId });
          if (progress.ready && !progress.quality_checked) initialFailure('Ready item lacks quality check.', { order_id: orderId, item_id: itemId });
          if (progress.procurement_required) {
            requiredCount += 1;
            if (progress.ordered) orderedCount += 1;
          }
          if (progress.in_production) productionCount += 1;
          if (progress.ready && progress.quality_checked) readyCount += 1;
        });
        if (fulfilmentStatus === 'PARTIALLY_ORDERED' && !(orderedCount > 0 && orderedCount < requiredCount)) initialFailure('PARTIALLY_ORDERED progress is inconsistent.', { order_id: orderId });
        if (fulfilmentStatus === 'ORDERED' && !(requiredCount > 0 && orderedCount === requiredCount)) initialFailure('ORDERED progress is inconsistent.', { order_id: orderId });
        if (fulfilmentStatus === 'IN_PRODUCTION' && !(orderedCount === requiredCount && productionCount > 0)) initialFailure('IN_PRODUCTION progress is inconsistent.', { order_id: orderId });
        if (fulfilmentStatus === 'PARTIALLY_READY' && !(readyCount > 0 && readyCount < expectedProgressIds.length)) initialFailure('PARTIALLY_READY progress is inconsistent.', { order_id: orderId });
        if ((fulfilmentStatus === 'READY_FOR_HANDOVER' || fulfilmentStatus === 'HANDED_OVER') && readyCount !== expectedProgressIds.length) initialFailure('Ready/handover progress is incomplete.', { order_id: orderId });
      }
      if (order.lifecycle_status === 'DRAFT') {
        if (order.confirmed_revision_id !== null || order.revisions[order.active_revision_id].revision_status !== 'EDITABLE' || order.fulfilment.fulfilment_status !== 'NOT_ORDERED') {
          initialFailure('Draft order invariants are inconsistent.', { order_id: orderId });
        }
      }
      if (order.lifecycle_status === 'CONFIRMED' || order.lifecycle_status === 'CLOSED') {
        if (order.active_revision_id !== order.confirmed_revision_id || !order.confirmed_revision_id || order.revisions[order.confirmed_revision_id].revision_status !== 'FROZEN') initialFailure('Confirmed/closed order revision invariants are inconsistent.', { order_id: orderId });
      }
      if (order.lifecycle_status === 'CLOSED') {
        if (order.fulfilment.fulfilment_status !== 'HANDED_OVER' || !order.closed_at) initialFailure('Closed order lacks handover/closure fact.', { order_id: orderId });
        initialTimestamp(order.closed_at, 'orders.' + orderId + '.closed_at', false);
      } else if (order.closed_at !== null) initialFailure('Non-closed Order contains closed_at.', { order_id: orderId });
      if (order.fulfilment.fulfilment_status === 'HANDED_OVER') {
        var persistedHandover = order.fulfilment.handover;
        if (!order.fulfilment.handed_over_at || !isObject(persistedHandover)) initialFailure('HANDED_OVER fulfilment lacks evidence.', { order_id: orderId });
        initialTimestamp(order.fulfilment.readiness_at, 'orders.' + orderId + '.fulfilment.readiness_at', false);
        initialTimestamp(order.fulfilment.handed_over_at, 'orders.' + orderId + '.fulfilment.handed_over_at', false);
        initialTimestamp(persistedHandover.handed_over_at, 'orders.' + orderId + '.fulfilment.handover.handed_over_at', false);
        initialNonEmptyObject(persistedHandover.recipient_snapshot, 'orders.' + orderId + '.fulfilment.handover.recipient_snapshot');
        initialEnum(persistedHandover.handover_mode, HANDOVER_MODES, 'orders.' + orderId + '.fulfilment.handover.handover_mode');
        if (persistedHandover.handed_over_at !== order.fulfilment.handed_over_at || persistedHandover.handover_mode !== order.fulfilment.handover_mode || Date.parse(order.fulfilment.handed_over_at) < Date.parse(order.fulfilment.readiness_at)) {
          initialFailure('HANDED_OVER timestamps/mode are internally inconsistent.', { order_id: orderId });
        }
        if (persistedHandover.handover_mode === 'SHIPMENT') {
          initialNonEmptyObject(persistedHandover.delivery_evidence, 'orders.' + orderId + '.fulfilment.handover.delivery_evidence');
        } else if (persistedHandover.delivery_evidence !== null && !isObject(persistedHandover.delivery_evidence)) {
          initialFailure('Persisted handover delivery_evidence must be null or an object.', { order_id: orderId });
        }
      }
      if (order.lifecycle_status === 'CANCELLED') {
        var cancellation = order.cancellation_metadata;
        if (!isObject(cancellation) || !cancellation.cancelled_at || !isObject(cancellation.actor) || !hasText(cancellation.actor.source) || ['DRAFT', 'CONFIRMED'].indexOf(cancellation.previous_status) === -1) {
          initialFailure('Cancelled Order lacks complete cancellation metadata.', { order_id: orderId });
        }
        initialTimestamp(cancellation.cancelled_at, 'orders.' + orderId + '.cancellation_metadata.cancelled_at', false);
      } else if (order.cancellation_metadata) initialFailure('Non-cancelled Order contains cancellation metadata.', { order_id: orderId });
    });

    var documentRevisionTuples = {};
    Object.keys(state.documents).forEach(function (documentId) {
      var document = state.documents[documentId];
      initialEnum(document.document_type, ['ORDER_CONFIRMATION', 'INVOICE', 'INVOICE_CORRECTION', 'COST_ESTIMATE', 'APPOINTMENT_CONFIRMATION', 'PRESCRIPTION', 'CANCELLATION', 'OTHER'], 'documents.' + documentId + '.document_type');
      initialEnum(document.content_status, ['DRAFT', 'FINAL'], 'documents.' + documentId + '.content_status');
      initialTimestamp(document.created_at, 'documents.' + documentId + '.created_at', false);
      if (document.content_status === 'DRAFT' && (document.storage_reference !== null || document.content_hash !== null || document.mime_type !== null || document.finalized_at !== null)) {
        initialFailure('Draft Document contains final artifact fields.', { document_id: documentId });
      }
      if (document.content_status === 'FINAL' && (!document.storage_reference || !document.content_hash || !document.mime_type || !document.finalized_at)) {
        initialFailure('Final Document artifact metadata is incomplete.', { document_id: documentId });
      }
      if (document.content_status === 'FINAL') initialTimestamp(document.finalized_at, 'documents.' + documentId + '.finalized_at', false);
      initialEnum(document.delivery_status, ['NOT_SENT', 'QUEUED', 'SENT', 'DELIVERY_FAILED'], 'documents.' + documentId + '.delivery_status');
      initialEnum(document.related_entity_type, ['CUSTOMER', 'APPOINTMENT', 'REFRACTION', 'ORDER', 'ORDER_REVISION', 'INVOICE'], 'documents.' + documentId + '.related_entity_type');
      integer(document.document_revision, 'documents.' + documentId + '.document_revision', 1);
      var revisionTuple = canonicalStringify([document.document_type, document.related_entity_type, document.related_entity_id, document.document_revision]);
      if (documentRevisionTuples[revisionTuple]) initialFailure('Document revision tuple is duplicated.', { document_id: documentId, existing_document_id: documentRevisionTuples[revisionTuple] });
      documentRevisionTuples[revisionTuple] = documentId;
      var expectedPreviousDocument = null;
      Object.keys(state.documents).some(function (candidateId) {
        var candidate = state.documents[candidateId];
        if (candidate.document_type === document.document_type && candidate.related_entity_type === document.related_entity_type &&
            candidate.related_entity_id === document.related_entity_id && candidate.document_revision === document.document_revision - 1) {
          expectedPreviousDocument = candidate;
          return true;
        }
        return false;
      });
      if (document.document_revision === 1) {
        if (document.supersedes_document_id) initialFailure('First Document revision cannot supersede another Document.', { document_id: documentId });
      } else if (!expectedPreviousDocument || document.supersedes_document_id !== expectedPreviousDocument.document_id) {
        initialFailure('Document revisions require a gapless predecessor/supersession chain in the same scope.', { document_id: documentId, expected_predecessor_id: expectedPreviousDocument && expectedPreviousDocument.document_id });
      }
      if (!initialRelatedEntityExists(state, document.related_entity_type, document.related_entity_id)) initialFailure('Document related entity FK is missing.', { document_id: documentId });
      if (document.document_type === 'ORDER_CONFIRMATION' && document.related_entity_type !== 'ORDER') initialFailure('ORDER_CONFIRMATION must relate to an Order.', { document_id: documentId });
      if (document.document_type === 'COST_ESTIMATE' && document.related_entity_type !== 'ORDER') initialFailure('COST_ESTIMATE must relate to an Order.', { document_id: documentId });
      if (document.document_type === 'APPOINTMENT_CONFIRMATION' && document.related_entity_type !== 'APPOINTMENT') initialFailure('APPOINTMENT_CONFIRMATION must relate to an Appointment.', { document_id: documentId });
      if (document.document_type === 'PRESCRIPTION' && document.related_entity_type !== 'REFRACTION') initialFailure('PRESCRIPTION must relate to a Refraction.', { document_id: documentId });
      if (document.document_type === 'CANCELLATION' && ['ORDER', 'APPOINTMENT'].indexOf(document.related_entity_type) === -1) initialFailure('CANCELLATION document relation is invalid.', { document_id: documentId });
      if (document.source_revision_id) {
        var source = findRevision(state, document.source_revision_id);
        if (!source) initialFailure('Document source revision FK is missing.', { document_id: documentId });
        if (document.related_entity_type === 'ORDER' && source.order.order_id !== document.related_entity_id) initialFailure('Document revision belongs to another order.', { document_id: documentId });
        if (document.document_type === 'ORDER_CONFIRMATION' && source.revision.revision_status !== 'FROZEN') initialFailure('Order Confirmation source is not frozen.', { document_id: documentId });
      } else if (document.document_type === 'ORDER_CONFIRMATION' || document.document_type === 'COST_ESTIMATE') initialFailure('Order document source revision is missing.', { document_id: documentId });
      if (document.supersedes_document_id) {
        var previous = state.documents[document.supersedes_document_id];
        if (!previous || previous.content_status !== 'FINAL') initialFailure('Document supersession predecessor is invalid.', { document_id: documentId });
        if (previous.document_type !== document.document_type || previous.related_entity_type !== document.related_entity_type || previous.related_entity_id !== document.related_entity_id || previous.document_revision >= document.document_revision) {
          initialFailure('Document supersession changes type/relation or fails revision monotonicity.', { document_id: documentId });
        }
        if (document.content_status === 'FINAL' && previous.superseded_by_document_id !== documentId) initialFailure('Final document supersession is not reciprocal.', { document_id: documentId });
      }
      if (document.superseded_by_document_id) {
        var successor = state.documents[document.superseded_by_document_id];
        if (!successor || successor.content_status !== 'FINAL' || successor.supersedes_document_id !== documentId) initialFailure('Document successor relation is not reciprocal.', { document_id: documentId });
      }
      if (document.document_type === 'INVOICE' || document.document_type === 'INVOICE_CORRECTION') {
        var protectedInvoice = state.invoices[document.related_entity_id];
        var expectedType = protectedInvoice && protectedInvoice.correction_of_invoice_id ? 'INVOICE_CORRECTION' : 'INVOICE';
        if (!protectedInvoice || document.related_entity_type !== 'INVOICE' || document.content_status !== 'FINAL' ||
            ['FINALIZED', 'CORRECTED'].indexOf(protectedInvoice.invoice_status) === -1 || protectedInvoice.final_document_id !== documentId || document.document_type !== expectedType) {
          initialFailure('Protected final Invoice document invariant is invalid.', { document_id: documentId });
        }
      }
    });

    Object.keys(state.invoices).forEach(function (invoiceId) {
      var invoice = state.invoices[invoiceId];
      initialEnum(invoice.invoice_status, ['DRAFT', 'FINALIZED', 'CANCELLED', 'CORRECTED'], 'invoices.' + invoiceId + '.invoice_status');
      if (invoice.invoice_status === 'CANCELLED') {
        initialFailure('CANCELLED Invoice restore is blocked until an explicit versioned cancellation profile/command stores the required facts and document.', { invoice_id: invoiceId });
      }
      assertOrderedMap(invoice.line_order, invoice.lines, 'invoices.' + invoiceId + '.lines');
      var net = 0;
      var tax = 0;
      var gross = 0;
      invoice.line_order.forEach(function (lineId) {
        var line = invoice.lines[lineId];
        if (line.invoice_line_id !== lineId || line.invoice_id !== invoiceId) initialFailure('InvoiceLine ownership is inconsistent.', { invoice_id: invoiceId, line_id: lineId });
        assertReservation(state, lineId, 'invoiceLine', invoiceId);
        if (!hasText(line.line_number) || !hasText(line.description_snapshot) || !hasText(line.unit)) {
          initialFailure('Persisted InvoiceLine number/description/unit is incomplete.', { invoice_id: invoiceId, line_id: lineId });
        }
        if (line.currency !== invoice.currency) initialFailure('InvoiceLine currency differs from Invoice.', { line_id: lineId });
        if (safeMultiply(integer(line.quantity, 'line.quantity', 1), minorUnits(line.unit_net_minor, 'line.unit_net_minor', false), 'line.net_total') !== line.net_total_minor) initialFailure('InvoiceLine quantity arithmetic is inconsistent.', { line_id: lineId });
        if (safeAdd(line.net_total_minor, line.tax_total_minor, 'line.gross_total') !== line.gross_total_minor) initialFailure('InvoiceLine gross arithmetic is inconsistent.', { line_id: lineId });
        if (line.source_order_id) {
          var sourceOrder = state.orders[line.source_order_id];
          if (!sourceOrder || sourceOrder.customer_id !== invoice.customer_id) initialFailure('InvoiceLine source Order ownership is invalid.', { line_id: lineId });
          if (line.source_order_revision_id && (!own(sourceOrder.revisions, line.source_order_revision_id) || (line.source_order_item_id && !own(sourceOrder.revisions[line.source_order_revision_id].items, line.source_order_item_id)))) initialFailure('InvoiceLine source revision/item chain is invalid.', { line_id: lineId });
        } else if (line.source_order_revision_id || line.source_order_item_id) initialFailure('InvoiceLine has incomplete source chain.', { line_id: lineId });
        net = safeAdd(net, line.net_total_minor, 'initial.invoice.net');
        tax = safeAdd(tax, line.tax_total_minor, 'initial.invoice.tax');
        gross = safeAdd(gross, line.gross_total_minor, 'initial.invoice.gross');
      });
      if (net !== invoice.subtotal_minor || tax !== invoice.tax_total_minor || gross !== invoice.grand_total_minor) initialFailure('Invoice totals differ from lines.', { invoice_id: invoiceId });
      if (!hasText(invoice.service_period_or_date)) initialFailure('Invoice lacks service_period_or_date.', { invoice_id: invoiceId });
      initialInvoiceTaxValidation(invoice, 'invoices.' + invoiceId);
      if (invoice.final_document_id) {
        var finalDocument = state.documents[invoice.final_document_id];
        var expectedDocumentType = invoice.correction_of_invoice_id ? 'INVOICE_CORRECTION' : 'INVOICE';
        if (!finalDocument || finalDocument.related_entity_type !== 'INVOICE' || finalDocument.related_entity_id !== invoiceId || finalDocument.content_status !== 'FINAL' || finalDocument.document_type !== expectedDocumentType) initialFailure('Invoice final document relation is invalid.', { invoice_id: invoiceId });
      }
      if (invoice.invoice_status === 'DRAFT' && (invoice.finalized_at || invoice.final_document_id)) initialFailure('Draft Invoice contains finalization facts.', { invoice_id: invoiceId });
      if ((invoice.invoice_status === 'FINALIZED' || invoice.invoice_status === 'CORRECTED') && (!invoice.invoice_number || !invoice.finalized_at || !invoice.final_document_id)) {
        initialFailure('Finalized/corrected Invoice lacks immutable final fields.', { invoice_id: invoiceId });
      }
      if (invoice.invoice_status === 'FINALIZED' || invoice.invoice_status === 'CORRECTED') {
        initialIsoDate(invoice.issue_date, 'invoices.' + invoiceId + '.issue_date');
        initialTimestamp(invoice.finalized_at, 'invoices.' + invoiceId + '.finalized_at', false);
        if (!invoice.issue_date || !invoice.numbering_profile_id || !isObject(invoice.issuer_snapshot) || Object.keys(invoice.issuer_snapshot).length === 0 ||
            !isObject(invoice.billing_party_snapshot) || Object.keys(invoice.billing_party_snapshot).length === 0 ||
            !isObject(invoice.tax_summary) || Object.keys(invoice.tax_summary).length === 0) {
          initialFailure('Finalized/corrected Invoice lacks required immutable billing snapshots/profile/date.', { invoice_id: invoiceId });
        }
      }
      initialTimestamp(invoice.created_at, 'invoices.' + invoiceId + '.created_at', false);
      initialTimestamp(invoice.updated_at, 'invoices.' + invoiceId + '.updated_at', false);
      if (invoice.correction_of_invoice_id) {
        var correctionRelation = state.correctionRelations[invoice.correction_relation_id];
        if (!correctionRelation || correctionRelation.correction_invoice_id !== invoiceId || correctionRelation.original_invoice_id !== invoice.correction_of_invoice_id) {
          initialFailure('Correction Invoice relation is missing or non-reciprocal.', { invoice_id: invoiceId });
        }
        if (invoice.invoice_status === 'DRAFT' && correctionRelation.status !== 'DRAFT') initialFailure('Correction draft status differs from relation.', { invoice_id: invoiceId });
        if (invoice.invoice_status === 'FINALIZED' && correctionRelation.status !== 'FINALIZED') initialFailure('Finalized correction status differs from relation.', { invoice_id: invoiceId });
        if (invoice.invoice_status !== 'DRAFT' && invoice.invoice_status !== 'FINALIZED') initialFailure('Correction Invoice has an invalid lifecycle state.', { invoice_id: invoiceId });
      } else if (invoice.correction_relation_id) initialFailure('Non-correction Invoice contains correction relation ID.', { invoice_id: invoiceId });
      if (invoice.invoice_status === 'CORRECTED') {
        var finalizedRelations = Object.keys(state.correctionRelations).filter(function (relationId) {
          var relation = state.correctionRelations[relationId];
          return relation.original_invoice_id === invoiceId && relation.status === 'FINALIZED';
        });
        if (invoice.correction_of_invoice_id || finalizedRelations.length !== 1) initialFailure('CORRECTED original Invoice lacks exactly one finalized correction relation.', { invoice_id: invoiceId, relation_count: finalizedRelations.length });
      }
    });

    Object.keys(state.paymentLedgers).forEach(function (invoiceId) {
      var ledger = state.paymentLedgers[invoiceId];
      var invoice = state.invoices[invoiceId];
      if (!invoice || ledger.currency !== invoice.currency || ledger.invoice_total_minor !== invoice.grand_total_minor) initialFailure('PaymentLedger Invoice relation/currency/total is invalid.', { invoice_id: invoiceId });
      var transactionCount = 0;
      Object.keys(state.payments).forEach(function (id) { if (state.payments[id].invoice_id === invoiceId) transactionCount += 1; });
      Object.keys(state.refunds).forEach(function (id) { if (state.refunds[id].invoice_id === invoiceId) transactionCount += 1; });
      if (ledger.version !== transactionCount) initialFailure('PaymentLedger version does not match append-only transaction count.', { invoice_id: invoiceId });
      if (invoice.grand_total_minor > 0) {
        var projection = derivePaymentProjection(invoice, state.payments, state.refunds);
        ['currency', 'invoice_total_minor', 'paid_minor', 'refunded_minor', 'settled_minor', 'outstanding_minor', 'payment_status'].forEach(function (field) {
          if (ledger[field] !== projection[field]) initialFailure('PaymentLedger cached projection is inconsistent.', { invoice_id: invoiceId, field: field });
        });
      } else {
        if (transactionCount !== 0) initialFailure('Zero-total invoice cannot contain ledger transactions without O-11 policy.', { invoice_id: invoiceId });
        if (ledger.paid_minor !== 0 || ledger.refunded_minor !== 0 || ledger.settled_minor !== 0 || ledger.outstanding_minor !== 0 || ledger.payment_status !== 'POLICY_REQUIRED') {
          initialFailure('Zero-total invoice ledger must remain visibly policy-blocked.', { invoice_id: invoiceId });
        }
      }
    });

    Object.keys(state.correctionRelations).forEach(function (relationId) {
      var relation = state.correctionRelations[relationId];
      assertReservation(state, relationId, 'invoiceCorrectionRelation', relationId);
      var original = state.invoices[relation.original_invoice_id];
      var correction = state.invoices[relation.correction_invoice_id];
      if (!original || !correction || correction.correction_of_invoice_id !== original.invoice_id || correction.correction_relation_id !== relationId) initialFailure('InvoiceCorrectionRelation ownership is invalid.', { relation_id: relationId });
      initialEnum(relation.status, ['DRAFT', 'FINALIZED'], 'correctionRelations.' + relationId + '.status');
      if (relation.status === 'DRAFT' && (original.invoice_status !== 'FINALIZED' || correction.invoice_status !== 'DRAFT')) initialFailure('Draft correction relation states are inconsistent.', { relation_id: relationId });
      if (relation.status === 'FINALIZED' && (original.invoice_status !== 'CORRECTED' || correction.invoice_status !== 'FINALIZED')) initialFailure('Finalized correction relation states are inconsistent.', { relation_id: relationId });
    });

    Object.keys(state.auditEvents).forEach(function (eventId) {
      var auditEvent = state.auditEvents[eventId];
      assertReservation(state, eventId, 'auditEvent', auditEvent.idempotency_key);
      initialTimestamp(auditEvent.occurred_at, 'auditEvents.' + eventId + '.occurred_at', false);
      if (!hasText(auditEvent.entity_type) || !hasText(auditEvent.entity_id) || !hasText(auditEvent.action) ||
          !hasText(auditEvent.correlation_id) || !hasText(auditEvent.idempotency_key) ||
          !isObject(auditEvent.actor) || !hasText(auditEvent.actor.source)) {
        initialFailure('Persisted AuditEvent identity/action/actor provenance is incomplete.', { event_id: eventId });
      }
      if (auditEvent.actor_source !== auditEvent.actor.source || auditEvent.actor_id !== auditEvent.actor.id) {
        initialFailure('Persisted AuditEvent actor projections are inconsistent.', { event_id: eventId });
      }
      if (auditEvent.version !== 1) initialFailure('Append-only AuditEvent version must remain 1.', { event_id: eventId, version: auditEvent.version });
      if (!own(state.idempotency, auditEvent.idempotency_key)) initialFailure('Persisted AuditEvent lacks its idempotent command owner.', { event_id: eventId, idempotency_key: auditEvent.idempotency_key });
    });
  }

  function reserveTechnicalId(state, idValue, kind, ownerId, allowExisting) {
    var id = safeIdentifier(idValue, kind + '_id');
    var reservation = state.reservedTechnicalIds[id];
    if (reservation) {
      if (allowExisting && reservation.kind === kind && reservation.owner_id === ownerId) return id;
      fail('TECHNICAL_ID_RESERVED', 'Technical ID has already been reserved and cannot be reused.', {
        id: id,
        requestedKind: kind,
        reservation: deepClone(reservation)
      });
    }
    state.reservedTechnicalIds[id] = { kind: kind, owner_id: ownerId };
    return id;
  }

  function reserveBusinessNumber(state, type, rawNumber, entityId, allowSameEntity) {
    if (rawNumber === undefined || rawNumber === null || String(rawNumber).trim() === '') return null;
    var displayNumber = requiredText(rawNumber, type + '_number');
    var normalized = normalizeBusinessNumber(displayNumber, type + '_number');
    var existing = state.reservedBusinessNumbers[type][normalized];
    if (existing && !(allowSameEntity && existing.entity_id === entityId)) {
      fail('BUSINESS_NUMBER_RESERVED', 'Business number has already been reserved and cannot be reused.', {
        type: type,
        number: displayNumber,
        normalized: normalized,
        existingEntityId: existing.entity_id
      });
    }
    if (!existing) {
      state.reservedBusinessNumbers[type][normalized] = {
        entity_id: entityId,
        display_number: displayNumber
      };
    }
    return displayNumber;
  }

  function requireEntity(state, mapName, idValue, path) {
    var id = safeIdentifier(idValue, path || mapName + '_id');
    if (!own(state[mapName], id)) {
      fail('ENTITY_NOT_FOUND', 'Referenced entity does not exist.', { kind: mapName, id: id, path: path || null });
    }
    return state[mapName][id];
  }

  function requireForeignEntity(state, mapName, idValue, path) {
    var id = safeIdentifier(idValue, path || mapName + '_id');
    if (!own(state[mapName], id)) {
      fail('FOREIGN_KEY_NOT_FOUND', 'Foreign-key target does not exist.', { kind: mapName, id: id, path: path || null });
    }
    return state[mapName][id];
  }

  function requireAbsent(state, mapName, id, kind) {
    if (own(state[mapName], id)) {
      fail('ENTITY_ALREADY_EXISTS', 'Entity already exists.', { kind: kind || mapName, id: id });
    }
  }

  function checkExpectedVersion(actual, command, aggregateKind, aggregateId) {
    if (command.expectedVersion !== actual) {
      fail('CONCURRENT_MODIFICATION', 'Aggregate version does not match expectedVersion.', {
        aggregateKind: aggregateKind,
        aggregateId: aggregateId,
        expected: command.expectedVersion,
        actual: actual,
        expectedVersion: command.expectedVersion,
        actualVersion: actual
      });
    }
  }

  function checkCreateVersion(command, aggregateKind, aggregateId) {
    checkExpectedVersion(0, command, aggregateKind, aggregateId);
  }

  function normalizeCommand(input) {
    assertJsonValue(input, 'command');
    if (!isObject(input)) fail('INVALID_COMMAND', 'Command must be a plain object.');
    ['type', 'commandId', 'correlationId', 'actor', 'expectedVersion', 'occurredAt', 'payload'].forEach(function (field) {
      if (!own(input, field) || input[field] === undefined || input[field] === null || ((field === 'type' || field === 'commandId' || field === 'correlationId' || field === 'occurredAt') && !hasText(input[field]))) {
        fail('MISSING_COMMAND_FIELD', 'Required command-envelope field is missing.', { field: field });
      }
    });
    var type = requiredText(input.type, 'command.type').toUpperCase();
    var commandId = safeIdentifier(input.commandId, 'command.commandId');
    var correlationId = safeIdentifier(input.correlationId, 'command.correlationId');
    var actorInput = requiredObject(input.actor, 'command.actor');
    var actor = {
      id: optionalText(actorInput.id),
      source: requiredText(actorInput.source, 'command.actor.source')
    };
    if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 0) {
      fail('INVALID_COMMAND', 'expectedVersion must be a non-negative integer.', { value: input.expectedVersion });
    }
    var occurredAt = timestamp(input.occurredAt, 'command.occurredAt');
    var payload = deepClone(requiredObject(input.payload, 'command.payload'));
    return {
      type: type,
      commandId: commandId,
      correlationId: correlationId,
      actor: actor,
      expectedVersion: input.expectedVersion,
      occurredAt: occurredAt,
      payload: payload
    };
  }

  function commandFingerprint(command) {
    return canonicalStringify({
      type: command.type,
      correlationId: command.correlationId,
      actor: command.actor,
      expectedVersion: command.expectedVersion,
      occurredAt: command.occurredAt,
      payload: command.payload
    });
  }

  function appendAuditEvents(state, command, specifications) {
    var ids = [];
    specifications.forEach(function (specification, index) {
      var eventId = 'audit/' + command.commandId + '/' + String(index + 1);
      reserveTechnicalId(state, eventId, 'auditEvent', command.commandId, false);
      var event = {
        event_id: eventId,
        occurred_at: command.occurredAt,
        entity_type: requiredText(specification.entity_type, 'audit.entity_type'),
        entity_id: safeIdentifier(specification.entity_id, 'audit.entity_id'),
        action: requiredText(specification.action, 'audit.action'),
        previous_state_or_digest: specification.previous === undefined ? null : deepClone(specification.previous),
        new_state_or_digest: specification.next === undefined ? null : deepClone(specification.next),
        changed_fields: specification.changed_fields ? deepClone(specification.changed_fields) : null,
        actor_id: command.actor.id,
        actor_source: command.actor.source,
        actor: deepClone(command.actor),
        correlation_id: command.correlationId,
        idempotency_key: command.commandId,
        reason: optionalText(specification.reason),
        metadata: specification.metadata ? deepClone(specification.metadata) : null,
        version: 1
      };
      state.auditEvents[eventId] = event;
      ids.push(eventId);
    });
    return ids;
  }

  function event(entityType, entityId, action, previous, next, reason, metadata, changedFields) {
    return {
      entity_type: entityType,
      entity_id: entityId,
      action: action,
      previous: previous,
      next: next,
      reason: reason || null,
      metadata: metadata || null,
      changed_fields: changedFields || null
    };
  }

  function changedFieldNames(changes) {
    return Object.keys(changes).sort();
  }

  function validateTotals(input, path, allowNegative) {
    var totals = requiredObject(input, path);
    var normalized = {
      currency: currency(totals.currency, path + '.currency'),
      subtotal_minor: minorUnits(totals.subtotal_minor, path + '.subtotal_minor', allowNegative),
      tax_total_minor: minorUnits(totals.tax_total_minor, path + '.tax_total_minor', allowNegative),
      grand_total_minor: minorUnits(totals.grand_total_minor, path + '.grand_total_minor', allowNegative)
    };
    if (safeAdd(normalized.subtotal_minor, normalized.tax_total_minor, path) !== normalized.grand_total_minor) {
      fail('VALIDATION_ERROR', 'subtotal_minor + tax_total_minor must equal grand_total_minor.', {
        path: path,
        totals: normalized
      });
    }
    return normalized;
  }

  function findRevision(state, revisionId) {
    var found = null;
    Object.keys(state.orders).some(function (orderId) {
      var order = state.orders[orderId];
      if (own(order.revisions, revisionId)) {
        found = { order: order, revision: order.revisions[revisionId] };
        return true;
      }
      return false;
    });
    return found;
  }

  function findOrderItem(state, itemId) {
    var found = null;
    Object.keys(state.orders).some(function (orderId) {
      var order = state.orders[orderId];
      return Object.keys(order.revisions).some(function (revisionId) {
        var revision = order.revisions[revisionId];
        if (revision.items && own(revision.items, itemId)) {
          found = { order: order, revision: revision, item: revision.items[itemId] };
          return true;
        }
        return false;
      });
    });
    return found;
  }

  function validateRelatedEntity(state, typeValue, idValue) {
    var type = enumValue(typeValue, ['CUSTOMER', 'APPOINTMENT', 'REFRACTION', 'ORDER', 'ORDER_REVISION', 'INVOICE'], 'related_entity_type');
    var id = safeIdentifier(idValue, 'related_entity_id');
    if (type === 'CUSTOMER') requireForeignEntity(state, 'customers', id, 'related_entity_id');
    else if (type === 'APPOINTMENT') requireForeignEntity(state, 'appointments', id, 'related_entity_id');
    else if (type === 'REFRACTION') requireForeignEntity(state, 'refractions', id, 'related_entity_id');
    else if (type === 'ORDER') requireForeignEntity(state, 'orders', id, 'related_entity_id');
    else if (type === 'INVOICE') requireForeignEntity(state, 'invoices', id, 'related_entity_id');
    else if (!findRevision(state, id)) fail('FOREIGN_KEY_NOT_FOUND', 'OrderRevision relation does not exist.', { id: id });
    return { type: type, id: id };
  }

  function derivePaymentProjection(invoice, payments, refunds) {
    if (!invoice || !hasText(invoice.invoice_id)) fail('PAYMENT_DATA_INCONSISTENCY', 'Invoice is required for payment projection.');
    var invoiceCurrency = currency(invoice.currency, 'invoice.currency');
    var invoiceTotal = minorUnits(invoice.grand_total_minor, 'invoice.grand_total_minor', false);
    if (invoiceTotal === 0) {
      fail('ZERO_TOTAL_POLICY_REQUIRED', 'Zero-total payment projection is blocked until policy O-11 is configured.', { invoice_id: invoice.invoice_id });
    }
    payments = payments || {};
    refunds = refunds || {};
    var paid = 0;
    var refunded = 0;
    var reversedPayments = {};
    Object.keys(payments).forEach(function (id) {
      var payment = payments[id];
      if (payment.invoice_id !== invoice.invoice_id) return;
      if (currency(payment.currency, 'payments.' + id + '.currency') !== invoiceCurrency) {
        fail('PAYMENT_DATA_INCONSISTENCY', 'Payment currency differs from invoice currency.', { payment_id: id });
      }
      var paymentAmount = minorUnits(payment.amount_minor, 'payments.' + id + '.amount_minor', false);
      if (paymentAmount <= 0) fail('PAYMENT_DATA_INCONSISTENCY', 'Payment ledger contains non-positive amount.', { payment_id: id });
      if (payment.reversal_of_payment_id) {
        var originalPayment = payments[payment.reversal_of_payment_id];
        if (!originalPayment || originalPayment.reversal_of_payment_id || originalPayment.invoice_id !== invoice.invoice_id || originalPayment.currency !== payment.currency) {
          fail('PAYMENT_DATA_INCONSISTENCY', 'Payment reversal ownership/currency is invalid.', { payment_id: id, reversal_of_payment_id: payment.reversal_of_payment_id });
        }
        reversedPayments[payment.reversal_of_payment_id] = safeAdd(reversedPayments[payment.reversal_of_payment_id] || 0, paymentAmount, 'paymentProjection.reversedPayments');
        if (reversedPayments[payment.reversal_of_payment_id] > originalPayment.amount_minor) {
          fail('PAYMENT_DATA_INCONSISTENCY', 'Payment reversal exceeds original amount.', { payment_id: id });
        }
      }
      paid = safeAdd(paid, payment.reversal_of_payment_id ? -paymentAmount : paymentAmount, 'paymentProjection.paid_minor');
    });
    var reversedRefunds = {};
    var assignedRefundsByPayment = {};
    Object.keys(refunds).forEach(function (id) {
      var refund = refunds[id];
      if (refund.invoice_id !== invoice.invoice_id) return;
      if (currency(refund.currency, 'refunds.' + id + '.currency') !== invoiceCurrency) {
        fail('PAYMENT_DATA_INCONSISTENCY', 'Refund currency differs from invoice currency.', { refund_id: id });
      }
      var refundAmount = minorUnits(refund.amount_minor, 'refunds.' + id + '.amount_minor', false);
      if (refundAmount <= 0) fail('PAYMENT_DATA_INCONSISTENCY', 'Refund ledger contains non-positive amount.', { refund_id: id });
      if (refund.payment_id) {
        var linkedPayment = payments[refund.payment_id];
        if (!linkedPayment || linkedPayment.reversal_of_payment_id || linkedPayment.invoice_id !== invoice.invoice_id) {
          fail('PAYMENT_DATA_INCONSISTENCY', 'Refund payment ownership is invalid.', { refund_id: id, payment_id: refund.payment_id });
        }
      }
      if (refund.reversal_of_refund_id) {
        var originalRefund = refunds[refund.reversal_of_refund_id];
        if (!originalRefund || originalRefund.reversal_of_refund_id || originalRefund.invoice_id !== invoice.invoice_id || originalRefund.currency !== refund.currency) {
          fail('PAYMENT_DATA_INCONSISTENCY', 'Refund reversal ownership/currency is invalid.', { refund_id: id, reversal_of_refund_id: refund.reversal_of_refund_id });
        }
        reversedRefunds[refund.reversal_of_refund_id] = safeAdd(reversedRefunds[refund.reversal_of_refund_id] || 0, refundAmount, 'paymentProjection.reversedRefunds');
        if (reversedRefunds[refund.reversal_of_refund_id] > originalRefund.amount_minor) {
          fail('PAYMENT_DATA_INCONSISTENCY', 'Refund reversal exceeds original amount.', { refund_id: id });
        }
      }
      var assignedPaymentId = refund.reversal_of_refund_id ? refunds[refund.reversal_of_refund_id].payment_id : refund.payment_id;
      if (refund.reversal_of_refund_id && refund.payment_id !== assignedPaymentId) {
        fail('PAYMENT_DATA_INCONSISTENCY', 'Refund reversal must preserve original payment allocation.', { refund_id: id });
      }
      if (assignedPaymentId) {
        assignedRefundsByPayment[assignedPaymentId] = safeAdd(
          assignedRefundsByPayment[assignedPaymentId] || 0,
          refund.reversal_of_refund_id ? -refundAmount : refundAmount,
          'paymentProjection.assignedRefunds'
        );
      }
      refunded = safeAdd(refunded, refund.reversal_of_refund_id ? -refundAmount : refundAmount, 'paymentProjection.refunded_minor');
    });
    Object.keys(assignedRefundsByPayment).forEach(function (paymentId) {
      var original = payments[paymentId];
      var netPayment = safeAdd(original.amount_minor, -(reversedPayments[paymentId] || 0), 'paymentProjection.netPayment');
      if (assignedRefundsByPayment[paymentId] < 0 || assignedRefundsByPayment[paymentId] > netPayment) {
        fail('PAYMENT_DATA_INCONSISTENCY', 'Refund allocation exceeds net unreversed payment.', {
          payment_id: paymentId,
          net_payment_minor: netPayment,
          allocated_refund_minor: assignedRefundsByPayment[paymentId]
        });
      }
    });
    if (paid < 0 || refunded < 0 || refunded > paid) {
      fail('PAYMENT_DATA_INCONSISTENCY', 'Refund total exceeds recorded payment total.', {
        invoice_id: invoice.invoice_id,
        paid_minor: paid,
        refunded_minor: refunded
      });
    }
    var settled = safeAdd(paid, -refunded, 'paymentProjection.settled_minor');
    var status;
    if (refunded > 0 && settled <= 0) status = 'REFUNDED';
    else if (refunded > 0 && settled > 0) status = 'PARTIALLY_REFUNDED';
    else if (settled <= 0) status = 'UNPAID';
    else if (settled < invoiceTotal) status = 'PARTIALLY_PAID';
    else if (settled === invoiceTotal) status = 'PAID';
    else status = 'OVERPAID';
    return {
      invoice_id: invoice.invoice_id,
      currency: invoiceCurrency,
      invoice_total_minor: invoiceTotal,
      paid_minor: paid,
      refunded_minor: refunded,
      settled_minor: settled,
      outstanding_minor: safeAdd(invoiceTotal, -settled, 'paymentProjection.outstanding_minor'),
      payment_status: status
    };
  }

  var CUSTOMER_FIELDS = [
    'salutation', 'title', 'first_name', 'last_name', 'company_name',
    'birth_date', 'preferred_communication_channel'
  ];

  function customerIdentityFields(input) {
    var kind = enumValue(input.person_or_organisation_type, ['PERSON', 'ORGANISATION'], 'customer.person_or_organisation_type');
    if (kind === 'PERSON' && !optionalText(input.first_name) && !optionalText(input.last_name)) {
      fail('VALIDATION_ERROR', 'A person requires at least a first or last name.', { path: 'customer' });
    }
    if (kind === 'ORGANISATION' && !optionalText(input.company_name)) {
      fail('VALIDATION_ERROR', 'An organisation requires company_name.', { path: 'customer.company_name' });
    }
    return kind;
  }

  function normalizeCustomerChildren(state, customerId, listValue, kind, idField, path, allowExisting) {
    if (listValue === undefined || listValue === null) return [];
    var list = requiredArray(listValue, path);
    var seen = {};
    return list.map(function (raw, index) {
      var child = deepClone(requiredObject(raw, path + '[' + index + ']'));
      var childId = safeIdentifier(child[idField], path + '[' + index + '].' + idField);
      if (seen[childId]) fail('VALIDATION_ERROR', 'Duplicate child technical ID in customer aggregate.', { id: childId, path: path });
      seen[childId] = true;
      reserveTechnicalId(state, childId, kind, customerId, allowExisting);
      child[idField] = childId;
      child.customer_id = customerId;
      return child;
    });
  }

  function handleCreateCustomer(state, command) {
    checkCreateVersion(command, 'customers', null);
    var input = requiredObject(command.payload.customer, 'payload.customer');
    var id = safeIdentifier(input.customer_id, 'payload.customer.customer_id');
    requireAbsent(state, 'customers', id, 'customer');
    reserveTechnicalId(state, id, 'customer', id, false);
    var customerNumber = reserveBusinessNumber(state, 'customer', input.customer_number, id, false);
    var customer = {
      customer_id: id,
      customer_number: customerNumber,
      person_or_organisation_type: customerIdentityFields(input),
      salutation: optionalText(input.salutation),
      title: optionalText(input.title),
      first_name: optionalText(input.first_name),
      last_name: optionalText(input.last_name),
      company_name: optionalText(input.company_name),
      birth_date: optionalText(input.birth_date),
      preferred_communication_channel: optionalText(input.preferred_communication_channel),
      addresses: normalizeCustomerChildren(state, id, input.addresses, 'customerAddress', 'customer_address_id', 'payload.customer.addresses', false),
      contact_points: normalizeCustomerChildren(state, id, input.contact_points, 'contactPoint', 'contact_point_id', 'payload.customer.contact_points', false),
      notes: normalizeCustomerChildren(state, id, input.notes, 'customerNote', 'customer_note_id', 'payload.customer.notes', false),
      consents: normalizeCustomerChildren(state, id, input.consents, 'customerConsent', 'customer_consent_id', 'payload.customer.consents', false),
      archived_at: null,
      archive_reason: null,
      created_at: command.occurredAt,
      updated_at: command.occurredAt,
      version: 1
    };
    state.customers[id] = customer;
    return {
      entityKind: 'customers', entityId: id,
      data: { customer: deepClone(customer) },
      events: [event('CUSTOMER', id, 'CUSTOMER_CREATED', null, customer)]
    };
  }

  function handleUpdateCustomer(state, command) {
    var id = safeIdentifier(command.payload.customer_id, 'payload.customer_id');
    var customer = requireEntity(state, 'customers', id, 'payload.customer_id');
    checkExpectedVersion(customer.version, command, 'customers', id);
    if (customer.archived_at) fail('IMMUTABLE_ENTITY', 'Archived customer cannot be edited.', { customer_id: id });
    var changes = requiredObject(command.payload.changes, 'payload.changes');
    var childCollections = {
      addresses: ['customerAddress', 'customer_address_id'],
      contact_points: ['contactPoint', 'contact_point_id'],
      notes: ['customerNote', 'customer_note_id'],
      consents: ['customerConsent', 'customer_consent_id']
    };
    var allowed = CUSTOMER_FIELDS.concat(['person_or_organisation_type', 'customer_number']).concat(Object.keys(childCollections));
    Object.keys(changes).forEach(function (key) {
      if (allowed.indexOf(key) === -1) fail('VALIDATION_ERROR', 'Customer field is not mutable through UPDATE_CUSTOMER.', { field: key });
    });
    if (Object.keys(changes).length === 0) fail('VALIDATION_ERROR', 'At least one customer change is required.');
    var previous = deepClone(customer);
    if (own(changes, 'customer_number')) {
      customer.customer_number = reserveBusinessNumber(state, 'customer', changes.customer_number, id, true);
    }
    CUSTOMER_FIELDS.forEach(function (key) {
      if (own(changes, key)) customer[key] = optionalText(changes[key]);
    });
    if (own(changes, 'person_or_organisation_type')) {
      customer.person_or_organisation_type = enumValue(changes.person_or_organisation_type, ['PERSON', 'ORGANISATION'], 'payload.changes.person_or_organisation_type');
    }
    Object.keys(childCollections).forEach(function (collectionName) {
      if (!own(changes, collectionName)) return;
      var definition = childCollections[collectionName];
      var normalizedChildren = normalizeCustomerChildren(
        state,
        id,
        changes[collectionName],
        definition[0],
        definition[1],
        'payload.changes.' + collectionName,
        true
      );
      var merged = {};
      customer[collectionName].forEach(function (child) { merged[child[definition[1]]] = deepClone(child); });
      normalizedChildren.forEach(function (child) { merged[child[definition[1]]] = child; });
      customer[collectionName] = Object.keys(merged).sort().map(function (childId) { return merged[childId]; });
    });
    customerIdentityFields(customer);
    customer.updated_at = command.occurredAt;
    incrementVersion(customer, 'customer');
    return {
      entityKind: 'customers', entityId: id,
      data: { customer: deepClone(customer) },
      events: [event('CUSTOMER', id, 'CUSTOMER_UPDATED', previous, customer, null, null, changedFieldNames(changes))]
    };
  }

  function handleArchiveCustomer(state, command) {
    var id = safeIdentifier(command.payload.customer_id, 'payload.customer_id');
    var customer = requireEntity(state, 'customers', id, 'payload.customer_id');
    checkExpectedVersion(customer.version, command, 'customers', id);
    if (customer.archived_at) fail('INVALID_STATE_TRANSITION', 'Customer is already archived.', { customer_id: id });
    var reason = requiredText(command.payload.reason, 'payload.reason');
    var previous = deepClone(customer);
    customer.archived_at = command.occurredAt;
    customer.archive_reason = reason;
    customer.updated_at = command.occurredAt;
    incrementVersion(customer, 'customer');
    return {
      entityKind: 'customers', entityId: id,
      data: { customer: deepClone(customer) },
      events: [event('CUSTOMER', id, 'CUSTOMER_ARCHIVED', previous, customer, reason)]
    };
  }

  function handleCreateAppointment(state, command) {
    checkCreateVersion(command, 'appointments', null);
    var input = requiredObject(command.payload.appointment, 'payload.appointment');
    var id = safeIdentifier(input.appointment_id, 'payload.appointment.appointment_id');
    requireAbsent(state, 'appointments', id, 'appointment');
    var customer = requireForeignEntity(state, 'customers', input.customer_id, 'payload.appointment.customer_id');
    if (customer.archived_at) fail('VALIDATION_ERROR', 'Appointment cannot be created for archived customer.', { customer_id: customer.customer_id });
    reserveTechnicalId(state, id, 'appointment', id, false);
    var appointmentNumber = reserveBusinessNumber(state, 'appointment', input.appointment_number, id, false);
    var startAt = timestamp(input.start_at, 'payload.appointment.start_at');
    var endAt = timestamp(input.end_at, 'payload.appointment.end_at');
    if (Date.parse(endAt) <= Date.parse(startAt)) fail('VALIDATION_ERROR', 'Appointment end must be after start.', { start_at: startAt, end_at: endAt });
    var locationType = enumValue(input.location_type || 'OTHER', ['STORE', 'HOME_VISIT', 'OTHER'], 'payload.appointment.location_type');
    if (locationType === 'HOME_VISIT' && !isObject(input.location_snapshot)) {
      fail('VALIDATION_ERROR', 'Home visit appointment requires an immutable location_snapshot.');
    }
    var appointment = {
      appointment_id: id,
      appointment_number: appointmentNumber,
      customer_id: customer.customer_id,
      appointment_service_id: safeIdentifier(input.appointment_service_id, 'payload.appointment.appointment_service_id'),
      appointment_location_id: input.appointment_location_id ? safeIdentifier(input.appointment_location_id, 'payload.appointment.appointment_location_id') : null,
      location_type: locationType,
      location_snapshot: cloneOptionalObject(input.location_snapshot, 'payload.appointment.location_snapshot'),
      start_at: startAt,
      end_at: endAt,
      timezone: requiredText(input.timezone, 'payload.appointment.timezone'),
      appointment_status: 'REQUESTED',
      notes: optionalText(input.notes),
      source: requiredText(input.source, 'payload.appointment.source'),
      cancellation: null,
      reschedule_count: 0,
      reschedule_history: [],
      created_at: command.occurredAt,
      updated_at: command.occurredAt,
      version: 1
    };
    state.appointments[id] = appointment;
    return {
      entityKind: 'appointments', entityId: id,
      data: { appointment: deepClone(appointment) },
      events: [event('APPOINTMENT', id, 'APPOINTMENT_REQUESTED', null, appointment)]
    };
  }

  function appointmentByPayload(state, command) {
    var id = safeIdentifier(command.payload.appointment_id, 'payload.appointment_id');
    var appointment = requireEntity(state, 'appointments', id, 'payload.appointment_id');
    checkExpectedVersion(appointment.version, command, 'appointments', id);
    return appointment;
  }

  function appointmentTransition(state, command, fromStatuses, toStatus, action, additional) {
    var appointment = appointmentByPayload(state, command);
    if (fromStatuses.indexOf(appointment.appointment_status) === -1) {
      fail('INVALID_STATE_TRANSITION', 'Appointment transition is not allowed.', {
        appointment_id: appointment.appointment_id,
        from: appointment.appointment_status,
        to: toStatus,
        allowedFrom: fromStatuses.slice()
      });
    }
    var previous = deepClone(appointment);
    if (additional) additional(appointment);
    appointment.appointment_status = toStatus;
    appointment.updated_at = command.occurredAt;
    incrementVersion(appointment, 'appointment');
    return {
      entityKind: 'appointments', entityId: appointment.appointment_id,
      data: { appointment: deepClone(appointment) },
      events: [event('APPOINTMENT', appointment.appointment_id, action, previous, appointment, command.payload.reason)]
    };
  }

  function handleConfirmAppointment(state, command) {
    return appointmentTransition(state, command, ['REQUESTED'], 'CONFIRMED', 'APPOINTMENT_CONFIRMED');
  }

  function handleRescheduleAppointment(state, command) {
    var appointment = appointmentByPayload(state, command);
    if (['REQUESTED', 'CONFIRMED'].indexOf(appointment.appointment_status) === -1) {
      fail('INVALID_STATE_TRANSITION', 'Only requested or confirmed appointments can be rescheduled.', {
        appointment_id: appointment.appointment_id,
        status: appointment.appointment_status
      });
    }
    var startAt = timestamp(command.payload.start_at, 'payload.start_at');
    var endAt = timestamp(command.payload.end_at, 'payload.end_at');
    if (Date.parse(endAt) <= Date.parse(startAt)) fail('VALIDATION_ERROR', 'Appointment end must be after start.');
    var timezoneValue = requiredText(command.payload.timezone, 'payload.timezone');
    var reason = requiredText(command.payload.reason, 'payload.reason');
    var previous = deepClone(appointment);
    var historyEntry = {
      previous_start_at: appointment.start_at,
      previous_end_at: appointment.end_at,
      previous_timezone: appointment.timezone,
      new_start_at: startAt,
      new_end_at: endAt,
      new_timezone: timezoneValue,
      reason: reason,
      changed_at: command.occurredAt,
      changed_by: deepClone(command.actor)
    };
    appointment.start_at = startAt;
    appointment.end_at = endAt;
    appointment.timezone = timezoneValue;
    appointment.reschedule_count = safeAdd(appointment.reschedule_count, 1, 'appointment.reschedule_count');
    appointment.reschedule_history.push(historyEntry);
    appointment.updated_at = command.occurredAt;
    incrementVersion(appointment, 'appointment');
    return {
      entityKind: 'appointments', entityId: appointment.appointment_id,
      data: { appointment: deepClone(appointment), reschedule: deepClone(historyEntry) },
      events: [event('APPOINTMENT', appointment.appointment_id, 'APPOINTMENT_RESCHEDULED', previous, appointment, reason, { slot: historyEntry })]
    };
  }

  function handleCancelAppointment(state, command) {
    var source = requiredText(command.payload.source, 'payload.source');
    return appointmentTransition(state, command, ['REQUESTED', 'CONFIRMED'], 'CANCELLED', 'APPOINTMENT_CANCELLED', function (appointment) {
      appointment.cancellation = {
        cancelled_at: command.occurredAt,
        source: source,
        reason: optionalText(command.payload.reason),
        previous_status: appointment.appointment_status
      };
    });
  }

  function handleNoShowAppointment(state, command) {
    var appointment = appointmentByPayload(state, command);
    if (appointment.appointment_status !== 'CONFIRMED') {
      fail('INVALID_STATE_TRANSITION', 'Only a confirmed appointment can become NO_SHOW.', { appointment_id: appointment.appointment_id });
    }
    if (Date.parse(command.occurredAt) < Date.parse(appointment.end_at) && command.payload.authorized_override !== true) {
      fail('VALIDATION_ERROR', 'NO_SHOW requires elapsed appointment time or authorized_override.', { appointment_id: appointment.appointment_id });
    }
    var previous = deepClone(appointment);
    appointment.appointment_status = 'NO_SHOW';
    appointment.no_show = {
      recorded_at: command.occurredAt,
      reason: optionalText(command.payload.reason),
      authorized_override: command.payload.authorized_override === true
    };
    appointment.updated_at = command.occurredAt;
    incrementVersion(appointment, 'appointment');
    return {
      entityKind: 'appointments', entityId: appointment.appointment_id,
      data: { appointment: deepClone(appointment) },
      events: [event('APPOINTMENT', appointment.appointment_id, 'APPOINTMENT_NO_SHOW', previous, appointment, command.payload.reason)]
    };
  }

  function handleCheckInAppointment(state, command) {
    return appointmentTransition(state, command, ['CONFIRMED'], 'CHECKED_IN', 'APPOINTMENT_CHECKED_IN');
  }

  function handleStartAppointment(state, command) {
    return appointmentTransition(state, command, ['CHECKED_IN'], 'IN_PROGRESS', 'APPOINTMENT_STARTED');
  }

  function handleCompleteAppointment(state, command) {
    return appointmentTransition(state, command, ['IN_PROGRESS'], 'COMPLETED', 'APPOINTMENT_COMPLETED', function (appointment) {
      appointment.completion = {
        completed_at: command.occurredAt,
        result: cloneOptionalObject(command.payload.result, 'payload.result'),
        notes: optionalText(command.payload.notes)
      };
    });
  }

  function normalizeRefractionVersion(state, rootId, customerId, input, expectedNumber, occurredAt) {
    var id = safeIdentifier(input.refraction_version_id, 'payload.version.refraction_version_id');
    reserveTechnicalId(state, id, 'refractionVersion', rootId, false);
    var number = integer(input.version_number, 'payload.version.version_number', 1);
    if (number !== expectedNumber) {
      fail('VALIDATION_ERROR', 'Refraction version_number must be the next aggregate-local version.', {
        expected: expectedNumber,
        actual: number
      });
    }
    return {
      refraction_version_id: id,
      refraction_id: rootId,
      version_number: number,
      measured_at: timestamp(input.measured_at, 'payload.version.measured_at'),
      measured_by: requiredText(input.measured_by, 'payload.version.measured_by'),
      source: requiredText(input.source, 'payload.version.source'),
      right_eye_values: deepClone(requiredObject(input.right_eye_values, 'payload.version.right_eye_values')),
      left_eye_values: deepClone(requiredObject(input.left_eye_values, 'payload.version.left_eye_values')),
      binocular_values: cloneOptionalObject(input.binocular_values, 'payload.version.binocular_values'),
      centering_values: cloneOptionalObject(input.centering_values, 'payload.version.centering_values'),
      prism_values: cloneOptionalObject(input.prism_values, 'payload.version.prism_values'),
      notes: optionalText(input.notes),
      validation_acknowledgements: input.validation_acknowledgements ? deepClone(input.validation_acknowledgements) : [],
      created_at: occurredAt
    };
  }

  function handleAddRefractionVersion(state, command) {
    var rootId = safeIdentifier(command.payload.refraction_id, 'payload.refraction_id');
    var customer = requireForeignEntity(state, 'customers', command.payload.customer_id, 'payload.customer_id');
    if (customer.archived_at) fail('VALIDATION_ERROR', 'Refraction cannot be added for archived customer.', { customer_id: customer.customer_id });
    var root = state.refractions[rootId];
    var previous = root ? deepClone(root) : null;
    if (!root) {
      checkCreateVersion(command, 'refractions', rootId);
      reserveTechnicalId(state, rootId, 'refraction', rootId, false);
      root = {
        refraction_id: rootId,
        customer_id: customer.customer_id,
        versions: {},
        version_order: [],
        created_at: command.occurredAt,
        archived_at: null,
        version: 1
      };
    } else {
      checkExpectedVersion(root.version, command, 'refractions', rootId);
      if (root.customer_id !== customer.customer_id) fail('VALIDATION_ERROR', 'Refraction customer_id is immutable.', { refraction_id: rootId });
      if (root.archived_at) fail('IMMUTABLE_ENTITY', 'Archived refraction cannot receive versions.', { refraction_id: rootId });
      incrementVersion(root, 'refraction');
      root = state.refractions[rootId] = deepClone(root);
    }
    var input = requiredObject(command.payload.version, 'payload.version');
    var version = normalizeRefractionVersion(state, rootId, customer.customer_id, input, safeAdd(root.version_order.length, 1, 'refraction.version_number'), command.occurredAt);
    if (own(root.versions, version.refraction_version_id)) fail('ENTITY_ALREADY_EXISTS', 'RefractionVersion already exists.', { id: version.refraction_version_id });
    root.versions[version.refraction_version_id] = version;
    root.version_order.push(version.refraction_version_id);
    state.refractions[rootId] = root;
    return {
      entityKind: 'refractions', entityId: rootId,
      data: { refraction: deepClone(root), refraction_version: deepClone(version) },
      events: [event('REFRACTION', rootId, 'REFRACTION_VERSION_ADDED', previous, root, null, { refraction_version_id: version.refraction_version_id })]
    };
  }

  var ORDER_ITEM_TYPES = ['FRAME', 'RIGHT_LENS', 'LEFT_LENS', 'LENS_PAIR', 'SERVICE', 'REPAIR', 'ACCESSORY', 'OTHER'];
  var HANDOVER_MODES = ['PICKUP', 'SHIPMENT', 'HOME_VISIT', 'OTHER'];

  function findRefractionVersion(state, versionId) {
    var found = null;
    Object.keys(state.refractions).some(function (rootId) {
      var root = state.refractions[rootId];
      if (own(root.versions, versionId)) {
        found = { refraction: root, version: root.versions[versionId] };
        return true;
      }
      return false;
    });
    return found;
  }

  function normalizeOrderRefractionSnapshot(state, customerId, value, path) {
    if (value === undefined || value === null) return null;
    var input = requiredObject(value, path);
    var sourceId = optionalText(input.source_refraction_version_id);
    var sourceRecord = null;
    if (sourceId) {
      sourceId = safeIdentifier(sourceId, path + '.source_refraction_version_id');
      sourceRecord = findRefractionVersion(state, sourceId);
      if (!sourceRecord) fail('FOREIGN_KEY_NOT_FOUND', 'RefractionVersion source does not exist.', { id: sourceId, path: path });
      if (sourceRecord.refraction.customer_id !== customerId) {
        fail('VALIDATION_ERROR', 'RefractionVersion belongs to another customer.', {
          customer_id: customerId,
          source_customer_id: sourceRecord.refraction.customer_id,
          source_refraction_version_id: sourceId
        });
      }
    }
    var snapshot = {
      source_refraction_version_id: sourceId,
      measured_at: timestamp(input.measured_at, path + '.measured_at'),
      source: requiredText(input.source, path + '.source'),
      right_eye_values: deepClone(requiredObject(input.right_eye_values, path + '.right_eye_values')),
      left_eye_values: deepClone(requiredObject(input.left_eye_values, path + '.left_eye_values')),
      binocular_values: cloneOptionalObject(input.binocular_values, path + '.binocular_values'),
      centering_values: cloneOptionalObject(input.centering_values, path + '.centering_values'),
      prism_values: cloneOptionalObject(input.prism_values, path + '.prism_values'),
      snapshot_schema_version: integer(input.snapshot_schema_version, path + '.snapshot_schema_version', 1),
      snapshot_hash: requiredText(input.snapshot_hash, path + '.snapshot_hash'),
      reuse_acknowledgement: cloneOptionalObject(input.reuse_acknowledgement, path + '.reuse_acknowledgement')
    };
    if (sourceRecord) {
      var sourceVersion = sourceRecord.version;
      var comparisons = {
        measured_at: sourceVersion.measured_at,
        source: sourceVersion.source,
        right_eye_values: sourceVersion.right_eye_values,
        left_eye_values: sourceVersion.left_eye_values,
        binocular_values: sourceVersion.binocular_values,
        centering_values: sourceVersion.centering_values,
        prism_values: sourceVersion.prism_values
      };
      Object.keys(comparisons).forEach(function (field) {
        var expected = comparisons[field] === undefined ? null : comparisons[field];
        if (canonicalStringify(snapshot[field]) !== canonicalStringify(expected)) {
          fail('VALIDATION_ERROR', 'Order refraction snapshot contradicts its referenced immutable source version.', {
            source_refraction_version_id: sourceId,
            field: field
          });
        }
      });
    }
    return snapshot;
  }

  function normalizeOrderItem(state, revisionId, raw, index, totalsCurrency, allowExisting) {
    var path = 'revision.items[' + index + ']';
    var input = requiredObject(raw, path);
    var id = safeIdentifier(input.order_item_id, path + '.order_item_id');
    reserveTechnicalId(state, id, 'orderItem', revisionId, allowExisting);
    var itemCurrency = currency(input.currency, path + '.currency');
    if (itemCurrency !== totalsCurrency) fail('CURRENCY_MISMATCH', 'Order item currency differs from revision currency.', { item_id: id });
    var quantity = integer(input.quantity, path + '.quantity', 1);
    var unitPrice = minorUnits(input.unit_price_minor, path + '.unit_price_minor', false);
    var lineTotal = minorUnits(input.line_total_minor, path + '.line_total_minor', false);
    if (safeMultiply(quantity, unitPrice, path + '.line_total_minor') !== lineTotal) {
      fail('VALIDATION_ERROR', 'Order item quantity * unit_price_minor must equal line_total_minor.', { item_id: id });
    }
    return {
      order_item_id: id,
      order_revision_id: revisionId,
      item_type: enumValue(input.item_type, ORDER_ITEM_TYPES, path + '.item_type'),
      product_id: input.product_id ? safeIdentifier(input.product_id, path + '.product_id') : null,
      description_snapshot: requiredText(input.description_snapshot, path + '.description_snapshot'),
      quantity: quantity,
      unit: requiredText(input.unit, path + '.unit'),
      unit_price_minor: unitPrice,
      currency: itemCurrency,
      tax_profile_id: safeIdentifier(input.tax_profile_id, path + '.tax_profile_id'),
      configuration_snapshot: cloneOptionalObject(input.configuration_snapshot, path + '.configuration_snapshot'),
      line_total_minor: lineTotal
    };
  }

  function normalizeAdjustment(state, revisionId, raw, index, allowExisting) {
    var path = 'revision.adjustments[' + index + ']';
    var input = requiredObject(raw, path);
    var id = safeIdentifier(input.order_price_adjustment_id, path + '.order_price_adjustment_id');
    reserveTechnicalId(state, id, 'orderPriceAdjustment', revisionId, allowExisting);
    return {
      order_price_adjustment_id: id,
      order_revision_id: revisionId,
      order_item_id: input.order_item_id ? safeIdentifier(input.order_item_id, path + '.order_item_id') : null,
      kind: enumValue(input.kind, ['PERCENT', 'ABSOLUTE'], path + '.kind'),
      basis_amount_minor: minorUnits(input.basis_amount_minor, path + '.basis_amount_minor', false),
      value: Number.isSafeInteger(input.value) ? input.value : requiredText(input.value, path + '.value'),
      amount_minor: minorUnits(input.amount_minor, path + '.amount_minor', true),
      label: optionalText(input.label),
      reason: optionalText(input.reason)
    };
  }

  function normalizeOrderRevision(state, orderId, customerId, raw, options) {
    var input = requiredObject(raw, 'payload.revision');
    var id = safeIdentifier(input.order_revision_id, 'payload.revision.order_revision_id');
    reserveTechnicalId(state, id, 'orderRevision', orderId, Boolean(options.allowExisting));
    var revisionNumber = integer(input.revision_number, 'payload.revision.revision_number', 1);
    if (revisionNumber !== options.expectedNumber) {
      fail('VALIDATION_ERROR', 'Order revision_number is not the expected aggregate-local value.', {
        expected: options.expectedNumber,
        actual: revisionNumber,
        order_id: orderId
      });
    }
    var totals = validateTotals(input.totals, 'payload.revision.totals', false);
    var itemsInput = requiredArray(input.items, 'payload.revision.items');
    var items = {};
    var itemOrder = [];
    itemsInput.forEach(function (rawItem, index) {
      var item = normalizeOrderItem(state, id, rawItem, index, totals.currency, Boolean(options.allowExisting));
      if (own(items, item.order_item_id)) fail('VALIDATION_ERROR', 'Duplicate order item ID within revision.', { id: item.order_item_id });
      items[item.order_item_id] = item;
      itemOrder.push(item.order_item_id);
    });
    var adjustments = {};
    var adjustmentOrder = [];
    (input.adjustments || []).forEach(function (rawAdjustment, index) {
      var adjustment = normalizeAdjustment(state, id, rawAdjustment, index, Boolean(options.allowExisting));
      if (own(adjustments, adjustment.order_price_adjustment_id)) fail('VALIDATION_ERROR', 'Duplicate adjustment ID within revision.', { id: adjustment.order_price_adjustment_id });
      if (adjustment.order_item_id && !own(items, adjustment.order_item_id)) {
        fail('FOREIGN_KEY_NOT_FOUND', 'Order adjustment references an item outside its revision.', { adjustment_id: adjustment.order_price_adjustment_id });
      }
      adjustments[adjustment.order_price_adjustment_id] = adjustment;
      adjustmentOrder.push(adjustment.order_price_adjustment_id);
    });
    var itemGrandTotal = itemOrder.reduce(function (sum, itemId) {
      return safeAdd(sum, items[itemId].line_total_minor, 'orderRevision.item_total');
    }, 0);
    var adjustmentTotal = adjustmentOrder.reduce(function (sum, adjustmentId) {
      return safeAdd(sum, adjustments[adjustmentId].amount_minor, 'orderRevision.adjustment_total');
    }, 0);
    var calculatedGrandTotal = safeAdd(itemGrandTotal, adjustmentTotal, 'orderRevision.grand_total');
    if (calculatedGrandTotal !== totals.grand_total_minor) {
      fail('VALIDATION_ERROR', 'Order item/adjustment sum must equal revision grand_total_minor.', {
        calculated_grand_total_minor: calculatedGrandTotal,
        declared_grand_total_minor: totals.grand_total_minor
      });
    }
    var existing = options.existing || null;
    return {
      order_revision_id: id,
      order_id: orderId,
      revision_number: revisionNumber,
      predecessor_revision_id: options.predecessorId || null,
      revision_status: options.frozen ? 'FROZEN' : 'EDITABLE',
      commercial_snapshot: deepClone(requiredObject(input.commercial_snapshot, 'payload.revision.commercial_snapshot')),
      order_refraction_snapshot: normalizeOrderRefractionSnapshot(state, customerId, input.order_refraction_snapshot, 'payload.revision.order_refraction_snapshot'),
      totals: totals,
      items: items,
      item_order: itemOrder,
      adjustments: adjustments,
      adjustment_order: adjustmentOrder,
      change_reason: optionalText(options.changeReason || input.change_reason),
      created_by: existing ? deepClone(existing.created_by) : deepClone(options.actor),
      created_at: existing ? existing.created_at : options.occurredAt,
      frozen_at: options.frozen ? options.occurredAt : null
    };
  }

  function assertRevisionConfirmable(revision) {
    if (revision.revision_status !== 'EDITABLE') fail('IMMUTABLE_ENTITY', 'Only an editable revision can be confirmed.', { revision_id: revision.order_revision_id });
    if (revision.item_order.length === 0) fail('VALIDATION_ERROR', 'Order confirmation requires at least one valid item.', { revision_id: revision.order_revision_id });
    if (revision.commercial_snapshot.requires_refraction === true && !revision.order_refraction_snapshot) {
      fail('VALIDATION_ERROR', 'Order confirmation requires a refraction snapshot.', { revision_id: revision.order_revision_id });
    }
  }

  function createOrderAggregate(state, command, input, customerId, sourceAppointmentId) {
    var orderId = safeIdentifier(input.order_id, 'payload.order_id');
    requireAbsent(state, 'orders', orderId, 'order');
    reserveTechnicalId(state, orderId, 'order', orderId, false);
    var orderNumber = reserveBusinessNumber(state, 'order', input.order_number, orderId, false);
    if (!orderNumber) fail('VALIDATION_ERROR', 'order_number is required.', { path: 'payload.order_number' });
    var fulfilmentId = safeIdentifier(input.fulfilment_id, 'payload.fulfilment_id');
    reserveTechnicalId(state, fulfilmentId, 'fulfilment', orderId, false);
    var revisionInput = requiredObject(input.revision, 'payload.revision');
    var revision = normalizeOrderRevision(state, orderId, customerId, revisionInput, {
      expectedNumber: 1,
      allowExisting: false,
      frozen: false,
      predecessorId: null,
      actor: command.actor,
      occurredAt: command.occurredAt
    });
    var order = {
      order_id: orderId,
      order_number: orderNumber,
      customer_id: customerId,
      source_appointment_id: sourceAppointmentId || null,
      lifecycle_status: 'DRAFT',
      active_revision_id: revision.order_revision_id,
      confirmed_revision_id: null,
      revisions: {},
      fulfilment: {
        fulfilment_id: fulfilmentId,
        order_id: orderId,
        fulfilment_status: 'NOT_ORDERED',
        handover_mode: enumValue(input.handover_mode || 'OTHER', HANDOVER_MODES, 'payload.handover_mode'),
        item_progress: null,
        readiness_at: null,
        handed_over_at: null,
        handover: null,
        created_at: command.occurredAt,
        updated_at: command.occurredAt,
        version: 1
      },
      cancellation_metadata: null,
      closed_at: null,
      duplicated_from_order_id: input.duplicated_from_order_id || null,
      created_at: command.occurredAt,
      updated_at: command.occurredAt,
      version: 1
    };
    order.revisions[revision.order_revision_id] = revision;
    state.orders[orderId] = order;
    return order;
  }

  function handleCreateOrder(state, command) {
    checkCreateVersion(command, 'orders', null);
    var input = isObject(command.payload.order) ? command.payload.order : command.payload;
    if (own(input, 'source_appointment_id') || own(input, 'duplicated_from_order_id')) {
      fail('VALIDATION_ERROR', 'Order provenance fields are controlled by CREATE_ORDER_FROM_APPOINTMENT or DUPLICATE_ORDER.', {
        forbidden_fields: ['source_appointment_id', 'duplicated_from_order_id']
      });
    }
    var customer = requireForeignEntity(state, 'customers', input.customer_id, 'payload.customer_id');
    if (customer.archived_at) fail('VALIDATION_ERROR', 'Order cannot be created for archived customer.', { customer_id: customer.customer_id });
    var order = createOrderAggregate(state, command, input, customer.customer_id, null);
    return {
      entityKind: 'orders', entityId: order.order_id,
      data: { order: deepClone(order), fulfilment: deepClone(order.fulfilment), revision: deepClone(order.revisions[order.active_revision_id]) },
      events: [event('ORDER', order.order_id, 'ORDER_DRAFT_CREATED', null, order, null, { order_number: order.order_number })]
    };
  }

  function handleCreateOrderFromAppointment(state, command) {
    var appointment = requireEntity(state, 'appointments', command.payload.appointment_id, 'payload.appointment_id');
    checkExpectedVersion(appointment.version, command, 'appointments', appointment.appointment_id);
    if (['CANCELLED', 'NO_SHOW'].indexOf(appointment.appointment_status) !== -1) {
      fail('INVALID_STATE_TRANSITION', 'Cannot create order from cancelled or no-show appointment.', { appointment_id: appointment.appointment_id });
    }
    var customer = requireForeignEntity(state, 'customers', appointment.customer_id, 'appointment.customer_id');
    if (customer.archived_at) fail('VALIDATION_ERROR', 'Order cannot be created for archived customer.', { customer_id: customer.customer_id });
    var orderInput = {
      order_id: command.payload.order_id,
      order_number: command.payload.order_number,
      fulfilment_id: command.payload.fulfilment_id,
      handover_mode: command.payload.handover_mode,
      revision: command.payload.revision
    };
    var order = createOrderAggregate(state, command, orderInput, customer.customer_id, appointment.appointment_id);
    return {
      entityKind: 'orders', entityId: order.order_id,
      data: { order: deepClone(order), appointment: deepClone(appointment), revision: deepClone(order.revisions[order.active_revision_id]) },
      events: [event('ORDER', order.order_id, 'ORDER_DRAFT_CREATED', null, order, null, { source_appointment_id: appointment.appointment_id })]
    };
  }

  function orderByPayload(state, command, field) {
    field = field || 'order_id';
    var id = safeIdentifier(command.payload[field], 'payload.' + field);
    var order = requireEntity(state, 'orders', id, 'payload.' + field);
    checkExpectedVersion(order.version, command, 'orders', id);
    return order;
  }

  function handleSaveOrderDraft(state, command) {
    var order = orderByPayload(state, command);
    if (order.lifecycle_status !== 'DRAFT') fail('INVALID_STATE_TRANSITION', 'SAVE_ORDER_DRAFT is allowed only for DRAFT orders.', { order_id: order.order_id });
    var current = order.revisions[order.active_revision_id];
    if (!current || current.revision_status !== 'EDITABLE') fail('IMMUTABLE_ENTITY', 'Active draft revision is not editable.', { order_id: order.order_id });
    var incomingId = safeIdentifier(command.payload.revision.order_revision_id, 'payload.revision.order_revision_id');
    if (incomingId !== current.order_revision_id) fail('IMMUTABLE_ENTITY', 'Draft save cannot replace the revision identity.', { current: current.order_revision_id, incoming: incomingId });
    var previous = deepClone(order);
    var revision = normalizeOrderRevision(state, order.order_id, order.customer_id, command.payload.revision, {
      expectedNumber: current.revision_number,
      allowExisting: true,
      existing: current,
      frozen: false,
      predecessorId: current.predecessor_revision_id,
      actor: command.actor,
      occurredAt: command.occurredAt
    });
    order.revisions[current.order_revision_id] = revision;
    order.updated_at = command.occurredAt;
    incrementVersion(order, 'order');
    return {
      entityKind: 'orders', entityId: order.order_id,
      data: { order: deepClone(order), revision: deepClone(revision) },
      events: [event('ORDER', order.order_id, 'ORDER_DRAFT_SAVED', previous, order, null, null, ['active_revision'])]
    };
  }

  function handleConfirmOrder(state, command) {
    var order = orderByPayload(state, command);
    if (order.lifecycle_status !== 'DRAFT') fail('INVALID_STATE_TRANSITION', 'Only a DRAFT order can be confirmed.', { order_id: order.order_id, status: order.lifecycle_status });
    requireForeignEntity(state, 'customers', order.customer_id, 'order.customer_id');
    var revision = order.revisions[order.active_revision_id];
    assertRevisionConfirmable(revision);
    var previous = deepClone(order);
    revision.revision_status = 'FROZEN';
    revision.frozen_at = command.occurredAt;
    order.lifecycle_status = 'CONFIRMED';
    order.confirmed_revision_id = revision.order_revision_id;
    order.updated_at = command.occurredAt;
    incrementVersion(order, 'order');
    var events = [event('ORDER', order.order_id, 'ORDER_CONFIRMED', previous, order, command.payload.reason, { order_number: order.order_number })];
    var confirmation = null;
    if (command.payload.confirmation_document) {
      confirmation = createFinalDocument(state, command, command.payload.confirmation_document, {
        document_type: 'ORDER_CONFIRMATION',
        related_entity_type: 'ORDER',
        related_entity_id: order.order_id,
        source_revision_id: revision.order_revision_id
      });
      events.push(event('DOCUMENT', confirmation.document_id, 'DOCUMENT_FINALIZED', null, confirmation));
      appendDirectSupersessionAudit(events, state, confirmation);
    }
    return {
      entityKind: 'orders', entityId: order.order_id,
      data: { order: deepClone(order), revision: deepClone(revision), confirmation_document: deepClone(confirmation) },
      events: events
    };
  }

  function latestFinalOrderConfirmation(state, orderId) {
    var matches = Object.keys(state.documents).map(function (id) { return state.documents[id]; }).filter(function (document) {
      return document.document_type === 'ORDER_CONFIRMATION' && document.related_entity_type === 'ORDER' &&
        document.related_entity_id === orderId && document.content_status === 'FINAL' && !document.superseded_by_document_id;
    });
    matches.sort(function (left, right) { return right.document_revision - left.document_revision; });
    return matches.length ? matches[0] : null;
  }

  function handleReviseConfirmedOrder(state, command) {
    var order = orderByPayload(state, command);
    if (order.lifecycle_status !== 'CONFIRMED') fail('INVALID_STATE_TRANSITION', 'Only CONFIRMED orders can be revised.', { order_id: order.order_id });
    if (order.fulfilment.fulfilment_status !== 'NOT_ORDERED') {
      fail('INVALID_STATE_TRANSITION', 'Confirmed Order cannot be revised after fulfilment progress without an explicit item-progress migration workflow.', {
        order_id: order.order_id,
        fulfilment_status: order.fulfilment.fulfilment_status
      });
    }
    var predecessor = order.revisions[order.confirmed_revision_id];
    if (!predecessor || predecessor.revision_status !== 'FROZEN') fail('INVALID_INITIAL_STATE', 'Confirmed revision invariant is broken.', { order_id: order.order_id });
    var reason = requiredText(command.payload.change_reason || command.payload.revision.change_reason, 'payload.change_reason');
    var previous = deepClone(order);
    var revision = normalizeOrderRevision(state, order.order_id, order.customer_id, command.payload.revision, {
      expectedNumber: safeAdd(predecessor.revision_number, 1, 'order.revision_number'),
      allowExisting: false,
      frozen: true,
      predecessorId: predecessor.order_revision_id,
      changeReason: reason,
      actor: command.actor,
      occurredAt: command.occurredAt
    });
    if (revision.item_order.length === 0) fail('VALIDATION_ERROR', 'Confirmed revision requires at least one item.');
    order.revisions[revision.order_revision_id] = revision;
    order.active_revision_id = revision.order_revision_id;
    order.confirmed_revision_id = revision.order_revision_id;
    order.updated_at = command.occurredAt;
    incrementVersion(order, 'order');
    var events = [event('ORDER', order.order_id, 'ORDER_REVISED', previous, order, reason, { predecessor_revision_id: predecessor.order_revision_id })];
    var confirmation = null;
    var previousConfirmation = latestFinalOrderConfirmation(state, order.order_id);
    if (previousConfirmation && !command.payload.confirmation_document) {
      fail('VALIDATION_ERROR', 'Commercial revision requires a successor Order Confirmation because a final predecessor exists.', {
        order_id: order.order_id,
        predecessor_document_id: previousConfirmation.document_id
      });
    }
    if (command.payload.confirmation_document) {
      if (previousConfirmation && command.payload.confirmation_document.supersedes_document_id !== previousConfirmation.document_id) {
        fail('VALIDATION_ERROR', 'Revised Order Confirmation must explicitly supersede the current final confirmation.', {
          expected_supersedes_document_id: previousConfirmation.document_id
        });
      }
      confirmation = createFinalDocument(state, command, command.payload.confirmation_document, {
        document_type: 'ORDER_CONFIRMATION',
        related_entity_type: 'ORDER',
        related_entity_id: order.order_id,
        source_revision_id: revision.order_revision_id
      });
      events.push(event('DOCUMENT', confirmation.document_id, 'DOCUMENT_FINALIZED', null, confirmation));
      appendDirectSupersessionAudit(events, state, confirmation);
    }
    return {
      entityKind: 'orders', entityId: order.order_id,
      data: { order: deepClone(order), revision: deepClone(revision), confirmation_document: deepClone(confirmation) },
      events: events
    };
  }

  function handleDuplicateOrder(state, command) {
    var source = orderByPayload(state, command, 'source_order_id');
    var sourceCustomer = requireForeignEntity(state, 'customers', source.customer_id, 'source.customer_id');
    if (sourceCustomer.archived_at) fail('VALIDATION_ERROR', 'Order cannot be duplicated for an archived customer.', { customer_id: source.customer_id });
    var sourceRevision = source.revisions[source.active_revision_id];
    var itemIds = requiredArray(command.payload.item_ids, 'payload.item_ids');
    if (itemIds.length !== sourceRevision.item_order.length) fail('VALIDATION_ERROR', 'item_ids count must match source revision items.', { expected: sourceRevision.item_order.length, actual: itemIds.length });
    var adjustmentIds = command.payload.adjustment_ids || [];
    if (!Array.isArray(adjustmentIds) || adjustmentIds.length !== sourceRevision.adjustment_order.length) {
      fail('VALIDATION_ERROR', 'adjustment_ids count must match source revision adjustments.', { expected: sourceRevision.adjustment_order.length });
    }
    var copiedItems = sourceRevision.item_order.map(function (oldId, index) {
      var copied = deepClone(sourceRevision.items[oldId]);
      copied.order_item_id = itemIds[index];
      delete copied.order_revision_id;
      return copied;
    });
    var copiedAdjustments = sourceRevision.adjustment_order.map(function (oldId, index) {
      var copied = deepClone(sourceRevision.adjustments[oldId]);
      copied.order_price_adjustment_id = adjustmentIds[index];
      if (copied.order_item_id) {
        var itemIndex = sourceRevision.item_order.indexOf(copied.order_item_id);
        copied.order_item_id = itemIndex >= 0 ? itemIds[itemIndex] : null;
      }
      delete copied.order_revision_id;
      return copied;
    });
    var duplicateSnapshot = command.payload.order_refraction_snapshot || null;
    if (duplicateSnapshot && !isObject(duplicateSnapshot.reuse_acknowledgement)) {
      fail('VALIDATION_ERROR', 'Duplicated optical data requires explicit reuse_acknowledgement.');
    }
    var revisionInput = {
      order_revision_id: command.payload.order_revision_id,
      revision_number: 1,
      commercial_snapshot: deepClone(sourceRevision.commercial_snapshot),
      order_refraction_snapshot: duplicateSnapshot,
      totals: deepClone(sourceRevision.totals),
      items: copiedItems,
      adjustments: copiedAdjustments
    };
    var orderInput = {
      order_id: command.payload.order_id,
      order_number: command.payload.order_number,
      fulfilment_id: command.payload.fulfilment_id,
      handover_mode: command.payload.handover_mode || source.fulfilment.handover_mode,
      duplicated_from_order_id: source.order_id,
      revision: revisionInput
    };
    var duplicate = createOrderAggregate(state, command, orderInput, source.customer_id, null);
    return {
      entityKind: 'orders', entityId: duplicate.order_id,
      data: { order: deepClone(duplicate), source_order_id: source.order_id, revision: deepClone(duplicate.revisions[duplicate.active_revision_id]) },
      events: [event('ORDER', duplicate.order_id, 'ORDER_DUPLICATED', null, duplicate, null, { source_order_id: source.order_id })]
    };
  }

  function handleCancelOrder(state, command) {
    var order = orderByPayload(state, command);
    if (['DRAFT', 'CONFIRMED'].indexOf(order.lifecycle_status) === -1) {
      fail('INVALID_STATE_TRANSITION', 'Only DRAFT or CONFIRMED orders can be cancelled.', { order_id: order.order_id, status: order.lifecycle_status });
    }
    if (command.payload.confirmed !== true) fail('VALIDATION_ERROR', 'Order cancellation requires payload.confirmed=true.');
    var previous = deepClone(order);
    var reason = optionalText(command.payload.reason);
    order.cancellation_metadata = {
      cancelled_at: command.occurredAt,
      reason: reason,
      previous_status: order.lifecycle_status,
      actor: deepClone(command.actor)
    };
    order.lifecycle_status = 'CANCELLED';
    order.updated_at = command.occurredAt;
    incrementVersion(order, 'order');
    return {
      entityKind: 'orders', entityId: order.order_id,
      data: { order: deepClone(order), fulfilment: deepClone(order.fulfilment) },
      events: [event('ORDER', order.order_id, 'ORDER_CANCELLED', previous, order, reason)]
    };
  }

  var FULFILMENT_TRANSITIONS = Object.freeze({
    NOT_ORDERED: ['PARTIALLY_ORDERED', 'ORDERED', 'IN_PRODUCTION', 'READY_FOR_HANDOVER'],
    PARTIALLY_ORDERED: ['ORDERED', 'PARTIALLY_READY'],
    ORDERED: ['IN_PRODUCTION', 'PARTIALLY_READY', 'READY_FOR_HANDOVER'],
    IN_PRODUCTION: ['PARTIALLY_READY', 'READY_FOR_HANDOVER'],
    PARTIALLY_READY: ['READY_FOR_HANDOVER'],
    READY_FOR_HANDOVER: ['HANDED_OVER'],
    HANDED_OVER: []
  });

  var FULFILMENT_EVENTS = Object.freeze({
    PARTIALLY_ORDERED: 'PROCUREMENT_PARTIALLY_PLACED',
    ORDERED: 'PROCUREMENT_COMPLETED',
    IN_PRODUCTION: 'PRODUCTION_STARTED',
    PARTIALLY_READY: 'ORDER_PARTIALLY_READY',
    READY_FOR_HANDOVER: 'ORDER_READY',
    HANDED_OVER: 'HANDOVER_RECORDED'
  });

  function normalizeItemProgress(order, value, path) {
    var revision = order.revisions[order.confirmed_revision_id];
    var input = requiredObject(value, path);
    var expectedIds = revision.item_order.slice().sort();
    var actualIds = Object.keys(input).sort();
    if (canonicalStringify(expectedIds) !== canonicalStringify(actualIds)) {
      fail('VALIDATION_ERROR', 'item_progress must contain exactly every confirmed OrderItem ID.', {
        expected_item_ids: expectedIds,
        actual_item_ids: actualIds
      });
    }
    var result = {};
    expectedIds.forEach(function (itemId) {
      var progress = requiredObject(input[itemId], path + '.' + itemId);
      ['procurement_required', 'ordered', 'in_production', 'ready', 'quality_checked'].forEach(function (field) {
        if (typeof progress[field] !== 'boolean') fail('VALIDATION_ERROR', 'Structured item_progress boolean is required.', { item_id: itemId, field: field });
      });
      var configuredRequirement = revision.items[itemId].configuration_snapshot && revision.items[itemId].configuration_snapshot.procurement_required;
      if (typeof configuredRequirement === 'boolean' && configuredRequirement !== progress.procurement_required) {
        fail('VALIDATION_ERROR', 'item_progress procurement_required conflicts with frozen item configuration.', { item_id: itemId });
      }
      if (!progress.procurement_required && progress.ordered) fail('VALIDATION_ERROR', 'Non-procured item cannot be marked ordered.', { item_id: itemId });
      if (progress.procurement_required && (progress.in_production || progress.ready) && !progress.ordered) {
        fail('VALIDATION_ERROR', 'Procurement-required item must remain ordered before production/readiness.', { item_id: itemId });
      }
      if (progress.ready && !progress.quality_checked) fail('VALIDATION_ERROR', 'Ready item requires quality_checked.', { item_id: itemId });
      var previousProgress = order.fulfilment.item_progress && order.fulfilment.item_progress[itemId];
      if (previousProgress) {
        if (previousProgress.procurement_required !== progress.procurement_required) fail('IMMUTABLE_ENTITY', 'procurement_required is frozen with item progress.', { item_id: itemId });
        ['ordered', 'in_production', 'ready', 'quality_checked'].forEach(function (field) {
          if (previousProgress[field] === true && progress[field] !== true) {
            fail('INVALID_STATE_TRANSITION', 'Fulfilment item facts are monotone and cannot be reverted.', { item_id: itemId, field: field });
          }
        });
      }
      result[itemId] = {
        procurement_required: progress.procurement_required,
        ordered: progress.ordered,
        in_production: progress.in_production,
        ready: progress.ready,
        quality_checked: progress.quality_checked,
        evidence: cloneOptionalObject(progress.evidence, path + '.' + itemId + '.evidence')
      };
    });
    return result;
  }

  function assertFulfilmentProgressGuard(order, fromStatus, toStatus, progress) {
    var ids = Object.keys(progress);
    var required = ids.filter(function (id) { return progress[id].procurement_required; });
    var ordered = required.filter(function (id) { return progress[id].ordered; });
    var inProduction = ids.filter(function (id) { return progress[id].in_production; });
    var ready = ids.filter(function (id) { return progress[id].ready && progress[id].quality_checked; });
    if (toStatus === 'PARTIALLY_ORDERED' && !(ordered.length > 0 && ordered.length < required.length)) {
      fail('VALIDATION_ERROR', 'PARTIALLY_ORDERED requires some but not all procurement-required items ordered.');
    }
    if (toStatus === 'ORDERED' && !(required.length > 0 && ordered.length === required.length)) {
      fail('VALIDATION_ERROR', 'ORDERED requires every procurement-required item ordered.');
    }
    if (toStatus === 'IN_PRODUCTION' && !(ordered.length === required.length && inProduction.length > 0)) {
      fail('VALIDATION_ERROR', 'IN_PRODUCTION requires completed procurement and explicit production progress.');
    }
    if (toStatus === 'IN_PRODUCTION' && fromStatus === 'NOT_ORDERED' && required.length > 0) {
      fail('INVALID_STATE_TRANSITION', 'Direct in-house production from NOT_ORDERED is allowed only when no external procurement is required.');
    }
    if (toStatus === 'PARTIALLY_READY' && !(ready.length > 0 && ready.length < ids.length)) {
      fail('VALIDATION_ERROR', 'PARTIALLY_READY requires some but not all items ready and checked.');
    }
    if (toStatus === 'READY_FOR_HANDOVER') {
      if (ready.length !== ids.length) fail('VALIDATION_ERROR', 'READY_FOR_HANDOVER requires every item ready and quality-checked.');
      if (fromStatus === 'NOT_ORDERED' && required.length > 0) fail('INVALID_STATE_TRANSITION', 'Direct stock/service readiness is forbidden when procurement is required.');
    }
    if (toStatus === 'HANDED_OVER' && ready.length !== ids.length) {
      fail('VALIDATION_ERROR', 'HANDED_OVER requires the complete ready/quality-checked item projection.');
    }
  }

  function handleTransitionFulfilment(state, command) {
    var order = orderByPayload(state, command);
    if (order.lifecycle_status !== 'CONFIRMED') fail('INVALID_STATE_TRANSITION', 'Fulfilment can progress only for CONFIRMED orders.', { order_id: order.order_id });
    var fulfilment = order.fulfilment;
    var toStatus = enumValue(command.payload.fulfilment_status, Object.keys(FULFILMENT_TRANSITIONS), 'payload.fulfilment_status');
    var allowed = FULFILMENT_TRANSITIONS[fulfilment.fulfilment_status] || [];
    if (allowed.indexOf(toStatus) === -1) {
      fail('INVALID_STATE_TRANSITION', 'Fulfilment transition is not allowed.', {
        order_id: order.order_id,
        from: fulfilment.fulfilment_status,
        to: toStatus,
        allowed: allowed.slice()
      });
    }
    var evidence = deepClone(requiredObject(command.payload.evidence, 'payload.evidence'));
    if (Object.keys(evidence).length === 0) fail('VALIDATION_ERROR', 'Fulfilment transition requires non-empty evidence.');
    var progress = command.payload.item_progress !== undefined
      ? normalizeItemProgress(order, command.payload.item_progress, 'payload.item_progress')
      : (toStatus === 'HANDED_OVER' ? normalizeItemProgress(order, fulfilment.item_progress, 'fulfilment.item_progress') : null);
    if (!progress) fail('VALIDATION_ERROR', 'Fulfilment transition requires structured item_progress.');
    assertFulfilmentProgressGuard(order, fulfilment.fulfilment_status, toStatus, progress);
    var previousOrder = deepClone(order);
    var previousFulfilment = deepClone(fulfilment);
    fulfilment.fulfilment_status = toStatus;
    fulfilment.item_progress = progress;
    if (toStatus === 'READY_FOR_HANDOVER') fulfilment.readiness_at = command.occurredAt;
    if (toStatus === 'HANDED_OVER') {
      var handover = requiredObject(command.payload.handover, 'payload.handover');
      var handedOverAt = timestamp(handover.handed_over_at, 'payload.handover.handed_over_at');
      var mode = enumValue(handover.handover_mode, HANDOVER_MODES, 'payload.handover.handover_mode');
      if (mode === 'SHIPMENT' && (!isObject(handover.delivery_evidence) || Object.keys(handover.delivery_evidence).length === 0)) {
        fail('VALIDATION_ERROR', 'Shipment handover requires verified delivery_evidence.');
      }
      if (Date.parse(handedOverAt) < Date.parse(fulfilment.readiness_at || command.occurredAt)) {
        fail('VALIDATION_ERROR', 'Handover timestamp cannot precede readiness.', { handed_over_at: handedOverAt, readiness_at: fulfilment.readiness_at });
      }
      var recipientSnapshot = deepClone(requiredObject(handover.recipient_snapshot, 'payload.handover.recipient_snapshot'));
      if (Object.keys(recipientSnapshot).length === 0) fail('VALIDATION_ERROR', 'Handover recipient_snapshot cannot be empty.');
      fulfilment.handover_mode = mode;
      fulfilment.handed_over_at = handedOverAt;
      fulfilment.handover = {
        recipient_snapshot: recipientSnapshot,
        handed_over_at: handedOverAt,
        handover_mode: mode,
        delivery_evidence: cloneOptionalObject(handover.delivery_evidence, 'payload.handover.delivery_evidence')
      };
    }
    fulfilment.updated_at = command.occurredAt;
    incrementVersion(fulfilment, 'fulfilment');
    order.updated_at = command.occurredAt;
    incrementVersion(order, 'order');
    return {
      entityKind: 'orders', entityId: order.order_id,
      data: { order: deepClone(order), fulfilment: deepClone(fulfilment) },
      events: [event('FULFILMENT', fulfilment.fulfilment_id, FULFILMENT_EVENTS[toStatus], previousFulfilment, fulfilment, null, { evidence: evidence, order_id: order.order_id, previous_order_version: previousOrder.version })]
    };
  }

  function handleCloseOrder(state, command) {
    var order = orderByPayload(state, command);
    if (order.lifecycle_status !== 'CONFIRMED' || order.fulfilment.fulfilment_status !== 'HANDED_OVER') {
      fail('INVALID_STATE_TRANSITION', 'Order closure requires CONFIRMED + HANDED_OVER.', { order_id: order.order_id });
    }
    if (command.payload.no_open_operational_tasks !== true) fail('VALIDATION_ERROR', 'Closure requires explicit no_open_operational_tasks confirmation.');
    var previous = deepClone(order);
    order.lifecycle_status = 'CLOSED';
    order.closed_at = command.occurredAt;
    order.updated_at = command.occurredAt;
    incrementVersion(order, 'order');
    return {
      entityKind: 'orders', entityId: order.order_id,
      data: { order: deepClone(order) },
      events: [event('ORDER', order.order_id, 'ORDER_CLOSED', previous, order, command.payload.reason)]
    };
  }

  function assertDocumentRevisionUnique(state, type, relatedType, relatedId, revision, exceptId) {
    Object.keys(state.documents).forEach(function (id) {
      var existing = state.documents[id];
      if (id !== exceptId && existing.document_type === type && existing.related_entity_type === relatedType &&
          existing.related_entity_id === relatedId && existing.document_revision === revision) {
        fail('BUSINESS_NUMBER_RESERVED', 'Document revision is already reserved for this relation and type.', {
          existing_document_id: id,
          document_type: type,
          related_entity_id: relatedId,
          document_revision: revision
        });
      }
    });
  }

  function normalizeDocumentIdentity(state, input, forced) {
    input = requiredObject(input, 'document');
    forced = forced || {};
    var id = safeIdentifier(input.document_id, 'document.document_id');
    requireAbsent(state, 'documents', id, 'document');
    reserveTechnicalId(state, id, 'document', id, false);
    var type = enumValue(forced.document_type || input.document_type, [
      'ORDER_CONFIRMATION', 'INVOICE', 'INVOICE_CORRECTION', 'COST_ESTIMATE',
      'APPOINTMENT_CONFIRMATION', 'PRESCRIPTION', 'CANCELLATION', 'OTHER'
    ], 'document.document_type');
    var related = validateRelatedEntity(
      state,
      forced.related_entity_type || input.related_entity_type,
      forced.related_entity_id || input.related_entity_id
    );
    var sourceRevisionId = forced.source_revision_id || optionalText(input.source_revision_id);
    if (sourceRevisionId) {
      sourceRevisionId = safeIdentifier(sourceRevisionId, 'document.source_revision_id');
      var source = findRevision(state, sourceRevisionId);
      if (!source) fail('FOREIGN_KEY_NOT_FOUND', 'Document source revision does not exist.', { source_revision_id: sourceRevisionId });
      if (related.type === 'ORDER' && source.order.order_id !== related.id) {
        fail('VALIDATION_ERROR', 'Document source revision belongs to another order.', { document_id: id });
      }
      if (type === 'ORDER_CONFIRMATION' && source.revision.revision_status !== 'FROZEN') {
        fail('VALIDATION_ERROR', 'Order Confirmation requires a frozen source revision.', { source_revision_id: sourceRevisionId });
      }
    } else if (type === 'ORDER_CONFIRMATION') {
      fail('VALIDATION_ERROR', 'Order Confirmation requires source_revision_id.');
    }
    if (type === 'ORDER_CONFIRMATION') {
      if (related.type !== 'ORDER') fail('VALIDATION_ERROR', 'ORDER_CONFIRMATION must relate to an Order.', { related_entity_type: related.type });
      if (state.orders[related.id].lifecycle_status !== 'CONFIRMED') fail('INVALID_STATE_TRANSITION', 'New ORDER_CONFIRMATION requires a CONFIRMED Order.', { order_id: related.id });
    }
    if (type === 'COST_ESTIMATE') {
      if (related.type !== 'ORDER') fail('VALIDATION_ERROR', 'COST_ESTIMATE must relate to a Draft Order.', { related_entity_type: related.type });
      var estimateOrder = state.orders[related.id];
      if (estimateOrder.lifecycle_status !== 'DRAFT') fail('INVALID_STATE_TRANSITION', 'COST_ESTIMATE can be created only for a DRAFT Order.', { order_id: related.id });
      if (!sourceRevisionId || estimateOrder.active_revision_id !== sourceRevisionId) fail('VALIDATION_ERROR', 'COST_ESTIMATE requires the owning active OrderRevision.', { order_id: related.id });
    }
    if (type === 'APPOINTMENT_CONFIRMATION' && related.type !== 'APPOINTMENT') fail('VALIDATION_ERROR', 'APPOINTMENT_CONFIRMATION must relate to an Appointment.');
    if (type === 'PRESCRIPTION' && related.type !== 'REFRACTION') fail('VALIDATION_ERROR', 'PRESCRIPTION must relate to a Refraction.');
    if (type === 'CANCELLATION' && ['ORDER', 'APPOINTMENT'].indexOf(related.type) === -1) fail('VALIDATION_ERROR', 'CANCELLATION document must relate to an Order or Appointment.');
    var revision = integer(input.document_revision, 'document.document_revision', 1);
    assertDocumentRevisionUnique(state, type, related.type, related.id, revision, null);
    var supersedesId = optionalText(input.supersedes_document_id);
    var expectedPredecessor = null;
    Object.keys(state.documents).some(function (candidateId) {
      var candidate = state.documents[candidateId];
      if (candidate.document_type === type && candidate.related_entity_type === related.type && candidate.related_entity_id === related.id && candidate.document_revision === revision - 1) {
        expectedPredecessor = candidate;
        return true;
      }
      return false;
    });
    if (revision === 1 && supersedesId) fail('VALIDATION_ERROR', 'First Document revision cannot supersede another Document.', { document_id: id });
    if (revision > 1 && (!expectedPredecessor || supersedesId !== expectedPredecessor.document_id)) {
      fail('VALIDATION_ERROR', 'Document revisions require a gapless predecessor/supersession chain in the same scope.', {
        document_id: id,
        document_revision: revision,
        expected_predecessor_id: expectedPredecessor && expectedPredecessor.document_id
      });
    }
    var superseded = null;
    if (supersedesId) {
      supersedesId = safeIdentifier(supersedesId, 'document.supersedes_document_id');
      superseded = requireForeignEntity(state, 'documents', supersedesId, 'document.supersedes_document_id');
      if (superseded.content_status !== 'FINAL') fail('VALIDATION_ERROR', 'Only a final document can be superseded.', { document_id: supersedesId });
      if (superseded.superseded_by_document_id) fail('IMMUTABLE_ENTITY', 'Document has already been superseded.', { document_id: supersedesId });
      if (superseded.document_type !== type || superseded.related_entity_type !== related.type || superseded.related_entity_id !== related.id) {
        fail('VALIDATION_ERROR', 'Supersession relation must keep document type and business relation.', { document_id: id, supersedes: supersedesId });
      }
      if (revision <= superseded.document_revision) fail('VALIDATION_ERROR', 'Successor document revision must be higher.', { document_id: id });
    }
    return {
      document_id: id,
      document_number: reserveBusinessNumber(state, 'document', input.document_number, id, false),
      document_type: type,
      related_entity_type: related.type,
      related_entity_id: related.id,
      source_revision_id: sourceRevisionId,
      document_revision: revision,
      supersedes_document_id: supersedesId,
      superseded: superseded
    };
  }

  function buildDocument(state, command, input, forced, finalArtifact) {
    var identity = normalizeDocumentIdentity(state, input, forced);
    var document = {
      document_id: identity.document_id,
      document_number: identity.document_number,
      document_type: identity.document_type,
      related_entity_type: identity.related_entity_type,
      related_entity_id: identity.related_entity_id,
      source_revision_id: identity.source_revision_id,
      document_revision: identity.document_revision,
      content_status: finalArtifact ? 'FINAL' : 'DRAFT',
      delivery_status: 'NOT_SENT',
      storage_reference: finalArtifact ? requiredText(input.storage_reference, 'document.storage_reference') : null,
      content_hash: finalArtifact ? requiredText(input.content_hash, 'document.content_hash') : null,
      mime_type: finalArtifact ? requiredText(input.mime_type, 'document.mime_type') : null,
      created_at: command.occurredAt,
      finalized_at: finalArtifact ? command.occurredAt : null,
      supersedes_document_id: identity.supersedes_document_id,
      superseded_by_document_id: null,
      delivery_metadata: null,
      version: 1
    };
    state.documents[document.document_id] = document;
    if (identity.superseded && finalArtifact) {
      identity.superseded.superseded_by_document_id = document.document_id;
      incrementVersion(identity.superseded, 'document');
    }
    return document;
  }

  function createFinalDocument(state, command, input, forced) {
    return buildDocument(state, command, input, forced, true);
  }

  function appendDirectSupersessionAudit(events, state, document) {
    if (!document.supersedes_document_id) return;
    var superseded = state.documents[document.supersedes_document_id];
    var previous = deepClone(superseded);
    previous.superseded_by_document_id = null;
    previous.version = superseded.version - 1;
    events.push(event('DOCUMENT', superseded.document_id, 'DOCUMENT_SUPERSEDED', previous, superseded, null, {
      successor_document_id: document.document_id
    }));
  }

  function handleCreateDocument(state, command) {
    checkCreateVersion(command, 'documents', null);
    var input = command.payload.document || command.payload;
    var requestedType = requiredText(input.document_type, 'document.document_type').toUpperCase();
    if (requestedType === 'INVOICE' || requestedType === 'INVOICE_CORRECTION') {
      fail('INVALID_STATE_TRANSITION', 'Invoice documents can be created only atomically by invoice finalization.', { document_type: requestedType });
    }
    var document = buildDocument(state, command, input, null, false);
    var events = [event('DOCUMENT', document.document_id, 'DOCUMENT_DRAFT_CREATED', null, document)];
    return {
      entityKind: 'documents', entityId: document.document_id,
      data: { document: deepClone(document) },
      events: events
    };
  }

  function handleFinalizeDocument(state, command) {
    var id = safeIdentifier(command.payload.document_id, 'payload.document_id');
    var document = requireEntity(state, 'documents', id, 'payload.document_id');
    checkExpectedVersion(document.version, command, 'documents', id);
    if (document.document_type === 'INVOICE' || document.document_type === 'INVOICE_CORRECTION') {
      fail('INVALID_STATE_TRANSITION', 'Invoice documents can be finalized only atomically by invoice finalization.', { document_id: id });
    }
    if (document.content_status !== 'DRAFT') fail('IMMUTABLE_ENTITY', 'Final document content cannot be changed or finalized twice.', { document_id: id });
    var previous = deepClone(document);
    document.storage_reference = requiredText(command.payload.storage_reference, 'payload.storage_reference');
    document.content_hash = requiredText(command.payload.content_hash, 'payload.content_hash');
    document.mime_type = requiredText(command.payload.mime_type, 'payload.mime_type');
    document.content_status = 'FINAL';
    document.finalized_at = command.occurredAt;
    incrementVersion(document, 'document');
    var events = [event('DOCUMENT', id, 'DOCUMENT_FINALIZED', previous, document)];
    if (document.supersedes_document_id) {
      var superseded = requireForeignEntity(state, 'documents', document.supersedes_document_id, 'document.supersedes_document_id');
      if (superseded.content_status !== 'FINAL' || superseded.superseded_by_document_id) {
        fail('IMMUTABLE_ENTITY', 'Superseded document is no longer eligible for this final successor.', { document_id: superseded.document_id });
      }
      var supersededPrevious = deepClone(superseded);
      superseded.superseded_by_document_id = document.document_id;
      incrementVersion(superseded, 'document');
      events.push(event('DOCUMENT', superseded.document_id, 'DOCUMENT_SUPERSEDED', supersededPrevious, superseded, null, { successor_document_id: document.document_id }));
    }
    return {
      entityKind: 'documents', entityId: id,
      data: { document: deepClone(document) },
      events: events
    };
  }

  function normalizeInvoiceTaxProfileSnapshot(raw, path) {
    var snapshot = deepClone(requiredObject(raw, path));
    if (Object.keys(snapshot).length === 0) fail('VALIDATION_ERROR', 'InvoiceLine tax_profile_snapshot cannot be empty.', { path: path });
    snapshot.code = safeIdentifier(snapshot.code, path + '.code');
    snapshot.rate_basis_points = integer(snapshot.rate_basis_points, path + '.rate_basis_points', 0);
    if (snapshot.rate_basis_points > 10000) fail('VALIDATION_ERROR', 'Tax rate basis points must be between 0 and 10000.', { path: path + '.rate_basis_points', value: snapshot.rate_basis_points });
    return snapshot;
  }

  function normalizeInvoiceTaxSummary(raw, invoiceCurrency, totals, lines, lineOrder, path) {
    var input = requiredObject(raw, path);
    var allowedSummaryKeys = { currency: true, profiles: true, net_total_minor: true, tax_total_minor: true };
    Object.keys(input).forEach(function (key) {
      if (!allowedSummaryKeys[key]) fail('VALIDATION_ERROR', 'Unknown tax_summary field is not allowed in schema version 1.', { path: path + '.' + key });
    });
    var summaryCurrency = currency(input.currency, path + '.currency');
    if (summaryCurrency !== invoiceCurrency) fail('CURRENCY_MISMATCH', 'Invoice tax_summary currency differs from Invoice currency.', { path: path + '.currency' });
    var netTotal = minorUnits(input.net_total_minor, path + '.net_total_minor', false);
    var taxTotal = minorUnits(input.tax_total_minor, path + '.tax_total_minor', false);
    if (netTotal !== totals.subtotal_minor || taxTotal !== totals.tax_total_minor) {
      fail('VALIDATION_ERROR', 'Invoice tax_summary totals differ from Invoice totals.', { path: path, tax_summary_net_minor: netTotal, tax_summary_tax_minor: taxTotal });
    }
    var profileInputs = requiredArray(input.profiles, path + '.profiles');
    if (profileInputs.length === 0) fail('VALIDATION_ERROR', 'Invoice tax_summary requires at least one tax profile.', { path: path + '.profiles' });
    var profiles = [];
    var profilesByCode = {};
    var profileNet = 0;
    var profileTax = 0;
    profileInputs.forEach(function (rawProfile, index) {
      var profilePath = path + '.profiles[' + index + ']';
      var profileInput = requiredObject(rawProfile, profilePath);
      var allowedProfileKeys = { tax_profile: true, net_minor: true, tax_minor: true };
      Object.keys(profileInput).forEach(function (key) {
        if (!allowedProfileKeys[key]) fail('VALIDATION_ERROR', 'Unknown tax_summary profile field is not allowed in schema version 1.', { path: profilePath + '.' + key });
      });
      var profile = {
        tax_profile: safeIdentifier(profileInput.tax_profile, profilePath + '.tax_profile'),
        net_minor: minorUnits(profileInput.net_minor, profilePath + '.net_minor', false),
        tax_minor: minorUnits(profileInput.tax_minor, profilePath + '.tax_minor', false)
      };
      if (profilesByCode[profile.tax_profile]) fail('VALIDATION_ERROR', 'Invoice tax_summary tax profiles must be consolidated and unique.', { tax_profile: profile.tax_profile });
      profilesByCode[profile.tax_profile] = profile;
      profileNet = safeAdd(profileNet, profile.net_minor, path + '.profile_net_total');
      profileTax = safeAdd(profileTax, profile.tax_minor, path + '.profile_tax_total');
      profiles.push(profile);
    });
    if (profileNet !== netTotal || profileTax !== taxTotal) fail('VALIDATION_ERROR', 'Invoice tax_summary profile sums are inconsistent.', { path: path });

    var lineProfiles = {};
    lineOrder.forEach(function (lineId) {
      var line = lines[lineId];
      var code = line.tax_profile_snapshot.code;
      if (!lineProfiles[code]) lineProfiles[code] = { net_minor: 0, tax_minor: 0 };
      lineProfiles[code].net_minor = safeAdd(lineProfiles[code].net_minor, line.net_total_minor, path + '.line_profile_net');
      lineProfiles[code].tax_minor = safeAdd(lineProfiles[code].tax_minor, line.tax_total_minor, path + '.line_profile_tax');
    });
    if (canonicalStringify(Object.keys(lineProfiles).sort()) !== canonicalStringify(Object.keys(profilesByCode).sort())) {
      fail('VALIDATION_ERROR', 'Invoice tax_summary profile membership differs from InvoiceLine tax snapshots.', { path: path });
    }
    Object.keys(lineProfiles).forEach(function (code) {
      if (profilesByCode[code].net_minor !== lineProfiles[code].net_minor || profilesByCode[code].tax_minor !== lineProfiles[code].tax_minor) {
        fail('VALIDATION_ERROR', 'Invoice tax_summary profile totals differ from InvoiceLine tax snapshots.', { path: path, tax_profile: code });
      }
    });
    return { currency: summaryCurrency, profiles: profiles, net_total_minor: netTotal, tax_total_minor: taxTotal };
  }

  function initialInvoiceTaxValidation(invoice, path) {
    try {
      invoice.line_order.forEach(function (lineId) {
        var line = invoice.lines[lineId];
        if (!hasText(line.description_snapshot)) fail('VALIDATION_ERROR', 'InvoiceLine description_snapshot cannot be empty.', { line_id: lineId });
        normalizeInvoiceTaxProfileSnapshot(line.tax_profile_snapshot, path + '.lines.' + lineId + '.tax_profile_snapshot');
      });
      normalizeInvoiceTaxSummary(invoice.tax_summary, invoice.currency, {
        subtotal_minor: invoice.subtotal_minor,
        tax_total_minor: invoice.tax_total_minor
      }, invoice.lines, invoice.line_order, path + '.tax_summary');
    } catch (error) {
      if (error instanceof DomainError) {
        initialFailure('Persisted Invoice tax/description snapshots are structurally or arithmetically invalid.', {
          invoice_id: invoice.invoice_id,
          cause_code: error.code,
          cause_message: error.message,
          cause_details: error.details
        });
      }
      throw error;
    }
  }

  function normalizeInvoiceLine(state, invoiceId, customerId, invoiceCurrency, raw, index) {
    var path = 'invoice.lines[' + index + ']';
    var input = requiredObject(raw, path);
    var id = safeIdentifier(input.invoice_line_id, path + '.invoice_line_id');
    reserveTechnicalId(state, id, 'invoiceLine', invoiceId, false);
    var line = {
      invoice_line_id: id,
      invoice_id: invoiceId,
      line_number: requiredText(String(input.line_number), path + '.line_number'),
      source_order_id: input.source_order_id ? safeIdentifier(input.source_order_id, path + '.source_order_id') : null,
      source_order_revision_id: input.source_order_revision_id ? safeIdentifier(input.source_order_revision_id, path + '.source_order_revision_id') : null,
      source_order_item_id: input.source_order_item_id ? safeIdentifier(input.source_order_item_id, path + '.source_order_item_id') : null,
      description_snapshot: requiredText(input.description_snapshot, path + '.description_snapshot'),
      quantity: integer(input.quantity, path + '.quantity', 1),
      unit: requiredText(input.unit, path + '.unit'),
      unit_net_minor: minorUnits(input.unit_net_minor, path + '.unit_net_minor', false),
      tax_profile_snapshot: normalizeInvoiceTaxProfileSnapshot(input.tax_profile_snapshot, path + '.tax_profile_snapshot'),
      net_total_minor: minorUnits(input.net_total_minor, path + '.net_total_minor', false),
      tax_total_minor: minorUnits(input.tax_total_minor, path + '.tax_total_minor', false),
      gross_total_minor: minorUnits(input.gross_total_minor, path + '.gross_total_minor', false),
      currency: invoiceCurrency
    };
    if (safeMultiply(line.quantity, line.unit_net_minor, path + '.net_total_minor') !== line.net_total_minor) {
      fail('VALIDATION_ERROR', 'Invoice line quantity * unit_net_minor must equal net_total_minor.', { invoice_line_id: id });
    }
    if (safeAdd(line.net_total_minor, line.tax_total_minor, path + '.gross_total_minor') !== line.gross_total_minor) {
      fail('VALIDATION_ERROR', 'Invoice line net + tax must equal gross.', { invoice_line_id: id });
    }
    if (line.source_order_revision_id && !line.source_order_id) fail('VALIDATION_ERROR', 'source_order_revision_id requires source_order_id.', { invoice_line_id: id });
    if (line.source_order_item_id && !line.source_order_revision_id) fail('VALIDATION_ERROR', 'source_order_item_id requires source_order_revision_id.', { invoice_line_id: id });
    if (line.source_order_id) {
      var order = requireForeignEntity(state, 'orders', line.source_order_id, path + '.source_order_id');
      if (order.customer_id !== customerId) fail('VALIDATION_ERROR', 'Invoice line order belongs to another customer.', { invoice_line_id: id });
      if (line.source_order_revision_id) {
        if (!own(order.revisions, line.source_order_revision_id)) fail('FOREIGN_KEY_NOT_FOUND', 'Invoice line revision is not owned by source order.', { invoice_line_id: id });
        var revision = order.revisions[line.source_order_revision_id];
        if (line.source_order_item_id && !own(revision.items, line.source_order_item_id)) {
          fail('FOREIGN_KEY_NOT_FOUND', 'Invoice line item is not owned by source revision.', { invoice_line_id: id });
        }
      }
    }
    return line;
  }

  function normalizeInvoice(state, command, raw, correction) {
    var input = requiredObject(raw, 'payload.invoice');
    var id = safeIdentifier(input.invoice_id, 'payload.invoice.invoice_id');
    requireAbsent(state, 'invoices', id, 'invoice');
    reserveTechnicalId(state, id, 'invoice', id, false);
    var customer = requireForeignEntity(state, 'customers', input.customer_id, 'payload.invoice.customer_id');
    var invoiceCurrency = currency(input.currency, 'payload.invoice.currency');
    var totals = {
      subtotal_minor: minorUnits(input.subtotal_minor, 'payload.invoice.subtotal_minor', false),
      tax_total_minor: minorUnits(input.tax_total_minor, 'payload.invoice.tax_total_minor', false),
      grand_total_minor: minorUnits(input.grand_total_minor, 'payload.invoice.grand_total_minor', false)
    };
    if (safeAdd(totals.subtotal_minor, totals.tax_total_minor, 'invoice.grand_total_minor') !== totals.grand_total_minor) fail('VALIDATION_ERROR', 'Invoice subtotal + tax must equal grand total.');
    var lineInputs = requiredArray(input.lines, 'payload.invoice.lines');
    if (lineInputs.length === 0) fail('VALIDATION_ERROR', 'Invoice requires at least one line.');
    var lines = {};
    var lineOrder = [];
    var lineNumbers = {};
    var sumNet = 0;
    var sumTax = 0;
    var sumGross = 0;
    lineInputs.forEach(function (rawLine, index) {
      var line = normalizeInvoiceLine(state, id, customer.customer_id, invoiceCurrency, rawLine, index);
      if (own(lines, line.invoice_line_id)) fail('VALIDATION_ERROR', 'Duplicate invoice line technical ID.', { id: line.invoice_line_id });
      if (lineNumbers[line.line_number]) fail('VALIDATION_ERROR', 'Duplicate invoice line_number.', { line_number: line.line_number });
      lines[line.invoice_line_id] = line;
      lineOrder.push(line.invoice_line_id);
      lineNumbers[line.line_number] = true;
      sumNet = safeAdd(sumNet, line.net_total_minor, 'invoice.sumNet');
      sumTax = safeAdd(sumTax, line.tax_total_minor, 'invoice.sumTax');
      sumGross = safeAdd(sumGross, line.gross_total_minor, 'invoice.sumGross');
    });
    if (sumNet !== totals.subtotal_minor || sumTax !== totals.tax_total_minor || sumGross !== totals.grand_total_minor) {
      fail('VALIDATION_ERROR', 'Invoice line sums do not match invoice totals.', {
        lineSums: { subtotal_minor: sumNet, tax_total_minor: sumTax, grand_total_minor: sumGross },
        invoiceTotals: totals
      });
    }
    var taxSummary = normalizeInvoiceTaxSummary(input.tax_summary, invoiceCurrency, totals, lines, lineOrder, 'payload.invoice.tax_summary');
    var invoiceNumber = reserveBusinessNumber(state, 'invoice', input.invoice_number, id, false);
    var invoice = {
      invoice_id: id,
      invoice_number: invoiceNumber,
      customer_id: customer.customer_id,
      billing_party_id: input.billing_party_id ? safeIdentifier(input.billing_party_id, 'payload.invoice.billing_party_id') : null,
      invoice_status: 'DRAFT',
      issue_date: optionalText(input.issue_date),
      service_period_or_date: requiredText(input.service_period_or_date, 'payload.invoice.service_period_or_date'),
      currency: invoiceCurrency,
      issuer_snapshot: deepClone(requiredObject(input.issuer_snapshot, 'payload.invoice.issuer_snapshot')),
      billing_party_snapshot: deepClone(requiredObject(input.billing_party_snapshot, 'payload.invoice.billing_party_snapshot')),
      tax_summary: taxSummary,
      subtotal_minor: totals.subtotal_minor,
      tax_total_minor: totals.tax_total_minor,
      grand_total_minor: totals.grand_total_minor,
      numbering_profile_id: input.numbering_profile_id ? safeIdentifier(input.numbering_profile_id, 'payload.invoice.numbering_profile_id') : null,
      lines: lines,
      line_order: lineOrder,
      correction_of_invoice_id: correction ? correction.original_invoice_id : null,
      correction_relation_id: correction ? correction.relation_id : null,
      original_invoice_version_at_creation: correction ? correction.original_version : null,
      finalized_at: null,
      final_document_id: null,
      created_at: command.occurredAt,
      updated_at: command.occurredAt,
      version: 1
    };
    state.invoices[id] = invoice;
    state.paymentLedgers[id] = {
      invoice_id: id,
      version: 0,
      currency: invoiceCurrency,
      invoice_total_minor: totals.grand_total_minor,
      paid_minor: 0,
      refunded_minor: 0,
      settled_minor: 0,
      outstanding_minor: totals.grand_total_minor,
      payment_status: totals.grand_total_minor === 0 ? 'POLICY_REQUIRED' : 'UNPAID'
    };
    return invoice;
  }

  function handleCreateInvoice(state, command) {
    checkCreateVersion(command, 'invoices', null);
    var invoice = normalizeInvoice(state, command, command.payload.invoice || command.payload, null);
    return {
      entityKind: 'invoices', entityId: invoice.invoice_id,
      data: { invoice: deepClone(invoice), payment_ledger: deepClone(state.paymentLedgers[invoice.invoice_id]) },
      events: [event('INVOICE', invoice.invoice_id, 'INVOICE_DRAFT_CREATED', null, invoice)]
    };
  }

  function finalizeInvoice(state, command, correctionOnly) {
    var id = safeIdentifier(command.payload.invoice_id, 'payload.invoice_id');
    var invoice = requireEntity(state, 'invoices', id, 'payload.invoice_id');
    checkExpectedVersion(invoice.version, command, 'invoices', id);
    if (invoice.invoice_status !== 'DRAFT') fail('IMMUTABLE_ENTITY', 'Only a DRAFT invoice can be finalized.', { invoice_id: id });
    if (correctionOnly && !invoice.correction_of_invoice_id) fail('VALIDATION_ERROR', 'FINALIZE_INVOICE_CORRECTION requires a correction invoice.', { invoice_id: id });
    if (invoice.grand_total_minor === 0) {
      fail('ZERO_TOTAL_POLICY_REQUIRED', 'Zero-total invoice finalization is blocked until billing policy O-11 is configured.', { invoice_id: id });
    }
    if (!invoice.numbering_profile_id || command.payload.numbering_profile_approved !== true) {
      fail('BILLING_CONFIGURATION_REQUIRED', 'Invoice finalization requires an explicitly approved external numbering profile.', {
        invoice_id: id,
        numbering_profile_id: invoice.numbering_profile_id
      });
    }
    if (!invoice.issue_date) fail('VALIDATION_ERROR', 'Invoice finalization requires issue_date.', { invoice_id: id });
    if (Object.keys(invoice.issuer_snapshot).length === 0 || Object.keys(invoice.billing_party_snapshot).length === 0 || Object.keys(invoice.tax_summary).length === 0) {
      fail('VALIDATION_ERROR', 'Issuer, BillingParty and tax snapshots must be structurally non-empty before finalization.', { invoice_id: id });
    }
    var number = reserveBusinessNumber(state, 'invoice', command.payload.invoice_number, id, true);
    if (!number) fail('BILLING_CONFIGURATION_REQUIRED', 'Final invoice number must be supplied by an approved external numbering profile.', { invoice_id: id });
    if (invoice.invoice_number && normalizeBusinessNumber(invoice.invoice_number, 'invoice.invoice_number') !== normalizeBusinessNumber(number, 'payload.invoice_number')) {
      fail('IMMUTABLE_ENTITY', 'Previously reserved invoice number cannot be changed.', { invoice_id: id });
    }
    var previous = deepClone(invoice);
    invoice.invoice_number = number;
    invoice.invoice_status = 'FINALIZED';
    invoice.finalized_at = command.occurredAt;
    invoice.updated_at = command.occurredAt;
    incrementVersion(invoice, 'invoice');
    var documentType = invoice.correction_of_invoice_id ? 'INVOICE_CORRECTION' : 'INVOICE';
    var document = createFinalDocument(state, command, requiredObject(command.payload.document, 'payload.document'), {
      document_type: documentType,
      related_entity_type: 'INVOICE',
      related_entity_id: invoice.invoice_id,
      source_revision_id: null
    });
    invoice.final_document_id = document.document_id;
    var events = [
      event('INVOICE', invoice.invoice_id, 'INVOICE_FINALIZED', previous, invoice, null, { invoice_number: number }),
      event('DOCUMENT', document.document_id, 'DOCUMENT_FINALIZED', null, document)
    ];
    appendDirectSupersessionAudit(events, state, document);
    var original = null;
    var relation = null;
    if (invoice.correction_of_invoice_id) {
      original = requireForeignEntity(state, 'invoices', invoice.correction_of_invoice_id, 'invoice.correction_of_invoice_id');
      if (original.version !== invoice.original_invoice_version_at_creation) {
        fail('CONCURRENT_MODIFICATION', 'Original invoice changed after correction draft creation.', {
          original_invoice_id: original.invoice_id,
          expectedVersion: invoice.original_invoice_version_at_creation,
          actualVersion: original.version
        });
      }
      if (original.invoice_status !== 'FINALIZED') fail('INVALID_STATE_TRANSITION', 'Correction can finalize only against a FINALIZED original invoice.', { original_invoice_id: original.invoice_id });
      var originalPrevious = deepClone(original);
      original.invoice_status = 'CORRECTED';
      original.updated_at = command.occurredAt;
      incrementVersion(original, 'invoice');
      relation = requireForeignEntity(state, 'correctionRelations', invoice.correction_relation_id, 'invoice.correction_relation_id');
      relation.status = 'FINALIZED';
      relation.finalized_at = command.occurredAt;
      incrementVersion(relation, 'correctionRelation');
      events.push(event('INVOICE', original.invoice_id, 'INVOICE_CORRECTED', originalPrevious, original, relation.reason, { correction_invoice_id: invoice.invoice_id }));
    }
    return {
      entityKind: 'invoices', entityId: invoice.invoice_id,
      data: { invoice: deepClone(invoice), document: deepClone(document), original_invoice: deepClone(original), correction_relation: deepClone(relation) },
      events: events
    };
  }

  function handleFinalizeInvoice(state, command) {
    return finalizeInvoice(state, command, false);
  }

  function handleFinalizeInvoiceCorrection(state, command) {
    return finalizeInvoice(state, command, true);
  }

  function handleCreateInvoiceCorrection(state, command) {
    var originalId = safeIdentifier(command.payload.original_invoice_id, 'payload.original_invoice_id');
    var original = requireEntity(state, 'invoices', originalId, 'payload.original_invoice_id');
    checkExpectedVersion(original.version, command, 'invoices', originalId);
    if (original.invoice_status !== 'FINALIZED') fail('INVALID_STATE_TRANSITION', 'Correction draft requires a FINALIZED original invoice.', { original_invoice_id: originalId });
    var existingRelation = Object.keys(state.correctionRelations).find(function (relationId) {
      return state.correctionRelations[relationId].original_invoice_id === originalId;
    });
    if (existingRelation) fail('INVALID_STATE_TRANSITION', 'Original invoice already has a correction workflow.', { original_invoice_id: originalId, relation_id: existingRelation });
    var relationId = safeIdentifier(command.payload.relation_id, 'payload.relation_id');
    requireAbsent(state, 'correctionRelations', relationId, 'invoiceCorrectionRelation');
    reserveTechnicalId(state, relationId, 'invoiceCorrectionRelation', relationId, false);
    var invoiceInput = requiredObject(command.payload.invoice, 'payload.invoice');
    if (invoiceInput.customer_id !== original.customer_id) fail('VALIDATION_ERROR', 'Correction invoice must retain customer_id.', { original_invoice_id: originalId });
    if (currency(invoiceInput.currency, 'payload.invoice.currency') !== original.currency) fail('CURRENCY_MISMATCH', 'Correction invoice must use original invoice currency.');
    var reason = requiredText(command.payload.reason || invoiceInput.reason, 'payload.reason');
    var correctionType = enumValue(command.payload.correction_type || 'REPLACEMENT', ['REPLACEMENT', 'CREDIT', 'CANCELLATION', 'OTHER'], 'payload.correction_type');
    var correction = normalizeInvoice(state, command, invoiceInput, {
      original_invoice_id: originalId,
      relation_id: relationId,
      original_version: original.version
    });
    var relation = {
      invoice_correction_relation_id: relationId,
      original_invoice_id: originalId,
      correction_invoice_id: correction.invoice_id,
      correction_type: correctionType,
      reason: reason,
      created_by: deepClone(command.actor),
      created_at: command.occurredAt,
      finalized_at: null,
      status: 'DRAFT',
      version: 1
    };
    state.correctionRelations[relationId] = relation;
    return {
      entityKind: 'invoices', entityId: correction.invoice_id,
      data: { invoice: deepClone(correction), original_invoice: deepClone(original), correction_relation: deepClone(relation) },
      events: [event('INVOICE', correction.invoice_id, 'INVOICE_CORRECTION_DRAFT_CREATED', null, correction, reason, { original_invoice_id: originalId, relation_id: relationId })]
    };
  }

  function paymentReferenceExists(state, collection, invoiceId, source, reference) {
    if (!reference) return false;
    return Object.keys(collection).some(function (id) {
      var transaction = collection[id];
      return transaction.invoice_id === invoiceId && transaction.source === source && transaction.reference === reference;
    });
  }

  function updatePaymentLedger(state, invoiceId) {
    var invoice = requireEntity(state, 'invoices', invoiceId, 'invoice_id');
    var current = requireEntity(state, 'paymentLedgers', invoiceId, 'invoice_id');
    var projection = derivePaymentProjection(invoice, state.payments, state.refunds);
    state.paymentLedgers[invoiceId] = {
      invoice_id: invoiceId,
      version: safeAdd(current.version, 1, 'paymentLedger.version'),
      currency: projection.currency,
      invoice_total_minor: projection.invoice_total_minor,
      paid_minor: projection.paid_minor,
      refunded_minor: projection.refunded_minor,
      settled_minor: projection.settled_minor,
      outstanding_minor: projection.outstanding_minor,
      payment_status: projection.payment_status
    };
    return state.paymentLedgers[invoiceId];
  }

  function requirePayableInvoiceAndLedger(state, command, invoiceId, allowCorrected) {
    var invoice = requireForeignEntity(state, 'invoices', invoiceId, 'transaction.invoice_id');
    if (invoice.invoice_status !== 'FINALIZED' && !(allowCorrected && invoice.invoice_status === 'CORRECTED')) {
      fail('INVALID_STATE_TRANSITION', 'Ledger transaction requires an eligible finalized invoice.', {
        invoice_id: invoiceId,
        invoice_status: invoice.invoice_status
      });
    }
    var ledger = requireForeignEntity(state, 'paymentLedgers', invoiceId, 'transaction.invoice_id');
    checkExpectedVersion(ledger.version, command, 'paymentLedgers', invoiceId);
    return { invoice: invoice, ledger: ledger };
  }

  function normalizeLedgerTransactionCommon(input, prefix, idField, command) {
    var id = safeIdentifier(input[idField], 'payload.' + prefix + '.' + idField);
    var amount = minorUnits(input.amount_minor, 'payload.' + prefix + '.amount_minor', false);
    if (amount <= 0) fail('INVALID_MONEY_AMOUNT', 'Payment/refund amount must be greater than zero.', { path: 'payload.' + prefix + '.amount_minor', value: amount });
    return {
      id: id,
      invoice_id: safeIdentifier(input.invoice_id, 'payload.' + prefix + '.invoice_id'),
      amount_minor: amount,
      currency: currency(input.currency, 'payload.' + prefix + '.currency'),
      occurred_at: input.occurred_at ? timestamp(input.occurred_at, 'payload.' + prefix + '.occurred_at') : command.occurredAt,
      method: requiredText(input.method, 'payload.' + prefix + '.method'),
      reference: optionalText(input.reference),
      source: requiredText(input.source, 'payload.' + prefix + '.source')
    };
  }

  function handleRecordPayment(state, command) {
    var input = requiredObject(command.payload.payment, 'payload.payment');
    var common = normalizeLedgerTransactionCommon(input, 'payment', 'payment_id', command);
    var aggregate = requirePayableInvoiceAndLedger(state, command, common.invoice_id, false);
    if (common.currency !== aggregate.invoice.currency) fail('CURRENCY_MISMATCH', 'Payment currency differs from invoice currency.', { invoice_id: common.invoice_id });
    requireAbsent(state, 'payments', common.id, 'payment');
    reserveTechnicalId(state, common.id, 'payment', common.id, false);
    if (paymentReferenceExists(state, state.payments, common.invoice_id, common.source, common.reference)) {
      fail('PAYMENT_REFERENCE_RESERVED', 'Payment source/reference has already been recorded.', { invoice_id: common.invoice_id, reference: common.reference });
    }
    var payment = {
      payment_id: common.id,
      invoice_id: common.invoice_id,
      amount_minor: common.amount_minor,
      currency: common.currency,
      occurred_at: common.occurred_at,
      method: common.method,
      reference: common.reference,
      source: common.source,
      created_by: deepClone(command.actor),
      reversal_of_payment_id: null,
      reason: null,
      idempotency_key: command.commandId,
      created_at: command.occurredAt,
      version: 1
    };
    state.payments[payment.payment_id] = payment;
    var ledger = updatePaymentLedger(state, payment.invoice_id);
    return {
      entityKind: 'payments', entityId: payment.payment_id,
      data: { payment: deepClone(payment), payment_ledger: deepClone(ledger) },
      events: [event('PAYMENT', payment.payment_id, 'PAYMENT_RECORDED', null, payment, null, { invoice_id: payment.invoice_id, ledger_version: ledger.version })]
    };
  }

  function unreversedPaymentAmount(state, paymentId) {
    var original = requireForeignEntity(state, 'payments', paymentId, 'reversal_of_payment_id');
    if (original.reversal_of_payment_id) fail('VALIDATION_ERROR', 'A reversal transaction cannot itself be reversed as an original payment.', { payment_id: paymentId });
    var reversed = 0;
    Object.keys(state.payments).forEach(function (id) {
      if (state.payments[id].reversal_of_payment_id === paymentId) reversed = safeAdd(reversed, state.payments[id].amount_minor, 'payment.reversed_minor');
    });
    return { original: original, remaining: safeAdd(original.amount_minor, -reversed, 'payment.remaining_minor') };
  }

  function netRefundAmountForPayment(state, paymentId) {
    var total = 0;
    Object.keys(state.refunds).forEach(function (id) {
      var refund = state.refunds[id];
      if (refund.payment_id === paymentId) {
        total = safeAdd(total, refund.reversal_of_refund_id ? -refund.amount_minor : refund.amount_minor, 'refund.payment_allocation');
      }
    });
    return total;
  }

  function handleReversePayment(state, command) {
    var input = requiredObject(command.payload.payment, 'payload.payment');
    var common = normalizeLedgerTransactionCommon(input, 'payment', 'payment_id', command);
    var originalId = safeIdentifier(input.reversal_of_payment_id, 'payload.payment.reversal_of_payment_id');
    var reversalTarget = unreversedPaymentAmount(state, originalId);
    if (reversalTarget.original.invoice_id !== common.invoice_id) fail('VALIDATION_ERROR', 'Payment reversal invoice differs from original.', { payment_id: originalId });
    var aggregate = requirePayableInvoiceAndLedger(state, command, common.invoice_id, true);
    if (common.currency !== aggregate.invoice.currency || common.currency !== reversalTarget.original.currency) fail('CURRENCY_MISMATCH', 'Payment reversal currency differs from source.');
    if (common.amount_minor > reversalTarget.remaining) fail('PAYMENT_DATA_INCONSISTENCY', 'Payment reversal exceeds unreversed original amount.', { remaining_minor: reversalTarget.remaining });
    var allocatedRefund = netRefundAmountForPayment(state, originalId);
    var remainingAfterReversal = safeAdd(reversalTarget.remaining, -common.amount_minor, 'payment.remaining_after_reversal');
    if (remainingAfterReversal < allocatedRefund) {
      fail('PAYMENT_DATA_INCONSISTENCY', 'Payment reversal would orphan an allocated refund.', {
        payment_id: originalId,
        remaining_after_reversal_minor: remainingAfterReversal,
        allocated_refund_minor: allocatedRefund
      });
    }
    requireAbsent(state, 'payments', common.id, 'payment');
    reserveTechnicalId(state, common.id, 'payment', common.id, false);
    if (paymentReferenceExists(state, state.payments, common.invoice_id, common.source, common.reference)) {
      fail('PAYMENT_REFERENCE_RESERVED', 'Payment source/reference has already been recorded.', { invoice_id: common.invoice_id, reference: common.reference });
    }
    var reason = requiredText(input.reason, 'payload.payment.reason');
    var reversal = {
      payment_id: common.id,
      invoice_id: common.invoice_id,
      amount_minor: common.amount_minor,
      currency: common.currency,
      occurred_at: common.occurred_at,
      method: common.method,
      reference: common.reference,
      source: common.source,
      created_by: deepClone(command.actor),
      reversal_of_payment_id: originalId,
      reason: reason,
      idempotency_key: command.commandId,
      created_at: command.occurredAt,
      version: 1
    };
    state.payments[reversal.payment_id] = reversal;
    var ledger = updatePaymentLedger(state, reversal.invoice_id);
    return {
      entityKind: 'payments', entityId: reversal.payment_id,
      data: { payment: deepClone(reversal), payment_ledger: deepClone(ledger) },
      events: [event('PAYMENT', reversal.payment_id, 'PAYMENT_REVERSED', null, reversal, reason, { original_payment_id: originalId, ledger_version: ledger.version })]
    };
  }

  function handleRecordRefund(state, command) {
    var input = requiredObject(command.payload.refund, 'payload.refund');
    var common = normalizeLedgerTransactionCommon(input, 'refund', 'refund_id', command);
    var aggregate = requirePayableInvoiceAndLedger(state, command, common.invoice_id, false);
    if (common.currency !== aggregate.invoice.currency) fail('CURRENCY_MISMATCH', 'Refund currency differs from invoice currency.', { invoice_id: common.invoice_id });
    var paymentId = input.payment_id ? safeIdentifier(input.payment_id, 'payload.refund.payment_id') : null;
    if (paymentId) {
      var payment = requireForeignEntity(state, 'payments', paymentId, 'payload.refund.payment_id');
      if (payment.invoice_id !== common.invoice_id || payment.reversal_of_payment_id) fail('VALIDATION_ERROR', 'Refund payment relation is invalid.', { payment_id: paymentId });
      var paymentAvailability = unreversedPaymentAmount(state, paymentId);
      var refundsForPayment = netRefundAmountForPayment(state, paymentId);
      if (safeAdd(refundsForPayment, common.amount_minor, 'refund.payment_total') > paymentAvailability.remaining) fail('REFUND_EXCEEDS_PAID', 'Refund exceeds selected net unreversed payment.', { payment_id: paymentId });
    }
    if (common.amount_minor > aggregate.ledger.settled_minor) {
      fail('REFUND_EXCEEDS_PAID', 'Refund exceeds currently settled invoice amount.', { settled_minor: aggregate.ledger.settled_minor });
    }
    requireAbsent(state, 'refunds', common.id, 'refund');
    reserveTechnicalId(state, common.id, 'refund', common.id, false);
    if (paymentReferenceExists(state, state.refunds, common.invoice_id, common.source, common.reference)) {
      fail('PAYMENT_REFERENCE_RESERVED', 'Refund source/reference has already been recorded.', { invoice_id: common.invoice_id, reference: common.reference });
    }
    var reason = requiredText(input.reason, 'payload.refund.reason');
    var refund = {
      refund_id: common.id,
      invoice_id: common.invoice_id,
      payment_id: paymentId,
      amount_minor: common.amount_minor,
      currency: common.currency,
      occurred_at: common.occurred_at,
      method: common.method,
      reference: common.reference,
      source: common.source,
      reason: reason,
      created_by: deepClone(command.actor),
      reversal_of_refund_id: null,
      idempotency_key: command.commandId,
      created_at: command.occurredAt,
      version: 1
    };
    state.refunds[refund.refund_id] = refund;
    var ledger = updatePaymentLedger(state, refund.invoice_id);
    return {
      entityKind: 'refunds', entityId: refund.refund_id,
      data: { refund: deepClone(refund), payment_ledger: deepClone(ledger) },
      events: [event('REFUND', refund.refund_id, 'REFUND_RECORDED', null, refund, reason, { invoice_id: refund.invoice_id, ledger_version: ledger.version })]
    };
  }

  function unreversedRefundAmount(state, refundId) {
    var original = requireForeignEntity(state, 'refunds', refundId, 'reversal_of_refund_id');
    if (original.reversal_of_refund_id) fail('VALIDATION_ERROR', 'A refund reversal cannot itself be used as original.', { refund_id: refundId });
    var reversed = 0;
    Object.keys(state.refunds).forEach(function (id) {
      if (state.refunds[id].reversal_of_refund_id === refundId) reversed = safeAdd(reversed, state.refunds[id].amount_minor, 'refund.reversed_minor');
    });
    return { original: original, remaining: safeAdd(original.amount_minor, -reversed, 'refund.remaining_minor') };
  }

  function handleReverseRefund(state, command) {
    var input = requiredObject(command.payload.refund, 'payload.refund');
    var common = normalizeLedgerTransactionCommon(input, 'refund', 'refund_id', command);
    var originalId = safeIdentifier(input.reversal_of_refund_id, 'payload.refund.reversal_of_refund_id');
    var target = unreversedRefundAmount(state, originalId);
    if (target.original.invoice_id !== common.invoice_id) fail('VALIDATION_ERROR', 'Refund reversal invoice differs from original.', { refund_id: originalId });
    var aggregate = requirePayableInvoiceAndLedger(state, command, common.invoice_id, true);
    if (common.currency !== aggregate.invoice.currency || common.currency !== target.original.currency) fail('CURRENCY_MISMATCH', 'Refund reversal currency differs from source.');
    if (common.amount_minor > target.remaining) fail('PAYMENT_DATA_INCONSISTENCY', 'Refund reversal exceeds unreversed original amount.', { remaining_minor: target.remaining });
    requireAbsent(state, 'refunds', common.id, 'refund');
    reserveTechnicalId(state, common.id, 'refund', common.id, false);
    if (paymentReferenceExists(state, state.refunds, common.invoice_id, common.source, common.reference)) {
      fail('PAYMENT_REFERENCE_RESERVED', 'Refund source/reference has already been recorded.', { invoice_id: common.invoice_id, reference: common.reference });
    }
    var reason = requiredText(input.reason, 'payload.refund.reason');
    var reversal = {
      refund_id: common.id,
      invoice_id: common.invoice_id,
      payment_id: target.original.payment_id,
      amount_minor: common.amount_minor,
      currency: common.currency,
      occurred_at: common.occurred_at,
      method: common.method,
      reference: common.reference,
      source: common.source,
      reason: reason,
      created_by: deepClone(command.actor),
      reversal_of_refund_id: originalId,
      idempotency_key: command.commandId,
      created_at: command.occurredAt,
      version: 1
    };
    state.refunds[reversal.refund_id] = reversal;
    var ledger = updatePaymentLedger(state, reversal.invoice_id);
    return {
      entityKind: 'refunds', entityId: reversal.refund_id,
      data: { refund: deepClone(reversal), payment_ledger: deepClone(ledger) },
      events: [event('REFUND', reversal.refund_id, 'REFUND_REVERSED', null, reversal, reason, { original_refund_id: originalId, ledger_version: ledger.version })]
    };
  }

  var HANDLERS = {};
  HANDLERS.CREATE_CUSTOMER = handleCreateCustomer;
  HANDLERS.UPDATE_CUSTOMER = handleUpdateCustomer;
  HANDLERS.ARCHIVE_CUSTOMER = handleArchiveCustomer;
  HANDLERS.CREATE_APPOINTMENT = handleCreateAppointment;
  HANDLERS.REQUEST_APPOINTMENT = handleCreateAppointment;
  HANDLERS.CONFIRM_APPOINTMENT = handleConfirmAppointment;
  HANDLERS.RESCHEDULE_APPOINTMENT = handleRescheduleAppointment;
  HANDLERS.CANCEL_APPOINTMENT = handleCancelAppointment;
  HANDLERS.NO_SHOW_APPOINTMENT = handleNoShowAppointment;
  HANDLERS.MARK_APPOINTMENT_NO_SHOW = handleNoShowAppointment;
  HANDLERS.CHECK_IN_APPOINTMENT = handleCheckInAppointment;
  HANDLERS.START_APPOINTMENT = handleStartAppointment;
  HANDLERS.COMPLETE_APPOINTMENT = handleCompleteAppointment;
  HANDLERS.ADD_REFRACTION_VERSION = handleAddRefractionVersion;
  HANDLERS.CREATE_ORDER = handleCreateOrder;
  HANDLERS.CREATE_ORDER_FROM_APPOINTMENT = handleCreateOrderFromAppointment;
  HANDLERS.SAVE_ORDER_DRAFT = handleSaveOrderDraft;
  HANDLERS.CONFIRM_ORDER = handleConfirmOrder;
  HANDLERS.REVISE_CONFIRMED_ORDER = handleReviseConfirmedOrder;
  HANDLERS.DUPLICATE_ORDER = handleDuplicateOrder;
  HANDLERS.CANCEL_ORDER = handleCancelOrder;
  HANDLERS.CLOSE_ORDER = handleCloseOrder;
  HANDLERS.TRANSITION_FULFILMENT = handleTransitionFulfilment;
  HANDLERS.SET_FULFILMENT_STATUS = handleTransitionFulfilment;
  HANDLERS.CREATE_DOCUMENT = handleCreateDocument;
  HANDLERS.CREATE_DOCUMENT_DRAFT = handleCreateDocument;
  HANDLERS.FINALIZE_DOCUMENT = handleFinalizeDocument;
  HANDLERS.CREATE_INVOICE = handleCreateInvoice;
  HANDLERS.FINALIZE_INVOICE = handleFinalizeInvoice;
  HANDLERS.CREATE_INVOICE_CORRECTION = handleCreateInvoiceCorrection;
  HANDLERS.FINALIZE_INVOICE_CORRECTION = handleFinalizeInvoiceCorrection;
  HANDLERS.RECORD_PAYMENT = handleRecordPayment;
  HANDLERS.REVERSE_PAYMENT = handleReversePayment;
  HANDLERS.RECORD_REFUND = handleRecordRefund;
  HANDLERS.REVERSE_REFUND = handleReverseRefund;

  function createStore(initialState) {
    var state = initialState === undefined ? emptyState() : validateInitialState(initialState);

    function execute(input) {
      var command = normalizeCommand(input);
      var fingerprint = commandFingerprint(command);

      // Idempotency intentionally precedes optimistic-lock validation.
      if (own(state.idempotency, command.commandId)) {
        var cached = state.idempotency[command.commandId];
        if (cached.fingerprint !== fingerprint) {
          fail('IDEMPOTENCY_KEY_REUSED', 'commandId was already used with a different canonical command.', {
            commandId: command.commandId
          });
        }
        return deepClone(cached.result);
      }

      if (!own(HANDLERS, command.type)) {
        fail('UNSUPPORTED_COMMAND', 'Command type is not supported.', { type: command.type });
      }

      // All mutations, including ID/number reservations and audit writes, occur
      // only on this clone. Throwing at any point leaves the committed state intact.
      var draft = deepClone(state);
      var outcome = HANDLERS[command.type](draft, command);
      if (!outcome || !outcome.entityKind || !outcome.entityId || !Array.isArray(outcome.events) || outcome.events.length === 0) {
        fail('INVALID_COMMAND_RESULT', 'Internal handler did not provide a complete atomic outcome.', { type: command.type });
      }
      var auditEventIds = appendAuditEvents(draft, command, outcome.events);
      draft.stateVersion = safeAdd(state.stateVersion, 1, 'state.stateVersion');
      var primary = draft[outcome.entityKind] && draft[outcome.entityKind][outcome.entityId];
      if (!primary) fail('INVALID_COMMAND_RESULT', 'Primary result entity is missing after handler execution.', { kind: outcome.entityKind, id: outcome.entityId });
      var result = {
        ok: true,
        commandId: command.commandId,
        type: command.type,
        stateVersion: draft.stateVersion,
        entity: {
          kind: outcome.entityKind,
          id: outcome.entityId,
          version: primary.version
        },
        auditEventIds: auditEventIds,
        data: deepClone(outcome.data || {})
      };
      draft.idempotency[command.commandId] = {
        fingerprint: fingerprint,
        result: deepClone(result)
      };
      // A command is committable only if its complete persisted snapshot can be
      // reopened by this same schema without repair. This closes handler/import
      // invariant drift and still commits atomically because validation runs on
      // the uncommitted clone.
      state = validateInitialState(draft);
      return deepClone(result);
    }

    function getState() {
      return deepClone(state);
    }

    function getEntity(kindValue, idValue) {
      var kind = ENTITY_KIND_ALIASES[kindValue];
      if (!kind) fail('VALIDATION_ERROR', 'Unknown entity kind.', { kind: kindValue, allowed: Object.keys(ENTITY_KIND_ALIASES) });
      var id = safeIdentifier(idValue, 'id');
      return own(state[kind], id) ? deepClone(state[kind][id]) : null;
    }

    return Object.freeze({
      execute: execute,
      getState: getState,
      getEntity: getEntity
    });
  }

  return Object.freeze({
    createStore: createStore,
    DomainError: DomainError,
    SCHEMA_VERSION: SCHEMA_VERSION,
    CORE_VERSION: CORE_VERSION,
    COMMAND_TYPES: COMMAND_TYPES,
    derivePaymentProjection: derivePaymentProjection,
    canonicalStringify: canonicalStringify
  });
});
