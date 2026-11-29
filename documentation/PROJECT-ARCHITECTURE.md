# Project architecture

## Canonical request flow

`backend/server.js` is the canonical application entry point. It initializes sessions and security middleware, serves approved frontend pages/assets, and mounts the JSON API routes. MariaDB/MySQL stores application data and sessions; Nodemailer supports verification and password recovery when configured.

```text
Browser pages and assets
          │ same-origin HTTP
          ▼
backend/server.js ── authentication, employees, departments, attendance,
          │           leave, payroll, documents, reports, users, settings, staff
          ├── MariaDB/MySQL database and session store
          └── SMTP provider (optional)
```

## Main components

- `backend/routes/`: API endpoints and request handling.
- `backend/controllers/`, `models/`, `services/`, `utils/`: supporting code; only modules imported by the canonical server/routes are part of its active request path.
- `backend/middleware/`: authentication, authorization, audit, CSRF, and rate-limit controls.
- `backend/migrations/`: explicit schema/data migrations, including the organizational hierarchy migration.
- `database/schema.sql`: fresh-install schema; `database/organizational-seed.sql` provides hierarchy seed rows from the shared `organizational-seed.json` mapping.
- `frontend/`: browser pages, scripts, styles, and static assets.

## Data model

The schema includes users, employees, departments, positions, organizational units, programs, attendance, leave, payroll, documents, email tokens, audit logs, and settings. Employees retain their existing department and position identifiers.

Organizational units represent Arsi University, five colleges, School of Law, and School of Medicine. The 40 approved department rows retain existing department IDs when migrated and are assigned to their confirmed College or School. School of Medicine has no assigned departments. Postgraduate Diploma in Teaching is a separate program with an unset category. Project-owned unit IDs are stable internal identifiers, not official university IDs.

## Legacy application

Root-level `server.js`, `routes/`, `middleware/`, `public/`, `schema.sql`, and `seed.js` belong to a separate older application. Do not mix its setup or schema with `backend/server.js`.

## Verification limits

The project owner reports successful isolated MariaDB 10.4.32 organizational migration/fresh-install tests, application integration checks, and manual demo login/role checks. No production host, live SMTP delivery, managed-host restore, or public deployment has been validated. See [Security](SECURITY.md) and [Deployment](DEPLOYMENT.md).
