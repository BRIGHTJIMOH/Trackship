import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash,createHmac} from 'node:crypto';
import {adminFixture,vendorProfile,riderProfile} from './admin-fixture.mjs';
import {newTransport} from '../web/lifecycle.mjs';
import {paymentOperations} from '../server/payments/service.mjs';
async function fixture(){
 const f=await adminFixture({envOverrides:{SENDRACK_PAYMENT_JOBS_ENABLED:'true'}}),db=f.server.database;
 const v=await f.account('vendor',vendorProfile),r=await f.account('rider',riderProfile);
 await db.prepare("UPDATE rider_profiles SET identity_status='approved',recipient_code='RCP_test' WHERE id=?").run(r.profile.id);
 const owner=(await db.prepare('SELECT owner_key FROM vendor_accounts WHERE id=?').get(v.profile.id)).owner_key;
 let now=Date.now(),transfers=0,refunds=0;const reference='SR-'+randomUUID();
 const s={...newTransport({sender:'Ada',recipient:'Buyer',phone:'08011112222',description:'Parcel',origin:'Zaria',originState:'Kaduna',destination:'Zaria',destinationState:'Kaduna',address:'Test address',deliveryType:'intrastate',deliveryFee:'1000'},'Ada'),workflowVersion:3,status:'Created',custodian:'vendor',actors:{},fees:{pickup:90000},payment:{status:'paid',reference,amount:100000,mode:'test'}};
 await db.prepare('INSERT INTO shipments(id,owner,public_hash,payload) VALUES(?,?,?,?)').run(s.id,owner,createHash('sha256').update(s.publicToken).digest('hex'),JSON.stringify(s));
 await db.prepare("INSERT INTO payments(reference,shipment_id,amount,mode,status,provider_id,created) VALUES(?,?,100000,'test','paid','123',?)").run(reference,s.id,now);
 const p=f.providers;
 p.transfer=async input=>{transfers++;return {...input,currency:'NGN',status:'success',transfer_code:'TRF_test'};};
 p.verifyTransfer=async ref=>({reference:ref,amount:90000,recipient:'RCP_test',currency:'NGN',status:'success',transfer_code:'TRF_test'});
 p.refund=async input=>{refunds++;return {id:55,transaction:input.transaction,amount:input.amount,currency:'NGN',status:'processed'};};
 p.verifyRefund=async()=>({id:55,transaction:reference,amount:100000,currency:'NGN',status:'processed'});
 const get=async id=>JSON.parse((await db.prepare('SELECT payload FROM shipments WHERE id=?').get(id)).payload);
 const put=async value=>db.prepare('UPDATE shipments SET payload=? WHERE id=?').run(JSON.stringify(value),value.id);
 const finance=await paymentOperations(db,{providers:p,env:f.env,getShipment:get,putShipment:put,clock:()=>now,verifyFunding:async(ref,result)=>{
  await db.prepare("UPDATE payments SET status='paid' WHERE reference=?").run(ref);
 }});
 async function delivered(){
  const a=randomUUID(),offer=randomUUID();
  await db.prepare("INSERT INTO shipment_bidding VALUES(?,?,100000,'locked',?,?)").run(s.id,owner,now+60000,now);
  await db.prepare("INSERT INTO shipment_offers VALUES(?,?,?,100000,'accepted',?,?)").run(offer,s.id,r.profile.id,now+60000,now);
  await db.prepare("INSERT INTO shipment_agreements VALUES(?,?,?,?,?,100000,1000,10000,'NGN',?)").run(a,s.id,offer,owner,r.profile.id,now);
  await db.prepare("INSERT INTO agreement_allocations VALUES(?,?,'pickup',?,90000)").run(randomUUID(),a,r.profile.id);
  await db.prepare('UPDATE payments SET agreement_id=? WHERE reference=?').run(a,reference);
  const value={...s,status:'Delivered',custodian:'recipient',actors:{pickup:{id:r.profile.id}}};await put(value);
  await db.prepare("INSERT INTO earnings(id,shipment_id,leg,rider_id,amount,mode,status,created) VALUES(?,?,'pickup',?,90000,'test','test',?)").run(randomUUID(),s.id,r.profile.id,now);
  await db.withRequest('POST',async()=>{await db.exec('BEGIN IMMEDIATE');try{await finance.stagePayouts(value);await db.exec('COMMIT');}catch(e){await db.exec('ROLLBACK');throw e;}});
  return value;
 }
 return {f,db,p,s,r,v,reference,finance,get,put,delivered,advance:()=>{now+=86400000;},counts:()=>({transfers,refunds}),close:()=>f.close()};
}
test('verified delivery stages one payout; duplicated jobs cannot transfer twice',async()=>{
 const x=await fixture();try{
  const s=await x.delivered();await x.finance.stagePayouts(s);
  assert.equal((await x.db.prepare('SELECT COUNT(*) AS n FROM payment_payouts').get()).n,1);
  await Promise.all([x.finance.runOnce(),x.finance.runOnce()]);
  assert.equal(x.counts().transfers,1);assert.equal((await x.db.prepare('SELECT status FROM payment_payouts').get()).status,'paid');
  await x.finance.sweep();await x.finance.runOnce();assert.equal(x.counts().transfers,1);
 }finally{await x.close();}
});
test('transfer response loss is reconciled by reference without resubmitting',async()=>{
 const x=await fixture();try{
  await x.delivered();const original=x.p.transfer;x.p.transfer=async input=>{await original(input);throw new Error('lost response');};
  await x.finance.runOnce();assert.equal((await x.db.prepare('SELECT status FROM payment_payouts').get()).status,'submitting');
  x.advance();await x.finance.runOnce();assert.equal(x.counts().transfers,1);assert.equal((await x.db.prepare('SELECT status FROM payment_payouts').get()).status,'paid');
 }finally{await x.close();}
});
test('refunds reserve the amount, are idempotent and cancel dispatch before provider submission',async()=>{
 const x=await fixture();try{
  const request={reference:x.reference,requestKey:'refund-test-key',amountKobo:100000,reason:'Cancelled by sender'};
  const first=await x.finance.requestRefund(request),second=await x.finance.requestRefund(request);assert.equal(first.id,second.id);
  assert.equal((await x.get(x.s.id)).status,'Cancelled');
  await assert.rejects(x.finance.requestRefund({...request,requestKey:'another-key'}),{status:409});
  await x.finance.runOnce();assert.equal(x.counts().refunds,1);assert.equal((await x.db.prepare('SELECT status FROM payment_refunds').get()).status,'refunded');
  await assert.rejects(x.finance.requestRefund({...request,amountKobo:1}),{status:409});
 }finally{await x.close();}
});
test('a refund with a lost creation response goes to review without a second refund request',async()=>{
 const x=await fixture();try{
  await x.finance.requestRefund({reference:x.reference,requestKey:'refund-lost-key',amountKobo:100000,reason:'Cancelled'});
  const original=x.p.refund;x.p.refund=async input=>{await original(input);throw new Error('lost response');};
  await x.finance.runOnce();x.advance();await x.finance.runOnce();assert.equal(x.counts().refunds,1);assert.equal((await x.db.prepare('SELECT status FROM payment_refunds').get()).status,'review');
 }finally{await x.close();}
});
test('paid payout reversals reconcile and refund requests cannot race a delivery',async()=>{
 const x=await fixture();try{
  await x.delivered();await x.finance.runOnce();
  await assert.rejects(x.finance.requestRefund({reference:x.reference,requestKey:'unsafe-refund-key',amountKobo:100000,reason:'Unsafe'}),{status:409});
  const payout=await x.db.prepare('SELECT * FROM payment_payouts').get(),event={event:'transfer.reversed',data:{reference:payout.reference}},raw=Buffer.from(JSON.stringify(event));
  await x.finance.receipt(raw,event);await x.finance.receipt(raw,event);
  const verify=x.p.verifyTransfer;x.p.verifyTransfer=async ref=>({...await verify(ref),status:'reversed'});
  await x.finance.runOnce();assert.equal((await x.db.prepare('SELECT status FROM payment_payouts').get()).status,'failed');assert.equal(x.counts().transfers,1);
  assert.equal((await x.db.prepare('SELECT COUNT(*) AS n FROM payment_webhook_receipts').get()).n,1);
 }finally{await x.close();}
});
test('admin payment movements and refund requests enforce owner sessions and CSRF',async()=>{
 const x=await fixture();try{
  assert.equal((await x.f.api('/api/admin/payment-movements')).status,401);
  const session=await x.f.login(),headers={cookie:session.cookie,csrf:session.csrf};
  const list=await x.f.api('/api/admin/payment-movements?kind=payment&mode=test',undefined,headers);assert.equal(list.status,200);assert.equal((await list.json()).movements[0].reference,x.reference);
  const path='/api/admin/payments/'+x.reference+'/refunds',body={requestKey:'admin-refund-key',amountKobo:100000,reason:'Cancelled'};
  assert.equal((await x.f.api(path,body,{cookie:session.cookie})).status,403);
  assert.equal((await x.f.api(path,body,headers)).status,202);
  const raw=JSON.stringify({event:'refund.pending',data:{id:55}}),sig=createHmac('sha512',x.p.webhookKey).update(raw).digest('hex');
  for(let i=0;i<2;i++)assert.equal((await fetch(x.f.base+'/api/payments/webhook',{method:'POST',headers:{'Content-Type':'application/json','x-paystack-signature':sig},body:raw})).status,200);
 }finally{await x.close();}
});

test('failed and abandoned payments are recorded; mismatched evidence never funds a shipment',async()=>{
 const x=await fixture();try{
  await x.db.prepare("UPDATE payments SET status='pending' WHERE reference=?").run(x.reference);
  x.p.verify=async ref=>({id:123,reference:ref,amount:100000,currency:'NGN',domain:'test',status:'failed'});
  await x.finance.sweep();x.advance();await x.finance.runOnce();assert.equal((await x.db.prepare('SELECT status FROM payments WHERE reference=?').get(x.reference)).status,'failed');
  assert.equal(x.counts().transfers,0);
 }finally{await x.close();}
 const y=await fixture();try{
  await y.db.prepare("UPDATE payments SET status='pending' WHERE reference=?").run(y.reference);
  y.p.verify=async ref=>({id:123,reference:ref,amount:1,currency:'NGN',domain:'test',status:'success'});
  await y.finance.sweep();y.advance();await y.finance.runOnce();assert.equal((await y.db.prepare('SELECT status FROM payments').get()).status,'pending');assert.equal((await y.db.prepare('SELECT status FROM payment_jobs').get()).status,'review');
 }finally{await y.close();}
});

test('mismatched payout evidence goes to review without another transfer',async()=>{
 const x=await fixture();try{
  await x.delivered();const original=x.p.transfer;x.p.transfer=async input=>({...await original(input),amount:1});
  await x.finance.runOnce();
  assert.equal((await x.db.prepare('SELECT status FROM payment_payouts').get()).status,'review');
  assert.equal((await x.db.prepare('SELECT status FROM earnings').get()).status,'review');
  x.advance();await x.finance.runOnce();assert.equal(x.counts().transfers,1);
 }finally{await x.close();}
});
