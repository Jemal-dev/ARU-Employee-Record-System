// Adds the approved ARU organizational hierarchy. This file never loads dotenv.
// Review the target and set the explicit opt-in variables before any future run.
const mysql = require('mysql2/promise');
const seed = require('../../database/organizational-seed.json');

const PROTECTED_DATABASE = 'employee_records_db';
const CONFIRMATION_VARIABLE = 'CONFIRM_ORGANIZATIONAL_MIGRATION_DB';
const OPT_IN_VARIABLE = 'ALLOW_ORGANIZATIONAL_MIGRATION';

function fail(message) {
    const error = new Error(message);
    error.safe = true;
    throw error;
}

function normalizedName(value) {
    return String(value || '').normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('en');
}

function normalizedDatabaseName(value) {
    return String(value || '').trim().toLocaleLowerCase('en');
}

function validateSeed() {
    const keys = new Set();
    const ids = new Set();
    for (const unit of seed.units) {
        if (keys.has(unit.key) || ids.has(unit.unit_id)) fail('Seed mapping contains duplicate unit keys or IDs.');
        keys.add(unit.key);
        ids.add(unit.unit_id);
    }
    if (seed.units.length !== 8 || seed.departments.length !== 40 || seed.programs.length !== 1) {
        fail('Seed mapping counts are unexpected; no database changes were made.');
    }
    const departmentNames = new Set();
    for (const department of seed.departments) {
        const name = normalizedName(department.department_name);
        if (departmentNames.has(name) || !keys.has(department.unit_key)) fail('Seed mapping has a duplicate department or unknown parent.');
        departmentNames.add(name);
    }
    for (const unit of seed.units) {
        if (unit.parent_key && !keys.has(unit.parent_key)) fail('Seed mapping has an unknown parent unit.');
    }
}

async function tableExists(connection, table) {
    const [rows] = await connection.execute(
        `SELECT COUNT(*) AS total FROM INFORMATION_SCHEMA.TABLES
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?`, [table]
    );
    return Number(rows[0].total) > 0;
}

async function columnsFor(connection, table) {
    const [rows] = await connection.execute(
        `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?`, [table]
    );
    return new Set(rows.map(row => row.COLUMN_NAME));
}

async function assertNoOrphans(connection) {
    const [employeeOrphans] = await connection.query(
        `SELECT COUNT(*) AS total FROM employees e
         LEFT JOIN departments d ON d.department_id = e.department_id
         WHERE d.department_id IS NULL`
    );
    const [positionOrphans] = await connection.query(
        `SELECT COUNT(*) AS total FROM employees e
         LEFT JOIN positions p ON p.position_id = e.position_id
         WHERE p.position_id IS NULL`
    );
    if (Number(employeeOrphans[0].total) || Number(positionOrphans[0].total)) {
        fail('Employee department/position references contain orphans; no migration changes were made.');
    }
}

async function preflight(connection) {
    for (const required of ['departments', 'employees', 'positions']) {
        if (!await tableExists(connection, required)) fail(`Required table ${required} is missing; no migration changes were made.`);
    }

    const departmentColumns = await columnsFor(connection, 'departments');
    for (const required of ['department_id', 'department_name', 'head_name', 'description', 'created_at']) {
        if (!departmentColumns.has(required)) fail(`Expected departments.${required} is missing; no migration changes were made.`);
    }
    const employeeColumns = await columnsFor(connection, 'employees');
    for (const required of ['employee_id', 'department_id', 'position_id']) {
        if (!employeeColumns.has(required)) fail(`Expected employees.${required} is missing; no migration changes were made.`);
    }
    const positionColumns = await columnsFor(connection, 'positions');
    if (!positionColumns.has('position_id')) fail('Expected positions.position_id is missing; no migration changes were made.');

    const [departmentRows] = await connection.query(
        'SELECT department_id, department_name, head_name, description, created_at FROM departments ORDER BY department_id'
    );
    const expectedByName = new Map(seed.departments.map(item => [normalizedName(item.department_name), item]));
    const existingByName = new Map();
    for (const row of departmentRows) {
        const key = normalizedName(row.department_name);
        if (existingByName.has(key)) fail(`Duplicate department name mapping detected for ${row.department_name}; no migration changes were made.`);
        if (!expectedByName.has(key)) fail(`Unrecognized department ${row.department_name}; obtain an approved mapping before migration.`);
        if (row.department_name !== expectedByName.get(key).department_name) {
            fail(`Department name ${row.department_name} does not exactly match the approved name ${expectedByName.get(key).department_name}; no migration changes were made.`);
        }
        existingByName.set(key, row);
    }

    // Never manufacture department rows or IDs during an organizational migration.
    // A partial, empty, or extra department catalogue requires a reviewed mapping.
    if (departmentRows.length !== seed.departments.length || existingByName.size !== seed.departments.length) {
        fail(`Expected exactly ${seed.departments.length} uniquely mapped departments; found ${departmentRows.length}. No department records will be created.`);
    }
    for (const expectedName of expectedByName.keys()) {
        if (!existingByName.has(expectedName)) {
            fail(`Approved department mapping is missing ${expectedByName.get(expectedName).department_name}; no migration changes were made.`);
        }
    }

    if (departmentColumns.has('subunit_type')) {
        const [unexpectedTypes] = await connection.query(
            `SELECT COUNT(*) AS total FROM departments
             WHERE subunit_type IS NOT NULL AND subunit_type <> 'Department'`
        );
        if (Number(unexpectedTypes[0].total)) fail('departments.subunit_type contains unsupported values; no migration changes were made.');
    }
    if (departmentColumns.has('unit_id')) {
        const [currentMappings] = await connection.query(
            'SELECT department_id, department_name, unit_id FROM departments WHERE unit_id IS NOT NULL'
        );
        const expectedUnits = new Map(seed.units.map(unit => [unit.key, unit.unit_id]));
        for (const row of currentMappings) {
            const expected = expectedByName.get(normalizedName(row.department_name));
            const expectedUnitId = expectedUnits.get(expected.unit_key);
            if (Number(row.unit_id) !== expectedUnitId) {
                fail(`Existing parent mapping for ${row.department_name} differs from the approved mapping; no migration changes were made.`);
            }
        }
    }

    await assertNoOrphans(connection);

    if (await tableExists(connection, 'programs')) {
        const programColumns = await columnsFor(connection, 'programs');
        for (const required of ['program_id', 'program_name', 'program_type', 'unit_id']) {
            if (!programColumns.has(required)) fail(`Existing programs.${required} is missing; inspect partial schema manually.`);
        }
        const [existingPrograms] = await connection.query(
            'SELECT program_name, program_type, unit_id FROM programs'
        );
        const expectedProgram = seed.programs[0];
        const expectedUnit = seed.units.find(unit => unit.key === expectedProgram.unit_key);
        if (existingPrograms.length > 1 || (existingPrograms.length === 1 &&
            (existingPrograms[0].program_name !== expectedProgram.program_name ||
             existingPrograms[0].program_type !== null || Number(existingPrograms[0].unit_id) !== expectedUnit.unit_id))) {
            fail('Existing program data differs from the approved seed; no migration changes were made.');
        }
    }

    const [employeeRows] = await connection.query(
        'SELECT employee_id, department_id, position_id FROM employees ORDER BY employee_id'
    );
    const [positionRows] = await connection.query('SELECT position_id FROM positions ORDER BY position_id');
    return { departmentRows, existingByName, employeeRows, positionRows, departmentColumns };
}

async function validateExistingUnits(connection) {
    if (!await tableExists(connection, 'organizational_units')) return;
    const columns = await columnsFor(connection, 'organizational_units');
    for (const required of ['unit_id', 'unit_name', 'unit_type', 'parent_unit_id', 'created_at']) {
        if (!columns.has(required)) fail(`Existing organizational_units.${required} is missing; inspect partial schema manually.`);
    }
    const [rows] = await connection.query(
        'SELECT unit_id, unit_name, unit_type, parent_unit_id FROM organizational_units ORDER BY unit_id'
    );
    const byId = new Map(seed.units.map(unit => [unit.unit_id, unit]));
    for (const row of rows) {
        const expected = byId.get(Number(row.unit_id));
        if (!expected) fail(`Unexpected organizational unit ID ${row.unit_id}; inspect the existing hierarchy manually.`);
        const parent = expected.parent_key
            ? seed.units.find(unit => unit.key === expected.parent_key).unit_id
            : null;
        if (row.unit_name !== expected.unit_name || row.unit_type !== expected.unit_type ||
            (row.parent_unit_id === null ? null : Number(row.parent_unit_id)) !== parent) {
            fail(`Existing organizational unit ${row.unit_id} conflicts with the approved mapping; inspect manually.`);
        }
    }
}

async function ensureIndex(connection, table, indexName, columnName) {
    const [rows] = await connection.execute(
        `SELECT COUNT(*) AS total FROM INFORMATION_SCHEMA.STATISTICS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ? AND COLUMN_NAME = ?`,
        [table, indexName, columnName]
    );
    if (!Number(rows[0].total)) {
        await connection.query(`ALTER TABLE \`${table}\` ADD INDEX \`${indexName}\` (\`${columnName}\`)`);
    }
}

async function ensureForeignKey(connection, table, constraintName, columnName, referencedTable, referencedColumn) {
    const [rows] = await connection.execute(
        `SELECT REFERENCED_TABLE_NAME, REFERENCED_COLUMN_NAME
         FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND CONSTRAINT_NAME = ? AND COLUMN_NAME = ?`,
        [table, constraintName, columnName]
    );
    if (rows.length) {
        if (rows[0].REFERENCED_TABLE_NAME !== referencedTable || rows[0].REFERENCED_COLUMN_NAME !== referencedColumn) {
            fail(`Constraint ${constraintName} exists with an unexpected target; inspect manually.`);
        }
        return;
    }
    await connection.query(
        `ALTER TABLE \`${table}\` ADD CONSTRAINT \`${constraintName}\`
         FOREIGN KEY (\`${columnName}\`) REFERENCES \`${referencedTable}\` (\`${referencedColumn}\`)`
    );
}

function sameRows(before, after, fields) {
    if (before.length !== after.length) return false;
    return before.every((row, index) => fields.every(field => String(row[field] ?? '') === String(after[index][field] ?? '')));
}

async function runMigration() {
    validateSeed();
    const dbName = process.env.DB_NAME;
    if (!dbName || normalizedDatabaseName(dbName) === PROTECTED_DATABASE ||
        process.env[CONFIRMATION_VARIABLE] !== dbName || process.env[OPT_IN_VARIABLE] !== 'YES') {
        fail(`Refusing to connect. Set ${OPT_IN_VARIABLE}=YES and ${CONFIRMATION_VARIABLE} to the exact approved DB_NAME; ${PROTECTED_DATABASE} is prohibited.`);
    }
    for (const key of ['DB_HOST', 'DB_USER', 'DB_PASSWORD']) {
        if (!process.env[key]) fail(`Set ${key} explicitly; this migration does not load .env files.`);
    }

    const connection = await mysql.createConnection({
        host: process.env.DB_HOST,
        port: Number(process.env.DB_PORT || 3306),
        user: process.env.DB_USER,
        password: process.env.DB_PASSWORD,
        database: dbName,
        charset: 'utf8mb4'
    });
    try {
        const [actual] = await connection.query('SELECT DATABASE() AS database_name');
        if (actual[0]?.database_name !== dbName || normalizedDatabaseName(actual[0]?.database_name) === PROTECTED_DATABASE) {
            fail('Connected database does not match the explicit approved target; no migration statements were run.');
        }

        const baseline = await preflight(connection);
        await validateExistingUnits(connection);

        if (!await tableExists(connection, 'organizational_units')) {
            await connection.query(
                `CREATE TABLE organizational_units (
                    unit_id INT NOT NULL,
                    unit_name VARCHAR(150) NOT NULL,
                    unit_type VARCHAR(30) NOT NULL,
                    parent_unit_id INT NULL,
                    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                    PRIMARY KEY (unit_id),
                    INDEX idx_organizational_units_parent (parent_unit_id),
                    CONSTRAINT fk_organizational_units_parent FOREIGN KEY (parent_unit_id)
                        REFERENCES organizational_units (unit_id)
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`
            );
        }

        let departmentColumns = await columnsFor(connection, 'departments');
        if (!departmentColumns.has('unit_id')) {
            await connection.query('ALTER TABLE departments ADD COLUMN unit_id INT NULL');
        }
        if (!departmentColumns.has('subunit_type')) {
            await connection.query("ALTER TABLE departments ADD COLUMN subunit_type VARCHAR(30) NULL DEFAULT 'Department'");
        }

        if (!await tableExists(connection, 'programs')) {
            await connection.query(
                `CREATE TABLE programs (
                    program_id INT NOT NULL AUTO_INCREMENT,
                    program_name VARCHAR(150) NOT NULL,
                    program_type VARCHAR(30) NULL,
                    unit_id INT NOT NULL,
                    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                    PRIMARY KEY (program_id),
                    UNIQUE KEY uq_programs_unit_name (unit_id, program_name),
                    INDEX idx_programs_unit (unit_id),
                    CONSTRAINT fk_programs_unit FOREIGN KEY (unit_id)
                        REFERENCES organizational_units (unit_id)
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`
            );
        }

        await connection.beginTransaction();
        try {
            for (const unit of seed.units) {
                const parentId = unit.parent_key
                    ? seed.units.find(parent => parent.key === unit.parent_key).unit_id
                    : null;
                const [present] = await connection.execute('SELECT unit_id FROM organizational_units WHERE unit_id = ?', [unit.unit_id]);
                if (!present.length) {
                    await connection.execute(
                        'INSERT INTO organizational_units (unit_id, unit_name, unit_type, parent_unit_id) VALUES (?, ?, ?, ?)',
                        [unit.unit_id, unit.unit_name, unit.unit_type, parentId]
                    );
                }
            }

            for (const department of seed.departments) {
                const unit = seed.units.find(item => item.key === department.unit_key);
                const existing = baseline.existingByName.get(normalizedName(department.department_name));
                if (existing) {
                    await connection.execute(
                        "UPDATE departments SET unit_id = ?, subunit_type = 'Department' WHERE department_id = ?",
                        [unit.unit_id, existing.department_id]
                    );
                } else {
                    fail(`Department ${department.department_name} disappeared after preflight; refusing to create a replacement row.`);
                }
            }

            const program = seed.programs[0];
            const programUnit = seed.units.find(unit => unit.key === program.unit_key);
            const [programRows] = await connection.execute(
                'SELECT program_id, program_type, unit_id FROM programs WHERE program_name = ?', [program.program_name]
            );
            if (programRows.length > 1 || (programRows.length === 1 &&
                (programRows[0].program_type !== null || Number(programRows[0].unit_id) !== programUnit.unit_id))) {
                fail('Existing program row conflicts with the approved seed; migration stopped for manual review.');
            }
            if (!programRows.length) {
                await connection.execute(
                    'INSERT INTO programs (program_name, program_type, unit_id) VALUES (?, NULL, ?)',
                    [program.program_name, programUnit.unit_id]
                );
            }
            await connection.commit();
        } catch (error) {
            await connection.rollback();
            throw error;
        }

        await connection.query('ALTER TABLE departments MODIFY unit_id INT NOT NULL, MODIFY subunit_type VARCHAR(30) NOT NULL DEFAULT \'Department\'');
        await ensureIndex(connection, 'organizational_units', 'idx_organizational_units_parent', 'parent_unit_id');
        await ensureForeignKey(connection, 'organizational_units', 'fk_organizational_units_parent', 'parent_unit_id', 'organizational_units', 'unit_id');
        await ensureIndex(connection, 'departments', 'idx_departments_unit', 'unit_id');
        await ensureForeignKey(connection, 'departments', 'fk_departments_unit', 'unit_id', 'organizational_units', 'unit_id');
        await ensureForeignKey(connection, 'programs', 'fk_programs_unit', 'unit_id', 'organizational_units', 'unit_id');

        const [finalDepartments] = await connection.query(
            'SELECT department_id, department_name, head_name, description, created_at, unit_id, subunit_type FROM departments ORDER BY department_id'
        );
        if (finalDepartments.length !== seed.departments.length) fail('Final department count is not exactly 40; stop and inspect migration state.');
        for (const department of seed.departments) {
            const match = finalDepartments.filter(row => normalizedName(row.department_name) === normalizedName(department.department_name));
            const expectedUnit = seed.units.find(unit => unit.key === department.unit_key);
            if (match.length !== 1 || Number(match[0].unit_id) !== expectedUnit.unit_id || match[0].subunit_type !== 'Department') {
                fail(`Final mapping validation failed for ${department.department_name}.`);
            }
        }

        const originalDepartmentIds = new Set(baseline.departmentRows.map(row => Number(row.department_id)));
        const finalDepartmentIds = new Set(finalDepartments.map(row => Number(row.department_id)));
        if ([...originalDepartmentIds].some(id => !finalDepartmentIds.has(id))) fail('An original department ID is missing after migration.');
        for (const original of baseline.departmentRows) {
            const current = finalDepartments.find(row => Number(row.department_id) === Number(original.department_id));
            if (!current || current.department_name !== original.department_name || current.head_name !== original.head_name ||
                current.description !== original.description || String(current.created_at) !== String(original.created_at)) {
                fail('An existing department field changed unexpectedly; stop and inspect.');
            }
        }

        const [finalEmployees] = await connection.query('SELECT employee_id, department_id, position_id FROM employees ORDER BY employee_id');
        const [finalPositions] = await connection.query('SELECT position_id FROM positions ORDER BY position_id');
        if (!sameRows(baseline.employeeRows, finalEmployees, ['employee_id', 'department_id', 'position_id']) ||
            !sameRows(baseline.positionRows, finalPositions, ['position_id'])) {
            fail('Employee IDs/relationships or position IDs changed; stop and inspect.');
        }
        const [units] = await connection.query('SELECT COUNT(*) AS total FROM organizational_units');
        const [programCount] = await connection.query('SELECT COUNT(*) AS total FROM programs');
        if (Number(units[0].total) !== seed.units.length || Number(programCount[0].total) !== 1) {
            fail('Final unit or program count is unexpected; stop and inspect.');
        }

        console.log('Organizational hierarchy migration completed and integrity checks passed.');
        console.log(`Units: ${Number(units[0].total)}; departments: ${finalDepartments.length}; programs: ${Number(programCount[0].total)}.`);
        console.log('Existing employee, department, and position identifiers and employee relationships were preserved.');
    } finally {
        await connection.end();
    }
}

runMigration().catch(error => {
    console.error('Organizational migration stopped:', error.safe ? error.message : (error.code || 'database operation failed'));
    process.exitCode = 1;
});
