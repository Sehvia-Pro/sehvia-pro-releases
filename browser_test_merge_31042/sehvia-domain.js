(function (root, factory) {
  'use strict';

  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.SehViaDomain = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';

  var DOMAIN_VERSION = '1.2.0';
  var PROFESSIONAL_ADMIN = deepFreeze({
    userId: 'admin-jennifer-gruhne',
    name: 'Jennifer Gruhne',
    role: 'Administratorin'
  });
  var NON_OVERRIDABLE_CONFLICTS = deepFreeze([
    'invalid-technical-id', 'duplicate-technical-id', 'duplicate-public-number',
    'ambiguous-customer-link', 'ambiguous-order-link', 'invalid-number',
    'invalid-axis-or-prism', 'invoice-snapshot-integrity', 'document-snapshot-integrity',
    'storage-failure', 'encryption-failure', 'authentication-failure',
    'authorization-failure', 'tenant-boundary', 'mandatory-legal-requirement'
  ]);

  function SehViaDomainError(code, message, details) {
    this.name = 'SehViaDomainError';
    this.code = code;
    this.message = message;
    this.details = details || {};
    if (Error.captureStackTrace) Error.captureStackTrace(this, SehViaDomainError);
  }
  SehViaDomainError.prototype = Object.create(Error.prototype);
  SehViaDomainError.prototype.constructor = SehViaDomainError;

  function fail(code, message, details) {
    throw new SehViaDomainError(code, message, details);
  }

  function isObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  function deepClone(value, seen) {
    if (value === null || typeof value !== 'object') return value;
    if (value instanceof Date) return new Date(value.getTime());
    seen = seen || new Map();
    if (seen.has(value)) return seen.get(value);
    var clone = Array.isArray(value) ? [] : {};
    seen.set(value, clone);
    Object.keys(value).forEach(function (key) {
      clone[key] = deepClone(value[key], seen);
    });
    return clone;
  }

  function deepFreeze(value, seen) {
    if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
    seen = seen || new Set();
    if (seen.has(value)) return value;
    seen.add(value);
    Object.keys(value).forEach(function (key) {
      deepFreeze(value[key], seen);
    });
    return Object.freeze(value);
  }

  function hasText(value) {
    return value !== null && value !== undefined && String(value).trim() !== '';
  }

  function fold(value) {
    return String(value === null || value === undefined ? '' : value)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/ß/g, 'ss')
      .toLocaleLowerCase('de')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()
      .replace(/\s+/g, ' ');
  }

  function nowIso(value) {
    var date = value ? new Date(value) : new Date();
    if (!Number.isFinite(date.getTime())) {
      fail('INVALID_TIMESTAMP', 'Der Zeitstempel ist ungültig.', { value: value });
    }
    return date.toISOString();
  }

  function stableStringify(value) {
    if (value === null) return 'null';
    if (typeof value === 'number') return Number.isFinite(value) ? JSON.stringify(value) : 'null';
    if (typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value);
    if (typeof value === 'undefined' || typeof value === 'function' || typeof value === 'symbol') return undefined;
    if (Array.isArray(value)) {
      return '[' + value.map(function (item) {
        var encoded = stableStringify(item);
        return encoded === undefined ? 'null' : encoded;
      }).join(',') + ']';
    }
    if (isObject(value)) {
      return '{' + Object.keys(value).sort().map(function (key) {
        var encoded = stableStringify(value[key]);
        return encoded === undefined ? null : JSON.stringify(key) + ':' + encoded;
      }).filter(Boolean).join(',') + '}';
    }
    return JSON.stringify(String(value));
  }

  function stableHash(value) {
    var input = typeof value === 'string' ? value : stableStringify(value);
    var hash = 2166136261;
    for (var index = 0; index < input.length; index += 1) {
      hash ^= input.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    return ('00000000' + (hash >>> 0).toString(16)).slice(-8);
  }

  function equal(left, right) {
    return stableStringify(left) === stableStringify(right);
  }

  var STATUS_CATALOG = deepFreeze([
    {
      id: 'Entwurf',
      countsAsOrder: false,
      terminal: false,
      meaning: 'Noch nicht verbindlich freigegebener und jederzeit bearbeitbarer Vorgang.'
    },
    {
      id: 'Kostenvoranschlag',
      countsAsOrder: false,
      terminal: false,
      meaning: 'Unverbindliches Angebot, das erst durch eine namentliche Freigabe zum Auftrag wird.'
    },
    {
      id: 'Auftragsbestätigung',
      countsAsOrder: true,
      terminal: false,
      meaning: 'Verbindlich bestätigter Auftrag.'
    },
    {
      id: 'Bestellt',
      countsAsOrder: true,
      terminal: false,
      meaning: 'Benötigte Ware oder Leistung wurde bestellt.'
    },
    {
      id: 'Fertigung',
      countsAsOrder: true,
      terminal: false,
      meaning: 'Auftrag befindet sich in Fertigung, Bearbeitung oder Anpassung.'
    },
    {
      id: 'Abholbereit',
      countsAsOrder: true,
      terminal: false,
      meaning: 'Auftrag ist fertig und kann übergeben werden.'
    },
    {
      id: 'Versand',
      countsAsOrder: true,
      terminal: false,
      meaning: 'Auftrag wurde zum Versand übergeben.'
    },
    {
      id: 'Ausgeliefert',
      countsAsOrder: true,
      terminal: false,
      meaning: 'Auftrag wurde der Kundin oder dem Kunden übergeben.'
    },
    {
      id: 'Bezahlt',
      countsAsOrder: true,
      terminal: true,
      meaning: 'Auftrag ist bezahlt und fachlich festgeschrieben.'
    },
    {
      id: 'Storniert',
      countsAsOrder: false,
      terminal: true,
      meaning: 'Auftrag wurde bewusst storniert und zählt nicht zum Umsatz.'
    }
  ]);

  var WORKFLOW_STATUSES = deepFreeze(STATUS_CATALOG.map(function (entry) { return entry.id; }));
  var PAYMENT_STATUSES = deepFreeze(['Offen', 'Teilbezahlt', 'Bezahlt', 'Storniert']);

  var STATUS_ALIASES = deepFreeze({
    'entwurf': 'Entwurf',
    'draft': 'Entwurf',
    'neu': 'Entwurf',
    'kostenvoranschlag': 'Kostenvoranschlag',
    'kosten voranschlag': 'Kostenvoranschlag',
    'kva': 'Kostenvoranschlag',
    'kv': 'Kostenvoranschlag',
    'angebot': 'Kostenvoranschlag',
    'auftragsbestatigung': 'Auftragsbestätigung',
    'auftrags bestatigung': 'Auftragsbestätigung',
    'auftrag bestatigt': 'Auftragsbestätigung',
    'auftrag bestatigung': 'Auftragsbestätigung',
    'bestatigt': 'Auftragsbestätigung',
    'bestellt': 'Bestellt',
    'order placed': 'Bestellt',
    'fertigung': 'Fertigung',
    'in fertigung': 'Fertigung',
    'in bearbeitung': 'Fertigung',
    'bearbeitung': 'Fertigung',
    'in anpassung': 'Fertigung',
    'anpassung': 'Fertigung',
    'eingetroffen': 'Abholbereit',
    'termin vereinbart': 'Abholbereit',
    'abholbereit': 'Abholbereit',
    'abhol bereit': 'Abholbereit',
    'fertig': 'Abholbereit',
    'bereit': 'Abholbereit',
    'versand': 'Versand',
    'im versand': 'Versand',
    'versandt': 'Versand',
    'verschickt': 'Versand',
    'versendet': 'Versand',
    'ausgeliefert': 'Ausgeliefert',
    'abgegeben': 'Ausgeliefert',
    'abgeschlossen': 'Ausgeliefert',
    'completed': 'Ausgeliefert',
    'bezahlt': 'Bezahlt',
    'paid': 'Bezahlt',
    'storniert': 'Storniert',
    'storno': 'Storniert',
    'cancelled': 'Storniert',
    'canceled': 'Storniert'
  });

  var PAYMENT_ALIASES = deepFreeze({
    'offen': 'Offen',
    'unbezahlt': 'Offen',
    'open': 'Offen',
    'teilbezahlt': 'Teilbezahlt',
    'teil bezahlt': 'Teilbezahlt',
    'teilzahlung': 'Teilbezahlt',
    'partial': 'Teilbezahlt',
    'bezahlt': 'Bezahlt',
    'vollstandig bezahlt': 'Bezahlt',
    'paid': 'Bezahlt',
    'storniert': 'Storniert',
    'storno': 'Storniert',
    'cancelled': 'Storniert',
    'canceled': 'Storniert'
  });

  function workflowLookup(value, allowEmpty) {
    if (!hasText(value)) {
      if (allowEmpty) return null;
      fail('UNKNOWN_STATUS', 'Ein leerer Auftragsstatus kann nicht normalisiert werden.', { value: value });
    }
    var key = fold(value);
    var workflowStatus = STATUS_ALIASES[key];
    if (!workflowStatus) {
      fail('UNKNOWN_STATUS', 'Der Auftragsstatus ist nicht bekannt und wird nicht stillschweigend ersetzt.', {
        value: value
      });
    }
    return {
      workflowStatus: workflowStatus,
      paymentStatus: null,
      source: value
    };
  }

  function normalizeWorkflowStatus(value) {
    return workflowLookup(value, false).workflowStatus;
  }

  function normalizePaymentStatus(value) {
    if (!hasText(value)) return 'Offen';
    var key = fold(value);
    var status = PAYMENT_ALIASES[key];
    if (!status) {
      fail('UNKNOWN_PAYMENT_STATUS', 'Der Zahlungsstatus ist nicht bekannt.', { value: value });
    }
    return status;
  }

  function getFields(order) {
    return isObject(order) && isObject(order.data) && isObject(order.data.fields) ? order.data.fields : {};
  }

  function rawStatusCandidates(order) {
    var fields = getFields(order);
    var explicit = [
      { path: 'workflowStatus', value: order && order.workflowStatus },
      { path: 'data.fields.workflowStatus', value: fields.workflowStatus },
      { path: 'data.fields.savedWorkflowStatus', value: fields.savedWorkflowStatus }
    ];
    var candidates = explicit.some(function (candidate) { return hasText(candidate.value); })
      ? explicit
      : [
        { path: 'status', value: order && order.status },
        { path: 'data.fields.status', value: fields.status }
      ];
    var topMarker = fold(order && order.workflowStatus);
    var technicalMarker = fold(order && order.status);
    if (topMarker === 'papierkorb' || technicalMarker === 'recycle bin' || technicalMarker === 'papierkorb') {
      candidates = [
        { path: 'recycleBin.previousWorkflowStatus', value: order && order.recycleBin && order.recycleBin.previousWorkflowStatus },
        { path: 'recycleBin.previousFieldsWorkflowStatus', value: order && order.recycleBin && order.recycleBin.previousFieldsWorkflowStatus }
      ].concat(candidates.filter(function (candidate) {
        var marker = fold(candidate.value);
        return marker !== 'papierkorb' && marker !== 'recycle bin';
      }));
    }
    return candidates;
  }

  function getWorkflowStatus(order) {
    if (typeof order === 'string') return normalizeWorkflowStatus(order);
    if (!isObject(order)) fail('INVALID_ORDER', 'Für die Statusermittlung wird ein Auftrag benötigt.', { order: order });
    var candidates = rawStatusCandidates(order);
    for (var index = 0; index < candidates.length; index += 1) {
      if (!hasText(candidates[index].value)) continue;
      return workflowLookup(candidates[index].value, false).workflowStatus;
    }
    return 'Entwurf';
  }

  function resolvePaymentStatus(order) {
    var fields = getFields(order);
    if (hasText(order && order.paymentStatus)) return normalizePaymentStatus(order.paymentStatus);
    if (hasText(fields.paymentStatus)) return normalizePaymentStatus(fields.paymentStatus);
    var candidates = rawStatusCandidates(order);
    for (var index = 0; index < candidates.length; index += 1) {
      if (!hasText(candidates[index].value)) continue;
      var result = workflowLookup(candidates[index].value, false);
      if (result.paymentStatus) return result.paymentStatus;
    }
    return 'Offen';
  }

  function rawAuditEvents(order) {
    var fields = getFields(order);
    var sources = [
      order && order.auditTrail,
      order && order.statusHistory,
      order && order.workflowHistory,
      fields.statusHistory,
      fields.workflowStatusHistory
    ];
    var events = [];
    sources.forEach(function (source) {
      if (!Array.isArray(source)) return;
      source.forEach(function (event) {
        if (isObject(event)) events.push(deepClone(event));
      });
    });
    return events;
  }

  function getAuditHistory(order) {
    var events = rawAuditEvents(order);
    var byKey = new Map();
    events.forEach(function (event, index) {
      var key = hasText(event.eventId)
        ? 'event:' + event.eventId
        : (hasText(event.operationId) ? 'operation:' + event.operationId : 'legacy:' + index + ':' + stableHash(event));
      if (!byKey.has(key)) byKey.set(key, event);
    });
    return Array.from(byKey.values()).sort(function (left, right) {
      return String(left.at || '').localeCompare(String(right.at || ''));
    });
  }

  function baselineTimestamp(order) {
    var fields = getFields(order);
    var candidates = [
      order && order.workflowStatusUpdatedAt,
      order && order.updatedAt,
      order && order.completedAt,
      order && order.createdAt
    ];
    for (var index = 0; index < candidates.length; index += 1) {
      if (!hasText(candidates[index])) continue;
      var parsed = new Date(candidates[index]);
      if (Number.isFinite(parsed.getTime())) return parsed.toISOString();
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(fields.date || ''))) {
      return String(fields.date) + 'T00:00:00.000Z';
    }
    return '1970-01-01T00:00:00.000Z';
  }

  function ensureBaselineAudit(order, workflowStatus, audit) {
    var fields = getFields(order);
    var identity = hasText(order && order.id)
      ? String(order.id)
      : (hasText(order && order.data && order.data.recordId)
        ? String(order.data.recordId)
        : (hasText(fields.orderNo) ? String(fields.orderNo) : stableHash(mergeContentView(order))));
    var operationId = 'baseline-normalized:' + stableHash(identity);
    if (audit.some(function (event) {
      return String(event.operationId || '') === operationId ||
        ((event.action === 'baseline-normalized' ||
          event.action === 'baseline-migrated' ||
          event.action === 'status-migrated' ||
          event.action === 'status-consistency-resolved') &&
          String(event.orderId || '') === String(order.id || ''));
    })) return audit;

    var source = rawStatusCandidates(order).find(function (candidate) { return hasText(candidate.value); });
    var migratedLegacy = !!source && String(source.value).trim() !== workflowStatus;
    var at = baselineTimestamp(order);
    return audit.concat([{
      eventId: 'evt-' + stableHash(identity + '|' + operationId + '|' + workflowStatus),
      operationId: operationId,
      orderId: order.id,
      from: workflowStatus,
      to: workflowStatus,
      action: 'baseline-normalized',
      actor: 'Systemmigration',
      reason: migratedLegacy
        ? 'Legacy-Status in den kanonischen Ausgangsstatus übernommen.'
        : 'Bestehenden Auftragsstatus als unveränderten Ausgangsstand übernommen.',
      at: at
    }]).sort(function (left, right) {
      return String(left.at || '').localeCompare(String(right.at || ''));
    });
  }

  function normalizeOrder(order) {
    if (!isObject(order)) fail('INVALID_ORDER', 'Der Auftrag muss ein Objekt sein.', { order: order });
    var normalized = deepClone(order);
    if (!isObject(normalized.data)) normalized.data = {};
    if (!isObject(normalized.data.fields)) normalized.data.fields = {};

    var workflowStatus = getWorkflowStatus(order);
    var paymentStatus = resolvePaymentStatus(order);
    // Legacy-Bezeichnungen werden nur lesend aufgelöst. Bereits gespeicherte
    // Rohwerte bleiben bis zu einer ausdrücklichen Statusaktion unverändert.
    if (!hasText(order.workflowStatus)) normalized.workflowStatus = workflowStatus;
    if (!hasText(getFields(order).workflowStatus)) normalized.data.fields.workflowStatus = workflowStatus;
    if (Object.prototype.hasOwnProperty.call(normalized.data.fields, 'savedWorkflowStatus')) {
      if (!hasText(getFields(order).savedWorkflowStatus)) normalized.data.fields.savedWorkflowStatus = workflowStatus;
    }
    normalized.paymentStatus = paymentStatus;
    normalized.data.fields.paymentStatus = paymentStatus;

    if (fold(order.status) !== 'recycle bin' && fold(order.status) !== 'papierkorb') {
      normalized.status = workflowStatus === 'Entwurf' || workflowStatus === 'Kostenvoranschlag' ? 'draft' : 'completed';
    }

    var audit = ensureBaselineAudit(order, workflowStatus, getAuditHistory(order));
    normalized.auditTrail = audit;
    return normalized;
  }

  function safeWorkflowLookup(value, path, issues) {
    if (!hasText(value)) return null;
    try {
      return workflowLookup(value, false);
    } catch (error) {
      issues.push({
        code: error.code || 'UNKNOWN_STATUS',
        path: path,
        value: value,
        message: error.message
      });
      return null;
    }
  }

  function getConsistencyIssues(order) {
    var issues = [];
    if (!isObject(order)) {
      return [{
        code: 'INVALID_ORDER',
        path: '',
        value: order,
        message: 'Der Auftrag muss ein Objekt sein.'
      }];
    }
    var parsed = rawStatusCandidates(order).map(function (candidate) {
      return {
        path: candidate.path,
        value: candidate.value,
        parsed: safeWorkflowLookup(candidate.value, candidate.path, issues)
      };
    }).filter(function (candidate) {
      return candidate.parsed;
    });
    if (parsed.length) {
      var explicit = parsed.filter(function (candidate) {
        return candidate.path === 'workflowStatus' ||
          candidate.path === 'data.fields.workflowStatus' ||
          candidate.path === 'data.fields.savedWorkflowStatus' ||
          candidate.path.indexOf('recycleBin.') === 0;
      });
      var compared = explicit.length ? explicit : parsed;
      var authoritative = compared[0].parsed.workflowStatus;
      compared.slice(1).forEach(function (candidate) {
        if (candidate.parsed.workflowStatus !== authoritative) {
          issues.push({
            code: 'WORKFLOW_STATUS_CONFLICT',
            path: candidate.path,
            value: candidate.value,
            message: 'Der gespeicherte Status widerspricht der zentralen Statusquelle.'
          });
        }
      });
      var authoritativeDefinition = STATUS_CATALOG.find(function (entry) { return entry.id === authoritative; });
      if (fold(order.status) === 'draft' && authoritativeDefinition && authoritativeDefinition.countsAsOrder) {
        issues.push({
          code: 'TECHNICAL_STATUS_CONFLICT',
          path: 'status',
          value: order.status,
          message: 'Der technische Altstatus draft widerspricht dem fachlichen Status.'
        });
      }
      if (fold(order.status) === 'completed' &&
          (authoritative === 'Entwurf' || authoritative === 'Kostenvoranschlag')) {
        issues.push({
          code: 'TECHNICAL_STATUS_CONFLICT',
          path: 'status',
          value: order.status,
          message: 'Der technische Altstatus completed widerspricht einem noch nicht regulären Vorgang.'
        });
      }
    }

    var fields = getFields(order);
    if (hasText(order.paymentStatus) && hasText(fields.paymentStatus)) {
      try {
        if (normalizePaymentStatus(order.paymentStatus) !== normalizePaymentStatus(fields.paymentStatus)) {
          issues.push({
            code: 'PAYMENT_STATUS_CONFLICT',
            path: 'data.fields.paymentStatus',
            value: fields.paymentStatus,
            message: 'Der gespiegelte Zahlungsstatus widerspricht der zentralen Quelle.'
          });
        }
      } catch (error) {
        issues.push({
          code: error.code || 'UNKNOWN_PAYMENT_STATUS',
          path: 'paymentStatus',
          value: order.paymentStatus,
          message: error.message
        });
      }
    }

    var operations = new Map();
    rawAuditEvents(order).forEach(function (event) {
      if (!hasText(event.operationId)) return;
      if (!operations.has(event.operationId)) {
        operations.set(event.operationId, event);
      } else if (!equal(operations.get(event.operationId), event)) {
        issues.push({
          code: 'OPERATION_ID_CONFLICT',
          path: 'auditTrail',
          value: event.operationId,
          message: 'Eine operationId bezeichnet unterschiedliche Audit-Ereignisse.'
        });
      }
    });
    return issues;
  }

  function requiresCorrection(order) {
    return getConsistencyIssues(order).length > 0;
  }

  function rawStoredStatusValues(order) {
    var fields = getFields(order);
    return [
      { path: 'workflowStatus', value: order && order.workflowStatus },
      { path: 'data.fields.workflowStatus', value: fields.workflowStatus },
      { path: 'data.fields.savedWorkflowStatus', value: fields.savedWorkflowStatus },
      { path: 'status', value: order && order.status },
      { path: 'data.fields.status', value: fields.status }
    ].filter(function (entry) {
      return hasText(entry.value);
    }).map(function (entry) {
      return { path: entry.path, value: deepClone(entry.value) };
    });
  }

  function applyResolvedStatus(order, target, paymentStatus, history, at) {
    var resolved = deepClone(order);
    if (!isObject(resolved.data)) resolved.data = {};
    if (!isObject(resolved.data.fields)) resolved.data.fields = {};
    resolved.workflowStatus = target;
    resolved.data.fields.workflowStatus = target;
    if (Object.prototype.hasOwnProperty.call(resolved.data.fields, 'savedWorkflowStatus')) {
      resolved.data.fields.savedWorkflowStatus = target;
    }
    resolved.paymentStatus = paymentStatus;
    resolved.data.fields.paymentStatus = paymentStatus;
    if (fold(resolved.status) !== 'recycle bin' && fold(resolved.status) !== 'papierkorb') {
      resolved.status = target === 'Entwurf' || target === 'Kostenvoranschlag' ? 'draft' : 'completed';
    }
    resolved.workflowStatusUpdatedAt = at;
    resolved.updatedAt = at;
    resolved.auditTrail = deepClone(history);
    if (target === 'Entwurf' || target === 'Kostenvoranschlag') delete resolved.completedAt;
    return normalizeOrder(resolved);
  }

  function paymentStatusForResolution(order) {
    var fields = getFields(order);
    if (hasText(order && order.paymentStatus)) return normalizePaymentStatus(order.paymentStatus);
    if (hasText(fields.paymentStatus)) return normalizePaymentStatus(fields.paymentStatus);
    var candidates = rawStatusCandidates(order);
    for (var index = 0; index < candidates.length; index += 1) {
      if (!hasText(candidates[index].value)) continue;
      try {
        var parsed = workflowLookup(candidates[index].value, false);
        if (parsed.paymentStatus) return parsed.paymentStatus;
      } catch (error) {
        if (!error || error.code !== 'UNKNOWN_STATUS') throw error;
      }
    }
    return 'Offen';
  }

  function resolveOrderStatus(order, target, context) {
    context = context || {};
    if (!isObject(order)) fail('INVALID_ORDER', 'Für die Statusauflösung wird ein Auftrag benötigt.', { order: order });
    if (!hasText(order.id)) fail('MISSING_ORDER_ID', 'Der zu reparierende Auftrag besitzt keine technische ID.', {});

    var requestedTarget = hasText(target) ? String(target).trim() : '';
    if (WORKFLOW_STATUSES.indexOf(requestedTarget) < 0) {
      fail('CANONICAL_STATUS_REQUIRED', 'Der Reparaturstatus muss exakt aus dem kanonischen Statuskatalog gewählt werden.', {
        target: target,
        allowed: WORKFLOW_STATUSES.slice()
      });
    }
    var operationId = hasText(context.operationId) ? String(context.operationId).trim() : '';
    var actor = hasText(context.actor) ? String(context.actor).trim() : '';
    var reason = hasText(context.reason) ? String(context.reason).trim() : '';
    if (!operationId) {
      fail('MISSING_OPERATION_ID', 'Für die Statusauflösung wird eine eindeutige operationId benötigt.', {
        orderId: order.id
      });
    }
    if (!actor) {
      fail('MISSING_ACTOR', 'Für die Statusauflösung wird die handelnde Person benötigt.', {
        orderId: order.id
      });
    }
    if (!reason) {
      fail('RESOLUTION_REASON_REQUIRED', 'Für die Statusauflösung wird eine Begründung benötigt.', {
        orderId: order.id
      });
    }

    var history = getAuditHistory(order);
    var previousOperation = history.find(function (event) {
      return String(event.operationId || '') === operationId;
    });
    var paymentStatus = paymentStatusForResolution(order);
    if (previousOperation) {
      if (previousOperation.action !== 'status-consistency-resolved' || previousOperation.to !== requestedTarget) {
        fail('OPERATION_ID_REUSED', 'Die operationId wurde bereits für eine andere Aktion verwendet.', {
          operationId: operationId,
          existing: previousOperation,
          requested: { action: 'status-consistency-resolved', to: requestedTarget }
        });
      }
      try {
        return normalizeOrder(order);
      } catch (error) {
        if (!error || error.code !== 'UNKNOWN_STATUS') throw error;
      }
      return applyResolvedStatus(order, requestedTarget, paymentStatus, history, previousOperation.at);
    }

    var normalizationError = null;
    try {
      normalizeOrder(order);
    } catch (error) {
      normalizationError = error;
      if (!error || error.code !== 'UNKNOWN_STATUS') throw error;
    }
    var issues = getConsistencyIssues(order);
    var repairableIssues = issues.filter(function (issue) {
      return issue.code === 'UNKNOWN_STATUS' ||
        issue.code === 'WORKFLOW_STATUS_CONFLICT' ||
        issue.code === 'TECHNICAL_STATUS_CONFLICT';
    });
    if (!normalizationError && repairableIssues.length === 0) {
      fail('STATUS_RESOLUTION_NOT_REQUIRED', 'Der Auftrag besitzt bereits einen eindeutig normalisierbaren Status.', {
        orderId: order.id,
        workflowStatus: getWorkflowStatus(order)
      });
    }

    var rawStatusValues = rawStoredStatusValues(order);
    var from = 'Unbekannt';
    try {
      from = getWorkflowStatus(order);
    } catch (error) {
      if (!error || error.code !== 'UNKNOWN_STATUS') throw error;
    }
    var at = nowIso(context.at);
    var event = {
      eventId: 'evt-' + stableHash(String(order.id) + '|' + operationId + '|status-consistency-resolved'),
      operationId: operationId,
      orderId: order.id,
      from: from,
      to: requestedTarget,
      action: 'status-consistency-resolved',
      actor: actor,
      reason: reason,
      at: at,
      rawStatusValues: rawStatusValues
    };
    var resolvedSource = deepClone(order);
    if (!isObject(resolvedSource.data)) resolvedSource.data = {};
    if (!isObject(resolvedSource.data.fields)) resolvedSource.data.fields = {};
    if (requestedTarget === 'Entwurf') ensureLifecycleNumber(resolvedSource, 'draft', 'draftNo', context);
    if (requestedTarget === 'Kostenvoranschlag') ensureLifecycleNumber(resolvedSource, 'quote', 'quoteNo', context);
    if (isRegularOrder(requestedTarget)) ensureLifecycleNumber(resolvedSource, 'order', 'orderNo', context);
    return applyResolvedStatus(resolvedSource, requestedTarget, paymentStatus, history.concat([event]), at);
  }

  var TRANSITION_MATRIX = deepFreeze({
    'Entwurf': {
      'Kostenvoranschlag': ['quote-created', 'status-selected'],
      'Auftragsbestätigung': ['order-confirmed', 'status-selected'],
      'Bestellt': ['contact-order-placed'],
      'Ausgeliefert': ['house-visit-completed'],
      'Storniert': ['status-selected']
    },
    'Kostenvoranschlag': {
      'Auftragsbestätigung': ['quote-approved'],
      'Storniert': ['status-selected']
    },
    'Auftragsbestätigung': {
      'Bestellt': ['order-placed', 'status-selected'],
      'Ausgeliefert': ['house-visit-completed'],
      'Bezahlt': ['status-selected'],
      'Storniert': ['status-selected']
    },
    'Bestellt': {
      'Fertigung': ['production-started', 'status-selected'],
      'Ausgeliefert': ['house-visit-completed'],
      'Bezahlt': ['status-selected'],
      'Storniert': ['status-selected']
    },
    'Fertigung': {
      'Abholbereit': ['ready-for-pickup', 'status-selected'],
      'Ausgeliefert': ['house-visit-completed'],
      'Bezahlt': ['status-selected'],
      'Storniert': ['status-selected']
    },
    'Abholbereit': {
      'Versand': ['shipment-started', 'status-selected'],
      'Ausgeliefert': ['delivered', 'status-selected', 'house-visit-completed'],
      'Bezahlt': ['status-selected'],
      'Storniert': ['status-selected']
    },
    'Versand': {
      'Ausgeliefert': ['delivered', 'status-selected', 'house-visit-completed'],
      'Bezahlt': ['status-selected'],
      'Storniert': ['status-selected']
    },
    'Ausgeliefert': {'Bezahlt': ['status-selected'], 'Storniert': ['status-selected']},
    'Bezahlt': {'Storniert': ['status-selected']},
    'Storniert': {}
  });

  var STATUS_RANK = deepFreeze({
    'Entwurf': 0,
    'Kostenvoranschlag': 1,
    'Auftragsbestätigung': 2,
    'Bestellt': 3,
    'Fertigung': 4,
    'Abholbereit': 5,
    'Versand': 6,
    'Ausgeliefert': 7,
    'Bezahlt': 8,
    'Storniert': 9
  });

  function allowedTransitions(orderOrStatus) {
    var status = typeof orderOrStatus === 'string'
      ? normalizeWorkflowStatus(orderOrStatus)
      : getWorkflowStatus(orderOrStatus);
    return Object.keys(TRANSITION_MATRIX[status] || {});
  }

  function isTransitionAllowed(from, to, action) {
    from = normalizeWorkflowStatus(from);
    to = normalizeWorkflowStatus(to);
    var actions = TRANSITION_MATRIX[from] && TRANSITION_MATRIX[from][to];
    if (!actions) return false;
    return action ? actions.indexOf(action) >= 0 : true;
  }

  function canReachStatus(from, to) {
    from = normalizeWorkflowStatus(from);
    to = normalizeWorkflowStatus(to);
    if (from === to) return true;
    var queue = [from];
    var visited = new Set(queue);
    while (queue.length) {
      var current = queue.shift();
      var targets = Object.keys(TRANSITION_MATRIX[current] || {});
      for (var index = 0; index < targets.length; index += 1) {
        if (targets[index] === to) return true;
        if (!visited.has(targets[index])) {
          visited.add(targets[index]);
          queue.push(targets[index]);
        }
      }
    }
    return false;
  }

  function eventIdFor(orderId, operationId) {
    return 'evt-' + stableHash(String(orderId) + '|' + String(operationId) + '|workflow');
  }

  function isHouseVisitOrder(order) {
    var fields = getFields(order);
    return fold(fields.orderType) === 'hausbesuch' ||
      fold(fields.glassesType).indexOf('hausbesuch') === 0 ||
      Array.isArray(fields.houseVisitItems);
  }

  function statusDefinition(orderOrStatus) {
    var status = typeof orderOrStatus === 'string'
      ? normalizeWorkflowStatus(orderOrStatus)
      : getWorkflowStatus(orderOrStatus);
    return STATUS_CATALOG.find(function (entry) { return entry.id === status; }) || null;
  }

  function isRegularOrder(orderOrStatus) {
    var definition = statusDefinition(orderOrStatus);
    return !!(definition && definition.countsAsOrder);
  }

  function lifecycleRecords(context, orderId) {
    if (!context || !context.records) {
      fail('MISSING_NUMBERING_RECORDS', 'Für eine kollisionssichere Umwandlung werden aktive und gelöschte Vorgänge benötigt.', {
        orderId: orderId
      });
    }
    return context.records;
  }

  function ensureLifecycleNumber(next, kind, field, context) {
    var records = lifecycleRecords(context, next.id);
    var current = getFields(next)[field];
    if (hasText(current)) {
      assertPublicNumberUnique(kind, current, records, next.id);
      return String(current).trim();
    }
    var number = hasText(context[field])
      ? String(context[field]).trim()
      : allocatePublicNumber(kind, records, {
        allowExistingConflicts: context.allowExistingNumberConflicts === true
      });
    assertPublicNumberUnique(kind, number, records, next.id);
    next.data.fields[field] = number;
    return number;
  }

  function transitionOrder(order, target, context) {
    context = context || {};
    var next = normalizeOrder(order);
    var from = getWorkflowStatus(next);
    var targetLookup = workflowLookup(target, false);
    var to = targetLookup.workflowStatus;
    var operationId = hasText(context.operationId) ? String(context.operationId).trim() : '';
    var action = hasText(context.action) ? String(context.action).trim() : '';
    var actor = hasText(context.actor) ? String(context.actor).trim() : '';
    var history = getAuditHistory(next);

    if (hasText(context.expectedUpdatedAt) && hasText(next.updatedAt) &&
        String(context.expectedUpdatedAt) !== String(next.updatedAt)) {
      fail('STALE_ORDER_VERSION', 'Der Auftrag wurde zwischenzeitlich geändert. Der aktuelle Stand muss erneut geprüft werden.', {
        orderId: next.id,
        expectedUpdatedAt: context.expectedUpdatedAt,
        actualUpdatedAt: next.updatedAt
      });
    }

    if (operationId) {
      var previous = history.find(function (event) {
        return String(event.operationId || '') === operationId;
      });
      if (previous) {
        if (previous.to === to && (!action || previous.action === action)) return next;
        fail('OPERATION_ID_REUSED', 'Die operationId wurde bereits für eine andere Statusaktion verwendet.', {
          operationId: operationId,
          existing: previous,
          requested: { from: from, to: to, action: action }
        });
      }
    }

    if (from === to) {
      if (targetLookup.paymentStatus !== 'Bezahlt' || next.paymentStatus === 'Bezahlt') return next;
      if (!operationId) {
        fail('MISSING_OPERATION_ID', 'Für eine Zahlungsänderung wird eine eindeutige operationId benötigt.', {
          workflowStatus: from,
          paymentFrom: next.paymentStatus,
          paymentTo: 'Bezahlt'
        });
      }
      if (!action) {
        fail('MISSING_ACTION', 'Für eine Zahlungsänderung wird die auslösende Aktion benötigt.', {
          workflowStatus: from,
          paymentFrom: next.paymentStatus,
          paymentTo: 'Bezahlt'
        });
      }
      if (!actor) {
        fail('MISSING_ACTOR', 'Für eine Zahlungsänderung wird die handelnde Person benötigt.', {
          workflowStatus: from,
          paymentFrom: next.paymentStatus,
          paymentTo: 'Bezahlt'
        });
      }
      if (action !== 'payment-recorded' && action !== 'house-visit-completed') {
        fail('ACTION_NOT_ALLOWED', 'Die angegebene Aktion darf keine Zahlung verbuchen.', {
          workflowStatus: from,
          paymentFrom: next.paymentStatus,
          paymentTo: 'Bezahlt',
          action: action,
          allowedActions: ['payment-recorded', 'house-visit-completed']
        });
      }
      if (action === 'house-visit-completed' && !isHouseVisitOrder(next)) {
        fail('ACTION_NOT_ALLOWED', 'house-visit-completed ist ausschließlich für einen Hausbesuchsauftrag zulässig.', {
          workflowStatus: from,
          action: action,
          orderType: next.data.fields.orderType || next.data.fields.glassesType || ''
        });
      }
      var paymentAt = nowIso(context.at);
      var paymentEventId = hasText(context.eventId)
        ? String(context.eventId).trim()
        : eventIdFor(next.id, operationId);
      var paymentEventCollision = history.find(function (event) {
        return String(event.eventId || '') === paymentEventId && String(event.operationId || '') !== operationId;
      });
      if (paymentEventCollision) {
        fail('EVENT_ID_REUSED', 'Die eventId bezeichnet bereits ein anderes Ereignis.', {
          eventId: paymentEventId,
          existing: paymentEventCollision
        });
      }
      var previousPaymentStatus = next.paymentStatus;
      next.paymentStatus = 'Bezahlt';
      next.data.fields.paymentStatus = 'Bezahlt';
      next.paidAt = next.paidAt || paymentAt;
      next.updatedAt = paymentAt;
      next.auditTrail = history.concat([{
        eventId: paymentEventId,
        operationId: operationId,
        orderId: next.id,
        dimension: 'payment',
        from: from,
        to: to,
        paymentFrom: previousPaymentStatus,
        paymentTo: 'Bezahlt',
        action: action,
        actor: actor,
        reason: hasText(context.reason) ? String(context.reason).trim() : '',
        at: paymentAt
      }]);
      return next;
    }
    if (targetLookup.paymentStatus) {
      fail('PAYMENT_STATUS_NOT_WORKFLOW', 'Der Zahlungsstatus darf keinen Auftragsstatus verändern.', {
        workflowStatus: from,
        requested: target,
        resolvedWorkflowStatus: to
      });
    }
    if (!operationId) {
      fail('MISSING_OPERATION_ID', 'Für eine Statusänderung wird eine eindeutige operationId benötigt.', {
        from: from,
        to: to
      });
    }
    if (!action) {
      fail('MISSING_ACTION', 'Für eine Statusänderung wird die auslösende Aktion benötigt.', {
        from: from,
        to: to
      });
    }
    if (!actor) {
      fail('MISSING_ACTOR', 'Für eine Statusänderung wird die handelnde Person benötigt.', {
        from: from,
        to: to
      });
    }
    var normalActions = TRANSITION_MATRIX[from] && TRANSITION_MATRIX[from][to];
    var isCorrection = action === 'status-correction';
    var isAdminOverride = action === 'admin-status-selected' &&
      context.actorRole === 'Administratorin' &&
      isRegularOrder(from) && isRegularOrder(to);
    if (!normalActions && !isCorrection && !isAdminOverride) {
      fail('INVALID_TRANSITION', 'Dieser Statusübergang ist fachlich nicht erlaubt.', {
        from: from,
        to: to,
        allowed: allowedTransitions(from)
      });
    }
    if (isCorrection) {
      if (isRegularOrder(from) && !isRegularOrder(to)) {
        fail('NON_ORDER_CORRECTION_FORBIDDEN', 'Ein regulärer Auftrag darf nicht in einen Entwurf oder Kostenvoranschlag zurückgestuft werden.', {
          from: from,
          to: to
        });
      }
      if (STATUS_RANK[to] >= STATUS_RANK[from]) {
        fail('ACTION_NOT_ALLOWED', 'status-correction ist ausschließlich für einen bewussten Statusrücksprung zulässig.', {
          from: from,
          to: to,
          action: action
        });
      }
      if (!hasText(context.reason)) {
        fail('CORRECTION_REASON_REQUIRED', 'Eine Statuskorrektur benötigt eine dokumentierte Begründung.', {
          from: from,
          to: to
        });
      }
    } else if (!isAdminOverride && !isTransitionAllowed(from, to, action)) {
      fail('ACTION_NOT_ALLOWED', 'Die angegebene Aktion darf diesen Statusübergang nicht auslösen.', {
        from: from,
        to: to,
        action: action,
        allowedActions: normalActions.slice()
      });
    }
    if (action === 'house-visit-completed' && !isHouseVisitOrder(next)) {
      fail('ACTION_NOT_ALLOWED', 'house-visit-completed ist ausschließlich für einen Hausbesuchsauftrag zulässig.', {
        from: from,
        to: to,
        action: action,
        orderType: next.data.fields.orderType || next.data.fields.glassesType || ''
      });
    }
    if (from === 'Kostenvoranschlag' && to === 'Auftragsbestätigung') {
      if (action !== 'quote-approved' || !hasText(context.approvedBy)) {
        fail('APPROVAL_REQUIRED', 'Der Kostenvoranschlag benötigt die Aktion quote-approved und einen Namen im Feld approvedBy.', {
          action: action,
          approvedBy: context.approvedBy
        });
      }
    }

    if (from === 'Entwurf') {
      if (/^E-\d+$/i.test(String(next.data.fields.orderNo || '').trim())) {
        if (!hasText(next.data.fields.draftNo)) next.data.fields.draftNo = String(next.data.fields.orderNo).trim();
        delete next.data.fields.orderNo;
      }
      var draftNo = ensureLifecycleNumber(next, 'draft', 'draftNo', context);
      next.data.fields.originDraftNo = next.data.fields.originDraftNo || draftNo;
    }
    if (to === 'Kostenvoranschlag') {
      ensureLifecycleNumber(next, 'quote', 'quoteNo', context);
    }
    if (from === 'Kostenvoranschlag') {
      ensureLifecycleNumber(next, 'quote', 'quoteNo', context);
    }
    if (!isRegularOrder(from) && isRegularOrder(to)) {
      ensureLifecycleNumber(next, 'order', 'orderNo', context);
      if (from === 'Kostenvoranschlag' && hasText(next.data.fields.quoteNo)) {
        next.data.fields.originQuoteNo = next.data.fields.originQuoteNo || next.data.fields.quoteNo;
      }
    }

    var at = nowIso(context.at);
    var eventId = hasText(context.eventId) ? String(context.eventId).trim() : eventIdFor(next.id, operationId);
    var eventCollision = history.find(function (event) {
      return String(event.eventId || '') === eventId && String(event.operationId || '') !== operationId;
    });
    if (eventCollision) {
      fail('EVENT_ID_REUSED', 'Die eventId bezeichnet bereits ein anderes Ereignis.', {
        eventId: eventId,
        existing: eventCollision
      });
    }

    var event = {
      eventId: eventId,
      operationId: operationId,
      orderId: next.id,
      from: from,
      to: to,
      action: action,
      actor: actor,
      actorUserId: hasText(context.actorUserId) ? String(context.actorUserId).trim() : '',
      actorRole: hasText(context.actorRole) ? String(context.actorRole).trim() : '',
      sourceMask: hasText(context.sourceMask) ? String(context.sourceMask).trim() : '',
      reason: hasText(context.reason) ? String(context.reason).trim() : '',
      at: at
    };
    next.workflowStatus = to;
    next.data.fields.workflowStatus = to;
    if (Object.prototype.hasOwnProperty.call(next.data.fields, 'savedWorkflowStatus')) {
      next.data.fields.savedWorkflowStatus = to;
    }
    next.status = to === 'Entwurf' || to === 'Kostenvoranschlag' ? 'draft' : 'completed';
    next.workflowStatusUpdatedAt = at;
    next.updatedAt = at;
    next.auditTrail = history.concat([event]);

    if (to === 'Kostenvoranschlag') {
      next.data.fields.quoteCreatedAt = next.data.fields.quoteCreatedAt || at;
      next.data.fields.quoteApprovedBy = '';
      next.data.fields.quoteApprovedAt = '';
      delete next.quoteApproval;
      delete next.completedAt;
    }
    if (from === 'Kostenvoranschlag' && to === 'Auftragsbestätigung') {
      var approvedBy = String(context.approvedBy).trim();
      next.data.fields.quoteApprovedBy = approvedBy;
      next.data.fields.quoteApprovedAt = at;
      next.quoteApproval = {
        approvedBy: approvedBy,
        approvedAt: at,
        operationId: operationId
      };
      next.completedAt = next.completedAt || at;
    } else if (to === 'Auftragsbestätigung') {
      next.completedAt = next.completedAt || at;
    }
    var targetDefinition = STATUS_CATALOG.find(function (entry) { return entry.id === to; });
    if (targetDefinition && targetDefinition.countsAsOrder && !next.completedAt) {
      next.completedAt = at;
    }
    if (to === 'Entwurf' || to === 'Kostenvoranschlag') delete next.completedAt;
    return next;
  }

  var TOP_LEVEL_CONTENT_BLOCKLIST = deepFreeze([
    'id',
    'status',
    'workflowStatus',
    'paymentStatus',
    'workflowStatusUpdatedAt',
    'completedAt',
    'auditTrail',
    'statusHistory',
    'workflowHistory',
    'invoiceIdentity',
    'duplication',
    'professionalApprovals',
    'confirmedRevision',
    'confirmedAt',
    'recycleBin',
    'trash'
  ]);
  var FIELD_CONTENT_BLOCKLIST = deepFreeze([
    'status',
    'workflowStatus',
    'savedWorkflowStatus',
    'paymentStatus',
    'statusHistory',
    'workflowStatusHistory'
  ]);

  function mergePatch(target, patch) {
    var result = deepClone(target);
    if (!isObject(patch)) return result;
    Object.keys(patch).forEach(function (key) {
      if (isObject(result[key]) && isObject(patch[key])) {
        result[key] = mergePatch(result[key], patch[key]);
      } else {
        result[key] = deepClone(patch[key]);
      }
    });
    return result;
  }

  function omitKeys(input, blocked) {
    var result = {};
    if (!isObject(input)) return result;
    Object.keys(input).forEach(function (key) {
      if (blocked.indexOf(key) < 0) result[key] = deepClone(input[key]);
    });
    return result;
  }

  function saveOrderContent(order, patch, context) {
    context = context || {};
    patch = isObject(patch) ? patch : {};
    var base = normalizeOrder(order);
    if (getWorkflowStatus(base) === 'Bezahlt' && context.allowLockedContentEdit !== true) {
      fail('PAID_ORDER_LOCKED', 'Ein bezahlter Auftrag ist festgeschrieben und kann nur noch über den Status storniert werden.', {
        orderId: base.id,
        orderNo: numberOf(base, 'order')
      });
    }
    if (hasText(context.expectedUpdatedAt) && hasText(base.updatedAt) &&
        String(context.expectedUpdatedAt) !== String(base.updatedAt)) {
      fail('STALE_ORDER_VERSION', 'Der Auftrag wurde zwischenzeitlich geändert. Die Änderungen werden nicht still überschrieben.', {
        orderId: base.id,
        expectedUpdatedAt: context.expectedUpdatedAt,
        actualUpdatedAt: base.updatedAt
      });
    }
    var structured = Object.prototype.hasOwnProperty.call(patch, 'fields') ||
      Object.prototype.hasOwnProperty.call(patch, 'order');
    var fieldsPatch = structured ? patch.fields : patch;
    var orderPatch = structured ? patch.order : {};
    var safeOrderPatch = omitKeys(orderPatch, TOP_LEVEL_CONTENT_BLOCKLIST);
    var safeFieldsPatch = omitKeys(fieldsPatch, FIELD_CONTENT_BLOCKLIST);
    var next = mergePatch(base, safeOrderPatch);
    if (!isObject(next.data)) next.data = {};
    next.data.fields = mergePatch(base.data.fields, safeFieldsPatch);

    next.id = base.id;
    next.workflowStatus = base.workflowStatus;
    next.status = base.status;
    next.paymentStatus = base.paymentStatus;
    next.workflowStatusUpdatedAt = base.workflowStatusUpdatedAt;
    next.completedAt = base.completedAt;
    next.auditTrail = deepClone(base.auditTrail || []);
    if (base.invoiceIdentity) next.invoiceIdentity = deepClone(base.invoiceIdentity);
    if (base.duplication) next.duplication = deepClone(base.duplication);
    if (base.professionalApprovals) next.professionalApprovals = deepClone(base.professionalApprovals);
    if (base.confirmedRevision) next.confirmedRevision = base.confirmedRevision;
    if (base.confirmedAt) next.confirmedAt = base.confirmedAt;
    next.data.fields.workflowStatus = base.workflowStatus;
    next.data.fields.paymentStatus = base.paymentStatus;
    if (Object.prototype.hasOwnProperty.call(base.data.fields, 'savedWorkflowStatus')) {
      next.data.fields.savedWorkflowStatus = base.workflowStatus;
    }
    next.updatedAt = context.at ? nowIso(context.at) : new Date().toISOString();
    if (context.confirmed === true) {
      next.confirmedRevision = Number(base.confirmedRevision || 0) + 1;
      next.confirmedAt = next.updatedAt;
    }
    return normalizeOrder(next);
  }

  var updateOrderContent = saveOrderContent;

  function flattenRecords(input, result, seen) {
    result = result || [];
    seen = seen || new Set();
    if (!input) return result;
    if (Array.isArray(input)) {
      input.forEach(function (entry) { flattenRecords(entry, result, seen); });
      return result;
    }
    if (!isObject(input) || seen.has(input)) return result;
    seen.add(input);
    var collectionKeys = ['active', 'trash', 'orders', 'records', 'deleted', 'recycleBinRecords'];
    var hasCollection = collectionKeys.some(function (key) { return Array.isArray(input[key]); });
    if (hasCollection && !Object.prototype.hasOwnProperty.call(input, 'id') && !isObject(input.data)) {
      collectionKeys.forEach(function (key) {
        if (Array.isArray(input[key])) flattenRecords(input[key], result, seen);
      });
      return result;
    }
    result.push(input);
    return result;
  }

  var NUMBER_KINDS = deepFreeze({
    draft: { minimum: 1, prefix: 'E-', pad: 5 },
    order: { minimum: 10140, prefix: '', pad: 0 },
    invoice: { minimum: 237, prefix: 'R-', pad: 5 },
    quote: { minimum: 1, prefix: 'KVA-', pad: 5 },
    customer: { minimum: 201, prefix: 'K-', pad: 5 }
  });

  function parseInvoiceJson(fields) {
    if (!fields || !fields.invoiceJson) return null;
    if (isObject(fields.invoiceJson)) return fields.invoiceJson;
    try {
      var parsed = JSON.parse(fields.invoiceJson);
      return isObject(parsed) ? parsed : null;
    } catch (error) {
      return null;
    }
  }

  function numberOf(record, kind) {
    var fields = getFields(record);
    if (kind === 'draft') {
      return fields.draftNo || record.draftNo || '';
    }
    if (kind === 'order') {
      return fields.orderNo || record.orderNo || record.orderNumber || record.publicNumber || '';
    }
    if (kind === 'invoice') {
      var invoice = parseInvoiceJson(fields);
      return (record.invoiceIdentity && record.invoiceIdentity.invoiceNo) ||
        record.invoiceNo ||
        fields.invoiceNo ||
        (invoice && invoice.invoiceNo) ||
        '';
    }
    if (kind === 'quote') {
      return fields.quoteNo || record.quoteNo || '';
    }
    if (kind === 'customer') {
      return record.customerNo || fields.customerNo || '';
    }
    fail('UNSUPPORTED_NUMBER_KIND', 'Diese Nummernart wird nicht unterstützt.', { kind: kind });
  }

  function publicNumbersOf(record, kind) {
    var first = numberOf(record, kind);
    if (kind !== 'invoice') return first ? [first] : [];
    var numbers = first ? [first] : [];
    try {
      var entries = JSON.parse(getFields(record).multiInvoicesJson || '[]');
      if (Array.isArray(entries)) entries.forEach(function (entry) {
        if (entry && hasText(entry.number)) numbers.push(String(entry.number).trim());
      });
    } catch (error) {}
    return numbers;
  }


  function normalizedPublicNumber(value) {
    return String(value === null || value === undefined ? '' : value)
      .trim()
      .toUpperCase()
      .replace(/\s+/g, '');
  }

  function standaloneCustomerTechnicalId(record) {
    if (!isObject(record) || isObject(record.data)) return '';
    if (hasText(record.orderNo) || hasText(record.workflowStatus) || hasText(record.status) || hasText(record.draftNo) || hasText(record.quoteNo)) return '';
    var publicNumber = normalizedPublicNumber(record.customerNo);
    var candidate = record.customerId || record.customer_id || record.customerMasterId || record.id || '';
    return hasText(candidate) && normalizedPublicNumber(candidate) !== publicNumber ? String(candidate).trim() : '';
  }

  function recordIdentity(record, index, kind) {
    if (kind === 'customer') {
      var identity = getCustomerIdentity(record);
      var customerReference = identity.customerId || identity.customerNo;
      if (hasText(customerReference)) return 'customer:' + String(customerReference).trim();
    }
    if (hasText(record && record.id)) return 'id:' + record.id;
    if (isObject(record) && isObject(record.data) && hasText(record.data.recordId)) {
      return 'record:' + record.data.recordId;
    }
    return 'index:' + index;
  }

  function publicNumberConflicts(kind, records) {
    if (!NUMBER_KINDS[kind]) {
      fail('UNSUPPORTED_NUMBER_KIND', 'Diese Nummernart wird nicht unterstützt.', { kind: kind });
    }
    var flattened = flattenRecords(records);
    var byNumber = new Map();
    var conflicts = [];
    flattened.forEach(function (record, index) {
      publicNumbersOf(record, kind).forEach(function (raw) {
        var number = normalizedPublicNumber(raw);
        if (!number) return;
        var identity = recordIdentity(record, index, kind);
        var existing = byNumber.get(number);
        if (!existing) {
          byNumber.set(number, { identity: identity, record: record, value: raw });
        } else {
          var isDifferentOwner = existing.identity !== identity || kind === 'invoice';
          if (kind === 'customer') {
            var firstCustomer = getCustomerIdentity(existing.record);
            var secondCustomer = getCustomerIdentity(record);
            isDifferentOwner = !!(firstCustomer.customerId && secondCustomer.customerId) &&
              String(firstCustomer.customerId).trim().toLocaleLowerCase('de') !==
                String(secondCustomer.customerId).trim().toLocaleLowerCase('de');
          }
          if (isDifferentOwner) conflicts.push({ number: raw, normalizedNumber: number, firstId: existing.identity, secondId: identity });
        }
      });
    });
    return conflicts;
  }

  function assertNoExistingNumberConflicts(kind, records) {
    var conflicts = publicNumberConflicts(kind, records);
    if (conflicts.length) {
      var first = conflicts[0];
      var message = kind === 'customer'
        ? 'Die Kundennummer ' + first.number + ' ist zwei unterschiedlichen Kundenstammsätzen zugeordnet.'
        : 'Die ' + ({ draft: 'Entwurfsnummer', order: 'Auftragsnummer', invoice: 'Rechnungsnummer', quote: 'KVA-Nummer' }[kind] || 'öffentliche Nummer') + ' ' + first.number + ' ist unterschiedlichen Datensätzen zugeordnet.';
      fail('DUPLICATE_PUBLIC_NUMBER', message, {
        kind: kind,
        conflicts: conflicts
      });
    }
  }

  function formatPublicNumber(kind, number) {
    var config = NUMBER_KINDS[kind];
    var digits = config.pad ? String(number).padStart(config.pad, '0') : String(number);
    return config.prefix + digits;
  }

  function allocatePublicNumber(kind, records, options) {
    var config = NUMBER_KINDS[kind];
    if (!config) {
      fail('UNSUPPORTED_NUMBER_KIND', 'Diese Nummernart wird nicht unterstützt.', { kind: kind });
    }
    options = options || {};
    if (options.allowExistingConflicts !== true) assertNoExistingNumberConflicts(kind, records);
    var used = new Set();
    var maximum = config.minimum - 1;
    flattenRecords(records).forEach(function (record) {
      publicNumbersOf(record, kind).forEach(function (raw) {
        var normalized = normalizedPublicNumber(raw);
        if (!normalized) return;
        used.add(normalized);
        var digits = String(raw).replace(/\D/g, '');
        var numeric = Number(digits);
        if (Number.isSafeInteger(numeric) && numeric > maximum) maximum = numeric;
      });
    });
    var candidate = Math.max(config.minimum, maximum + 1);
    while (used.has(normalizedPublicNumber(formatPublicNumber(kind, candidate)))) candidate += 1;
    return formatPublicNumber(kind, candidate);
  }

  function assertPublicNumberUnique(kind, candidate, records, excludeId) {
    var normalized = normalizedPublicNumber(candidate);
    if (!normalized) {
      fail('INVALID_PUBLIC_NUMBER', 'Die öffentliche Nummer darf nicht leer sein.', {
        kind: kind,
        candidate: candidate
      });
    }
    var hits = flattenRecords(records).filter(function (record, index) {
      if (hasText(excludeId) && String(record && record.id) === String(excludeId)) return false;
      return publicNumbersOf(record, kind).some(function (number) { return normalizedPublicNumber(number) === normalized; });
    });
    if (hits.length) {
      fail('DUPLICATE_PUBLIC_NUMBER', 'Die öffentliche Nummer ist bereits vergeben.', {
        kind: kind,
        candidate: candidate,
        conflictingIds: hits.map(function (record, index) { return recordIdentity(record, index, kind); })
      });
    }
    return true;
  }

  function allocateOrderVariantNumber(baseNumber, records, excludeId) {
    var base = String(baseNumber === null || baseNumber === undefined ? '' : baseNumber).trim().replace(/-\d+$/, '');
    if (!base) {
      fail('INVALID_PUBLIC_NUMBER', 'Für die Unterauftragsnummer wird eine vorhandene Auftragsnummer benötigt.', {
        kind: 'order',
        candidate: baseNumber
      });
    }
    var used = new Set(flattenRecords(records).filter(function (record) {
      return !hasText(excludeId) || String(record && record.id) !== String(excludeId);
    }).map(function (record) {
      return normalizedPublicNumber(numberOf(record, 'order'));
    }).filter(Boolean));
    var suffix = 1;
    while (used.has(normalizedPublicNumber(base + '-' + suffix))) suffix += 1;
    return base + '-' + suffix;
  }

  function reconcileDuplicateOrderNumbers(records, context) {
    context = context || {};
    var list = deepClone(Array.isArray(records) ? records : []);
    var groups = new Map();
    list.forEach(function (record) {
      var number = normalizedPublicNumber(numberOf(record, 'order'));
      if (!number) return;
      if (!groups.has(number)) groups.set(number, []);
      groups.get(number).push(record);
    });
    var changes = [];
    groups.forEach(function (duplicates) {
      if (duplicates.length < 2) return;
      duplicates.sort(function (left, right) {
        function priority(record) {
          var fields = getFields(record);
          var invoiceBound = hasText(fields.invoiceJson) || hasText(fields.invoiceNo) ? 100 : 0;
          var regular = isRegularOrder(record) ? 50 : 0;
          var stage = Math.max(0, WORKFLOW_STATUSES.indexOf(getWorkflowStatus(record)));
          return invoiceBound + regular + stage;
        }
        var priorityDifference = priority(right) - priority(left);
        if (priorityDifference) return priorityDifference;
        var leftAt = String(left.createdAt || left.completedAt || left.updatedAt || '');
        var rightAt = String(right.createdAt || right.completedAt || right.updatedAt || '');
        return leftAt.localeCompare(rightAt) || String(left.id || '').localeCompare(String(right.id || ''));
      });
      duplicates.slice(1).forEach(function (record) {
        var fields = getFields(record);
        var previousNumber = String(numberOf(record, 'order')).trim();
        var nextNumber = allocateOrderVariantNumber(previousNumber, list, record.id);
        var at = nowIso(context.at);
        var operationId = 'repair-order-number-' + stableHash(String(record.id) + '|' + previousNumber + '|' + nextNumber);
        if (!hasText(fields.originOrderNo)) fields.originOrderNo = previousNumber;
        fields.orderNo = nextNumber;
        if (Object.prototype.hasOwnProperty.call(record, 'orderNo')) record.orderNo = nextNumber;
        record.auditTrail = getAuditHistory(record).concat([{
          eventId: 'evt-' + stableHash(operationId + '|audit'),
          operationId: operationId,
          orderId: record.id,
          dimension: 'public-number',
          action: 'duplicate-order-number-reconciled',
          actor: String(context.actor || 'SehVia Bestandskorrektur'),
          sourceMask: String(context.sourceMask || 'Bestandsprüfung'),
          reason: 'Doppelte Auftragsnummer nachvollziehbar durch freie Unternummer ersetzt.',
          previousOrderNo: previousNumber,
          orderNo: nextNumber,
          at: at
        }]);
        record.updatedAt = at;
        changes.push({orderId: record.id, previousOrderNo: previousNumber, orderNo: nextNumber});
      });
    });
    return {records: list, changes: changes};
  }

  function migrateDeliveredOrdersToPaid(records, context) {
    context = context || {};
    var exclusions = new Set((context.excludedLastNames || []).map(function (name) { return fold(name); }));
    var list = deepClone(Array.isArray(records) ? records : []);
    var changes = [];
    list.forEach(function (record) {
      var fields = getFields(record);
      if (getWorkflowStatus(record) !== 'Ausgeliefert' || exclusions.has(fold(fields.lastName))) return;
      var at = nowIso(context.at);
      var operationId = 'bulk-delivered-paid-' + stableHash(String(record.id) + '|Ausgeliefert|Bezahlt');
      var history = getAuditHistory(record);
      if (history.some(function (event) { return String(event.operationId || '') === operationId; })) return;
      record.workflowStatus = 'Bezahlt';
      fields.workflowStatus = 'Bezahlt';
      if (Object.prototype.hasOwnProperty.call(fields, 'savedWorkflowStatus')) fields.savedWorkflowStatus = 'Bezahlt';
      record.status = 'completed';
      record.workflowStatusUpdatedAt = at;
      record.updatedAt = at;
      record.paidOrderLockedAt = record.paidOrderLockedAt || at;
      record.auditTrail = history.concat([{
        eventId: eventIdFor(record.id, operationId),
        operationId: operationId,
        orderId: record.id,
        dimension: 'workflow',
        from: 'Ausgeliefert',
        to: 'Bezahlt',
        action: 'bulk-delivered-marked-paid',
        actor: String(context.actor || 'Jennifer Gruhne'),
        reason: 'Ausdrücklich beauftragte Bestandsumstellung ausgelieferter Aufträge.',
        at: at
      }]);
      changes.push({orderId: record.id, orderNo: numberOf(record, 'order'), from: 'Ausgeliefert', to: 'Bezahlt'});
    });
    return {records: list, changes: changes};
  }

  function uniqueReferences(values) {
    var byNormalizedValue = new Map();
    values.filter(hasText).forEach(function (value) {
      var trimmed = String(value).trim();
      var normalized = trimmed.toLocaleLowerCase('de');
      if (!byNormalizedValue.has(normalized)) byNormalizedValue.set(normalized, trimmed);
    });
    return Array.from(byNormalizedValue.values());
  }

  function getCustomerIdentity(order) {
    if (!isObject(order)) fail('INVALID_ORDER', 'Für die Kundenreferenz wird ein Auftrag benötigt.', { order: order });
    var fields = getFields(order);
    var publicNumbers = uniqueReferences([
      order.customerNo,
      fields.customerNo
    ]);
    if (publicNumbers.length > 1) {
      fail('CUSTOMER_REFERENCE_CONFLICT', 'Der Auftrag enthält widersprüchliche öffentliche Kundennummern.', {
        dimension: 'customerNo',
        references: publicNumbers,
        orderId: order.id
      });
    }

    var normalizedPublicNumbers = new Set(publicNumbers.map(function (value) {
      return normalizedPublicNumber(value);
    }));
    var explicitTechnicalIds = uniqueReferences([
      order.customerId,
      order.customer_id,
      standaloneCustomerTechnicalId(order),
      fields.customerId,
      fields.customer_id
    ]);
    var masterIds = uniqueReferences([
      order.customerMasterId,
      fields.customerMasterId
    ]).filter(function (value) {
      // Legacy records used customerMasterId as a mirror of customerNo. Such a
      // mirror is not a second technical identity and must not conflict with a
      // genuine UUID/customer_id.
      return !normalizedPublicNumbers.has(normalizedPublicNumber(value));
    });
    var technicalIds = uniqueReferences(explicitTechnicalIds.concat(masterIds));
    if (technicalIds.length > 1) {
      fail('CUSTOMER_REFERENCE_CONFLICT', 'Der Auftrag enthält widersprüchliche technische Kunden-IDs.', {
        dimension: 'customerId',
        references: technicalIds,
        orderId: order.id
      });
    }
    return deepFreeze({
      customerId: technicalIds.length ? technicalIds[0] : null,
      customerNo: publicNumbers.length ? publicNumbers[0] : null
    });
  }

  function getCustomerReference(order) {
    var identity = getCustomerIdentity(order);
    return identity.customerId || identity.customerNo || null;
  }

  var DUPLICATE_TOP_LEVEL_REMOVE = deepFreeze([
    'completedAt',
    'deletedAt',
    'trash',
    'recycleBin',
    'invoiceIdentity',
    'invoiceNo',
    'invoiceId',
    'invoiceSnapshot',
    'payment',
    'paymentPlan',
    'paidAt',
    'draftNo',
    'originDraftNo',
    'originQuoteNo',
    'approval',
    'quoteApproval',
    'shipment',
    'shipping',
    'tracking',
    'deliveredAt',
    'statusHistory',
    'workflowHistory',
    'auditTrail',
    'duplication'
  ]);

  var DUPLICATE_FIELD_REMOVE = deepFreeze([
    'invoiceJson',
    'invoiceNo',
    'invoiceId',
    'invoiceNumber',
    'invoiceDate',
    'invoiceSnapshot',
    'paymentPlanJson',
    'paymentId',
    'paymentReference',
    'paymentTransactionId',
    'paidAt',
    'draftNo',
    'originDraftNo',
    'originQuoteNo',
    'quoteNo',
    'quoteCreatedAt',
    'quoteApprovedBy',
    'quoteApprovedAt',
    'approvedBy',
    'approvedAt',
    'supplierOrderNo',
    'purchaseOrderNo',
    'shippingStatus',
    'shipmentId',
    'shipmentNo',
    'trackingNumber',
    'trackingCode',
    'shippedAt',
    'deliveredAt',
    'customerSignatureData',
    'customerSignatureTimestamp',
    'customerSignatureFingerprint',
    'statusHistory',
    'workflowStatusHistory'
  ]);

  function duplicateOrder(source, context) {
    context = context || {};
    if (!isObject(source)) fail('INVALID_ORDER', 'Zum Duplizieren wird ein Auftrag benötigt.', { source: source });
    var operationId = hasText(context.operationId) ? String(context.operationId).trim() : '';
    if (!operationId) {
      fail('MISSING_OPERATION_ID', 'Zum idempotenten Duplizieren wird eine operationId benötigt.', {
        sourceOrderId: source.id
      });
    }
    var sourceId = source.id;
    if (!hasText(sourceId)) fail('MISSING_ORDER_ID', 'Der Quellauftrag besitzt keine technische ID.', {});
    var customerIdentity = getCustomerIdentity(source);
    if (!customerIdentity.customerId && !customerIdentity.customerNo) {
      fail('MISSING_CUSTOMER_REFERENCE', 'Der Auftrag kann ohne stabile Kundenreferenz nicht sicher dupliziert werden.', {
        sourceOrderId: sourceId
      });
    }

    var records = flattenRecords(context.records || []);
    var sameOperation = records.filter(function (record) {
      return record && record.duplication &&
        String(record.duplication.operationId || '') === operationId;
    });
    if (sameOperation.length) {
      var exact = sameOperation.find(function (record) {
        return String(record.duplication.sourceOrderId || '') === String(sourceId);
      });
      if (exact) return normalizeOrder(exact);
      fail('OPERATION_ID_REUSED', 'Die operationId wurde bereits zum Duplizieren eines anderen Auftrags verwendet.', {
        operationId: operationId,
        existingSourceOrderId: sameOperation[0].duplication.sourceOrderId,
        sourceOrderId: sourceId
      });
    }

    var at = nowIso(context.at);
    var id = hasText(context.id)
      ? context.id
      : 'order-' + stableHash(String(sourceId) + '|' + operationId);
    var idCollision = records.find(function (record) {
      return String(record && record.id) === String(id);
    });
    if (idCollision) {
      fail('DUPLICATE_TECHNICAL_ID', 'Die neue technische Auftrags-ID ist bereits vergeben.', {
        id: id,
        sourceOrderId: sourceId
      });
    }
    var draftNo = hasText(context.draftNo)
      ? String(context.draftNo).trim()
      : allocatePublicNumber('draft', records);
    assertPublicNumberUnique('draft', draftNo, records);

    var copy = deepClone(source);
    DUPLICATE_TOP_LEVEL_REMOVE.forEach(function (key) { delete copy[key]; });
    copy.id = id;
    copy.createdAt = at;
    copy.updatedAt = at;
    copy.workflowStatusUpdatedAt = at;
    copy.status = 'draft';
    copy.workflowStatus = 'Entwurf';
    copy.paymentStatus = 'Offen';
    copy.duplication = {
      sourceOrderId: sourceId,
      operationId: operationId,
      createdAt: at
    };
    delete copy.orderNo;
    delete copy.orderNumber;
    if (!isObject(copy.data)) copy.data = {};
    if (!isObject(copy.data.fields)) copy.data.fields = {};
    DUPLICATE_FIELD_REMOVE.forEach(function (key) { delete copy.data.fields[key]; });
    copy.data.recordId = id;
    delete copy.data.fields.orderNo;
    copy.data.fields.draftNo = draftNo;
    copy.data.fields.date = at.slice(0, 10);
    copy.data.fields.workflowStatus = 'Entwurf';
    copy.data.fields.paymentStatus = 'Offen';
    copy.data.fields.deposit = '0';
    if (hasText(copy.data.fields.totalPrice)) {
      copy.data.fields.balance = String(copy.data.fields.totalPrice);
    } else {
      delete copy.data.fields.balance;
    }
    var consent = source.data && source.data.checks && source.data.checks['id:emailStatusConsent'];
    copy.data.checks = consent ? { 'id:emailStatusConsent': true } : {};
    copy.data.results = {};
    copy.data.level = 0;
    copy.data.eye = 'R';
    return normalizeOrder(copy);
  }

  function invoiceSnapshotFrom(order) {
    var fields = deepClone(getFields(order));
    var legacyInvoice = parseInvoiceJson(fields);
    if (legacyInvoice) return legacyInvoice;
    [
      'invoiceJson',
      'invoiceNo',
      'invoiceId',
      'invoiceNumber',
      'workflowStatus',
      'savedWorkflowStatus',
      'paymentStatus',
      'statusHistory',
      'workflowStatusHistory'
    ].forEach(function (key) { delete fields[key]; });
    return {
      schemaVersion: 1,
      orderId: order.id,
      orderNo: fields.orderNo || order.orderNo || order.orderNumber || '',
      customerReference: getCustomerReference(order),
      workflowStatus: getWorkflowStatus(order),
      fields: fields
    };
  }

  function verifyInvoiceIdentity(order) {
    if (!isObject(order) || !isObject(order.invoiceIdentity)) return false;
    var identity = order.invoiceIdentity;
    if (!isObject(identity.snapshot) || !hasText(identity.snapshotHash)) return false;
    return 'fnv1a-' + stableHash(identity.snapshot) === identity.snapshotHash;
  }

  function invoiceTechnicalIdOf(record) {
    var fields = getFields(record);
    var legacy = parseInvoiceJson(fields);
    return (record && record.invoiceIdentity && record.invoiceIdentity.invoiceId) ||
      (record && record.invoiceId) ||
      fields.invoiceId ||
      (legacy && legacy.invoiceId) ||
      '';
  }

  function assertInvoiceTechnicalIdUnique(invoiceId, records, excludeOrderId) {
    if (!hasText(invoiceId)) {
      fail('INVALID_INVOICE_ID', 'Die technische Rechnungs-ID darf nicht leer sein.', {
        invoiceId: invoiceId
      });
    }
    var normalized = String(invoiceId).trim();
    var collisions = flattenRecords(records).filter(function (record) {
      if (hasText(excludeOrderId) && String(record && record.id) === String(excludeOrderId)) return false;
      return String(invoiceTechnicalIdOf(record)).trim() === normalized;
    });
    if (collisions.length) {
      fail('DUPLICATE_INVOICE_ID', 'Die technische Rechnungs-ID ist bereits einer anderen Rechnung zugeordnet.', {
        invoiceId: normalized,
        conflictingOrderIds: collisions.map(function (record) { return record && record.id; })
      });
    }
    return true;
  }

  function ensureInvoiceIdentity(order, context) {
    context = context || {};
    var next = normalizeOrder(order);
    if (!isRegularOrder(next)) {
      fail('NON_BILLABLE_STATUS', 'Entwürfe und Kostenvoranschläge dürfen keine Rechnung oder Rechnungsposition erzeugen.', {
        orderId: next.id,
        workflowStatus: getWorkflowStatus(next)
      });
    }
    var operationId = hasText(context.operationId) ? String(context.operationId).trim() : '';
    if (!operationId) {
      fail('MISSING_OPERATION_ID', 'Für die Rechnungserstellung wird eine operationId benötigt.', {
        orderId: next.id
      });
    }
    if (!hasText(next.id)) fail('MISSING_ORDER_ID', 'Der Auftrag besitzt keine technische ID.', {});

    var records = flattenRecords(context.records || []);
    var operationCollision = records.find(function (record) {
      return record && record.invoiceIdentity &&
        String(record.invoiceIdentity.operationId || '') === operationId &&
        String(record.id) !== String(next.id);
    });
    if (operationCollision) {
      fail('OPERATION_ID_REUSED', 'Die operationId wurde bereits für eine andere Rechnung verwendet.', {
        operationId: operationId,
        existingOrderId: operationCollision.id,
        orderId: next.id
      });
    }

    var requestedInvoiceId = hasText(context.invoiceId) ? String(context.invoiceId).trim() : '';
    if (isObject(next.invoiceIdentity)) {
      if (!verifyInvoiceIdentity(next)) {
        fail('INVOICE_SNAPSHOT_TAMPERED', 'Der unveränderliche Rechnungssnapshot stimmt nicht mehr mit seinem Hash überein.', {
          orderId: next.id,
          invoiceIdentity: next.invoiceIdentity
        });
      }
      if (hasText(context.invoiceNo) &&
          normalizedPublicNumber(context.invoiceNo) !== normalizedPublicNumber(next.invoiceIdentity.invoiceNo)) {
        fail('INVOICE_IDENTITY_CONFLICT', 'Dem Auftrag ist bereits eine andere Rechnungsnummer zugeordnet.', {
          existing: next.invoiceIdentity.invoiceNo,
          requested: context.invoiceNo
        });
      }
      if (requestedInvoiceId && requestedInvoiceId !== String(next.invoiceIdentity.invoiceId || '').trim()) {
        fail('INVOICE_IDENTITY_CONFLICT', 'Dem Auftrag ist bereits eine andere technische Rechnungs-ID zugeordnet.', {
          existing: next.invoiceIdentity.invoiceId,
          requested: requestedInvoiceId
        });
      }
      assertInvoiceTechnicalIdUnique(next.invoiceIdentity.invoiceId, records, next.id);
      next.invoiceIdentity = deepFreeze(deepClone(next.invoiceIdentity));
      return next;
    }

    var legacy = parseInvoiceJson(next.data.fields);
    var invoiceNo = hasText(context.invoiceNo)
      ? String(context.invoiceNo).trim()
      : (legacy && hasText(legacy.invoiceNo)
        ? String(legacy.invoiceNo).trim()
        : allocatePublicNumber('invoice', records));
    assertPublicNumberUnique('invoice', invoiceNo, records, next.id);
    var at = nowIso(context.at);
    var snapshot = deepClone(context.snapshot !== undefined ? context.snapshot : invoiceSnapshotFrom(next));
    if (!isObject(snapshot)) {
      fail('INVALID_INVOICE_SNAPSHOT', 'Der Rechnungssnapshot muss ein Objekt sein.', {
        snapshot: context.snapshot
      });
    }
    var invoiceId = requestedInvoiceId || ('invoice-' + stableHash(String(next.id) + '|' + operationId));
    assertInvoiceTechnicalIdUnique(invoiceId, records, next.id);
    var identity = {
      invoiceId: invoiceId,
      invoiceNo: invoiceNo,
      operationId: operationId,
      orderId: next.id,
      createdAt: at,
      snapshot: snapshot,
      snapshotHash: 'fnv1a-' + stableHash(snapshot)
    };
    next.invoiceIdentity = deepFreeze(identity);
    next.updatedAt = at;
    return next;
  }

  function correctInvoiceNumber(order, invoiceNo, records, at) {
    var next = normalizeOrder(order);
    var oldNo = numberOf(next, 'invoice');
    invoiceNo = String(invoiceNo || '').trim();
    if (!oldNo || !invoiceNo) fail('INVALID_PUBLIC_NUMBER', 'Bitte eine Rechnungsnummer eingeben.', {});
    if (normalizedPublicNumber(oldNo) === normalizedPublicNumber(invoiceNo)) return next;
    if (next.invoiceIdentity && !verifyInvoiceIdentity(next)) fail('INVOICE_SNAPSHOT_TAMPERED', 'Der Rechnungssnapshot ist nicht gültig.', { orderId: next.id });
    assertPublicNumberUnique('invoice', invoiceNo, records, next.id);
    var saved = parseInvoiceJson(next.data.fields);
    if (saved) {
      saved = deepClone(saved);
      saved.invoiceNo = invoiceNo;
      next.data.fields.invoiceJson = JSON.stringify(saved);
    }
    if (next.invoiceIdentity) {
      var identity = deepClone(next.invoiceIdentity);
      identity.invoiceNo = invoiceNo;
      identity.snapshot.invoiceNo = invoiceNo;
      identity.snapshotHash = 'fnv1a-' + stableHash(identity.snapshot);
      next.invoiceIdentity = identity;
    }
    if (hasText(next.invoiceNo)) next.invoiceNo = invoiceNo;
    if (hasText(next.data.fields.invoiceNo)) next.data.fields.invoiceNo = invoiceNo;
    if (hasText(next.data.fields.papierkramInvoiceNo)) next.data.fields.papierkramInvoiceNo = invoiceNo;
    next.auditTrail = getAuditHistory(next).concat([{ action: 'invoice-number-corrected', from: oldNo, to: invoiceNo, at: nowIso(at), actor: 'Benutzer', reason: 'Manuelle Rechnungsnummernkorrektur' }]);
    next.updatedAt = nowIso(at);
    return next;
  }

  function correctOrderCustomerNumber(order, oldNo, newNo, at) {
    var next = normalizeOrder(order);
    var fields = next.data.fields;
    if (normalizedPublicNumber(fields.customerNo) !== normalizedPublicNumber(oldNo)) return next;
    if (next.invoiceIdentity && !verifyInvoiceIdentity(next)) fail('INVOICE_SNAPSHOT_TAMPERED', 'Der Rechnungssnapshot ist nicht gültig.', { orderId: next.id });
    fields.customerNo = newNo;
    if (normalizedPublicNumber(fields.customerMasterId) === normalizedPublicNumber(oldNo)) fields.customerMasterId = newNo;
    if (normalizedPublicNumber(next.customerNo) === normalizedPublicNumber(oldNo)) next.customerNo = newNo;
    if (normalizedPublicNumber(next.customerMasterId) === normalizedPublicNumber(oldNo)) next.customerMasterId = newNo;
    var saved = parseInvoiceJson(fields);
    if (saved && normalizedPublicNumber(saved.customerNo) === normalizedPublicNumber(oldNo)) {
      saved = deepClone(saved);
      saved.customerNo = newNo;
      fields.invoiceJson = JSON.stringify(saved);
    }
    if (next.invoiceIdentity && normalizedPublicNumber(next.invoiceIdentity.snapshot.customerNo) === normalizedPublicNumber(oldNo)) {
      var identity = deepClone(next.invoiceIdentity);
      identity.snapshot.customerNo = newNo;
      identity.snapshotHash = 'fnv1a-' + stableHash(identity.snapshot);
      next.invoiceIdentity = identity;
    }
    next.auditTrail = getAuditHistory(next).concat([{ action: 'customer-number-corrected', from: oldNo, to: newNo, at: nowIso(at), actor: 'Benutzer' }]);
    next.updatedAt = nowIso(at);
    return next;
  }

  function statusChanged(base, candidate) {
    return getWorkflowStatus(base) !== getWorkflowStatus(candidate);
  }

  function paymentRank(status) {
    status = normalizePaymentStatus(status);
    if (status === 'Offen') return 0;
    if (status === 'Teilbezahlt') return 1;
    if (status === 'Bezahlt') return 2;
    return 99;
  }

  function auditOperationConflicts(left, right) {
    var conflicts = [];
    var leftByOperation = new Map();
    rawAuditEvents(left).forEach(function (event) {
      if (hasText(event.operationId)) leftByOperation.set(String(event.operationId), event);
    });
    rawAuditEvents(right).forEach(function (event) {
      if (!hasText(event.operationId)) return;
      var existing = leftByOperation.get(String(event.operationId));
      if (existing && !equal(existing, event)) {
        conflicts.push({
          code: 'OPERATION_ID_CONFLICT',
          path: 'auditTrail[operationId=' + event.operationId + ']',
          base: undefined,
          local: existing,
          remote: event,
          message: 'Dieselbe operationId bezeichnet in beiden Datenständen unterschiedliche Ereignisse.'
        });
      }
    });
    return conflicts;
  }

  function mergeContentView(order) {
    var view = deepClone(order);
    [
      'status',
      'workflowStatus',
      'paymentStatus',
      'workflowStatusUpdatedAt',
      'completedAt',
      'updatedAt',
      'auditTrail',
      'statusHistory',
      'workflowHistory'
    ].forEach(function (key) { delete view[key]; });
    if (isObject(view.data) && isObject(view.data.fields)) {
      FIELD_CONTENT_BLOCKLIST.forEach(function (key) { delete view.data.fields[key]; });
    }
    return view;
  }

  function contentConflicts(base, local, remote, path, conflicts) {
    if (equal(local, remote) || equal(local, base) || equal(remote, base)) return;
    if (isObject(base) && isObject(local) && isObject(remote)) {
      var keys = Array.from(new Set(Object.keys(base).concat(Object.keys(local), Object.keys(remote))));
      keys.forEach(function (key) {
        contentConflicts(base[key], local[key], remote[key], path ? path + '.' + key : key, conflicts);
      });
      return;
    }
    conflicts.push({
      code: 'CONTENT_CONFLICT',
      path: path,
      base: deepClone(base),
      local: deepClone(local),
      remote: deepClone(remote),
      message: 'Dieses Inhaltsfeld wurde in beiden Datenständen unterschiedlich geändert.'
    });
  }

  function hasExplicitStatusCorrection(order, from, to) {
    return getAuditHistory(order).some(function (event) {
      return event.action === 'status-correction' &&
        event.from === from &&
        event.to === to &&
        hasText(event.reason);
    });
  }

  function detectMergeConflicts(base, local, remote) {
    var conflicts = [];
    var baseIssues = getConsistencyIssues(base);
    var localIssues = getConsistencyIssues(local);
    var remoteIssues = getConsistencyIssues(remote);
    [baseIssues, localIssues, remoteIssues].forEach(function (issues, index) {
      issues.forEach(function (issue) {
        conflicts.push({
          code: issue.code,
          path: (index === 0 ? 'base.' : index === 1 ? 'local.' : 'remote.') + issue.path,
          base: index === 0 ? issue.value : undefined,
          local: index === 1 ? issue.value : undefined,
          remote: index === 2 ? issue.value : undefined,
          message: issue.message
        });
      });
    });
    if (conflicts.length) return conflicts;

    var b = normalizeOrder(base);
    var l = normalizeOrder(local);
    var r = normalizeOrder(remote);
    if (String(b.id) !== String(l.id) || String(b.id) !== String(r.id)) {
      conflicts.push({
        code: 'IDENTITY_CONFLICT',
        path: 'id',
        base: b.id,
        local: l.id,
        remote: r.id,
        message: 'Nur Datenstände desselben technischen Auftrags dürfen zusammengeführt werden.'
      });
      return conflicts;
    }

    var bs = b.workflowStatus;
    var ls = l.workflowStatus;
    var rs = r.workflowStatus;
    if (ls !== bs && !canReachStatus(bs, ls) && !hasExplicitStatusCorrection(l, bs, ls)) {
      conflicts.push({
        code: 'STATUS_REGRESSION',
        path: 'workflowStatus',
        base: bs,
        local: ls,
        remote: rs,
        message: 'Der lokale Datenstand enthält einen unerlaubten Statusrücksprung.'
      });
    }
    if (rs !== bs && !canReachStatus(bs, rs) && !hasExplicitStatusCorrection(r, bs, rs)) {
      conflicts.push({
        code: 'STATUS_REGRESSION',
        path: 'workflowStatus',
        base: bs,
        local: ls,
        remote: rs,
        message: 'Der entfernte Datenstand enthält einen unerlaubten Statusrücksprung.'
      });
    }
    if (ls !== rs && ls !== bs && rs !== bs) {
      conflicts.push({
        code: 'WORKFLOW_STATUS_CONFLICT',
        path: 'workflowStatus',
        base: bs,
        local: ls,
        remote: rs,
        message: 'Beide Datenstände haben den Status unterschiedlich weiterentwickelt.'
      });
    }

    var bp = b.paymentStatus;
    var lp = l.paymentStatus;
    var rp = r.paymentStatus;
    if (paymentRank(lp) < paymentRank(bp)) {
      conflicts.push({
        code: 'PAYMENT_STATUS_REGRESSION',
        path: 'paymentStatus',
        base: bp,
        local: lp,
        remote: rp,
        message: 'Der lokale Datenstand würde den Zahlungsstatus zurücksetzen.'
      });
    }
    if (paymentRank(rp) < paymentRank(bp)) {
      conflicts.push({
        code: 'PAYMENT_STATUS_REGRESSION',
        path: 'paymentStatus',
        base: bp,
        local: lp,
        remote: rp,
        message: 'Der entfernte Datenstand würde den Zahlungsstatus zurücksetzen.'
      });
    }
    if (lp !== rp && lp !== bp && rp !== bp) {
      conflicts.push({
        code: 'PAYMENT_STATUS_CONFLICT',
        path: 'paymentStatus',
        base: bp,
        local: lp,
        remote: rp,
        message: 'Beide Datenstände haben den Zahlungsstatus unterschiedlich geändert.'
      });
    }

    conflicts = conflicts.concat(auditOperationConflicts(l, r));
    contentConflicts(
      mergeContentView(b),
      mergeContentView(l),
      mergeContentView(r),
      '',
      conflicts
    );
    return conflicts;
  }

  function threeWayMerge(base, local, remote) {
    if (equal(local, remote)) return deepClone(local);
    if (equal(local, base)) return deepClone(remote);
    if (equal(remote, base)) return deepClone(local);
    if (isObject(base) && isObject(local) && isObject(remote)) {
      var result = {};
      var keys = Array.from(new Set(Object.keys(base).concat(Object.keys(local), Object.keys(remote))));
      keys.forEach(function (key) {
        result[key] = threeWayMerge(base[key], local[key], remote[key]);
      });
      return result;
    }
    return deepClone(local);
  }

  function selectThreeWay(base, local, remote) {
    if (local === remote) return local;
    if (local === base) return remote;
    if (remote === base) return local;
    return local;
  }

  function unionAudits(left, right) {
    var events = rawAuditEvents(left).concat(rawAuditEvents(right));
    var byKey = new Map();
    events.forEach(function (event, index) {
      var key = hasText(event.operationId)
        ? 'operation:' + event.operationId
        : (hasText(event.eventId) ? 'event:' + event.eventId : 'legacy:' + index + ':' + stableHash(event));
      if (!byKey.has(key)) byKey.set(key, deepClone(event));
    });
    return Array.from(byKey.values()).sort(function (a, b) {
      return String(a.at || '').localeCompare(String(b.at || ''));
    });
  }

  function latestTimestamp(values) {
    return values.filter(hasText).map(function (value) {
      var parsed = new Date(value);
      return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : '';
    }).filter(Boolean).sort().pop();
  }

  function mergeOrder(base, local, remote, context) {
    context = context || {};
    var conflicts = detectMergeConflicts(base, local, remote);
    if (conflicts.length) return { order: null, conflicts: conflicts };

    var b = normalizeOrder(base);
    var l = normalizeOrder(local);
    var r = normalizeOrder(remote);
    var merged = threeWayMerge(mergeContentView(b), mergeContentView(l), mergeContentView(r));
    var workflowStatus = selectThreeWay(b.workflowStatus, l.workflowStatus, r.workflowStatus);
    var paymentStatus = selectThreeWay(b.paymentStatus, l.paymentStatus, r.paymentStatus);
    merged.workflowStatus = workflowStatus;
    merged.paymentStatus = paymentStatus;
    merged.status = workflowStatus === 'Entwurf' || workflowStatus === 'Kostenvoranschlag' ? 'draft' : 'completed';
    merged.auditTrail = unionAudits(l, r);
    merged.workflowStatusUpdatedAt = latestTimestamp([
      b.workflowStatusUpdatedAt,
      l.workflowStatusUpdatedAt,
      r.workflowStatusUpdatedAt
    ]);
    merged.updatedAt = context.at
      ? nowIso(context.at)
      : latestTimestamp([b.updatedAt, l.updatedAt, r.updatedAt]);
    if (workflowStatus !== 'Entwurf' && workflowStatus !== 'Kostenvoranschlag') {
      merged.completedAt = latestTimestamp([b.completedAt, l.completedAt, r.completedAt]) ||
        merged.workflowStatusUpdatedAt ||
        merged.updatedAt;
    }
    merged = normalizeOrder(merged);
    return { order: merged, conflicts: [] };
  }

  function professionalApprovalFingerprint(order, input) {
    input = input || {};
    var completionStatus = String(input.conflictType || '') === 'order-completion-review' ? (input.newStatus || '') : null;
    return stableHash(stableStringify({
      orderId: order && order.id,
      conflictType: String(input.conflictType || ''),
      values: input.values || {},
      previousStatus: completionStatus === null ? (input.previousStatus || '') : completionStatus,
      newStatus: input.newStatus || ''
    }));
  }

  function createProfessionalApproval(order, input) {
    input = input || {};
    var next = normalizeOrder(order);
    var conflictType = String(input.conflictType || '').trim();
    if (!hasText(next.id) || !conflictType || !isObject(input.values)) {
      fail('INVALID_APPROVAL', 'Auftrag, Konfliktart und bestätigte Werte werden für die Freigabe benötigt.');
    }
    if (input.technical === true || NON_OVERRIDABLE_CONFLICTS.indexOf(conflictType) >= 0) {
      fail('TECHNICAL_APPROVAL_FORBIDDEN', 'Dieser technische oder rechtlich zwingende Fehler kann nicht fachlich freigegeben werden.', {
        orderId: next.id, conflictType: conflictType
      });
    }
    if (input.identityConfirmed !== true || input.confirmed !== true ||
        String(input.approvedBy || '').trim() !== PROFESSIONAL_ADMIN.name ||
        String(input.approverUserId || '').trim() !== PROFESSIONAL_ADMIN.userId) {
      fail('APPROVAL_IDENTITY_REQUIRED', 'Die Vorauswahl erteilt keine Freigabe. Jennifer Gruhne muss Identität und Entscheidung ausdrücklich bestätigen.');
    }
    var reason = String(input.reason || '').trim() || 'Fachlich bestätigt – keine Begründung angegeben.';
    var fingerprint = professionalApprovalFingerprint(next, input);
    if (hasText(input.fingerprint) && String(input.fingerprint) !== fingerprint) {
      fail('APPROVAL_FINGERPRINT_MISMATCH', 'Die angezeigten Werte haben sich vor der Freigabe geändert.');
    }
    var operationId = String(input.operationId || '').trim();
    if (!operationId) fail('MISSING_OPERATION_ID', 'Die Freigabe benötigt eine eindeutige operationId.');
    var approvals = Array.isArray(next.professionalApprovals) ? deepClone(next.professionalApprovals) : [];
    var existing = approvals.find(function (approval) { return approval.operationId === operationId; });
    if (existing) {
      if (existing.fingerprint === fingerprint) return next;
      fail('OPERATION_ID_REUSED', 'Die operationId wurde bereits für eine andere Freigabe verwendet.');
    }
    var at = nowIso(input.at);
    var approvalId = 'approval-' + stableHash(String(next.id) + '|' + conflictType + '|' + fingerprint + '|' + operationId);
    var approval = {
      approvalId: approvalId,
      operationId: operationId,
      orderId: next.id,
      conflictType: conflictType,
      values: deepClone(input.values),
      previousStatus: input.previousStatus || '',
      newStatus: input.newStatus || '',
      fingerprint: fingerprint,
      approvedBy: PROFESSIONAL_ADMIN.name,
      approverUserId: PROFESSIONAL_ADMIN.userId,
      role: PROFESSIONAL_ADMIN.role,
      at: at,
      sourceMask: String(input.sourceMask || '').trim(),
      reason: reason,
      appVersion: String(input.appVersion || '').trim()
    };
    next.professionalApprovals = approvals.concat([approval]);
    next.auditTrail = getAuditHistory(next).concat([{
      eventId: 'evt-' + stableHash(approvalId + '|audit'),
      operationId: operationId,
      orderId: next.id,
      dimension: 'professional-approval',
      action: 'professional-approved',
      actor: PROFESSIONAL_ADMIN.name,
      actorUserId: PROFESSIONAL_ADMIN.userId,
      actorRole: PROFESSIONAL_ADMIN.role,
      sourceMask: approval.sourceMask,
      reason: reason,
      conflictType: conflictType,
      fingerprint: fingerprint,
      approvalId: approvalId,
      at: at
    }]);
    next.updatedAt = at;
    return normalizeOrder(next);
  }

  function hasProfessionalApproval(order, input) {
    input = input || {};
    var fingerprint = professionalApprovalFingerprint(order, input);
    return (Array.isArray(order && order.professionalApprovals) ? order.professionalApprovals : []).some(function (approval) {
      return approval && approval.conflictType === String(input.conflictType || '') &&
        approval.fingerprint === fingerprint && approval.approvedBy === PROFESSIONAL_ADMIN.name &&
        approval.approverUserId === PROFESSIONAL_ADMIN.userId;
    });
  }

  return deepFreeze({
    version: DOMAIN_VERSION,
    SehViaDomainError: SehViaDomainError,
    STATUS_CATALOG: STATUS_CATALOG,
    WORKFLOW_STATUSES: WORKFLOW_STATUSES,
    PAYMENT_STATUSES: PAYMENT_STATUSES,
    STATUS_ALIASES: STATUS_ALIASES,
    PROFESSIONAL_ADMIN: PROFESSIONAL_ADMIN,
    NON_OVERRIDABLE_CONFLICTS: NON_OVERRIDABLE_CONFLICTS,
    TRANSITION_MATRIX: TRANSITION_MATRIX,
    normalizeWorkflowStatus: normalizeWorkflowStatus,
    normalizePaymentStatus: normalizePaymentStatus,
    getWorkflowStatus: getWorkflowStatus,
    normalizeOrder: normalizeOrder,
    getConsistencyIssues: getConsistencyIssues,
    requiresCorrection: requiresCorrection,
    resolveOrderStatus: resolveOrderStatus,
    getAuditHistory: getAuditHistory,
    isRegularOrder: isRegularOrder,
    allowedTransitions: allowedTransitions,
    isTransitionAllowed: isTransitionAllowed,
    transitionOrder: transitionOrder,
    saveOrderContent: saveOrderContent,
    updateOrderContent: updateOrderContent,
    allocatePublicNumber: allocatePublicNumber,
    allocateOrderVariantNumber: allocateOrderVariantNumber,
    reconcileDuplicateOrderNumbers: reconcileDuplicateOrderNumbers,
    migrateDeliveredOrdersToPaid: migrateDeliveredOrdersToPaid,
    assertPublicNumberUnique: assertPublicNumberUnique,
    publicNumberConflicts: publicNumberConflicts,
    getCustomerIdentity: getCustomerIdentity,
    getCustomerReference: getCustomerReference,
    duplicateOrder: duplicateOrder,
    ensureInvoiceIdentity: ensureInvoiceIdentity,
    correctInvoiceNumber: correctInvoiceNumber,
    correctOrderCustomerNumber: correctOrderCustomerNumber,
    verifyInvoiceIdentity: verifyInvoiceIdentity,
    detectMergeConflicts: detectMergeConflicts,
    mergeOrder: mergeOrder,
    professionalApprovalFingerprint: professionalApprovalFingerprint,
    createProfessionalApproval: createProfessionalApproval,
    hasProfessionalApproval: hasProfessionalApproval,
    stableStringify: stableStringify
  });
});
