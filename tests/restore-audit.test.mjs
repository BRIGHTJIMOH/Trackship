import {test} from 'node:test';import assert from 'node:assert/strict';
import {compareRestoreAudits} from '../server/restore-audit.mjs';
const report=()=>({format:'sendrack-restore-audit-v1',tables:{vendor_accounts:{rowCount:2,sha256:'abc',columns:[]},rider_profiles:{rowCount:1,sha256:'rider',columns:[]},shipments:{rowCount:3,sha256:'def',columns:[]}},sequences:{},schemaSha256:'same-schema',identity:{verified:true}});
test('restore comparison requires exact account/shipment contents and a verified existing identity key',()=>{
 const source=report(),target=report();assert.equal(compareRestoreAudits(source,target).readyForCutover,true);
 target.tables.shipments.sha256='changed';assert.equal(compareRestoreAudits(source,target).matches,false);
 target.tables.shipments.sha256='def';target.identity.verified=false;assert.equal(compareRestoreAudits(source,target).readyForCutover,false);
});
test('restore comparison catches missing records, extra tables and sequence drift',()=>{
 for(const mutate of [r=>r.tables.vendor_accounts.rowCount--,r=>delete r.tables.shipments,r=>r.tables.other={rowCount:0},r=>r.sequences.id={last_value:'100',is_called:true}]){const target=report();mutate(target);assert.equal(compareRestoreAudits(report(),target).readyForCutover,false);}
});
