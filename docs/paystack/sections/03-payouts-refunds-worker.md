# Section 3: payouts, refunds, BullMQ and owner payment reporting

Repository: https://github.com/BRIGHTJIMOH/Trackship
Branch: feature/paystack-backend-2026-12-09

This continues the existing Node.js/SQL implementation. No NestJS/Prisma rewrite, customer wallet, escrow promise, live deployment or new APK is included. The new transfer/refund code is exercised with fake Paystack responses. The BullMQ runner is separately tested with real local Redis. PostgreSQL multi-instance financial concurrency and actual Paystack test-dashboard behavior still require staging acceptance.

## Exact complete files

New:
- server/payments/schema.mjs — additive payout/refund/webhook-receipt/durable-job tables.
- server/payments/service.mjs — eligibility, refund reservation, SQL work leases, retries and reconciliation.
- server/payments/http.mjs — owner-only refund and financial movement endpoints.
- server/payments/mode.mjs — test/live environment gating.
- server/payments/queue.mjs — BullMQ recurring sweep and consumer.
- server/payments/worker.mjs — standalone worker process, Redis connection and shutdown.
- tests/payment-operations.test.mjs — financial failure and authorization tests.
- tests/payment-queue.mjs — explicit real Redis integration runner.

Updated:
- server/providers.mjs — Paystack create/refund lookup adapter methods.
- server/operations.mjs — delivery-confirmed payout staging, signed webhook wake-ups and admin routing.
- server/server.mjs — exposes the initialized payment service to the worker process.
- server/bidding/http.mjs — separate opt-in live gate replaces Section 2's hard test-only restriction.
- server/migrate-sqlite.mjs — preserves the four financial operation tables during database imports.
- package.json — worker:payments and test:payments commands.
- .env.example — placeholder-only payment/Redis switches.

## Start on staging: exact steps

1. Check out feature/paystack-backend-2026-12-09 and pull the latest changes. Preserve private configuration and unrelated local edits.
2. Use Node.js 24+. From the repository root run npm ci.
3. Use a separate staging PostgreSQL database and Redis instance. Set DATABASE_URL and DATABASE_SSL privately, retaining the same identity-encryption key for existing encrypted test identities. Do not copy production users into isolated tests.
4. Set PAYSTACK_SECRET_KEY to the TEST secret privately on BOTH the API service and payment worker. Set TRACKSHIP_PUBLIC_URL to the staging API HTTPS origin. Never put a secret in Git, screenshots, browser code, an APK or chat.
5. Set SENDRACK_BIDDING_ENABLED=true, SENDRACK_PAYMENT_JOBS_ENABLED=true and SENDRACK_PAYMENTS_LIVE_ENABLED=false on staging. Set SENDRACK_COMMISSION_BPS to the agreed commission (1000 is 10%). Keep TRACKSHIP_ENABLE_PAYOUTS=false: that older flag belongs to the legacy payout path; bidding payouts use the new gated worker.
6. Configure REDIS_URL privately for the worker. The worker needs the SAME database, provider mode, commission configuration and identity settings as the API. Use private Redis networking/TLS as appropriate. Never share a production Redis test prefix for destructive testing.
7. Start the API with npm start. Startup performs the additive schema upgrades. No table, user or payment reset is required.
8. In a SEPARATE service/process, from the same source revision run npm run worker:payments. This process does not expose another HTTP port. Both services must use the same database. Redis is a dispatcher; the SQL job table is the durable source of work. Redis outages delay processing; they do not erase payout/refund reservations.
9. In Paystack TEST mode register https://<staging-api-origin>/api/payments/webhook and the /payment-return callback. Confirm Transfers/test bank-recipient support. Use Paystack's documented test instruments, not real customer funds.
10. Through the existing rider payout-account endpoint, register each approved handler's bank recipient IN THE SAME provider mode. Recipient codes copied from a different mode must not be assumed valid. A payout without approved identity/current recipient details is recorded as blocked; this section has no automatic blocked-payout retry button.
11. Exercise the Section 2 offer/checkout flow, then complete the existing authenticated custody/OTP delivery sequence. Delivering a paid negotiated shipment stages the beneficiary payouts in the SAME database transaction as delivery confirmation and earnings creation.
12. Sign in as the owner and inspect the admin endpoints below. There is no new admin UI page in this section; the endpoints are ready for the console frontend to consume.
13. Keep production and the live gate unchanged until acceptance is complete. No APK signing/package changes are required for backend verification.

## What triggers a payout

A negotiated shipment must be Delivered, paid, and linked to the correct immutable agreement/payment. Every earning must match its agreed beneficiary, leg, mode and amount, and allocations plus commission must equal the gross charge. Beneficiaries must remain active/approved with the same saved recipient code at submission. Any refund record blocks payout.

The worker submits Paystack Transfers from the merchant's available Paystack balance. This is NOT an escrow release and does not imply Paystack has held a specific customer's money. Merchant settlement timing, working capital, Paystack transaction/transfer fees and sufficient balance must be planned separately. Commission is the configured gross allocation; Paystack fees are not automatically deducted from recipient allocations by this implementation.

Each leg has a unique earning and payout reference. The current one-operator interstate policy may therefore produce three leg transfers to the same recipient; it never pays the full shipment amount three times. Transfer fees should be considered before commercial rollout. Consolidation into one operator transfer would require a separate allocation-aware design.

## Refund endpoint

POST /api/admin/payments/:reference/refunds

Requires an owner session cookie and X-CSRF-Token from the existing admin login. Regional sessions and the legacy operator Bearer token cannot call this endpoint.

Body:
{"requestKey":"refund-order-001","amountKobo":100000,"reason":"Sender cancelled before dispatch"}

Returns HTTP 202 with the persisted refund record. This means REQUESTED, not successfully refunded. Repeating an identical requestKey returns the same record; changing its reference/amount/reason returns 409.

Only a verified paid payment in the active environment can be refunded automatically here. The parcel must still be unassigned with the sender, in Created or Cancelled status, and have no payout records. The request atomically cancels the shipment and reserves the refund amount. Total nonfailed refund reservations cannot exceed the original payment. Partial refunds are supported, but the delivery is cancelled as soon as a refund is requested. In-transit/delivered refunds, chargebacks, refund approvals and dispute workflows remain manual operations; there is no unsafe override endpoint.

A failed provider lookup or unknown response must never be interpreted as proof that a refund or transfer did not happen. Refund creation has no assumed Paystack idempotency guarantee: if its response is lost before the provider ID is stored, the record goes to review and the worker does NOT create another refund. An owner must reconcile it in Paystack before further action. A known provider refund ID is polled using GET /refund/:id.

## Financial transparency endpoint

GET /api/admin/payment-movements?limit=30&offset=0&kind=payout&mode=test

Owner session required. Optional kind: payment/payout/refund. Optional mode: test/live. limit: 1..100. Returns currency, movements, nextOffset, workerEnabled and up to 30 jobs needing review. Each movement contains kind, reference, shipment_id, integer amount_kobo, mode, status and creation time.

This is operational gross payment/payout/refund reporting, not a bank settlement statement, wallet balance or a complete accounting ledger. Provider fees, commissions as separate postings, disputes, bank settlement matching and audit exports require a future accounting/reconciliation layer. Status changes are reflected on the corresponding movement record; they are not additional money movements.

## Webhooks, jobs and timeouts

The existing endpoint validates x-paystack-signature with HMAC-SHA512 over the RAW request body before recording evidence or processing events. Raw payloads, signatures and secrets are not persisted in the new receipt table. An exact payload hash deduplicates audit receipts. Financial correctness uses unique payment/transfer/refund identities and server-to-server verification, not an assumption that every webhook body has a globally unique event ID.

Signed transfer events wake the existing payout job; transfer.reversed rechecks a previously paid transfer and changes its earning to review if verified reversed. The implementation does not automatically send replacement money after a reversal. Signed refund events wake records with a known provider refund ID. Duplicate webhooks may trigger another read, but cannot create a duplicate refund or payout.

BullMQ schedules a sweep every five seconds. SQL work items have deterministic IDs, durable due dates, attempt counts and 60-second work leases. A new process can reclaim expired leases. Provider calls happen outside database transactions/locks; the submitting state is persisted BEFORE any call that could move money.

- Success payment evidence must match reference, NGN amount and test/live domain before funding.
- Verified failed/abandoned payments are recorded as such. This section does not automatically open another charge; the sender must not be silently charged again. A fresh-payment-attempt UI/API remains separate work.
- Uncertain payments stay unconfirmed. Pending/unknown work retries with bounded exponential delay, up to 12 attempts; unresolved work goes to review. A still-pending payment older than 24 hours also goes to review. A timeout is not treated as proof that no payment occurred.
- Transfer response loss triggers verification of the SAME transfer reference, never an automatic second transfer.
- Explicit failed/reversed transfers remain failed/review; replacement transfer approval is manual.
- Refunds with a known ID are polled. Unknown refund-creation outcomes require review, never an automatic second creation request.

## Test and live modes

A matching secret key selects test or live provider mode. By default, live bidding/payment jobs are blocked. Live processing additionally requires SENDRACK_PAYMENTS_LIVE_ENABLED=true, while bidding and worker switches must also be enabled for their respective operations. No live flag was enabled here.

Before setting it on production: obtain Paystack business approval for the marketplace/transfer model, confirm balance/settlement/fees, verify test payments/webhooks/refunds/transfers and Android return-to-app behavior, test PostgreSQL concurrency, provision production Redis/worker monitoring and establish a manual review procedure. Keep test and live deployments/data/recipient codes separate. The live gate is a configuration control, not proof these checks have happened.

## Verification commands

npm run test:payments
npm test

For real queue integration with a locally installed Redis binary:
REDIS_SERVER_BIN=/absolute/path/to/redis-server node tests/payment-queue.mjs

The runner starts a private temporary Redis UNIX socket, tests BullMQ scheduler consumption, then stops it. It never flushes or connects to your configured production Redis.

For PostgreSQL: set SENDRACK_TEST_POSTGRES_URL to an isolated disposable TEST database before running the suites. The existing fixture creates/drops separate schemas. Do not point test fixtures at production.
