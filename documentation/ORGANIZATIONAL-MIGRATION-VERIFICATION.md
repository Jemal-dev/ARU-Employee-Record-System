# Organizational Migration Verification Queries

These are read-only verification queries for an explicitly approved synthetic migration rehearsal. The project owner reports that the migration and fresh-install tests passed on isolated MariaDB 10.4.32; these particular query examples were not executed during the current GitHub release review. Do not connect to a production database to run them. Use only a separately approved isolated synthetic database.

Before migration, export and securely retain the result sets for the existing department IDs and employee relationships. Compare those key sets with the post-migration results; row counts alone do not prove preservation.

## Unit and department totals

```sql
SELECT unit_id, unit_name, unit_type, parent_unit_id
FROM organizational_units
ORDER BY unit_id;

SELECT COUNT(*) AS organizational_unit_count
FROM organizational_units;

SELECT COUNT(*) AS department_count
FROM departments
WHERE subunit_type = 'Department';

SELECT u.unit_name, u.unit_type, COUNT(d.department_id) AS department_count
FROM organizational_units u
LEFT JOIN departments d
  ON d.unit_id = u.unit_id
 AND d.subunit_type = 'Department'
GROUP BY u.unit_id, u.unit_name, u.unit_type
ORDER BY u.unit_id;
```

Expected hierarchy counts: 8 organizational units (University, five Colleges, School of Law, School of Medicine) and 40 departments. School of Medicine is under College of Health Sciences and has zero departments in the confirmed roster. Department-parent units are six: the five Colleges and School of Law.

## Duplicate, missing, or unexpected mapping checks

```sql
SELECT LOWER(TRIM(department_name)) AS normalized_name, COUNT(*) AS row_count
FROM departments
GROUP BY LOWER(TRIM(department_name))
HAVING COUNT(*) > 1;

SELECT d.department_id, d.department_name, d.unit_id, d.subunit_type
FROM departments d
LEFT JOIN organizational_units u ON u.unit_id = d.unit_id
WHERE d.unit_id IS NULL
   OR u.unit_id IS NULL
   OR u.unit_type NOT IN ('College', 'School')
   OR d.subunit_type <> 'Department';

SELECT u.unit_id, u.unit_name, COUNT(d.department_id) AS department_count
FROM organizational_units u
LEFT JOIN departments d ON d.unit_id = u.unit_id
WHERE u.unit_type = 'School' AND u.unit_name = 'School of Medicine'
GROUP BY u.unit_id, u.unit_name;

SELECT p.program_id, p.program_name, p.program_type, u.unit_name
FROM programs p
JOIN organizational_units u ON u.unit_id = p.unit_id
WHERE p.program_name = 'Postgraduate Diploma in Teaching';
```

The exact department names and parent assignments must also be compared to `database/organizational-seed.json`. The expected program type is `NULL` until officially classified.

## Employee and position relationship checks

```sql
SELECT COUNT(*) AS employee_count FROM employees;
SELECT COUNT(*) AS position_count FROM positions;

SELECT COUNT(*) AS orphan_department_references
FROM employees e
LEFT JOIN departments d ON d.department_id = e.department_id
WHERE d.department_id IS NULL;

SELECT COUNT(*) AS orphan_position_references
FROM employees e
LEFT JOIN positions p ON p.position_id = e.position_id
WHERE p.position_id IS NULL;

SELECT employee_id, department_id, position_id
FROM employees
ORDER BY employee_id;

SELECT department_id, department_name, head_name, description, created_at
FROM departments
ORDER BY department_id;

SELECT position_id, position_title
FROM positions
ORDER BY position_id;
```

Compare the employee/dept/position key sets and all employee `(employee_id, department_id, position_id)` pairs against the pre-migration exports. Existing department heads and other department fields must also match the baseline for all original department IDs.

## Direct and descendant-inclusive employee measures

Compatible with MariaDB 10.4 recursive CTE syntax:

```sql
WITH RECURSIVE unit_hierarchy (ancestor_id, descendant_id) AS (
    SELECT unit_id, unit_id
    FROM organizational_units
    UNION DISTINCT
    SELECT tree.ancestor_id, child.unit_id
    FROM unit_hierarchy tree
    JOIN organizational_units child
      ON child.parent_unit_id = tree.descendant_id
)
SELECT unit.unit_id,
       unit.unit_name,
       unit.unit_type,
       COUNT(DISTINCT CASE
           WHEN d.unit_id = unit.unit_id THEN e.employee_id
           ELSE NULL
       END) AS direct_employees,
       COUNT(DISTINCT e.employee_id) AS total_employees
FROM organizational_units unit
LEFT JOIN unit_hierarchy tree ON tree.ancestor_id = unit.unit_id
LEFT JOIN departments d
  ON d.unit_id = tree.descendant_id
 AND d.subunit_type = 'Department'
LEFT JOIN employees e ON e.department_id = d.department_id
GROUP BY unit.unit_id, unit.unit_name, unit.unit_type
ORDER BY unit.unit_id;
```

Direct counts include only departments owned by the displayed unit. Total counts include departments directly owned by it and by descendants, using distinct employee IDs. The University total should equal the distinct employee count assigned under the full hierarchy. Do not sum parent and child total rows together.

## Foreign-key inspection

```sql
SELECT TABLE_NAME, COLUMN_NAME, CONSTRAINT_NAME,
       REFERENCED_TABLE_NAME, REFERENCED_COLUMN_NAME
FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE
WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME IN ('organizational_units', 'departments', 'programs', 'employees')
  AND REFERENCED_TABLE_NAME IS NOT NULL
ORDER BY TABLE_NAME, CONSTRAINT_NAME, COLUMN_NAME;
```

Expected new relationships include the unit parent self-reference, department `unit_id`, and program `unit_id`. Existing employee department and position references must remain present and unchanged.
