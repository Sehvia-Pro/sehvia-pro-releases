(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;root.SehViaCommerceCore=api})(typeof window!=='undefined'?window:globalThis,function(){
  const categories=['Korrektionsfassung','Sonnenbrille','Sport- & Skibrille','Kinderbrille','Zubehör & Pflegemittel'];
  const normalize=value=>String(value??'').trim().toLocaleLowerCase('de').replace(/\s+/g,' ');
  const money=value=>{const text=String(value??'').trim().replace(/[\s€]/g,'');const decimal=text.includes(',')?text.replace(/\./g,'').replace(',','.'):text;const number=Number(decimal);return Number.isFinite(number)?Math.round(number*100)/100:0};
  const identity=item=>{const article=normalize(item.article),ean=normalize(item.ean);return article?'article:'+article:ean?'ean:'+ean:'variant:'+['brand','model','colorCode','size'].map(key=>normalize(item[key])).join('|')};
  const sameVariant=(left,right)=>!!(normalize(left.article)&&normalize(left.article)===normalize(right.article)||normalize(left.ean)&&normalize(left.ean)===normalize(right.ean)||normalize(left.brand)&&normalize(left.model)&&normalize(left.brand)===normalize(right.brand)&&normalize(left.model)===normalize(right.model)&&normalize(left.colorCode||left.color)===normalize(right.colorCode||right.color)&&normalize(left.size)===normalize(right.size));
  const activeCount=(id,orders)=>orders.filter(order=>order?.status==='completed'&&!order?.recycleBin&&!order?.trash&&normalize(order?.workflowStatus||order?.data?.fields?.workflowStatus)!=='storniert'&&String(order?.data?.fields?.frameInventoryId||'')===String(id)).length;
  const available=(item,orders)=>Math.max(0,Number(item.baseStock||0)-activeCount(item.id,orders||[]));
  const withAvailableStock=(item,stock,orders)=>({...item,baseStock:Math.max(0,Math.trunc(Number(stock)||0))+activeCount(item.id,orders||[]),updatedAt:new Date().toISOString()});
  const mergeItems=(local,remote)=>{const map=new Map();[...(remote||[]),...(local||[])].forEach(item=>{if(!item?.id)return;const before=map.get(String(item.id));if(!before||String(item.updatedAt||'')>=String(before.updatedAt||''))map.set(String(item.id),item)});return [...map.values()]};
  function parseCsv(text){const rows=[];let row=[],cell='',quoted=false;const raw=String(text||'').replace(/^\uFEFF/,'');for(let i=0;i<raw.length;i++){const char=raw[i];if(char==='"'){if(quoted&&raw[i+1]==='"'){cell+='"';i++}else quoted=!quoted}else if(char===';'&&!quoted){row.push(cell);cell=''}else if((char==='\n'||char==='\r')&&!quoted){if(char==='\r'&&raw[i+1]==='\n')i++;row.push(cell);if(row.some(value=>value.trim()))rows.push(row);row=[];cell=''}else cell+=char}row.push(cell);if(row.some(value=>value.trim()))rows.push(row);return rows}
  const csvCell=value=>'"'+String(value??'').replace(/"/g,'""')+'"';
  const csv=rows=>rows.map(row=>row.map(csvCell).join(';')).join('\r\n')+'\r\n';
  const header=value=>normalize(value).normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]/g,'');
  const headers=(row,mapping)=>row.map(cell=>{const key=header(cell);return Object.keys(mapping).find(name=>mapping[name].some(alias=>header(alias)===key))||''});
  const copay=(amount,exempt)=>exempt?0:Math.min(money(amount),Math.min(10,Math.max(5,Math.round(money(amount)*10)/100)));
  const gkv=(gross,fixed,exempt)=>{const total=money(gross),approved=Math.min(total,Math.max(0,money(fixed))),zuzahlung=copay(approved,exempt);return{total,approved,zuzahlung,insurer:Math.max(0,Math.round((approved-zuzahlung)*100)/100),customer:Math.max(0,Math.round((total-approved+zuzahlung)*100)/100)}};
  return{categories,normalize,money,identity,sameVariant,activeCount,available,withAvailableStock,mergeItems,parseCsv,csv,headers,gkv,copay};
});
