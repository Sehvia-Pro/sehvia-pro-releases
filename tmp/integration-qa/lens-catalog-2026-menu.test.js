const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..', '..');
const page = fs.readFileSync(path.join(root, 'browser_test_merge_31042', 'index.html'), 'utf8');

test('O Clever Digitalgläser werden bei Fern- und Lesebrille angeboten', () => {
  assert.match(page, /type==='Fernbrille'\|\|type==='Lesebrille'\)return \/einstärken\|digital\|sport\|lager mineral\//);
  assert.match(page, /\['RX Digital 1\.5 UV 400'/);
  assert.match(page, /\['RX Digital 1\.6'/);
});

test('Readers und Bifokalgläser liegen gemeinsam im Mehrstärkenbereich', () => {
  assert.match(page, /Mehrstärkenbrille \/ Bifokalbrille/);
  assert.match(page, /type==='Bifokalbrille'\)return \/bifo\|bifokal\|mehrstärke\|readers\//);
  assert.match(page, /if\(\/bifo\|readers\|mehrstärke\//);
});

test('aktuelle Markenvarianten ColorMatic X und Formula 2 Drive sind hinterlegt', () => {
  assert.match(page, /cmx:'ColorMatic X \/ Dark'/);
  assert.match(page, /drive:'Formula 2 Drive UV 420'/);
  assert.match(page, /cmx:\{'1\.5':\[755,638\.5,596/);
});

test('Farbmöglichkeiten werden im Produktmenü gekennzeichnet und als Vorschläge angeboten', () => {
  assert.match(page, /function ocleverColorAvailability\(product\)/);
  assert.match(page, /Farbe möglich/);
  assert.match(page, /id="lensTintOptions"/);
  assert.match(page, /Retina-Care L660 Braun 90 %/);
});
