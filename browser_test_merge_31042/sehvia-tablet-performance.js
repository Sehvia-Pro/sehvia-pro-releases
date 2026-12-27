/* Tablet diagnosis and narrowly scoped, one-time technical storage cleanup. */
(() => {
  'use strict';
  const MARKER = 'sehviaSafeCompaction31490V1';
  const CUSTOMER_MARKER = 'sehviaCustomerImageCompaction31491V1';
  const CUSTOMER_KEY = 'sehviaCustomerMastersV1';
  const PROFILE_KEY = 'sehviaBusinessProfileV1';
  const PENDING_LOGO_KEY = 'sehviaSetupPendingLogoV1';
  const DIAGNOSTICS_KEY = 'sehviaTechnicalDiagnosticsV1';
  const AUTO_SNAPSHOT = /^sehviaAutoSnapshotV1:(\d{13})$/;
  const MAX_DIAGNOSTICS = 50;
  const samples = [], longTasks=[], timedClicks=[];
  const domCount=()=>document.getElementsByTagName?.('*').length??null;
  const observePerformance=(type,receive)=>{
    try{
      if(!window.PerformanceObserver?.supportedEntryTypes?.includes(type))return false;
      const observer=new PerformanceObserver(list=>list.getEntries().forEach(receive));
      observer.observe(type==='event'?{type,durationThreshold:16}:{type});
      return true;
    }catch{return false}
  };
  const longTaskSupport=observePerformance('longtask',entry=>{
    if(entry.duration<=50)return;
    longTasks.push({startMs:Math.round(entry.startTime),durationMs:Math.round(entry.duration)});
    if(longTasks.length>20)longTasks.shift();
  });
  const eventTimingSupport=observePerformance('event',entry=>{
    if(entry.name!=='click')return;
    const sample=timedClicks.find(item=>Math.abs(item.stamp-entry.startTime)<1);
    if(!sample)return;
    sample.jsMs=+(entry.processingEnd-entry.processingStart).toFixed(2);
    sample.inputDelayMs=+(entry.processingStart-entry.startTime).toFixed(2);
    sample.timing='event';
  });
  function clickElement(control){
    const parts=[];
    for(let node=control;node?.tagName&&parts.length<8;node=node.parentElement){
      const tag=node.tagName.toLowerCase();
      if(node.id&&/^[a-zA-Z][a-zA-Z_-]{0,60}$/.test(node.id)){parts.unshift(tag+'#'+node.id);break}
      const attr=Array.from(node.attributes||[]).find(a=>a.name.startsWith('data-'));
      let index=1;
      for(let sibling=node.previousElementSibling;sibling;sibling=sibling.previousElementSibling)index++;
      parts.unshift(tag+(attr?'['+attr.name+']':'')+':nth-child('+index+')');
    }
    return parts.join(' > ');
  }
  let compactionPromise = null;

  function storageBlocks() {
    const blocks = { Kunden:0, 'Aufträge & Rechnungen':0, Lager:0, Termine:0, Einstellungen:0, 'Technik & Sicherung':0, Sonstiges:0 };
    let total=0;const topKeys=[];
    try {
      for(let i=0;i<localStorage.length;i++){
        const key=localStorage.key(i),value=localStorage.getItem(key)||'',bytes=2*(key.length+value.length);
        const block=/customer|kunde/i.test(key)?'Kunden':/order|auftrag|invoice|rechnung|draft/i.test(key)?'Aufträge & Rechnungen':/frame|inventory|lager|stock|lens|glass/i.test(key)?'Lager':/appointment|calendar|simply|termin|visit/i.test(key)?'Termine':/config|setting|profile|logo|licen[cs]e|pin/i.test(key)?'Einstellungen':/snapshot|backup|diagnos|sync|recovery|compaction/i.test(key)?'Technik & Sicherung':'Sonstiges';
        blocks[block]+=bytes;total+=bytes;topKeys.push({key,bytes});
      }
    } catch(error) { return {total,blocks,topKeys:[],error:'localStorage konnte nicht vollständig gelesen werden.'} }
    topKeys.sort((a,b)=>b.bytes-a.bytes);
    return {total,blocks,topKeys:topKeys.slice(0,5)};
  }
  const formatBytes=bytes=>bytes>=1048576?(bytes/1048576).toLocaleString('de-DE',{maximumFractionDigits:2})+' MB':(bytes/1024).toLocaleString('de-DE',{maximumFractionDigits:1})+' KB';
  function readMarker(){try{return JSON.parse(localStorage.getItem(MARKER)||'null')}catch{return null}}

  function trimTechnicalLogs(){
    const raw=localStorage.getItem(DIAGNOSTICS_KEY);if(!raw)return 0;
    let events;try{events=JSON.parse(raw)}catch{return 0}
    if(!Array.isArray(events)||events.length<=MAX_DIAGNOSTICS)return 0;
    const removed=events.length-MAX_DIAGNOSTICS;
    localStorage.setItem(DIAGNOSTICS_KEY,JSON.stringify(events.slice(-MAX_DIAGNOSTICS)));
    return removed;
  }
  function pruneKnownAutoSnapshots(){
    const candidates=[];
    for(let i=0;i<localStorage.length;i++){
      const key=localStorage.key(i),match=AUTO_SNAPSHOT.exec(key||'');if(!match)continue;
      let value;try{value=JSON.parse(localStorage.getItem(key)||'null')}catch{continue}
      if(value?.format==='sehvia-auto-snapshot-v1'&&value.kind==='auto'&&value.protected!==true)candidates.push({key,at:Number(match[1])});
    }
    candidates.sort((a,b)=>b.at-a.at);
    const obsolete=candidates.slice(3);
    obsolete.forEach(item=>localStorage.removeItem(item.key));
    return obsolete.length;
  }
  function compressImage(data){
    return new Promise(resolve=>{
      if(!/^data:image\/(?:png|jpeg|webp);base64,/i.test(data||'')){resolve(null);return}
      const image=new Image();let finished=false;
      const done=value=>{if(finished)return;finished=true;clearTimeout(timer);resolve(value)};
      const timer=setTimeout(()=>done(null),10000);
      image.onerror=()=>done(null);
      image.onload=()=>{
        try{
          const width=image.naturalWidth,height=image.naturalHeight,bytes=(data.length-data.indexOf(',')-1)*0.75;
          if(!width||!height||(width<=800&&height<=800&&bytes<=200*1024)){done(null);return}
          const scale=Math.min(1,800/Math.max(width,height)),canvas=document.createElement('canvas');
          canvas.width=Math.max(1,Math.round(width*scale));canvas.height=Math.max(1,Math.round(height*scale));
          canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);
          let result=canvas.toDataURL('image/webp',0.82);
          if(!result.startsWith('data:image/webp')&&data.startsWith('data:image/jpeg'))result=canvas.toDataURL('image/jpeg',0.82);
          done(/^data:image\/(?:webp|jpeg);base64,/i.test(result)&&result.length<data.length?result:null);
        }catch{done(null)}
      };
      image.src=data;
    });
  }
  async function compactLogos(){
    let count=0,savedCharacters=0;
    const profileRaw=localStorage.getItem(PROFILE_KEY);
    if(profileRaw){
      let profile;try{profile=JSON.parse(profileRaw)}catch{profile=null}
      if(profile&&typeof profile==='object'&&!Array.isArray(profile)){
        const next=await compressImage(profile.logo);
        if(next&&localStorage.getItem(PROFILE_KEY)===profileRaw){
          const updated=JSON.stringify({...profile,logo:next});
          if(updated.length<profileRaw.length){localStorage.setItem(PROFILE_KEY,updated);count++;savedCharacters+=profileRaw.length-updated.length}
        }
      }
    }
    const pending=localStorage.getItem(PENDING_LOGO_KEY);
    if(pending){const next=await compressImage(pending);if(next&&localStorage.getItem(PENDING_LOGO_KEY)===pending){localStorage.setItem(PENDING_LOGO_KEY,next);count++;savedCharacters+=pending.length-next.length}}
    return {count,savedCharacters};
  }
  async function compactCustomerImages(){
    const previous=(()=>{try{return JSON.parse(localStorage.getItem(CUSTOMER_MARKER)||'null')}catch{return null}})();
    if(previous)return previous;
    const raw=localStorage.getItem(CUSTOMER_KEY),result={at:new Date().toISOString(),imagesOptimized:0,savedCharacters:0};
    if(!raw){localStorage.setItem(CUSTOMER_MARKER,JSON.stringify(result));return result}
    if(!/data:image\/(?:png|jpeg|webp);base64,/i.test(raw)){localStorage.setItem(CUSTOMER_MARKER,JSON.stringify(result));return result}
    let customers;try{customers=JSON.parse(raw)}catch{return {...result,error:'Kundendaten sind kein gültiges JSON.'}}
    if(!Array.isArray(customers))return {...result,error:'Kundendaten haben ein unerwartetes Format.'};
    const compress=async value=>{
      if(typeof value==='string'){
        if(!/^data:image\/(?:png|jpeg|webp);base64,/i.test(value)||((value.length-value.indexOf(',')-1)*3/4)<=80*1024)return value;
        const next=await new Promise(resolve=>{
          const image=new Image();let finished=false;const done=answer=>{if(finished)return;finished=true;clearTimeout(timer);resolve(answer)};
          const timer=setTimeout(()=>done(null),10000);image.onerror=()=>done(null);
          image.onload=()=>{try{if(!image.naturalWidth||!image.naturalHeight){done(null);return}const scale=Math.min(1,800/image.naturalWidth,800/image.naturalHeight),canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));const context=canvas.getContext('2d');context.fillStyle='#fff';context.fillRect(0,0,canvas.width,canvas.height);context.drawImage(image,0,0,canvas.width,canvas.height);const output=canvas.toDataURL('image/jpeg',0.8);done(/^data:image\/jpeg;base64,/i.test(output)&&output.length<value.length?output:null)}catch{done(null)}};image.src=value;
        });
        if(next){result.imagesOptimized++;result.savedCharacters+=value.length-next.length;return next}
        return value;
      }
      if(Array.isArray(value)){for(let i=0;i<value.length;i++)value[i]=await compress(value[i]);return value}
      if(value&&typeof value==='object'){for(const key of Object.keys(value))value[key]=await compress(value[key])}
      return value;
    };
    await compress(customers);
    if(result.imagesOptimized){const updated=JSON.stringify(customers);if(localStorage.getItem(CUSTOMER_KEY)!==raw)return {...result,error:'Kundendaten wurden während der Bildprüfung geändert; kein Schreibzugriff.'};if(updated.length<raw.length)localStorage.setItem(CUSTOMER_KEY,updated);else{result.imagesOptimized=0;result.savedCharacters=0}}
    localStorage.setItem(CUSTOMER_MARKER,JSON.stringify(result));return result;
  }
  async function runSafeStorageCompactionOnce(){
    const previous=readMarker();if(previous)return previous;
    if(compactionPromise)return compactionPromise;
    compactionPromise=(async()=>{
      const result={at:new Date().toISOString(),technicalEventsRemoved:0,autoSnapshotsRemoved:0,logosOptimized:0,savedCharacters:0,protectedSnapshotsUntouched:true};
      try{
        result.technicalEventsRemoved=trimTechnicalLogs();
        result.autoSnapshotsRemoved=pruneKnownAutoSnapshots();
        const logos=await compactLogos();result.logosOptimized=logos.count;result.savedCharacters=logos.savedCharacters;
        localStorage.setItem(MARKER,JSON.stringify(result));
      }catch(error){result.error=String(error?.message||error).slice(0,120)}
      updateMonitor();return result;
    })();
    try{return await compactionPromise}finally{compactionPromise=null}
  }
  function diagnosis(){
    const storage=storageBlocks();
    return {version:window.SehViaInstalledVersion||'3.14.123',domElements:domCount(),appActivity:window.sehviaUiCounts?.()||null,eventTimingSupport,longTaskSupport,longTasks:longTasks.slice(),capturedAt:new Date().toISOString(),platform:/Android/i.test(navigator.userAgent)?'Android-WebView/Browser':'Desktop-Browser',viewport:{width:innerWidth,height:innerHeight},localStorageBytes:storage.total,storageBlocksBytes:storage.blocks,topKeys:storage.topKeys,storageError:storage.error||null,lastFiveClicks:samples.slice(),compaction:readMarker(),customerImageCompaction:(()=>{try{return JSON.parse(localStorage.getItem(CUSTOMER_MARKER)||'null')}catch{return null}})()};
  }
  function updateClickTimes(){
    const host=document.querySelector('#sehviaTabletClickTimes');if(!host)return;
    host.textContent=samples.length?samples.map(item=>item.area+(item.timing==='event'?': Ereignis ':': Schätzung ')+item.jsMs.toFixed(1)+' ms, bis zum zweiten Frame '+item.frameMs.toFixed(1)+' ms').join(' | '):'Noch keine Klicks gemessen.';
  }
  function updateMonitor(){
    const host=document.querySelector('#sehviaTabletMonitor');if(!host||!document.querySelector('#settings')?.classList.contains('active')||host.closest('#uxSettingsBusiness')?.hidden)return;
    const data=diagnosis();
    host.querySelector('#sehviaTabletStorageTotal').textContent=formatBytes(data.localStorageBytes);
    host.querySelector('#sehviaTabletStorageBlocks').textContent=Object.entries(data.storageBlocksBytes).filter(([,bytes])=>bytes>0).map(([name,bytes])=>name+': '+formatBytes(bytes)).join(' · ')||'Keine lokalen Blöcke';
    updateClickTimes();
    const cleanup=data.compaction;
    host.querySelector('#sehviaTabletCompaction').textContent=cleanup?`Einmalige Bereinigung: ${cleanup.technicalEventsRemoved} Technikereignisse, ${cleanup.autoSnapshotsRemoved} alte Auto-Snapshots, ${cleanup.logosOptimized} Logos optimiert; ${data.customerImageCompaction?.imagesOptimized||0} Kundenbilder verkleinert.`:'Einmalige Bereinigung wird im Leerlauf geprüft.';
  }
  async function copyDiagnosis(){
    const report=JSON.stringify(diagnosis(),null,2),status=document.querySelector('#sehviaTabletCopyStatus');
    try{
      let copied=false;
      if(navigator.clipboard?.writeText)try{await navigator.clipboard.writeText(report);copied=true}catch{}
      if(!copied){const input=document.createElement('textarea');input.value=report;input.style.position='fixed';input.style.opacity='0';document.body.append(input);input.select();copied=document.execCommand('copy');input.remove()}
      if(!copied)throw new Error('Zwischenablage nicht verfügbar');
      status.textContent='Diagnosebericht kopiert.';
    }catch{status.textContent='Kopieren nicht möglich. Bitte die Anzeige direkt ablesen oder auf einem sicheren Gerät erneut versuchen.'}
  }
  function installMonitor(){
    const business=document.querySelector('#uxSettingsBusiness');if(!business||document.querySelector('#sehviaTabletMonitor'))return;
    const host=document.createElement('section');host.id='sehviaTabletMonitor';host.className='resultbox';
    host.innerHTML='<h3>Performance-Diagnose & Speicherplatz</h3><p class="small">Messung auf diesem Gerät. „Zeichnen“ ist die Zeit bis zum nächsten angezeigten Frame.</p><p><strong>localStorage:</strong> <span id="sehviaTabletStorageTotal">–</span><br><span id="sehviaTabletStorageBlocks" class="small"></span></p><p><strong>Letzte 5 Klicks:</strong><br><span id="sehviaTabletClickTimes" class="small">Noch keine Klicks gemessen.</span></p><p id="sehviaTabletCompaction" class="small"></p><div class="actions"><button type="button" class="btn secondary" id="sehviaTabletCopy">Diagnosebericht kopieren</button><span id="sehviaTabletCopyStatus" role="status"></span></div>';
    business.append(host);host.querySelector('#sehviaTabletCopy').addEventListener('click',copyDiagnosis);
    document.querySelector('[data-ux-settings="business"]')?.addEventListener('click',()=>requestAnimationFrame(updateMonitor));
    document.querySelector('.nav [data-ux-area="settings"]')?.addEventListener('click',()=>requestAnimationFrame(updateMonitor));
    updateMonitor();
  }
  function installAndroidPaintRules(){
    if(!/Android/i.test(navigator.userAgent))return;
    document.documentElement.classList.add('sehvia-tablet-android');
    const style=document.createElement('style');style.id='sehviaTabletPaintRules';
    style.textContent='html.sehvia-tablet-android .pv-blur,html.sehvia-tablet-android .pv-soft,html.sehvia-tablet-android .pv-sideblur{backdrop-filter:none!important;-webkit-backdrop-filter:none!important}html.sehvia-tablet-android .pv-focus,html.sehvia-tablet-android .pv-focus-area,html.sehvia-tablet-android .pv-lens-vignette,html.sehvia-tablet-android .order-start-dialog,html.sehvia-tablet-android .dashboard-tile,html.sehvia-tablet-android .customer-card,html.sehvia-tablet-android #frameList .resultbox{box-shadow:none!important}html.sehvia-tablet-android .order-start-overlay,html.sehvia-tablet-android .customer-card{filter:none!important}@supports(content-visibility:auto){html.sehvia-tablet-android .panel:not(.active),html.sehvia-tablet-android .ux-settings-pane[hidden],html.sehvia-tablet-android .order-start-overlay[hidden]{content-visibility:hidden;contain-intrinsic-size:0 0}}';
    style.textContent+='@supports(content-visibility:auto){html.sehvia-tablet-android #orders,html.sehvia-tablet-android #finance,html.sehvia-tablet-android #simplyBook,html.sehvia-tablet-android #inventory,html.sehvia-tablet-android #business{content-visibility:auto;contain:layout style;contain-intrinsic-size:auto 800px}html.sehvia-tablet-android #business #statusBoard,html.sehvia-tablet-android #business #attentionList,html.sehvia-tablet-android #business #expectedPaymentsSection,html.sehvia-tablet-android #inventory #frameList{content-visibility:auto;contain:layout style;contain-intrinsic-size:auto 320px}}';
    style.textContent+='@media screen{html.sehvia-tablet-android .pv-cloud,html.sehvia-tablet-android .pv-legend-blur i{filter:none!important}html.sehvia-tablet-android .pv-sideblur{transition-property:clip-path,opacity!important}@supports(content-visibility:auto){html.sehvia-tablet-android body:not(.vision-fullscreen) main .panel:not(#vision):not(#customer),html.sehvia-tablet-android :is(#customerHistoryList,#existingCustomerPickerResults,#frameList,#attentionList,#statusBoard,#expectedPaymentsSection,.customer-list,.table-wrap){content-visibility:auto;contain:layout style;contain-intrinsic-size:auto 480px}html.sehvia-tablet-android :is(#customerHistoryList .customer-card,#frameList .resultbox){content-visibility:auto;contain:layout style;contain-intrinsic-size:auto 110px}}}';
    style.textContent+='@media screen{html.sehvia-tablet-android [data-sehvia-touch-pressed]{outline:3px solid #e97824!important;outline-offset:-3px;transition:none!important}html.sehvia-tablet-android :is(.btn,.ux-nav,.ux-tabs button,.dashboard-tile,.order-type-card,button):active{transform:none!important;filter:none!important}}';
    document.head.append(style);
    let pressed=null;
    const releasePress=event=>{
      if(!pressed||(event.pointerId!=null&&event.pointerId!==pressed.id))return;
      pressed.control.removeAttribute('data-sehvia-touch-pressed');
      pressed=null;
    };
    document.addEventListener('pointerdown',event=>{
      if(event.pointerType!=='touch'||!event.isPrimary)return;
      const control=event.target.closest?.('button,[role="button"],.btn');
      if(!control||control.matches('.ux-nav,:disabled,[aria-disabled="true"]'))return;
      pressed?.control.removeAttribute('data-sehvia-touch-pressed');
      pressed={control,id:event.pointerId};
      control.setAttribute('data-sehvia-touch-pressed','');
    },{capture:true,passive:true});
    document.addEventListener('pointerup',releasePress,{capture:true,passive:true});
    document.addEventListener('pointercancel',releasePress,{capture:true,passive:true});
    window.addEventListener('blur',releasePress);
  }
  document.addEventListener('click',event=>{
    const control=event.target.closest?.('button,a,[role="button"],[data-panel],[data-to],.btn,.card');if(!control)return;
    const area=control.closest('.panel')?.id||control.closest('.order-start-overlay')?.id||'Navigation',started=performance.now();
    const sample={area,element:clickElement(control),stamp:event.timeStamp,startMs:Math.round(started),timing:'task-estimate',jsMs:0};
    timedClicks.push(sample);if(timedClicks.length>10)timedClicks.shift();
    setTimeout(()=>{if(sample.timing==='task-estimate')sample.jsMs=+(performance.now()-started).toFixed(2)},0);
    requestAnimationFrame(()=>requestAnimationFrame(()=>{
      sample.frameMs=+(performance.now()-started).toFixed(2);
      sample.domElements=domCount();
      samples.push(sample);if(samples.length>5)samples.shift();
      if(document.querySelector('#settings')?.classList.contains('active'))updateClickTimes();
    }));
  },true);
  window.sehviaTabletPerformance={storageBlocks,diagnosis,runSafeStorageCompactionOnce,compactCustomerImages};
  const start=()=>{
    installAndroidPaintRules();
    installMonitor();
    const compact=()=>void runSafeStorageCompactionOnce().then(()=>compactCustomerImages()).then(updateMonitor).catch(error=>console.warn('Kundenbild-Bereinigung übersprungen:',error));
    if(typeof requestIdleCallback==='function')requestIdleCallback(compact,{timeout:5000});else setTimeout(compact,1500);
  };
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start,{once:true});else start();
})();
