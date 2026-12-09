// Explicit integration runner: REDIS_SERVER_BIN=/path/to/redis-server node tests/payment-queue.mjs
import {spawn} from 'node:child_process';
import {mkdtempSync,existsSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import Redis from 'ioredis';
import {startPaymentQueue} from '../server/payments/queue.mjs';
if(!process.env.REDIS_SERVER_BIN)throw new Error('Set REDIS_SERVER_BIN to a local Redis server executable.');
const dir=mkdtempSync(path.join(tmpdir(),'sendrack-redis-test-')),socket=path.join(dir,'redis.sock');
const child=spawn(process.env.REDIS_SERVER_BIN,['--port','0','--unixsocket',socket,'--save','','--appendonly','no','--dir',dir],{stdio:'ignore'});
const exited=new Promise(resolve=>child.once('exit',resolve));
let connection,queue,sweeps=0,runs=0,signal;
const processed=new Promise(resolve=>{signal=resolve;});
try{
 for(let i=0;i<250&&!existsSync(socket);i++)await new Promise(resolve=>setTimeout(resolve,20));
 assert.ok(existsSync(socket),'Redis must create its private test socket');
 connection=new Redis({path:socket,maxRetriesPerRequest:null});connection.on('error',()=>{});
 queue=await startPaymentQueue({connection,finance:{enabled:()=>true,async sweep(){sweeps++;},async runOnce(){runs++;signal();return false;}}});
 let timer;
 try{await Promise.race([processed,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('BullMQ worker did not consume a scheduled sweep')),10000);})]);}finally{clearTimeout(timer);}
 assert.ok(sweeps>=1);assert.ok(runs>=1);console.log('PASS: real Redis + BullMQ scheduler consumed the durable payment sweep.');
}finally{
 await queue?.close();await connection?.quit();child.kill('SIGTERM');await exited;rmSync(dir,{recursive:true,force:true});
}
