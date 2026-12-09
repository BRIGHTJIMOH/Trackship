const toKobo=value=>{const match=String(value).trim().match(/^(\d{1,7})(?:\.(\d{1,2}))?$/);if(!match)return 0;const amount=Number(match[1])*100+Number((match[2]||'').padEnd(2,'0'));return Number.isSafeInteger(amount)&&amount>0&&amount<=100000000?amount:0;};
export function createBiddingPage({context,request,esc,openLink,onShipment}){
 const cash=k=>new Intl.NumberFormat('en-NG',{style:'currency',currency:'NGN'}).format(Number(k||0)/100);
 let key='',value=null,offers=[],busy=false,error='',message='',choice=null,amount='',email='',pendingOffer=null,checkoutUrl='',sequence=0,lastRead=0;
 const currentKey=()=>{const c=context();return c?JSON.stringify([c.base,c.token,c.role,c.id,c.epoch]):'';};
 const still=(saved,seq)=>saved===currentKey()&&seq===sequence;
 const path=c=>'/api/v3/shipments/'+encodeURIComponent(c.id);
 const call=(c,url,body)=>request(c.base,url,{headers:{Authorization:'Bearer '+c.token},...(body===undefined?{}:{method:'POST',body:JSON.stringify(body)})});
 function content(){
  if(!value)return `<p class="muted">${error?esc(error):'Checking delivery offers…'}</p><button class="secondary wide" id="bid-refresh">Refresh offers</button>`;
  const s=value.shipment,b=value.bidding,a=value.agreement,open=b?.status==='open'&&b.expiresAt>Date.now(),vendor=value.role==='vendor';
  let html=`<div class="row"><h2>${esc(s.code)}</h2><span class="badge">${a?'Price locked':open?'Offers open':b?'Offers closed':'Suggested price'}</span></div><p class="muted">${esc(s.origin)} → ${esc(s.destination)}</p><p>${esc(s.description)}</p><p class="privacy">${s.deliveryType==='interstate'?'One selected operator is responsible for pickup, interstate transport and final delivery.':'The selected rider handles pickup and delivery.'}</p>`;
  if(value.mode==='test')html+='<p class="note">Test checkout · no real payment or payout.</p>';
  if(!value.enabled)html+='<p class="note">New price offers are currently disabled.</p>';
  if(vendor&&!b&&value.canOpen)html+=`<form id="bid-open-form"><label for="bid-amount">Suggested delivery price (NGN)</label><input id="bid-amount" name="amount" inputmode="decimal" required value="${esc(amount||String(s.defaultKobo/100))}"><p class="privacy">Matching approved operators can accept this price or counter-offer. Offers stay open for 24 hours. Opening offers does not charge you.</p><button class="primary wide" type="submit">Open price offers</button></form>`;
  if(!b&&!value.canOpen)html+='<p class="muted">Price offers are available for new, synced and unpaid deliveries on a configured route.</p>';
  if(b&&!a)html+=`<div class="row"><span>Suggested price</span><strong>${cash(b.recommendedKobo)}</strong></div><p class="privacy">Closes ${esc(new Date(b.expiresAt).toLocaleString('en-NG',{timeZone:'Africa/Lagos'}))}</p>`;
  if(vendor&&b&&!a){
   html+=`<div class="bid-list"><h3>Operator offers</h3>${offers.length?offers.map(o=>{const available=open&&o.status==='pending'&&o.expires_at>Date.now()&&value.enabled;return `<article class="bid-option"><div class="row"><strong>${esc(o.display_name||'Approved operator')}</strong><strong>${cash(o.amount_kobo)}</strong></div><small>${esc(o.status)}${o.expires_at<=Date.now()?' · expired':''}</small>${available?`<button class="secondary wide" data-bid-choice="${esc(o.id)}">Review this offer</button>`:''}</article>`;}).join(''):'<p class="muted">No operator offers yet. Refresh to check for replies.</p>'}</div>`;
   const selected=offers.find(o=>o.id===choice);if(selected&&open&&value.enabled)html+=`<form id="bid-accept-form" class="bid-confirm"><h3>Confirm ${cash(selected.amount_kobo)}</h3><p>${esc(selected.display_name||'Selected operator')}</p><label class="check-label"><input type="checkbox" required><span>I accept this price and operator. The price cannot be changed after selection.</span></label><button class="primary wide" type="submit">Lock this offer</button></form>`;
  }
  if(!vendor&&b&&!a){
   if(value.myOffer)html+=`<p class="note">Your offer: <strong>${cash(value.myOffer.amount_kobo)}</strong> · ${esc(value.myOffer.status)}. ${value.myOffer.expires_at<=Date.now()?'This offer has expired.':'Waiting for the sender to choose.'}</p>`;
   else if(open&&value.canBid)html+=`<p class="privacy">Platform commission: ${value.commissionBps/100}%. This offer covers the whole delivery, not just pickup.</p><button class="primary wide" id="bid-recommended" ${pendingOffer?'disabled':''}>Offer suggested price · ${cash(b.recommendedKobo)}</button><form id="bid-counter-form"><label for="bid-amount">Your counter-offer (NGN)</label><input id="bid-amount" name="amount" inputmode="decimal" required value="${esc(amount)}" ${pendingOffer?'readonly':''}><p class="privacy">One offer per operator. Check your price before submitting; it cannot be edited here.</p><button class="secondary wide" type="submit">${pendingOffer?'Retry same counter-offer':'Submit counter-offer'}</button></form>`;
   else html+='<p class="note">You need an approved identity and an available matching route to submit an offer.</p>';
  }
  if(a){
   html+=`<div class="bid-locked"><h3>Agreed delivery price</h3><strong class="bid-price">${cash(a.total_kobo)}</strong><p class="privacy">Locked when the sender selected the offer.</p>${!vendor?`<div class="row"><span>Your total earning</span><strong>${cash(a.total_kobo-a.commission_kobo)}</strong></div><p class="privacy">Before any applicable taxes or other disclosed charges. Payout eligibility follows verified delivery.</p>`:''}</div><p class="note">Payment: ${esc(s.paymentStatus)}. ${s.paymentStatus==='paid'?'The selected operator can proceed through the delivery checkpoints.':'Pickup starts after payment is confirmed.'}</p>`;
   if(vendor&&value.enabled&&s.status==='Created'&&['unpaid','pending'].includes(s.paymentStatus))html+=`<form id="bid-pay-form"><label for="bid-email">Payment email</label><input id="bid-email" name="email" type="email" maxlength="200" required autocomplete="email" value="${esc(email)}"><button class="primary wide" type="submit">Pay agreed price · ${cash(a.total_kobo)}</button></form><button class="secondary wide" id="bid-verify">I've paid · check payment</button>`;
  }
  if(checkoutUrl&&a&&s.paymentStatus!=='paid')html+='<button class="secondary wide" id="bid-checkout-open">Open secure checkout</button>';
  html+=`<p class="error" role="alert">${esc(error)}</p><p class="privacy" role="status">${esc(message)}</p><button class="textbutton wide" id="bid-refresh">Refresh offers</button>`;
  return html;
 }
 function markup(){return `<section class="card info bidding-panel" id="mobile-bidding">${content()}</section>`;}
 function paint(){const host=document.querySelector('#mobile-bidding');if(!host)return;host.innerHTML=content();if(busy)host.querySelectorAll('button,input').forEach(el=>el.disabled=true);bind(host);}
 async function refresh(){
  const c=context();if(!c||busy)return;const saved=currentKey(),seq=sequence;busy=true;paint();
  try{
   const next=await call(c,path(c)+'/bidding');if(!still(saved,seq))return;
   let list=[];if(next.role==='vendor'&&next.enabled&&next.bidding&&!next.agreement)list=(await call(c,path(c)+'/offers')).offers;
   if(!still(saved,seq))return;value=next;offers=list;lastRead=Date.now();if(next.myOffer){if(pendingOffer){message='Your offer is recorded.';error='';}pendingOffer=null;}
  }catch(e){if(still(saved,seq)){error=e.message;if([403,404].includes(e.status))value=null;}}
  finally{if(still(saved,seq)){busy=false;paint();}}
 }
 async function act(url,body,{snapshot=false,checkout=false}={}){
  const c=context();if(!c||busy)return;const saved=currentKey(),seq=sequence;busy=true;error='';message='';paint();
  try{
   const result=await call(c,path(c)+url,body);if(!still(saved,seq))return;
   if(checkout&&result.authorizationUrl){const destination=new URL(result.authorizationUrl);if(destination.protocol!=='https:'||destination.username||destination.password||destination.port||!['checkout.paystack.com','standard.paystack.co'].includes(destination.hostname))throw new Error('Unexpected payment checkout address.');checkoutUrl=destination.href;openLink(destination.href);message='Complete checkout, then return here and check payment.';}
   if(snapshot){const response=await call(c,'/api/v3/shipments/snapshot',{ids:[c.id]});if(still(saved,seq)&&response.shipments?.[0])onShipment(response.shipments[0]);}
   if(still(saved,seq)){choice=null;message=checkout?message:'Saved. Delivery status is checked with the server.';}
  }catch(e){if(still(saved,seq))error=e.message;}
  finally{if(still(saved,seq)){busy=false;await refresh();}}
 }
 function sendOffer(kobo){
  if(!Number.isSafeInteger(kobo)||kobo<=0||kobo>100000000){error='Enter a valid price up to NGN 1,000,000.';paint();return;}
  if(!pendingOffer)pendingOffer={amountKobo:kobo,expiresAt:Math.min(value.bidding.expiresAt,Date.now()+30*60000)};
  return act('/offers',pendingOffer);
 }
 function bind(host){
  host.querySelector('#bid-refresh')?.addEventListener('click',()=>{error='';void refresh();});
  host.querySelector('#bid-amount')?.addEventListener('input',event=>{amount=event.target.value;});
  host.querySelector('#bid-email')?.addEventListener('input',event=>{email=event.target.value;});
  host.querySelector('#bid-open-form')?.addEventListener('submit',event=>{event.preventDefault();const kobo=toKobo(new FormData(event.target).get('amount'));if(!kobo){error='Enter a valid suggested price up to NGN 1,000,000.';paint();return;}void act('/bidding',{recommendedKobo:kobo,expiresAt:Date.now()+86400000});});
  host.querySelectorAll('[data-bid-choice]').forEach(button=>button.onclick=()=>{choice=button.dataset.bidChoice;paint();host.querySelector('#bid-accept-form')?.scrollIntoView({block:'center'});});
  host.querySelector('#bid-accept-form')?.addEventListener('submit',event=>{event.preventDefault();void act('/offers/'+encodeURIComponent(choice)+'/accept',{}, {snapshot:true});});
  host.querySelector('#bid-recommended')?.addEventListener('click',()=>{if(confirm('Submit '+cash(value.bidding.recommendedKobo)+' as your delivery offer?'))void sendOffer(value.bidding.recommendedKobo);});
  host.querySelector('#bid-counter-form')?.addEventListener('submit',event=>{event.preventDefault();const kobo=toKobo(new FormData(event.target).get('amount'));if(kobo&&confirm('Submit '+cash(kobo)+' for the whole delivery?'))void sendOffer(kobo);else if(!kobo){error='Enter a valid counter-offer.';paint();}});
  host.querySelector('#bid-pay-form')?.addEventListener('submit',event=>{event.preventDefault();email=String(new FormData(event.target).get('email'));void act('/pay',{email},{snapshot:true,checkout:true});});
  host.querySelector('#bid-checkout-open')?.addEventListener('click',()=>openLink(checkoutUrl));
  host.querySelector('#bid-verify')?.addEventListener('click',()=>void act('/verify-payment',{}, {snapshot:true}));
 }
 function mount(){
  const next=currentKey();if(next!==key){key=next;sequence++;value=null;offers=[];busy=false;error='';message='';choice=null;amount='';email='';pendingOffer=null;checkoutUrl='';lastRead=0;}
  if(!next)return;paint();if(!lastRead)void refresh();
 }
 const timer=setInterval(()=>{const host=document.querySelector('#mobile-bidding');if(context()&&!document.hidden&&!busy&&Date.now()-lastRead>10000&&!host?.contains(document.activeElement))void refresh();},10000);
 return {markup,mount,get busy(){return busy;},destroy(){sequence++;clearInterval(timer);}};
}
