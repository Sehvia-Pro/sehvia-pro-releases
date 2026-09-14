const assert=require('assert');
const fs=require('fs');
const path=require('path');
const root=path.resolve(__dirname,'../..');
const app=fs.readFileSync(path.join(root,'browser_test_merge_31042/sehvia-app.js'),'utf8');

assert(app.includes('function ensureDraftContinuationOverlay()'));
assert(app.includes('Wie möchtest du weiterarbeiten?'));
assert(app.includes('data-draft-continuation="glasses"'));
assert(app.includes('data-draft-continuation="house"'));
assert(app.includes("orderWorkflow(order)==='Entwurf'&&fields.orderType==='Brille'"));
assert(app.includes("startWorkflowForCustomerMaster(master.technicalId,'house',context.actionId"));
assert(app.includes('continueDirectEdit(context.order,context.actionId,context.eventType,false)'));
assert(app.includes("String(item.technicalId)===String(fields.customerMasterId)||String(item.customerNo)===String(fields.customerNo)"));
assert(app.includes('Es wurde kein Hausbesuch angelegt.'));
assert(app.includes("if(orderWorkflow(order)==='Bezahlt')"));
assert(!app.includes("fields.orderType='Hausbesuch';fields.glassesType='Hausbesuch · Leistungen';saveOrders"));

console.log('Brillenentwurf: eindeutige Auswahl, unveränderte Weiterbearbeitung und separater Hausbesuchs-Entwurf abgesichert.');
