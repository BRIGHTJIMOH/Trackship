import {ProviderError} from '../providers.mjs';
export function paymentAdminHttp(db,{authorize,body,finance,audit}){
 return async(req,url,send)=>{
  const path=url.pathname,refund=path.match(/^\/api\/admin\/payments\/([A-Za-z0-9_-]{1,120})\/refunds$/);
  if(path!=='/api/admin/payment-movements'&&!refund)return false;
  const session=await authorize(req,{operator:false});
  if(refund){
   if(req.method!=='POST'){send(405,{error:'Use POST.'});return true;}
   const input=await body(req,2048),record=await finance.requestRefund({reference:refund[1],requestKey:input.requestKey,amountKobo:input.amountKobo,reason:input.reason});
   await audit(session.actor,'payment.refund_requested','payment',refund[1],'Refund request recorded; provider confirmation is separate.');
   send(202,{refund:record});return true;
  }
  if(req.method!=='GET'){send(405,{error:'Use GET.'});return true;}
  const limit=Number(url.searchParams.get('limit')||30),offset=Number(url.searchParams.get('offset')||0),mode=url.searchParams.get('mode')||'',kind=url.searchParams.get('kind')||'';
  if(!Number.isInteger(limit)||limit<1||limit>100||!Number.isInteger(offset)||offset<0||offset>100000||!['','test','live'].includes(mode)||!['','payment','payout','refund'].includes(kind))throw new ProviderError('Invalid movement filters.',400);
  const filters=[],args=[];if(mode){filters.push('mode=?');args.push(mode);}if(kind){filters.push('kind=?');args.push(kind);}
  const query=`SELECT * FROM (
   SELECT reference AS id,'payment' AS kind,reference,shipment_id,amount AS amount_kobo,mode,status,created FROM payments
   UNION ALL SELECT id,'payout',reference,shipment_id,amount_kobo,mode,status,created FROM payment_payouts
   UNION ALL SELECT id,'refund',payment_reference,shipment_id,amount_kobo,mode,status,created FROM payment_refunds
  ) movements ${filters.length?'WHERE '+filters.join(' AND '):''} ORDER BY created DESC,kind,id LIMIT ? OFFSET ?`;
  const rows=await db.prepare(query).all(...args,limit+1,offset);
  send(200,{currency:'NGN',movements:rows.slice(0,limit),nextOffset:rows.length>limit?offset+limit:null,workerEnabled:finance.enabled(),reviewJobs:await db.prepare("SELECT kind,entity_id,last_code FROM payment_jobs WHERE status='review' ORDER BY created DESC LIMIT 30").all()});return true;
 };
}
