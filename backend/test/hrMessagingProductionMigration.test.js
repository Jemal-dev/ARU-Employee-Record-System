'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const tls = require('node:tls');
const hrMessagingMigration = require('../migrations/addHrMessaging');
const {
    EXPECTED_HOST,
    EXPECTED_PORT,
    EXPECTED_DATABASE,
    APPLY_APPROVAL_VARIABLE,
    parseMode,
    validateConfiguration,
    run
} = require('../scripts/runHrMessagingProductionMigration');

function validEnvironment(overrides = {}) {
    return {
        NODE_ENV: 'production',
        DB_HOST: EXPECTED_HOST,
        DB_PORT: String(EXPECTED_PORT),
        DB_NAME: EXPECTED_DATABASE,
        DB_USER: 'test-user',
        DB_PASSWORD: 'test-password-not-used-for-connection',
        ...overrides
    };
}

function parentMetadataConnection({ target, tables, columns } = {}) {
    const calls = [];
    return {
        calls,
        async query(sql) {
            calls.push(sql.trim());
            if (sql.includes('SELECT DATABASE()')) {
                return [[{
                    database_name: EXPECTED_DATABASE,
                    server_version: 'mock-tidb',
                    foreign_key_checks: 1,
                    tidb_foreign_keys: 'ON'
                , ...target }]];
            }
            if (sql.includes('INFORMATION_SCHEMA.TABLES')) {
                return [[...(tables || [
                    { TABLE_NAME: 'users', ENGINE: 'InnoDB' },
                    { TABLE_NAME: 'employees', ENGINE: 'InnoDB' }
                ])]];
            }
            if (sql.includes('INFORMATION_SCHEMA.COLUMNS')) {
                return [[...(columns || [
                    { TABLE_NAME: 'users', COLUMN_NAME: 'user_id', COLUMN_TYPE: 'int', IS_NULLABLE: 'NO', COLUMN_KEY: 'PRI' },
                    { TABLE_NAME: 'employees', COLUMN_NAME: 'employee_id', COLUMN_TYPE: 'int', IS_NULLABLE: 'NO', COLUMN_KEY: 'PRI' }
                ])]];
            }
            throw new Error('Unexpected mock query.');
        },
        async end() { this.ended = true; }
    };
}

test('configuration is pinned to the production host, port, and database', () => {
    assert.doesNotThrow(() => validateConfiguration(validEnvironment()));
    assert.throws(
        () => validateConfiguration(validEnvironment({ DB_NAME: 'aru_employee_staging' })),
        error => error.code === 'PRODUCTION_DATABASE_MISMATCH'
    );
    assert.throws(
        () => validateConfiguration(validEnvironment({ DB_HOST: '127.0.0.1' })),
        error => error.code === 'PRODUCTION_HOST_MISMATCH'
    );
    assert.throws(
        () => validateConfiguration(validEnvironment({ DB_PORT: '3306' })),
        error => error.code === 'PRODUCTION_PORT_MISMATCH'
    );
});

test('production mode and required credentials are validated without loading dotenv', () => {
    assert.throws(
        () => validateConfiguration(validEnvironment({ NODE_ENV: 'development' })),
        error => error.code === 'PRODUCTION_ENVIRONMENT_REQUIRED'
    );
    assert.throws(
        () => validateConfiguration(validEnvironment({ DB_USER: '' })),
        error => error.code === 'PRODUCTION_DB_USER_MISSING'
    );
    assert.throws(
        () => validateConfiguration(validEnvironment({ DB_PASSWORD: '' })),
        error => error.code === 'PRODUCTION_DB_PASSWORD_MISSING'
    );
});

test('TLS configuration requires certificate and hostname verification', () => {
    const config = validateConfiguration(validEnvironment());
    assert.equal(config.ssl.rejectUnauthorized, true);
    assert.equal(config.ssl.verifyIdentity, true);
    assert.equal(config.host, EXPECTED_HOST);
});

test('--check is read-only and does not call migration up', async () => {
    const connection = parentMetadataConnection();
    let upCalls = 0;
    const result = await run({
        args: ['--check'],
        env: validEnvironment(),
        createConnection: async () => connection,
        migrationModule: {
            async inspectExistingTables() { return { state: 'fresh' }; },
            async up() { upCalls += 1; }
        }
    });

    assert.equal(result.mode, 'check');
    assert.equal(result.result.state, 'fresh');
    assert.equal(upCalls, 0);
    assert.equal(connection.ended, true);
    assert.ok(connection.calls.every(sql => /^SELECT\b/i.test(sql)));
});

test('--apply requires both explicit command confirmation and approval flag', () => {
    assert.throws(
        () => parseMode(['--apply', '--confirm', EXPECTED_DATABASE], validEnvironment()),
        error => error.code === 'PRODUCTION_MIGRATION_MODE_REQUIRED'
    );
    assert.equal(parseMode(
        ['--apply', '--confirm', EXPECTED_DATABASE],
        validEnvironment({ [APPLY_APPROVAL_VARIABLE]: 'YES' })
    ), 'apply');
});

test('--apply invokes the migration and verifies the complete schema afterward', async () => {
    const connection = parentMetadataConnection();
    let inspections = 0;
    let upCalls = 0;
    const result = await run({
        args: ['--apply', '--confirm', EXPECTED_DATABASE],
        env: validEnvironment({ [APPLY_APPROVAL_VARIABLE]: 'YES' }),
        createConnection: async () => connection,
        migrationModule: {
            async inspectExistingTables() {
                inspections += 1;
                return inspections === 1 ? { state: 'fresh' } : { state: 'already_applied' };
            },
            async up() { upCalls += 1; }
        }
    });

    assert.equal(result.mode, 'apply');
    assert.equal(result.result.state, 'already_applied');
    assert.equal(upCalls, 1);
    assert.equal(inspections, 2);
    assert.equal(connection.ended, true);
});

test('partial migration state stops before attempting an apply', async () => {
    const connection = parentMetadataConnection();
    let upCalls = 0;
    await assert.rejects(run({
        args: ['--apply', '--confirm', EXPECTED_DATABASE],
        env: validEnvironment({ [APPLY_APPROVAL_VARIABLE]: 'YES' }),
        createConnection: async () => connection,
        migrationModule: {
            async inspectExistingTables() {
                const error = new Error('partial state');
                error.name = 'MigrationPreflightError';
                error.code = 'HR_MESSAGING_PARTIAL_STATE';
                throw error;
            },
            async up() { upCalls += 1; }
        }
    }), error => error.code === 'HR_MESSAGING_PARTIAL_STATE');

    assert.equal(upCalls, 0);
    assert.equal(connection.ended, true);
});

test('connected database and parent schema are verified before migration checks', async () => {
    const connection = parentMetadataConnection();
    const result = await run({
        args: ['--check'],
        env: validEnvironment(),
        createConnection: async () => connection,
        migrationModule: { async inspectExistingTables() { return { state: 'fresh' }; } }
    });
    assert.equal(result.result.state, 'fresh');
    assert.equal(connection.calls.length, 3);
});

test('a wrong connected database stops before migration inspection or execution', async () => {
    const connection = parentMetadataConnection({ target: { database_name: 'aru_employee_staging' } });
    let inspectionCalls = 0;
    let upCalls = 0;

    await assert.rejects(run({
        args: ['--apply', '--confirm', EXPECTED_DATABASE],
        env: validEnvironment({ [APPLY_APPROVAL_VARIABLE]: 'YES' }),
        createConnection: async () => connection,
        migrationModule: {
            async inspectExistingTables() { inspectionCalls += 1; return { state: 'fresh' }; },
            async up() { upCalls += 1; }
        }
    }), error => error.code === 'CONNECTED_DATABASE_MISMATCH');

    assert.equal(inspectionCalls, 0);
    assert.equal(upCalls, 0);
    assert.equal(connection.ended, true);
});

test('disabled MySQL foreign_key_checks stops before migration inspection', async () => {
    const connection = parentMetadataConnection({ target: { foreign_key_checks: 0 } });
    let inspectionCalls = 0;

    await assert.rejects(run({
        args: ['--check'],
        env: validEnvironment(),
        createConnection: async () => connection,
        migrationModule: { async inspectExistingTables() { inspectionCalls += 1; return { state: 'fresh' }; } }
    }), error => error.code === 'FOREIGN_KEY_ENFORCEMENT_DISABLED');

    assert.equal(inspectionCalls, 0);
    assert.equal(connection.ended, true);
});

test('disabled TiDB foreign-key enforcement stops before migration inspection', async () => {
    const connection = parentMetadataConnection({ target: { tidb_foreign_keys: 'OFF' } });
    let inspectionCalls = 0;

    await assert.rejects(run({
        args: ['--check'],
        env: validEnvironment(),
        createConnection: async () => connection,
        migrationModule: { async inspectExistingTables() { inspectionCalls += 1; return { state: 'fresh' }; } }
    }), error => error.code === 'FOREIGN_KEY_ENFORCEMENT_DISABLED');

    assert.equal(inspectionCalls, 0);
    assert.equal(connection.ended, true);
});

test('missing parent tables stop before migration inspection', async () => {
    const connection = parentMetadataConnection({ tables: [{ TABLE_NAME: 'users', ENGINE: 'InnoDB' }] });
    let inspectionCalls = 0;

    await assert.rejects(run({
        args: ['--check'],
        env: validEnvironment(),
        createConnection: async () => connection,
        migrationModule: { async inspectExistingTables() { inspectionCalls += 1; return { state: 'fresh' }; } }
    }), error => error.code === 'PARENT_TABLE_INVALID');

    assert.equal(inspectionCalls, 0);
    assert.equal(connection.ended, true);
});

test('a parent table with the wrong storage engine stops before migration inspection', async () => {
    const connection = parentMetadataConnection({
        tables: [
            { TABLE_NAME: 'users', ENGINE: 'InnoDB' },
            { TABLE_NAME: 'employees', ENGINE: 'MyISAM' }
        ]
    });
    let inspectionCalls = 0;

    await assert.rejects(run({
        args: ['--check'],
        env: validEnvironment(),
        createConnection: async () => connection,
        migrationModule: { async inspectExistingTables() { inspectionCalls += 1; return { state: 'fresh' }; } }
    }), error => error.code === 'PARENT_TABLE_INVALID');

    assert.equal(inspectionCalls, 0);
    assert.equal(connection.ended, true);
});

test('incorrect, unsigned, or nullable parent primary keys stop before migration inspection', async t => {
    const invalidCases = [
        { name: 'incorrect type', changes: { COLUMN_TYPE: 'bigint' } },
        { name: 'unsigned type', changes: { COLUMN_TYPE: 'int unsigned' } },
        { name: 'nullable type', changes: { IS_NULLABLE: 'YES' } }
    ];

    for (const invalidCase of invalidCases) {
        await t.test(invalidCase.name, async () => {
            const columns = [
                { TABLE_NAME: 'users', COLUMN_NAME: 'user_id', COLUMN_TYPE: 'int', IS_NULLABLE: 'NO', COLUMN_KEY: 'PRI' },
                { TABLE_NAME: 'employees', COLUMN_NAME: 'employee_id', COLUMN_TYPE: 'int', IS_NULLABLE: 'NO', COLUMN_KEY: 'PRI' }
            ];
            Object.assign(columns[0], invalidCase.changes);
            const connection = parentMetadataConnection({ columns });
            let inspectionCalls = 0;

            await assert.rejects(run({
                args: ['--check'],
                env: validEnvironment(),
                createConnection: async () => connection,
                migrationModule: { async inspectExistingTables() { inspectionCalls += 1; return { state: 'fresh' }; } }
            }), error => error.code === 'PARENT_KEY_INVALID');

            assert.equal(inspectionCalls, 0);
            assert.equal(connection.ended, true);
        });
    }
});

test('post-apply schema mismatch is reported as a failure', async () => {
    const connection = parentMetadataConnection();
    let inspections = 0;
    let upCalls = 0;

    await assert.rejects(run({
        args: ['--apply', '--confirm', EXPECTED_DATABASE],
        env: validEnvironment({ [APPLY_APPROVAL_VARIABLE]: 'YES' }),
        createConnection: async () => connection,
        migrationModule: {
            async inspectExistingTables() {
                inspections += 1;
                if (inspections === 1) return { state: 'fresh' };
                const error = new Error('schema mismatch');
                error.name = 'MigrationPreflightError';
                error.code = 'HR_MESSAGING_SCHEMA_MISMATCH';
                throw error;
            },
            async up() { upCalls += 1; }
        }
    }), error => error.code === 'HR_MESSAGING_SCHEMA_MISMATCH');

    assert.equal(upCalls, 1);
    assert.equal(inspections, 2);
    assert.equal(connection.ended, true);
});

test('unexpected post-apply state is reported as a failure', async () => {
    const connection = parentMetadataConnection();
    let inspections = 0;
    let upCalls = 0;

    await assert.rejects(run({
        args: ['--apply', '--confirm', EXPECTED_DATABASE],
        env: validEnvironment({ [APPLY_APPROVAL_VARIABLE]: 'YES' }),
        createConnection: async () => connection,
        migrationModule: {
            async inspectExistingTables() {
                inspections += 1;
                return inspections === 1 ? { state: 'fresh' } : { state: 'unexpected' };
            },
            async up() { upCalls += 1; }
        }
    }), error => error.code === 'POST_MIGRATION_SCHEMA_NOT_VERIFIED');

    assert.equal(upCalls, 1);
    assert.equal(inspections, 2);
    assert.equal(connection.ended, true);
});

test('a failure creating the second HR table stops without dropping or retrying', async () => {
    const calls = [];
    const connection = {
        calls,
        async query(sql) {
            const statement = sql.trim();
            calls.push(statement);
            if (statement.includes('SELECT DATABASE()')) {
                return [[{
                    database_name: EXPECTED_DATABASE,
                    foreign_key_checks: 1,
                    tidb_foreign_keys: 'ON'
                }]];
            }
            if (statement.includes('INFORMATION_SCHEMA.TABLES')) {
                if (statement.includes('TABLE_NAME IN (?, ?)')) return [[]];
                return [[
                    { TABLE_NAME: 'users', ENGINE: 'InnoDB' },
                    { TABLE_NAME: 'employees', ENGINE: 'InnoDB' }
                ]];
            }
            if (statement.includes('INFORMATION_SCHEMA.COLUMNS')) {
                return [[
                    { TABLE_NAME: 'users', COLUMN_NAME: 'user_id', COLUMN_TYPE: 'int', IS_NULLABLE: 'NO', COLUMN_KEY: 'PRI' },
                    { TABLE_NAME: 'employees', COLUMN_NAME: 'employee_id', COLUMN_TYPE: 'int', IS_NULLABLE: 'NO', COLUMN_KEY: 'PRI' }
                ]];
            }
            if (statement.startsWith('CREATE TABLE hr_conversations')) return [{ affectedRows: 0 }];
            if (statement.startsWith('CREATE TABLE hr_messages')) {
                const error = new Error('mock second-table failure');
                error.code = 'MOCK_SECOND_TABLE_FAILURE';
                throw error;
            }
            throw new Error('Unexpected mock query.');
        },
        async end() { this.ended = true; }
    };

    await assert.rejects(run({
        args: ['--apply', '--confirm', EXPECTED_DATABASE],
        env: validEnvironment({ [APPLY_APPROVAL_VARIABLE]: 'YES' }),
        createConnection: async () => connection,
        migrationModule: hrMessagingMigration
    }), error => error.code === 'HR_MESSAGING_SECOND_TABLE_FAILED');

    const creates = calls.filter(statement => /^CREATE TABLE\b/.test(statement));
    assert.equal(creates.length, 2);
    assert.match(creates[0], /^CREATE TABLE hr_conversations/);
    assert.match(creates[1], /^CREATE TABLE hr_messages/);
    assert.equal(calls.filter(statement => /^DROP\b/i.test(statement)).length, 0);
    assert.equal(calls.filter(statement => /^CREATE TABLE hr_messages\b/.test(statement)).length, 1);
    assert.equal(connection.ended, true);
});

test('a valid supplied CA bundle is accepted', () => {
    const ca = tls.rootCertificates[0];
    const config = validateConfiguration(validEnvironment({ DB_SSL_CA: ca }));

    assert.equal(config.ssl.ca, ca);
    assert.equal(config.ssl.rejectUnauthorized, true);
    assert.equal(config.ssl.verifyIdentity, true);
});

test('an invalid supplied CA bundle is rejected', () => {
    assert.throws(
        () => validateConfiguration(validEnvironment({ DB_SSL_CA: 'not a PEM certificate' })),
        /DB_SSL_CA must contain a valid PEM certificate authority\./
    );
});
