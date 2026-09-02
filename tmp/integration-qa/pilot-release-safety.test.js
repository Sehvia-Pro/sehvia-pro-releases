const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'..','..');
const version=JSON.parse(fs.readFileSync(path.join(root,'release/version.json'),'utf8'));
const read=file=>fs.readFileSync(path.join(root,file),'utf8');
assert.equal(version.packageId,'de.sehvia.optik');
assert.match(version.versionName,/^\d+\.\d+\.\d+$/);
assert.ok(version.versionCode>=31400);
for(const [file,values] of [
  ['native_pdf_fix/AndroidManifest.xml',[`versionCode="${version.versionCode}"`,`versionName="${version.versionName}"`,version.packageId]],
  ['native_pdf_fix/src/de/sehvia/optik/MainActivity.java',[`SehViaAndroid/${version.versionName}`,`appVersion=${version.versionName}`]],
  ['browser_test_merge_31042/service-worker.js',[version.cacheName,`v=${version.assetVersion}`]],
  ['browser_test_merge_31042/index.html',[`statistics-cockpit-${version.versionName}`,`sehvia-diagnostics.js?v=${version.assetVersion}`]]
])for(const value of values)assert.ok(read(file).includes(value),`${file}: ${value}`);
const diagnostic=read('browser_test_merge_31042/sehvia-diagnostics.js');
assert.match(diagnostic,/\[geschützt\]/);
assert.match(diagnostic,/sensitive\.test\(key\)/);
assert.doesNotMatch(diagnostic,/getOrders|getCustomers|indexedDB\.open|saveOrders|dbSet/);
const pass=read('browser_test_merge_31042/sehvia-app.js');
assert.match(pass,/grid-template-columns:85\.6mm 85\.6mm/);
assert.match(pass,/batch-pass-fronts/);
assert.match(pass,/batch-pass-backs/);
assert.equal(fs.existsSync(path.join(root,'browser_test_merge_31042/papierkram-import-data.js')),false);
assert.doesNotMatch(read('browser_test_merge_31042/index.html'),/<script[^>]+papierkram-import-data\.js/);
assert.doesNotMatch(read('browser_test_merge_31042/service-worker.js'),/papierkram-import-data\.js/);
assert.match(read('browser_test_merge_31042/index.html'),/id="importPapierkram"/);
assert.match(pass,/installPapierkramFileImport\(\)/);
console.log('pilot-release-safety: ok');
