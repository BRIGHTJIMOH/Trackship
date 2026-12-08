# Location Snap — 0.7.49 test build

## Current published APK provenance

The existing private Downloads site serves SendRack-0.7.48.apk. Its release guide identifies source commit `724c76075d4a6f674d59a26862e24c30ad5ad02b`. The APK SHA-256 is `c46512da90fd0e37b5c2897531faaeff0519e104b0b41c39160f18ef56cd119f` and its signer certificate SHA-256 is `d34b55d2982e55a2623157423ba2ad634ce2844c482144b53f53d88f0b8ecfa5`.

The recovered APK matches that checksum. Its app.js, features.mjs, core.mjs, index.html, style.css and viewer-location.mjs match the recorded source, with the existing build-version substitutions. This identifies the published artifact; it is not a claim to have inspected an installed phone.

Implementation starts at `dd77b07f747cdab3cd08523c921a70234c373a9f`, the current remote release branch. Its existing Android and core app files are identical to the APK source commit. Later website and console work is preserved.

## Feature behavior

Owner console: **App controls → New Features → Location Snap**. It defaults off, including for older feature-setting records. No production settings were changed. The server enforces the gate on reading and writing pins; the client hides the feature if the server is unavailable or does not support it.

In shipment tracking/details, a vendor captures a pickup or delivery pin. A recipient uses the private tracking link to capture a delivery pin. Capture is foreground and one-shot, using the existing Android permission bridge/browser geolocation. There is no automatic GPS request or new background tracking. The user reviews coordinates/accuracy and explicitly confirms sharing. Existing location-pause preferences are honored.

The assigned rider opens received pins in Maps. Vendor ownership, current rider assignment and handling leg are checked by the server. A tracking-link holder may submit a recipient pin; this is not verified recipient identity, and the UI explains it. Precise pins are not added to ordinary public tracking responses or shipment JSON. The public Snap endpoint returns shared status without coordinates.

Pins become inaccessible after 24 hours. Expired rows are purged on subsequent Snap writes. Users can remove their own pins while the feature is enabled. Disabling hides pins and blocks new sharing. Completed/cancelled/removed shipments reject sharing. Location Snap does not change addresses, fees, custody or payments.

## Build and signing

Package remains `ng.sendrack.test`; next version code is 49, version name `0.7.49-fcm`. Existing signing scripts, alias and original-certificate checks are preserved. No replacement key was generated.

The Android build completes, but an installable update is blocked because this refreshed environment lacks `/workspace/sendrack-test-signing/sendrack-test.p12`, its password file and encrypted recovery files. Repository history and the private download source contain no signing recovery copy. APK signatures cannot reconstruct a private key. The unsigned artifact is **not an installable update**.

When the original identity is recovered into a private signing environment, use `scripts/build-firebase-apk.sh` with `SENDRACK_TEST_KEY_DIR` pointing there. Verify its public certificate matches the digest above before signing. Keep signing files outside Git. The existing public Android Firebase client configuration was restored locally from the APK's resources; it contains no private Firebase service-account key.

## Verification and rollout

Focused API tests cover off-by-default enforcement, owner/CSRF/revision controls, explicit consent, ownership/assignment, precise-location privacy, stale/inaccurate fix rejection, expiry and unchanged custody. Browser checks cover admin toggling, vendor/recipient capture, confirmation/discard, assigned-rider receipt, permission denial and disablement. Existing app-controls and mobile-feature browser checks pass.

All enabled-feature checks run against an isolated test backend. Do not enable production until the original-key-signed APK has been installed and tested. Matching backend source must be deployed before Location Snap can work. This task does not deploy or activate the feature, and does not claim physical Android testing.
