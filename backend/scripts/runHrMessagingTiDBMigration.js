
'use strict';

const path = require('node:path');
const fs = require('node:fs');
const dotenv = require('dotenv');
const mysql = require('mysql2/promise');
const migration = require('../migrations/addHrMessaging');
const { buildDatabaseTlsOptions } = require('../src/config/databaseTls');

// Load only the backend environment file.
// Existing process environment variables take precedence.
dotenv.config({ path: path.resolve(__dirname, '../.env.tidb-staging') });

const EXPECTED_HOST = 'gateway01.ap-northeast-1.prod.aws.tidbcloud.com';
const EXPECTED_PORT = 4000;
const EXPECTED_DATABASE = 'aru_employee_staging';
const EXPECTED_VERSION_PREFIX = '8.0.11-TiDB-v8.5.3';

function validateConfiguration() {
    const host = (process.env.DB_HOST || '').trim().toLowerCase();
    const port = Number(process.env.DB_PORT);
    const database = (process.env.DB_NAME || '').trim();

    if (host !== EXPECTED_HOST) {
        throw new Error('Blocked: database host is not the approved TiDB staging host.');
    }

    if (port !== EXPECTED_PORT) {
        throw new Error('Blocked: database port must be 4000.');
    }

    if (database !== EXPECTED_DATABASE) {
        throw new Error('Blocked: database must be aru_employee_staging.');
    }

    if (!process.env.DB_USER || !process.env.DB_USER.trim()) {
        throw new Error('Blocked: DB_USER is missing.');
    }

    if (!process.env.DB_PASSWORD) {
        throw new Error('Blocked: DB_PASSWORD is missing.');
    }

    const caFile = (process.env.DB_SSL_CA_FILE || '').trim();

if (!caFile) {
    throw new Error('Blocked: DB_SSL_CA_FILE is required for verified TLS.');
}

if (!path.isAbsolute(caFile) || !fs.existsSync(caFile)) {
    throw new Error('Blocked: CA certificate file path is invalid or missing.');
}

const caCertificate = fs.readFileSync(caFile, 'utf8');

const ssl = buildDatabaseTlsOptions({
    nodeEnv: 'production',
    ca: caCertificate
});
    if (!ssl || ssl.rejectUnauthorized !== true || !ssl.ca) {
        throw new Error('Blocked: verified TLS configuration is required.');
    }

    return {
        host,
        port,
        user: process.env.DB_USER,
        password: process.env.DB_PASSWORD,
        database,
        ssl
    };
}

async function verifyTarget(connection) {
    const [rows] = await connection.query(`
        SELECT
            DATABASE() AS database_name,
            VERSION() AS server_version,
            @@foreign_key_checks AS foreign_key_checks,
            @@tidb_enable_foreign_key AS tidb_foreign_keys
    `);

    const actual = rows[0];

    if (!actual || actual.database_name !== EXPECTED_DATABASE) {
        throw new Error('Blocked: connected database does not match the approved staging database.');
    }

    if (!String(actual.server_version).startsWith(EXPECTED_VERSION_PREFIX)) {
        throw new Error(`Blocked: unexpected TiDB server version: ${actual.server_version}`);
    }

    const foreignKeysEnabled = ['1', 'ON', 'TRUE'].includes(
    String(actual.tidb_foreign_keys).toUpperCase()
);

if (Number(actual.foreign_key_checks) !== 1 || !foreignKeysEnabled) {
    throw new Error('Blocked: database foreign-key enforcement is not enabled.');
}
    console.log('Verified staging database:', actual.database_name);
    console.log('Verified TiDB version:', actual.server_version);
    console.log('Verified foreign-key enforcement: enabled');
}

async function verifyParentTables(connection) {
    const [tables] = await connection.query(`
        SELECT TABLE_NAME, ENGINE
        FROM INFORMATION_SCHEMA.TABLES
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME IN ('users', 'employees')
    `);

    const tableMap = new Map(tables.map(row => [
        row.TABLE_NAME,
        String(row.ENGINE || '').toLowerCase()
    ]));

    for (const name of ['users', 'employees']) {
        if (tableMap.get(name) !== 'innodb') {
            throw new Error(
                `Blocked: required parent table ${name} is missing or is not InnoDB.`
            );
        }
    }

    const [columns] = await connection.query(`
        SELECT TABLE_NAME, COLUMN_NAME, DATA_TYPE, IS_NULLABLE, COLUMN_KEY
        FROM INFORMATION_SCHEMA.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE()
          AND (
            (TABLE_NAME = 'users' AND COLUMN_NAME = 'user_id')
            OR
            (TABLE_NAME = 'employees' AND COLUMN_NAME = 'employee_id')
          )
    `);

    const columnMap = new Map(
        columns.map(row => [`${row.TABLE_NAME}.${row.COLUMN_NAME}`, row])
    );

    for (const key of ['users.user_id', 'employees.employee_id']) {
        const column = columnMap.get(key);

        if (!column ||
            String(column.DATA_TYPE).toLowerCase() !== 'int' ||
            column.IS_NULLABLE !== 'NO' ||
            column.COLUMN_KEY !== 'PRI') {
            throw new Error(
                `Blocked: required parent key ${key} does not match the expected INT primary key.`
            );
        }
    }

    console.log('Verified parent tables: users and employees');
    console.log('Verified parent primary keys: INT');
}

async function main() {
    const mode = process.argv[2];

    if (!['--check', '--apply'].includes(mode)) {
        throw new Error(
            'Usage: node scripts/runHrMessagingTiDBMigration.js --check | --apply'
        );
    }

    if (
        mode === '--apply' &&
        process.env.RUN_HR_MESSAGING_TIDB_MIGRATION !== 'YES'
    ) {
        throw new Error(
            'Blocked: explicit approval is required through RUN_HR_MESSAGING_TIDB_MIGRATION=YES.'
        );
    }

    const config = validateConfiguration();
    let connection;

    try {
        connection = await mysql.createConnection(config);

        await verifyTarget(connection);
        await verifyParentTables(connection);

        if (mode === '--check') {
            const result = await migration.inspectExistingTables(connection);

            console.log('Read-only HR messaging preflight:', result);
            console.log('No database changes were made.');
            return;
        }

        console.log('Explicit migration approval verified.');
        const result = await migration.up(connection);

        console.log('HR messaging migration result:', result);
        console.log('Migration operation finished.');
    } finally {
        if (connection) {
            await connection.end();
        }
    }
}

main().catch(error => {
    console.error('TiDB HR messaging migration stopped.');
    console.error('Code:', error.code || 'NO_CODE');
    console.error('Reason:', error.message);
    process.exitCode = 1;
});
