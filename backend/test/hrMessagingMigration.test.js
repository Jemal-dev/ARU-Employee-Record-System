'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const migration = require('../migrations/addHrMessaging');

function schemaFixture() {
    const tables = Object.entries(migration.expectedTableSettings).map(([TABLE_NAME, settings]) => ({
        TABLE_NAME, ENGINE: settings.engine, TABLE_COLLATION: settings.collation
    }));
    const columns = Object.entries(migration.expectedColumns).flatMap(([TABLE_NAME, definitions]) => definitions.map(([COLUMN_NAME, COLUMN_TYPE, nullable, defaultValue, extra]) => ({
        TABLE_NAME, COLUMN_NAME, COLUMN_TYPE,
        IS_NULLABLE: nullable ? 'YES' : 'NO', COLUMN_DEFAULT: defaultValue, EXTRA: extra,
        CHARACTER_SET_NAME: /^(varchar|text|enum)/i.test(COLUMN_TYPE) ? 'utf8mb4' : null,
        COLLATION_NAME: /^(varchar|text|enum)/i.test(COLUMN_TYPE) ? 'utf8mb4_unicode_ci' : null
    })));
    const indexes = Object.entries(migration.expectedIndexes).flatMap(([TABLE_NAME, definitions]) => Object.entries(definitions).flatMap(([INDEX_NAME, names]) => names.map((COLUMN_NAME, index) => ({
        TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX: index + 1, COLUMN_NAME,
        NON_UNIQUE: INDEX_NAME === 'PRIMARY' ? 0 : 1, INDEX_TYPE: 'BTREE'
    }))));
    const foreignKeys = migration.expectedForeignKeys.map(([TABLE_NAME, CONSTRAINT_NAME, COLUMN_NAME, REFERENCED_TABLE_NAME, REFERENCED_COLUMN_NAME, DELETE_RULE, UPDATE_RULE]) => ({
        TABLE_NAME, CONSTRAINT_NAME, COLUMN_NAME, REFERENCED_TABLE_NAME, REFERENCED_COLUMN_NAME, DELETE_RULE, UPDATE_RULE
    }));
    return { tables, columns, indexes, foreignKeys };
}

function mockConnection({ existingTables = [], failOnMessageCreate = false, fixture = schemaFixture() } = {}) {
    const calls = [];
    return {
        calls,
        async query(sql) {
            calls.push(sql);
            if (sql.includes('INFORMATION_SCHEMA.TABLES')) return [existingTables.length ? fixture.tables.filter(row => existingTables.includes(row.TABLE_NAME)) : [], []];
            if (sql.includes('INFORMATION_SCHEMA.COLUMNS')) return [fixture.columns, []];
            if (sql.includes('INFORMATION_SCHEMA.STATISTICS')) return [fixture.indexes, []];
            if (sql.includes('INFORMATION_SCHEMA.KEY_COLUMN_USAGE')) return [fixture.foreignKeys, []];
            if (failOnMessageCreate && sql.includes('CREATE TABLE hr_messages')) {
                const error = new Error('synthetic test failure');
                error.code = 'ER_CANNOT_ADD_FOREIGN';
                throw error;
            }
            return [{ affectedRows: 0 }, []];
        }
    };
}

test('fresh schema creates the two messaging tables in dependency order', async () => {
    const connection = mockConnection();
    assert.deepEqual(await migration.up(connection), { state: 'applied' });
    assert.equal(connection.calls.filter(sql => sql.startsWith('CREATE TABLE')).length, 2);
    assert.ok(connection.calls.findIndex(sql => sql.startsWith('CREATE TABLE hr_conversations')) < connection.calls.findIndex(sql => sql.startsWith('CREATE TABLE hr_messages')));
});

test('exactly one existing table is reported as a partial state without DDL', async () => {
    const connection = mockConnection({ existingTables: ['hr_conversations'] });
    await assert.rejects(migration.up(connection), error => error.code === 'HR_MESSAGING_PARTIAL_STATE' && /do not rerun/i.test(error.message));
    assert.equal(connection.calls.some(sql => sql.startsWith('CREATE TABLE')), false);
});

test('two existing tables are accepted only after exact schema verification', async () => {
    const connection = mockConnection({ existingTables: ['hr_conversations', 'hr_messages'] });
    assert.deepEqual(await migration.up(connection), { state: 'already_applied' });
    assert.equal(connection.calls.some(sql => sql.startsWith('CREATE TABLE')), false);

    const mismatch = mockConnection({ existingTables: ['hr_conversations', 'hr_messages'] });
    const columnsCall = mismatch.query;
    mismatch.query = async function query(sql) {
        const result = await columnsCall.call(this, sql);
        if (sql.includes('INFORMATION_SCHEMA.COLUMNS')) result[0][0].COLUMN_TYPE = 'bigint';
        return result;
    };
    await assert.rejects(migration.up(mismatch), error => error.code === 'HR_MESSAGING_SCHEMA_MISMATCH');
    assert.equal(mismatch.calls.some(sql => sql.startsWith('CREATE TABLE')), false);
});

test('TiDB production metadata accepts DEFAULT_GENERATED with NO ACTION and RESTRICT', async t => {
    for (const updateRule of ['NO ACTION', 'RESTRICT']) {
        await t.test(updateRule, async () => {
            const fixture = schemaFixture();
            const updatedAt = fixture.columns.find(row => row.TABLE_NAME === 'hr_conversations' && row.COLUMN_NAME === 'updated_at');
            updatedAt.EXTRA = 'DEFAULT_GENERATED on update current_timestamp';
            for (const foreignKey of fixture.foreignKeys) foreignKey.UPDATE_RULE = updateRule;

            const connection = mockConnection({
                existingTables: ['hr_conversations', 'hr_messages'],
                fixture
            });
            assert.deepEqual(await migration.up(connection), { state: 'already_applied' });
            assert.equal(connection.calls.some(sql => sql.startsWith('CREATE TABLE')), false);
        });
    }
});

test('schema validator continues rejecting genuine metadata differences', async t => {
    const cases = [
        {
            name: 'wrong column type',
            mutate: fixture => { fixture.columns.find(row => row.TABLE_NAME === 'hr_messages' && row.COLUMN_NAME === 'message_text').COLUMN_TYPE = 'varchar(200)'; }
        },
        {
            name: 'missing column',
            mutate: fixture => { fixture.columns = fixture.columns.filter(row => !(row.TABLE_NAME === 'hr_messages' && row.COLUMN_NAME === 'read_at')); }
        },
        {
            name: 'missing index',
            mutate: fixture => { fixture.indexes = fixture.indexes.filter(row => !(row.TABLE_NAME === 'hr_messages' && row.INDEX_NAME === 'idx_hr_messages_unread')); }
        },
        {
            name: 'wrong engine',
            mutate: fixture => { fixture.tables.find(row => row.TABLE_NAME === 'hr_messages').ENGINE = 'MyISAM'; }
        },
        {
            name: 'wrong table collation',
            mutate: fixture => { fixture.tables.find(row => row.TABLE_NAME === 'hr_messages').TABLE_COLLATION = 'utf8mb4_bin'; }
        },
        {
            name: 'genuinely different foreign-key update action',
            mutate: fixture => { fixture.foreignKeys.find(row => row.CONSTRAINT_NAME === 'fk_hr_messages_sender').UPDATE_RULE = 'CASCADE'; }
        },
        {
            name: 'genuinely different foreign-key delete action',
            mutate: fixture => { fixture.foreignKeys.find(row => row.CONSTRAINT_NAME === 'fk_hr_conversations_employee').DELETE_RULE = 'CASCADE'; }
        }
    ];

    for (const testCase of cases) {
        await t.test(testCase.name, async () => {
            const fixture = schemaFixture();
            testCase.mutate(fixture);
            const connection = mockConnection({
                existingTables: ['hr_conversations', 'hr_messages'],
                fixture
            });
            await assert.rejects(
                migration.up(connection),
                error => error.code === 'HR_MESSAGING_SCHEMA_MISMATCH'
            );
            assert.equal(connection.calls.some(sql => sql.startsWith('CREATE TABLE')), false);
        });
    }
});

test('failure creating the second table reports partial state and does not drop anything', async () => {
    const connection = mockConnection({ failOnMessageCreate: true });
    await assert.rejects(migration.up(connection), error => error.code === 'HR_MESSAGING_SECOND_TABLE_FAILED' && /hr_conversations was created/i.test(error.message));
    assert.equal(connection.calls.filter(sql => /^DROP TABLE/i.test(sql)).length, 0);
    assert.equal(connection.calls.filter(sql => sql.startsWith('CREATE TABLE')).length, 2);
});

test('application exposes no conversation-delete route or delete statement', () => {
    const routes = fs.readFileSync(path.join(__dirname, '../src/api/hr-messaging/routes.js'), 'utf8');
    const service = fs.readFileSync(path.join(__dirname, '../src/services/hrMessagingService.js'), 'utf8');
    assert.doesNotMatch(routes, /router\.delete\s*\(/i);
    assert.doesNotMatch(service, /DELETE\s+FROM\s+hr_conversations/i);
    assert.doesNotMatch(service, /DELETE\s+FROM\s+hr_messages/i);
});
