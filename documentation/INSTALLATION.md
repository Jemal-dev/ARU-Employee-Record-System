# Installation

This guide covers the canonical Express application at `backend/server.js`. Use a dedicated synthetic-data database. Do not connect this development copy to real university employee records.

## Requirements

- Node.js 24 LTS, pinned by the root and backend package metadata and `backend/.nvmrc`.
- MariaDB or MySQL compatible with `database/schema.sql`; managed production engine compatibility must be tested separately.
- A new database, least-privilege runtime account, and a trusted CA certificate for production DB TLS.
- SMTP credentials only when verification/recovery email delivery is enabled.

## Fresh database setup

1. Create a new empty database for this app.
2. Import `database/schema.sql`.
3. Import `database/organizational-seed.sql`.
4. Load separately reviewed synthetic demo data only if required.

The schema creates the organizational tables and the persistent `sessions` table. The seed inserts eight organizational units, 40 departments, and the unclassified Postgraduate Diploma in Teaching program. Project unit IDs are stable internal IDs, not official university IDs.

For a database created before the session table was added, run this DDL as a deployment/database administrator before starting the app, then grant the runtime account SELECT, INSERT, UPDATE, and DELETE on `sessions`:

```sql
CREATE TABLE IF NOT EXISTS sessions (
    session_id VARCHAR(128) COLLATE utf8mb4_bin NOT NULL,
    expires INT UNSIGNED NOT NULL,
    data MEDIUMTEXT COLLATE utf8mb4_bin,
    PRIMARY KEY (session_id),
    INDEX idx_sessions_expires (expires)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
```

The app has session-table auto-creation disabled and checks that the table exists before listening. Its runtime account therefore needs no CREATE TABLE privilege. Use a separate migration identity for schema installation and remove/revoke it afterward.

For a fresh database, do not run `backend/migrations/addOrganizationalHierarchy.js`; it is for a pre-existing department catalogue and requires separate explicit authorization.

## Configure and run

For local development only, copy `backend/.env.example` to `backend/.env` and replace every `replace-*` placeholder with settings for a separate local development database. The template points to loopback XAMPP MariaDB on port 3306; use a dedicated local database and never point it at production or employee records. Leave SMTP fields blank unless using a local/test mail service. `DB_SSL_CA` may remain empty only for isolated local development.

Vercel production settings are separate: configure `NODE_ENV=production`, managed database connection details, the trusted DB CA in `DB_SSL_CA`, a random `SESSION_SECRET`, HTTPS `APP_ORIGIN`, correct `TRUST_PROXY_HOPS`, and approved SMTP settings in Vercel's environment settings. Do not copy `backend/.env.example` into production or place production credentials in project files. The application requires the trusted CA in production and verifies the certificate chain and server identity. Newline-escaped PEM values are accepted.

From PowerShell at the project root:

```powershell
Set-Location backend
npm ci
npm start
```

`npm start` runs `backend/start.js`, which loads only the local backend `.env` before importing the Express app. Production configuration is supplied by the host environment; the database module does not load `.env`. The app listens on `PORT` (default 5000). Production also requires `APP_ORIGIN` to be the exact HTTPS origin. Store production secrets in the host's secret manager, not `.env` or Git.

## Vercel project setup

Use the repository root as the Vercel project root. Root `index.js` exports the Express app without starting a listener; `backend/server.js` remains the canonical app and local `npm start` keeps its listener. `npm run build` prepares frontend CSS and JavaScript under `public/`; HTML is kept in the function bundle and sent only through Express page access checks. Vercel's static directory must contain assets only. Do not copy employee or administrator HTML pages into `public/`.

Connect the GitHub repository in Vercel, set Production Branch to `master`, and configure the production environment variables described in [Deployment](DEPLOYMENT.md). After configuration, a push to `master` will trigger a deployment. Review a preview deployment and isolated database before opening the production URL. This workspace has not deployed the project.

## Test suite

Run `npm test` from `backend/`. It uses Node's built-in test runner and tests TLS option validation, session configuration/pool sharing, sanitized error responses, CSRF, authentication middleware, and page authorization. These are unit tests; they do not connect to MySQL or prove a live TLS handshake. A separate isolated staging run is required against the chosen managed database version.

## Limitations

- The project owner reports organizational migration and application testing on MariaDB 10.4.32. MySQL 8.4 compatibility and public hosting remain unverified.
- The in-memory rate limiter is unsuitable for coordinated multi-instance use.
- CSP is disabled pending removal/nonce/bundling of inline scripts/styles and external CDN assets.
- Demo `.invalid` addresses cannot receive email verification or recovery messages.
- The legacy root-level application and its schema are separate; do not mix them with this installation.
