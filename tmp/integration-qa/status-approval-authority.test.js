'use strict';

const assert = require('assert');
const domain = require('../../browser_test_merge_31042/sehvia-domain.js');

function order(status = 'Auftragsbestätigung') {
  return domain.normalizeOrder({
    id: 'order-authority-1', status: 'completed', workflowStatus: status,
    updatedAt: '2026-08-24T08:00:00.000Z',
    data: { fields: { workflowStatus: status, orderNo: '10456', customerNo: 'K-00234' } }
  });
}

const base = order();
const saved = domain.saveOrderContent(base, { fields: { note: 'bestätigt' } }, {
  at: '2026-08-24T08:01:00.000Z', confirmed: true,
  expectedUpdatedAt: '2026-08-24T08:00:00.000Z'
});
assert.equal(saved.workflowStatus, 'Auftragsbestätigung');
assert.equal(saved.data.fields.workflowStatus, 'Auftragsbestätigung');
assert.equal(saved.confirmedRevision, 1);

assert.throws(() => domain.saveOrderContent(saved, { fields: { note: 'alt' } }, {
  expectedUpdatedAt: '2026-08-24T08:00:00.000Z'
}), error => error.code === 'STALE_ORDER_VERSION');

const changed = domain.transitionOrder(saved, 'Bestellt', {
  operationId: 'status-change-1', action: 'status-selected', actor: 'Jennifer Gruhne',
  actorUserId: 'admin-jennifer-gruhne', actorRole: 'Administratorin',
  sourceMask: 'Auftragsübersicht', expectedUpdatedAt: saved.updatedAt,
  at: '2026-08-24T08:02:00.000Z', records: [saved]
});
assert.equal(changed.workflowStatus, 'Bestellt');
assert.equal(changed.auditTrail.at(-1).sourceMask, 'Auftragsübersicht');
assert.equal(changed.auditTrail.at(-1).actorUserId, 'admin-jennifer-gruhne');

const approvalInput = {
  conflictType: 'mixed-sign-refraction', values: { right: '+1,00', left: '-1,00' },
  previousStatus: 'Bestellt', newStatus: 'Bestellt', approvedBy: 'Jennifer Gruhne',
  approverUserId: 'admin-jennifer-gruhne', identityConfirmed: true, confirmed: true,
  reason: 'Messwerte fachlich geprüft', sourceMask: 'Refraktion', appVersion: '3.10.66',
  operationId: 'approval-1', at: '2026-08-24T08:03:00.000Z'
};
const approved = domain.createProfessionalApproval(changed, approvalInput);
assert.equal(approved.professionalApprovals.length, 1);
assert.equal(approved.professionalApprovals[0].approvedBy, 'Jennifer Gruhne');
assert(domain.hasProfessionalApproval(approved, approvalInput));
assert.equal(domain.createProfessionalApproval(approved, approvalInput).professionalApprovals.length, 1);

assert.throws(() => domain.createProfessionalApproval(changed, {
  ...approvalInput, operationId: 'approval-no-identity', identityConfirmed: false
}), error => error.code === 'APPROVAL_IDENTITY_REQUIRED');
assert.throws(() => domain.createProfessionalApproval(changed, {
  ...approvalInput, operationId: 'approval-technical', conflictType: 'duplicate-public-number'
}), error => error.code === 'TECHNICAL_APPROVAL_FORBIDDEN');

const modifiedInput = { ...approvalInput, values: { right: '+2,00', left: '-1,00' } };
assert.equal(domain.hasProfessionalApproval(approved, modifiedInput), false);

console.log('status-approval-authority: PASS');
