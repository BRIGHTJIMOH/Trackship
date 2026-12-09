import {openDatabase} from '../server/database.mjs';
import {migrateBidding} from '../server/bidding/schema.mjs';
if(!process.argv.includes('--apply')){
 console.log('Additive bidding migration: shipment_bidding, shipment_offers, shipment_agreements, agreement_allocations.');
 console.log('No changes made. Set the intended database environment privately and rerun with --apply.');
}else{
 const db=await openDatabase({env:process.env,dataDir:process.env.DATA_DIR||'.data'});
 try{
  await db.withRequest('POST',async()=>{
   await db.exec('BEGIN IMMEDIATE');
   try{await migrateBidding(db);await db.exec('COMMIT');}catch(error){await db.exec('ROLLBACK');throw error;}
  });
  console.log('Bidding tables created. Existing shipments/payments preserved. No bidding routes enabled.');
 }finally{await db.close();}
}
