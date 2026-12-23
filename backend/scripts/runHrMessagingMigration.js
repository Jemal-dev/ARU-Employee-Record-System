
require('dotenv').config();

const mysql = require('mysql2/promise');
const migration = require('../migrations/addHrMessaging');

const EXPECTED_DATABASE = 'aru_employee_db';
const EXPECTED_PORT = 3306;
const EXPECTED_VERSION = '10.4.32-MariaDB';

function validateConfiguration() {
    const host = (process.env.DB_HOST || '').toLowerCase();
    const port = Number(process.env.DB_PORT || 3306);
    const database = process.env.DB_NAME;

    if (!['localhost', '127.0.0.1'].includes(host)) {
        throw new Error('Blocked: database host must be localhost or 127.0.0.1.');
    }

    if (port !== EXPECTED_PORT) {
        throw new Error('Blocked: database port must be 3306.');
    }

    if (database !== EXPECTED_DATABASE) {
        throw new Error(`Blocked: database must be ${EXPECTED_DATABASE}.`);
    }

    if (!process.env.DB_USER) {
        throw new Error('Blocked: DB_USER is missing.');
    }

    return {
        host,
        port,
        user: process.env.DB_USER,
        password: process.env.DB_PASSWORD || '',
        database
    };
}

async function main() {
    const mode = process.argv[2];

    if (!['--check', '--apply'].includes(mode)) {
        throw new Error('Usage: node scripts/runHrMessagingMigration.js --check | --apply');
    }

    if (mode === '--apply' &&
        process.env.RUN_HR_MESSAGING_MIGRATION !== 'YES') {
        throw new Error(
            'Blocked: set RUN_HR_MESSAGING_MIGRATION=YES to explicitly approve the migration.'
        );
    }

    const config = validateConfiguration();
    let connection;

    try {
        connection = await mysql.createConnection(config);

        const [rows] = await connection.query(
            'SELECT DATABASE() AS db, VERSION() AS version'
        );

        const actual = rows[0];

        if (actual.db !== EXPECTED_DATABASE) {
            throw new Error('Blocked: connected database does not match the expected database.');
        }

        if (!actual.version.startsWith(EXPECTED_VERSION)) {
            throw new Error(`Blocked: unexpected MariaDB version: ${actual.version}`);
        }

        console.log(`Verified database: ${actual.db}`);
        console.log(`Verified server: ${actual.version}`);

        if (mode === '--check') {
            const state = await migration.inspectExistingTables(connection);

            console.log('Read-only preflight result:', state);
            console.log('No database changes were made.');
            return;
        }

        const result = await migration.up(connection);

        console.log('Migration result:', result);
        console.log('Migration operation finished.');
    } finally {
        if (connection) {
            await connection.end();
        }
    }
}

main().catch(error => {
    console.error('HR messaging migration stopped.');
    console.error('Code:', error.code || 'NO_CODE');
    console.error('Reason:', error.message);
    process.exitCode = 1;
});
