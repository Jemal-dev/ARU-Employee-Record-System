# HR messaging migration

`addHrMessaging.js` is a manual migration. Application startup does not import or run it. A fresh database needs `database/schema.sql`, `database/organizational-seed.sql`, and this HR messaging migration. Do not run it against a database until the target, backup, and schema have been reviewed and approved.

## Fresh database setup

Import the base schema and organizational seed into a new, empty database, then use the runner that matches the database environment. Each runner checks its pinned target; do not repoint one runner at another environment.

- **Local MariaDB** (`aru_employee_db`, localhost, port 3306, MariaDB 10.4.32): from the repository root, enter the `backend` directory with `cd backend`. From there, run `node scripts/runHrMessagingMigration.js --check`; then set `RUN_HR_MESSAGING_MIGRATION=YES` and run `node scripts/runHrMessagingMigration.js --apply` from the same directory.
- **TiDB staging** (`aru_employee_staging`): `node backend/scripts/runHrMessagingTiDBMigration.js --check`, then set `RUN_HR_MESSAGING_TIDB_MIGRATION=YES` and run `node backend/scripts/runHrMessagingTiDBMigration.js --apply`. The runner loads `backend/.env.tidb-staging` and requires a verified CA file.
- **TiDB production** (`aru_employee_production`): `node backend/scripts/runHrMessagingProductionMigration.js --check`, then set `RUN_HR_MESSAGING_PRODUCTION_MIGRATION=YES` and run `node backend/scripts/runHrMessagingProductionMigration.js --apply --confirm aru_employee_production`.

The migration is the single source of the HR messaging table definitions; they are intentionally not duplicated in `database/schema.sql`. Start the application after the selected runner verifies the migration as applied or already applied.

## Tables and effects

The migration creates `hr_conversations` first and `hr_messages` second. It does not alter `users`, `employees`, or any other existing table, and it does not update existing records. The foreign keys preserve history when a user or employee is removed by setting the corresponding ID to `NULL`. Deleting a conversation cascades to its messages, so the application intentionally has no conversation deletion route or service operation.

The tables use InnoDB and `utf8mb4_unicode_ci`, matching the canonical schema convention. The migration preflight checks table engine, collation, columns, indexes, and foreign-key targets/deletion rules when both named tables already exist. It reports `already_applied` only for a matching schema; existing tables with a different schema are never silently accepted or overwritten.

## Preflight and partial states

- If neither table exists, `up(connection)` creates the two tables in dependency order.
- If both exist and exactly match the expected schema, it returns `{ state: 'already_applied' }` without running DDL.
- If exactly one exists, it stops with `HR_MESSAGING_PARTIAL_STATE` and runs no DDL.
- If both exist but the definitions do not match, it stops with `HR_MESSAGING_SCHEMA_MISMATCH` and runs no DDL.
- MariaDB DDL is not transactional. If creation of `hr_messages` fails after `hr_conversations` succeeds, the migration reports `HR_MESSAGING_SECOND_TABLE_FAILED`; it does not automatically drop the first table. Existing application tables are not modified. A later invocation detects the partial state and stops.

For either partial-state error, do not rerun blindly and do not drop a table automatically. First make and verify a full backup. Inspect both names with `SHOW CREATE TABLE` and check whether either contains data. If the existing table is an exact migration-created definition and has no application data, a database owner can decide whether to create the missing table from the migration SQL or remove the verified partial table. If a definition differs or contains data, stop and plan a manual recovery; preserve it until its contents and ownership are understood.

## Rollback

Rollback permanently deletes all HR conversations and messages. Stop the application first, take and verify a backup, and get explicit approval before running either statement. Drop the child table first because it references the conversation table:

```sql
DROP TABLE hr_messages;
DROP TABLE hr_conversations;
```

Do not use this rollback to resolve an unknown partial state. Inspect the tables and any stored data first. There is no automatic rollback and the migration intentionally does not remove tables on failure.

## Search indexes

The existing indexes cover conversation ordering/status, message history, and per-conversation unread checks. Admin message search currently uses substring matching (`LIKE '%term%'`), which is functional but cannot use a normal B-tree index for the message body. The current database has a small employee set and expected early message volume is modest, so this migration does not add a full-text index or change search behavior. Monitor query latency and `EXPLAIN` results as usage grows; if message volume warrants it, separately design and test a MariaDB InnoDB `FULLTEXT` index plus matching query semantics before adding schema changes.
