# Section 1: bidding database and immutable agreement service

This section adds complete server modules to the EXISTING Node.js/SQL backend. It does not introduce NestJS or Prisma, replace the app, enable bidding in the APK, mount HTTP endpoints, move money or deploy production. Checkout integration comes in section 2; do not expose these internal methods as routes before authentication, dispatch and checkout guards are connected.

## Exact files

- server/bidding/schema.mjs — additive, repeatable SQLite/PostgreSQL-compatible migration.
- server/bidding/service.mjs — internal open, offer and accept operations.
- scripts/migrate-bidding.mjs — explicit migration runner; no write without --apply.
- tests/bidding.test.mjs — local/test-database verification.

Run commands from the repository root. Use Node.js 24 or newer.

1. Check out feature/paystack-backend-2026-12-09 and pull the latest changes.
2. Run npm ci if dependencies are not installed.
3. Run node --test --test-isolation=none tests/bidding.test.mjs.
4. To inspect the migration without changing anything: node scripts/migrate-bidding.mjs.
5. On a backed-up STAGING database only, configure DATABASE_URL and DATABASE_SSL privately in the environment, then run node scripts/migrate-bidding.mjs --apply. Without DATABASE_URL it uses development SQLite at DATA_DIR or .data; production requires PostgreSQL.
6. Stop here. No app rebuild, server restart or payment activation is required to review this section.

Use SENDRACK_TEST_POSTGRES_URL pointing at an isolated TEST PostgreSQL database to run tests against PostgreSQL; the fixture creates/drops a temporary schema. Otherwise they run against a temporary SQLite database. Never use the production database for test fixtures.

## Internal contract

Create createBiddingService(db, {commissionBps: 1000}) in trusted server code. Commission configuration is explicitly injected; the HTTP wiring will read/validate the private environment setting in the next section. 1000 basis points is 10%, only an illustrative default, not a live commercial commitment.

- open({shipmentId, senderId, recommendedKobo, expiresAt}) opts a new unpaid, unassigned shipment into bidding.
- offer({shipmentId, carrierId, amountKobo, expiresAt}) submits one immutable offer per carrier. To accept the recommendation, submit that same amount. Amounts must be integer kobo; this section caps them at NGN 1,000,000. Offer amendments/withdrawals are not implemented.
- accept({shipmentId, senderId, offerId, allocations}) atomically creates the agreement and freezes price/commission/allocations, marks the winner accepted and other offers rejected. Retrying the same selection returns the original agreement; a competing selection returns 409.

senderId currently corresponds to shipments.owner (the existing owner/session key), not vendor_accounts.id. carrierId is rider_profiles.id, covering the existing rider/handler account model. HTTP adapters must derive these identities from validated sessions, not request JSON. The current carrier model is an individual handler; corporate carrier organisations are not introduced here.

Allocations must be created by trusted dispatch policy, not copied from sender input. Each item is {leg, beneficiaryId, amountKobo}; allowed legs are pickup/carrier/lastmile, each appearing at most once. Beneficiaries must be approved active handlers. Allocations must include the winning carrier, and their sum plus commission must equal the total. A full interstate allocation policy and beneficiary consent/assignment must be wired before rollout. There is no default promise of two separate full-fee payouts.

The migration stores expiry timestamps; methods reject expired bids synchronously. BullMQ expiry jobs and payment tables/extensions follow later. Price immutability is enforced through the service contract: there is no agreement update operation. A privileged database administrator can still edit rows directly; this is not a cryptographic or database-trigger tamper-proof ledger.

The agreement does NOT yet rewrite shipment fee JSON, start Paystack checkout, assign custody, notify riders or publish bidding to the existing nearby dispatch board. This deliberate staging avoids mixing two incompatible acceptance flows. Section 2 must atomically connect agreed fees and identity/route eligibility and prevent legacy checkout/dispatch bypass before exposing bidding. Existing shipment flows remain operational.

## Failure behaviour

Invalid amounts/allocations: 400. Unknown or unauthorised shipment: 404. Expired/locked/already-funded shipment: 409. Suspended or unapproved handler: 403. All agreement, allocation and winner-status writes share one database transaction. Concurrent writers use the existing request-scope serialization and PostgreSQL shipment row locks. Never call the service inside an already-open transaction.
