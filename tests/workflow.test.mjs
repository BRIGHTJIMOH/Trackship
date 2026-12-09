import {testDatabase} from './database-fixture.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {randomBytes,createHmac} from 'node:crypto';
import {createApp} from '../server/server.mjs';
import {newTransport,validateTransport,feeKobo,parseCsv,CSV_COLUMNS,flowPublic} from '../web/lifecycle.mjs';
const fields={sender:'Bright Stores',recipient:'Ada Obi',phone:'08011112222',origin:'Abuja',originState:'FCT Abuja',destination:'Lagos',destinationState:'Lagos',address:'10 Test Street',description:'Clothing',deliveryType:'interstate',deliveryFee:'10000',pickupFee:'2000',carrierFee:'6000',lastMileFee:'2000',rider:'Chika',riderPhone:'08098765432',riderToken:undefined,notes:''};
function provider(){const texts=[],charges=new Map(),transfers=[];return {paymentReady:true,smsReady:true,identityReady:true,mode:'test',webhookKey:'test-webhook-only',texts,charges,transfers,
 async sms(phone,message){texts.push({phone,message});},async initialize(p){charges.set(p.reference,{...p,status:'success',domain:this.mode,id:1});return {authorization_url:'https://checkout.paystack.com/test-fixture'};},async verify(ref){return {...charges.get(ref),reference:ref};},async transfer(p){transfers.push(p);return {...p,status:'success'};},async resolveAccount(number){return {account_number:number,account_name:'Test Rider'};},async recipient(){return {recipient_code:'RCP_TEST'};},async verifyTransfer(ref){const p=transfers.find(p=>p.reference===ref);return {...p,status:'success'};}};}
async function fixture(p=provider(),env={}){const database=await testDatabase();const dir=mkdtempSync(path.join(tmpdir(),'trackship-v3-'));const server=await createApp({dataDir:dir,providers:p,env:{...database.env,TRACKSHIP_PUBLIC_URL:'https://pilot.trackship.test',TRACKSHIP_IDENTITY_KEY:randomBytes(32).toString('hex'),TRACKSHIP_ADMIN_TOKEN:'operator-test-only',...env}});await new Promise(r=>server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${server.address().port}`;const call=(url,body,token,method)=>fetch(base+url,{method:method||(body===undefined?'GET':'POST'),headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:body===undefined?undefined:JSON.stringify(body)});return {dir,server,base,call,p,async close(){await new Promise(r=>server.close(r));await server.databaseClosed;await database.cleanup();rmSync(dir,{recursive:true,force:true});}};}
async function rider(f,phone,name){let r=await f.call('/api/auth/request-otp',{phone});assert.equal(r.status,200);const challenge=await r.json();const code=f.p.texts.at(-1).message.match(/\b\d{6}\b/)[0];r=await f.call('/api/auth/verify-otp',{challengeId:challenge.challengeId,code});assert.equal(r.status,200);const account=await r.json();r=await f.call('/api/v3/rider/identity',{fullName:name,nin:'12345678901',licence:'ABC-123456',homeAddress:'10 Test Road, Abuja, FCT',emergencyPhone:'08012345678',consent:true},account.token);assert.equal(r.status,200);return account;}
async function create(f,values=fields){const {token}=await(await f.call('/api/workspaces',{})).json();const local=newTransport(values,'Bright Stores');const response=await f.call('/api/v3/shipments',local,token);assert.equal(response.status,201,await response.clone().text());return {s:await response.json(),token};}
async function fund(f,s,token){let r=await f.call(`/api/v3/shipments/${s.id}/pay`,{email:'vendor@example.com'},token);assert.equal(r.status,200);const initialized=await r.json();r=await f.call(`/api/v3/shipments/${s.id}/verify-payment`,{},token);assert.equal(r.status,200,await r.clone().text());return initialized;}
test('delivery types, fees and CSV imports enforce real route and amount constraints',()=>{assert.equal(validateTransport(fields).length,0);assert.ok(validateTransport({...fields,carrierFee:'5000'}).length);assert.ok(validateTransport({...fields,deliveryType:'intrastate'}).length);assert.throws(()=>feeKobo('0'));assert.throws(()=>feeKobo('1.001'));assert.equal(feeKobo('100.50'),10050);assert.deepEqual(parseCsv('name,description\r\n"Ada, Obi","Two ""fragile"" boxes"\r\n'),[{name:'Ada, Obi',description:'Two "fragile" boxes'}]);assert.throws(()=>parseCsv('a,a\nx,y'));assert.throws(()=>parseCsv('a,b\n"open,x'));});
test('interstate chain, explicit GPS consent, OTP delivery and all-leg earnings are atomic and private',async()=>{const f=await fixture();try{const {s,token}=await create(f);const pickup=await rider(f,'08098765432','Pickup Rider'),carrier=await rider(f,'08077778888','Carrier Handler'),last=await rider(f,'08055556666','Final Rider');
 const action=(leg,who,action,otp)=>f.call(`/api/v3/jobs/${s.jobTokens[leg]}/actions`,{action,otp},who.token);
 assert.equal((await action('pickup',pickup,'accept')).status,409);await fund(f,s,token);
 assert.equal((await action('pickup',pickup,'accept')).status,200);let pub=await(await f.call('/api/track/'+s.publicToken)).json();assert.equal(pub.status,'Rider accepted');assert.equal(pub.custodian,'vendor');assert.equal(pub.events.at(-1).actorName,'Pickup Rider');
 assert.equal((await action('pickup',carrier,'pickup')).status,403);assert.equal((await action('pickup',pickup,'pickup')).status,200);
 const location=(body,who=pickup,leg='pickup')=>f.call(`/api/v3/jobs/${s.jobTokens[leg]}/location`,body,who.token);
 assert.equal((await location({lat:9.0765,lng:7.3986,accuracy:10})).status,403);assert.equal((await location({start:true})).status,200);assert.equal((await location({lat:9.0765,lng:7.3986,accuracy:10})).status,200);
 pub=await(await f.call('/api/track/'+s.publicToken)).json();assert.equal(pub.location.lat,9.0765);assert.equal(pub.locationSharing,true);for(const k of ['phone','address','nin','jobTokens','actors'])assert.equal(pub[k],undefined);
 assert.equal((await location({lat:9.0765,lng:7.3986,accuracy:10,observedAt:Date.now()-31000})).status,400);const observedAt=Date.now();assert.equal((await location({lat:9.0765,lng:7.3986,accuracy:10,observedAt})).status,200);const saved=await(await f.call('/api/shipments/'+s.id,undefined,token)).json();assert.equal(Date.parse(saved.location.observedAt),observedAt);assert(Number.isFinite(Date.parse(saved.location.receivedAt)));
 assert.equal((await location({stop:true})).status,200);pub=await(await f.call('/api/track/'+s.publicToken)).json();assert.equal(pub.location,null);assert.equal((await location({lat:9,lng:7,accuracy:1})).status,403);
 assert.equal((await action('carrier',carrier,'accept-carrier')).status,409);assert.equal((await action('pickup',pickup,'offer-carrier')).status,200);assert.equal((await action('carrier',carrier,'accept-carrier')).status,200);assert.equal((await location({start:true})).status,403);
 assert.equal((await action('carrier',carrier,'depart')).status,200);assert.equal((await action('carrier',carrier,'arrive')).status,200);assert.equal((await action('carrier',carrier,'offer-lastmile')).status,200);assert.equal((await action('lastmile',last,'accept-lastmile')).status,200);assert.equal((await action('lastmile',last,'depart')).status,200);
 let r=await action('lastmile',last,'request-otp');assert.equal(r.status,200);assert.equal(JSON.stringify(await r.json()).includes('otp'),false);const otp=f.p.texts.at(-1).message.match(/\b\d{6}\b/)[0];assert.equal((await action('lastmile',last,'complete','000000')).status,422);assert.equal((await action('lastmile',last,'complete',otp)).status,200);assert.equal((await action('lastmile',last,'complete',otp)).status,200);
 pub=await(await f.call('/api/track/'+s.publicToken)).json();assert.equal(pub.status,'Delivered');assert.equal(pub.custodian,'customer');assert.equal(pub.location,null);
 for(const [person,amount]of [[pickup,200000],[carrier,600000],[last,200000]]){const ledger=await(await f.call('/api/v3/rider/earnings',undefined,person.token)).json();assert.equal(ledger.testKobo,amount);assert.equal(ledger.availableKobo,0);assert.equal(ledger.entries.length,1);}
 const notices=await f.server.database.prepare("SELECT rider_id,phase,body FROM delivery_notifications WHERE shipment_id=? AND phase LIKE 'status:%'").all(s.id);
 assert.equal(notices.length,10,'accepted, collected, both handoffs and delivered notify the participating riders exactly once');
 assert.deepEqual(new Set(notices.map(n=>n.rider_id)),new Set([pickup.profile.id,carrier.profile.id,last.profile.id]));
 for(const state of ['Rider accepted','Picked up','Carrier accepted','Last-mile rider accepted','Delivered'])assert.ok(notices.some(n=>n.body.includes(state)),state);
 assert.equal(f.p.transfers.length,0);
 // Neither a merchant client nor the legacy event API can forge funding or delivery.
 const forged={...s,payment:{status:'paid'},status:'Delivered'};assert.equal((await f.call('/api/shipments/'+s.id,forged,token,'PUT')).status,409);assert.equal((await f.call('/api/rider/'+s.jobTokens.pickup)).status,404);
 // The database does not hold plaintext identity fields.
 const row=await f.server.database.prepare('SELECT identity_cipher FROM rider_profiles WHERE id=?').get(pickup.profile.id);assert.equal(row.identity_cipher.includes('12345678901'),false);assert.equal(row.identity_cipher.includes('10 Test Road'),false);
 assert.equal((await f.call(`/api/admin/riders/${pickup.profile.id}/identity`)).status,403);
 }finally{await f.close();}});
test('intrastate delivery uses one rider, wrong payment amounts are rejected and OTP cannot be bypassed',async()=>{const f=await fixture();try{const values={...fields,deliveryType:'intrastate',destination:'Garki',destinationState:'FCT Abuja',deliveryFee:'2500'};const {s,token}=await create(f,values);const who=await rider(f,'08098765432','Local Rider');const pay=await f.call(`/api/v3/shipments/${s.id}/pay`,{email:'vendor@example.com'},token);const {reference}=await pay.json();f.p.charges.get(reference).amount=1;assert.equal((await f.call(`/api/v3/shipments/${s.id}/verify-payment`,{},token)).status,409);f.p.charges.get(reference).amount=250000;assert.equal((await f.call(`/api/v3/shipments/${s.id}/verify-payment`,{},token)).status,200);const action=(action,otp)=>f.call(`/api/v3/jobs/${s.jobTokens.pickup}/actions`,{action,otp},who.token);for(const a of ['accept','pickup','depart'])assert.equal((await action(a)).status,200);assert.equal((await action('complete','123456')).status,409);assert.equal((await action('request-otp')).status,200);for(let i=0;i<5;i++)assert.equal((await action('complete','000000')).status,422);const correct=f.p.texts.at(-1).message.match(/\b\d{6}\b/)[0];assert.equal((await action('complete',correct)).status,409);assert.equal((await(await f.call('/api/v3/rider/earnings',undefined,who.token)).json()).entries.length,0);}finally{await f.close();}});
test('live earnings release once and provider transfers require reviewed identity and payout activation',async()=>{const p=provider();p.mode='live';const f=await fixture(p,{TRACKSHIP_ENABLE_PAYOUTS:'true'});try{const {s,token}=await create(f,{...fields,deliveryType:'intrastate',destination:'Garki',destinationState:'FCT Abuja',deliveryFee:'2500'});const who=await rider(f,'08098765432','Reviewed Rider');assert.equal((await f.call('/api/v3/rider/payout-account',{bankCode:'058',accountNumber:'0123456789'},who.token)).status,403);assert.equal((await f.call(`/api/admin/riders/${who.profile.id}/identity`,{status:'approved'},'operator-test-only')).status,200);assert.equal((await f.call('/api/v3/rider/payout-account',{bankCode:'058',accountNumber:'0123456789'},who.token)).status,200);await fund(f,s,token);const action=(action,otp)=>f.call(`/api/v3/jobs/${s.jobTokens.pickup}/actions`,{action,otp},who.token);for(const a of ['accept','pickup','depart','request-otp'])assert.equal((await action(a)).status,200);const otp=p.texts.at(-1).message.match(/\b\d{6}\b/)[0];assert.equal((await action('complete',otp)).status,200);assert.equal((await action('complete',otp)).status,200);assert.equal(p.transfers.length,1);assert.equal(p.transfers[0].amount,250000);const ledger=await(await f.call('/api/v3/rider/earnings',undefined,who.token)).json();assert.equal(ledger.paidKobo,250000);assert.equal(ledger.availableKobo,0);}finally{await f.close();}});
test('unconfigured providers fail closed and customer tracking needs no account',async()=>{const p=provider();p.paymentReady=false;p.smsReady=false;p.identityReady=false;const f=await fixture(p);try{const {s,token}=await create(f);assert.equal((await f.call(`/api/v3/shipments/${s.id}/pay`,{email:'vendor@example.com'},token)).status,503);assert.equal((await f.call('/api/auth/request-otp',{phone:'08098765432'})).status,503);assert.equal((await f.call('/api/track/'+s.publicToken)).status,200);assert.equal((await f.call('/t/'+s.publicToken)).status,200);}finally{await f.close();}});
test('stale or stopped GPS is never presented as a live rider position',()=>{const s=newTransport(fields,'Bright');s.custodian='pickup';s.locationConsent={leg:'pickup'};s.location={leg:'pickup',lat:9,lng:7,accuracy:12,at:new Date(Date.now()-121000).toISOString()};assert.equal(flowPublic(s).location,null);s.location.at=new Date().toISOString();assert.equal(flowPublic(s).location.lat,9);s.locationConsent=null;assert.equal(flowPublic(s).location,null);});
test('payment checkout is idempotent, webhook signatures are enforced and snapshots respect ownership',async()=>{const f=await fixture();try{const {s,token}=await create(f);const pay=async()=>await(await f.call(`/api/v3/shipments/${s.id}/pay`,{email:'vendor@example.com'},token)).json();const first=await pay(),second=await pay();assert.equal(first.reference,second.reference);assert.equal(f.p.charges.size,1);const payload=JSON.stringify({event:'charge.success',data:{reference:first.reference,amount:1}});let response=await fetch(f.base+'/api/payments/webhook',{method:'POST',headers:{'Content-Type':'application/json','x-paystack-signature':'not-valid'},body:payload});assert.equal(response.status,401);const signature=createHmac('sha512',f.p.webhookKey).update(payload).digest('hex');for(let i=0;i<2;i++){response=await fetch(f.base+'/api/payments/webhook',{method:'POST',headers:{'Content-Type':'application/json','x-paystack-signature':signature},body:payload});assert.equal(response.status,200);}const owner=await(await f.call('/api/v3/shipments/snapshot',{ids:[s.id]},token)).json();assert.equal(owner.shipments[0].payment.status,'paid');assert.equal(owner.shipments[0].payment.amount,1000000);const stranger=await(await f.call('/api/workspaces',{})).json();const other=await(await f.call('/api/v3/shipments/snapshot',{ids:[s.id]},stranger.token)).json();assert.equal(other.shipments.length,0);const publicView=await(await f.call('/api/track/'+s.publicToken)).json();assert.equal(publicView.payment,undefined);}finally{await f.close();}});
test('rider logout revokes only the current online session and is idempotent',async()=>{const f=await fixture();try{const a=await rider(f,'08098765432','Rider A'),b=await rider(f,'08077778888','Rider B');assert.equal((await f.call('/api/v3/rider/me',undefined,a.token)).status,200);const {s,token}=await create(f,{...fields,deliveryType:'intrastate',destination:'Garki',destinationState:'FCT Abuja',deliveryFee:'2500'});await fund(f,s,token);for(const action of ['accept','pickup'])assert.equal((await f.call(`/api/v3/jobs/${s.jobTokens.pickup}/actions`,{action},a.token)).status,200);assert.equal((await f.call(`/api/v3/jobs/${s.jobTokens.pickup}/location`,{start:true},a.token)).status,200);assert.equal((await f.call(`/api/v3/jobs/${s.jobTokens.pickup}/location`,{lat:9,lng:7,accuracy:12},a.token)).status,200);assert.notEqual((await(await f.call('/api/track/'+s.publicToken)).json()).location,null);assert.equal((await f.call('/api/auth/logout',{},a.token)).status,200);assert.equal((await(await f.call('/api/track/'+s.publicToken)).json()).location,null);assert.equal((await f.call('/api/v3/rider/me',undefined,a.token)).status,401);assert.equal((await f.call('/api/v3/rider/me',undefined,b.token)).status,200);assert.equal((await f.call('/api/auth/logout',{},a.token)).status,200);}finally{await f.close();}});

test('dispatch previews withhold customer details and other riders cannot read assigned jobs or replay completion',async()=>{
 const f=await fixture();try{
  const {s,token}=await create(f,{...fields,deliveryType:'intrastate',destination:'Garki',destinationState:'FCT Abuja',deliveryFee:'2500'});
  const assigned=await rider(f,'08098765432','Assigned Rider'),stranger=await rider(f,'08077778888','Other Rider');
  const read=who=>f.call(`/api/v3/jobs/${s.jobTokens.pickup}`,undefined,who.token);
  const preview=await(await read(stranger)).json();assert.equal(preview.phone,undefined);assert.equal(preview.address,undefined);assert.equal(preview.recipient,undefined);assert.equal(preview.jobLeg,'pickup');
  await fund(f,s,token);const action=(who,action,otp)=>f.call(`/api/v3/jobs/${s.jobTokens.pickup}/actions`,{action,otp},who.token);
  assert.equal((await action(assigned,'accept')).status,200);assert.equal((await read(stranger)).status,403);assert.equal((await(await read(assigned)).json()).address,fields.address);
  for(const checkpoint of ['pickup','depart','request-otp'])assert.equal((await action(assigned,checkpoint)).status,200);
  const code=f.p.texts.at(-1).message.match(/\b\d{6}\b/)[0];assert.equal((await action(assigned,'complete',code)).status,200);assert.equal((await action(stranger,'complete',code)).status,403);assert.equal((await action(assigned,'complete',code)).status,200);
 }finally{await f.close();}
});

test('failed delivery preserves custody and funding while vendor can approve a retry or request return',async()=>{
 const f=await fixture();
 try{
  const localFields={...fields,deliveryType:'intrastate',destination:'Garki',destinationState:'FCT Abuja',deliveryFee:'2500'};
  const {s,token}=await create(f,localFields);
  const handler=await rider(f,'08098765432','Assigned Rider');
  const other=await rider(f,'08077778888','Other Rider');
  const unrelated=await (await f.call('/api/workspaces',{})).json();
  const job='/api/v3/jobs/'+s.jobTokens.pickup+'/actions';
  const action=(action,extra={},who=handler)=>f.call(job,{action,...extra},who.token);
  const resolve=(action,eventId,who=token)=>f.call('/api/v3/shipments/'+s.id+'/delivery-exception',{action,eventId},who);
  await fund(f,s,token);
  let checkpoint;
  for(const name of ['accept','pickup','depart','request-otp']){
   const result=await action(name);
   assert.equal(result.status,200);
   checkpoint=await result.json();
  }
  const report={eventId:checkpoint.events.at(-1).id,reason:'recipient-unavailable',note:'No answer at the gate.'};
  assert.equal((await action('report-failed-attempt',report,other)).status,403);
  const response=await action('report-failed-attempt',report);
  assert.equal(response.status,200);
  const failed=await response.json();
  assert.equal(failed.status,'Delivery attempt failed');
  assert.equal(failed.custodian,'pickup');
  assert.equal(failed.payment.status,'paid');
  assert.equal(failed.events.at(-1).reason,'recipient-unavailable');
  assert.equal(await f.server.database.prepare('SELECT shipment_id FROM delivery_proofs WHERE shipment_id=?').get(s.id),undefined);
  const publicView=await (await f.call('/api/track/'+s.publicToken)).json();
  assert.equal(publicView.status,'Delivery attempt failed');
  assert.equal(publicView.events.at(-1).note,undefined);
  const eventId=failed.events.at(-1).id;
  assert.equal((await resolve('return',eventId,unrelated.token)).status,404);
  const retried=await resolve('retry',eventId);
  assert.equal(retried.status,200);
  const retry=await retried.json();
  assert.equal(retry.status,'Out for delivery');
  assert.equal((await action('report-failed-attempt',report)).status,409);
  assert.equal((await resolve('return',eventId)).status,409);
  const second=await (await action('report-failed-attempt',{...report,eventId:retry.events.at(-1).id})).json();
  const returned=await resolve('return',second.events.at(-1).id);
  assert.equal(returned.status,200);
  const ending=await returned.json();
  assert.equal(ending.status,'Return requested');
  assert.equal(ending.custodian,'pickup');
  assert.equal(ending.events.filter(e=>e.status==='Delivery attempt failed').length,2);
  assert.equal((await action('request-otp')).status,409);
  const earnings=await (await f.call('/api/v3/rider/earnings',undefined,handler.token)).json();
  assert.equal(earnings.entries.length,0);
 }finally{await f.close();}
});

test('Paystack verification rejects mismatched evidence and never trusts a webhook amount',async()=>{
 const f=await fixture();try{
  const {s,token}=await create(f);
  const endpoint=`/api/v3/shipments/${s.id}`;
  const stranger=await(await f.call('/api/workspaces',{})).json();
  assert.equal((await f.call(endpoint+'/pay',{email:'vendor@example.com'},stranger.token)).status,404);
  const checkout=await(await f.call(endpoint+'/pay',{email:'vendor@example.com',amount:1},token)).json();
  const original=f.p.charges.get(checkout.reference);
  assert.equal(original.amount,1000000);
  for(const patch of [{amount:1},{currency:'USD'},{domain:'live'},{reference:'other'},{id:0},{status:'pending'}]){
   f.p.verify=async()=>({...original,...patch});
   assert.equal((await f.call(endpoint+'/verify-payment',{},token)).status,409);
   const snapshot=await(await f.call('/api/v3/shipments/snapshot',{ids:[s.id]},token)).json();
   assert.equal(snapshot.shipments[0].payment.status,'pending');
  }
  f.p.verify=async()=>null;
  assert.equal((await f.call(endpoint+'/verify-payment',{},token)).status,409);
  f.p.verify=async()=>({...original,amount:1});
  const payload=JSON.stringify({event:'charge.success',data:{reference:checkout.reference,amount:original.amount}});
  const signature=createHmac('sha512',f.p.webhookKey).update(payload).digest('hex');
  assert.equal((await fetch(f.base+'/api/payments/webhook',{method:'POST',headers:{'Content-Type':'application/json','x-paystack-signature':signature},body:payload})).status,409);
  f.p.verify=async()=>original;
  assert.equal((await f.call(endpoint+'/verify-payment',{},token)).status,200);
  assert.equal((await f.call(endpoint+'/verify-payment',{},token)).status,200);
 }finally{await f.close();}
});

test('Paystack rejects malformed checkout redirects and normalizes the configured callback URL',async()=>{
 const f=await fixture(provider(),{TRACKSHIP_PUBLIC_URL:'https://pilot.trackship.test/'});try{
  const {s,token}=await create(f);
  let callback;
  for(const url of ['not a URL','http://checkout.paystack.com/pay','https://checkout.paystack.com.evil.test/pay','https://user:password@checkout.paystack.com/pay','https://checkout.paystack.com:444/pay']){
   f.p.initialize=async p=>{callback=p.callback_url;return {authorization_url:url};};
   assert.equal((await f.call(`/api/v3/shipments/${s.id}/pay`,{email:'vendor@example.com'},token)).status,502);
  }
  assert.equal(callback,'https://pilot.trackship.test/payment-return');
  f.p.initialize=async()=>({authorization_url:'https://checkout.paystack.com/safe'});
  assert.equal((await f.call(`/api/v3/shipments/${s.id}/pay`,{email:'vendor@example.com'},token)).status,200);
 }finally{await f.close();}
});
