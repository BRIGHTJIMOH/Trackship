# Section 4: Payments in the Admin Console

Branch: feature/paystack-backend-2026-12-09

## Complete files and exact locations

- admin/payment-movements.js (new): report, filters, pagination and refund form controller.
- admin/app.js (updated): owner-only Payments navigation and API integration.
- admin/style.css (updated): responsive report/form styling, including dark-mode labels.
- server/static.mjs (updated): serves the new admin module through the existing allowlist.
- tests/payment-admin-ui.mjs (new): headless Chromium end-to-end verification.

This section builds on the existing backend from Section 3. It does not change signing, package ID, the APK, payout rules, commission, feature gates or production deployment. Mobile bidding screens remain separate work.

## How to use it

1. Check out feature/paystack-backend-2026-12-09 and pull the latest code. Preserve private environment files and unrelated work.
2. From the repository root use Node.js 24+ and run npm ci if dependencies are missing.
3. Start your staging backend with npm start using the Section 3 private database/Paystack settings. No new secret is required for the UI.
4. Open /admin/ on that staging backend and log in with your OWNER account. Regional accounts do not get Payments navigation; the backend independently rejects their financial requests.
5. Select Payments in the sidebar. On narrow screens the existing navigation strip scrolls horizontally; scroll to reach Payments.
6. Choose All movements, Payments, Payouts or Refunds and Test, Live or All environments, then Apply filters. Previous/Next moves through 30 records at a time. There are no misleading page totals or balance calculations from a partial page.
7. Inspect type, environment, reference, shipment, naira amount, status and creation time (Africa/Lagos). Needs review lists up to 30 worker jobs requiring reconciliation.
8. To request a refund, find a paid PAYMENT row and click Request refund. Enter the amount in NGN (e.g. 250.50), a reason and the cancellation acknowledgement, then Submit refund request. It sends integer kobo to the existing owner/CSRF-protected endpoint.
9. The server rechecks eligibility, previous refund reservations and the payment environment. Being shown a button does not mean an in-transit or already-refunded shipment is eligible. Validation errors are displayed without treating the refund as successful.
10. A successful response says Refund request recorded, not Refunded. Check Refunds and wait for the worker/provider-confirmed status. See Section 3 for worker setup. The Jobs enabled/off badge shows configuration, not a live worker heartbeat or proof of Redis connectivity. Refund buttons are disabled when processing is not configured.

## Lost response behaviour

The form creates one random request key for an attempt. A network/5xx failure retains that key and locks the original amount/reason so Retry same refund request cannot silently create a different request. Closing/reopening or navigating away/back during the same owner browser session retains an unresolved attempt in memory. A definite validation rejection permits corrections.

The application does not persist financial drafts in localStorage or cache them for offline use. Reloading the whole browser clears in-memory attempts; after an uncertain outcome, inspect Refunds and reconcile it before starting another request. The server still enforces reservation limits and request-key idempotency.

Automatic report refresh pauses while editing/submitting. Navigation is blocked during submission. Logging out clears drafts, and late responses from an old owner session cannot restore them. Duplicate clicks during submission are ignored. Refund completion refreshes the report before showing the success notice.

## Boundaries

This is operational gross payment/payout/refund reporting, not a wallet, bank balance or settlement statement. No new secret-entry form, live-mode switch, transfer retry button or override of refund/custody restrictions is exposed. The current backend's review jobs remain manual financial reconciliation tasks. Commission postings, provider fees and bank reconciliation are not represented as separate movements here.

## Validation

Run from the repository root:

node tests/payment-admin-ui.mjs
node tests/app-controls-ui.mjs

The tests use the existing local fixture with fake Paystack responses. Chromium is expected at /usr/bin/chromium, matching this repository's existing browser tests. The first test checks pagination, filters, HTML escaping, refund cancellation, exactly one persisted refund after a lost HTTP response and retry, real console theme switching, and tablet/mobile page width. Screenshots are saved under artifacts/payment-admin/.

The App controls regression checks its existing navigation/tabs and responsive layout. Existing owner/CSRF/refund permissions are covered by tests/payment-operations.test.mjs from Section 3. No production or real payment operation was performed by these checks.
