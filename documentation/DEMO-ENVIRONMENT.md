# Instructor demo environment

This is a local instructor demonstration using fictional records only. It is separate from production and is not intended for public network exposure. The project owner reports that the demo database was prepared and that both demo account logins and the staff role restriction were manually verified. Other feature-level checks should be repeated in the target demonstration environment.

## Synthetic accounts

| Display name | Username | Role | Employee link |
|---|---|---|---|
| Demo HR Administrator | `demo_hr_admin` | `admin` | None |
| Demo Staff | `demo_staff` | `staff` | `TEST-EMP-001` |

These accounts use fictional `.invalid` addresses. Passwords are chosen locally during provisioning and must never be placed in this document, source code, command arguments, screenshots, or handouts.

## Account provisioning

`backend/scripts/provision-demo-accounts.js` is a local-only provisioning tool. It refuses to run unless its explicit authorization flag and the exact demo database settings are provided. It does not load `backend/.env`, requires an interactive terminal, prompts for password and confirmation without echoing input, hashes passwords with bcrypt, marks only the two named synthetic accounts as verified, and stops if either account or the linked employee is already associated with a user. It never overwrites existing accounts.

Run the script only against a fresh, isolated synthetic demo database, using a database account scoped to that database. Use the PowerShell instructions from the project owner or a trusted local operator; do not publish local host, port, account, or data-directory settings in a public repository. The script's own fixed target checks are the authority for permitted provisioning.

## Dataset

The synthetic dataset is reported to contain eight organizational units, 40 departments, one separate unclassified program, five positions, and 20 fictional employees (`TEST-EMP-001` through `TEST-EMP-020`), with attendance, leave, and payroll examples. Audit-record examples were not part of the prepared dataset at the time this guide was last reviewed. Addresses use the reserved `.invalid` domain.

School of Medicine has no assigned departments. School of Law is directly under Arsi University. The 40 departments retain their approved College/School parent assignments. Stable organizational unit IDs are project-owned internal IDs and are not official university identifiers.

## Operation and export

Keep both the database and application bound to loopback during local instruction. Use dedicated synthetic database credentials and a random session secret supplied through the process environment. Do not expose the database listener publicly or use a production `.env` file.

For a future managed-host demo, first confirm engine/version compatibility, create a separate empty database, export only the synthetic demo database using an interactive/protected credential source, and restore only into that new target. Protect the export as sensitive data, validate counts and relationships, then test the application and restore procedure before any public demonstration. No hosting provider has been selected or validated; this document is not a deployment authorization.

Never export, merge, or demonstrate real employee data. Do not publish demo passwords, local connection details, database dumps, or private uploads.
