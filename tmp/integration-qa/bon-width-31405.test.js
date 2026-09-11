const fs = require('fs');
const assert = require('assert');

const source = fs.readFileSync('browser_test_merge_31042/sehvia-app.js', 'utf8');
const start = source.indexOf('const unifiedRoll57DocumentUncalibrated=unifiedRoll57Document;');
const end = source.indexOf('installUnifiedRoll57();', start);
assert(start >= 0 && end > start, '57-mm-Bonkalibrierung fehlt');

const calibration = source.slice(start, end);
assert(calibration.includes("width:50mm;margin:0 3.5mm;"));
assert(!calibration.includes('transform:'), 'Bon darf nicht in der Höhe skaliert werden');
assert(source.includes('@page{size:57mm 300mm;margin:0}'), 'Papierformat muss 57 mm bleiben');
assert(source.includes("'ROLL57'"), 'Android-Protokollkennung muss kompatibel bleiben');
assert(!/save|putOrder|localStorage|indexedDB/i.test(calibration), 'Kalibrierung darf keine Daten schreiben');

console.log('PASS: 57-mm-Bon nutzt 50 mm feste Breite ohne Höhenvergrößerung oder Datenzugriff.');
