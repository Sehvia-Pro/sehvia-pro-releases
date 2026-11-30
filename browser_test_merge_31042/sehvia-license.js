/* Public-key licence verification. The signing key is never shipped with the app. */
(() => {
  'use strict';
  const PUBLIC_KEY = Object.freeze({kty:'EC',crv:'P-256',x:'CmKoDQsfyNmzS-YAf2j-xfYNE0Hy-zddJ9NN1StaV8Y',y:'VyclfIE-Zn_ZWM9GLOQ6mP0AOQtXjSha3lo2_R_q-6s',ext:true,key_ops:['verify']});
  const bytes = value => Uint8Array.from(atob(value.replace(/-/g,'+').replace(/_/g,'/')+'='.repeat((4-value.length%4)%4)),letter=>letter.charCodeAt(0));
  const decode = value => new TextDecoder().decode(bytes(value));
  async function verify(code) {
    if (!globalThis.crypto?.subtle) throw new Error('Sichere Lizenzprüfung ist auf diesem Gerät nicht verfügbar. Bitte die WebView oder den Browser aktualisieren.');
    const parts=String(code||'').trim().split('.');
    if (parts.length!==3 || parts[0]!=='SV1' || !/^[A-Za-z0-9_-]+$/.test(parts[1]) || !/^[A-Za-z0-9_-]+$/.test(parts[2])) throw new Error('Der Lizenzschlüssel hat kein gültiges SehVia PRO Format.');
    let payload;try{payload=JSON.parse(decode(parts[1]))}catch{throw new Error('Der Lizenzschlüssel enthält ungültige Daten.')}
    if (payload?.v!==1 || !/^[a-zA-Z0-9-]{12,80}$/.test(payload.licenseId||'') || typeof payload.business!=='string' || !payload.business.trim() || payload.business.length>160 || ![1,2,3,5,10,null].includes(payload.maxDevices) || !Number.isFinite(Date.parse(payload.issuedAt))) throw new Error('Der Lizenzschlüssel enthält ungültige Betriebs- oder Geräteangaben.');
    const key=await crypto.subtle.importKey('jwk',PUBLIC_KEY,{name:'ECDSA',namedCurve:'P-256'},false,['verify']);
    if (!await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},key,bytes(parts[2]),new TextEncoder().encode(parts[1]))) throw new Error('Die Signatur des Lizenzschlüssels ist ungültig.');
    return Object.freeze({...payload,business:payload.business.trim()});
  }
  Object.defineProperty(window,'SehViaLicense',{value:Object.freeze({verify,publicKey:PUBLIC_KEY}),writable:false,configurable:false});
  const approvedPrintClicks=new WeakSet();
  document.addEventListener('click',async event=>{
    const button=event.target.closest?.('#print,#printClVisit,#paymentPlanPrint,#printGlassesPass,[data-print],[data-glasses-pass]');
    if(!button||localStorage.getItem('sehviaDemoModeV1')==='1')return;
    if(approvedPrintClicks.has(button)){approvedPrintClicks.delete(button);return}
    event.preventDefault();event.stopImmediatePropagation();
    try{
      const code=localStorage.getItem('sehviaLicenseCodeV1')||'',parts=code.trim().split('.');
      const payload=await verify(code);
      if(!payload?.licenseId||parts.length!==3)throw new Error('Lizenz ungültig.');
      const key=await crypto.subtle.importKey('jwk',PUBLIC_KEY,{name:'ECDSA',namedCurve:'P-256'},false,['verify']);
      if(!await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},key,bytes(parts[2]),new TextEncoder().encode(parts[1])))throw new Error('Signatur ungültig.');
      approvedPrintClicks.add(button);button.click();
    }catch{window.SehViaDeployment?.openWizard(true)}
  },true);
})();
