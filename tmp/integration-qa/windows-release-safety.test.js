'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'../..');

test('Windows-Starter bindet nur lokal und trennt sein Browserprofil',()=>{
  const source=fs.readFileSync(path.join(root,'windows/SehViaLauncher.cs'),'utf8');
  assert.match(source,/IPAddress\.Loopback/);
  assert.match(source,/127\.0\.0\.1/);
  assert.match(source,/SehVia", "BrowserProfile/);
  assert.doesNotMatch(source,/IPAddress\.Any/);
});

test('Installer aktualisiert nur Programmdateien und bewahrt Nutzdaten',()=>{
  const source=fs.readFileSync(path.join(root,'windows/SehViaInstaller.cs'),'utf8');
  assert.match(source,/LocalApplicationData\), "Programs", "SehVia"/);
  assert.doesNotMatch(source,/BrowserProfile.*Delete|Delete.*BrowserProfile/s);
  assert.match(source,/Nutzdaten und externe Sicherungen bleiben erhalten/);
});

test('Windows-Paket übernimmt ausschließlich den geprüften Web-Assetordner',()=>{
  const source=fs.readFileSync(path.join(root,'tools/build-windows-release.ps1'),'utf8');
  assert.match(source,/browser_test_merge_31042\/\*'/);
  assert.match(source,/Windows-Assetabweichung/);
  assert.match(source,/customerDataIncluded=\$false/);
  assert.match(source,/Eingebettete Papierkram-Kundendaten/);
});
