const assert=require('assert');
const fs=require('fs');
const path=require('path');
const root=path.resolve(__dirname,'../..');
const app=fs.readFileSync(path.join(root,'browser_test_merge_31042/sehvia-app.js'),'utf8');

assert(app.includes('function installHouseVisitRetinaScreening()'));
assert(app.includes('item.retinaScreening=read()'));
assert(app.includes("['screening','refraction','measurementNote','retinaScreening']"));
assert(app.includes('A5-Netzhaut-Information drucken'));
assert(app.includes("window.AndroidBridge.printHtml(title,source,'A5_PORTRAIT')"));
assert(app.includes('Kundeninformation und Bestätigung'));
assert(app.includes('keine augenärztliche Befundung'));
assert(app.includes('innerhalb von 48 Stunden'));
assert(app.includes('Die abschließende medizinische Beurteilung obliegt ausschließlich'));
assert(app.includes('houseVisitRetinaAcknowledged'));
assert(app.includes('houseVisitRetinaSignatureData'));
assert(app.includes('data-print-choice="retina-screening"'));
assert(app.includes('installHouseVisitRetinaScreening();'));
assert(!app.includes('Sabine Kraft'));

console.log('Hausbesuch Netzhaut-Screening: Datensatz, Einwilligung, Signatur und A5-Druckpfad vorhanden.');
