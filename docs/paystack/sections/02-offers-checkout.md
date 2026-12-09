> Section 3 adds a separate default-off live-mode gate and the payment worker. Follow Section 3 for current rollout settings; the test-only restriction described below applies to the Section 2 revision.

# Section 2: authenticated offers and locked-price checkout

Branch: feature/paystack-backend-2026-12-09

## Scope and rollout status

The existing Node.js backend now mounts authenticated bidding endpoints and links accepted agreements to the existing Paystack checkout/verification flow. Bidding is OFF by default. Explicitly enabling it requires a configured TEST-mode provider and a configured delivery route. This is staging functionality: live bidding is blocked until the payout/refund worker section is complete. No production deployment or real payment was performed.

This section does not add mobile bidding screens or build an APK. The existing checkout endpoints remain usable by the existing app for non-bidding deliveries. A developer/test client can exercise the new sequence on staging.

Current policy is one selected end-to-end operator responsible for every delivery leg. For interstate shipments, the same selected account is allocated pickup, carrier and lastmile; custody checkpoints are still separate. Different operators per leg, carrier organisations, bidding amendments/withdrawals and carrier discovery UI are not implemented. Do not advertise multi-provider negotiated deliveries until that allocation/consent flow exists.

## Files and exact locations

New:
- server/bidding/http.mjs — authentication adapter, feature gate, bounded offer listing, trusted server allocations and acceptance callback.
- server/bidding/guards.mjs — payment price/fee and dispatch beneficiary checks.
- tests/bidding-http.test.mjs — real local HTTP server tests with fake Paystack, including interstate allocation.

Updated:
- server/bidding/service.mjs — transactional acceptance hook, eligibility recheck and server-computed allocation callback.
- server/operations.mjs — endpoint mounting, payment linkage/verification, agreement checks and dispatch guard.
- server/market.mjs — nearby-board acceptance respects the selected beneficiary.
- server/migrate-sqlite.mjs — carries all four new bidding tables into PostgreSQL imports.
- tests/admin-fixture.mjs — allows explicit environment overrides in isolated tests.
- .env.example — placeholder-only staged feature configuration.

## Setup: developer steps from repository root

1. Check out feature/paystack-backend-2026-12-09 and pull the latest files. Preserve private environment files and existing edits. Do not replace the production branch.
2. Use Node.js 24+. Run npm ci if dependencies are missing.
3. Configure the staging database and existing authentication/identity settings privately. Keep production data separate.
4. Add PAYSTACK_SECRET_KEY with your test-mode key in the backend environment. Never paste it into source, chat, app code or the public frontend.
5. Set TRACKSHIP_PUBLIC_URL to the staging HTTPS origin, SENDRACK_BIDDING_ENABLED=true and SENDRACK_COMMISSION_BPS to the agreed business commission. 1000 is 10%; it is a configurable example, not a declared commercial rate. Keep TRACKSHIP_ENABLE_PAYOUTS=false.
6. Run npm test. PostgreSQL tests require an isolated SENDRACK_TEST_POSTGRES_URL and should pass before rollout.
7. Start the staging backend with npm start. The additive bidding migration and payment column additions run on startup through the existing server initialization path. No separate manual migration is required for section 2. Database import tooling preserves the new tables.
8. Use signed-in staging vendor and approved handler accounts. The handler must have confirmed today's configured route, correct direction, a matching vehicle/pickup area and remaining capacity. Configure these through existing admin/rider route flows first.
9. Follow the API sequence below. Register the staging webhook in Paystack test mode as /api/payments/webhook. The callback is /payment-return.
10. Leave production bidding disabled. Do not rebuild or re-sign the app for these backend tests.

## API sequence

Send Authorization: Bearer <the signed-in account token> and Content-Type: application/json. The server derives identities; body fields claiming a sender/carrier identity or allocation are not trusted.

1. Vendor creates a shipment through the existing POST /api/v3/shipments, using a configured routeId. Retain its id.
2. Vendor POST /api/v3/shipments/:id/bidding with {"recommendedKobo":1000000,"expiresAt":<future Unix milliseconds within seven days>}.
3. Approved route-eligible carrier POST /api/v3/shipments/:id/offers with {"amountKobo":1200000,"expiresAt":<future Unix milliseconds no later than bidding expiry>}.
4. Vendor GET /api/v3/shipments/:id/offers lists at most 100 offers with carrier display name and price, excluding phones/bank details. A carrier calling the same endpoint only sees their own offer. This section has no carrier shipment-discovery endpoint.
5. Vendor POST /api/v3/shipments/:id/offers/:offerId/accept with {}. Returns {agreement: ...}. Selection locks price, commission and allocations atomically, then updates the shipment payment amount and fees inside that transaction. Retrying the same selection returns the original agreement without changing the commission.
6. Vendor POST /api/v3/shipments/:id/pay with {"email":"payer@example.com"}. Returns authorizationUrl, reference and mode. Open authorizationUrl to complete Paystack test checkout. No amount field from this request can change the charge.
7. Vendor POST /api/v3/shipments/:id/verify-payment with {} after returning to the app. Signed Paystack webhooks also verify payment independently.
8. The selected handler uses the existing delivery acceptance/handoff APIs. Both nearby-board and private-token acceptance enforce the selected beneficiary for bidding shipments. Test-dispatch cannot skip selecting an offer. Another handler cannot claim a reserved leg even after payment.

Accepting the offer and starting payment are two requests. A failed checkout initialization leaves the agreement locked so the client can safely retry checkout; it does not silently reopen bidding or change the price.

Prices are integer kobo. For example, 1200000 is NGN 12,000. Commission is floored to integer kobo. The remaining amount is allocated in the original route's leg proportions; the last leg receives any rounding remainder so the total always balances. Zero-value leg allocations are rejected. An expired or newly ineligible offer cannot be selected.

## Payment records and payout boundary

Existing payments now have agreement_id, payer_id (the existing shipment owner key), currency and verified_at columns. Provider metadata includes shipment_id and agreement_id for negotiated checkout. Checkout amount and fee allocations are checked against the immutable agreement. Existing non-bidding payments retain their previous behavior.

This section does not enable live payouts for bidding shipments: the legacy automatic payout function explicitly skips them. Test-funded delivery earnings remain marked as test. Payout/refund jobs, admin movement reporting and a live-readiness review belong to section 3. No wallet, customer balance or escrow product is added.

Disabling the bidding flag stops new bidding API operations but does not erase agreements. Price and dispatch guards continue to apply. Existing test-mode accepted agreements can still be verified/paid; moving the backend to a live Paystack key blocks their bidding checkout.

## Validation

- node --test --test-isolation=none tests/bidding.test.mjs tests/bidding-http.test.mjs
- npm test

HTTP tests use a local server/database and fake provider transport. They cover locked-price checkout, identity spoof attempts, ownership, competing-handler dispatch, route availability changes, private offer visibility, the off switch and three-leg integer rounding. They do not substitute for PostgreSQL concurrency tests, Paystack sandbox dashboard checks or physical Android checkout testing.
