const db = require('../config/database');

const columnsToAdd = [
    ['education_level', 'VARCHAR(100) NULL'],
    ['field_of_study', 'VARCHAR(150) NULL'],
    ['institution', 'VARCHAR(150) NULL'],
    ['graduation_year', 'YEAR NULL'],
    ['document_data', 'LONGBLOB NULL'],
    ['document_mime', 'VARCHAR(50) NULL'],
    ['document_name', 'VARCHAR(255) NULL']
];

async function addEmployeeEducationDocuments() {
    try {
        for (const [name, definition] of columnsToAdd) {
            const [rows] = await db.promise().query(
                `SELECT COUNT(*) AS columnExists
                 FROM INFORMATION_SCHEMA.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE()
                   AND TABLE_NAME = 'employees'
                   AND COLUMN_NAME = ?`,
                [name]
            );
            if (Number(rows[0].columnExists) === 0) {
                await db.promise().query(`ALTER TABLE employees ADD COLUMN ${name} ${definition}`);
                console.log(`Added employees.${name}.`);
            }
        }
    } catch (error) {
        console.error('Could not add employee education/document fields:', error.code || error.message);
        process.exitCode = 1;
    } finally {
        await db.promise().end();
    }
}

addEmployeeEducationDocuments();
