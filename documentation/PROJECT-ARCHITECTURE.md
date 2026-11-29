# Project architecture

## Canonical request flow

`backend/server.js` is the canonical application entry point. It initializes configuration, security middleware and sessions, serves the `frontend/` directory, then mounts JSON API route groups. MySQL/MariaDB stores application records and sessions. Nodemailer can send verification and password-reset messages when SMTP is configured.

```text
frontend browser pages and scripts
             │ same-origin HTTP
             ▼
backend/server.js ── /api/auth, employees, departments, attendance,
             │       leave, payroll, documents, reports, users, settings, staff
             ├── MySQL/MariaDB data and session store
             └── SMTP provider (optional configuration; untested)
```

## Main components

- `backend/routes/`: API route groups and request handling.
- `backend/controllers/`, `models/`, `services/`, `utils/`: backend logic, persistence helpers, mail and supporting functions.
- `backend/middleware/`: authentication, role, validation, and request controls.
- `backend/migrations/`: explicit database migration scripts. They must be reviewed for their allowlist/opt-in requirements before use; this architecture note does not direct their execution.
- `database/schema.sql`: intended canonical fresh-install schema.
- `frontend/pages/`, `frontend/js/`, `frontend/css/`, `frontend/assets/`: browser pages and presentation resources.
- `documentation/`: project and operational documentation.

## Legacy application

Root-level `server.js`, `routes/`, `middleware/`, `public/`, `schema.sql`, and `seed.js` are a separate older application. They are retained and are not the canonical app described here. Root `schema.sql` selects its own database; do not mix it with `backend/server.js` instructions.

## Data model notes

The canonical schema includes users, employees, departments, attendance, leave, payroll, documents, email tokens, audit logs, and settings. Employee identity is split between personal `contact_email` and official `university_email`; `users.email` remains the account email.

**Known unresolved gap:** canonical route/query code references `organizational_units` and `departments.unit_id` / `departments.subunit_type`, but `database/schema.sql` does not define them. Searches of SQL files, migrations, and project documentation found no authoritative definitions. Root `schema.sql` uses a legacy departments shape and database, so it is not a valid source. Do not infer the missing relationships; obtain the intended DDL from the project owner/institution and update schema/migration documentation only after review.

## Security boundary note

Private HTML is served through explicit session and role checks; static middleware serves only asset directories. State-changing API requests require a session-bound CSRF token supplied by the shared frontend fetch wrapper. These controls were checked statically and with mocked middleware calls, not through a running HTTP server. Verify direct page access, API roles, and CSRF flows before public hosting. See [Security](SECURITY.md).

## Verification status

This is a static architecture description. Full startup, endpoint behavior, database compatibility, SMTP delivery, authorization, and production operation have not been verified in this documentation phase.
