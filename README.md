# ARU Employee Record System

A web application for managing employee records and related university staff workflows. The canonical application is the Express server in `backend/server.js`, which serves the frontend and JSON API from the same origin.

> **Project status:** This is a development version for learning and a future synthetic-data demo. It is not a production-ready or approved university system. The canonical schema lacks organizational-unit definitions required by application queries, and the application has not been regression-tested against the current database. Never point this development copy at a real employee database.

## Objectives

- Centralize employee and staff account administration.
- Support common employee lifecycle workflows through a browser interface.
- Demonstrate a full-stack application using Express, MariaDB/MySQL, and a responsive frontend.

## Features represented in the source

- Registration, email verification, login, logout, password recovery, and session-backed authentication.
- Employee records and staff account linking, with separate personal contact and university email fields.
- Department management, attendance, leave requests/review, payroll records, employee documents, and reports.
- User/role administration APIs, system settings, audit events, and staff self-service routes.
- Same-origin frontend and API served by Express.

These features are not all verified as operational. Availability depends on a compatible database schema, configuration, test data, and completed pages. See [Project architecture](documentation/PROJECT-ARCHITECTURE.md) and [Security](documentation/SECURITY.md) for known gaps.

**Known incomplete pages:** Positions and User Management are empty in the local working copy, although the server maps both routes as private pages. They are omitted from this public set and will fail to render from this checkout. Several unused controller/model and frontend placeholder files are also empty. Complete or remove these placeholders deliberately before presenting the app as fully functional.

## Technologies

- Node.js, Express, `mysql2`, MariaDB/MySQL
- HTML, CSS, and browser JavaScript
- `express-session` with a MySQL session store
- `bcryptjs`, Helmet, Nodemailer, and dotenv

## Architecture

```text
Browser
  -> backend/server.js (frontend pages and /api/* routes)
       -> MySQL/MariaDB application database and session store
       -> SMTP provider (verification/reset messages, when configured)
```

The local working copy also contains an older root-level application. It is retained locally but excluded from the prepared public repository set. This README documents only the canonical `backend/server.js` application. Do not mix the root-level schema, seed, or server with the canonical setup.

## Project structure

```text
backend/                  Canonical Express app, routes, services, migrations
  server.js               Canonical application entry point
  .env.example            Canonical configuration template
  migrations/             Explicit database migration scripts
database/
  schema.sql              Canonical fresh-install schema (known gap below)
documentation/            Setup, deployment, security, and architecture notes
frontend/                 Browser pages, styles, and JavaScript
middleware/, routes/,     Legacy root-level application; not canonical
public/, server.js,
schema.sql, seed.js
```

## Local setup (preliminary)

See [Installation](documentation/INSTALLATION.md) for detailed steps. In brief, install Node.js and XAMPP, create a **new, empty local demo database**, and configure `backend/.env` from `backend/.env.example`. The XAMPP MariaDB instance is currently reported as being in recovery; this preparation did not connect to or operate it. Wait until it is safely restored before attempting local startup.

The current canonical schema is not yet a complete startup guarantee: department/dashboard queries refer to `organizational_units` and department unit/subunit columns absent from `database/schema.sql`. Obtain the authoritative schema definition before importing or running the app. Never use the legacy root `schema.sql` as a substitute.

Application queries imply `departments.unit_id` joins `organizational_units.unit_id` and use `College`/`School` unit types and `Department` subunit values. The repository does not define the key types, constraints, foreign-key behavior, full allowed values, or a safe mapping for existing departments. Obtain the authoritative university schema; do not guess these relationships.

When the database and schema are ready:

```powershell
cd backend
npm install
npm start
```

Then open the configured local origin (the template defaults to `http://localhost:5000`). These commands are documentation only and were not run during this offline preparation.

## Configuration

Copy `backend/.env.example` to `backend/.env` and set values locally. Set `DB_NAME` to the dedicated demo database you created; the template's default database name must not be used without review. Never commit `.env` or place secrets in source, screenshots, issue reports, or logs. See [Security](documentation/SECURITY.md).

## Screenshots

No screenshots are included yet. Add reviewed, synthetic-data screenshots under `documentation/screenshots/` and link them here. Ensure browser address bars, personal data, account identifiers, and secrets are not visible. Existing campus and university image assets are excluded from the staged set until their publication rights are confirmed; replace or approve them before presenting the public UI.

## Demo data

There is no public demo account, administrator bootstrap flow, or hosted demo. Initial administrator provisioning is intentionally not included in this public repository. Arrange a reviewed, one-time provisioning method for a dedicated synthetic-data database before demonstrating the app; do not reuse local account utilities or publish credentials. Do not publish real employee information. No demo seed or migration fixture is included.

## Security and deployment

The app includes password hashing, email verification, role checks, session-bound CSRF tokens, rate limits, Helmet, and secure production session-cookie settings. Private HTML now uses explicit session and role checks, but needs end-to-end verification. The project is not production-ready: the in-memory rate limiter is process-local, SMTP and production hosting are unverified, and database schema gaps remain. Read the [deployment checklist](documentation/DEPLOYMENT.md) and [security review](documentation/SECURITY.md).

## Developer

Developer name, portfolio URL, and contact: **to be added by the project owner**. Add only contact details intended for public display.

## License

`backend/package.json` declares ISC metadata, but the repository has no `LICENSE` file. Confirm the intended license and add its full text before inviting reuse or contributions.
