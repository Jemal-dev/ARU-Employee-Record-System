const db = require('../config/database');

async function addSettingsCapabilities() {
    try {
        const [columns] = await db.promise().query(
            `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users'
               AND COLUMN_NAME IN ('failed_login_count', 'locked_until')`
        );
        const existing = new Set(columns.map(column => column.COLUMN_NAME));
        if (!existing.has('failed_login_count')) await db.promise().query('ALTER TABLE users ADD COLUMN failed_login_count INT NOT NULL DEFAULT 0');
        if (!existing.has('locked_until')) await db.promise().query('ALTER TABLE users ADD COLUMN locked_until DATETIME NULL');
        await db.promise().query(`
            CREATE TABLE IF NOT EXISTS system_settings (
                setting_key VARCHAR(80) PRIMARY KEY,
                setting_value VARCHAR(255) NOT NULL,
                updated_by INT NULL,
                updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                CONSTRAINT fk_system_settings_user FOREIGN KEY (updated_by)
                    REFERENCES users(user_id) ON DELETE SET NULL
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        `);
        const defaults = [
            ['session_timeout_minutes', '30'], ['password_min_length', '8'],
            ['password_require_uppercase', '1'], ['password_require_number', '1'],
            ['max_login_attempts', '5'], ['lockout_minutes', '15']
        ];
        for (const [key, value] of defaults) {
            await db.promise().execute('INSERT IGNORE INTO system_settings (setting_key, setting_value) VALUES (?, ?)', [key, value]);
        }
        console.log('Settings and sign-in protection are ready.');
    } catch (error) {
        console.error('Could not initialize settings:', error.code || error.message);
        process.exitCode = 1;
    } finally {
        await db.promise().end();
    }
}

addSettingsCapabilities();
