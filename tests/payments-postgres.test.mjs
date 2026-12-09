import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {openDatabase} from '../server/database.mjs';
import {testDatabase} from './database-fixture.mjs';
import {migrateBidding} from '../server/bidding/schema.mjs';
import {createBiddingService} from '../server/bidding/service.mjs';
import {paymentOperations} from '../server/payments/service.mjs';
const skip=!process.env.SENDRACK_TEST_POSTGRES_URL;
async function fixture(){
 const database=await testDatabase(),a=await openDatabase({env:database.env}),b=await openDatabase({env:database.env}),id=randomUUID();let transfers=0;
 await a.withRequest('POST',async()=>{
  await a.exec(`CREATE TABLE shipments(id TEXT PRIMARY KEY,owner TEXT,payload TEXT);
   CREATE TABLE rider_profiles(id TEXT PRIMARY KEY,suspended INTEGER,identity_status TEXT,recipient_code TEXT);
   CREATE TABLE payments(reference TEXT PRIMARY KEY,shipment_id TEXT,amount INTEGER,mode TEXT,status TEXT,provider_id TEXT,created INTEGER,agreement_id TEXT);
   CREATE TABLE earnings(id TEXT PRIMARY KEY,shipment_id TEXT,leg TEXT,rider_id TEXT,amount INTEGER,mode TEXT,status TEXT,transfer_ref TEXT);`);
  await migrateBidding(a);
  await a.prepare('INSERT INTO shipments VALUES(?,?,?)').run(id,'sender',JSON.stringify({id,workflowVersion:3,status:'Created',custodian:'vendor',events:[],actors:{},fees:{pickup:90000},payment:{status:'unpaid',amount:100000}}));
  for(const r of ['r1','r2'])await a.prepare("INSERT INTO rider_profiles VALUES(?,0,'approved',?)").run(r,'RCP_'+r);
 });
 const get=db=>async shipmentId=>JSON.parse((await db.prepare('SELECT payload FROM shipments WHERE id=?').get(shipmentId)).payload),put=db=>s=>db.prepare('UPDATE shipments SET payload=? WHERE id=?').run(JSON.stringify(s),s.id);
 const providers={mode:'test',paymentReady:true,async transfer(p){transfers++;await new Promise(resolve=>setTimeout(resolve,100));return {...p,currency:'NGN',status:'success',transfer_code:'TRF_test'};},async verifyTransfer(ref){return {reference:ref,amount:90000,currency:'NGN',recipient:'RCP_r1',status:'success'};}};
 const finance=[];for(const db of [a,b])finance.push(await db.withRequest('POST',()=>paymentOperations(db,{providers,env:{SENDRACK_PAYMENT_JOBS_ENABLED:'true'},getShipment:get(db),putShipment:put(db),verifyFunding:async()=>{}})));
 const bids=[a,b].map(db=>createBiddingService(db));
 const expiry=Date.now()+60000;await bids[0].open({shipmentId:id,senderId:'sender',recommendedKobo:100000,expiresAt:expiry});
 const offers=[];for(const carrierId of ['r1','r2'])offers.push(await bids[0].offer({shipmentId:id,carrierId,amountKobo:100000,expiresAt:expiry}));
 const accept=(index,which=index)=>bids[index].accept({shipmentId:id,senderId:'sender',offerId:offers[which].id,allocations:[{leg:'pickup',beneficiaryId:offers[which].carrier_id,amountKobo:90000}]});
 async function paid(){const s=await a.withRequest('GET',()=>get(a)(id));await a.withRequest('POST',async()=>{await a.prepare("INSERT INTO payments(reference,shipment_id,amount,mode,status,provider_id,created) VALUES('REF',?,100000,'test','paid','123',?)").run(id,Date.now());await put(a)({...s,payment:{...s.payment,status:'paid',mode:'test',reference:'REF'}});});}
 return {a,b,id,finance,accept,paid,get:get(a),put:put(a),transfers:()=>transfers,async close(){await a.close();await b.close();await database.cleanup();}};
}
test('PostgreSQL two independent instances cannot accept different offers for one shipment',{skip},async()=>{
 const f=await fixture();try{
  const results=await Promise.allSettled([f.accept(0),f.accept(1)]);assert.equal(results.filter(r=>r.status==='fulfilled').length,1,JSON.stringify(results.map(r=>({status:r.status,error:r.reason?.message}))));assert.equal(results.find(r=>r.status==='rejected').reason.status,409);
  assert.equal((await f.a.prepare('SELECT COUNT(*) AS n FROM shipment_agreements').get()).n,1);
 }finally{await f.close();}
});
test('PostgreSQL refund reservations cannot exceed payment across independent instances',{skip},async()=>{
 const f=await fixture();try{
  await f.paid();const results=await Promise.allSettled(f.finance.map((finance,i)=>finance.requestRefund({reference:'REF',requestKey:'cross-refund-'+i,amountKobo:60000,reason:'Cancel'})));
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1,JSON.stringify(results.map(r=>({status:r.status,error:r.reason?.message}))));assert.equal(results.find(r=>r.status==='rejected').reason.status,409);
  assert.equal(Number((await f.a.prepare('SELECT SUM(amount_kobo) AS amount FROM payment_refunds').get()).amount),60000);
 }finally{await f.close();}
});
test('PostgreSQL two workers claim one payout once and transfer once',{skip},async()=>{
 const f=await fixture();try{
  const agreement=await f.accept(0);await f.paid();
  await f.a.withRequest('POST',async()=>{await f.a.exec('BEGIN IMMEDIATE');try{
   await f.a.prepare('UPDATE payments SET agreement_id=? WHERE reference=?').run(agreement.id,'REF');
   const s={...await f.get(f.id),status:'Delivered',custodian:'customer',actors:{pickup:{id:'r1'}}};await f.put(s);
   await f.a.prepare("INSERT INTO earnings VALUES(?,?,'pickup','r1',90000,'test','test',NULL)").run(randomUUID(),f.id);
   await f.finance[0].stagePayouts(s);await f.a.exec('COMMIT');
  }catch(e){await f.a.exec('ROLLBACK');throw e;}});
  await Promise.all(f.finance.map(finance=>finance.runOnce()));assert.equal(f.transfers(),1);assert.equal((await f.a.prepare('SELECT status FROM payment_payouts').get()).status,'paid');
 }finally{await f.close();}
});
