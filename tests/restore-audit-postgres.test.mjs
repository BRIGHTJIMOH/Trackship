import {test} from 'node:test';import assert from 'node:assert/strict';import {randomBytes,createCipheriv} from 'node:crypto';import pg from 'pg';
import {testDatabase} from './database-fixture.mjs';import {auditRestoredDatabase,compareRestoreAudits} from '../server/restore-audit.mjs';
test('restored PostgreSQL audit is read-only, checks account data/schema/sequences and verifies the retained identity key',{skip:!process.env.SENDRACK_TEST_POSTGRES_URL},async()=>{
 const fixture=await testDatabase(),url=new URL(fixture.env.DATABASE_URL),schema=url.searchParams.get('options').split('search_path=')[1],client=new pg.Client({connectionString:fixture.env.DATABASE_URL,ssl:false});await client.connect();
 const key=randomBytes(32),iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv),data=Buffer.concat([cipher.update(JSON.stringify({name:'Private test identity'})),cipher.final()]);
 const encrypted=JSON.stringify({iv:iv.toString('hex'),tag:cipher.getAuthTag().toString('hex'),data:data.toString('hex')});
 try{
  await client.query('CREATE TABLE vendor_accounts(id TEXT PRIMARY KEY,identity_cipher TEXT);CREATE TABLE rider_profiles(id TEXT PRIMARY KEY,identity_cipher TEXT);CREATE TABLE shipments(id SERIAL PRIMARY KEY,payload TEXT NOT NULL)');
  await client.query('INSERT INTO vendor_accounts VALUES($1,$2)',['vendor',encrypted]);await client.query('INSERT INTO rider_profiles VALUES($1,$2)',['rider',encrypted]);await client.query('INSERT INTO shipments(payload) VALUES($1)',['sample parcel']);
  const baseline=await auditRestoredDatabase(client,{schema,identityKey:key.toString('hex')}),again=await auditRestoredDatabase(client,{schema,identityKey:key.toString('hex')});
  assert.equal(baseline.identity.verifiedRecords,2);assert.equal(compareRestoreAudits(baseline,again).readyForCutover,true);assert.equal(JSON.stringify(baseline).includes('Private test identity'),false);assert.equal(JSON.stringify(baseline).includes(encrypted),false);
  await assert.rejects(auditRestoredDatabase(client,{schema,identityKey:randomBytes(32).toString('hex')}),/does not decrypt/);
  await client.query('UPDATE shipments SET payload=$1',['changed parcel']);const changed=await auditRestoredDatabase(client,{schema,identityKey:key.toString('hex')});assert.equal(compareRestoreAudits(baseline,changed).readyForCutover,false);
  const noKey=await auditRestoredDatabase(client,{schema});assert.equal(noKey.identity.verified,false);assert.equal((await client.query('SELECT COUNT(*)::int AS n FROM shipments')).rows[0].n,1);
 }finally{await client.end();await fixture.cleanup();}
});
