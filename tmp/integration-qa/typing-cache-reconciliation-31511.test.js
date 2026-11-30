const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '../..');
const read = name => fs.readFileSync(path.join(root, 'browser_test_merge_31042', name), 'utf8');

async function main() {
  const worker = read('service-worker.js');
  const handlers = {};
  const deleted = [];
  let claimed = false;
  vm.runInNewContext(worker, {
    self: { addEventListener: (name, handler) => { handlers[name] = handler; }, clients: { claim: async () => { claimed = true; } } },
    caches: { keys: async () => ['sehvia-offline-v314-110', 'sehvia-offline-v314-111', 'unrelated-cache'], delete: async key => { deleted.push(key); return true; } }
  });
  let activation;
  handlers.activate({ waitUntil: promise => { activation = promise; } });
  await activation;
  assert.match(worker, /const CACHE_NAME = 'sehvia-offline-v314-111'/);
  assert.deepEqual(deleted, ['sehvia-offline-v314-110']);
  assert.equal(claimed, true);

  const html = read('index.html');
  const app = read('sehvia-app.js');
  const ux = read('sehvia-ux-shell.js');
  const paper = read('papierkram-live.js');
  const storage = read('sehvia-storage-service.js');
  assert.match(html, /function autosave\(\).*?setTimeout\(\(\)=>\{autosaveTimer=null;void persistDraftNow\(\)\},1500\)/);
  assert.match(html, /function schedulePrintDataRefresh\(\).*?refreshPrintData\(\)\)\},1500\)/);
  for (const name of ['saveContact', 'saveHouse', 'saveGlasses']) assert.ok(app.includes('setTimeout(' + name + ',1500)'), name);
  const inputHandler = app.match(/document\.addEventListener\('input',event=>\{const target=event\.target;if\(target\?\.closest\?\.\('#orders,#customerHistory'\)\).*?\},true\);/)?.[0];
  assert.ok(inputHandler, 'Entwurfs-Eingabehandler vorhanden');
  assert.doesNotMatch(inputHandler, /localStorage\.setItem|JSON\.stringify|saveOrders\(/);
  assert.match(ux, /mainViewStamp\('orders'\).*?250/);
  assert.match(paper, /observedUiTimer = setTimeout\(\(\) => \{ observedUiTimer = 0; updateObservedUi\(\); \}, 250\)/);
  assert.match(app, /conflictBanner=document\.querySelector\('#papierkramSyncNotice'\)/);
  assert.match(app, /conflictBanner\.prepend\(section\)/);
  assert.match(app, /Kunden- &amp; Rechnungsnummern jetzt bereinigen \(Vorschau &amp; Start\)/);
  assert.match(storage, /SehViaLicense\?\.verify\(localStorage\.getItem\('sehviaLicenseCodeV1'\)/);
  assert.match(storage, /payload\?\.licenseId!==RECON_LICENSE/);
  console.log('PASS 3.14.111 Cache-Aktivierung, Eingabe-Debounce und lizenzgeschützte Konflikt-Aktion');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
