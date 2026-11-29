# Final database design

The approved organizational design is implemented in `database/schema.sql`, `database/organizational-seed.json`, `database/organizational-seed.sql`, and `backend/migrations/addOrganizationalHierarchy.js`. The project owner reports successful isolated MariaDB 10.4.32 fresh-install and migration verification. This report does not authorize execution against any other database.

## Model

- `organizational_units` stores the University, Colleges, and Schools in a parent-child hierarchy. The eight stable IDs are project-owned internal identifiers; they are not official university IDs and are not generated from names.
- `departments` retains its existing department IDs and columns, with `unit_id` and `subunit_type` added for unit ownership and compatibility.
- `programs` stores Postgraduate Diploma in Teaching separately, owned by the College of Education and Behavioral Sciences. `program_type` remains `NULL` until officially classified.
- Existing employee-to-department and employee-to-position keys remain in place.

## Approved units

| Internal ID | Unit | Type | Parent |
|---:|---|---|---|
| 1000 | Arsi University | University | — |
| 1100 | College of Business and Economics | College | Arsi University |
| 1200 | College of Health Sciences | College | Arsi University |
| 1210 | School of Medicine | School | College of Health Sciences |
| 1300 | College of Social Sciences and Humanities | College | Arsi University |
| 1400 | College of Education and Behavioral Sciences | College | Arsi University |
| 1500 | College of Agriculture and Environmental Sciences | College | Arsi University |
| 1600 | School of Law | School | Arsi University |

`organizational-seed.json` is the shared mapping used by the SQL seed and migration. The department roster and parents are recorded in [Organizational Schema Requirements](ORGANIZATIONAL-SCHEMA-REQUIREMENTS.md). There are 40 departments; School of Medicine has none. Five Health Sciences departments are directly under the College of Health Sciences, and Law departments are under School of Law.

## Fresh installation

Import `database/schema.sql`, then `database/organizational-seed.sql`. The schema creates the required organizational tables; the seed inserts the eight units, 40 departments, and one unclassified program. The SQL seed does not create synthetic employees or demo accounts.

## Existing database migration

The migration only augments a compatible existing catalogue containing exactly the 40 approved department names. It preserves department IDs and row metadata, employee IDs and employee department/position relationships, and position IDs. It stops on missing, duplicate, unexpected, or inconsistent mappings and does not create department rows or automatically drop/reset tables. It checks for orphan employee references before mutation. DDL may implicitly commit in MariaDB, so a failed migration can leave partial schema changes that require manual review; it does not promise transactional rollback of DDL.

The script requires explicit `ALLOW_ORGANIZATIONAL_MIGRATION=YES` and an exact `CONFIRM_ORGANIZATIONAL_MIGRATION_DB` match to `DB_NAME`; it refuses `employee_records_db` case-insensitively and verifies the connected database before DDL. It never loads `.env`. Read [Installation](INSTALLATION.md) and [Migration Verification](ORGANIZATIONAL-MIGRATION-VERIFICATION.md) before any separately authorized run.

## Dashboard counts

Direct Employees counts distinct employees assigned through departments directly owned by a unit. Total Employees counts distinct employees in that unit and its descendants. A University total therefore includes descendants and employees are not double-counted within that total; parent totals overlap child totals by design. The canonical dashboard endpoint in `backend/server.js` uses a recursive CTE, supported by MariaDB 10.4.

## Verification and remaining limits

Migration/fresh-install and application integration checks are reported as passed by the project owner on an isolated MariaDB 10.4.32 environment. The current review did not connect to a database or execute SQL. Production hosting, managed-engine compatibility, live SMTP, and backup/restore remain unverified. Exact query-based verification checks are in the companion document; those queries should only be run against a separately approved synthetic database.
