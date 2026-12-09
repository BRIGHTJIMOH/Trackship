# Paystack backend handover

Repository: https://github.com/BRIGHTJIMOH/Trackship
Review branch: feature/paystack-backend-2026-12-09
Base: 0a46dd00d4bdc0f5effe89b3159c60eb18190e28 (includes the separate default-off Location Snap work).

## Supported scope

The existing mobile app's per-shipment Paystack checkout is implemented in server/providers.mjs and server/operations.mjs. This change strengthens provider response handling and checkout redirect validation, and tests the actual HTTP adapter and payment evidence checks. Package ID, signing configuration and mobile version are unchanged. This is not a new APK release or a production activation.

Wallet Add money / bank balances use the separate mock wallet architecture. This checkout does NOT credit those wallets, provision dedicated virtual accounts or enable automatic live withdrawals. Never turn on the mock funding routes in production or describe sample balances as real funds.

## Configure privately on the existing backend

1. In the Paystack dashboard select TEST mode for initial integration testing. Use a separate staging backend/database for tests; do not switch a live backend's mode just to test.
2. Bind PAYSTACK_SECRET_KEY to the matching sk_test_... secret in the backend's private environment. Never put it in Git, chat, the APK, admin JavaScript or public website settings.
3. Configure TRACKSHIP_PUBLIC_URL to the externally reachable HTTPS backend origin, or use the existing Render RENDER_EXTERNAL_URL fallback. The callback is /payment-return on that origin.
4. Configure Paystack's webhook URL as https://<backend-origin>/api/payments/webhook in the matching dashboard mode. Paystack signs the raw request with HMAC-SHA512 using the same secret key. A public key is not needed for the backend-hosted checkout approach.
5. Preserve the existing database, identity key, package ID and signing files. Keep TRACKSHIP_ENABLE_PAYOUTS=false unless transfers have been separately reviewed and approved for rollout. Leave Location Snap off.
6. Deploy this reviewed revision to a staging backend first. No secrets were available in the implementation workspace; no real Paystack API call or live deployment was performed here.

## Mobile API contract

All shipment payment routes require the owning vendor/workspace Bearer token.

- POST /api/v3/shipments/:id/pay with {"email":"payer@example.com"} returns authorizationUrl, reference and mode. Amount and currency come from the stored shipment, never this request. Repeated requests reuse the reference and cached checkout URL.
- Open authorizationUrl in the existing checkout flow. A browser redirect is not payment proof.
- POST /api/v3/shipments/:id/verify-payment with {} checks Paystack server-to-server and returns payment only after the transaction's successful status, reference, provider ID, NGN amount and test/live domain match the stored record.
- POST /api/payments/webhook handles signed charge.success and existing transfer events. Charge webhooks are reverified against Paystack; webhook amounts alone cannot mark a shipment paid. Duplicate confirmation is safe.
- GET /api/capabilities exposes provider readiness/mode, not the secret.

## Acceptance checks before live activation

Use Paystack's documented test checkout instruments on staging. Test a successful payment, failed/abandoned checkout, refresh/retry without duplicate charge initialization, webhook delivery/replay, invalid signature and account ownership denial. Verify that a shipment becomes funded exactly once and that amount/currency/environment mismatch never marks it paid. Test the installed Android return-to-app/manual verification flow on a device.

For live rollout, use the live key and matching live dashboard webhook on the intended production service only after test acceptance. Existing pending test references must not be mistaken for live payments. Keep payouts disabled during checkout rollout.

## Automated verification

node --test --test-isolation=none tests/paystack-provider.test.mjs tests/workflow.test.mjs
npm test

Provider tests inject a fake HTTP transport. Workflow tests exercise the local HTTP server and database. They verify contracts and safety properties; they do not prove Paystack merchant approval, network access, live settlement or physical Android behavior.

## Implementation sections

1. [Bidding schema and agreement service](sections/01-bidding.md)
2. [Authenticated offers and checkout](sections/02-offers-checkout.md)
3. [Payouts, refunds, BullMQ and owner reporting](sections/03-payouts-refunds-worker.md)
4. [Admin Console Payments interface](sections/04-admin-payments.md)
5. [Mobile sender/operator bidding screens](sections/05-mobile-bidding.md)
6. [PostgreSQL verification and release preparation](sections/06-release-preparation.md)

Section 3 documents the current separate default-off live gate and worker setup. These backend changes have not been deployed or enabled in production. Section 4 adds the owner console reporting interface. Section 5 adds the mobile web bidding screens; Section 6 verifies PostgreSQL and prepares the release; private staging acceptance and a signed APK are still outstanding.
