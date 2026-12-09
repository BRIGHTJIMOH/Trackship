# Section 6: PostgreSQL verification and release preparation

Review date: 9 December 2026.
Branch: feature/paystack-backend-2026-12-09.

This section prepares a candidate and verifies it locally. It does not deploy the API/console, enable live payment flags, publish an APK or create a replacement signing identity.

## Files

- tests/payments-postgres.test.mjs — two independent database connections race agreement selection, refund reservation and payout claiming.
- scripts/check-payment-release.mjs — read-only readiness inventory with optional strict exit status; secret values are never printed.
- tests/payment-release-preflight.test.mjs — validates the inventory's secret-safe output and staging/live configuration checks.
- android/firebase/build.gradle — accepts a validated SENDRACK_API_ORIGIN for a staging build, while retaining the existing production default and package/signing configuration. The origin is a task input so changing it rebuilds packaged assets.
- package.json — check:payment-release command.

## Verified locally

The existing full backend suite passed on isolated PostgreSQL 17.7 with all five formerly skipped PostgreSQL checks running. Added cross-instance checks verify one accepted offer per shipment, refund reservations within the original charge and one payout submission when two workers compete. Release-preflight tests cover missing signing/configuration and unsafe origins without exposing private values.

The release candidate compiles with Gradle 8.14.3/JDK 21/API 35. Its package remains ng.sendrack.test, versionCode 49, versionName 0.7.49-fcm. The packaged web modules and compiled native allowlist start offline under Android's browser security policy in the automated browser/native-policy check. This does not mean it has run on a physical phone.

A staging-origin build was inspected to verify config.mjs contains the selected test origin. The build rejects insecure origins. The placeholder sendrack-staging.invalid is a build test only; it is not a deployed staging service and must not be used for real acceptance testing.

See the generated evidence files supplied with this section for the exact candidate source commit, artifact SHA-256 and packaging comparison. The unsigned candidate is not an installable update and must not be described as the finished APK.

## Read-only preflight

From the repository root, with Node.js 24+:

npm run check:payment-release
npm run check:payment-release -- --strict

The first prints an inventory; --strict exits unsuccessfully when prerequisites are missing. Configure required values privately before running. Do not paste keys/passwords into chat or source.

Checks include the retained package/version, original certificate when the private key is available, configured provider mode, database/Redis presence, API-origin syntax, a separate staging origin and whether the live gate is off. Presence of a database/Redis variable is not a connectivity check or proof it points at staging. The script does not verify Paystack merchant approval, real provider calls, settlement readiness or physical Android execution.

## Staging build steps

1. Keep feature/payment review work separate from production. Check out feature/paystack-backend-2026-12-09, pull, and run npm ci if needed.
2. Provision a separate staging API, PostgreSQL database, Redis and payment worker using Section 3. Configure TEST Paystack credentials privately. Register the matching staging webhook/callback in Paystack. Leave SENDRACK_PAYMENTS_LIVE_ENABLED=false.
3. Set SENDRACK_API_ORIGIN to that staging service's HTTPS ORIGIN only (for example https://your-actual-staging-service.example). Do not include credentials, a path, query or fragment. The only allowed ports are the HTTPS default/443. The default when omitted remains https://sendrack-api.onrender.com; omitting it is NOT a staging build.
4. Keep the Android Firebase client configuration local. It must match ng.sendrack.test and must not be a Firebase service-account private key.
5. Run npm run check:payment-release -- --strict using the same intended build/server configuration. Address its blockers. Then use the existing scripts/build-firebase-apk.sh with installed ANDROID_HOME, JAVA_HOME and Gradle settings. The script preserves the existing package and requires the retained signing identity; it does not create a replacement.
6. The original private signing directory is absent in this refreshed environment. Do not generate a new key or change package ID to work around this: a different certificate cannot update the installed app. Restore the original signing identity through a private trusted backup/build environment, if available. Neither its public certificate nor an old APK contains the private key.
7. Verify the signed APK certificate matches SHA-256 d34b55d2982e55a2623157423ba2ad634ce2844c482144b53f53d88f0b8ecfa5 and its package/version match the intended update. Check your actual installed version before delivery; versionCode 49 is higher than the previously published 48, but a phone with a newer/equal installed version needs a higher release code.
8. Install as an update on a TEST device without uninstalling the existing app. Confirm saved-account behavior, login, background/return navigation and that the app is connected to staging. Do not use real customer shipments or production tokens to test a different environment.
9. Exercise sender price suggestion, counter-offer, selection, real Paystack TEST checkout and signed webhook verification. Repeat webhook notifications and confirm no duplicate financial movement. Check the Android return-to-app/manual payment verification flow, approved recipient registration, delivery OTP, transfer confirmation and eligible refund processing. Reconcile status/amount/reference against the Paystack test dashboard.
10. Test physical GPS permissions/location updates and notification behavior independently. The existing Uber-style tracking is separate from Paystack; this section makes no new claim about background location operation on a device.
11. Only after those checks, separately review/approve production deployment and live activation. This section does neither. Do not switch a running deployment's mode just to test existing transactions.

## Database verification commands

Use an isolated disposable local TEST PostgreSQL database only:

SENDRACK_TEST_POSTGRES_URL=postgresql://<test-user>@127.0.0.1:<port>/<test-db> npm run test:postgres

The fixture creates/drops separate schemas. Never use production connection details for this test command. The test runner uses the existing database abstraction; no new production PostgreSQL binary package/dependency was added.

For the compiled candidate:

SENDRACK_TEST_APK=/absolute/path/to/candidate.apk node tests/apk-startup-ui.mjs

JAVA_HOME must point at the installed JDK. This validates packaged startup assets and the native policy, not APK signing or physical installation.

## Still outstanding

- Private staging deployment/configuration and real Paystack test dashboard acceptance.
- Original signing identity restoration and a signed, certificate-verified update APK.
- Physical Android update/checkout/GPS acceptance.
- Separate production deployment and live activation review.
