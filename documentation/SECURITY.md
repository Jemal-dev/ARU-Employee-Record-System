# Security notes

This is an implementation review, not a security certification. Use only synthetic demonstration records. Do not connect the application to real university employee data.

## Database transport security

`backend/config/databaseTls.js` builds MySQL2 TLS options from `DB_SSL_CA`. In production the CA is required, PEM escapes are normalized, invalid CA data is rejected, and both `rejectUnauthorized` and `verifyIdentity` are true. The application pool is passed to `express-mysql-session` as its existing connection pool so sessions reuse the same verified TLS connection. No certificate contents or credentials are logged.

Local development without `DB_SSL_CA` continues to use a non-TLS connection. If a local CA is supplied, TLS verification is enabled there too. Production must never omit the CA or disable verification.

## Sessions

The app uses persistent `express-mysql-session` sessions. Cookies retain `HttpOnly` and `SameSite=Lax`; `Secure` is enabled when `NODE_ENV=production`. Existing 30-minute default/session-settings behavior and the 30-day remember-me maximum are retained. `createDatabaseTable` is disabled, and the runtime checks for `sessions` before it starts. The table is part of `database/schema.sql`; the runtime database account needs SELECT/INSERT/UPDATE/DELETE access but no CREATE TABLE privilege for sessions. See [Installation](INSTALLATION.md) for the table definition/setup.

The session store is `express-mysql-session` 3.0.3. Its MySQL2 option mapper omits `ssl`, so giving it a separate host/user configuration would create a pool without the app's TLS options. Passing the already TLS-configured pool avoids that path.

## Request and error controls

- Unsafe `/api` methods use a session-bound CSRF token checked in constant time.
- Authenticated page and API access is role-checked.
- A centralized error handler now maps known HTTP statuses, returns generic API/text errors, and logs only a status, method, route template, and safe diagnostic code/name. It never logs error messages, SQL, stack traces, request bodies, or credentials.
- Helmet is enabled and production HSTS is configured. Content Security Policy remains disabled because pages contain inline scripts/styles and external CDN assets; remove or nonce/bundle these before enforcing CSP.
- Rate limits remain in an in-process map. They reset on restart and do not coordinate between instances. Use shared/distributed storage or managed edge protection before public or multi-instance operation.
- Configure `TRUST_PROXY_HOPS` to the exact trusted reverse-proxy count. A wrong value can invalidate client IP-based throttling assumptions.

## Remaining risks

- No live database TLS handshake was performed. Unit tests verify config construction and fail-closed settings, not provider certificate behavior.
- Existing application/database tests were run against MariaDB 10.4.32 per the project owner. MySQL 8.4 compatibility has not been tested.
- Session DDL, least-privilege grants, multi-instance rate limits, CSP, SMTP delivery, public ingress, backups/restores, and incident response require target-environment validation.
- Demo account addresses use `.invalid`; they cannot receive verification or recovery mail. Never publish their passwords.
- Uploaded documents are stored as database BLOBs. Protect database exports and backups as sensitive files; malware scanning and content-disarm are not implemented.

## Environment secrets

Production configuration includes `DB_SSL_CA` in addition to database credentials, `SESSION_SECRET`, `NODE_ENV=production`, `APP_ORIGIN`, and the accurately configured `TRUST_PROXY_HOPS`. Store values in the hosting secret manager. Never commit `.env`, certificates/private keys, DB passwords, session secrets, account passwords, password hashes, or exports.
