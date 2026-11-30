const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..', '..');
const page = fs.readFileSync(path.join(root, 'browser_test_merge_31042', 'index.html'), 'utf8');

test('Spracheingabe ist ausschließlich an Refraktions- und Zentrierfelder gebunden', () => {
  assert.match(page, /const rxSpeechFields=\{rSph:'Sphäre rechts'.*lPrismBase:'Prismabasis links'\}/s);
  assert.match(page, /button\.dataset\.rxSpeech=id/);
  assert.match(page, /field\.readOnly\|\|field\.disabled/);
});

test('erkannter Wert durchläuft dieselbe Validierung und statusneutrales Autosave wie Tastatureingabe', () => {
  assert.match(page, /field\.dispatchEvent\(new Event\('input',\{bubbles:true\}\)\)/);
  assert.match(page, /syncAddition\(\);rxPlausibility\(\);validatePrismFields\(\)/);
  assert.match(page, /if\(typeof autosave==='function'\)autosave\(\)/);
  assert.doesNotMatch(page, /function applyRefractionSpeech[\s\S]{0,1800}workflowStatus\s*=/);
});

test('Android nutzt die vorhandene Mikrofonbrücke einmalig und Browser behalten einen sicheren Fallback', () => {
  assert.match(page, /if\(window\.AndroidBridge\?\.startSpeech\)\{window\.AndroidBridge\.startSpeech\(\);return\}/);
  assert.match(page, /window\.SpeechRecognition\|\|window\.webkitSpeechRecognition/);
  assert.match(page, /rxSpeechRecognition\.continuous=false/);
  assert.match(page, /if\(rxSpeechTarget\)\{applyRefractionSpeech\(text\);return\}/);
});

test('deutsche Vorzeichen, Dezimalkomma und technische Grenzwerte werden verarbeitet', () => {
  assert.match(page, /replace\(\/\\bminus\\b\/g,'-'\)/);
  assert.match(page, /replace\(\/\\bkomma\\b\/g,','\)/);
  assert.match(page, /id\.endsWith\('Cyl'\)\)number=-Math\.abs\(number\)/);
  assert.match(page, /Math\.min\(180,Math\.round\(number\)\)/);
  assert.match(page, /Math\.min\(359,Math\.round\(number\)\)/);
});

test('Refraktionsspracheingabe wechselt automatisch zum nächsten sichtbaren Sprachfeld', () => {
  assert.match(page, /function nextRefractionSpeechField\(id\)/);
  assert.match(page, /!hidden\)return sequence\[i\]/);
  assert.match(page, /nextField\.focus\(\);nextField\.scrollIntoView/);
  assert.match(page, /setTimeout\(\(\)=>startRefractionSpeech\(next\),350\)/);
});
