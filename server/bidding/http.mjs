import {paymentModeAllowed} from '../payments/mode.mjs';
import {migrateBidding} from './schema.mjs';
import {createBiddingService} from './service.mjs';
import {ProviderError} from '../providers.mjs';
const fail=(message,status=400)=>{throw new ProviderError(message,status);};
export async function biddingHttp(db,{owner,rider,body,getShipment,putShipment,market,providers,env,walletHolds}){
 await migrateBidding(db);
 // Extend existing payment records without replacing data or references.
 const columns=await db.prepare('PRAGMA table_info(payments)').all();
 for(const [name,type] of [['agreement_id','TEXT'],['payer_id','TEXT'],['currency',"TEXT DEFAULT 'NGN'"],['verified_at','INTEGER']])if(!columns.some(c=>c.name===name))await db.exec('ALTER TABLE payments ADD COLUMN '+name+' '+type);
 const bps=env.SENDRACK_COMMISSION_BPS===undefined?1000:Number(env.SENDRACK_COMMISSION_BPS);
 const eligible=async(id,shipmentId)=>{
  const r=await db.prepare('SELECT * FROM rider_profiles WHERE id=?').get(id),s=await getShipment(shipmentId);
  return Boolean(r&&s&&await market.eligible(r,s));
 };
 const service=createBiddingService(db,{commissionBps:bps,eligible,onAccepted:async agreement=>{
  const s=await getShipment(agreement.shipment_id);
  const fees=Object.fromEntries(agreement.allocations.map(a=>[a.leg,a.amount_kobo]));
  await putShipment({...s,fees,deliveryFee:(agreement.total_kobo/100).toFixed(2),pickupFee:((fees.pickup||0)/100).toFixed(2),carrierFee:((fees.carrier||0)/100).toFixed(2),lastMileFee:((fees.lastmile||0)/100).toFixed(2),pricingBreakdown:undefined,payment:{status:'unpaid',mode:null,amount:agreement.total_kobo,agreementId:agreement.id},agreementId:agreement.id});
 }});
 function enabled(){
  if(env.SENDRACK_BIDDING_ENABLED!=='true')fail('Bidding is not enabled.',403);
  if(walletHolds)fail('Bidding cannot use mock wallet funding.',409);
  if(!paymentModeAllowed(providers,env))fail('Bidding requires a configured provider; live mode needs a separate explicit rollout flag.',503);
 }
 return async(req,path,send)=>{
  const match=path.match(/^\/api\/v3\/shipments\/([a-f0-9-]{36})\/(bidding|offers)(?:\/([a-f0-9-]{36})\/accept)?$/);
  if(!match)return false;
  const [,id,section,offerId]=match;
  if(section==='bidding'&&req.method==='GET'&&!offerId){
   const sender=await owner(req),row=await db.prepare('SELECT owner FROM shipments WHERE id=?').get(id),s=row?await getShipment(id):null;
   if(!s||s.testRemoval)fail('Shipment not found.',404);
   const bid=await db.prepare('SELECT * FROM shipment_bidding WHERE shipment_id=?').get(id),agreement=await db.prepare('SELECT * FROM shipment_agreements WHERE shipment_id=?').get(id);
   let role='vendor',r=null;
   if(!sender||row.owner!==sender){r=await rider(req);role='rider';if(agreement?agreement.carrier_id!==r.id:!await eligible(r.id,id))fail('This delivery is not available on your route.',403);}
   const active=env.SENDRACK_BIDDING_ENABLED==='true'&&!walletHolds&&paymentModeAllowed(providers,env);
   const projected=agreement?{id:agreement.id,offer_id:agreement.offer_id,carrier_id:agreement.carrier_id,total_kobo:agreement.total_kobo,commission_kobo:agreement.commission_kobo,accepted_at:agreement.accepted_at}:null;
   send(200,{enabled:active,mode:providers.mode,role,commissionBps:bps,shipment:{id:s.id,code:s.code,description:s.description,origin:s.origin,destination:s.destination,deliveryType:s.deliveryType,status:s.status,defaultKobo:s.payment.amount,paymentStatus:s.payment.status},bidding:bid?{status:bid.status,recommendedKobo:bid.recommended_kobo,expiresAt:bid.expires_at}:null,agreement:projected,canBid:role==='rider'&&r.identity_status==='approved'&&active,canOpen:role==='vendor'&&active&&s.status==='Created'&&!s.payment.reference&&s.payment.status==='unpaid'&&Boolean(s.routeId)&&!Object.keys(s.actors||{}).length,myOffer:role==='rider'?await db.prepare('SELECT id,amount_kobo,status,expires_at FROM shipment_offers WHERE shipment_id=? AND carrier_id=?').get(id,r.id):null});return true;
  }
  if(!['GET','POST'].includes(req.method)||section==='bidding'&&req.method!=='POST'||offerId&&req.method!=='POST'){send(405,{error:'Method not allowed.'});return true;}
  enabled();
  if(section==='bidding'||offerId){
   const sender=await owner(req);if(!sender)fail('Vendor sign-in is required.',401);
   const row=await db.prepare('SELECT owner FROM shipments WHERE id=?').get(id);if(!row||row.owner!==sender)fail('Shipment not found.',404);
   const input=await body(req,4096);
   if(section==='bidding'){
    const s=await getShipment(id);
    if(!s.routeId)fail('Choose a configured route before opening bidding.',409);
    send(201,await service.open({shipmentId:id,senderId:sender,recommendedKobo:input.recommendedKobo,expiresAt:input.expiresAt}));
   }else{
    // Current staged policy: one end-to-end operator fulfils every priced leg.
    // Keep the stored leg weights; floor earlier legs and give the final leg the remainder.
    const locked=await service.accept({shipmentId:id,senderId:sender,offerId,allocations:async(o,net)=>{
     const s=await getShipment(id),legs=s.deliveryType==='interstate'?['pickup','carrier','lastmile']:['pickup'];
     const weight=legs.reduce((n,leg)=>n+(s.fees?.[leg]||0),0);if(!Number.isSafeInteger(weight)||weight<=0)fail('Delivery allocations are unavailable.',409);
     let used=0;
     return legs.map((leg,index)=>{const amountKobo=index===legs.length-1?net-used:Number(BigInt(net)*BigInt(s.fees[leg])/BigInt(weight));used+=amountKobo;return {leg,beneficiaryId:o.carrier_id,amountKobo};});
    }});
    send(200,{agreement:locked});
   }
   return true;
  }
  if(req.method==='POST'){
   const r=await rider(req),input=await body(req,2048);
   if(!await eligible(r.id,id))fail('This shipment does not match your active route, vehicle or availability.',403);
   const owned=await db.prepare('SELECT v.id FROM vendor_accounts v JOIN shipments s ON s.owner=v.owner_key WHERE s.id=? AND v.phone=?').get(id,r.phone);
   if(owned)fail('You cannot bid on your own shipment.',403);
   send(201,await service.offer({shipmentId:id,carrierId:r.id,amountKobo:input.amountKobo,expiresAt:input.expiresAt}));return true;
  }
  const sender=await owner(req),row=await db.prepare('SELECT owner FROM shipments WHERE id=?').get(id);
  if(sender&&row?.owner===sender){
   // Bounded response; do not reveal bank details, phones or the full carrier profile.
   send(200,{offers:await db.prepare('SELECT o.id,o.carrier_id,o.amount_kobo,o.status,o.expires_at,r.display_name FROM shipment_offers o JOIN rider_profiles r ON r.id=o.carrier_id WHERE o.shipment_id=? ORDER BY o.created_at,o.id LIMIT 100').all(id)});return true;
  }
  const r=await rider(req);
  send(200,{offers:await db.prepare('SELECT id,amount_kobo,status,expires_at FROM shipment_offers WHERE shipment_id=? AND carrier_id=?').all(id,r.id)});return true;
 };
}
