// Additive migration. Call inside db.withRequest('POST', ...).
// No production routes are mounted by this first implementation section.
export async function migrateBidding(db) {
 await db.exec(`
 CREATE TABLE IF NOT EXISTS shipment_bidding (
  shipment_id TEXT PRIMARY KEY REFERENCES shipments(id),
  sender_id TEXT NOT NULL,
  recommended_kobo INTEGER NOT NULL CHECK(recommended_kobo > 0),
  status TEXT NOT NULL CHECK(status IN ('open','locked')),
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
 );
 CREATE TABLE IF NOT EXISTS shipment_offers (
  id TEXT PRIMARY KEY,
  shipment_id TEXT NOT NULL REFERENCES shipment_bidding(shipment_id),
  carrier_id TEXT NOT NULL REFERENCES rider_profiles(id),
  amount_kobo INTEGER NOT NULL CHECK(amount_kobo > 0),
  status TEXT NOT NULL CHECK(status IN ('pending','accepted','rejected')),
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE(shipment_id,carrier_id)
 );
 CREATE INDEX IF NOT EXISTS shipment_offers_by_shipment ON shipment_offers(shipment_id,status);
 CREATE TABLE IF NOT EXISTS shipment_agreements (
  id TEXT PRIMARY KEY,
  shipment_id TEXT NOT NULL UNIQUE REFERENCES shipment_bidding(shipment_id),
  offer_id TEXT NOT NULL UNIQUE REFERENCES shipment_offers(id),
  sender_id TEXT NOT NULL,
  carrier_id TEXT NOT NULL REFERENCES rider_profiles(id),
  total_kobo INTEGER NOT NULL CHECK(total_kobo > 0),
  commission_bps INTEGER NOT NULL CHECK(commission_bps >= 0 AND commission_bps <= 10000),
  commission_kobo INTEGER NOT NULL CHECK(commission_kobo >= 0 AND commission_kobo <= total_kobo),
  currency TEXT NOT NULL CHECK(currency = 'NGN'),
  accepted_at INTEGER NOT NULL
 );
 CREATE TABLE IF NOT EXISTS agreement_allocations (
  id TEXT PRIMARY KEY,
  agreement_id TEXT NOT NULL REFERENCES shipment_agreements(id),
  leg TEXT NOT NULL CHECK(leg IN ('pickup','carrier','lastmile')),
  beneficiary_id TEXT NOT NULL REFERENCES rider_profiles(id),
  amount_kobo INTEGER NOT NULL CHECK(amount_kobo > 0),
  UNIQUE(agreement_id,leg)
 );`);
}
