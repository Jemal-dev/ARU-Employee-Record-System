'use strict';

const mysql = require('mysql2/promise');
const migration = require('../migrations/addHrMessaging');
const { buildDatabaseTlsOptions } = require('../src/config/databaseTls');

const EXPECTED_HOST = 'gateway01.ap-northeast-1.prod.aws.tidbcloud.com';
const EXPECTED_PORT = 4000;
const EXPECTED_DATABASE = 'aru_employee_production';
const APPLY_APPROVAL_VARIABLE = 'RUN_HR_MESSAGING_PRODUCTION_MIGRATION';

class ProductionMigrationError extends Error {
    constructor(code, message) {
        super(message);
        this.name = 'ProductionMigrationError';
        this.code = code;
    }
}

function normalizeBoolean(value) {
    return ['1', 'ON', 'TRUE'].includes(String(value).toUpperCase());
}

function parseMode(args, env) {
    if (args.length === 1 && args[0] === '--check') return 'check';

    if (
        args.length === 3 &&
        args[0] === '--apply' &&
        args[1] === '--confirm' &&
        args[2] === EXPECTED_DATABASE &&
        env[APPLY_APPROVAL_VARIABLE] === 'YES'
    ) {
        return 'apply';
    }

    throw new ProductionMigrationError(
        'PRODUCTION_MIGRATION_MODE_REQUIRED',
        `Use --check, or --apply --confirm ${EXPECTED_DATABASE} with ${APPLY_APPROVAL_VARIABLE}=YES.`
    );
}

function validateConfiguration(env) {
    if (env.NODE_ENV !== 'production') {
        throw new ProductionMigrationError(
            'PRODUCTION_ENVIRONMENT_REQUIRED',
            'Blocked: NODE_ENV must be production.'
        );
    }

    const host = String(env.DB_HOST || '').trim().toLowerCase();
    const port = Number(env.DB_PORT);
    const database = String(env.DB_NAME || '').trim();

    if (host !== EXPECTED_HOST) {
        throw new ProductionMigrationError(
            'PRODUCTION_HOST_MISMATCH',
            'Blocked: DB_HOST is not the approved production TiDB host.'
        );
    }
    if (port !== EXPECTED_PORT) {
        throw new ProductionMigrationError(
            'PRODUCTION_PORT_MISMATCH',
            'Blocked: DB_PORT is not the approved production port.'
        );
    }
    if (database !== EXPECTED_DATABASE) {
        throw new ProductionMigrationError(
            'PRODUCTION_DATABASE_MISMATCH',
            'Blocked: DB_NAME must be exactly aru_employee_production.'
        );
    }
    if (typeof env.DB_USER !== 'string' || !env.DB_USER.trim()) {
        throw new ProductionMigrationError(
            'PRODUCTION_DB_USER_MISSING',
            'Blocked: DB_USER is missing.'
        );
    }
    if (typeof env.DB_PASSWORD !== 'string' || !env.DB_PASSWORD) {
        throw new ProductionMigrationError(
            'PRODUCTION_DB_PASSWORD_MISSING',
            'Blocked: DB_PASSWORD is missing.'
        );
    }

    const ssl = buildDatabaseTlsOptions({
        nodeEnv: 'production',
        ca: env.DB_SSL_CA
    });
    if (!ssl || ssl.rejectUnauthorized !== true || ssl.verifyIdentity !== true) {
        throw new ProductionMigrationError(
            'PRODUCTION_TLS_REQUIRED',
            'Blocked: verified TLS certificate and hostname checks are required.'
        );
    }

    return {
        host: EXPECTED_HOST,
        port: EXPECTED_PORT,
        database: EXPECTED_DATABASE,
        user: env.DB_USER,
        password: env.DB_PASSWORD,
        ssl
    };
}

async function verifyTarget(connection) {
    const [rows] = await connection.query(`
        SELECT DATABASE() AS database_name,
               VERSION() AS server_version,
               @@foreign_key_checks AS foreign_key_checks,
               @@tidb_enable_foreign_key AS tidb_foreign_keys
    `);
    const actual = rows[0];

    if (!actual || actual.database_name !== EXPECTED_DATABASE) {
        throw new ProductionMigrationError(
            'CONNECTED_DATABASE_MISMATCH',
            'Blocked: the connected database is not aru_employee_production.'
        );
    }
    if (Number(actual.foreign_key_checks) !== 1 || !normalizeBoolean(actual.tidb_foreign_keys)) {
        throw new ProductionMigrationError(
            'FOREIGN_KEY_ENFORCEMENT_DISABLED',
            'Blocked: database foreign-key enforcement is not enabled.'
        );
    }
}

async function verifyParentTables(connection) {
    const [tables] = await connection.query(`
        SELECT TABLE_NAME, ENGINE
        FROM INFORMATION_SCHEMA.TABLES
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME IN ('users', 'employees')
    `);
    const engines = new Map(tables.map(row => [
        String(row.TABLE_NAME).toLowerCase(),
        String(row.ENGINE || '').toLowerCase()
    ]));

    for (const tableName of ['users', 'employees']) {
        if (engines.get(tableName) !== 'innodb') {
            throw new ProductionMigrationError(
                'PARENT_TABLE_INVALID',
                `Blocked: required parent table ${tableName} is missing or is not InnoDB.`
            );
        }
    }

    const [columns] = await connection.query(`
        SELECT TABLE_NAME, COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_KEY
        FROM INFORMATION_SCHEMA.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE()
          AND ((TABLE_NAME = 'users' AND COLUMN_NAME = 'user_id')
            OR (TABLE_NAME = 'employees' AND COLUMN_NAME = 'employee_id'))
    `);
    const keys = new Map(columns.map(row => [
        `${String(row.TABLE_NAME).toLowerCase()}.${String(row.COLUMN_NAME).toLowerCase()}`,
        row
    ]));

    for (const key of ['users.user_id', 'employees.employee_id']) {
        const column = keys.get(key);
        const type = String(column?.COLUMN_TYPE || '').toLowerCase();
        if (!column || !/^int(?:\(\d+\))?$/.test(type) ||
            column.IS_NULLABLE !== 'NO' || column.COLUMN_KEY !== 'PRI') {
            throw new ProductionMigrationError(
                'PARENT_KEY_INVALID',
                `Blocked: required parent key ${key} must be a signed INT primary key.`
            );
        }
    }
}

async function run({ args, env, createConnection, migrationModule = migration }) {
    const mode = parseMode(args, env);
    const config = validateConfiguration(env);
    let connection;

    try {
        connection = await createConnection(config);
        await verifyTarget(connection);
        await verifyParentTables(connection);

        if (mode === 'check') {
            const result = await migrationModule.inspectExistingTables(connection);
            return { mode, result };
        }

        const before = await migrationModule.inspectExistingTables(connection);
        if (before.state === 'fresh') await migrationModule.up(connection);

        const after = await migrationModule.inspectExistingTables(connection);
        if (after.state !== 'already_applied') {
            throw new ProductionMigrationError(
                'POST_MIGRATION_SCHEMA_NOT_VERIFIED',
                'Migration stopped because the complete HR messaging schema could not be verified.'
            );
        }
        return { mode, result: after };
    } finally {
        if (connection) await connection.end();
    }
}

async function main() {
    try {
        const result = await run({
            args: process.argv.slice(2),
            env: process.env,
            createConnection: config => mysql.createConnection(config)
        });
        console.log(result.mode === 'check'
            ? 'Read-only production preflight completed.'
            : 'Production HR messaging schema verified.');
        console.log('Result:', result.result.state);
    } catch (error) {
        if (error instanceof ProductionMigrationError || error?.name === 'MigrationPreflightError') {
            console.error('Production HR messaging migration stopped.');
            console.error('Code:', error.code || 'NO_CODE');
            console.error('Reason:', error.message);
        } else {
            console.error('Production HR messaging migration stopped.');
            console.error('Code:', error?.code || 'DATABASE_OPERATION_FAILED');
            console.error('Reason: Database operation failed; diagnostic details were suppressed.');
        }
        process.exitCode = 1;
    }
}

if (require.main === module) main();

module.exports = {
    EXPECTED_HOST,
    EXPECTED_PORT,
    EXPECTED_DATABASE,
    APPLY_APPROVAL_VARIABLE,
    ProductionMigrationError,
    parseMode,
    validateConfiguration,
    verifyTarget,
    verifyParentTables,
    run
};
