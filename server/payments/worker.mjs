import {createApp} from '../server.mjs';
import {startPaymentQueue} from './queue.mjs';
import Redis from 'ioredis';
if(!process.env.REDIS_URL)throw new Error('Set REDIS_URL privately for the payment worker.');
const test=process.env.PAYSTACK_SECRET_KEY?.startsWith('sk_test_'),live=process.env.PAYSTACK_SECRET_KEY?.startsWith('sk_live_')&&process.env.SENDRACK_PAYMENTS_LIVE_ENABLED==='true';
if(process.env.SENDRACK_PAYMENT_JOBS_ENABLED!=='true'||!(test||live))throw new Error('Enable payment jobs and configure a matching key. Live jobs additionally require the live rollout flag.');
const connection=new Redis(process.env.REDIS_URL,{maxRetriesPerRequest:null,enableReadyCheck:true});
connection.on('error',()=>{}); // Never log Redis URLs or credentials.
let server,queue;
async function close(){await queue?.close();await connection.quit();if(server){await new Promise(resolve=>server.close(()=>resolve()));await server.databaseClosed;}}
try{
 server=await createApp({env:{...process.env,PUSH_WORKER_MODE:'api'}});
 queue=await startPaymentQueue({finance:server.paymentOperations,connection});
 console.log(JSON.stringify({event:'payment_worker_started',mode:test?'test':'live'}));
}catch{await close();throw new Error('Payment worker could not start. Check its private payment configuration and database/Redis connectivity.');}
let closing=false;for(const signal of ['SIGTERM','SIGINT'])process.on(signal,async()=>{if(closing)return;closing=true;try{await close();process.exitCode=0;}catch{process.exitCode=1;}});
