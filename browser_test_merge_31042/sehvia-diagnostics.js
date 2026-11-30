(()=>{
  'use strict';
  const KEY='sehviaTechnicalDiagnosticsV1',MAX=50;
  const sensitive=/name|address|street|email|phone|birth|sph|cyl|axis|add|prism|payment|amount|price|customer|refract/i;
  const safeText=value=>String(value??'').replace(/[\r\n]+/g,' ').slice(0,240);
  function read(){try{const data=JSON.parse(localStorage.getItem(KEY)||'[]');return Array.isArray(data)?data.slice(-MAX):[]}catch{return[]}}
  function write(list){try{localStorage.setItem(KEY,JSON.stringify(list.slice(-MAX)))}catch{}}
  function scrub(meta){const output={};Object.entries(meta&&typeof meta==='object'?meta:{}).forEach(([key,value])=>{output[key]=sensitive.test(key)?'[geschützt]':safeText(value)});return output}
  function record(kind,message,meta={}){const list=read();list.push({at:new Date().toISOString(),kind:safeText(kind),message:safeText(message),meta:scrub(meta)});write(list)}
  function exportDiagnostics(){const payload={schema:'sehvia-diagnostics-v1',exportedAt:new Date().toISOString(),appVersion:new URLSearchParams(location.search).get('appVersion')||'',userAgent:navigator.userAgent.replace(/\([^)]*\)/g,'(Gerätedaten geschützt)'),online:navigator.onLine,localStorageBytes:window.sehviaTabletPerformance?.storageBlocks?.().total??null,indexedDb:window.sehviaStorageService?.status()||null,events:read()};const blob=new Blob([JSON.stringify(payload,null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='SehVia-Technikdiagnose-'+new Date().toISOString().slice(0,10)+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
  window.addEventListener('error',event=>record('javascript-error',event.message,{source:event.filename&&event.filename.split('/').pop(),line:event.lineno,column:event.colno}));
  window.addEventListener('unhandledrejection',event=>record('promise-rejection',event.reason?.message||event.reason||'Unbekannter Fehler'));
  window.addEventListener('offline',()=>record('network','offline'));
  window.sehviaDiagnostics={record,export:exportDiagnostics,clear:()=>write([])};
  const install=()=>{const host=document.querySelector('#orders .actions');if(!host||document.querySelector('#exportTechnicalDiagnostics'))return;const button=document.createElement('button');button.type='button';button.id='exportTechnicalDiagnostics';button.className='btn secondary';button.textContent='Technikdiagnose exportieren';button.addEventListener('click',exportDiagnostics);host.append(button)};
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',install);else install();
})();
