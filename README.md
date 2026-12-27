# ARU Employee Record System

A Node.js and Express application backed by MariaDB/MySQL. The canonical application entry point is `backend/server.js`; it serves the frontend and JSON API from one origin.

> **Deployment status:** A Vercel production deployment exists, and its database health endpoint responds successfully. Full employee workflows, email delivery, and a safe preview environment have not yet been validated. Do not treat this as institution-approved for live HR or payroll data until the required approval, security review, and end-to-end verification are complete.

## Features

- Employee records and staff self-service, with university email verification and password recovery.
- Department listing, creation, editing, deletion checks, and staff counts by department.
- Attendance, leave requests, payroll, document access, reports, settings, and role-based administration.
- Session authentication, role checks, CSRF protection, rate limits, password hashing, and audit events.

The automated test suite covers selected security controls; it is not a full feature regression suite. See [Deployment](documentation/DEPLOYMENT.md) for the current Vercel setup and remaining release requirements.

## Department data

The dashboard reports distinct employee counts by department. Organizational-unit hierarchy storage has been retired. `database/organizational-seed.sql` seeds the 40 department names and the separate unclassified Postgraduate Diploma in Teaching program.

## Install

For local development, create a new, empty database and import `database/schema.sql` and `database/organizational-seed.sql`. Then apply the HR messaging migration with the runner pinned to that database environment; see [the migration instructions](backend/migrations/README.md). Application startup does not run migrations. Configure `backend/.env` from `backend/.env.example`, install dependencies from the repository root with `npm install`, and run `npm start` from the repository root. The start command compiles the local Tailwind stylesheet before starting the backend. Never import the schema over an existing database without a reviewed migration and backup.

## Project structure

```text
backend/       Canonical Express app, API routes, services, middleware, migrations
database/      Canonical schema and department/program seed
frontend/      Browser pages, assets, styles, and scripts
documentation/ Deployment and test fixtures
```

Root-level `server.js`, `routes/`, `middleware/`, `public/`, `schema.sql`, and `seed.js` belong to a separate legacy application. Do not mix them with the canonical setup.

## Known limitations

- Production SMTP is not configured, and Vercel Preview has no environment variables or separate staging database.
- The current production deployment has only received public-page, authorization-boundary, CSS-asset, and database-health smoke checks; authenticated workflows are not yet verified.
- The current rate limiter is process-local; multi-instance production requires shared storage or edge protection.
- Inline page code and external Google Fonts still need review before a strict Content Security Policy can be enabled.
- The automated regression suite currently covers selected security controls, not all application workflows.
- Confirm the intended license and add its full text before inviting reuse; package metadata alone is not a license file.

Never commit `.env` files, passwords, hashes, tokens, database exports, real employee information, or private uploads.
