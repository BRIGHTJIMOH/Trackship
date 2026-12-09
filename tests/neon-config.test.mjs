import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {postgresConnectionConfig} from '../server/postgres-config.mjs';
test('Neon direct connections enforce verified TLS despite URL-level libpq options',()=>{
 const config=postgresConnectionConfig({DATABASE_URL:'postgresql://test:PRIVATE@ep-test.eu-west-2.aws.neon.tech/neondb?sslmode=no-verify&sslrootcert=ignored&channel_binding=require'});
 assert.deepEqual(config.ssl,{rejectUnauthorized:true});assert.equal(config.enableChannelBinding,true);assert.equal(config.connectionString.includes('sslmode'),false);assert.equal(config.connectionString.includes('sslrootcert'),false);assert.equal(config.connectionString.includes('channel_binding'),false);
 assert.throws(()=>postgresConnectionConfig({DATABASE_URL:'postgresql://test:PRIVATE@ep-test.neon.tech/neondb',DATABASE_SSL:'disable'}),/verified TLS/);
});
test('Neon transaction-pooler is rejected before a session lock can be acquired',()=>{
 assert.throws(()=>postgresConnectionConfig({DATABASE_URL:'postgresql://test:PRIVATE@ep-test-pooler.eu-west-2.aws.neon.tech/neondb'}),error=>/direct endpoint/.test(error.message)&&!error.message.includes('PRIVATE'));
 const local=postgresConnectionConfig({DATABASE_URL:'postgresql://test@127.0.0.1:5432/test',DATABASE_SSL:'disable'});assert.equal(local.ssl,false);
 assert.throws(()=>postgresConnectionConfig({DATABASE_URL:'not a URL PRIVATE'}),error=>!error.message.includes('PRIVATE'));
});
test('Blueprint uses a private external URL and preserves the identity key without regeneration',()=>{
 const yaml=readFileSync('render.yaml','utf8');assert.equal(yaml.includes('fromDatabase:'),false);assert.equal(/^databases:/m.test(yaml),false);assert.match(yaml,/- key: DATABASE_URL\s+sync: false/);assert.match(yaml,/- key: DATABASE_SSL\s+value: require/);assert.match(yaml,/- key: TRACKSHIP_IDENTITY_KEY\s+sync: false/);
});
