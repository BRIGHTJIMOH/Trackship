import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {openDatabase} from '../server/database.mjs';
import {testDatabase} from './database-fixture.mjs';
import {migrateBidding} from '../server/bidding/schema.mjs';
import {createBiddingService} from '../server/bidding/service.mjs';
async function fixture(){
 const dir=mkdtempSync(path.join(tmpdir(),'sendrack-bidding-')),database=await testDatabase(),db=await openDatabase({dataDir:dir,env:database.env});let now=1000000;
 await db.withRequest('POST',async()=>{
  await db.exec('CREATE TABLE shipments(id TEXT PRIMARY KEY,owner TEXT,payload TEXT);CREATE TABLE rider_profiles(id TEXT PRIMARY KEY,suspended INTEGER,identity_status TEXT)');
  await db.prepare('INSERT INTO shipments VALUES(?,?,?)').run('shipment-1','sender-1',JSON.stringify({workflowVersion:3,status:'Created',custodian:'vendor',actors:{},payment:{status:'unpaid'}}));
  for(const id of ['carrier-1','carrier-2'])await db.prepare("INSERT INTO rider_profiles VALUES(?,0,'approved')").run(id);
  await migrateBidding(db);await migrateBidding(db);
 });
 const service=createBiddingService(db,{commissionBps:1000,clock:()=>now});
 await service.open({shipmentId:'shipment-1',senderId:'sender-1',recommendedKobo:1000000,expiresAt:now+60000});
 const offer=async(carrierId='carrier-1',amountKobo=1000000)=>service.offer({shipmentId:'shipment-1',carrierId,amountKobo,expiresAt:now+30000});
 const accept=(o,extra={})=>service.accept({shipmentId:'shipment-1',senderId:'sender-1',offerId:o.id,allocations:[{leg:'carrier',beneficiaryId:o.carrier_id,amountKobo:o.amount_kobo-Math.floor(o.amount_kobo/10)}],...extra});
 return {db,service,offer,accept,advance:()=>{now+=60001;},async close(){await db.close();await database.cleanup();rmSync(dir,{recursive:true,force:true});}};
}
test('bidding locks price, freezes commission, conserves allocations and returns the same agreement on retry',async()=>{
 const f=await fixture();try{
  const a=await f.offer(),b=await f.offer('carrier-2',1200000);
  assert.equal((await f.offer()).id,a.id);
  const accepted=await f.accept(a);assert.equal(accepted.total_kobo,1000000);assert.equal(accepted.commission_kobo,100000);assert.equal(accepted.allocations[0].amount_kobo,900000);
  assert.equal((await f.accept(a)).id,accepted.id);
  await assert.rejects(f.accept(b),{status:409});await assert.rejects(f.offer('carrier-2',1300000),{status:409});
  const otherConfig=createBiddingService(f.db,{commissionBps:2500});
  assert.equal((await otherConfig.accept({shipmentId:'shipment-1',senderId:'sender-1',offerId:a.id})).commission_kobo,100000);
 }finally{await f.close();}
});
test('bidding rejects unauthorized acceptance, invalid kobo and invalid allocations without partial agreement writes',async()=>{
 const f=await fixture();try{
  await assert.rejects(f.offer('carrier-1',0),{status:400});await assert.rejects(f.offer('carrier-1',1.5),{status:400});
  const a=await f.offer();
  await assert.rejects(f.accept(a,{senderId:'other'}),{status:404});
  await assert.rejects(f.accept(a,{allocations:[{leg:'carrier',beneficiaryId:'carrier-1',amountKobo:1}]}),{status:400});
  assert.equal((await f.db.prepare('SELECT COUNT(*) AS n FROM shipment_agreements').get()).n,0);
  await assert.rejects(f.accept(a,{allocations:[{leg:'carrier',beneficiaryId:'carrier-2',amountKobo:900000}]}),{status:400});
  assert.equal((await f.accept(a)).currency,'NGN');
 }finally{await f.close();}
});
test('simultaneous acceptance attempts yield exactly one winning agreement',async()=>{
 const f=await fixture();try{
  const a=await f.offer(),b=await f.offer('carrier-2');const results=await Promise.allSettled([f.accept(a),f.accept(b)]);
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(results.find(r=>r.status==='rejected').reason.status,409);
  assert.equal((await f.db.prepare('SELECT COUNT(*) AS n FROM shipment_agreements').get()).n,1);
 }finally{await f.close();}
});
test('expired or suspended offers cannot lock an agreement',async()=>{
 const f=await fixture();try{const a=await f.offer();f.advance();await assert.rejects(f.accept(a),{status:409});}finally{await f.close();}
 const g=await fixture();try{const a=await g.offer();await g.db.prepare('UPDATE rider_profiles SET suspended=1 WHERE id=?').run(a.carrier_id);await assert.rejects(g.accept(a),{status:403});}finally{await g.close();}
});
test('paid or assigned shipments cannot be opened for bidding',async()=>{
 const f=await fixture();try{
  await f.db.prepare('UPDATE shipments SET payload=? WHERE id=?').run(JSON.stringify({workflowVersion:3,status:'Created',custodian:'vendor',payment:{status:'paid'}}),'shipment-1');
  await assert.rejects(f.service.open({shipmentId:'shipment-1',senderId:'sender-1',recommendedKobo:1000000,expiresAt:1030000}),{status:409});
 }finally{await f.close();}
});
