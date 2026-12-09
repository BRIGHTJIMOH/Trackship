import {test} from 'node:test';
import assert from 'node:assert/strict';
import {adminFixture,vendorProfile,riderProfile} from './admin-fixture.mjs';
import {configuredRoute,selectRoute} from './rider-route-fixture.mjs';
import {newTransport} from '../web/lifecycle.mjs';
async function fixture(enabled=true,interstate=false){
 const f=await adminFixture({envOverrides:{SENDRACK_BIDDING_ENABLED:String(enabled),SENDRACK_COMMISSION_BPS:'1000'}});
 const v=await f.account('vendor',vendorProfile),r=await f.account('rider',riderProfile),other=await f.account('rider',{...riderProfile,phone:'08077778888',fullName:'Other rider'});
 for(const a of [r,other])await f.server.database.prepare("UPDATE rider_profiles SET identity_status='approved',identity_format=4 WHERE id=?").run(a.profile.id);
 const fields={sender:'Ada Store',recipient:'Customer',phone:'08011112222',description:'Parcel',origin:'Zaria',originState:'Kaduna',destination:'Zaria',destinationState:'Kaduna',address:'Delivery address',deliveryType:'intrastate',deliveryFee:'1000'};
 if(interstate)Object.assign(fields,{destination:'Abuja',destinationState:'FCT Abuja',deliveryType:'interstate',deliveryFee:'10000',pickupFee:'2000',carrierFee:'6000',lastMileFee:'2000'});
 const routeId=await configuredRoute(f,fields,[r,other]);
 const local={...newTransport(fields,'Ada Store'),routeId};
 const response=await f.api('/api/v3/shipments',local,{token:v.token});assert.equal(response.status,201,await response.clone().text());
 const s=await response.json(),base='/api/v3/shipments/'+s.id,expiry=Date.now()+60000;
 const call=(url,body,who=v)=>f.api(url,body,{token:who.token});
 return {f,v,r,other,s,base,call,expiry};
}
test('authenticated bidding locks the price used by Paystack and rejects checkout/dispatch bypass',async()=>{
 const x=await fixture();const {f,v,r,other,s,base,call,expiry}=x;
 try{
  assert.equal((await call(base+'/bidding',{recommendedKobo:100000,expiresAt:expiry})).status,201);
  assert.equal((await call(base+'/pay',{email:'payer@example.com',amount:1})).status,409);
  assert.equal((await call('/api/v4/rider/offers/'+s.id+'/accept',{},r)).status,409);
  const offerResponse=await call(base+'/offers',{amountKobo:120000,expiresAt:expiry-1000,carrierId:other.profile.id},r);
  assert.equal(offerResponse.status,201,await offerResponse.clone().text());const offer=await offerResponse.json();assert.equal(offer.carrier_id,r.profile.id);
  assert.equal((await call(base+'/offers/'+offer.id+'/accept',{},other)).status,401);
  const accepted=await call(base+'/offers/'+offer.id+'/accept',{allocations:[{beneficiaryId:other.profile.id,amountKobo:1}]});
  assert.equal(accepted.status,200,await accepted.clone().text());const {agreement}=await accepted.json();
  assert.equal(agreement.total_kobo,120000);assert.equal(agreement.commission_kobo,12000);assert.equal(agreement.allocations[0].beneficiary_id,r.profile.id);
  assert.equal((await call(base+'/offers/'+offer.id+'/accept',{})).status,200);
  const checkout=await call(base+'/pay',{email:'payer@example.com',amount:1});assert.equal(checkout.status,200,await checkout.clone().text());
  const payment=await checkout.json(),charge=f.providers;
  let verifiedAmount;const originalVerify=charge.verify;charge.verify=async ref=>{const result=await originalVerify(ref);verifiedAmount=result.amount;return result;};
  assert.equal((await call(base+'/verify-payment',{})).status,200);assert.equal(verifiedAmount,120000);
  const record=await f.server.database.prepare('SELECT * FROM payments WHERE reference=?').get(payment.reference);
  assert.equal(record.agreement_id,agreement.id);assert.equal(record.amount,120000);assert.equal(record.currency,'NGN');assert.ok(record.verified_at);
  assert.equal((await call('/api/v4/rider/offers/'+s.id+'/accept',{},other)).status,409);
  assert.equal((await call('/api/v3/jobs/'+s.jobTokens.pickup+'/actions',{action:'accept'},other)).status,409);
  assert.equal((await call('/api/v3/jobs/'+s.jobTokens.pickup+'/actions',{action:'accept'},r)).status,200);
 }finally{await f.close();}
});
test('bidding is default-off and offers stay private between carriers',async()=>{
 const x=await fixture(false);try{assert.equal((await x.call(x.base+'/bidding',{recommendedKobo:100000,expiresAt:x.expiry})).status,403);}finally{await x.f.close();}
 const y=await fixture();try{
  assert.equal((await y.call(y.base+'/bidding',{recommendedKobo:100000,expiresAt:y.expiry})).status,201);
  assert.equal((await y.call(y.base+'/offers',{amountKobo:110000,expiresAt:y.expiry-1000},y.r)).status,201);
  assert.equal((await(await y.call(y.base+'/offers',undefined,y.other)).json()).offers.length,0);
  assert.equal((await(await y.call(y.base+'/offers',undefined)).json()).offers.length,1);
  // Removing route availability before selection must invalidate the offer.
  await selectRoute(y.f,y.r,y.s.routeId,'forward',false);
  const offers=await(await y.call(y.base+'/offers',undefined)).json();
  assert.equal((await y.call(y.base+'/offers/'+offers.offers[0].id+'/accept',{})).status,403);
 }finally{await y.f.close();}
});

test('interstate checkout preserves every custody leg and allocates rounding exactly once',async()=>{
 const x=await fixture(true,true);try{
  const {f,base,call,r,expiry}=x;
  assert.equal((await call(base+'/bidding',{recommendedKobo:1000000,expiresAt:expiry})).status,201);
  const offered=await call(base+'/offers',{amountKobo:120001,expiresAt:expiry-1000},r);
  assert.equal(offered.status,201,await offered.clone().text());const o=await offered.json();
  const response=await call(base+'/offers/'+o.id+'/accept',{});assert.equal(response.status,200,await response.clone().text());
  const {agreement}=await response.json();assert.equal(agreement.allocations.length,3);
  assert.equal(agreement.allocations.reduce((sum,a)=>sum+a.amount_kobo,0)+agreement.commission_kobo,120001);
  const saved=JSON.parse((await f.server.database.prepare('SELECT payload FROM shipments WHERE id=?').get(x.s.id)).payload);
  assert.deepEqual(saved.fees,{carrier:64800,lastmile:21601,pickup:21600});
  assert.equal((await call(base+'/pay',{email:'payer@example.com'})).status,200);
 }finally{await x.f.close();}
});
