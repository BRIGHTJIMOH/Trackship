import {Queue,Worker} from 'bullmq';
export async function startPaymentQueue({finance,connection}){
 if(!finance.enabled())throw new Error('Payment worker requires the explicit jobs toggle and an allowed payment environment.');
 const queue=new Queue('payment-operations',{connection,prefix:'sendrack-payments'});
 const consumer=new Worker('payment-operations',async()=>{
  await finance.sweep();for(let i=0;i<50;i++)if(!await finance.runOnce())break;
 },{connection,prefix:'sendrack-payments',concurrency:1});
 let lastError=null;consumer.on('error',()=>{lastError='queue_unavailable';});queue.on('error',()=>{lastError='queue_unavailable';});
 try{
  await queue.upsertJobScheduler('payment-sweep',{every:5000},{name:'sweep',data:{},opts:{attempts:5,backoff:{type:'exponential',delay:1000},removeOnComplete:100,removeOnFail:100}});
  await queue.add('sweep',{}, {removeOnComplete:true,removeOnFail:100});
 }catch(error){await Promise.allSettled([consumer.close(),queue.close()]);throw error;}
 return {status:()=>({lastError}),async close(){await consumer.close();await queue.close();}};
}
