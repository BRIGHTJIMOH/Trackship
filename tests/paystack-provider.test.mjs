import {test} from 'node:test';
import assert from 'node:assert/strict';
import {providersFromEnv,ProviderError} from '../server/providers.mjs';

test('Paystack adapter keeps credentials server-side and sends integer kobo to fixed HTTPS endpoint',async()=>{
 const calls=[];
 const provider=providersFromEnv({PAYSTACK_SECRET_KEY:'sk_test_fixture_only'},{fetch:async(url,options)=>{
  calls.push({url,options});return {ok:true,json:async()=>({status:true,data:{reference:'SR-test'}})};
 }});
 assert.equal(provider.paymentReady,true);assert.equal(provider.mode,'test');
 await provider.initialize({reference:'SR-test',amount:250000,currency:'NGN',email:'payer@example.com'});
 assert.equal(calls[0].url,'https://api.paystack.co/transaction/initialize');
 assert.equal(calls[0].options.headers.Authorization,'Bearer sk_test_fixture_only');
 assert.equal(calls[0].options.redirect,'error');
 assert.equal(JSON.parse(calls[0].options.body).amount,250000);
 await provider.verify('SR/a?b');
 assert.equal(calls[1].url,'https://api.paystack.co/transaction/verify/SR%2Fa%3Fb');
 assert.equal(calls[1].options.method,'GET');
});

test('Paystack fails closed for missing key, network failures and malformed responses without exposing secrets',async()=>{
 let called=false;
 const disconnected=providersFromEnv({},{fetch:async()=>{called=true;}});
 await assert.rejects(disconnected.verify('ref'),ProviderError);assert.equal(called,false);
 for(const request of [async()=>{throw new Error('secret provider detail');},async()=>({ok:true,json:async()=>{throw new Error('bad JSON');}}),async()=>({ok:false,json:async()=>({status:true,data:{}})}),async()=>({ok:true,json:async()=>({status:'true',data:{}})}),async()=>({ok:true,json:async()=>({status:true,data:null})})]){
  const p=providersFromEnv({PAYSTACK_SECRET_KEY:'sk_test_private_fixture'},{fetch:request});
  await assert.rejects(p.verify('ref'),error=>error instanceof ProviderError&&!/private_fixture|secret provider detail|bad JSON/.test(error.message));
 }
 assert.equal(providersFromEnv({PAYSTACK_SECRET_KEY:'sk_live_fixture'}).mode,'live');
});

test('live payment processing requires an explicit separate rollout gate',async()=>{
 const {paymentModeAllowed}=await import('../server/payments/mode.mjs');
 assert.equal(paymentModeAllowed({paymentReady:true,mode:'test'},{}),true);
 assert.equal(paymentModeAllowed({paymentReady:true,mode:'live'},{}),false);
 assert.equal(paymentModeAllowed({paymentReady:true,mode:'live'},{SENDRACK_PAYMENTS_LIVE_ENABLED:'true'}),true);
 assert.equal(paymentModeAllowed({paymentReady:false,mode:'live'},{SENDRACK_PAYMENTS_LIVE_ENABLED:'true'}),false);
});
