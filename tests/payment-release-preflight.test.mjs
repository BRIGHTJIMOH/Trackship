import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
function run(extra={}){
 return spawnSync(process.execPath,['scripts/check-payment-release.mjs','--strict'],{encoding:'utf8',env:{...process.env,SENDRACK_TEST_KEY_DIR:'/tmp/no-sendrack-signing-'+randomUUID(),PAYSTACK_SECRET_KEY:'sk_test_PRIVATE_TEST_VALUE',DATABASE_URL:'private-database-url',REDIS_URL:'private-redis-url',SENDRACK_PAYMENTS_LIVE_ENABLED:'false',SENDRACK_API_ORIGIN:'https://staging.example.test',...extra}});
}
test('release preflight reports missing signing and never prints private environment values',()=>{
 const result=run();assert.equal(result.status,1,result.stderr);const report=JSON.parse(result.stdout);assert.equal(report.providerMode,'test');assert.equal(report.signingStatus,'missing');assert.equal(report.stagingOriginConfigured,true);assert.equal(report.liveGateEnabled,false);assert.equal(report.packageId,'ng.sendrack.test');
 for(const secret of ['PRIVATE_TEST_VALUE','private-database-url','private-redis-url'])assert.equal(result.stdout.includes(secret),false);
});
test('release preflight rejects unsafe API origins and flags production/live settings for staging',()=>{
 const unsafe=run({SENDRACK_API_ORIGIN:'https://user:PRIVATE_PASSWORD@staging.example.test'}),report=JSON.parse(unsafe.stdout);assert.equal(report.apiOriginValid,false);assert.equal(unsafe.stdout.includes('PRIVATE_PASSWORD'),false);
 const prod=JSON.parse(run({SENDRACK_API_ORIGIN:'https://sendrack-api.onrender.com',PAYSTACK_SECRET_KEY:'sk_live_PRIVATE_VALUE',SENDRACK_PAYMENTS_LIVE_ENABLED:'true'}).stdout);assert.equal(prod.stagingOriginConfigured,false);assert.equal(prod.liveGateEnabled,true);assert.ok(prod.blockers.length>=3);
});
