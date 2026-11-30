const fs=require('fs');
const assert=require('assert');
const html=fs.readFileSync('browser_test_merge_31042/index.html','utf8');
const app=fs.readFileSync('browser_test_merge_31042/sehvia-app.js','utf8');

assert.match(html,/id="sehvia-touch-response"[^>]*>[^<]*button,[^<]*touch-action:manipulation/);
assert.match(html,/function schedulePrintDataRefresh\(\).*setTimeout\(.*250/s);
assert.match(html,/document\.addEventListener\('input',event=>\{if\(event\.target\?\.closest\?\.\('main'\).*schedulePrintDataRefresh\(\);autosave\(\)/);
assert.doesNotMatch(html,/document\.addEventListener\('input',event=>\{refreshPrintData\(\)/);
const navigation=app.match(/const navigateTo=async\(target,context=\{\}\)=>\{.*?window\.navigateTo=navigateTo/s)?.[0]||'';
assert.ok(navigation.indexOf('renderTarget(target,normalized)')<navigation.indexOf('await persistDraftNow()'),'Navigation wird vor dem IndexedDB-Warten sichtbar');
assert.match(navigation,/requestAnimationFrame\(\(\)=>resolve\(\)\)/);
assert.match(app,/setTimeout\(saveContact,500\)/);
assert.match(app,/setTimeout\(saveHouse,500\)/);
assert.match(app,/setTimeout\(saveGlasses,500\)/);
assert.match(app,/const afterTouchPaint=callback=>requestAnimationFrame/);
assert.match(html,/function autosave\(\).*persistDraftNow/s);
console.log('PASS Touch-Reaktion: sichtbarer Wechsel vor Persistenz, Druckaufbau gebündelt, Autosave erhalten.');
