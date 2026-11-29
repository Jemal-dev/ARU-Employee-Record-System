# Organizational Schema Requirements

**Status:** Investigation only. This document records application behavior and unresolved requirements. It does not approve or define a database schema.

**Scope:** Canonical application in `backend/server.js`, its mounted route modules, frontend pages, and `database/schema.sql`. No database connection or SQL execution was used to prepare this document.

## Summary

The application code assumes that `organizational_units` exists and contains `unit_id`, `unit_name`, and `unit_type`. It also assumes that `departments` contains `unit_id` and `subunit_type`. The canonical `database/schema.sql` defines none of these additions. It defines `departments.department_id` as a primary key and `department_name` as unique, but otherwise has no organizational-unit relationship.

Queries treat organizational-unit rows classified as `College` or `School` as valid parents for department rows classified as `Department`. That is evidence of what the code expects at query time; it is **not** an approved university organizational model. In particular, it does not tell us whether Schools belong under Colleges, whether other unit types exist, or how existing department rows should be classified or assigned.

No schema changes should be made until the instructor or another authoritative university source resolves the questions in this document.

## Confirmed from the canonical code

### Structures already defined in `database/schema.sql`

- `departments`: `department_id` primary key, unique required `department_name`, nullable `head_name`, `description`, and `created_at`.
- `employees`: required `department_id` and `position_id`; foreign keys reference `departments.department_id` and `positions.position_id` respectively.
- The employee-to-department relationship therefore exists in the canonical schema as a required department reference per employee. The schema does not state whether the university permits employees to have secondary or multiple department assignments.
- The schema does not define `organizational_units`, `departments.unit_id`, or `departments.subunit_type`.

### Assumptions encoded in application queries

- Unit lookup selects `unit_id`, `unit_name`, and `unit_type` from `organizational_units`.
- Department listing joins `departments.unit_id` to `organizational_units.unit_id`.
- Department listing filters parent units to `unit_type IN ('College', 'School')` and department rows to `subunit_type = 'Department'`.
- Department creation accepts a selected unit ID, validates that it belongs to a College or School, and inserts a department with `subunit_type = 'Department'`.
- Department-head edits are restricted to department rows under College/School units.
- The employee list left-joins its department to organizational units to return `unit_type`; the employee form itself selects departments by department ID/name.
- One dashboard query groups employee totals by organizational unit and returns unit ID, name, type, and employee count. Another query counts department rows using `subunit_type = 'Department'`.

These assumptions are incomplete requirements, not authoritative DDL.

## Queries and frontend features that depend on the missing structures

| Location | Query or behavior | User-facing effect if the assumed columns/table are absent |
|---|---|---|
| `backend/routes/departmentRoutes.js`, `GET /options` | Selects unit ID/name/type; limits units to College or School. | Department form cannot populate its required organizational-unit selector. |
| `backend/routes/departmentRoutes.js`, `GET /` | Joins department to unit; filters College/School and Department; counts employees and distinct units. | Department list, staff counts, department totals, and unit totals fail. |
| `backend/routes/departmentRoutes.js`, `POST /` | Validates a parent unit, then inserts `unit_id` and `subunit_type = 'Department'`. | Creating a department fails. |
| `backend/routes/departmentRoutes.js`, `PUT /:departmentId/head` | Joins and filters by unit type/subunit type before updating the head. | Editing a department head fails. |
| `backend/routes/dashboard.js`, `GET /stats` | Groups employee counts by organizational unit; separately counts subunits classified as Department. | The organizational-unit chart/counts and department count fail. |
| `backend/routes/employeeRoutes.js`, `GET /` | Left-joins `organizational_units` using `departments.unit_id` and returns `unit_type`. | The employee list query fails despite using a left join, because the referenced table/column must exist. |
| `backend/server.js`, dashboard statistics handler | Counts employees by department and returns recent/expiring employees with department names. | These particular summaries use the existing employee-to-department join; they require valid department rows, but do not directly require organizational-unit fields. |
| `backend/routes/employeeRoutes.js`, `GET /options`, create, edit | Reads departments; employee records require `department_id`. | Employee forms and assignments depend on departments existing. These operations do not directly require unit fields in their own queries. |
| `backend/routes/reportRoutes.js` | Report filters load departments; staff, leave, contract, attendance, and audit reports join employee-to-department. Department filter is by `department_id`. | Department-filtered reports need the existing department relation. The listed reports do not directly query organizational units. |
| `frontend/pages/departments.html` | Loads `/api/departments/options` and `/api/departments`; displays unit type, selected unit, unit count, staff count, and department head; creates department with unit ID. | Selector and department list/summary cannot load or create records when the API queries fail. |
| `frontend/pages/employees.html` | Displays the returned unit type alongside employee department data. | Unit classification is unavailable when the employee-list API cannot run. |
| `frontend/pages/add-employee.html`, `frontend/pages/edit-employee.html` | Populate department selector and submit `department_id`. | Requires valid departments; does not expose unit selection directly. |
| `frontend/pages/reports.html` | Populates a department filter and displays department-associated reports. | Requires the employee-department mapping, but not the missing unit hierarchy directly. |
| `frontend/dashboard.html` and `frontend/js/dashboard.js` | Render dashboard totals and organizational-unit distribution returned by dashboard APIs. | Unit-distribution feature cannot be supported from the current schema. |

There are two dashboard-statistics implementations in the canonical source tree: the server-level handler and the mounted dashboard route module. Both should be included in any later implementation review so the same approved model is applied consistently.

## Required information before schema design

An authoritative source must answer each item below. “Required” here means required to safely design and migrate the schema; it does not assert a specific database implementation.

### Organizational unit identity and classification

- What is the official source list of organizational units, with stable identifiers and official names?
- What organizational unit types exist? Are `College` and `School` the complete set or only two examples?
- Are type labels case-sensitive/canonical, and are names required to be unique globally or only within a parent?
- Are unit names and types allowed to change? What should happen to historical reports if a unit is renamed, reclassified, merged, or closed?
- Does the university already maintain authoritative unit IDs that the application must preserve?

### Hierarchy and department placement

- Can a School belong to a College, or are Colleges and Schools peer unit types?
- Can a Department belong directly to a College, directly to a School, or either?
- Can a department belong to more than one unit?
- Are there other academic subunits (for example, centers or institutes) that must be represented?
- Is `subunit_type` a genuine classification of a department row, or does the hierarchy require a separate organizational-unit record for a Department?
- If a School is nested under a College, what are the authoritative parent-child keys and allowed parent/child combinations?

### Department records and employee assignment

- Must every department be attached to exactly one parent unit? Can a department temporarily be unassigned?
- Are department names unique across the university or only within a parent unit?
- Are existing `department_id` values and names authoritative and immutable during migration?
- How should each existing department be mapped to an official unit? Who approves ambiguous or unmatched rows?
- Does an employee have exactly one current department, as the current `employees.department_id` column implies, or can an employee have multiple appointments/secondary affiliations?
- Should historical reports retain the department/unit assignment in effect at the time, or reflect the employee’s current assignment?
- What should happen to employees and historical data when a department or unit is deactivated, moved, merged, or deleted?

### Reporting expectations

- Should dashboard unit totals include all unit types, only Colleges/Schools, or a hierarchy rolled up to parent units?
- If Schools are nested in Colleges, should employee totals be counted at both levels? How should duplicate rollups be avoided?
- Should department totals include only active departments or every historical department?
- What grouping/filtering does the instructor expect for staff, attendance, leave, payroll, and audit reports: department only, unit only, or both?
- Should report output show a department’s current parent unit or the parent at the time of the record?
- What should reports do with employees whose department mapping is unresolved?

## Instructor approval questions

Please obtain explicit answers to these before approving a schema or migration:

1. What official university document or system defines the unit and department hierarchy?
2. Are College and School distinct peer unit types, or is a School a child of a College?
3. Is a Department stored as a department record under a parent unit, or as a unit of type Department in a universal hierarchy?
4. Is the existing application rule “department belongs to one College or School” correct?
5. What are the complete, approved values for unit type and subunit type?
6. Which identifiers and current department-to-unit mappings are authoritative, and who approves each mapping?
7. Is one department per employee sufficient, or must multiple assignments and effective dates be represented?
8. What are the required behavior and retention rules for reorganization, deactivation, merge, and deletion?
9. Which unit levels and historical/current semantics should dashboard totals and reports use?
10. Should the application’s `admin` role be named/treated as an HR Officer for this project, or must the university define separate HR, system administrator, department head, and staff permissions?

## Provisional relationship diagrams

The following diagrams summarize query-shaped possibilities only. **They are not proposed schema, cardinality approval, or migration instructions.** The dotted relationships mean “inferred from current code and awaiting confirmation.”

### Provisional interpretation currently implied by queries

```mermaid
erDiagram
    ORGANIZATIONAL_UNIT ||..o{ DEPARTMENT : "query assumes unit_id link"
    DEPARTMENT ||..o{ EMPLOYEE : "canonical employees.department_id"
    ORGANIZATIONAL_UNIT {
        unknown unit_id
        unknown unit_name
        unknown unit_type
    }
    DEPARTMENT {
        department_id existing_pk
        unknown unit_id
        unknown subunit_type
    }
    EMPLOYEE {
        employee_id existing_pk
        department_id existing_required_fk
    }
```

The first relationship is only inferred from `departments.unit_id = organizational_units.unit_id`. The employee-to-department relation reflects the existing schema’s required `employees.department_id` foreign key; it does not settle whether multiple employment assignments are needed.

### Unresolved hierarchy question

```mermaid
flowchart TD
    Q[Authoritative university hierarchy required]
    Q -. unresolved .-> A[College and School are peer parent types]
    Q -. unresolved .-> B[School may be nested under College]
    Q -. unresolved .-> C[Department may be a subunit row or a unit type]
```

Do not implement any branch based on this diagram without instructor/university approval.

## Admin role versus HR Officer

The current canonical `users.role` definition is an enum containing `admin` and `staff`; user-management code accepts the same two values. Admin-only route middleware protects department management, employee records, dashboard, reports, payroll, settings, and user administration. Staff has a separate self-service route group. The Settings UI labels the available choices “Admin” and “Staff.”

Therefore, **the code does not currently define an HR Officer role**. It is not safe to conclude that `admin` is the institutionally correct HR role: current admin authorization includes broad system/user-management capabilities. The instructor/university must decide whether this project’s `admin` is intended to represent one trusted HR officer for a demo, or whether it needs separate roles and permission boundaries. If a separate role is required, the approved permission matrix must be specified before changing role constraints, middleware, account management, navigation, or existing accounts.

Questions to approve:

- Who may create, edit, deactivate, and delete employee records?
- Who may view or change payroll, and should that permission be separate from ordinary HR access?
- Who may manage system settings and user accounts?
- Can department heads see only their department’s records?
- Which actions may staff perform on their own records, and which fields are read-only?
- Must role changes be audited and require a second administrator?

## Migration requirements after approval

No migration is specified here. After the authoritative model and role policy are approved, a migration plan must:

1. Record the approved source document, classifications, key semantics, relationship cardinalities, nullability, uniqueness rules, and delete/update behavior.
2. Inspect the canonical schema and current data only in an explicitly approved isolated test database; do not use the unresolved/recovering XAMPP database as a rehearsal target.
3. Inventory every current department and employee department reference, preserve primary keys and existing employee links, and produce a reviewed department-to-unit mapping. Stop on duplicate, unmatched, or ambiguous mappings rather than guessing.
4. Define pre-migration counts and mapping checks, migration failure behavior, backup/restore steps, and post-migration integrity checks. Account for MySQL/MariaDB DDL transaction limitations; do not assume an entire schema migration can be rolled back atomically.
5. Add only instructor-approved structures and constraints, including indexes justified by the agreed query patterns. Decide explicitly whether existing department uniqueness remains global or becomes parent-scoped.
6. Update `database/schema.sql`, a versioned migration, route queries, validation, dashboard/report semantics, forms, and documentation together. Review both dashboard implementations for consistency.
7. Test department creation/editing, employee creation/reassignment, unit totals, department filters, reports, historical behavior, and role permissions with synthetic data.
8. Obtain review of migration output and restore evidence before considering production use.

## Evidence reviewed

- `database/schema.sql`
- `backend/routes/departmentRoutes.js`
- `backend/routes/dashboard.js`
- `backend/routes/employeeRoutes.js`
- `backend/server.js`
- `backend/routes/reportRoutes.js`
- `backend/routes/userRoutes.js`
- `frontend/pages/departments.html`
- `frontend/pages/employees.html`
- `frontend/pages/add-employee.html`
- `frontend/pages/edit-employee.html`
- `frontend/pages/reports.html`
- `frontend/dashboard.html`
- `frontend/pages/settings.html`

This is a code-level requirements review only. It does not verify any live database schema, data, or institutional policy.
