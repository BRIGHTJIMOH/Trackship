import {randomUUID} from 'node:crypto';
import {ProviderError} from '../providers.mjs';
const fail=(message,status=400)=>{throw new ProviderError(message,status);};
const money=value=>{if(!Number.isSafeInteger(value)||value<1||value>100000000)fail('Amount must be integer kobo between 1 and 100000000.');return value;};
const identity=value=>{if(typeof value!=='string'||!value||value.length>160)fail('Authenticated identity is required.',401);return value;};

// Authentication adapters must derive senderId/carrierId from sessions, never request JSON.
// Instantiate only in trusted server code; http.mjs supplies eligibility and checkout hooks.
export function createBiddingService(db,{commissionBps=1000,clock=Date.now,onAccepted=async()=>{},eligible=async()=>true}={}) {
 if(!Number.isSafeInteger(commissionBps)||commissionBps<0||commissionBps>=10000)throw new Error('Commission must be an integer from 0 to 9999 basis points.');
 async function write(fn){return db.withRequest('POST',async()=>{
  await db.exec('BEGIN IMMEDIATE');
  try{const value=await fn();await db.exec('COMMIT');return value;}
  catch(error){await db.exec('ROLLBACK');throw error;}
 });}
 async function shipment(id,senderId){
  const row=await db.prepare('SELECT owner,payload FROM shipments WHERE id=?'+(db.kind==='postgres'?' FOR UPDATE':'')).get(id);
  if(!row||senderId&&row.owner!==senderId)fail('Shipment not found.',404);
  const s=JSON.parse(row.payload);
  if(s.testRemoval||s.workflowVersion!==3||s.status!=='Created'||s.custodian!=='vendor'||Object.keys(s.actors||{}).length||s.payment?.reference||['paid','held'].includes(s.payment?.status))fail('Only an unassigned, unpaid new shipment can use bidding.',409);
  return row;
 }
 async function carrier(id){
  const r=await db.prepare('SELECT id,suspended,identity_status FROM rider_profiles WHERE id=?').get(id);
  if(!r||r.suspended||r.identity_status!=='approved')fail('An approved, active carrier account is required.',403);
 }
 async function agreement(shipmentId){
  const a=await db.prepare('SELECT * FROM shipment_agreements WHERE shipment_id=?').get(shipmentId);
  return a?{...a,allocations:await db.prepare('SELECT leg,beneficiary_id,amount_kobo FROM agreement_allocations WHERE agreement_id=? ORDER BY leg').all(a.id)}:null;
 }
 return {
  async open({shipmentId,senderId,recommendedKobo,expiresAt}){
   identity(senderId);money(recommendedKobo);
   if(!Number.isSafeInteger(expiresAt)||expiresAt<=clock()||expiresAt>clock()+7*86400000)fail('Bidding must expire within seven days.');
   return write(async()=>{
    await shipment(shipmentId,senderId);
    const prior=await db.prepare('SELECT * FROM shipment_bidding WHERE shipment_id=?').get(shipmentId);
    if(prior){if(prior.sender_id!==senderId||prior.recommended_kobo!==recommendedKobo||prior.expires_at!==expiresAt)fail('Bidding is already configured for this shipment.',409);return prior;}
    await db.prepare("INSERT INTO shipment_bidding(shipment_id,sender_id,recommended_kobo,status,expires_at,created_at) VALUES(?,?,?,'open',?,?)").run(shipmentId,senderId,recommendedKobo,expiresAt,clock());
    return db.prepare('SELECT * FROM shipment_bidding WHERE shipment_id=?').get(shipmentId);
   });
  },
  async offer({shipmentId,carrierId,amountKobo,expiresAt}){
   identity(carrierId);money(amountKobo);
   return write(async()=>{
    await shipment(shipmentId);await carrier(carrierId);
    const b=await db.prepare('SELECT * FROM shipment_bidding WHERE shipment_id=?').get(shipmentId);
    if(!b||b.status!=='open'||b.expires_at<=clock())fail('Bidding is closed.',409);
    if(!Number.isSafeInteger(expiresAt)||expiresAt<=clock()||expiresAt>b.expires_at)fail('Offer expiry must be within the bidding period.');
    // One immutable offer per carrier in this section; no silent price edits on retries.
    const prior=await db.prepare('SELECT * FROM shipment_offers WHERE shipment_id=? AND carrier_id=?').get(shipmentId,carrierId);
    if(prior){if(prior.amount_kobo!==amountKobo||prior.expires_at!==expiresAt)fail('This carrier already submitted an offer.',409);return prior;}
    const id=randomUUID();
    await db.prepare("INSERT INTO shipment_offers(id,shipment_id,carrier_id,amount_kobo,status,expires_at,created_at) VALUES(?,?,?,?,'pending',?,?)").run(id,shipmentId,carrierId,amountKobo,expiresAt,clock());
    return db.prepare('SELECT * FROM shipment_offers WHERE id=?').get(id);
   });
  },
  async accept({shipmentId,senderId,offerId,allocations}){
   identity(senderId);
   return write(async()=>{
    const row=await db.prepare('SELECT owner FROM shipments WHERE id=?'+(db.kind==='postgres'?' FOR UPDATE':'')).get(shipmentId);
    if(!row||row.owner!==senderId)fail('Shipment not found.',404);
    const prior=await agreement(shipmentId);
    if(prior){if(prior.offer_id!==offerId)fail('A different offer has already been accepted.',409);return prior;}
    await shipment(shipmentId,senderId);
    const b=await db.prepare('SELECT * FROM shipment_bidding WHERE shipment_id=?').get(shipmentId);
    const o=await db.prepare('SELECT * FROM shipment_offers WHERE id=? AND shipment_id=?').get(offerId,shipmentId);
    if(!b||b.status!=='open'||b.expires_at<=clock()||!o||o.status!=='pending'||o.expires_at<=clock())fail('The offer is unavailable or expired.',409);
    await carrier(o.carrier_id);
    if(!await eligible(o.carrier_id,shipmentId))fail('Carrier is no longer eligible for this route.',403);
    const commission=Math.floor(o.amount_kobo*commissionBps/10000),net=o.amount_kobo-commission;
    // Allocation is a trusted SERVER dispatch decision; never accept this list directly from HTTP JSON.
    if(typeof allocations==='function')allocations=await allocations(o,net);
    if(!Array.isArray(allocations)||allocations.length<1||allocations.length>3)fail('Explicit delivery-leg payout allocations are required.');
    const legs=new Set();let total=0;
    for(const item of allocations){
     if(!item||!['pickup','carrier','lastmile'].includes(item.leg)||legs.has(item.leg))fail('Each delivery leg can have only one allocation.');
     legs.add(item.leg);money(item.amountKobo);identity(item.beneficiaryId);await carrier(item.beneficiaryId);total+=item.amountKobo;
    }
    if(total!==net||!allocations.some(a=>a.beneficiaryId===o.carrier_id))fail('Allocations must include the selected carrier and equal the agreed total less commission.');
    const id=randomUUID();
    await db.prepare("INSERT INTO shipment_agreements(id,shipment_id,offer_id,sender_id,carrier_id,total_kobo,commission_bps,commission_kobo,currency,accepted_at) VALUES(?,?,?,?,?,?,?,?,'NGN',?)").run(id,shipmentId,o.id,senderId,o.carrier_id,o.amount_kobo,commissionBps,commission,clock());
    for(const item of allocations)await db.prepare('INSERT INTO agreement_allocations(id,agreement_id,leg,beneficiary_id,amount_kobo) VALUES(?,?,?,?,?)').run(randomUUID(),id,item.leg,item.beneficiaryId,item.amountKobo);
    await db.prepare("UPDATE shipment_offers SET status=CASE WHEN id=? THEN 'accepted' ELSE 'rejected' END WHERE shipment_id=?").run(o.id,shipmentId);
    await db.prepare("UPDATE shipment_bidding SET status='locked' WHERE shipment_id=?").run(shipmentId);
    const locked=await agreement(shipmentId);
    await onAccepted(locked);
    return locked;
   });
  }
 };
}
