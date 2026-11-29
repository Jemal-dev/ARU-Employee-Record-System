const db = require('../config/database');

async function addContractEndDate() {
    try {
        const [columns] = await db.promise().query(
            `SELECT COUNT(*) AS columnExists
             FROM INFORMATION_SCHEMA.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE()
               AND TABLE_NAME = 'employees'
               AND COLUMN_NAME = 'contract_end_date'`
        );

        if (Number(columns[0].columnExists) === 0) {
            await db.promise().query(
                'ALTER TABLE employees ADD COLUMN contract_end_date DATE NULL AFTER hire_date'
            );
            console.log('Added employees.contract_end_date.');
        } else {
            console.log('employees.contract_end_date already exists.');
        }
    } catch (error) {
        console.error('Could not add contract end date:', error.code || error.message);
        process.exitCode = 1;
    } finally {
        await db.promise().end();
    }
}

addContractEndDate();
