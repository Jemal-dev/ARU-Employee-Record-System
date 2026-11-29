# Security review

This document records behaviors found in the canonical code and work still needed. It is not a security certification. No database or live application was accessed for this review.

## Controls present in code

- Passwords are hashed using `bcryptjs` (registration uses a configured work factor).
- Account registration uses university email, employee identity matching, and email verification; login requires verification.
- Staff-to-employee linking requires an authenticated, verified account and an active, currently unlinked employee matched by staff identifier and university email.
- Express session storage uses MySQL. Production cookie configuration includes HttpOnly, SameSite=Lax, and Secure.
- Production configuration validates required database/session/origin settings and requires an HTTPS application origin and sufficiently long session secret.
- Helmet security headers and production HSTS are configured. Content Security Policy is disabled in current code to accommodate inline assets/CDN usage.
- Authentication/registration flows have rate limits. The current implementation uses in-process memory, so limits are per process and reset on restart.
- Canonical API routes include role/authentication checks. The canonical frontend and API are intended to be same-origin; CORS is not enabled by the canonical server.
- State-changing `/api` requests now require a session-bound synchronizer token in `X-CSRF-Token`. A shared frontend fetch wrapper obtains a fresh token before mutations, including login and logout. Tokens are random, compared in constant time, and the token response is not cacheable.
- `.gitignore` excludes environment files, key/certificate formats, dependencies, database dumps, and common local upload/storage directories. The canonical `backend/.env.example` is allowed; the legacy root template is excluded with the legacy app.

## Findings requiring action

**Private pages:** explicit route-level session and role checks now protect known private HTML pages; static serving is limited to asset directories. Offline mock/static checks passed, but direct HTTP behavior remains unverified.

**Schema/query mismatch:** code expects organizational-unit tables/columns absent from the canonical `database/schema.sql`. Obtain authoritative schema documentation and reconcile safely before deployment.

The queries suggest `departments.unit_id` joins `organizational_units.unit_id`, with unit types `College` or `School` and subunit type `Department`. No DDL defines column types, primary/unique keys, foreign keys or delete behavior, nullability, full allowed-value rules, or a safe mapping/backfill for current departments. Root `schema.sql` has a legacy departments table with different columns and selects the legacy database; it cannot safely define the canonical relationship. Do not create this schema by guessing.

**Email configuration:** SMTP credentials are needed for verification and password recovery; delivery has not been tested. Do not claim those workflows are operational until tested.

**Rate limiting:** in-memory limits do not coordinate multiple processes and are not durable. Use a shared limiter store or edge protection for multi-instance production.

**CSRF verification:** protection is implemented, but browser-level login, registration, logout, and authenticated mutations were not exercised. Verify token/session behavior across session regeneration, timeout, and multiple tabs in a running app. This synchronizer-token approach does not protect against same-origin XSS; CSP remains disabled.

**Admin provisioning:** local account-creation and password-reset utilities are intentionally excluded from the public repository. The public source has no initial administrator bootstrap flow. Arrange and review a controlled provisioning method for a synthetic demo database before use.

**Sample SQL:** `database/sample-data.sql` is empty and ignored. Create reviewed synthetic seed data before a demo.

**Exports:** settings export includes employee data and document/photo binary content. Treat generated exports as confidential, protect access, and securely remove temporary copies according to policy.

**Error handling:** route handlers generally return generic 500 messages, and the employee-create response no longer reveals a database error code. No centralized Express error handler is mounted; unexpected errors fall through to Express's default handler. Add a final sanitized error handler and ensure production mode is always set on the host.

**Missing test suite:** both package files have placeholder test scripts. Security, role, session, and regression behavior needs automated and manual verification.

## GitHub handling

- Never commit `.env`, passwords, database connection strings, SMTP secrets, tokens, private certificates, production data, exports, or real employee documents/photos.
- Scan staged changes and repository history before publication. If a secret was ever committed, revoke/rotate it; deleting the current file does not remove it from Git history.
- The migration fixture is ignored and excluded from the public set. It contains test-only authentication hashes and university-domain addresses; do not reuse those records or hashes in a real environment.
- `backend/package.json` declares ISC metadata, but no `LICENSE` file is present. Confirm the intended license and include its full text before inviting reuse.

## Untested in this review

No login, registration, database, SMTP, migration, upload, export, or restore flow was run in this phase. MariaDB was expressly left untouched. Page authorization middleware was checked with mocks; backend JavaScript syntax and static page mappings were checked. Remaining findings are based on source/configuration inspection only.
