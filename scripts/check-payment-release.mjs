// Read-only readiness inventory. Never print secret values or claim live verification.
import {existsSync,readFileSync} from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
const env=process.env,expected='d34b55d2982e55a2623157423ba2ad634ce2844c482144b53f53d88f0b8ecfa5';
const directory=env.SENDRACK_TEST_KEY_DIR||'/workspace/sendrack-test-signing';
let signingStatus='missing';
if(['sendrack-test.p12','password.txt','certificate-sha256.txt'].every(name=>existsSync(path.join(directory,name)))){
 try{
  const cert=execFileSync(env.JAVA_HOME?path.join(env.JAVA_HOME,'bin/keytool'):'keytool',['-exportcert','-keystore',path.join(directory,'sendrack-test.p12'),'-storepass:file',path.join(directory,'password.txt'),'-alias','sendrack-test'],{stdio:['ignore','pipe','ignore']});
  signingStatus=createHash('sha256').update(cert).digest('hex')===expected?'matches_original':'mismatch';
 }catch{signingStatus='unreadable';}
}
const key=env.PAYSTACK_SECRET_KEY||'',mode=/^sk_test_/.test(key)?'test':/^sk_live_/.test(key)?'live':'unconfigured';
let apiOriginValid=false,stagingOriginConfigured=false;try{const u=new URL(env.SENDRACK_API_ORIGIN||'https://sendrack-api.onrender.com');stagingOriginConfigured=Boolean(env.SENDRACK_API_ORIGIN)&&u.origin!=='https://sendrack-api.onrender.com';apiOriginValid=u.protocol==='https:'&&!u.username&&!u.password&&!u.search&&!u.hash&&['','/'].includes(u.pathname)&&!u.port;}catch{}
const gradle=readFileSync('android/firebase/build.gradle','utf8');
let sourceCommit=null;try{sourceCommit=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();}catch{}
const report={sourceCommit,packageId:gradle.match(/applicationId '([^']+)'/)?.[1],versionCode:Number(gradle.match(/versionCode (\d+)/)?.[1]),signingStatus,originalCertificateSha256:expected,providerMode:mode,databaseConfigured:Boolean(env.DATABASE_URL),redisConfigured:Boolean(env.REDIS_URL),biddingEnabled:env.SENDRACK_BIDDING_ENABLED==='true',jobsEnabled:env.SENDRACK_PAYMENT_JOBS_ENABLED==='true',liveGateEnabled:env.SENDRACK_PAYMENTS_LIVE_ENABLED==='true',apiOriginValid,stagingOriginExplicitlySet:Boolean(env.SENDRACK_API_ORIGIN),stagingOriginConfigured,liveProviderAcceptance:'not_verified_by_this_script',physicalAndroidUpdate:'not_verified_by_this_script'};
report.blockers=[];
if(report.packageId!=='ng.sendrack.test'||report.versionCode<=48)report.blockers.push('Package identity or update version does not match the retained app.');
if(!sourceCommit)report.blockers.push('Source commit could not be verified.');
if(signingStatus!=='matches_original')report.blockers.push('Original signing identity is required for an installable update.');
if(mode!=='test')report.blockers.push('A privately configured TEST provider is required for staging acceptance.');
if(!report.databaseConfigured||!report.redisConfigured)report.blockers.push('Staging database and Redis settings must be configured privately.');
if(!apiOriginValid||!stagingOriginConfigured)report.blockers.push('Set an explicit approved HTTPS staging API origin for the staging APK.');
if(report.liveGateEnabled)report.blockers.push('Turn the live gate off for staging acceptance.');
console.log(JSON.stringify(report,null,2));
if(process.argv.includes('--strict')&&report.blockers.length)process.exitCode=1;
