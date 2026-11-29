const db = require('../config/database');

async function addDepartmentHead() {
    try {
        const [columns] = await db.promise().query(
            `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'departments'
               AND COLUMN_NAME = 'head_name'`
        );
        if (!columns.length) {
            await db.promise().query('ALTER TABLE departments ADD COLUMN head_name VARCHAR(150) NULL AFTER department_name');
            console.log('Added departments.head_name.');
        }
    } catch (error) {
        console.error('Could not add department head field:', error.code || error.message);
        process.exitCode = 1;
    } finally {
        await db.promise().end();
    }
}

addDepartmentHead();
