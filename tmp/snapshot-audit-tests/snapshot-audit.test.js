'use strict';

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const testRoot = __dirname;
const repositoryRoot = path.resolve(testRoot, '..', '..');
const toolPath = path.join(repositoryRoot, 'tools', 'sehvia-snapshot-audit.js');
const fixturePath = name => path.join(testRoot, 'fixtures', name + '.json');
const audit = require(toolPath);

let passed = 0;

function test(name, action) {
  try {
    action();
    passed += 1;
    process.stdout.write('ok ' + passed + ' - ' + name + '\n');
  } catch (error) {
    process.stderr.write('not ok - ' + name + '\n' + (error.stack || error) + '\n');
    process.exitCode = 1;
  }
}

function readFixture(name) {
  return fs.readFileSync(fixturePath(name));
}

function directReport(name) {
  return audit.auditBuffer(readFixture(name));
}

function cli(name, extraArguments) {
  return spawnSync(process.execPath, [toolPath, fixturePath(name), ...(extraArguments || [])], {
    cwd: repositoryRoot,
    encoding: 'utf8'
  });
}

function codes(findings) {
  return new Set(findings.map(finding => finding.code));
}

test('sauberer Recovery-Export wird vollständig und ohne P0 erkannt', () => {
  const report = directReport('clean-recovery-export');
  assert.strictEqual(report.exitCode, 0);
  assert.strictEqual(report.verdict, 'ok');
  assert.deepStrictEqual(report.p0, []);
  assert.strictEqual(report.selection.orders, '$.currentInventory.idb.orders');
  assert.strictEqual(report.selection.customers, '$.currentInventory.customers');
  assert.strictEqual(report.counts.orders.total, 2);
  assert.strictEqual(report.counts.orders.active, 1);
  assert.strictEqual(report.counts.orders.drafts, 1);
  assert.strictEqual(report.counts.drafts.total, 1);
  assert.strictEqual(report.counts.customers.total, 1);
  assert(report.source.schemasDetected.includes('recovery-export'));
});

test('SHA-256 bezieht sich exakt auf die unveränderten Eingabebytes', () => {
  const before = readFixture('clean-recovery-export');
  const report = audit.auditBuffer(before);
  const after = readFixture('clean-recovery-export');
  const independentHash = crypto.createHash('sha256').update(before).digest('hex');
  assert.strictEqual(independentHash, 'dd5a461e99aa8f43a6ad7d04a4083bea6335086f2b27cc3d9d043f8d6bc9f32b');
  assert.strictEqual(report.source.sha256, independentHash);
  assert(before.equals(after), 'Die Quelldatei wurde während des Audits verändert.');
});

test('Report und CLI-stdout sind bytegenau deterministisch', () => {
  const buffer = readFixture('clean-recovery-export');
  const firstDirect = audit.deterministicJson(audit.auditBuffer(buffer));
  const secondDirect = audit.deterministicJson(audit.auditBuffer(buffer));
  assert.strictEqual(firstDirect, secondDirect);
  const firstCli = cli('clean-recovery-export');
  const secondCli = cli('clean-recovery-export');
  assert.strictEqual(firstCli.status, 0, firstCli.stderr);
  assert.strictEqual(secondCli.status, 0, secondCli.stderr);
  assert.strictEqual(firstCli.stdout, secondCli.stdout);
  assert.strictEqual(firstCli.stdout, firstDirect);
});

test('optionaler Reportpfad schreibt nur den Report und lässt die Quelle unverändert', () => {
  const outputPath = path.join(testRoot, 'generated-report.json');
  const before = readFixture('clean-recovery-export');
  try {
    const result = cli('clean-recovery-export', ['--output', outputPath]);
    assert.strictEqual(result.status, 0, result.stderr);
    assert.strictEqual(result.stdout, '');
    const expected = audit.deterministicJson(audit.auditBuffer(before));
    assert.strictEqual(fs.readFileSync(outputPath, 'utf8'), expected);
    assert(before.equals(readFixture('clean-recovery-export')));
  } finally {
    if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath);
  }
});

test('doppelte technische IDs und öffentliche Nummern sind P0', () => {
  const report = directReport('duplicates');
  const findingCodes = codes(report.p0);
  assert.strictEqual(report.exitCode, 1);
  assert(findingCodes.has('DUPLICATE_TECHNICAL_ORDER_ID'));
  assert(findingCodes.has('DUPLICATE_TECHNICAL_CUSTOMER_ID'));
  assert(findingCodes.has('DUPLICATE_PUBLIC_ORDER_NUMBER'));
  assert(findingCodes.has('DUPLICATE_PUBLIC_CUSTOMER_NUMBER'));
  assert(report.duplicates.technicalIds.length >= 2);
  assert(report.duplicates.publicNumbers.length >= 2);
});

test('verwaiste aktive Auftrag-Kunden-Referenz ist P0', () => {
  const report = directReport('orphan');
  assert.strictEqual(report.exitCode, 1);
  assert(codes(report.p0).has('ORPHAN_ORDER_CUSTOMER_REFERENCE'));
  assert.strictEqual(report.integrity.orphanOrderCustomerReferences.length, 1);
  assert.strictEqual(report.integrity.orphanOrderCustomerReferences[0].kind, 'technicalId');
});

test('invoiceJson-Kundennummer wird gegen die stabile Kundenverknüpfung geprüft', () => {
  const report = directReport('invoice-mismatch');
  assert.strictEqual(report.exitCode, 1);
  assert(codes(report.p0).has('INVOICE_CUSTOMER_NUMBER_MISMATCH'));
  assert.deepStrictEqual(report.integrity.invoiceCustomerMismatches, [{
    expectedCustomerNo: 'K-00600',
    invoiceCustomerNo: 'K-00601',
    path: '$.orders[0]'
  }]);
});

test('Papierkorb und Tombstone bleiben gezählt und ihre Nummern reserviert', () => {
  const report = directReport('trash-reserved');
  assert.strictEqual(report.exitCode, 0);
  assert.strictEqual(report.counts.orders.active, 1);
  assert.strictEqual(report.counts.orders.trash, 1);
  assert.strictEqual(report.counts.tombstones.total, 1);
  assert.deepStrictEqual(report.integrity.reservedIdentifiers.technicalOrderIdsFromTrash, ['order-trash']);
  assert.deepStrictEqual(report.integrity.reservedIdentifiers.publicOrderNumbersFromTrash, ['A-00701']);
  assert.deepStrictEqual(report.integrity.reservedIdentifiers.tombstoneKeys, ['order-trash']);
});

test('quarantänisierte und OneDrive-Konfliktvarianten werden verlustfrei inventarisiert', () => {
  const report = directReport('conflict-preserved');
  const warningCodes = codes(report.warnings);
  assert.strictEqual(report.exitCode, 0);
  assert.strictEqual(report.counts.orders.conflicted, 1);
  assert.strictEqual(report.counts.orders.trash, 1);
  assert.strictEqual(report.integrity.oneDriveConflictSnapshots.length, 1);
  assert(/^[0-9a-f]{64}$/.test(report.integrity.oneDriveConflictSnapshots[0].sha256Canonical));
  assert.strictEqual(report.integrity.crossSourceOrderVariants.length, 1);
  assert(warningCodes.has('QUARANTINED_RECOVERY_ORDER_NUMBER_VARIANT'));
  assert(warningCodes.has('ONEDRIVE_CONFLICT_SNAPSHOT_PRESERVED'));
  assert(warningCodes.has('CROSS_SOURCE_ORDER_VARIANTS'));
});

test('P0-Befunde führen auch über die CLI zu einem nonzero Exit', () => {
  const duplicates = cli('duplicates');
  const orphan = cli('orphan');
  const mismatch = cli('invoice-mismatch');
  assert.strictEqual(duplicates.status, 1, duplicates.stderr);
  assert.strictEqual(orphan.status, 1, orphan.stderr);
  assert.strictEqual(mismatch.status, 1, mismatch.stderr);
  assert.strictEqual(JSON.parse(duplicates.stdout).verdict, 'p0-fail');
});

test('Quelle kann niemals zugleich Reportziel sein', () => {
  const sourcePath = fixturePath('clean-recovery-export');
  const before = fs.readFileSync(sourcePath);
  const result = spawnSync(process.execPath, [toolPath, sourcePath, '--output', sourcePath], {
    cwd: repositoryRoot,
    encoding: 'utf8'
  });
  assert.strictEqual(result.status, 64);
  assert.match(result.stderr, /nicht mit der Quelldatei identisch/);
  assert(before.equals(fs.readFileSync(sourcePath)));
});

test('reale Recovery-Unterpfade für lokale Kunden, Legacy-Aufträge und IDB-Backups werden inventarisiert', () => {
  const customer = { id: 'customer-real-path', customerNo: 'K-09001', firstName: 'Real', lastName: 'Pfad' };
  const order = (id, number) => ({
    id,
    status: 'completed',
    workflowStatus: 'Auftragsbestätigung',
    data: { fields: { orderNo: number, customerId: customer.id, customerNo: customer.customerNo } }
  });
  const input = {
    format: 'sehvia-recovery-export-v1',
    currentInventory: {
      idb: { orders: [], backups: { 'orders-backup-before-recovery': { orders: [order('order-backup', 'A-09002')] } } },
      runtime: { raw: [], visible: [] },
      customers: [],
      local: {
        customers: { initial: [customer], current: [customer], raw: {} },
        legacy: {
          initialCompleted: [order('order-initial-completed', 'A-09003')],
          initialV23: [order('order-initial-v23', 'A-09004')],
          currentCompleted: [order('order-current-completed', 'A-09001')],
          currentV23: [order('order-current-v23', 'A-09005')],
          raw: {}
        },
        tombstones: {}
      }
    },
    immutableSnapshot: {
      format: 'sehvia-recovery-v1',
      sources: {
        customers: { local: { initial: [customer], current: [customer] }, runtime: [customer] },
        legacy: { initialCompleted: [order('order-snapshot-completed', 'A-09006')], initialV23: [order('order-snapshot-v23', 'A-09007')] }
      }
    }
  };
  const report = audit.auditBuffer(Buffer.from(JSON.stringify(input), 'utf8'));
  assert.strictEqual(report.exitCode, 0);
  assert.strictEqual(report.selection.customers, '$.currentInventory.local.customers.current');
  assert.strictEqual(report.selection.orders, '$.currentInventory.local.legacy.currentCompleted');
  assert(report.counts.sourceDatasets.customers >= 5, 'alle aktuellen und Snapshot-Kundenpfade müssen erkannt werden');
  assert(report.counts.sourceDatasets.orders >= 7, 'Legacy-, Backup- und Snapshot-Auftragspfade müssen erkannt werden');
  assert.strictEqual(report.counts.orders.total, 1);
  assert.strictEqual(report.counts.customers.total, 1);
  assert.deepStrictEqual(report.integrity.orphanOrderCustomerReferences, []);
});

test('widersprüchliche IDs und öffentliche Nummern innerhalb eines Datensatzes sind P0', () => {
  const input = {
    customers: [{
      id: 'customer-a',
      customerId: 'customer-b',
      customerNo: 'K-09100',
      customerNumber: 'K-09101',
      firstName: 'Ina',
      lastName: 'Konsistenz'
    }],
    orders: [{
      id: 'order-a',
      orderId: 'order-b',
      status: 'completed',
      workflowStatus: 'Auftragsbestätigung',
      orderNo: 'A-09100',
      data: {
        recordId: 'order-c',
        fields: {
          orderNo: 'A-09101',
          customerId: 'customer-a',
          customerNo: 'K-09100',
          invoiceNo: 'R-09100',
          invoiceJson: JSON.stringify({ invoiceNo: 'R-09101', customerNo: 'K-09100', customerNumber: 'K-09999' })
        }
      }
    }]
  };
  const report = audit.auditBuffer(Buffer.from(JSON.stringify(input), 'utf8'));
  const findingCodes = codes(report.p0);
  assert.strictEqual(report.exitCode, 1);
  assert(findingCodes.has('ORDER_TECHNICAL_ID_CONFLICT'));
  assert(findingCodes.has('ORDER_PUBLIC_NUMBER_CONFLICT'));
  assert(findingCodes.has('INVOICE_PUBLIC_NUMBER_CONFLICT'));
  assert(findingCodes.has('INVOICE_CUSTOMER_NUMBER_CONFLICT'));
  assert(findingCodes.has('CUSTOMER_TECHNICAL_ID_CONFLICT'));
  assert(findingCodes.has('CUSTOMER_PUBLIC_NUMBER_CONFLICT'));
  assert(report.integrity.intraRecordIdentityConflicts.length >= 5);
});

test('aktive Datensätze ohne prüfbaren Kunden- oder Rechnungsbezug sind fail-closed', () => {
  const customer = { id: 'customer-09200', customerNo: 'K-09200', firstName: 'Ria', lastName: 'Prüfung' };
  const input = {
    customers: [customer],
    orders: [
      {
        id: 'order-no-customer',
        orderNo: 'A-09200',
        status: 'completed',
        workflowStatus: 'Auftragsbestätigung',
        data: { fields: {} }
      },
      {
        id: 'order-bad-invoice',
        orderNo: 'A-09201',
        status: 'completed',
        workflowStatus: 'Auftragsbestätigung',
        data: { fields: { customerId: customer.id, customerNo: customer.customerNo, invoiceJson: '{"SUPER_SECRET":' } }
      },
      {
        id: 'order-invoice-no-customer',
        orderNo: 'A-09202',
        status: 'completed',
        workflowStatus: 'Auftragsbestätigung',
        data: { fields: { customerId: customer.id, customerNo: customer.customerNo, invoiceJson: JSON.stringify({ invoiceNo: 'R-09202' }) } }
      }
    ]
  };
  const report = audit.auditBuffer(Buffer.from(JSON.stringify(input), 'utf8'));
  const findingCodes = codes(report.p0);
  const serialized = audit.deterministicJson(report);
  assert.strictEqual(report.exitCode, 1);
  assert(findingCodes.has('ORDER_CUSTOMER_REFERENCE_MISSING'));
  assert(findingCodes.has('INVOICE_JSON_UNREADABLE'));
  assert(findingCodes.has('INVOICE_CUSTOMER_NUMBER_MISSING'));
  assert(!serialized.includes('SUPER_SECRET'));
});

test('dieselben unprüfbaren Altwerte bleiben in Entwurf und Papierkorb sichtbar, aber nicht P0', () => {
  const input = {
    orders: [
      {
        id: 'draft-unlinked',
        orderNo: 'A-09210',
        status: 'draft',
        workflowStatus: 'Entwurf',
        data: { fields: { invoiceJson: '{"PRIVATE_DRAFT":' } }
      },
      {
        id: 'trash-unlinked',
        orderNo: 'A-09211',
        status: 'recycle-bin',
        workflowStatus: 'Auftragsbestätigung',
        recycleBin: { deletedAt: '2026-08-22T10:00:00.000Z' },
        data: { fields: { invoiceJson: JSON.stringify({ invoiceNo: 'R-09211' }) } }
      }
    ]
  };
  const report = audit.auditBuffer(Buffer.from(JSON.stringify(input), 'utf8'));
  const warningCodes = codes(report.warnings);
  const serialized = audit.deterministicJson(report);
  assert.strictEqual(report.exitCode, 0);
  assert(warningCodes.has('INACTIVE_ORDER_CUSTOMER_REFERENCE_MISSING'));
  assert(warningCodes.has('INACTIVE_INVOICE_JSON_UNREADABLE'));
  assert(warningCodes.has('INACTIVE_INVOICE_CUSTOMER_NUMBER_MISSING'));
  assert(!serialized.includes('PRIVATE_DRAFT'));
});

test('öffentliche K-Nummern in Legacy-ID-Feldern werden nicht als technische UUID behandelt', () => {
  const input = {
    customers: [{
      id: 'K-09300',
      customerMasterId: 'K-09300',
      customerNo: 'K-09300',
      firstName: 'Lena',
      lastName: 'Legacy'
    }],
    orders: [{
      id: 'order-09300',
      orderNo: 'A-09300',
      status: 'completed',
      workflowStatus: 'Auftragsbestätigung',
      data: { fields: { customerMasterId: 'K-09300', customerNo: 'K-09300' } }
    }]
  };
  const report = audit.auditBuffer(Buffer.from(JSON.stringify(input), 'utf8'));
  assert.strictEqual(report.exitCode, 0);
  assert.deepStrictEqual(report.duplicates.technicalIds, []);
  assert.deepStrictEqual(report.integrity.orphanOrderCustomerReferences, []);
});

test('Parserfehler geben niemals Fragmente der Eingabedaten aus', () => {
  const secret = 'SUPER_SECRET_4711';
  const report = audit.auditBuffer(Buffer.from('{"private":"' + secret + '",', 'utf8'));
  const serialized = audit.deterministicJson(report);
  assert.strictEqual(report.exitCode, 2);
  assert(codes(report.p0).has('INVALID_JSON'));
  assert(!serialized.includes(secret));
  assert.strictEqual(report.p0[0].message, 'Die Eingabe ist kein gültiges JSON.');
});

process.on('exit', () => {
  if (!process.exitCode) process.stdout.write('1..' + passed + '\n');
});
