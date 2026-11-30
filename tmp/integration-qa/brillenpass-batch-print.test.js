const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..', '..', 'browser_test_merge_31042');
const app = fs.readFileSync(path.join(root, 'sehvia-app.js'), 'utf8').replace(/\r\n/g, '\n');
const worker = fs.readFileSync(path.join(root, 'service-worker.js'), 'utf8');
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex').toUpperCase();

assert.equal(hash(path.join(root, 'brillenpass-vorderseite.svg')), '82C4D7D29F745F5523CB5FB3BC48EA6AA06C1D8C02D79DDF0742A7CB8010900E');
assert.equal(hash(path.join(root, 'brillenpass-rueckseite.svg')), '12696C3B5C3C985BA3B402A34C3ACA8C16CD71CB145D8A9E053CC32244FE0906');
assert.equal(hash(path.join(root, 'sehvia-logo-transparent.png')), 'DDDA56177087477FD9A36E403281952DB2AC36BD82BA66B6DADC1CC096044333');
assert.equal(hash(path.join(root, 'sehvia-website-qr.png')), 'E1DC711BE09EA000CAFBEDA75A4087482DDAE3DEA9E2F01E48B8330791A30918');
assert.match(worker, /brillenpass-vorderseite\.svg/);
assert.match(worker, /brillenpass-rueckseite\.svg/);
assert.match(worker, /sehvia-logo-transparent\.png/);
assert.match(worker, /sehvia-website-qr\.png/);

assert.match(app, /id='printGlassesPassBatch'/);
assert.match(app, /Brillenpässe gesammelt ausgeben/);
assert.match(app, /Array\.from\(\{length:8\}/);
assert.match(app, /grid-template-columns:85\.6mm 85\.6mm/);
assert.match(app, /grid-template-rows:repeat\(4,53\.98mm\)/);
assert.match(app, /\.batch-pass-card\{position:relative;width:85\.6mm;height:53\.98mm/);
assert.match(app, /padding:25mm 16mm 0/);
assert.match(app, /column-gap:6\.8mm/);
assert.match(app, /row-gap:5mm/);
assert.match(app, /sehviaGlassesPassCalibrationV1/);
assert.match(app, /Brillenpass-Druck kalibrieren/);
assert.match(app, /batch-pass-backs/);
assert.match(app, /batch-pass-fronts/);
assert.match(app, /A4_PORTRAIT/);
assert.match(app, /Beidseitig/);
assert.match(app, /An langer Kante wenden/);
assert.match(app, /function batchGlassesPassLensName/);
assert.match(app, /function batchGlassesPassAdvisorSurname/);
assert.match(app, /return 'Jennifer Gruhne'/);
assert.match(app, /function batchGlassesPassSizeClass/);
assert.match(app, /lensCatalog\[Number\(key\)\]/);
assert.match(app, /brandProducts\.find/);
assert.match(app, /manualLensName/);
assert.match(app, /function glassesPassCardCss/);
assert.match(app, /function glassesPassFrontThemeCss/);
assert.match(app, /border-top:1\.55mm solid #72dcc1/);
assert.match(app, /background:#5b5b5b/);
assert.match(app, /border-left:1\.05mm solid #72dcc1/);
assert.match(app, /function batchGlassesPassBack/);
assert.match(app, /font-family:Arial,Helvetica,sans-serif/);
assert.match(app, /sehvia-logo-transparent\.png/);
assert.match(app, /sehvia-website-qr\.png/);
assert.match(app, /lensProductName/);
assert.match(app, /\.customer-medium\{font-size:5\.4pt\}/);
assert.match(app, /\.customer-small\{font-size:4\.6pt\}/);
assert.match(app, /\.glass-medium\{font-size:3\.55pt\}/);
assert.match(app, /\.glass-small\{font-size:3\.05pt\}/);
assert.match(app, /<th>Add<\/th><th>PD<\/th><th>H<\/th>/);
assert.match(app, /data-pass-order/);

const front = app.match(/function batchGlassesPassFront\(order\)\{([\s\S]*?)\}\n  function batchGlassesPassBack/)[1];
assert.doesNotMatch(front, /class="progression"|class="treatment"/);
assert.match(front, /glass=batchGlassesPassLensName\(f\)/);
assert.doesNotMatch(front, /brillenpass-vorderseite\.svg/);
assert.doesNotMatch(app.match(/function batchGlassesPassBack\(order\)\{([\s\S]*?)\}\n  function glassesPassCalibration/)[1], /brillenpass-rueckseite\.svg/);

const filter = app.match(/function batchGlassesPassOrders\(\)\{([\s\S]*?)\}\n  function batchGlassesPassFront/)[1];
for (const status of ['Ausgeliefert', 'Bezahlt', 'Storniert']) assert.match(filter, new RegExp(status));
for (const type of ['Kontaktlinsen', 'Reparatur', 'Hausbesuch']) assert.match(filter, new RegExp(type));
assert.match(filter, /isRegularOrder/);

const print = app.match(/function printBatchGlassesPasses\(\)\{([\s\S]*?)\}\n  window\.sehviaPrintBatchGlassesPasses/)[1];
assert.doesNotMatch(print, /saveOrders|dbSet|workflowStatus\s*=/);
assert.equal((print.match(/printHtml\(/g) || []).length, 1);

for (const field of ['firstName', 'lastName', 'date', 'orderNo', 'frameModel', 'frameColor', 'frameSize', 'rSph', 'rCyl', 'rAxis', 'rAdd', 'rPd', 'rH', 'lSph', 'lCyl', 'lAxis', 'lAdd', 'lPd', 'lH']) {
  assert.ok(app.includes(field), `missing mapped field ${field}`);
}

const functionSource = name => {
  const match = app.match(new RegExp(`  function ${name}\\([^\\n]*?[\\s\\S]*?(?=\\n  function )`));
  assert.ok(match, `missing function ${name}`);
  return match[0].trim();
};
const sandbox = {
  text: value => String(value ?? ''),
  html: value => String(value ?? '').replace(/[&<>"']/g, character => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[character])),
  formatDeliveryDate: value => value,
  currentInvoiceGlassesType: fields => fields.glassesType || 'Gleitsichtbrille',
  glassesPassSphere: (fields, prefix) => fields[prefix + 'Sph'] || '–',
  lensCatalog: [['VD Free 1.6 UV 420', 'Kunststoff', {}]],
  brandProducts: []
  ,localStorage:{getItem:()=>null}
};
vm.createContext(sandbox);
vm.runInContext([
  functionSource('batchGlassesPassLensName'),
  functionSource('batchGlassesPassAdvisorSurname'),
  functionSource('batchGlassesPassSizeClass'),
  functionSource('glassesPassCardCss'),
  functionSource('glassesPassFrontThemeCss'),
  functionSource('batchGlassesPassFront'),
  functionSource('batchGlassesPassBack'),
  functionSource('glassesPassCalibration'),
  functionSource('batchGlassesPassDocument'),
  `result=batchGlassesPassDocument(Array.from({length:9},(_,index)=>({id:'id-'+index,data:{fields:{orderNo:'20'+index,firstName:index===0?'Anika':'Sehrlangerkundenvorname',lastName:index===0?'Steinmann':'Sehrlangerkundennachname',date:'2026-08-31',advisor:'Jennifer Gruhne · Administratorin',glassesType:'Gleitsichtbrille',lensProductName:index===0?'O’Clever Digital 1.6 UV 420':'',lensLine:'oclever',lensType:'0',frameModel:'Modell',frameColor:'Farbe',frameSize:'52-18',rSph:'+2,00',rCyl:'-1,00',rAxis:'90',rAdd:'+3,00',rPd:'31,5',rH:'25',lSph:'+1,50',lCyl:'-0,75',lAxis:'85',lAdd:'+3,00',lPd:'32',lH:'24'}}})));`
].join('\n'), sandbox);
assert.equal((sandbox.result.match(/class="batch-pass-card batch-pass-front"/g) || []).length, 9);
assert.equal((sandbox.result.match(/class="batch-pass-card batch-pass-back"/g) || []).length, 9);
for (let index = 0; index < 9; index++) {
  assert.equal((sandbox.result.match(new RegExp(`data-pass-order="id-${index}"`, 'g')) || []).length, 2);
}
assert.match(sandbox.result, /Berater: Jennifer Gruhne<\/small>/);
assert.equal((sandbox.result.match(/>\+3,00<\/td>/g) || []).length, 18);
assert.match(sandbox.result, /O’Clever Digital 1\.6 UV 420/);
assert.match(sandbox.result, /O’Clever VD Free 1\.6 UV 420/);
assert.match(sandbox.result, /customer customer-small/);
assert.match(sandbox.result, /sehvia-logo-transparent\.png/);
assert.match(sandbox.result, /sehvia-website-qr\.png/);
assert.doesNotMatch(sandbox.result, /brillenpass-(?:vorderseite|rueckseite)\.svg/);
assert.ok(sandbox.result.indexOf('<section class="batch-pass-page batch-pass-fronts"') < sandbox.result.indexOf('<section class="batch-pass-page batch-pass-backs"'));

console.log('brillenpass-batch-print: ok');
