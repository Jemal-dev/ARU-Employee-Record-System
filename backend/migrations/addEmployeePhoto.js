const db = require('../config/database');

async function addEmployeePhoto() {
    try {
        const [columns] = await db.promise().query(
            `SELECT COLUMN_NAME
             FROM INFORMATION_SCHEMA.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE()
               AND TABLE_NAME = 'employees'
               AND COLUMN_NAME IN ('photo_data', 'photo_mime')`
        );
        const existing = new Set(columns.map(column => column.COLUMN_NAME));
        if (!existing.has('photo_data')) {
            await db.promise().query('ALTER TABLE employees ADD COLUMN photo_data LONGBLOB NULL');
            console.log('Added employees.photo_data.');
        }
        if (!existing.has('photo_mime')) {
            await db.promise().query('ALTER TABLE employees ADD COLUMN photo_mime VARCHAR(20) NULL');
            console.log('Added employees.photo_mime.');
        }
    } catch (error) {
        console.error('Could not add employee photo fields:', error.code || error.message);
        process.exitCode = 1;
    } finally {
        await db.promise().end();
    }
}

addEmployeePhoto();
