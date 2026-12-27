'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
    EXPECTED_HOST,
    EXPECTED_PORT,
    EXPECTED_DATABASE,
    loadExpectedDefinitions,
    buildConnectionConfig,
    inspect
} = require('../scripts/inspectHrMessagingProduction');

function environment(overrides = {}) {
    return {
        NODE_ENV: 'production',
        DB_HOST: EXPECTED_HOST,
        DB_PORT: String(EXPECTED_PORT),
        DB_NAME: EXPECTED_DATABASE,
        DB_USER: 'mock-user',
        DB_PASSWORD: 'mock-only-password',
        ...overrides
    };
}

function matchingMetadata() {
    const expected = loadExpectedDefinitions();
    const tables = Object.entries(expected.expectedTableSettings).map(([TABLE_NAME, settings]) => ({
        TABLE_NAME,
        ENGINE: settings.engine,
        TABLE_COLLATION: settings.collation
    }));
    const columns = Object.entries(expected.expectedColumns).flatMap(([TABLE_NAME, definitions]) => definitions.map(([COLUMN_NAME, COLUMN_TYPE, nullable, COLUMN_DEFAULT, EXTRA]) => ({
        TABLE_NAME,
        ORDINAL_POSITION: definitions.findIndex(column => column[0] === COLUMN_NAME) + 1,
        COLUMN_NAME,
        COLUMN_TYPE,
        IS_NULLABLE: nullable ? 'YES' : 'NO',
        COLUMN_DEFAULT,
        EXTRA,
        CHARACTER_SET_NAME: /^(varchar|text|enum)/i.test(COLUMN_TYPE) ? 'utf8mb4' : null,
        COLLATION_NAME: /^(varchar|text|enum)/i.test(COLUMN_TYPE) ? 'utf8mb4_unicode_ci' : null
    })));
    const indexes = Object.entries(expected.expectedIndexes).flatMap(([TABLE_NAME, definitions]) => Object.entries(definitions).flatMap(([INDEX_NAME, names]) => names.map((COLUMN_NAME, index) => ({
        TABLE_NAME,
        INDEX_NAME,
        SEQ_IN_INDEX: index + 1,
        COLUMN_NAME,
        NON_UNIQUE: INDEX_NAME === 'PRIMARY' ? 0 : 1,
        INDEX_TYPE: 'BTREE'
    }))));
    const foreignKeys = expected.expectedForeignKeys.map(([TABLE_NAME, CONSTRAINT_NAME, COLUMN_NAME, REFERENCED_TABLE_NAME, REFERENCED_COLUMN_NAME, DELETE_RULE, UPDATE_RULE]) => ({
        TABLE_NAME,
        CONSTRAINT_NAME,
        COLUMN_NAME,
        REFERENCED_TABLE_NAME,
        REFERENCED_COLUMN_NAME,
        DELETE_RULE,
        UPDATE_RULE
    }));
    return { tables, columns, indexes, foreignKeys };
}

function mockConnection({ databaseName = EXPECTED_DATABASE, metadata = matchingMetadata() } = {}) {
    const queries = [];
    return {
        queries,
        async query(sql) {
            const normalized = sql.trim();
            queries.push(normalized);
            if (normalized === 'SELECT DATABASE() AS database_name') {
                return [[{ database_name: databaseName }], []];
            }
            if (normalized.includes('INFORMATION_SCHEMA.TABLES')) return [metadata.tables, []];
            if (normalized.includes('INFORMATION_SCHEMA.COLUMNS')) return [metadata.columns, []];
            if (normalized.includes('INFORMATION_SCHEMA.STATISTICS')) return [metadata.indexes, []];
            if (normalized.includes('INFORMATION_SCHEMA.KEY_COLUMN_USAGE')) return [metadata.foreignKeys, []];
            throw new Error('Unexpected mocked query.');
        },
        async end() { this.ended = true; }
    };
}

test('read-only inspection issues only identity and INFORMATION_SCHEMA SELECT queries', async () => {
    const connection = mockConnection();
    const report = await inspect({
        args: ['--check'],
        env: environment(),
        createConnection: async () => connection
    });

    assert.equal(report.database, EXPECTED_DATABASE);
    assert.deepEqual(report.differences, []);
    assert.equal(connection.ended, true);
    assert.ok(connection.queries.every(query => /^SELECT\b/i.test(query)));
    assert.ok(connection.queries.every(query => !/\b(CREATE|ALTER|DROP|INSERT|UPDATE|DELETE|TRUNCATE|REPLACE)\b/i.test(query)));
});

test('unexpected connected database identity is rejected before metadata queries', async () => {
    const connection = mockConnection({ databaseName: 'aru_employee_staging' });
    await assert.rejects(inspect({
        args: ['--check'],
        env: environment(),
        createConnection: async () => connection
    }), error => error.code === 'CONNECTED_DATABASE_MISMATCH');

    assert.deepEqual(connection.queries, ['SELECT DATABASE() AS database_name']);
    assert.equal(connection.ended, true);
});

test('connection settings are pinned and TLS verification is mandatory', () => {
    const config = buildConnectionConfig(environment());
    assert.equal(config.host, EXPECTED_HOST);
    assert.equal(config.port, EXPECTED_PORT);
    assert.equal(config.database, EXPECTED_DATABASE);
    assert.equal(config.ssl.rejectUnauthorized, true);
    assert.equal(config.ssl.verifyIdentity, true);
    assert.throws(
        () => buildConnectionConfig(environment({ DB_NAME: 'aru_employee_staging' })),
        error => error.code === 'PRODUCTION_DATABASE_MISMATCH'
    );
});

test('actual metadata differences are reported against migration declarations', async () => {
    const metadata = matchingMetadata();
    metadata.tables[0].TABLE_COLLATION = 'utf8mb4_bin';
    const connection = mockConnection({ metadata });
    const report = await inspect({
        args: ['--check'],
        env: environment(),
        createConnection: async () => connection
    });

    assert.ok(report.differences.some(difference => difference.path.endsWith('.collation') && difference.actual === 'utf8mb4_bin'));
});

test('TiDB DEFAULT_GENERATED and NO ACTION or RESTRICT metadata match migration declarations', async t => {
    for (const updateRule of ['NO ACTION', 'RESTRICT']) {
        await t.test(updateRule, async () => {
            const metadata = matchingMetadata();
            const updatedAt = metadata.columns.find(row => row.TABLE_NAME === 'hr_conversations' && row.COLUMN_NAME === 'updated_at');
            updatedAt.EXTRA = 'DEFAULT_GENERATED on update current_timestamp';
            for (const foreignKey of metadata.foreignKeys) foreignKey.UPDATE_RULE = updateRule;
            const connection = mockConnection({ metadata });
            const report = await inspect({
                args: ['--check'],
                env: environment(),
                createConnection: async () => connection
            });

            assert.deepEqual(report.differences, []);
        });
    }
});

test('inspector continues reporting genuinely different foreign-key update rules', async () => {
    const metadata = matchingMetadata();
    metadata.foreignKeys.find(row => row.CONSTRAINT_NAME === 'fk_hr_messages_sender').UPDATE_RULE = 'CASCADE';
    const connection = mockConnection({ metadata });
    const report = await inspect({
        args: ['--check'],
        env: environment(),
        createConnection: async () => connection
    });

    assert.ok(report.differences.some(difference => difference.path === 'foreignKeys'));
});
