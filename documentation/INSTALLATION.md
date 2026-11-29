# Local installation

This guide is for the canonical app (`backend/server.js`) and a local synthetic-data demo. The current XAMPP MariaDB instance is reported to be in recovery. Do not attempt these database steps until the owner has restored it safely. This guide does not authorize database recovery or migration operations.

## Prerequisites

- Windows 11 and Node.js/npm.
- XAMPP MariaDB (the project environment has been reported as MariaDB 10.4.32 on port 3306).
- A new, empty local database reserved for this demo.
- SMTP credentials only if testing email verification and password recovery.

The project's exact supported Node.js version is not declared in `package.json`; pin and document one after compatibility testing.

## Database preparation

1. Confirm the local database service has been safely restored by its administrator.
2. Create a fresh database with a demo-specific name. Never reuse `employee_records_db` or another database containing real records.
3. Review `database/schema.sql` and resolve the known schema gap before import: application queries reference `organizational_units`, `departments.unit_id`, and `departments.subunit_type`, but the canonical schema does not define them. Do not invent those relationships; obtain the authoritative DDL.
4. Only after the schema is complete and reviewed, import `database/schema.sql` into the new demo database using phpMyAdmin or a local database client.
5. Do not import root-level `schema.sql`, which belongs to the legacy application and selects a separate database. Do not use the local-only migration fixture as an application seed; it is intentionally absent from the public repository set.

There is no verified canonical general-purpose seed flow. `database/sample-data.sql` is empty and contains no sample records. Prepare and review separate synthetic demo data before testing.

## Node and application configuration

From PowerShell:

```powershell
Copy-Item backend/.env.example backend/.env
```

Edit `backend/.env` locally. Set `DB_HOST=127.0.0.1`, `DB_PORT=3306`, a least-privilege local DB user, its password, and `DB_NAME` to the new demo database. Replace `SESSION_SECRET` with a randomly generated value of at least 32 bytes. Keep local development `APP_ORIGIN` consistent with the port and origin used in the browser. SMTP variables may remain blank if email-dependent flows are not being exercised, but verification and recovery email behavior will then be unavailable.

Never paste secrets into commands, source, or this documentation. Never commit `backend/.env`.

## Install and start

After database recovery and schema review, from the project directory:

```powershell
Set-Location backend
npm install
npm start
```

Open `http://localhost:5000` if `PORT` remains 5000. Stop the process with Ctrl+C. These commands have not been run as part of the offline documentation work; the full app/database startup remains unverified.

## Admin and test accounts

The public repository intentionally excludes local administrator-creation, password-reset, and database-test utilities. A fresh checkout therefore has no included initial administrator provisioning flow or demo account. Arrange and review a one-time provisioning method for a dedicated synthetic-data database before a demonstration. Never use real staff details or publish account credentials.

## Current limitations

- Missing organizational-unit DDL prevents confirming full route compatibility.
- The root-level app is legacy and has a separate configuration/schema; this installation guide does not cover it.
- Automated tests are placeholders; no regression suite is available through the package scripts.
- SMTP, email delivery, and complete login/role flows were not exercised in this offline phase.
