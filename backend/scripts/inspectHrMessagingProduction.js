'use strict';

const fs = require('node:fs');
const path = require('node:path');
const mysql = require('mysql2/promise');
const { buildDatabaseTlsOptions } = require('../src/config/databaseTls');
const { canonicalExtra, canonicalUpdateRule } = require('../migrations/addHrMessaging');

const EXPECTED_HOST = 'gateway01.ap-northeast-1.prod.aws.tidbcloud.com';
const EXPECTED_PORT = 4000;
const EXPECTED_DATABASE = 'aru_employee_production';
const TABLE_NAMES = ['hr_conversations', 'hr_messages'];
const MIGRATION_SOURCE_PATH = path.resolve(__dirname, '../migrations/addHrMessaging.js');

class InspectionError extends Error {
    constructor(code, message) {
        super(message);
        this.name = 'InspectionError';
        this.code = code;
    }
}

function extractLiteral(source, declarationName) {
    const declaration = new RegExp(`\\bconst\\s+${declarationName}\\s*=`, 'm');
    const match = declaration.exec(source);
    if (!match) throw new InspectionError('EXPECTED_SCHEMA_NOT_FOUND', `Missing ${declarationName} in the HR migration source.`);

    let start = match.index + match[0].length;
    while (/\s/.test(source[start] || '')) start += 1;
    if (source[start] !== '{' && source[start] !== '[') {
        throw new InspectionError('EXPECTED_SCHEMA_INVALID', `Unsupported literal for ${declarationName}.`);
    }

    const stack = [];
    let quote = null;
    let escaped = false;
    for (let index = start; index < source.length; index += 1) {
        const char = source[index];
        if (quote) {
            if (escaped) escaped = false;
            else if (char === '\\') escaped = true;
            else if (char === quote) quote = null;
            continue;
        }
        if (char === '\'' || char === '"') {
            quote = char;
            continue;
        }
        if (char === '{' || char === '[') stack.push(char);
        else if (char === '}' || char === ']') {
            const opening = stack.pop();
            if ((opening === '{' && char !== '}') || (opening === '[' && char !== ']')) {
                throw new InspectionError('EXPECTED_SCHEMA_INVALID', `Malformed literal for ${declarationName}.`);
            }
            if (stack.length === 0) return source.slice(start, index + 1);
        }
    }
    throw new InspectionError('EXPECTED_SCHEMA_INVALID', `Unterminated literal for ${declarationName}.`);
}

function parseLiteral(literal, declarationName) {
    let index = 0;
    const skipWhitespace = () => { while (/\s/.test(literal[index] || '')) index += 1; };

    function parseString() {
        const quote = literal[index++];
        let value = '';
        while (index < literal.length) {
            const char = literal[index++];
            if (char === quote) return value;
            if (char === '\\') {
                const escaped = literal[index++];
                const replacements = { n: '\n', r: '\r', t: '\t' };
                value += replacements[escaped] ?? escaped;
            } else value += char;
        }
        throw new InspectionError('EXPECTED_SCHEMA_INVALID', `Unterminated string in ${declarationName}.`);
    }

    function parseValue() {
        skipWhitespace();
        const char = literal[index];
        if (char === '{') {
            index += 1;
            const value = {};
            skipWhitespace();
            while (literal[index] !== '}') {
                skipWhitespace();
                let key;
                if (literal[index] === '\'' || literal[index] === '"') key = parseString();
                else {
                    key = /^[A-Za-z_$][\w$]*/.exec(literal.slice(index))?.[0];
                    if (key) index += key.length;
                }
                if (!key) throw new InspectionError('EXPECTED_SCHEMA_INVALID', `Invalid object key in ${declarationName}.`);
                skipWhitespace();
                if (literal[index++] !== ':') throw new InspectionError('EXPECTED_SCHEMA_INVALID', `Missing colon in ${declarationName}.`);
                value[key] = parseValue();
                skipWhitespace();
                if (literal[index] === ',') { index += 1; skipWhitespace(); }
                else if (literal[index] !== '}') throw new InspectionError('EXPECTED_SCHEMA_INVALID', `Missing comma in ${declarationName}.`);
            }
            index += 1;
            return value;
        }
        if (char === '[') {
            index += 1;
            const value = [];
            skipWhitespace();
            while (literal[index] !== ']') {
                value.push(parseValue());
                skipWhitespace();
                if (literal[index] === ',') { index += 1; skipWhitespace(); }
                else if (literal[index] !== ']') throw new InspectionError('EXPECTED_SCHEMA_INVALID', `Missing array comma in ${declarationName}.`);
            }
            index += 1;
            return value;
        }
        if (char === '\'' || char === '"') return parseString();
        const token = /^(?:null|true|false|-?\d+(?:\.\d+)?)/.exec(literal.slice(index))?.[0];
        if (!token) throw new InspectionError('EXPECTED_SCHEMA_INVALID', `Unsupported value in ${declarationName}.`);
        index += token.length;
        if (token === 'null') return null;
        if (token === 'true') return true;
        if (token === 'false') return false;
        return Number(token);
    }

    const result = parseValue();
    skipWhitespace();
    if (index !== literal.length) throw new InspectionError('EXPECTED_SCHEMA_INVALID', `Unexpected content in ${declarationName}.`);
    return result;
}

function loadExpectedDefinitions(source = fs.readFileSync(MIGRATION_SOURCE_PATH, 'utf8')) {
    const names = ['expectedTableSettings', 'expectedColumns', 'expectedIndexes', 'expectedForeignKeys'];
    return Object.fromEntries(names.map(name => [
        name,
        parseLiteral(extractLiteral(source, name), name)
    ]));
}

function canonicalType(value) {
    return String(value || '').toLowerCase().replace(/\b(int|bigint)\(\d+\)/g, '$1').replace(/\s+/g, '');
}

function canonicalDefault(value) {
    if (value == null) return null;
    const normalized = String(value).trim().toLowerCase();
    if (normalized === 'null') return null;
    return normalized.replace(/^'(.*)'$/, '$1').replace(/^"(.*)"$/, '$1').replace(/[()]/g, '').replace(/\s+/g, '');
}

function addDifference(differences, pathName, expected, actual) {
    if (JSON.stringify(expected) !== JSON.stringify(actual)) {
        differences.push({ path: pathName, expected, actual });
    }
}

function compareMetadata(metadata, expected) {
    const differences = [];
    const actualTables = new Map(metadata.tables.map(row => [String(row.TABLE_NAME).toLowerCase(), row]));

    for (const tableName of TABLE_NAMES) {
        const actualTable = actualTables.get(tableName);
        const expectedSettings = expected.expectedTableSettings[tableName];
        addDifference(differences, `${tableName}.exists`, true, Boolean(actualTable));
        if (!actualTable) continue;

        addDifference(differences, `${tableName}.engine`, expectedSettings.engine, String(actualTable.ENGINE || '').toLowerCase());
        addDifference(differences, `${tableName}.collation`, expectedSettings.collation, String(actualTable.TABLE_COLLATION || '').toLowerCase());

        const actualColumns = metadata.columns.filter(row => String(row.TABLE_NAME).toLowerCase() === tableName);
        const expectedColumns = expected.expectedColumns[tableName];
        const expectedNames = new Set(expectedColumns.map(column => column[0]));
        for (let position = 0; position < expectedColumns.length; position += 1) {
            const [name, type, nullable, defaultValue, extra] = expectedColumns[position];
            const actual = actualColumns[position];
            const pathName = `${tableName}.columns[${position}]`;
            if (!actual) {
                addDifference(differences, `${pathName}.name`, name, undefined);
                continue;
            }
            addDifference(differences, `${pathName}.name`, name, actual.COLUMN_NAME);
            addDifference(differences, `${tableName}.${name}.type`, canonicalType(type), canonicalType(actual.COLUMN_TYPE));
            addDifference(differences, `${tableName}.${name}.nullable`, nullable, actual.IS_NULLABLE === 'YES');
            addDifference(differences, `${tableName}.${name}.default`, canonicalDefault(defaultValue), canonicalDefault(actual.COLUMN_DEFAULT));
            addDifference(differences, `${tableName}.${name}.extra`, canonicalExtra(extra), canonicalExtra(actual.EXTRA));
            const isText = /^(varchar|text|enum)/i.test(type);
            addDifference(differences, `${tableName}.${name}.charset`, isText ? 'utf8mb4' : null, actual.CHARACTER_SET_NAME || null);
            addDifference(differences, `${tableName}.${name}.collation`, isText ? 'utf8mb4_unicode_ci' : null, actual.COLLATION_NAME || null);
        }
        for (const actual of actualColumns.slice(expectedColumns.length)) {
            if (!expectedNames.has(actual.COLUMN_NAME)) {
                differences.push({ path: `${tableName}.${actual.COLUMN_NAME}`, expected: 'no extra column', actual: actual.COLUMN_NAME });
            }
        }

        const expectedIndexes = expected.expectedIndexes[tableName];
        const actualIndexMap = new Map();
        for (const row of metadata.indexes.filter(item => String(item.TABLE_NAME).toLowerCase() === tableName)) {
            if (!actualIndexMap.has(row.INDEX_NAME)) actualIndexMap.set(row.INDEX_NAME, []);
            actualIndexMap.get(row.INDEX_NAME).push(row);
        }
        for (const [indexName, wantedColumns] of Object.entries(expectedIndexes)) {
            const rows = (actualIndexMap.get(indexName) || []).sort((a, b) => Number(a.SEQ_IN_INDEX) - Number(b.SEQ_IN_INDEX));
            if (!rows.length) {
                addDifference(differences, `${tableName}.indexes.${indexName}`, wantedColumns, undefined);
                continue;
            }
            const expectedIndex = {
                columns: wantedColumns,
                nonUnique: indexName === 'PRIMARY' ? 0 : 1,
                type: 'BTREE'
            };
            const actualIndex = {
                columns: rows.map(row => row.COLUMN_NAME),
                nonUnique: Number(rows[0].NON_UNIQUE),
                type: String(rows[0].INDEX_TYPE || '').toUpperCase()
            };
            addDifference(differences, `${tableName}.indexes.${indexName}`, expectedIndex, actualIndex);
        }
        for (const indexName of actualIndexMap.keys()) {
            if (!Object.prototype.hasOwnProperty.call(expectedIndexes, indexName)) {
                differences.push({ path: `${tableName}.indexes.${indexName}`, expected: 'no extra index', actual: indexName });
            }
        }
    }

    const expectedForeignKeys = expected.expectedForeignKeys.map(row => JSON.stringify([
        ...row.slice(0, 6).map((value, index) =>
            index < 2 ? String(value).toLowerCase() : value == null ? null : String(value).toLowerCase()
        ),
        canonicalUpdateRule(row[6])
    ])).sort();
    const actualForeignKeys = metadata.foreignKeys.map(row => JSON.stringify([
        String(row.TABLE_NAME).toLowerCase(),
        String(row.CONSTRAINT_NAME).toLowerCase(),
        String(row.COLUMN_NAME).toLowerCase(),
        String(row.REFERENCED_TABLE_NAME).toLowerCase(),
        String(row.REFERENCED_COLUMN_NAME).toLowerCase(),
        String(row.DELETE_RULE || '').toLowerCase(),
        canonicalUpdateRule(row.UPDATE_RULE)
    ])).sort();
    addDifference(differences, 'foreignKeys', expectedForeignKeys, actualForeignKeys);

    return differences;
}

function parseArguments(args) {
    if (args.length !== 1 || args[0] !== '--check') {
        throw new InspectionError('READ_ONLY_CHECK_REQUIRED', 'This inspector only accepts --check.');
    }
}

function buildConnectionConfig(env) {
    if (env.NODE_ENV !== 'production') {
        throw new InspectionError('PRODUCTION_ENVIRONMENT_REQUIRED', 'Blocked: NODE_ENV must be production.');
    }
    if (String(env.DB_HOST || '').trim().toLowerCase() !== EXPECTED_HOST || Number(env.DB_PORT) !== EXPECTED_PORT) {
        throw new InspectionError('PRODUCTION_ENDPOINT_MISMATCH', 'Blocked: database endpoint is not the approved production endpoint.');
    }
    if (String(env.DB_NAME || '').trim() !== EXPECTED_DATABASE) {
        throw new InspectionError('PRODUCTION_DATABASE_MISMATCH', 'Blocked: DB_NAME must be exactly aru_employee_production.');
    }
    if (typeof env.DB_USER !== 'string' || !env.DB_USER.trim()) {
        throw new InspectionError('PRODUCTION_DB_USER_MISSING', 'Blocked: DB_USER is missing.');
    }
    if (typeof env.DB_PASSWORD !== 'string' || !env.DB_PASSWORD) {
        throw new InspectionError('PRODUCTION_DB_PASSWORD_MISSING', 'Blocked: DB_PASSWORD is missing.');
    }

    const ssl = buildDatabaseTlsOptions({ nodeEnv: 'production', ca: env.DB_SSL_CA });
    if (!ssl || ssl.rejectUnauthorized !== true || ssl.verifyIdentity !== true) {
        throw new InspectionError('PRODUCTION_TLS_REQUIRED', 'Blocked: verified TLS certificate and hostname checks are required.');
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

async function inspect({ args, env, createConnection, expectedDefinitions } = {}) {
    parseArguments(args || []);
    const config = buildConnectionConfig(env || process.env);
    let connection;
    try {
        connection = await createConnection(config);
        const [identityRows] = await connection.query('SELECT DATABASE() AS database_name');
        const connectedDatabase = identityRows[0]?.database_name;
        if (connectedDatabase !== EXPECTED_DATABASE) {
            throw new InspectionError('CONNECTED_DATABASE_MISMATCH', 'Blocked: connected database is not aru_employee_production.');
        }

        const [tables] = await connection.query(`
            SELECT TABLE_NAME, ENGINE, TABLE_COLLATION
            FROM INFORMATION_SCHEMA.TABLES
            WHERE TABLE_SCHEMA = DATABASE()
              AND TABLE_NAME IN ('hr_conversations', 'hr_messages')
            ORDER BY TABLE_NAME
        `);
        const [columns] = await connection.query(`
            SELECT TABLE_NAME, ORDINAL_POSITION, COLUMN_NAME, COLUMN_TYPE,
                   IS_NULLABLE, COLUMN_DEFAULT, EXTRA,
                   CHARACTER_SET_NAME, COLLATION_NAME
            FROM INFORMATION_SCHEMA.COLUMNS
            WHERE TABLE_SCHEMA = DATABASE()
              AND TABLE_NAME IN ('hr_conversations', 'hr_messages')
            ORDER BY TABLE_NAME, ORDINAL_POSITION
        `);
        const [indexes] = await connection.query(`
            SELECT TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX, COLUMN_NAME,
                   NON_UNIQUE, INDEX_TYPE
            FROM INFORMATION_SCHEMA.STATISTICS
            WHERE TABLE_SCHEMA = DATABASE()
              AND TABLE_NAME IN ('hr_conversations', 'hr_messages')
            ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX
        `);
        const [foreignKeys] = await connection.query(`
            SELECT k.TABLE_NAME, k.CONSTRAINT_NAME, k.COLUMN_NAME,
                   k.REFERENCED_TABLE_NAME, k.REFERENCED_COLUMN_NAME,
                   r.DELETE_RULE, r.UPDATE_RULE
            FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE AS k
            JOIN INFORMATION_SCHEMA.REFERENTIAL_CONSTRAINTS AS r
              ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA
             AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME
             AND r.TABLE_NAME = k.TABLE_NAME
            WHERE k.TABLE_SCHEMA = DATABASE()
              AND k.TABLE_NAME IN ('hr_conversations', 'hr_messages')
              AND k.REFERENCED_TABLE_NAME IS NOT NULL
            ORDER BY k.TABLE_NAME, k.CONSTRAINT_NAME, k.ORDINAL_POSITION
        `);

        const metadata = { tables, columns, indexes, foreignKeys };
        const expected = expectedDefinitions || loadExpectedDefinitions();
        return {
            database: connectedDatabase,
            tables: TABLE_NAMES.map(name => ({
                name,
                exists: tables.some(row => String(row.TABLE_NAME).toLowerCase() === name)
            })),
            metadata,
            differences: compareMetadata(metadata, expected)
        };
    } finally {
        if (connection) await connection.end();
    }
}

async function main() {
    try {
        const report = await inspect({
            args: process.argv.slice(2),
            env: process.env,
            createConnection: config => mysql.createConnection(config)
        });
        console.log(JSON.stringify(report, null, 2));
    } catch (error) {
        console.error('HR messaging production inspection stopped.');
        console.error('Code:', error?.code || 'INSPECTION_FAILED');
        console.error('Reason:', error instanceof InspectionError
            ? error.message
            : 'Inspection failed; diagnostic details were suppressed.');
        process.exitCode = 1;
    }
}

if (require.main === module) main();

module.exports = {
    EXPECTED_HOST,
    EXPECTED_PORT,
    EXPECTED_DATABASE,
    TABLE_NAMES,
    InspectionError,
    extractLiteral,
    parseLiteral,
    loadExpectedDefinitions,
    compareMetadata,
    buildConnectionConfig,
    inspect
};
