'use strict';

// Proposed migration. Deliberately not imported or run by application startup.
const tableNames = ['hr_conversations', 'hr_messages'];
const expectedTableSettings = {
    hr_conversations: { engine: 'innodb', collation: 'utf8mb4_unicode_ci' },
    hr_messages: { engine: 'innodb', collation: 'utf8mb4_unicode_ci' }
};

const expectedColumns = {
    hr_conversations: [
        ['conversation_id', 'bigint unsigned', false, null, 'auto_increment'],
        ['staff_user_id', 'int', true, null, ''],
        ['employee_id', 'int', true, null, ''],
        ['subject', 'varchar(200)', false, null, ''],
        ['status', "enum('open','in_progress','resolved')", false, 'open', ''],
        ['last_hr_response_at', 'datetime', true, null, ''],
        ['created_at', 'datetime', false, 'current_timestamp', ''],
        ['updated_at', 'datetime', false, 'current_timestamp', 'on update current_timestamp']
    ],
    hr_messages: [
        ['message_id', 'bigint unsigned', false, null, 'auto_increment'],
        ['conversation_id', 'bigint unsigned', false, null, ''],
        ['sender_user_id', 'int', true, null, ''],
        ['sender_role', "enum('staff','admin')", false, null, ''],
        ['sender_name', 'varchar(100)', false, null, ''],
        ['message_text', 'text', false, null, ''],
        ['created_at', 'datetime', false, 'current_timestamp', ''],
        ['read_at', 'datetime', true, null, '']
    ]
};

const expectedIndexes = {
    hr_conversations: {
        PRIMARY: ['conversation_id'],
        idx_hr_conversations_staff_updated: ['staff_user_id', 'updated_at'],
        idx_hr_conversations_status_updated: ['status', 'updated_at'],
        fk_hr_conversations_employee: ['employee_id']
    },
    hr_messages: {
        PRIMARY: ['message_id'],
        idx_hr_messages_conversation_created: ['conversation_id', 'created_at', 'message_id'],
        idx_hr_messages_unread: ['conversation_id', 'sender_role', 'read_at'],
        fk_hr_messages_sender: ['sender_user_id']
    }
};

const expectedForeignKeys = [
    ['hr_conversations', 'fk_hr_conversations_staff_user', 'staff_user_id', 'users', 'user_id', 'set null', 'restrict'],
    ['hr_conversations', 'fk_hr_conversations_employee', 'employee_id', 'employees', 'employee_id', 'set null', 'restrict'],
    ['hr_messages', 'fk_hr_messages_conversation', 'conversation_id', 'hr_conversations', 'conversation_id', 'cascade', 'restrict'],
    ['hr_messages', 'fk_hr_messages_sender', 'sender_user_id', 'users', 'user_id', 'set null', 'restrict']
];

const statements = [
    `CREATE TABLE hr_conversations (
        conversation_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        staff_user_id INT NULL,
        employee_id INT NULL,
        subject VARCHAR(200) NOT NULL,
        status ENUM('open', 'in_progress', 'resolved') NOT NULL DEFAULT 'open',
        last_hr_response_at DATETIME NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (conversation_id),
        KEY idx_hr_conversations_staff_updated (staff_user_id, updated_at),
        KEY idx_hr_conversations_status_updated (status, updated_at),
        CONSTRAINT fk_hr_conversations_staff_user FOREIGN KEY (staff_user_id)
            REFERENCES users (user_id) ON DELETE SET NULL,
        CONSTRAINT fk_hr_conversations_employee FOREIGN KEY (employee_id)
            REFERENCES employees (employee_id) ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE hr_messages (
        message_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        conversation_id BIGINT UNSIGNED NOT NULL,
        sender_user_id INT NULL,
        sender_role ENUM('staff', 'admin') NOT NULL,
        sender_name VARCHAR(100) NOT NULL,
        message_text TEXT NOT NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        read_at DATETIME NULL,
        PRIMARY KEY (message_id),
        KEY idx_hr_messages_conversation_created (conversation_id, created_at, message_id),
        KEY idx_hr_messages_unread (conversation_id, sender_role, read_at),
        CONSTRAINT fk_hr_messages_conversation FOREIGN KEY (conversation_id)
            REFERENCES hr_conversations (conversation_id) ON DELETE CASCADE,
        CONSTRAINT fk_hr_messages_sender FOREIGN KEY (sender_user_id)
            REFERENCES users (user_id) ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`
];

class MigrationPreflightError extends Error {
    constructor(code, message) {
        super(message);
        this.name = 'MigrationPreflightError';
        this.code = code;
    }
}

function canonicalType(value) {
    return String(value || '').toLowerCase().replace(/\b(int|bigint)\(\d+\)/g, '$1').replace(/\s+/g, '');
}

function canonicalDefault(value) {
    if (value == null) return null;

    const normalized = String(value).trim().toLowerCase();

    if (normalized === 'null') return null;

    return normalized
        .replace(/^'(.*)'$/, '$1')
        .replace(/^"(.*)"$/, '$1')
        .replace(/[()]/g, '')
        .replace(/\s+/g, '');
}

function canonicalExtra(value) {
    return String(value || '').toLowerCase()
        .replace(/\bdefault_generated\b/g, ' ')
        .replace(/[()]/g, '')
        .replace(/\s+/g, ' ')
        .trim();
}

function canonicalUpdateRule(value) {
    const normalized = String(value || '').toLowerCase().replace(/\s+/g, ' ').trim();
    return normalized === 'no action' ? 'restrict' : normalized;
}

function rowsByTable(rows) {
    return Object.fromEntries(tableNames.map(name => [name, rows.filter(row => row.TABLE_NAME === name)]));
}

function matchesExistingSchema(tableRows, columnRows, indexRows, foreignKeyRows) {
    const tables = rowsByTable(tableRows);
    const columns = rowsByTable(columnRows);
    const indexes = rowsByTable(indexRows);
    for (const tableName of tableNames) {
        const table = tables[tableName][0];
        const settings = expectedTableSettings[tableName];
        if (!table || String(table.ENGINE).toLowerCase() !== settings.engine || String(table.TABLE_COLLATION).toLowerCase() !== settings.collation) return false;

        const actualColumns = columns[tableName].map(row => [
            row.COLUMN_NAME,
            canonicalType(row.COLUMN_TYPE),
            row.IS_NULLABLE === 'YES',
            canonicalDefault(row.COLUMN_DEFAULT),
            canonicalExtra(row.EXTRA),
            row.CHARACTER_SET_NAME || null,
            row.COLLATION_NAME || null
        ]);
        const wantedColumns = expectedColumns[tableName].map(([name, type, nullable, defaultValue, extra]) => [
            name, canonicalType(type), nullable, canonicalDefault(defaultValue), canonicalExtra(extra),
            /^(varchar|text|enum)/i.test(type) ? 'utf8mb4' : null,
            /^(varchar|text|enum)/i.test(type) ? 'utf8mb4_unicode_ci' : null
        ]);
        if (JSON.stringify(actualColumns) !== JSON.stringify(wantedColumns)) return false;

        const actualIndexes = {};
        for (const row of indexes[tableName]) {
            actualIndexes[row.INDEX_NAME] ||= { columns: [], nonUnique: Number(row.NON_UNIQUE), type: String(row.INDEX_TYPE).toUpperCase() };
            actualIndexes[row.INDEX_NAME].columns[Number(row.SEQ_IN_INDEX) - 1] = row.COLUMN_NAME;
        }
        const actualIndexNames = Object.keys(actualIndexes).sort();
        const expectedIndexNames = Object.keys(expectedIndexes[tableName]).sort();
        if (JSON.stringify(actualIndexNames) !== JSON.stringify(expectedIndexNames)) return false;
        if (expectedIndexNames.some(name => {
            const expectedUnique = name === 'PRIMARY' ? 0 : 1;
            return JSON.stringify(actualIndexes[name]) !== JSON.stringify({ columns: expectedIndexes[tableName][name], nonUnique: expectedUnique, type: 'BTREE' });
        })) return false;
    }

    const actualForeignKeys = foreignKeyRows.map(row => [
        row.TABLE_NAME, row.CONSTRAINT_NAME, row.COLUMN_NAME, row.REFERENCED_TABLE_NAME,
        row.REFERENCED_COLUMN_NAME, String(row.DELETE_RULE || '').toLowerCase(), canonicalUpdateRule(row.UPDATE_RULE)
    ]);
    const sortedActualForeignKeys = actualForeignKeys.map(row => JSON.stringify(row)).sort();
    const sortedExpectedForeignKeys = expectedForeignKeys.map(row => JSON.stringify([
        ...row.slice(0, 6), canonicalUpdateRule(row[6])
    ])).sort();
    return JSON.stringify(sortedActualForeignKeys) === JSON.stringify(sortedExpectedForeignKeys);
}

async function inspectExistingTables(connection) {
    const [tables] = await connection.query(
        `SELECT TABLE_NAME, ENGINE, TABLE_COLLATION
         FROM INFORMATION_SCHEMA.TABLES
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN (?, ?)
         ORDER BY TABLE_NAME`, tableNames
    );
    const names = new Set(tables.map(row => row.TABLE_NAME));
    if (names.size === 0) return { state: 'fresh' };
    if (names.size !== tableNames.length) {
        const present = [...names].join(', ');
        throw new MigrationPreflightError(
            'HR_MESSAGING_PARTIAL_STATE',
            `Partial HR messaging migration detected (${present} exists). Stop here. Do not rerun or drop tables automatically. Back up the database, inspect both table definitions and any messaging data, then use the documented recovery procedure.`
        );
    }

    const [columns] = await connection.query(
        `SELECT TABLE_NAME, COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT, EXTRA,
                CHARACTER_SET_NAME, COLLATION_NAME
         FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN (?, ?)
         ORDER BY TABLE_NAME, ORDINAL_POSITION`, tableNames
    );
    const [indexes] = await connection.query(
        `SELECT TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX, COLUMN_NAME, NON_UNIQUE, INDEX_TYPE
         FROM INFORMATION_SCHEMA.STATISTICS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN (?, ?)
         ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX`, tableNames
    );
    const [foreignKeys] = await connection.query(
        `SELECT k.TABLE_NAME, k.CONSTRAINT_NAME, k.COLUMN_NAME, k.REFERENCED_TABLE_NAME,
                k.REFERENCED_COLUMN_NAME, r.DELETE_RULE, r.UPDATE_RULE
         FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE k
         JOIN INFORMATION_SCHEMA.REFERENTIAL_CONSTRAINTS r
           ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA
          AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME
          AND r.TABLE_NAME = k.TABLE_NAME
         WHERE k.TABLE_SCHEMA = DATABASE() AND k.TABLE_NAME IN (?, ?)
           AND k.REFERENCED_TABLE_NAME IS NOT NULL
         ORDER BY k.TABLE_NAME, k.CONSTRAINT_NAME, k.ORDINAL_POSITION`, tableNames
    );

    if (!matchesExistingSchema(tables, columns, indexes, foreignKeys)) {
        throw new MigrationPreflightError(
            'HR_MESSAGING_SCHEMA_MISMATCH',
            'HR messaging table names already exist, but their schema does not exactly match this migration. Nothing was changed. Back up and inspect the tables; do not drop or overwrite them automatically.'
        );
    }
    return { state: 'already_applied' };
}

async function up(connection) {
    const preflight = await inspectExistingTables(connection);
    if (preflight.state === 'already_applied') return preflight;

    await connection.query(statements[0]);
    try {
        await connection.query(statements[1]);
    } catch (error) {
        throw new MigrationPreflightError(
            'HR_MESSAGING_SECOND_TABLE_FAILED',
            `hr_conversations was created, but hr_messages creation failed (${error.code || 'database error'}). The migration did not alter existing application tables. Stop and inspect the partial state; back up first, then follow the documented recovery procedure before retrying.`
        );
    }
    return { state: 'applied' };
}

module.exports = {
    statements, up, inspectExistingTables, matchesExistingSchema, MigrationPreflightError,
    expectedTableSettings, expectedColumns, expectedIndexes, expectedForeignKeys,
    canonicalExtra, canonicalUpdateRule
};
