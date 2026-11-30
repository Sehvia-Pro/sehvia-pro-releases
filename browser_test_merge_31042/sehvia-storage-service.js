/* Verified migration of large optional data into the existing SehVia IndexedDB KV store. */
(() => {
  'use strict';
  const DB_NAME='SehViaHausbesuchDB',DB_VERSION=2,DB_STORE='kv',HEAVY_STORE='heavy';
  const PAPER_KEY='sehviaPapierkramLiveCacheV1';
  const CUSTOMER_KEY='sehviaCustomerMastersV1',INDEX_KEY='sehviaCustomerSearchIndexV1',SNAPSHOT_KEY='sehviaCustomerMigrationSnapshotV1',MEDIA_KEY='sehviaCustomerMediaV1';
  const META_SUFFIX=':sehviaVerifiedMetaV1';
  const migrations=new Map(),verified=new Set();
  let mode='initializing',lastError='',customerCache=null,customerMap=new Map(),customerIndex=null,customerInit=null,customerWriteChain=Promise.resolve(),pendingCustomers=null,paperCache=null;
  const fingerprint=value=>{const source=JSON.stringify(value);let hash=2166136261;for(let i=0;i<source.length;i++){hash^=source.charCodeAt(i);hash=Math.imul(hash,16777619)}return{length:source.length,hash:('00000000'+(hash>>>0).toString(16)).slice(-8),source}};
  function openDb(){return new Promise((resolve,reject)=>{
    if(!window.indexedDB){reject(new Error('IndexedDB nicht verfügbar.'));return}
    const request=indexedDB.open(DB_NAME,DB_VERSION);
    request.onupgradeneeded=()=>{if(!request.result.objectStoreNames.contains(DB_STORE))request.result.createObjectStore(DB_STORE,{keyPath:'key'});if(!request.result.objectStoreNames.contains(HEAVY_STORE))request.result.createObjectStore(HEAVY_STORE,{keyPath:'key'})};
    request.onsuccess=()=>{const db=request.result;if(!db.objectStoreNames.contains(DB_STORE)){db.close();reject(new Error('SehVia-KV-Store fehlt.'));return}resolve(db)};
    request.onerror=()=>reject(request.error||new Error('IndexedDB konnte nicht geöffnet werden.'));
    request.onblocked=()=>reject(new Error('IndexedDB ist blockiert.'));
  })}
  const storeFor=key=>key===PAPER_KEY||key===PAPER_KEY+META_SUFFIX||key===MEDIA_KEY?HEAVY_STORE:DB_STORE;
  async function readIdb(key,storeName=storeFor(key)){const db=await openDb();try{return await new Promise((resolve,reject)=>{const request=db.transaction(storeName,'readonly').objectStore(storeName).get(key);request.onsuccess=()=>resolve(request.result?.value);request.onerror=()=>reject(request.error||new Error('IndexedDB-Lesen fehlgeschlagen.'))})}finally{db.close()}}
  async function writeIdb(key,value){const db=await openDb();try{await new Promise((resolve,reject)=>{const tx=db.transaction(storeFor(key),'readwrite');tx.objectStore(storeFor(key)).put({key,value});tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error||new Error('IndexedDB-Schreiben fehlgeschlagen.'));tx.onabort=()=>reject(tx.error||new Error('IndexedDB-Transaktion abgebrochen.'))})}finally{db.close()}}
  async function deleteIdb(key,storeName=storeFor(key)){const db=await openDb();try{await new Promise((resolve,reject)=>{const tx=db.transaction(storeName,'readwrite');tx.objectStore(storeName).delete(key);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error||new Error('IndexedDB-Löschen fehlgeschlagen.'));tx.onabort=()=>reject(tx.error||new Error('IndexedDB-Transaktion abgebrochen.'))})}finally{db.close()}}
  function splitMedia(list){const media={};let count=0;const walk=value=>{if(typeof value==='string'&&/^data:[^;,]+;base64,/i.test(value)){const key='m'+count++;media[key]=value;return{__sehviaMediaRefV1:key}}if(Array.isArray(value))return value.map(walk);if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([key,item])=>[key,walk(item)]));return value};return{lean:walk(list),media}}
  function hydrateMedia(list,media){const walk=value=>{if(value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===1&&value.__sehviaMediaRefV1){const result=media?.[value.__sehviaMediaRefV1];if(typeof result!=='string')throw new Error('Kundenbild oder Anhang fehlt in IndexedDB.');return result}if(Array.isArray(value))return value.map(walk);if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([key,item])=>[key,walk(item)]));return value};return walk(list)}
  async function writeCustomerPair(list){const {lean,media}=splitMedia(list),mark=fingerprint(lean),db=await openDb();try{await new Promise((resolve,reject)=>{const tx=db.transaction([DB_STORE,HEAVY_STORE],'readwrite');tx.objectStore(DB_STORE).put({key:CUSTOMER_KEY,value:lean});tx.objectStore(DB_STORE).put({key:CUSTOMER_KEY+META_SUFFIX,value:{length:mark.length,hash:mark.hash}});tx.objectStore(HEAVY_STORE).put({key:MEDIA_KEY,value:media});tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error||new Error('Kundenstamm konnte nicht gespeichert werden.'));tx.onabort=()=>reject(tx.error||new Error('Kundentransaktion abgebrochen.'))})}finally{db.close()}verified.add(CUSTOMER_KEY);mode='indexeddb';lastError=''}
  async function putVerified(key,value){const expected=fingerprint(value);await writeIdb(key,value);const actual=fingerprint(await readIdb(key));if(actual.length!==expected.length||actual.hash!==expected.hash||actual.source!==expected.source)throw new Error('IndexedDB-Rückleseprüfung fehlgeschlagen: '+key);const meta={length:expected.length,hash:expected.hash};await writeIdb(key+META_SUFFIX,meta);const checked=await readIdb(key+META_SUFFIX);if(checked?.length!==meta.length||checked?.hash!==meta.hash)throw new Error('IndexedDB-Prüfsumme konnte nicht gespeichert werden: '+key);verified.add(key);mode='indexeddb';lastError='';return value}
  async function readVerified(key){const value=await readIdb(key);if(value===undefined)return undefined;const meta=await readIdb(key+META_SUFFIX),actual=fingerprint(value);if(meta?.length!==actual.length||meta?.hash!==actual.hash)throw new Error('IndexedDB-Prüfsumme ungültig: '+key);verified.add(key);return value}
  async function migrate(key){if(migrations.has(key))return migrations.get(key);const job=(async()=>{
    const raw=localStorage.getItem(key);if(raw===null){try{if(key===PAPER_KEY&&await readIdb(key)===undefined){const old=await readIdb(key,DB_STORE);if(old!==undefined){await putVerified(key,old);await deleteIdb(key,DB_STORE);await deleteIdb(key+META_SUFFIX,DB_STORE);return true}}if(await readVerified(key)!==undefined)mode='indexeddb'}catch(error){mode='localStorage';lastError=String(error?.message||error)}return false}
    try{const parsed=JSON.parse(raw);if(key===PAPER_KEY&&(!parsed||!Array.isArray(parsed.companies)||!Array.isArray(parsed.invoices)||!Array.isArray(parsed.paymentTerms)))throw new Error('Papierkram-Cache hat ein ungültiges Format.');await putVerified(key,parsed);if(localStorage.getItem(key)===raw)localStorage.removeItem(key);return true}
    catch(error){mode='localStorage';lastError=String(error?.message||error);return false}
  })();migrations.set(key,job);try{return await job}finally{migrations.delete(key)}}
  async function get(key,fallback){if(key===PAPER_KEY&&paperCache)return paperCache;await migrate(key);if(mode==='localStorage'&&localStorage.getItem(key)!==null){try{const value=JSON.parse(localStorage.getItem(key))??fallback;if(key===PAPER_KEY)paperCache=value;return value}catch{return fallback}}try{const value=await readVerified(key);mode='indexeddb';if(key===PAPER_KEY)paperCache=value??fallback;return value??fallback}catch(error){mode='localStorage';lastError=String(error?.message||error);try{return JSON.parse(localStorage.getItem(key)||'null')??fallback}catch{return fallback}}}
  async function set(key,value){try{await putVerified(key,value);if(localStorage.getItem(key)!==null)localStorage.removeItem(key);if(key===PAPER_KEY)paperCache=value;return value}catch(error){mode='localStorage';lastError=String(error?.message||error);localStorage.setItem(key,JSON.stringify(value));if(key===PAPER_KEY)paperCache=value;return value}}
  async function remove(key){if(!window.indexedDB){localStorage.removeItem(key);verified.delete(key);paperCache=null;mode='localStorage';return}try{await deleteIdb(key);if(await readIdb(key)!==undefined)throw new Error('IndexedDB-Löschprüfung fehlgeschlagen.');await deleteIdb(key+META_SUFFIX);localStorage.removeItem(key);verified.delete(key);if(key===PAPER_KEY)paperCache=null;mode='indexeddb'}catch(error){mode='localStorage';lastError=String(error?.message||error);throw error}}
  function searchIndex(list){const rows=list.map(item=>[item.id||item.customerNo||'',item.customerNo||'',item.firstName||'',item.lastName||'',item.company||'',item.city||'',item.phone||'',item.email||'',item.updatedAt||'']);const mark=fingerprint(rows);return{version:1,revision:mark.length+'-'+mark.hash,rows}}
  function storeIndex(list){const index=searchIndex(list),raw=JSON.stringify(index);if((INDEX_KEY.length+raw.length)*2>=150*1024)localStorage.removeItem(INDEX_KEY);else localStorage.setItem(INDEX_KEY,raw);customerIndex=index;return index}
  function getCustomerIndex(){if(customerIndex)return customerIndex;try{const value=JSON.parse(localStorage.getItem(INDEX_KEY)||'null');if(value?.version===1&&Array.isArray(value.rows)){customerIndex=value;return value}}catch{}return{version:1,revision:'',rows:[]}}
  function rememberCustomers(list){customerCache=list;customerMap=new Map();list.forEach(item=>{const id=String(item.id||item.customerNo||'');if(id)customerMap.set(id,item);if(item.customerNo)customerMap.set(String(item.customerNo),item)});return list}
  function getCustomersSync(){if(Array.isArray(customerCache))return customerCache;try{const value=JSON.parse(localStorage.getItem(CUSTOMER_KEY)||'null');if(Array.isArray(value))return rememberCustomers(value)}catch{}return[]}
  async function initCustomers(){if(customerInit)return customerInit;customerInit=(async()=>{
    const raw=localStorage.getItem(CUSTOMER_KEY);
    if(window.SEHVIA_RECOVERY_MODE){try{return rememberCustomers(raw?JSON.parse(raw):hydrateMedia(await readVerified(CUSTOMER_KEY)||[],await readIdb(MEDIA_KEY)||{}))}catch{return rememberCustomers([])}}
    if(!window.indexedDB){mode='localStorage';return rememberCustomers(raw?JSON.parse(raw):[])}
    try{
      if(raw!==null){const list=JSON.parse(raw);if(!Array.isArray(list))throw new Error('Kundenstamm hat ein ungültiges Format.');
        const snapshot={format:'sehvia-auto-snapshot-v1',kind:'auto',protected:true,createdAt:new Date().toISOString(),payload:{customerMasters:list}};
        const previousSnapshot=await readIdb(SNAPSHOT_KEY);
        if(previousSnapshot===undefined)await putVerified(SNAPSHOT_KEY,snapshot);
        else if(!Array.isArray(previousSnapshot.payload?.customerMasters)||fingerprint(previousSnapshot.payload.customerMasters).source!==fingerprint(list).source)await putVerified(SNAPSHOT_KEY+':'+Date.now(),snapshot);
        await writeCustomerPair(list);
        const checked=hydrateMedia(await readVerified(CUSTOMER_KEY),await readIdb(MEDIA_KEY));
        if(fingerprint(checked).source!==fingerprint(list).source)throw new Error('Kundenmigration konnte nicht vollständig rückgelesen werden.');
        storeIndex(list);
        if(localStorage.getItem(CUSTOMER_KEY)!==raw)throw new Error('Kundenstamm wurde während der Migration geändert.');
        localStorage.removeItem(CUSTOMER_KEY);return rememberCustomers(list);
      }
      let lean=await readVerified(CUSTOMER_KEY);if(lean===undefined){if(await readIdb(SNAPSHOT_KEY)!==undefined)throw new Error('Kundenstamm fehlt in IndexedDB; geschützten Snapshot prüfen.');return rememberCustomers([])}
      if(!Array.isArray(lean))throw new Error('IndexedDB-Kundenstamm hat ein ungültiges Format.');
      let list=hydrateMedia(lean,await readIdb(MEDIA_KEY)||{});
      if(Object.keys(splitMedia(list).media).length&&await readIdb(MEDIA_KEY)===undefined)await writeCustomerPair(list);
      if(!Array.isArray(list))throw new Error('IndexedDB-Kundenstamm hat ein ungültiges Format.');
      rememberCustomers(list);verified.add(CUSTOMER_KEY);mode='indexeddb';
      if(getCustomerIndex().revision!==searchIndex(list).revision)storeIndex(list);
      return list;
    }catch(error){mode='localStorage';lastError=String(error?.message||error);if(raw!==null){try{return rememberCustomers(JSON.parse(localStorage.getItem(CUSTOMER_KEY)||raw))}catch{return rememberCustomers([])}}throw error}
  })();return customerInit}
  function saveCustomers(list){if(!Array.isArray(list))throw new Error('Kundenstamm muss eine Liste sein.');
    if(customerCache===null&&localStorage.getItem(CUSTOMER_KEY)===null&&getCustomerIndex().rows.length)throw new Error('Kundenstamm ist noch nicht aus IndexedDB geladen.');
    const snapshot=list.slice();rememberCustomers(snapshot);pendingCustomers=snapshot;
    customerWriteChain=customerWriteChain.catch(()=>{}).then(async()=>{await new Promise(resolve=>{if(typeof requestIdleCallback==='function')requestIdleCallback(resolve,{timeout:150});else setTimeout(resolve,0)});const current=pendingCustomers;if(!current)return;pendingCustomers=null;if(!window.indexedDB){localStorage.setItem(CUSTOMER_KEY,JSON.stringify(current));mode='localStorage';return}try{await writeCustomerPair(current);storeIndex(current);if(!pendingCustomers)localStorage.removeItem(CUSTOMER_KEY)}catch(error){mode='localStorage';lastError=String(error?.message||error);localStorage.setItem(CUSTOMER_KEY,JSON.stringify(current));throw error}});
    return customerWriteChain;
  }
  async function getCustomer(id){await initCustomers();try{await customerWriteChain}catch{}return customerMap.get(String(id))||null}
  const flush=()=>customerWriteChain;
  const status=()=>({mode,migratedKeys:[...verified],verifiedKeys:[...verified],customerIndexBytes:2*(localStorage.getItem(INDEX_KEY)||'').length,lastError:lastError||null});
  window.sehviaStorageService={get,set,remove,migrate,status,putVerified,readIdb,initCustomers,getCustomersSync,saveCustomers,getCustomer,getCustomerIndex,flush,PAPER_KEY,CUSTOMER_KEY,INDEX_KEY,SNAPSHOT_KEY};
  const start=()=>{if(window.SEHVIA_RECOVERY_MODE)return;const run=()=>void migrate(PAPER_KEY);if(typeof requestIdleCallback==='function')requestIdleCallback(run,{timeout:5000});else setTimeout(run,0)};
  if(window.sehviaStorageReady)start();else window.addEventListener('sehvia-storage-ready',start,{once:true});
})();
