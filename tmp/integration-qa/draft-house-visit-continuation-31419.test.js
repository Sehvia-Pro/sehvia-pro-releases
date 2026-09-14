const assert=require('assert');
const fs=require('fs');
const path=require('path');
const vm=require('vm');
const root=path.resolve(__dirname,'../..');
const app=fs.readFileSync(path.join(root,'browser_test_merge_31042/sehvia-app.js'),'utf8');

assert(app.includes('function ensureDraftContinuationOverlay()'));
assert(app.includes('Wie möchtest du weiterarbeiten?'));
assert(app.includes('data-draft-continuation="glasses"'));
assert(app.includes('data-draft-continuation="house"'));
assert(app.includes('function isDraftContinuationCandidate(order)'));
assert(app.includes('!domainApi()?.isRegularOrder(order)'));
assert(app.includes("type!=='Hausbesuch'&&type!=='Reparatur'&&type!=='Kontaktlinsen'"));
assert(app.includes("glassesType!=='Kontaktlinsen'"));
assert(app.includes("document.addEventListener('click',event=>{const button=event.target?.closest?.('[data-open],[data-business-open]')"));
assert(app.includes('event.stopImmediatePropagation();directEditOrder(id,event)'));
assert(app.includes("startWorkflowForCustomerMaster(master.technicalId,'house',context.actionId"));
assert(app.includes('continueDirectEdit(context.order,context.actionId,context.eventType,false)'));
assert(app.includes("String(item.technicalId)===String(fields.customerMasterId)||String(item.customerNo)===String(fields.customerNo)"));
assert(app.includes('Es wurde kein Hausbesuch angelegt.'));
assert(app.includes("if(orderWorkflow(order)==='Bezahlt')"));
assert(!app.includes("fields.orderType='Hausbesuch';fields.glassesType='Hausbesuch · Leistungen';saveOrders"));

const functionSource=app.match(/function isDraftContinuationCandidate\(order\)\{[^\n]+\}/)?.[0];
assert(functionSource,'Erkennungsfunktion muss ausführbar vorliegen');
const context={domainApi:()=>({isRegularOrder:order=>!!order.regular}),orderWorkflow:order=>order.workflowStatus||'Entwurf',result:null};
vm.createContext(context);
vm.runInContext(functionSource+';result=['+
  "isDraftContinuationCandidate({status:'draft',data:{fields:{firstName:'Erika',lastName:'Muster'}}}),"+
  "isDraftContinuationCandidate({status:'draft',data:{fields:{orderType:'Brille'}}}),"+
  "isDraftContinuationCandidate({status:'draft',data:{fields:{orderType:'Hausbesuch',houseVisitItems:[]}}}),"+
  "isDraftContinuationCandidate({regular:true,data:{fields:{orderType:'Brille'}}})"+
'];',context);
assert.deepStrictEqual(Array.from(context.result),[true,true,false,false]);

console.log('Brillenentwurf: eindeutige Auswahl, unveränderte Weiterbearbeitung und separater Hausbesuchs-Entwurf abgesichert.');
