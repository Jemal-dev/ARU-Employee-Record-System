# Local installation

This guide covers the canonical app at `backend/server.js`. Use a fresh, dedicated database containing only synthetic data. Do not point this development application at university employee records.

## Requirements

- Windows, Node.js, and npm.
- MariaDB or MySQL compatible with the SQL in `database/schema.sql`.
- A newly created empty database and a least-privilege database account.
- SMTP configuration only when exercising email verification or password recovery.

The repository does not pin an exact Node.js version. Confirm the runtime against the deployed dependency versions before hosting.

## Database setup

1. Create a new empty database dedicated to this installation. Do not reuse an existing or real-data database.
2. Import `database/schema.sql`.
3. Import `database/organizational-seed.sql` immediately afterward. This inserts the organizational hierarchy, 40 departments, and the separate unclassified Postgraduate Diploma in Teaching program.
4. `database/organizational-seed.json` is the shared source mapping used by the seed and existing-database migration. The stable unit IDs are project-owned internal IDs, not official university IDs; never generate them from names.
5. For an existing department catalogue, review `backend/migrations/addOrganizationalHierarchy.js` and its verification guide. The migration maps existing rows by exact approved names and stops on missing, duplicate, unexpected, or conflicting data. It does not recreate department rows. It requires explicit opt-in and exact database-name confirmation. Do not use it for fresh installs.
6. Do not mix in root-level `schema.sql`, which belongs to a separate legacy application.

The migration has been exercised in the project's isolated MariaDB 10.4.32 synthetic test environment according to the project owner's test report. This guide does not authorize running it against another database.

## Configure and start

Copy `backend/.env.example` to `backend/.env` locally, then set the database, session, and application-origin values for your isolated environment. Keep `.env` out of source control. Use a unique session secret and a database account limited to this application database. SMTP settings can remain unset when email flows are not being tested.

From PowerShell, at the project root:

```powershell
Set-Location backend
npm install
npm start
```

Open the local application origin configured in the environment. Stop the app with Ctrl+C. Do not use real employee information in a demo.

## Demo accounts

The instructor demo uses explicitly provisioned synthetic accounts. Follow [Demo Environment](DEMO-ENVIRONMENT.md) for the restricted provisioning script. It prompts for passwords in the terminal and does not store plaintext credentials. Never publish demo passwords or use this utility against a non-demo database.

## Limitations

- Isolated MariaDB 10.4.32 migration and fresh-install checks, application integration checks, and manual administrator/staff demo login tests are reported as passed by the project owner; these are not production certification.
- Managed-host compatibility, public deployment, live SMTP delivery, backup/restore, and production operations have not been validated.
- Automated regression scripts are not currently available through the package scripts.
- The root-level legacy app and its database schema are outside this installation path.
