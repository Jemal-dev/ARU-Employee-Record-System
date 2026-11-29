# Deployment readiness

This is a readiness checklist, not a deployment procedure. No application has been deployed and no hosting provider has been selected. The project is a synthetic-data demo and has not been approved for university production use.

## Current implementation

- The canonical application is `backend/server.js` with frontend pages under `frontend/` and route groups under `backend/routes/`.
- `database/schema.sql` defines the organizational units, extended departments, and programs tables. Import `database/organizational-seed.sql` after the schema for the approved eight-unit/40-department/program hierarchy.
- Existing-database migration is implemented in `backend/migrations/addOrganizationalHierarchy.js`. It requires explicit opt-in and exact database confirmation, refuses the protected real-data database name, and stops when department mappings or existing relationships are unexpected.
- The owner reports successful isolated MariaDB 10.4.32 migration/fresh-install checks, application integration suites, and manual demo account login/role checks. These results do not certify production readiness.

## Production blockers and work

- Obtain institutional approval for the use case, data handling, privacy, retention, and public exposure.
- Confirm compatibility with the selected managed database engine/version. Perform a separate synthetic staging restore and application test.
- Configure HTTPS behind a correctly trusted reverse proxy, secure cookies, secrets from a secret manager, and a least-privilege database account.
- Replace or centralize the process-local rate limiter before multi-instance hosting.
- Configure and test SMTP delivery, backup/restore, monitoring, incident response, and operational logging.
- Review document/photo storage and exports as sensitive data; validate upload limits, access controls, retention, and restore handling.
- The current pages use inline scripts/styles and CDN resources, so a strict Content Security Policy needs a frontend bundling or nonce-based change before enforcement.
- Add and run an automated regression suite. Existing package test scripts are not a complete suite.
- Confirm and publish the intended license before inviting reuse.

## Before any public demonstration

- Use only the synthetic demo dataset and local demo accounts.
- Keep the database private and the demonstration app behind suitable access controls; never expose a database listener publicly.
- Do not publish passwords, hashes, tokens, local connection settings, exports, or employee records.
- Verify direct page/API authorization, CSRF behavior, document access, and backup/restore in the target environment.
- Do not treat a GitHub release as authorization to deploy or connect to real employee data.
