# Security notes

This is a source review, not a security certification. The project is for synthetic-data demonstration and is not approved for real employee records or public production use.

## Controls present in the canonical application

- Passwords are stored using bcrypt hashes; authentication, email verification, and recovery are implemented through the canonical auth routes and services.
- Session-backed authentication and role checks protect private pages and API routes.
- State-changing API requests require a session-bound CSRF token; the frontend receives a shared wrapper for requests.
- Helmet security headers are enabled. Production mode requires HTTPS origin and a sufficiently long session secret and sets secure session cookies.
- Authentication and registration use rate limiting. The limiter is in-process and resets on restart, so it is not sufficient for multi-instance deployment.
- The canonical server is same-origin and does not enable CORS. CSP is currently disabled because pages use inline code and CDN assets.
- `.gitignore` excludes environment files, common secret/key formats, database dumps, dependencies, and local upload/storage directories. Verify the actual commit candidate list before every publication.
- The demo provisioning utility uses explicit allowlist checks, an interactive hidden password prompt, bcrypt, and a transaction. It is intended only for its named synthetic demo database.

## Remaining risks

- Owner-reported isolated integration and demo login checks are useful evidence, not a security audit or production certification.
- SMTP delivery, public hosting, managed database behavior, multi-instance sessions/rate limits, and disaster recovery have not been validated.
- Review authorization and CSRF in the final target environment, including direct URLs, all roles, session renewal/expiry, and every state-changing endpoint.
- CSRF does not protect against same-origin XSS; CSP remains disabled.
- Settings exports and document/photo records may contain sensitive data. Treat exports and uploads as private and restrict access and retention.
- No license file is present; confirm the intended license before inviting reuse.

## GitHub handling

Never publish `.env` files, passwords, password hashes, reset/verification tokens, private keys, database backups/exports, real employee data, private uploads, or local database connection details. Check both tracked diffs and untracked files before staging. If a secret was previously committed, rotate it; deleting it from the current tree does not remove it from Git history.
