# SendRack database operations

The requested Neon target is project `silent-heart-58518159`, organization `org-tiny-unit-08809676`, default branch `br-blue-water-bj14lgzr` (`production`), database `neondb`.

- Reuse the existing authenticated Neon connection. Never create a replacement project or migrate SendRack login to Neon Auth as part of this database move.
- Never print or commit DATABASE_URL, passwords, provider tokens or TRACKSHIP_IDENTITY_KEY. Use protected environment settings or authorized private credential files.
- The existing pg adapter holds session advisory locks across explicit transactions. Use the Neon DIRECT endpoint; transaction-pooler URLs are incompatible. Application-level pg.Pool remains in use.
- Require certificate-verified TLS. Do not weaken rejectUnauthorized or replace the existing identity encryption key.
- Production cutover is conditional on restoring and verifying the existing Render export, including accounts, shipments, schema, sequences and encrypted identity records. Do not start the app against an empty target and describe its auto-created schema as a restored database.
- Read docs/neon/MIGRATION.md for the current status, audit commands and known blockers. The latest user instruction overrides stale status notes here.
