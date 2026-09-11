const fs = require('fs');
const assert = require('assert');

const source = fs.readFileSync('browser_test_merge_31042/sehvia-app.js', 'utf8');
const android = fs.readFileSync('native_pdf_fix/src/de/sehvia/optik/MainActivity.java', 'utf8');
assert(android.includes('Math.round(216 * getResources().getDisplayMetrics().density)'),
  'Android-WebView muss 216 CSS-Pixel dichteunabhängig bereitstellen');
assert(source.includes('@page{size:57mm 300mm;margin:0}'), 'Papierformat muss 57 mm bleiben');
assert(source.includes("'ROLL57'"), 'Android-Protokollkennung muss kompatibel bleiben');
assert(source.includes('.sehvia-roll{width:53mm;margin:0 2mm;'), 'Bon muss 53 mm mit Sicherheitsrand nutzen');
assert(!source.includes('unifiedRoll57DocumentUncalibrated'), 'Wirkungslose CSS-Nachskalierung muss entfernt sein');
assert(android.includes('final int height = roll57 ? 1134'), 'Bonhöhe darf nicht mitskaliert werden');

console.log('PASS: 57-mm-Bon nutzt dichtekorrigierte Android-Breite bei unveränderter Höhe.');
