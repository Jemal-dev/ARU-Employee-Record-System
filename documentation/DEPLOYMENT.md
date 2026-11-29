# Deployment preparation

This is a readiness checklist, not a deployment procedure. No hosting provider has been selected and nothing has been deployed. Do not use real employee data until the institution has approved the system, privacy controls, and hosting.

## Blockers to resolve first

- **Schema:** authoritative definitions for `organizational_units`, `departments.unit_id`, and `departments.subunit_type` are missing from the canonical schema although application queries depend on them.
- **Private pages:** `backend/server.js` now uses explicit session/role checks for private HTML and limits static serving to assets. Verify direct unauthenticated access and role behavior in an end-to-end app run before public hosting; this offline phase only ran mock/static checks.
- **Regression:** package test commands are placeholders; full database-backed behavior has not been verified.
- **Incomplete UI pages:** the mapped Positions and User Management HTML pages are zero bytes; they fail the page response check and need deliberate implementation or route removal before a demo.
- **Data:** `database/sample-data.sql` is an empty local placeholder and is ignored. A synthetic demo dataset must be created and reviewed.
- **Operations:** SMTP delivery, production reverse proxy, backup/restore, and real host configuration have not been tested.

The application queries imply a join from `departments.unit_id` to `organizational_units.unit_id`, use organizational unit types `College`/`School`, and filter department subunits as `Department`. The repository does not define the key types/constraints, foreign-key behavior, allowed type values, nullability, or how existing department rows should be assigned. Root `schema.sql` defines an older, incompatible `departments` shape (`id`, `name`, `college`, `head_name`) and selects the legacy database; it is not authoritative for the canonical app. These assumptions are not an authoritative schema.

## Production checklist

- [ ] Institution/owner approves the use case, data handling, public exposure, and retention policy.
- [ ] Create a dedicated production database on a supported, maintained database host. Apply reviewed schema/migrations after backup and staging rehearsal. Use a least-privilege service account.
- [ ] Resolve the organizational-unit schema gap from authoritative DDL; do not infer relationships.
- [ ] Configure production environment variables out of source control: `NODE_ENV=production`, `PORT`, `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`, `SESSION_SECRET` (at least 32 bytes), `APP_ORIGIN` (HTTPS origin), and `TRUST_PROXY_HOPS` for the actual proxy topology.
- [ ] Keep `.env` out of GitHub and hosting logs. Use the host's secret manager and rotate credentials if ever exposed.
- [ ] Terminate HTTPS at a trusted reverse proxy/load balancer. Configure Express proxy trust to the exact trusted hop count; verify secure cookies end-to-end.
- [ ] Session cookies are configured HttpOnly, SameSite=Lax, and Secure in production. Confirm session store availability, expiration, cleanup, and behavior across restarts/instances.
- [ ] Configure SMTP credentials and sender, SPF/DKIM/DMARC as appropriate, and test verification/reset messages without real staff records.
- [ ] Keep frontend/API same-origin unless a deliberate cross-origin architecture is introduced. Canonical server currently does not enable CORS; do not add `*` origins. If separated, explicitly allow only the production frontend origin and credentialed requests.
- [ ] Run browser tests for the session-bound CSRF token on login, registration, logout, and all authenticated write forms. Ensure any future client uses the shared fetch wrapper or sends `X-CSRF-Token` itself.
- [ ] Verify private-page authorization in a running app, including direct URLs, all roles, and public assets. Verify APIs for each role.
- [ ] Replace or centralize process-local rate limiting before multi-instance deployment; current limiter state is in memory per process.
- [ ] Create encrypted, access-controlled, off-host database backups with a documented retention policy. Test restore into a separate database. Settings exports contain sensitive employee data and document/photo blobs, so handle as private data.
- [ ] Create a separate synthetic demo environment and synthetic accounts. No public demo credentials or real employee data.
- [ ] Validate file/document and photo handling, database sizing, upload limits, logging, monitoring, error reporting, and incident response. Current document/photo records are stored as database binary data.
- [ ] Select a host that supports the required Node.js runtime, long-running Express process, environment secrets, outbound SMTP, network-restricted database access, HTTPS, and persistent operational logs.
- [ ] Run reviewed regression, security, accessibility, and restore tests in staging. None are certified by this offline phase.
- [ ] Add and verify a final centralized Express error handler; confirm production errors do not include stack traces or database details.
- [ ] Restrict database network access to the application host. Do not expose MariaDB publicly; use a private network/firewall and a least-privilege database account.

## Search indexing

Use a separate public project landing page for portfolio information. It can have a descriptive title such as “ARU Employee Record System — Full-Stack Demo Project” and a summary describing the technology and synthetic-data demo. Do not index login, registration, dashboard, staff, employee, or other private application pages.

Only publish `sitemap.xml` entries for public landing/documentation pages. Exclude application routes. A `robots.txt` disallow rule is a crawler hint, not access control. Keep private routes authorization-protected, add `noindex` where appropriate, and verify unauthenticated requests before connecting Search Console. Add the public domain to Google Search Console only after public-page review and authorization.
