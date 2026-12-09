import {ProviderError} from '../providers.mjs';
const fail=message=>{throw new ProviderError(message,409);};
// Enforced regardless of the rollout flag: disabling UI cannot erase an agreement.
export async function assertBidDispatch(db,shipmentId,riderId,leg='pickup'){
 const bid=await db.prepare('SELECT status FROM shipment_bidding WHERE shipment_id=?').get(shipmentId);
 if(!bid)return;
 if(bid.status!=='locked')fail('The sender must select an offer and pay before dispatch.');
 const row=await db.prepare('SELECT a.beneficiary_id FROM agreement_allocations a JOIN shipment_agreements g ON g.id=a.agreement_id WHERE g.shipment_id=? AND a.leg=?').get(shipmentId,leg);
 if(!row||row.beneficiary_id!==riderId)fail('This delivery leg belongs to the accepted offer handler.');
}
export async function bidCheckout(db,s){
 const bid=await db.prepare('SELECT status FROM shipment_bidding WHERE shipment_id=?').get(s.id);
 if(!bid)return null;
 const a=await db.prepare('SELECT * FROM shipment_agreements WHERE shipment_id=?').get(s.id);
 if(bid.status!=='locked'||!a)fail('Accept an offer before starting payment.');
 if(s.payment.amount!==a.total_kobo)fail('Shipment payment differs from the locked agreement.');
 const rows=await db.prepare('SELECT leg,amount_kobo FROM agreement_allocations WHERE agreement_id=?').all(a.id);
 if(rows.some(row=>s.fees?.[row.leg]!==row.amount_kobo)||rows.reduce((n,row)=>n+row.amount_kobo,0)+a.commission_kobo!==a.total_kobo)fail('Shipment allocations differ from the locked agreement.');
 return a;
}
