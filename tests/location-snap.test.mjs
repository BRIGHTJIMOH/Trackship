import test from 'node:test';import assert from 'node:assert/strict';import {riderProfile} from './admin-fixture.mjs';import {snapFixture} from './location-snap-fixture.mjs';

test('Location Snap defaults off, requires explicit consent, protects exact pins and never changes shipment custody',async()=>{
 const {f,v,r,s,vp,rp,pp}=await snapFixture();try{const admin=await f.login(),other=await f.account('rider',{...riderProfile,phone:'08077778888'}),pin={kind:'pickup',lat:11.08,lng:7.72,accuracy:12,capturedAt:Date.now(),consent:true};
 assert.equal((await(await f.api('/api/mobile-features')).json()).locationSnap,false);assert.equal((await f.api(vp,pin,{token:v.token})).status,403);assert.equal((await f.api(pp,{...pin,kind:'delivery'})).status,403);assert.equal((await f.api(vp)).status,401);
 assert.equal((await f.api('/api/admin/mobile-features',{revision:0,bulkShipments:false,receiveParcel:false,locationSnap:true},admin)).status,200);
 assert.equal((await f.api(rp,undefined,{token:other.token})).status,403);assert.equal((await f.api(vp,{...pin,consent:false},{token:v.token})).status,400);assert.equal((await f.api(vp,{...pin,accuracy:1001},{token:v.token})).status,400);assert.equal((await f.api(vp,{...pin,capturedAt:Date.now()-130000},{token:v.token})).status,400);
 assert.equal((await f.api(vp,pin,{token:v.token})).status,200);assert.equal((await f.api(pp,{...pin,lat:11.09,lng:7.73})).status,200);
 const received=await(await f.api(rp,undefined,{token:r.token})).json();assert.equal(received.pins.length,2);assert.equal(received.pins.find(p=>p.sender==='recipient').kind,'delivery');assert.equal(received.pins.find(p=>p.sender==='recipient').lat,11.09);
 const tracking=await(await f.api('/api/track/'+s.publicToken)).json();assert.equal(JSON.stringify(tracking).includes('11.09'),false);const publicSnap=await(await f.api(pp)).json();assert.equal('pins'in publicSnap,false);assert.equal('lat'in publicSnap,false);assert.ok(publicSnap.sharedAt);
 assert.equal((await f.api(rp,pin,{token:r.token})).status,403);assert.deepEqual(JSON.parse((await f.server.database.prepare('SELECT payload FROM shipments WHERE id=?').get(s.id)).payload),s);
 assert.equal((await f.api(pp,{remove:true})).status,200);assert.equal((await(await f.api(rp,undefined,{token:r.token})).json()).pins.length,1);
 await f.api('/api/admin/mobile-features',{revision:1,bulkShipments:false,receiveParcel:false,locationSnap:false},admin);assert.deepEqual(await(await f.api(rp,undefined,{token:r.token})).json(),{enabled:false,pins:[]});assert.equal((await f.api(vp,pin,{token:v.token})).status,403);
 // Older console clients must not accidentally clear the new toggle.
 await f.api('/api/admin/mobile-features',{revision:2,bulkShipments:false,receiveParcel:false,locationSnap:true},admin);await f.api('/api/admin/mobile-features',{revision:3,bulkShipments:true,receiveParcel:false},admin);assert.equal((await(await f.api('/api/mobile-features')).json()).locationSnap,true);
 await f.server.database.prepare('UPDATE location_snaps SET created=?').run(Date.now()-86400001);assert.equal((await(await f.api(rp,undefined,{token:r.token})).json()).pins.length,0);
 s.status='Delivered';await f.server.database.prepare('UPDATE shipments SET payload=? WHERE id=?').run(JSON.stringify(s),s.id);assert.equal((await f.api(pp,pin)).status,409);
 }finally{await f.close();}
});
