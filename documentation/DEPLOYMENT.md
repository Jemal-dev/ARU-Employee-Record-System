# Deployment and production readiness

The application is an Express and MySQL/MariaDB system. GitHub stores the source; Vercel runs the Node.js application and serves built static assets. GitHub Pages is not suitable because it cannot run this backend.

## Current deployment

- Vercel project: `aru-employee-record-system-backend`
- Production URL: <https://aru-employee-record-system-backend.vercel.app>
- Root directory: repository root
- Runtime: Node.js 24.x
- Build command: `npm run build`
- Express entry point: `index.js`, exporting `backend/server.js`
- Static assets from `frontend/assets`, `frontend/src/styles`, and `frontend/src/js`, plus the compiled Tailwind stylesheet, are copied into the project-root `public/` directory during the build. Vercel serves those files as static assets. HTML pages remain under `frontend/src/pages/` and are included with the Express function so page-role authorization continues to protect private pages.

The production database health endpoint currently returns success. Sign-in HTML is reachable, unauthenticated API requests are rejected, and private employee pages redirect to sign-in. These read-only checks do not verify authenticated workflows or data changes.

## Production environment variables

Set values in Vercel Project Settings, never in Git or `.env.example`:

| Variable | Requirement |
| --- | --- |
| `NODE_ENV` | `production` |
| `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME` | Production database connection using a dedicated least-privilege account |
| `DB_SSL_CA` | Trusted PEM certificate authority; TLS identity validation is enabled |
| `SESSION_SECRET` | Random value at least 32 bytes long |
| `APP_ORIGIN` | Exact HTTPS origin used for verification and reset links |
| `TRUST_PROXY_HOPS` | Set for the verified Vercel proxy topology; current project uses `1` |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` | Required for verification and password-recovery email |
| `SMTP_FROM` | Optional authorized sender address/label |

The existing Production environment has the database, TLS, session, origin, and proxy variables configured. It currently has no SMTP variables. As a result, email verification, resending verification, and password recovery cannot be considered operational until an authorized SMTP sender is configured and tested.

## Safe preview and database rollout

The Vercel Preview environment currently has no variables or separate database. Configure a separate staging database and test mailbox before deploying a preview. Do not point preview builds at the production HR/payroll database or run feature tests that write to it.

Import the current schema and department seed only into a new, empty staging database. For an existing production database, compare its schema with `database/schema.sql`, make a reviewed backup, and apply only a tested migration. Do not run local-only migration scripts against the hosted database. Confirm database-engine/version compatibility, permissions, TLS, sessions, and restore procedure in staging first.

Use staging accounts and records for full workflow tests: administrator/staff permissions, sign-in/out, verification and reset email, employee and department operations, attendance, leave, payroll, documents, reports, settings, backup/export, CSRF behavior, session persistence, and database outage handling. Verify upload and download limits and the production site’s current asset set as well.

## Git and releases

The configured Git remote is `Jemal-dev/ARU-Employee-Record-System`. The existing production deployment has a `git-master` alias, so confirm the Vercel Git integration and production branch in Vercel before merging release changes. Use a separate branch for preview; promote to the production branch only after the preview build and staging workflow tests pass.

Never commit `.env`, database credentials, tokens, password hashes, exports, uploads, or real employee data. The university seal and campus background images are application assets and are copied to the deployment's static asset directory by the build.

## Remaining release requirements

1. Configure authorized SMTP credentials in Vercel Production and Preview.
2. Provision a separate staging database and test mailbox; add Preview environment variables without copying Production credentials.
3. Verify the current live Git integration and branch settings.
4. Run end-to-end workflow tests in staging and a post-deployment read-only smoke check.
5. Confirm institutional approval and operational controls for real HR/payroll records, including backups, monitoring, incident response, and access review.
