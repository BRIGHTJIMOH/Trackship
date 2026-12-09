export class ProviderError extends Error{constructor(message,status=503){super(message);this.status=status;}}
export function providersFromEnv(env=process.env,{fetch:request=globalThis.fetch}={}){
 const key=env.PAYSTACK_SECRET_KEY||'';const smsKey=env.TERMII_API_KEY||'';const emailKey=env.RESEND_API_KEY||'',emailFrom=env.EMAIL_FROM||'';const emailTestSender=/(?:^|<)onboarding@resend\.dev>?$/i.test(emailFrom.trim());const emailReady=Boolean(emailKey.startsWith('re_')&&emailFrom&&!/[\r\n]/.test(emailFrom));
 async function paystack(path,body){
  if(!/^sk_(test|live)_/.test(key))throw new ProviderError('Payments are not connected. Add your Paystack key on the hosted server.');
  let response,result;
  try{
   response=await request('https://api.paystack.co'+path,{
    method:body?'POST':'GET',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},
    body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(20000),redirect:'error'
   });
   result=await response.json();
  }catch{throw new ProviderError('Payment provider is unavailable. Please retry or check the payment status.');}
  if(!response.ok||result?.status!==true||!result.data||typeof result.data!=='object')throw new ProviderError('The payment provider could not complete this request.');
  return result.data;
 }

 return {
 emailReady,emailTestSender,
 async email(to,subject,text){if(!emailReady)throw new ProviderError('Email verification is temporarily unavailable. Please try again later or contact SendRack support.');try{const response=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+emailKey,'Content-Type':'application/json'},body:JSON.stringify({from:emailFrom,to:[to],subject,text}),signal:AbortSignal.timeout(20000)});const result=await response.json().catch(()=>null);if(!response.ok||!result?.id){if(response.status===403&&emailTestSender){console.error(JSON.stringify({event:'email_send_failed',provider:'resend',code:'TEST_SENDER_RESTRICTED',action:'Verify your sender domain in Resend and set EMAIL_FROM in Render to an address on that domain.'}));throw new ProviderError('Email verification is temporarily unavailable. Please try again later or contact SendRack support.');}throw new Error();}}catch(error){if(error instanceof ProviderError)throw error;throw new ProviderError('The verification email could not be sent. Your details are preserved. Try again in a minute.');}return true;},
 paymentReady:/^sk_(test|live)_/.test(key),smsReady:Boolean(smsKey&&env.TERMII_SENDER_ID),identityReady:typeof env.TRACKSHIP_IDENTITY_KEY==='string'&&env.TRACKSHIP_IDENTITY_KEY.length>=32,mode:key.startsWith('sk_live_')?'live':'test',webhookKey:key,
 initialize:body=>paystack('/transaction/initialize',body),verify:ref=>paystack('/transaction/verify/'+encodeURIComponent(ref)),
 refund:body=>paystack('/refund',body),verifyRefund:id=>paystack('/refund/'+encodeURIComponent(id)),
 resolveAccount:(number,bank)=>paystack('/bank/resolve?account_number='+encodeURIComponent(number)+'&bank_code='+encodeURIComponent(bank)),
 recipient:body=>paystack('/transferrecipient',body),transfer:body=>paystack('/transfer',body),verifyTransfer:ref=>paystack('/transfer/verify/'+encodeURIComponent(ref)),
 async sms(phone,message){if(!smsKey||!env.TERMII_SENDER_ID)throw new ProviderError('SMS is not connected. Your operator must connect the SMS service.');let result;try{const response=await fetch('https://v3.api.termii.com/api/sms/send',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({api_key:smsKey,to:phone.replace(/^0/,'234').replace(/^\+/,''),from:env.TERMII_SENDER_ID,sms:message,type:'plain',channel:'generic'}),signal:AbortSignal.timeout(20000)});result=await response.json();if(!response.ok||!['ok','success'].includes(String(result.code||result.message||'').toLowerCase())&&!result.message_id)throw new Error();}catch{throw new ProviderError('SMS could not be sent. Try again shortly.');}return true;}
 };
}
