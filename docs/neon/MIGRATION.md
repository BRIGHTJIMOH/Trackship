# SendRack → Neon: preparation and verified status

Date: 9 December 2026.
Migration review branch: fix/neon-database-migration-2026-12-09.
Base: existing release branch apk-test-v0.7.0 at dd77b07f747cdab3cd08523c921a70234c373a9f. This intentionally excludes the separate unreleased Paystack/Location Snap work.

## Authorized target (verified using the connected Neon app)

- Organization: org-tiny-unit-08809676.
- Project: silent-heart-58518159 (my-first-project).
- Region: AWS London (aws-eu-west-2).
- Database version: PostgreSQL 18.
- Default branch: production, br-blue-water-bj14lgzr.
- Database: neondb; existing role: neondb_owner.
- Read-write endpoint: ep-autumn-pine-bjy155i8.
- Direct host: ep-autumn-pine-bjy155i8.c-3.eu-west-2.aws.neon.tech.
- Observed application tables: NONE. This is an empty destination, not the restored SendRack database.

The authorized connection string was retrieved without displaying it. A private 0600 JSON configuration outside all Git checkouts contains DATABASE_URL (verified direct host), DATABASE_SSL=require and nonsecret target metadata. It is not a production Render setting or an automatic app .env. No secret or identity-key value was added to Git.

## Agent setup

Both supplied prompts were read through Neon's official get_doc tool:
https://neon.com/get-started/prompt.md
https://neon.com/prompts/agent-setup.md

Neon CLI 9.15.3 is installed at /workspace/toolchains/neon-cli/bin/neon and exposed as neon on the existing user-level PATH (workspace-owned install; no app production dependency added). The official user-level Codex Neon plugin installation completed, including its skills/MCP integration. Restart/reload the coding agent to load newly installed user-level tooling. This chat's authorized Neon MCP connection already works.

CLI browser sign-in was attempted for a separate sendrack-migration-2026-12-09 profile, but failed before producing an authorization URL because it could not reach the Neon API. No password or browser authentication was handled by the agent. CLI sign-in and neon init remain pending; do not claim the full CLI setup is complete. Do not create a second/claimable project to work around this failure.

Once connectivity and CLI authentication are available, the requested existing-project init command is:
/workspace/toolchains/neon-cli/bin/neon init -y --agent codex --org-id org-tiny-unit-08809676 --project-id silent-heart-58518159

Do not execute it against a live app configuration without preserving existing env values. It may pull a transaction-pooled DATABASE_URL: keep the approved direct connection for this adapter. Do not add a second MCP configuration after the plugin already installed one. No new Neon Auth, Functions or storage resources are needed for this database-only migration.

## Adapter/pooling inspection and changes

The runtime is node-postgres, with a long-lived read pool (default max 6) and a write pool (max 1). Mutations acquire pg_advisory_lock on a request-scoped session, use explicit BEGIN/COMMIT/ROLLBACK inside it and release the lock afterwards. The session lock intentionally spans transactions. Neon PgBouncer in transaction mode cannot preserve it, so routing the entire app through a -pooler host is unsafe.

server/postgres-config.mjs now extracts the existing driver configuration and:
- rejects Neon transaction-pooler hosts before connecting;
- enforces DATABASE_SSL=require for Neon;
- sets ssl.rejectUnauthorized=true, retaining Node hostname/certificate verification;
- removes conflicting URL-level libpq SSL overrides instead of allowing sslmode=no-verify to weaken TLS;
- enables pg channel-binding negotiation for Neon;
- leaves the pg driver, query APIs, application pool sizes and write-lock behavior intact.

This implementation does not replace the adapter with a one-shot HTTP/serverless driver, because SendRack requires persistent sessions and explicit transactions.

## Render Blueprint changes (code only, not applied)

render.yaml no longer declares/provisions the expired sendrack-db resource or uses fromDatabase for DATABASE_URL. DATABASE_URL is sync:false so it is supplied privately. DATABASE_SSL is require. TRACKSHIP_IDENTITY_KEY is sync:false with an explicit requirement to preserve its existing value, rather than generating a replacement. Other service settings remain as before.

Removing the obsolete declaration from this file does NOT delete the existing Render database. No Render service environment, deployment, actual database or encryption key has been changed. Do not apply the Blueprint before restore verification: doing so could switch the app to an empty database.

## Export restoration/cutover sequence

The existing Render export is not present in the searched workspace/download/output locations. Render has not been connected to this task. The existing identity key is not attached as a protected variable. Therefore no actual Render export restoration or existing-account verification has occurred.

1. Through authorized Render access, identify the existing sendrack-api service, expired database, exact export/backup, export time, original identity key and current deployed source revision. Retrieve any credentials directly into protected settings, never into chat or shell command arguments. Retain the old service configuration for rollback.
2. Verify the export's format, provenance and checksum. Restore it first into an isolated verification target, never over an unknown/nonempty database. Use a direct connection and a pg_restore client compatible with the dump. For a reviewed custom archive, use --no-owner --no-privileges --exit-on-error --single-transaction; do not use --clean against an existing target. Plain SQL exports need their own reviewed restore path. Do not invent the format before inspecting the actual file.
3. Freeze source writes or use a consistent offline export. Generate the baseline audit from that exact exported state (or its isolated scratch restore), before the application initializes/migrates it. Use the same schema/search path and verifier runtime for source/target comparisons.
4. Restore into the selected isolated Neon verification branch, without creating replacement user accounts. Do not auto-initialize the app in lieu of restoration. Compare data, schema objects, sequences and decryptability with the original key.
5. Only after the comparison succeeds, retain a recoverable pre-cutover state and configure Render's DATABASE_URL privately with the verified direct target URL. Set DATABASE_SSL=require and preserve TRACKSHIP_IDENTITY_KEY byte-for-byte. Keep provider credentials, unrelated services and app identity unchanged.
6. Deploy the migration-compatible source revision. Verify /api/ready, actual existing account login, counts/history/shipments, identity document access, custody operations and saved sessions. Do not print personal records in reports. Record the observed release commit and verification outcome.
7. If verification fails, hold cutover or roll back the URL/service revision to the retained source configuration. Do not reset keys or wipe records to hide the issue.

The connected Neon project's production branch has not been written to by this work. No empty SendRack schema, placeholder accounts or demo data were created there.

## Read-only restore audit

With the source/scratch or target credentials and ORIGINAL TRACKSHIP_IDENTITY_KEY injected privately, from the repository root:

node scripts/audit-restored-database.mjs --output /private/path/source-audit.json
node scripts/audit-restored-database.mjs --baseline /private/path/source-audit.json --output /private/path/target-audit.json

Each command uses the current private DATABASE_URL. Outputs are new mode-0600 files; an existing file is not overwritten. The tool does not call createApp, run migrations or create tables. It uses a repeatable-read READ ONLY transaction and prints only counts/status.

The audit compares every public table's row count, ordered column definitions and full-row SHA-256 multiset hash, plus sequence state and schema-object fingerprints (indexes, triggers, constraints and function definitions). Required vendor_accounts/rider_profiles/shipments tables must exist. Ciphertext stays in the database/process; identity plaintext and key values are never printed or written into the audit. AES-GCM documents must decrypt with the retained key. With no encrypted documents, the tool conservatively cannot prove that a key matches the original and leaves identity verification incomplete; compare the protected key source separately.

The script operates in memory and is intended for the pilot-size database. For a large export, replace full-row snapshots with a reviewed bounded/streaming verifier before running it. Freeze writes during verification; sequence reads are not a historical MVCC snapshot. Row matches alone do not establish a working production account login.

## Verification completed and limits

Configuration tests cover direct-vs-pooled Neon URLs, verified TLS and Blueprint secret handling. Local PostgreSQL tests cover read-only restore auditing, original-key decryption/wrong-key rejection and data/schema/sequence drift. The release-branch backend PostgreSQL suite also passed.

The connected Neon app successfully read project/branch/database metadata and found no app tables. Direct node-postgres verification from this workspace failed with EAI_AGAIN (DNS), so actual driver-to-Neon verified TLS has NOT been demonstrated. Shell/CLI network access and the connected MCP service are separate paths.

An initial environment network-policy update was rejected by automatic review over preserving existing grants. A revised request preserved all 144 existing grants and added only the Neon documentation hosts, but was refused by the published environment configuration. No network setting was changed. The exact supplied prompts were subsequently read safely through the authorized Neon documentation tool.

To finish: authorized Render/export/key access, working direct Neon network access, CLI browser sign-in, actual export restore/audit, then production environment update and application checks. These remain explicit outstanding work.
