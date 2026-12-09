export async function migratePaymentOperations(db){
 await db.exec(`
 CREATE TABLE IF NOT EXISTS payment_payouts(
  id TEXT PRIMARY KEY,earning_id TEXT NOT NULL UNIQUE,shipment_id TEXT NOT NULL,payment_reference TEXT NOT NULL,
  beneficiary_id TEXT NOT NULL,recipient_code TEXT NOT NULL,amount_kobo INTEGER NOT NULL CHECK(amount_kobo>0),
  mode TEXT NOT NULL,status TEXT NOT NULL,reference TEXT NOT NULL UNIQUE,provider_code TEXT,created INTEGER NOT NULL,updated INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS payment_refunds(
  id TEXT PRIMARY KEY,payment_reference TEXT NOT NULL,shipment_id TEXT NOT NULL,amount_kobo INTEGER NOT NULL CHECK(amount_kobo>0),
  request_key TEXT NOT NULL UNIQUE,reason TEXT NOT NULL,mode TEXT NOT NULL,status TEXT NOT NULL,provider_id TEXT,created INTEGER NOT NULL,updated INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS payment_webhook_receipts(
  event_key TEXT PRIMARY KEY,event_type TEXT NOT NULL,payload_hash TEXT NOT NULL,created INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS payment_jobs(
  id TEXT PRIMARY KEY,kind TEXT NOT NULL,entity_id TEXT NOT NULL,status TEXT NOT NULL,due INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,lease_until INTEGER NOT NULL DEFAULT 0,last_code TEXT,created INTEGER NOT NULL);
 CREATE INDEX IF NOT EXISTS payment_jobs_due ON payment_jobs(status,due);
 `);
}
