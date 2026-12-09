import {paymentModeAllowed} from './mode.mjs';
import {randomUUID,createHash} from 'node:crypto';
import {ProviderError} from '../providers.mjs';
import {migratePaymentOperations} from './schema.mjs';
const fail=(message,status=409)=>{throw new ProviderError(message,status);};
export async function paymentOperations(db,{providers,env,verifyFunding,getShipment,putShipment,clock=Date.now}){
 await migratePaymentOperations(db);
 const write=fn=>db.withRequest('POST',async()=>{await db.exec('BEGIN IMMEDIATE');try{const value=await fn();await db.exec('COMMIT');return value;}catch(e){await db.exec('ROLLBACK');throw e;}});
 const read=fn=>db.withRequest('GET',fn);
 const enabled=()=>env.SENDRACK_PAYMENT_JOBS_ENABLED==='true'&&paymentModeAllowed(providers,env);
 async function job(kind,entityId,delay=0){
  const id=createHash('sha256').update(kind+':'+entityId).digest('hex');
  await db.prepare("INSERT OR IGNORE INTO payment_jobs(id,kind,entity_id,status,due,created) VALUES(?,?,?,'pending',?,?)").run(id,kind,entityId,clock()+delay,clock());
 }
 async function stagePayouts(s){
  // Called inside the delivery-confirmation transaction. No external provider call here.
  const agreement=await db.prepare('SELECT * FROM shipment_agreements WHERE shipment_id=?').get(s.id);if(!agreement)return;
  if(s.status!=='Delivered'||s.payment?.status!=='paid')fail('Verified delivery and payment are required for payout.');
  const payment=await db.prepare('SELECT * FROM payments WHERE reference=?').get(s.payment.reference);
  if(!payment||payment.status!=='paid'||payment.amount!==agreement.total_kobo||payment.agreement_id!==agreement.id||payment.mode!==s.payment.mode)fail('Confirmed payment does not match the delivery agreement.');
  const allocations=await db.prepare('SELECT * FROM agreement_allocations WHERE agreement_id=?').all(agreement.id);
  const rows=await db.prepare('SELECT * FROM earnings WHERE shipment_id=?').all(s.id);
  if(rows.length!==allocations.length||allocations.reduce((sum,a)=>sum+a.amount_kobo,0)+agreement.commission_kobo!==agreement.total_kobo)fail('Delivery earnings do not balance against the agreement.');
  for(const e of rows){
   const allocation=allocations.find(a=>a.leg===e.leg);if(!allocation||allocation.beneficiary_id!==e.rider_id||allocation.amount_kobo!==e.amount||e.mode!==payment.mode)fail('Delivery earnings differ from the agreed allocation.');
   const r=await db.prepare('SELECT identity_status,suspended,recipient_code FROM rider_profiles WHERE id=?').get(e.rider_id);
   const existing=await db.prepare('SELECT id FROM payment_payouts WHERE earning_id=?').get(e.id);if(existing)continue;
   // Missing bank details remain visible as blocked and can be reconsidered by a future review flow.
   const id=randomUUID(),ready=r?.identity_status==='approved'&&!r.suspended&&Boolean(r.recipient_code);
   await db.prepare('INSERT INTO payment_payouts(id,earning_id,shipment_id,payment_reference,beneficiary_id,recipient_code,amount_kobo,mode,status,reference,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(id,e.id,s.id,s.payment.reference,e.rider_id,r?.recipient_code||'',e.amount,e.mode,ready?'ready':'blocked','SR-PAYOUT-'+id.replaceAll('-',''),clock(),clock());
   if(ready)await job('payout',id);
  }
 }
 async function requestRefund({reference,requestKey,amountKobo,reason}){
  if(!enabled())fail('Refund processing requires the enabled worker and matching payment environment.',503);
  if(typeof requestKey!=='string'||!/^[-A-Za-z0-9_]{8,100}$/.test(requestKey)||typeof reason!=='string'||!reason.trim()||reason.length>200||!Number.isSafeInteger(amountKobo)||amountKobo<=0)fail('Supply an idempotency key, reason and positive integer kobo amount.',400);
  return write(async()=>{
   const previous=await db.prepare('SELECT * FROM payment_refunds WHERE request_key=?').get(requestKey);
   if(previous){if(previous.payment_reference!==reference||previous.amount_kobo!==amountKobo||previous.reason!==reason.trim())fail('Refund key was reused with different details.');return previous;}
   const p=await db.prepare('SELECT * FROM payments WHERE reference=?').get(reference);
   if(!p||p.status!=='paid'||p.mode!==providers.mode)fail('A verified payment in the active environment is required.');
   const s=await getShipment(p.shipment_id);
   if(!s||s.testRemoval||!['Created','Cancelled'].includes(s.status)||Object.keys(s.actors||{}).length||s.custodian!=='vendor')fail('This refund requires an unassigned shipment still with the sender. In-transit or delivered refunds require manual review.');
   if((await db.prepare('SELECT id FROM payment_payouts WHERE shipment_id=?').get(s.id)))fail('A shipment with payout records requires manual refund review.');
   const refunds=await db.prepare("SELECT amount_kobo FROM payment_refunds WHERE payment_reference=? AND status<>'failed'").all(reference);
   if(refunds.reduce((n,r)=>n+r.amount_kobo,0)+amountKobo>p.amount)fail('Refund exceeds the unreserved payment amount.');
   const id=randomUUID();
   await db.prepare("INSERT INTO payment_refunds(id,payment_reference,shipment_id,amount_kobo,request_key,reason,mode,status,created,updated) VALUES(?,?,?,?,?,?,?,'ready',?,?)").run(id,reference,s.id,amountKobo,requestKey,reason.trim(),p.mode,clock(),clock());
   await putShipment({...s,status:'Cancelled',events:[...s.events,{id:randomUUID(),status:'Cancelled',actorName:'SendRack admin',note:'Delivery cancelled; refund requested, not yet confirmed.',at:new Date(clock()).toISOString()}]});
   await job('refund',id);return db.prepare('SELECT * FROM payment_refunds WHERE id=?').get(id);
  });
 }
 async function receipt(raw,event){
  const hash=createHash('sha256').update(raw).digest('hex');
  await db.prepare('INSERT OR IGNORE INTO payment_webhook_receipts(event_key,event_type,payload_hash,created) VALUES(?,?,?,?)').run(hash,String(event.event||'unknown').slice(0,80),hash,clock());
  // Receipts are audit evidence, not permission to skip reconciliation after an earlier failure.
  if(String(event.event||'').startsWith('transfer.')){const p=await db.prepare('SELECT id FROM payment_payouts WHERE reference=?').get(event.data?.reference||'');if(p){if(event.event==='transfer.reversed')await db.prepare("UPDATE payment_payouts SET status='processing' WHERE id=? AND status='paid'").run(p.id);await wake('payout',p.id);return true;}}
  if(String(event.event||'').startsWith('refund.')&&event.data?.id){const r=await db.prepare('SELECT id FROM payment_refunds WHERE provider_id=?').get(String(event.data.id));if(r)await wake('refund',r.id);}
 }
 async function wake(kind,id){await job(kind,id);const key=createHash('sha256').update(kind+':'+id).digest('hex');await db.prepare("UPDATE payment_jobs SET status='pending',due=? WHERE id=? AND status IN ('done','review')").run(clock(),key);}
 async function sweep(){
  if(!enabled())return;
  await write(async()=>{
   // SQL outbox survives Redis restarts and API crashes after checkout initialization.
   for(const p of await db.prepare("SELECT p.reference FROM payments p WHERE p.status='pending' AND p.mode=? AND NOT EXISTS (SELECT 1 FROM payment_jobs j WHERE j.kind='payment' AND j.entity_id=p.reference) ORDER BY p.created LIMIT 100").all(providers.mode))await job('payment',p.reference,5000);
   for(const p of await db.prepare("SELECT p.id FROM payment_payouts p WHERE p.status IN ('ready','submitting','processing') AND p.mode=? AND NOT EXISTS (SELECT 1 FROM payment_jobs j WHERE j.kind='payout' AND j.entity_id=p.id) ORDER BY p.created LIMIT 100").all(providers.mode))await job('payout',p.id);
   for(const r of await db.prepare("SELECT r.id FROM payment_refunds r WHERE r.status IN ('ready','submitting','processing') AND r.mode=? AND NOT EXISTS (SELECT 1 FROM payment_jobs j WHERE j.kind='refund' AND j.entity_id=r.id) ORDER BY r.created LIMIT 100").all(providers.mode))await job('refund',r.id);
  });
 }
 async function processPayment(ref){
  const p=await read(()=>db.prepare('SELECT * FROM payments WHERE reference=?').get(ref));if(!p||p.status!=='pending')return;
  const v=await providers.verify(ref);
  if(v?.reference!==ref||v.domain!==p.mode||v.amount!==p.amount||v.currency!=='NGN')fail('Payment evidence mismatch.');
  if(v.status==='success'){await db.withRequest('POST',()=>verifyFunding(ref,v));return;}
  if(['failed','abandoned'].includes(v.status)){
   await write(async()=>{await db.prepare("UPDATE payments SET status=? WHERE reference=? AND status='pending'").run(v.status,ref);const s=await getShipment(p.shipment_id);if(s?.payment?.reference===ref&&s.payment.status!=='paid')await putShipment({...s,payment:{...s.payment,status:v.status}});});return;
  }
  if(clock()-p.created>24*3600000)fail('Payment remains uncertain after checkout timeout.');
  throw new ProviderError('Payment is pending.',503);
 }
 const recipient=v=>typeof v.recipient==='string'?v.recipient:v.recipient?.recipient_code;
 async function processPayout(id){
  let p=await read(()=>db.prepare('SELECT * FROM payment_payouts WHERE id=?').get(id));
  if(!p||['paid','failed','review','blocked'].includes(p.status))return;
  let send=false;
  await write(async()=>{
   p=await db.prepare('SELECT * FROM payment_payouts WHERE id=?').get(id);
   if(p.mode!==providers.mode||!paymentModeAllowed(providers,env))fail('Payout environment mismatch.');
   const s=await getShipment(p.shipment_id),r=await db.prepare('SELECT identity_status,suspended,recipient_code FROM rider_profiles WHERE id=?').get(p.beneficiary_id);
   if(s?.status!=='Delivered'||s.payment?.status!=='paid'||s.payment.reference!==p.payment_reference||r?.identity_status!=='approved'||r.suspended||r.recipient_code!==p.recipient_code)fail('Payout eligibility changed.');
   if(await db.prepare('SELECT id FROM payment_refunds WHERE payment_reference=?').get(p.payment_reference))fail('Refund and payout conflict.');
   if(p.status==='ready'){
    const claimed=await db.prepare("UPDATE payment_payouts SET status='submitting',updated=? WHERE id=? AND status='ready'").run(clock(),id);send=claimed.changes===1;
   }
  });
  // Persist submitting BEFORE network I/O. Following a crash/timeout, verify the SAME reference; never blindly send again.
  const v=send?await providers.transfer({source:'balance',amount:p.amount_kobo,recipient:p.recipient_code,reference:p.reference,reason:'SendRack confirmed delivery'}):await providers.verifyTransfer(p.reference);
  if(!v||v.reference!==p.reference||v.amount!==p.amount_kobo||recipient(v)!==p.recipient_code||v.currency!=='NGN')fail('Transfer evidence mismatch.');
  const status=v.status==='success'?'paid':['failed','reversed'].includes(v.status)?'failed':['pending','processing','received'].includes(v.status)?'processing':'review';
  await write(async()=>{
   await db.prepare('UPDATE payment_payouts SET status=?,provider_code=?,updated=? WHERE id=?').run(status,v.transfer_code||null,clock(),id);
   await db.prepare('UPDATE earnings SET status=?,transfer_ref=? WHERE id=?').run(status==='paid'?'paid':status==='failed'||status==='review'?'review':'processing',p.reference,p.earning_id);
  });
  if(status==='processing')throw new ProviderError('Transfer pending.',503);
 }
 async function processRefund(id){
  let r=await read(()=>db.prepare('SELECT * FROM payment_refunds WHERE id=?').get(id));
  if(!r||['refunded','failed','review'].includes(r.status))return;
  if(r.mode!==providers.mode||!paymentModeAllowed(providers,env))fail('Refund environment mismatch.');
  if(r.status==='submitting'&&!r.provider_id){await write(()=>db.prepare("UPDATE payment_refunds SET status='review',updated=? WHERE id=?").run(clock(),id));return;}
  let v;
  if(r.status==='ready'){
   const canSend=await write(async()=>{
    const p=await db.prepare('SELECT status,mode FROM payments WHERE reference=?').get(r.payment_reference),s=await getShipment(r.shipment_id);
    if(p?.status!=='paid'||p.mode!==r.mode||s?.status!=='Cancelled'||Object.keys(s.actors||{}).length)fail('Refund eligibility changed.');
    return (await db.prepare("UPDATE payment_refunds SET status='submitting',updated=? WHERE id=? AND status='ready'").run(clock(),id)).changes===1;
   });
   if(!canSend)throw new ProviderError('Refund is being processed.',503);
   v=await providers.refund({transaction:r.payment_reference,amount:r.amount_kobo,merchant_note:r.reason});
  }else v=await providers.verifyRefund(r.provider_id);
  const transaction=typeof v?.transaction==='object'?v.transaction.reference:v?.transaction;
  if(!v?.id||v.amount!==r.amount_kobo||v.currency!=='NGN'||transaction!==r.payment_reference||r.provider_id&&String(v.id)!==r.provider_id)fail('Refund evidence mismatch.');
  const status=v.status==='processed'?'refunded':v.status==='failed'?'failed':['pending','processing'].includes(v.status)?'processing':'review';
  await write(()=>db.prepare('UPDATE payment_refunds SET status=?,provider_id=?,updated=? WHERE id=?').run(status,String(v.id),clock(),id));
  if(status==='processing')throw new ProviderError('Refund pending.',503);
 }
 async function runOnce(){
  if(!enabled())return false;
  const item=await write(async()=>{
   const j=await db.prepare("SELECT * FROM payment_jobs WHERE (status='pending' AND due<=?) OR (status='running' AND lease_until<=?) ORDER BY due,id LIMIT 1").get(clock(),clock());if(!j)return null;
   await db.prepare("UPDATE payment_jobs SET status='running',lease_until=?,attempts=attempts+1 WHERE id=?").run(clock()+60000,j.id);return {...j,attempts:j.attempts+1};
  });if(!item)return false;
  try{
   if(item.kind==='payment')await processPayment(item.entity_id);else if(item.kind==='payout')await processPayout(item.entity_id);else if(item.kind==='refund')await processRefund(item.entity_id);else fail('Unknown job.');
   await write(()=>db.prepare("UPDATE payment_jobs SET status='done',lease_until=0,last_code=NULL WHERE id=?").run(item.id));
  }catch(error){
   const review=error.status===409||item.attempts>=12;
   await write(async()=>{
    await db.prepare('UPDATE payment_jobs SET status=?,due=?,lease_until=0,last_code=? WHERE id=?').run(review?'review':'pending',clock()+Math.min(3600000,1000*2**Math.min(item.attempts,12)),review?'review_required':'provider_pending',item.id);
    if(review&&['payout','refund'].includes(item.kind)){
     await db.prepare('UPDATE '+(item.kind==='payout'?'payment_payouts':'payment_refunds')+" SET status='review',updated=? WHERE id=? AND status NOT IN ('paid','refunded','failed')").run(clock(),item.entity_id);
     if(item.kind==='payout')await db.prepare("UPDATE earnings SET status='review' WHERE id=(SELECT earning_id FROM payment_payouts WHERE id=? AND status='review')").run(item.entity_id);
    }
   });
  }
  return true;
 }
 return {stagePayouts,requestRefund,receipt,sweep,runOnce,enabled};
}
