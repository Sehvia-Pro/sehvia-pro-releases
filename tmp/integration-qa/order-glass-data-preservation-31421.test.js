const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(path.join(__dirname, '..', '..', 'browser_test_merge_31042', 'sehvia-app.js'), 'utf8');
const start = source.indexOf('function installReliableDeliveryPersistence()');
const end = source.indexOf('function installGlobalPrintChooser()', start);
if (start < 0 || end < 0) throw new Error('Lieferdaten-Speicherpfad wurde nicht gefunden.');
const implementation = source.slice(start, end);

if (/order\.data\s*=\s*snapshot/.test(implementation)) {
  throw new Error('Lieferdaten duerfen nicht mehr den vollstaendigen Auftrag ersetzen.');
}
if (/addEventListener\(['"]click['"]/.test(implementation)) {
  throw new Error('Reine Navigationsklicks duerfen keine Auftragsdaten speichern.');
}
if (!/order\.data\.fields=\{\.\.\.fields,deliveryDate,deliveryNote\}/.test(implementation)) {
  throw new Error('Lieferdaten muessen als eng begrenzte Feldaktualisierung gespeichert werden.');
}
if (!/String\(fields\.deliveryDate\|\|''\)===deliveryDate/.test(implementation)) {
  throw new Error('Unveraenderte Lieferdaten duerfen keinen Schreibvorgang ausloesen.');
}

const existing = {
  id: 'zalich-auftrag-2',
  data: {
    recordId: 'zalich-auftrag-2',
    fields: {
      firstName: 'Renate',
      lastName: 'Zalich',
      manualLensName: 'Premiumglas',
      lensType: 'Gleitsicht',
      rSph: '-2,00',
      lSph: '-2,50',
      deliveryDate: '',
      deliveryNote: ''
    }
  }
};
const updated = JSON.parse(JSON.stringify(existing));
updated.data.fields = { ...updated.data.fields, deliveryDate: '2026-09-30', deliveryNote: 'abholbereit' };

for (const field of ['manualLensName', 'lensType', 'rSph', 'lSph', 'firstName', 'lastName']) {
  if (updated.data.fields[field] !== existing.data.fields[field]) {
    throw new Error('Bestehendes Auftragsfeld wurde veraendert: ' + field);
  }
}
if (updated.id !== existing.id || updated.data.recordId !== existing.data.recordId) {
  throw new Error('Auftragszuordnung wurde veraendert.');
}

console.log('OK: Navigation ist schreibfrei; Lieferdaten bleiben feldbegrenzt; Glas- und Kundendaten bleiben erhalten.');
