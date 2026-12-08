import {createHash} from 'node:crypto';
import {sharedRequestLimits} from './request-controls.mjs';
const hash=s=>createHash('sha256').update(s).digest('hex');
const fail=(message,status=400)=>{throw Object.assign(Error(message),{status});};
export async function locationSnap(db,{owner,rider,job,body,features,env}){
 await db.exec('CREATE TABLE IF NOT EXISTS location_snaps(shipment_id TEXT NOT NULL,kind TEXT NOT NULL,sender TEXT NOT NULL,lat REAL NOT NULL,lng REAL NOT NULL,accuracy REAL NOT NULL,created BIGINT NOT NULL,PRIMARY KEY(shipment_id,kind,sender));CREATE INDEX IF NOT EXISTS location_snaps_expiry ON location_snaps(created)');
 const limit=await sharedRequestLimits(db,env);
 return async(req,path,send)=>{
  const match=path.match(/^\/api\/(v3\/(shipments|jobs)|track)\/([a-f0-9-]+)\/location-snap$/);if(!match)return false;
  if(!['GET','POST'].includes(req.method)){send(405,{error:'Method not allowed.'});return true;}
  let row,s,role,who,leg;
  if(match[2]==='shipments'){who=await owner(req);if(!who)fail('Sign in to your vendor account.',401);row=await db.prepare('SELECT payload FROM shipments WHERE id=? AND owner=?').get(match[3],who);role='vendor';}
  else if(match[2]==='jobs'){who=await rider(req);const item=await job(match[3]);s=item.s;leg=item.leg;role='rider';if(!who?.id||s.actors?.[leg]?.id!==who.id||!['vendor',leg].includes(s.custodian))fail('Only the currently assigned rider can view this pin.',403);}
  else{if(!/^[a-f0-9]{64}$/.test(match[3]))fail('Delivery not found.',404);row=await db.prepare('SELECT payload FROM shipments WHERE public_hash=?').get(hash(match[3]));role='recipient';}
  s=s||(row?JSON.parse(row.payload):null);if(!s||s.testRemoval)fail('Delivery not found.',404);
  const enabled=(await features.read()).locationSnap===true;
  if(req.method==='GET'&&!enabled){send(200,{enabled:false,pins:[]});return true;}
  if(!enabled)fail('Location Snap is not enabled.',403);
  if(s.workflowVersion!==3||['Delivered','Cancelled'].includes(s.status))fail('Location Snap is closed for this delivery.',409);
  const read=async()=>{
   const pins=await db.prepare('SELECT kind,sender,lat,lng,accuracy,created FROM location_snaps WHERE shipment_id=? AND created>? ORDER BY created DESC').all(s.id,Date.now()-86400000);
   if(role==='recipient')return {enabled:true,canShare:true,sharedAt:Number(pins.find(p=>p.sender==='recipient')?.created||0)};
   const visible=role==='rider'?pins.filter(p=>p.kind==='pickup'?leg==='pickup':s.deliveryType==='intrastate'||leg==='lastmile'):pins;
   return {enabled:true,canShare:role==='vendor',pins:visible.map(p=>({...p,created:Number(p.created),own:role==='vendor'&&p.sender==='vendor'}))};
  };
  if(req.method==='GET'){send(200,await read());return true;}
  if(role==='rider')fail('Riders receive Location Snap pins; they cannot change them.',403);
  const input=await body(req,2048),kind=role==='recipient'?'delivery':input.kind;
  if(!['pickup','delivery'].includes(kind))fail('Choose pickup or delivery.');
  if(input.remove!==true&&!await limit(req,'location-snap:'+s.id+':'+role,6,60000))fail('Too many pin changes. Please wait a minute.',429);
  // Recheck settings/custody within the transaction so a completed delivery cannot receive a late fix.
  await db.exec('BEGIN IMMEDIATE');try{
   const current=await db.prepare('SELECT payload FROM shipments WHERE id=?'+(db.kind==='postgres'?' FOR UPDATE':'')).get(s.id),fresh=current?JSON.parse(current.payload):null;
   if(!fresh||fresh.testRemoval||['Delivered','Cancelled'].includes(fresh.status))fail('Location Snap is closed for this delivery.',409);
   if((await features.read()).locationSnap!==true)fail('Location Snap is not enabled.',403);
   await db.prepare('DELETE FROM location_snaps WHERE created<?').run(Date.now()-86400000);
   if(input.remove===true){await db.prepare('DELETE FROM location_snaps WHERE shipment_id=? AND kind=? AND sender=?').run(s.id,kind,role);}
   else{
    if(input.consent!==true)fail('Confirm sharing this location with your delivery participants.');
    if(!Number.isFinite(input.lat)||input.lat< -90||input.lat>90||!Number.isFinite(input.lng)||input.lng< -180||input.lng>180)fail('A valid location is required.');
    if(!Number.isFinite(input.accuracy)||input.accuracy<0||input.accuracy>1000)fail('Location accuracy is too low. Try again outdoors.');
    if(!Number.isFinite(input.capturedAt)||Math.abs(Date.now()-input.capturedAt)>120000)fail('This location preview has expired. Capture it again.');
    await db.prepare('INSERT INTO location_snaps(shipment_id,kind,sender,lat,lng,accuracy,created) VALUES(?,?,?,?,?,?,?) ON CONFLICT(shipment_id,kind,sender) DO UPDATE SET lat=excluded.lat,lng=excluded.lng,accuracy=excluded.accuracy,created=excluded.created').run(s.id,kind,role,input.lat,input.lng,input.accuracy,Date.now());
   }
   await db.exec('COMMIT');
  }catch(e){await db.exec('ROLLBACK');throw e;}
  send(200,await read());return true;
 };
}
