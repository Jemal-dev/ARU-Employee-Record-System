'use strict';

// One-time, backup-first retirement of the organizational-unit hierarchy.
// This script does not load .env. Supply all connection values through the
// process environment and explicitly confirm the local synthetic database.
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');

const TARGET_DATABASE = 'aru_employee_db';

function stop(message) {
    const error = new Error(message);
    error.safe = true;
    throw error;
}

function quoteIdentifier(value) {
    return `\`${String(value).replace(/`/g, '``')}\``;
}

function sameRows(before, after, fields) {
    return before.length === after.length && before.every((row, index) =>
        fields.every(field => String(row[field] ?? '') === String(after[index][field] ?? ''))
    );
}

async function tableExists(connection, name) {
    const [rows] = await connection.execute(
        `SELECT COUNT(*) AS total FROM INFORMATION_SCHEMA.TABLES
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?`, [name]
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

async function rowsFor(connection, table, columns, orderBy) {
    if (!await tableExists(connection, table)) return [];
    const available = await columnsFor(connection, table);
    const fields = columns.filter(column => available.has(column));
    if (!fields.length) return [];
    const quoted = fields.map(quoteIdentifier).join(', ');
    return (await connection.query(`SELECT ${quoted} FROM ${quoteIdentifier(table)} ORDER BY ${quoteIdentifier(orderBy)}`))[0];
}

async function snapshot(connection) {
    return {
        departments: await rowsFor(connection, 'departments',
            ['department_id', 'department_name', 'head_name', 'description', 'created_at'], 'department_id'),
        employees: await rowsFor(connection, 'employees',
            ['employee_id', 'department_id', 'position_id'], 'employee_id'),
        positions: await rowsFor(connection, 'positions', ['position_id'], 'position_id'),
        programs: await rowsFor(connection, 'programs',
            ['program_id', 'program_name', 'program_type', 'created_at'], 'program_id')
    };
}

async function dropUnitIndexes(connection, table) {
    if (!await tableExists(connection, table)) return;
    const [indexes] = await connection.execute(
        `SELECT DISTINCT INDEX_NAME FROM INFORMATION_SCHEMA.STATISTICS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ? AND INDEX_NAME <> 'PRIMARY'`,
        [table, 'unit_id']
    );
    for (const index of indexes) {
        await connection.query(`ALTER TABLE ${quoteIdentifier(table)} DROP INDEX ${quoteIdentifier(index.INDEX_NAME)}`);
    }
}

async function run() {
    const host = String(process.env.DB_HOST || '').toLowerCase();
    const port = Number(process.env.DB_PORT);
    const database = process.env.DB_NAME;
    const backupPath = process.env.DATABASE_BACKUP_FILE;

    if (!['localhost', '127.0.0.1'].includes(host) || port !== 3306) {
        stop('Refusing to connect: this cleanup is restricted to local MariaDB on port 3306.');
    }
    if (database !== TARGET_DATABASE || process.env.CONFIRM_REMOVE_ORGANIZATIONAL_UNITS_DB !== TARGET_DATABASE ||
        process.env.ALLOW_REMOVE_ORGANIZATIONAL_UNITS !== 'YES') {
        stop(`Refusing to connect: confirm only the local ${TARGET_DATABASE} database with the required opt-in variables.`);
    }
    if (!process.env.DB_USER || process.env.DB_PASSWORD === undefined) {
        stop('Set DB_USER and DB_PASSWORD in the process environment; this script never reads .env files.');
    }
    if (!backupPath || !path.isAbsolute(backupPath) || !fs.existsSync(backupPath) || fs.statSync(backupPath).size === 0) {
        stop('A non-empty absolute DATABASE_BACKUP_FILE path is required before any schema changes.');
    }

    const connection = await mysql.createConnection({
        host, port, user: process.env.DB_USER, password: process.env.DB_PASSWORD,
        database, charset: 'utf8mb4', connectTimeout: 5000
    });

    try {
        const [actual] = await connection.query('SELECT DATABASE() AS database_name');
        if (actual[0]?.database_name !== TARGET_DATABASE) stop('Connected database did not match the approved local target.');
        if (!await tableExists(connection, 'organizational_units')) {
            console.log('organizational_units is already absent; no schema changes were needed.');
            return;
        }
        if (!await tableExists(connection, 'departments') || !await tableExists(connection, 'employees') || !await tableExists(connection, 'positions')) {
            stop('A required employee, department, or position table is missing; no schema changes were made.');
        }

        const [references] = await connection.execute(
            `SELECT TABLE_NAME, CONSTRAINT_NAME, COLUMN_NAME
             FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE
             WHERE TABLE_SCHEMA = DATABASE() AND REFERENCED_TABLE_NAME = 'organizational_units'`
        );
        for (const reference of references) {
            const selfReference = reference.TABLE_NAME === 'organizational_units' && reference.COLUMN_NAME === 'parent_unit_id';
            if (!selfReference && (!['departments', 'programs'].includes(reference.TABLE_NAME) || reference.COLUMN_NAME !== 'unit_id')) {
                stop(`Unexpected foreign-key dependency from ${reference.TABLE_NAME}; inspect it before cleanup.`);
            }
        }

        const before = await snapshot(connection);
        const [orphans] = await connection.query(
            `SELECT COUNT(*) AS total FROM employees e
             LEFT JOIN departments d ON d.department_id = e.department_id
             WHERE d.department_id IS NULL`
        );
        if (Number(orphans[0].total) !== 0) stop('Employees contain missing department references; no schema changes were made.');

        if (await tableExists(connection, 'programs')) {
            const programColumns = await columnsFor(connection, 'programs');
            if (!['program_id', 'program_name', 'program_type'].every(column => programColumns.has(column))) {
                stop('The programs table has an unexpected shape; no schema changes were made.');
            }
            const [duplicatePrograms] = await connection.query(
                `SELECT program_name FROM programs GROUP BY program_name HAVING COUNT(*) > 1 LIMIT 1`
            );
            if (duplicatePrograms.length) stop('Program names would conflict after removing unit ownership; no schema changes were made.');
        }

        // DDL is not transactional in MariaDB. The required verified backup is
        // checked before this point; employee and department IDs are snapshotted.
        for (const reference of references) {
            await connection.query(
                `ALTER TABLE ${quoteIdentifier(reference.TABLE_NAME)} DROP FOREIGN KEY ${quoteIdentifier(reference.CONSTRAINT_NAME)}`
            );
        }

        for (const table of ['departments', 'programs']) await dropUnitIndexes(connection, table);

        const departmentColumns = await columnsFor(connection, 'departments');
        const departmentDrops = ['unit_id', 'subunit_type'].filter(column => departmentColumns.has(column));
        if (departmentDrops.length) {
            await connection.query(`ALTER TABLE departments ${departmentDrops.map(column => `DROP COLUMN ${quoteIdentifier(column)}`).join(', ')}`);
        }

        if (await tableExists(connection, 'programs')) {
            const programColumns = await columnsFor(connection, 'programs');
            if (programColumns.has('unit_id')) await connection.query('ALTER TABLE programs DROP COLUMN unit_id');
            const [uniqueName] = await connection.execute(
                `SELECT COUNT(*) AS total FROM INFORMATION_SCHEMA.STATISTICS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'programs'
                   AND COLUMN_NAME = 'program_name' AND NON_UNIQUE = 0`
            );
            if (!Number(uniqueName[0].total)) {
                await connection.query('ALTER TABLE programs ADD UNIQUE KEY uq_programs_name (program_name)');
            }
        }

        await connection.query('DROP TABLE organizational_units');

        const after = await snapshot(connection);
        if (!sameRows(before.departments, after.departments,
            ['department_id', 'department_name', 'head_name', 'description', 'created_at']) ||
            !sameRows(before.employees, after.employees, ['employee_id', 'department_id', 'position_id']) ||
            !sameRows(before.positions, after.positions, ['position_id']) ||
            !sameRows(before.programs, after.programs, ['program_id', 'program_name', 'program_type', 'created_at'])) {
            stop('Post-cleanup integrity check failed. Restore from the required backup and inspect the database.');
        }
        if (await tableExists(connection, 'organizational_units')) stop('organizational_units still exists after cleanup.');
        console.log('Cleanup complete: organizational_units removed; department and employee/position records preserved.');
    } finally {
        await connection.end();
    }
}

run().catch(error => {
    console.error('Organizational unit cleanup stopped:', error.safe ? error.message : (error.code || 'database operation failed'));
    process.exitCode = 1;
});
