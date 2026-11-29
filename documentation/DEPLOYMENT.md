# Vercel deployment preparation

This document describes the prepared Vercel layout. It does not deploy the app or connect external services. The demo is for fictional records only; do not import real employee information.

## Runtime and application layout

- Use the repository root as the Vercel project root. The root `package.json` pins Node `24.x`, provides the build script, and declares the backend runtime dependencies.
- The root `index.js` exports the Express app from `backend/server.js`. Importing it does not open an HTTP listener. Local development remains `npm start` from `backend/`, which loads that folder's `.env` and starts the listener.
- Vercel treats the Express application as a serverless function. Vercel traces backend modules from the root entry point; `vercel.json` explicitly includes only `frontend/**/*.html`, which the app reads dynamically. The function serves page HTML by explicit Express routes and page authorization checks. Do not put employee/admin HTML under `public/`; `public/*.html` is excluded through `.vercelignore`.
- `npm run build` copies frontend CSS and JavaScript into `public/`, where Vercel serves static assets. The build script excludes HTML and the three campus/seal images excluded by the repository due to unverified publication rights. Those images must be rights-cleared and added intentionally if they are needed in the hosted design.
- The browser and `/api/*` remain same-origin. Vercel static assets are CDN-served; protected page HTML and API responses remain handled by Express.

## GitHub integration

In Vercel, import `Jemal-dev/ARU-Employee-Record-System`, set the Root Directory to `./`, and set the Production Branch to `master`. Keep the framework/runtime as Express or Other/Node.js as Vercel detects. Use `npm run build` as the build command if Vercel does not detect it automatically. Do not set an output directory. Add production environment variables in Vercel's encrypted project settings, then review a preview deployment before enabling production traffic. A push to `master` triggers a production deployment after Git integration is enabled; this preparation has not connected the project or deployed it.

Vercel's Express integration runs the Express app as one Function; `express.static()` is ignored for deployed assets, which is why this project builds `public/` assets. See [Vercel Express documentation](https://vercel.com/docs/frameworks/backend/express), [Vercel project configuration](https://vercel.com/docs/project-configuration/vercel-json), and [Git integration](https://vercel.com/docs/deployments/git).

## Environment variables

Configure these in the Vercel runtime environment (Production, and Preview only if preview deployments will be used). Never commit values or paste secret values into issue trackers or logs.

| Variable | Requirement |
| --- | --- |
| `NODE_ENV` | `production` |
| `DB_HOST` | Managed database hostname reachable from Vercel; database must allow the app's network access |
| `DB_PORT` | Managed MySQL/MariaDB TLS port |
| `DB_USER` / `DB_PASSWORD` | Dedicated least-privilege runtime identity and secret |
| `DB_NAME` | Dedicated database name, for example `aru_employee_demo_db` |
| `DB_SSL_CA` | Trusted PEM CA chain as a Vercel secret/environment value; app rejects invalid CA/server identity |
| `SESSION_SECRET` | Random secret, at least 32 bytes |
| `APP_ORIGIN` | Exact public HTTPS origin used for verification/recovery links |
| `TRUST_PROXY_HOPS` | Vercel defaults to `1` for its HTTPS proxy path; confirm on a preview and change only to match a verified topology |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` | Required for email verification and password recovery; use an authorized sender and never real employee data |
| `SMTP_FROM` | Optional sender label/address supported by the approved SMTP account |

The database module no longer reads `.env`. `backend/.env.example` is a placeholder-only local XAMPP template that uses loopback and port 3306; it is not a production configuration. Only `backend/start.js` loads `backend/.env` for local development. Production secrets and managed-database values belong in Vercel settings and must never be copied into the example file.

## Database and sessions

Use a separate managed MySQL or MariaDB database, not a local XAMPP instance. Keep its network access restricted to the application, require TLS, and provide its trusted CA via `DB_SSL_CA`. The application and `express-mysql-session` share the same TLS-configured MySQL2 pool. Session table creation is disabled for the runtime user; provision `sessions` using `database/schema.sql` before traffic and grant only required DML permissions.

For a fresh demonstration database, import in this order:

1. `database/schema.sql`
2. `database/organizational-seed.sql`
3. A separately reviewed fictional demo-data import, only if needed

Do not run the organizational migration against this fresh database. Existing demo users' passwords must be transferred only through a separately secured process; never include them in Git or documentation.

The owner-reported test baseline is MariaDB 10.4.32, which is not an appropriate maintained public database version. MySQL 8.4 and a current managed MariaDB version have not been verified. Before public hosting, run schema import, seed, synthetic-data restore, recursive dashboard queries, session persistence, login/CSRF/authorization, email, upload/download, and full regression checks against the provider's exact database engine/version. MySQL and MariaDB are different engines; retain the existing MySQL2 driver and do not convert the schema to PostgreSQL.

Configure managed encrypted backups, retention, point-in-time recovery if offered, and a tested restore process. Preserve schema, seed, and fictional test-data exports separately. Verify an export contains no real employee data or secrets before transfer.

## File uploads

Documents and employee photos are stored in database BLOB columns, not on the Function filesystem, so generated deployment files can be ephemeral. Vercel's default Function request body limit is 4.5 MiB. The project currently sends files as base64 inside JSON, where 5 MiB files exceed that limit. Vercel requests are therefore capped at 3 MiB total file bytes for employee photo/document requests and 3 MiB per document for the document-management endpoint; the app JSON parser is capped at 4.2 MiB in Vercel. Local limits remain 5 MiB per document. Larger uploads need a separate object-storage/direct-upload design, not a raised body limit that requires Vercel's 4 GB Performance memory tier and opt-in. See [Vercel request-body limits](https://vercel.com/docs/functions/limitations).

The database BLOB approach is acceptable only for a small instructor demonstration. For sustained or larger use, migrate document storage to private object storage with authenticated, short-lived downloads and backup/retention controls.

## Deployment security and operations

- Vercel provides HTTPS for deployments; use only the HTTPS origin and set `APP_ORIGIN` to the stable production URL/custom domain. Production cookies are `Secure`, `HttpOnly`, and `SameSite=Lax`. Verify proxy trust and cookie behavior on staging.
- Keep Express page authorization and API role authorization. Do not static-host `frontend/**/*.html` or relax `pageAccess` rules. Run role and anonymous access tests on a protected preview.
- Database TLS validates the CA and hostname. Do not set `rejectUnauthorized: false` or allow public database access.
- The current limiter is in-memory. It does not coordinate across concurrent or separate serverless instances; add shared storage or an edge rate limit before broad public use.
- CSP is currently disabled because existing pages use inline code and external CDNs. Replace those with nonce/hash-approved resources and test a restrictive policy before public use.
- SMTP delivery, authorized sender/domain, `.invalid` demo accounts, invitation/password distribution, log redaction, monitoring, rate limiting, DB restore, and graceful resource lifecycle need review. Demo addresses using `.invalid` cannot receive mail.
- Test admin/staff/anonymous access, login/logout, CSRF, session persistence, invalid TLS certificates, reports, file upload/download, and DB outage handling on an isolated preview database before pointing a public URL to the app.

Vercel's Express app runs as a Function and can scale independently; its filesystem is not durable. Review [Function limits](https://vercel.com/docs/functions/limitations) and keep DB sessions and uploaded documents external/persistent.

## Remaining blockers

1. No managed database is provisioned; exact database-engine compatibility, TLS handshake, privileges, and network access remain untested.
2. No Vercel project/GitHub integration is connected, and no deployment has been made.
3. Existing ignored campus/seal imagery is excluded because publication rights are unverified.
4. MySQL 8.4 or a maintained MariaDB version needs isolated compatibility testing.
5. Shared rate limiting, restrictive CSP, mail sender setup, demo-account distribution, operational monitoring, backup restore test, and public-demo access policy need completion.
