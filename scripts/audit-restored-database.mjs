// Read-only: do not initialize SendRack or create tables before verifying a restore.
import pg from 'pg';import fs from 'node:fs';
import {postgresConnectionConfig} from '../server/postgres-config.mjs';
import {auditRestoredDatabase,compareRestoreAudits} from '../server/restore-audit.mjs';
const args=process.argv.slice(2),get=flag=>{const i=args.indexOf(flag);return i<0?null:args[i+1];};let client;
try{
 if(!process.env.DATABASE_URL)throw new Error('Configure DATABASE_URL privately before auditing.');
 client=new pg.Client(postgresConnectionConfig(process.env));await client.connect();
 const report=await auditRestoredDatabase(client,{schema:process.env.AUDIT_DATABASE_SCHEMA||'public',identityKey:process.env.TRACKSHIP_IDENTITY_KEY});
 const baseline=get('--baseline');if(baseline)report.comparison=compareRestoreAudits(JSON.parse(fs.readFileSync(baseline,'utf8')),report);
 const output=get('--output');if(output){const fd=fs.openSync(output,'wx',0o600);fs.writeFileSync(fd,JSON.stringify(report,null,2)+'\n');fs.closeSync(fd);}
 // Print counts/status only. Never print account records, ciphertext, URLs, keys or provider errors.
 console.log(JSON.stringify({tables:Object.keys(report.tables).length,vendors:report.tables.vendor_accounts?.rowCount??null,riders:report.tables.rider_profiles?.rowCount??null,shipments:report.tables.shipments?.rowCount??null,identityVerified:report.identity.verified,baselineCompared:Boolean(baseline),matches:report.comparison?.matches??null,readyForCutover:report.comparison?.readyForCutover===true}));
 if(!report.identity.verified||baseline&&!report.comparison.readyForCutover)process.exitCode=1;
}catch{console.error('Restore verification failed or remains incomplete. Check protected connection/key settings, source baseline and restored data; no credentials or row contents are displayed.');process.exitCode=1;}finally{await client?.end();}
