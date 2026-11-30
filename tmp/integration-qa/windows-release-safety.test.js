'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'../..');

test('Windows-Starter verlangt das vollständige Entpacken',()=>{
  assert.equal(fs.existsSync(path.join(root,'windows/SehVia-App-Starten.html')),false);
  const source=fs.readFileSync(path.join(root,'windows/SehVia PRO starten.vbs'),'utf8');
  assert.match(source,/\\Temp\\/);
  assert.match(source,/app\\index\.html/);
  assert.match(source,/Alle extrahieren/);
  assert.match(source,/app\\SehVia-Desktop-Starten\.ps1/);
  assert.match(source,/--self-test/);
  assert.match(source,/Chr\(34\)/);
});

test('Windows-Builder erstellt weder Installer noch EXE',()=>{
  const source=fs.readFileSync(path.join(root,'tools/build-windows-release.ps1'),'utf8');
  assert.doesNotMatch(source,/SehVia-Windows-Setup|SehVia\.exe|\$csc/);
  assert.match(source,/SehVia PRO starten\.vbs/);
  assert.match(source,/Extension -eq '\.exe'/);
  assert.match(source,/GetEncoding\(1252\)/);
  assert.match(source,/cscript\.exe/);
});

test('Windows-Paket übernimmt ausschließlich den geprüften Web-Assetordner',()=>{
  const source=fs.readFileSync(path.join(root,'tools/build-windows-release.ps1'),'utf8');
  assert.match(source,/tools\/build-web-assets\.js/);
  assert.match(source,/release\/web-assets-/);
  assert.match(source,/Windows-Assetabweichung/);
  assert.match(source,/customerDataIncluded=\$false/);
  assert.match(source,/Eingebettete Papierkram-Kundendaten/);
  const packageBuilder=fs.readFileSync(path.join(root,'tools/build-release-package.ps1'),'utf8');
  assert.match(packageBuilder,/SehVia PRO starten\.vbs/);
  assert.doesNotMatch(packageBuilder,/SehVia\.exe/);
  assert.match(packageBuilder,/Ausführbare EXE im ZIP-Paket/);
  assert.match(packageBuilder,/cscript\.exe/);
});

test('fester Loopback-Port, App-Fenster und SehVia-Verknüpfung',()=>{
  const launcher=fs.readFileSync(path.join(root,'windows/SehVia-Desktop-Starten.ps1'),'utf8');
  assert.match(launcher,/\$port = 4173/);
  assert.match(launcher,/Net\.IPAddress\]::Loopback/);
  assert.match(launcher,/--app=\$baseUrl/);
  assert.match(launcher,/SehVia PRO\.lnk/);
  assert.match(launcher,/app-icon\.ico/);
  assert.doesNotMatch(launcher,/--user-data-dir/);
  assert.match(launcher,/Port 4173 wird bereits/);
  assert.match(fs.readFileSync(path.join(root,'windows/SehVia PRO starten.vbs'),'utf8'),/SehVia-Desktop-Starten\.ps1/);
  const manifest=JSON.parse(fs.readFileSync(path.join(root,'browser_test_merge_31042/manifest.webmanifest'),'utf8'));
  assert.equal(manifest.name,'SehVia PRO');
  assert.ok(manifest.icons.some(icon=>icon.sizes==='192x192'&&icon.type==='image/png'));
  assert.ok(manifest.icons.some(icon=>icon.sizes==='512x512'&&icon.type==='image/png'));
});
