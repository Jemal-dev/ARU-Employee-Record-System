const db = require('../config/database');

async function addEmploymentType() {
    try {
        const [columns] = await db.promise().query(
            `SELECT COUNT(*) AS columnExists
             FROM INFORMATION_SCHEMA.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE()
               AND TABLE_NAME = 'employees'
               AND COLUMN_NAME = 'employment_type'`
        );

        if (Number(columns[0].columnExists) === 0) {
            await db.promise().query(
                "ALTER TABLE employees ADD COLUMN employment_type ENUM('Permanent','Contract','Part-time') NULL AFTER contract_end_date"
            );
            console.log('Added employees.employment_type.');
        } else {
            console.log('employees.employment_type already exists.');
        }
    } catch (error) {
        console.error('Could not add employment type:', error.code || error.message);
        process.exitCode = 1;
    } finally {
        await db.promise().end();
    }
}

addEmploymentType();
