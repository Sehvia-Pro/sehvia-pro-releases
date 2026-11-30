'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'../..');
const manifest=fs.readFileSync(path.join(root,'native_pdf_fix/AndroidManifest.xml'),'utf8');
const activity=fs.readFileSync(path.join(root,'native_pdf_fix/src/de/sehvia/optik/MainActivity.java'),'utf8');
const provider=fs.readFileSync(path.join(root,'native_pdf_fix/src/de/sehvia/optik/PdfFileProvider.java'),'utf8');

assert.match(manifest,/android\.intent\.action\.SEND["'][\s\S]*?application\/pdf/,'PDF-Einzelversand muss für Androids Paket-Sichtbarkeit deklariert sein');
assert.match(manifest,/android\.intent\.action\.SEND_MULTIPLE["'][\s\S]*?application\/pdf/,'PDF-Mehrfachversand muss für Androids Paket-Sichtbarkeit deklariert sein');
assert.match(activity,/Intent\.EXTRA_STREAM, attachment/,'Einzel-PDF muss als EXTRA_STREAM übergeben werden');
assert.match(activity,/setClipData\(ClipData\.newUri/,'Einzel-PDF muss zusätzlich per ClipData freigegeben werden');
assert.match(activity,/FLAG_GRANT_READ_URI_PERMISSION/,'Mail-App muss Leserecht für den PDF-URI erhalten');
assert.match(activity,/queryIntentActivities\(intent, PackageManager\.MATCH_DEFAULT_ONLY\)/,'sichtbare Zielapps müssen für explizite URI-Freigaben ermittelt werden');
assert.match(provider,/OpenableColumns\.DISPLAY_NAME, OpenableColumns\.SIZE/,'Provider muss Dateiname und Größe der Anlage liefern');
assert.match(provider,/ParcelFileDescriptor\.MODE_READ_ONLY/,'PDF-Anlage darf nur lesbar freigegeben werden');
console.log('android-email-pdf-attachment: ok');
