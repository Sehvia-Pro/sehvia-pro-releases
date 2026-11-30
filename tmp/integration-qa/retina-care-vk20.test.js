const fs=require('fs');
const assert=require('assert');
const html=fs.readFileSync('browser_test_merge_31042/index.html','utf8');
const app=fs.readFileSync('browser_test_merge_31042/sehvia-app.js','utf8');

assert.match(html,/option value="retina">Retina-Care Kantenfiltergläser/);
assert.match(html,/id="retinaCareCatalogButton"/);
for(const filter of ['L420','L480 Gelb 20 %','L500 Dunkelgelb 25 %','L560 Orange 55 %','L580 Orange-Braun 65 %','L590 Rot 80 %','L660 Braun 80 %','L660 Braun 90 %'])assert.ok(html.includes(`label:'${filter}'`),filter);
for(const design of ['Organic','Progressiv','Progressiv Individual','Office'])assert.ok(html.includes(`name:'${design}'`),design);
for(const price of [257,227.5,108.5,401.5,372,253,611.5,582,463,384.5,355,236])assert.ok(html.includes(String(price)),`Preis ${price}`);
assert.match(html,/retinaCareDesigns\.forEach\(design=>retinaCareFilters\.forEach/);
assert.match(html,/isRetinaProduct\(p\)\|\|!lensMatchesType/);
assert.match(html,/line==='retina'.*p\[3\]\.glasses\.includes\(type\)/s);
assert.match(html,/markup=20,autoSale=Math\.round\(base\*1\.2\*100\)\/100/);
assert.match(html,/VK-Aufschlag<\/span><span>20 %/);
assert.match(app,/repairCatalogAutoUnit\(\).*markup=20/s);
assert.match(app,/isRetinaProduct\(product\)\)return/);
assert.doesNotMatch(html,/brand\?0:Number\(val\('markupPercent'\)/);
console.log('PASS Retina-Care: 32 eigenständige Produkte, Herstellerpreise und zentraler VK-Aufschlag 20 %.');
