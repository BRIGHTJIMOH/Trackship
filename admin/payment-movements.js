export function createPaymentMovements({api,esc,money,when,pill,filters,navigate,reload,render,toast,session}){
 let draft=null,submitting=false;const attempts=new Map();
 const choices=(values,current)=>values.map(([value,label])=>`<option value="${value}" ${current===value?'selected':''}>${label}</option>`).join('');
 function markup(d){
  const f=filters();
  return `<section class="panel payment-report"><div class="panel-head"><div><h2>Payment movements</h2><p class="muted">Payments received, beneficiary payouts and refund requests.</p></div><span class="pill ${d.workerEnabled?'green':'gray'}">Jobs ${d.workerEnabled?'enabled':'off'}</span></div>
  <form id="payment-filters" class="payment-filters"><div class="field"><label for="payment-kind">Movement</label><select id="payment-kind" name="kind">${choices([['','All movements'],['payment','Payments'],['payout','Payouts'],['refund','Refunds']],f.kind)}</select></div><div class="field"><label for="payment-mode">Environment</label><select id="payment-mode" name="mode">${choices([['','All environments'],['test','Test'],['live','Live']],f.mode)}</select></div><button class="secondary" type="submit">Apply filters</button></form>
  <p class="muted">Amounts are in naira. Test movements are sample transactions. These records are not a bank balance or settlement statement.</p>
  <div class="table-wrap"><table><caption class="payment-caption">Payment, payout and refund records</caption><thead><tr><th>TYPE / MODE</th><th>REFERENCE / SHIPMENT</th><th>AMOUNT</th><th>STATUS</th><th>CREATED</th><th>ACTION</th></tr></thead><tbody>${(d.movements||[]).map(m=>`<tr><td>${esc(m.kind)}<small>${esc(m.mode)}</small></td><td><span class="payment-ref">${esc(m.reference)}</span><small class="payment-ref">${esc(m.shipment_id)}</small></td><td>${money(m.amount_kobo)}</td><td>${pill(m.status)}</td><td>${when(m.created)}</td><td>${m.kind==='payment'&&m.status==='paid'?`<button class="secondary" type="button" data-payment-refund="${esc(m.reference)}" ${submitting||!d.workerEnabled?'disabled':''}>Request refund</button>`:'—'}</td></tr>`).join('')||'<tr><td colspan="6">No movements match these filters.</td></tr>'}</tbody></table></div>
  <div class="pagination"><button type="button" data-payment-page="${Math.max(0,f.offset-30)}" ${f.offset===0?'disabled':''}>Previous movements</button><span>Page ${Math.floor(f.offset/30)+1}</span><button type="button" data-payment-page="${d.nextOffset??0}" ${d.nextOffset==null?'disabled':''}>Next movements</button></div></section>
  ${draft?refundMarkup():''}
  <section class="panel"><h2>Needs review</h2><p class="muted">Uncertain provider outcomes need reconciliation before another transfer or refund is attempted.</p>${d.reviewJobs?.length?`<ul>${d.reviewJobs.map(j=>`<li><strong>${esc(j.kind)}</strong> · <span class="payment-ref">${esc(j.entity_id)}</span> · ${esc(j.last_code)}</li>`).join('')}</ul>`:'<p>No jobs currently flagged for review.</p>'}</section>`;
 }
 function refundMarkup(){return `<section class="panel" id="payment-refund-panel" aria-labelledby="refund-title"><h2 id="refund-title">Request a refund</h2><p class="payment-ref">${esc(draft.reference)}</p><p class="note">Only an unassigned delivery still with the sender is eligible. Requesting a refund cancels that delivery. A request is not confirmation that the money has been refunded.</p><form id="payment-refund-form"><div class="form-grid"><div class="field"><label for="refund-amount">Refund amount (NGN)</label><input id="refund-amount" name="amount" inputmode="decimal" required pattern="[0-9]+([.][0-9]{1,2})?" value="${esc(draft.amount)}" ${draft.attempted?'readonly':''}></div><div class="field"><label for="refund-reason">Reason</label><input id="refund-reason" name="reason" maxlength="200" required value="${esc(draft.reason)}" ${draft.attempted?'readonly':''}></div></div><label class="payment-confirm"><input type="checkbox" name="confirm" required ${draft.confirm?'checked':''}> I understand this cancels the delivery and requests a refund.</label><p class="error" id="payment-refund-error" role="alert">${esc(draft.error||'')}</p><div class="payment-actions"><button type="submit" class="primary" ${submitting?'disabled':''}>${submitting?'Submitting…':draft.attempted?'Retry same refund request':'Submit refund request'}</button><button type="button" class="secondary" id="close-refund" ${submitting?'disabled':''}>Close form</button></div></form></section>`;}
 function bind(scope,d){
  scope.querySelector('#payment-filters')?.addEventListener('submit',event=>{event.preventDefault();if(submitting)return;const data=new FormData(event.target);navigate({kind:String(data.get('kind')),mode:String(data.get('mode')),offset:0});});
  scope.querySelectorAll('[data-payment-page]').forEach(button=>button.onclick=()=>{if(!submitting)navigate({...filters(),offset:Number(button.dataset.paymentPage)});});
  scope.querySelectorAll('[data-payment-refund]').forEach(button=>button.onclick=()=>{
   if(submitting)return;const movement=d.movements.find(m=>m.kind==='payment'&&m.reference===button.dataset.paymentRefund&&m.status==='paid');if(!movement)return;
   draft=attempts.get(movement.reference)||{reference:movement.reference,amount:(movement.amount_kobo/100).toFixed(2),reason:'',key:crypto.randomUUID(),max:movement.amount_kobo,confirm:false,attempted:false};render();document.querySelector('#refund-amount')?.focus();document.querySelector('#payment-refund-panel')?.scrollIntoView({block:'center'});
  });
  scope.querySelector('#close-refund')?.addEventListener('click',()=>{if(submitting)return;draft=null;render();});
  const form=scope.querySelector('#payment-refund-form');if(!form)return;
  form.addEventListener('input',()=>{if(!draft||submitting||draft.attempted)return;draft.amount=form.elements.amount.value;draft.reason=form.elements.reason.value;draft.confirm=form.elements.confirm.checked;});
  form.addEventListener('submit',async event=>{
   event.preventDefault();if(!draft||submitting)return;
   const current=draft,token=session(),match=current.amount.trim().match(/^(\d{1,10})(?:\.(\d{1,2}))?$/),kobo=match?Number(match[1])*100+Number((match[2]||'').padEnd(2,'0')):0;
   current.confirm=form.elements.confirm.checked;
   if(!Number.isSafeInteger(kobo)||kobo<=0||kobo>current.max||!current.reason.trim()||!current.confirm){current.error='Enter a valid amount within the original payment, a reason and your confirmation.';render();return;}
   submitting=true;current.attempted=true;current.error='';attempts.set(current.reference,current);render();
   try{
    const result=await api('/payments/'+encodeURIComponent(current.reference)+'/refunds',{requestKey:current.key,amountKobo:kobo,reason:current.reason.trim()});
    if(session()!==token)return;
    attempts.delete(current.reference);draft=null;
    await reload();if(session()===token)toast('Refund request recorded ('+String(result.refund.status)+'). Provider confirmation is separate.');
   }catch(error){
    if(session()!==token)return;
    current.error=error.status&&error.status<500?error.message:'The request outcome is uncertain. Retry this same request, or check refund movements before taking another action.';
    // Definite validation/permission failures can be corrected. Network/5xx keeps the original key and immutable inputs.
    if(error.status&&[400,401,403,409].includes(error.status)){current.attempted=false;attempts.delete(current.reference);}
   }finally{if(session()===token){submitting=false;render();}}
  });
 }
 return {markup,bind,get busy(){return Boolean(draft)||submitting;},get submitting(){return submitting;},cancel(){if(submitting)return false;draft=null;return true;},reset(){draft=null;submitting=false;attempts.clear();}};
}
