const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..', '..');
const page = fs.readFileSync(path.join(root, 'browser_test_merge_31042', 'index.html'), 'utf8');

test('Kundendatenfelder besitzen eine gezielte Spracheingabe', () => {
  assert.match(page, /const customerSpeechFields=\{salutation:'Anrede'.*powerOfAttorneyNote:'Bemerkung Vollmacht'\}/s);
  assert.match(page, /button\.dataset\.customerSpeech=id/);
  assert.match(page, /initCustomerSpeech\(\)/);
});

test('erkannte Kundendaten werden gespeichert und zum nächsten sichtbaren Feld weitergeführt', () => {
  assert.match(page, /function nextCustomerSpeechField\(id\)/);
  assert.match(page, /!hidden\)return customerSpeechSequence\[i\]/);
  assert.match(page, /nextField\.focus\(\);nextField\.scrollIntoView/);
  assert.match(page, /setTimeout\(\(\)=>startCustomerSpeech\(next\),350\)/);
  assert.match(page, /if\(typeof autosave==='function'\)autosave\(\)/);
});

test('deutsche Personen-, Datums-, Telefon- und E-Mail-Diktate werden normalisiert', () => {
  assert.match(page, /if\(id==='salutation'\)/);
  assert.match(page, /digits\.slice\(0,2\)\+'\.'\+digits\.slice\(2,4\)\+'\.'\+digits\.slice\(4\)/);
  assert.match(page, /if\(id==='phone'\)/);
  assert.match(page, /klammeraffe/);
});

test('native Sprachresultate priorisieren das aktiv gewählte Kundenfeld', () => {
  assert.match(page, /if\(customerSpeechTarget\)\{applyCustomerSpeech\(text\);return\}/);
  assert.match(page, /if\(customerSpeechTarget\)\{stopCustomerSpeech\(text,true\);return\}/);
  assert.doesNotMatch(page, /function applyCustomerSpeech[\s\S]{0,1800}workflowStatus\s*=/);
});
