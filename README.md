# ARU Employee Record System

A Node.js and Express application backed by MariaDB/MySQL. The canonical application entry point is `backend/server.js`; it serves the frontend and JSON API from one origin.

> **Project status:** This is a development and instructor-demo project using synthetic records. It is not an institution-approved or production-ready university system. Do not connect it to real employee records or expose a demo instance publicly.

## Features

- Employee records and staff self-service, with university email verification and password recovery.
- Department listing, creation, editing, deletion checks, and organizational-unit assignment.
- University, college, and school hierarchy with distinct direct and descendant-inclusive employee counts.
- Attendance, leave requests, payroll, document access, reports, settings, and role-based administration.
- Session authentication, role checks, CSRF protection, rate limits, password hashing, and audit events.

The owner reports that isolated MariaDB 10.4.32 migration/fresh-install checks and application integration checks passed, and that manual demo administrator/staff login and staff role restrictions passed. Those results are not a production certification. See [Deployment](documentation/DEPLOYMENT.md) and [Security](documentation/SECURITY.md) for remaining limits.

## Organizational data

The approved hierarchy consists of Arsi University, five colleges, School of Law directly under the University, and School of Medicine under the College of Health Sciences. The 40 departments are assigned to their approved parent units. School of Medicine has no departments. Postgraduate Diploma in Teaching is stored separately as an unclassified program.

Stable unit IDs are project-owned internal identifiers, not official university IDs. `database/organizational-seed.json` is the shared mapping; use the matching `database/organizational-seed.sql` after the schema for a fresh database. See [installation](documentation/INSTALLATION.md) and [final database design](documentation/FINAL-DATABASE-DESIGN.md).

## Install

Use a new, empty database containing only synthetic data. Import `database/schema.sql`, then `database/organizational-seed.sql`. Configure the application from `backend/.env.example` in a local, untracked `backend/.env`, install dependencies in `backend/`, and run `npm start`. Follow [Installation](documentation/INSTALLATION.md); never use the legacy root-level application schema for this app.

## Demo

The demo guide describes fictional data and the local-only account provisioning procedure. The provisioning script is deliberately restricted to the named synthetic demo database and requires explicit opt-in; it prompts for passwords without echoing them. Do not publish credentials, local connection settings, or private demo exports. See [Demo Environment](documentation/DEMO-ENVIRONMENT.md).

## Project structure

```text
backend/       Canonical Express app, API routes, services, middleware, migrations
database/      Canonical schema and organizational mapping/seed
frontend/      Browser pages, assets, styles, and scripts
documentation/ Setup, design, security, demo, and deployment guidance
```

Root-level `server.js`, `routes/`, `middleware/`, `public/`, `schema.sql`, and `seed.js` belong to a separate legacy application. Do not mix them with the canonical setup.

## Known limitations

- No production host, live email delivery, or managed-host restore has been validated.
- The current rate limiter is process-local; multi-instance production requires shared storage or edge protection.
- Inline page code and CDN assets prevent a strict Content Security Policy from being enabled as-is.
- No automated regression suite is available through the package test scripts.
- Confirm the intended license and add its full text before inviting reuse; package metadata alone is not a license file.

Never commit `.env` files, passwords, hashes, tokens, database exports, real employee information, or private uploads.
