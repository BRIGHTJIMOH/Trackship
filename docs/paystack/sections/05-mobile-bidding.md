# Section 5: sender and operator mobile bidding screens

Branch: feature/paystack-backend-2026-12-09

This adds screens to the existing HTML/JavaScript mobile app, which is bundled in the Android application. It does not introduce Next.js, change the package/signing setup, build a signed APK, deploy production or enable live payments. It builds on Sections 1–4.

## Complete files and exact locations

New:
- web/bidding.mjs — sender/operator bidding screen controller, locked-price checkout and verification.
- tests/bidding-mobile-ui.mjs — separate sender/rider browser contexts exercising negotiation and payment with a fake provider.

Updated:
- web/app.js — sender entry from shipment details, selected-operator entry, session/navigation guards and capability discovery.
- web/features.mjs — rider feed price-offer cards, agreed-price links and pickup-screen entry.
- web/style.css — responsive cards, fixed-navigation clearance and dark-mode readability.
- server/bidding/http.mjs — private GET bidding context, safe shipment summary and own-offer data.
- server/market.mjs — bidding annotations in the existing dispatch feed, selected-operator filtering and ready-notification eligibility.
- server/operations.mjs — public capability boolean biddingEnabled, without secret values.
- server/static.mjs — serves the new module through the explicit asset allowlist.
- android/src/ng/trackship/app/LocalAssetPolicy.java — allows that exact module path for the next Android build.

## Staging setup

1. Check out feature/paystack-backend-2026-12-09 and pull the latest files. Preserve private configuration and unrelated edits.
2. Use Node.js 24+, run npm ci if needed, then use the staging environment described in Section 3. Do not point this at a live customer database to test.
3. Set SENDRACK_BIDDING_ENABLED=true on STAGING with a Paystack test key. Keep SENDRACK_PAYMENTS_LIVE_ENABLED=false. To test payout jobs as well, use the separately configured worker and Redis from Section 3; negotiating and verifying checkout do not require Redis to render the screens.
4. Configure an active route in the existing console. Use an approved rider/handler identity, matching vehicle/pickup area, correct route direction and today's route availability. Do not weaken identity or route checks to make a test offer appear.
5. Start the backend with npm start. Visit /app on that staging service to test the mobile web screens. These source changes do not remotely replace the assets inside your already-installed APK.
6. A new signed APK with the original signing identity is required to install these screens as an Android update. No APK was built, re-signed or published in this section. Preserve the existing package ID and signing setup.

## Sender flow

1. Log in as a vendor and create a normal shipment on a configured route. Wait until it is synced. Bidding remains an explicit opt-in for that new unpaid/unassigned shipment.
2. Open the shipment details and select Delivery offers and payment.
3. Enter the suggested price in NGN and select Open price offers. The offer window is 24 hours. Opening it does not charge the sender.
4. Matching approved operators can accept that suggestion or counter-offer. The screen refreshes while idle; Refresh offers is also available.
5. Review an operator offer. The confirmation shows the price/name and requires acknowledgement that the selected price cannot be changed.
6. Select Lock this offer. The server atomically freezes the agreement, commission and beneficiary allocations. The app refreshes the shipment from the server; it does not calculate a replacement payable price locally.
7. Enter a payment email and choose Pay agreed price. Checkout is initialized for the agreement amount. The app opens the validated Paystack checkout URL through the existing Android/browser link handler. If a browser blocks a new window, Open secure checkout provides an explicit fallback.
8. Return and select I've paid · check payment. A checkout redirect alone never marks the shipment paid. Existing signed webhooks can independently confirm it.
9. Continue tracking through the existing shipment/custody screens. Selecting an offer does not itself record collection or delivery.

Opening bidding and publishing the original shipment are separate requests in this incremental flow. The server rejects opting in if dispatch/payment has already started. There is no price-offer option in unsynced/offline drafts or a silent conversion of existing paid shipments.

## Operator/rider flow

1. Log in to an approved account and confirm today's matching route/availability.
2. A bidding shipment appears in Incoming deliveries / Available deliveries as Price offers, with a suggested TOTAL price for the WHOLE delivery.
3. Select Review price / counter-offer. Choose the suggestion or enter a counter-offer, then confirm it. One immutable offer per operator is supported in this version; amendments and withdrawals are not implemented.
4. Operator offers expire after 30 minutes or the sender's window, whichever comes first. An expired offer is not silently renewed. If no eligible offer remains, arranging a fresh shipment or a future explicit re-listing flow is needed.
5. The screen shows the operator's own offer and status, never competing operators' prices. Commission is disclosed before submission; after selection the actual snapshotted total earning is shown.
6. Once selected and paid, use the existing Accept delivery action to enter the pickup flow. Only the chosen operator can accept its reserved leg(s). The pickup screen includes Agreed delivery price so the operator can recheck the agreement.
7. Continue through the existing collection, handoff, recipient OTP and location-tracking steps. Price offers do not bypass the digital chain of custody.

The current policy remains ONE end-to-end operator responsible for all priced legs. For interstate shipments the feed labels the existing pickup-leg earning separately; the quote screen shows the total earning across the agreement. Separate independently bidding pickup/carrier/final-mile operators are not implemented by this section.

## Privacy and failure handling

GET /api/v3/shipments/:id/bidding is authenticated. A sender sees only their own shipment context. An eligible pre-selection operator sees a summary without recipient phone, delivery address, tracking token or private dispatch tokens. Their own offer is included; competing offers are not. Once locked, another operator cannot use this endpoint to inspect the selected agreement. Existing dispatch feeds and ready push eligibility exclude other operators from the chosen shipment.

Submission buttons are disabled during requests. Session/role/shipment epochs guard late responses; they cannot update a newly signed-in account. Navigation waits during an active bidding request. There is no automatic money transfer or checkout initiated by a background refresh.

If a submitted operator offer's response is lost, the screen checks its own server-side offer. A successful recorded offer is recovered without a second submission. An uncertain pending counter-offer retains its original amount/expiry on retry. Selection is idempotent, checkout reuses the stored payment reference, and payment amounts are validated on the backend.

Bidding is hidden for new flows when disabled; accepted agreement details remain readable by their authorised participants. Disabling it does not erase agreements or remove the server's price/dispatch guards. The staged live gate from Section 3 remains a separate requirement and was not enabled here.

## Validation

node tests/bidding-mobile-ui.mjs
node tests/mobile-features-ui.mjs
npm test
node scripts/check-native-assets.mjs

The browser fixture uses real application pages and separate authenticated sender/rider contexts, a local database and fake Paystack responses. It checks invalid money input, recovery from a lost offer response, agreed-price checkout/verification, competing-operator exclusion, ready-notification targeting, selected-rider pickup navigation, readable agreed earnings, rider dark mode and 390/820px page fit. Screenshots are under artifacts/bidding-mobile/.

The existing mobile-features UI test covers normal receive/bulk shipment creation and switches. The asset check verifies local module dependencies are bundled and allowed. These checks do not replace PostgreSQL multi-instance concurrency verification, real Paystack sandbox acceptance, physical GPS testing or an installable signed Android update test.
