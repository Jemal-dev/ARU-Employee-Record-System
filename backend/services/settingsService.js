const db = require('../config/database');

const defaults = {
    session_timeout_minutes: 30,
    password_min_length: 8,
    password_require_uppercase: 1,
    password_require_number: 1,
    max_login_attempts: 5,
    lockout_minutes: 15
};
let current = { ...defaults };

async function loadSettings() {
    const [rows] = await db.promise().query('SELECT setting_key, setting_value FROM system_settings');
    const loaded = { ...defaults };
    for (const row of rows) if (Object.hasOwn(defaults, row.setting_key)) loaded[row.setting_key] = Number(row.setting_value);
    current = loaded;
    return { ...current };
}

function getSettings() { return { ...current }; }

async function updateSettings(values, userId) {
    const connection = await db.promise().getConnection();
    try {
        await connection.beginTransaction();
        for (const [key, value] of Object.entries(values)) {
            await connection.execute(
                `INSERT INTO system_settings (setting_key, setting_value, updated_by)
                 VALUES (?, ?, ?)
                 ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value), updated_by = VALUES(updated_by)`,
                [key, String(value), userId || null]
            );
        }
        await connection.commit();
        Object.assign(current, values);
        return { ...current };
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
}

function validatePassword(password, settings = current) {
    if (typeof password !== 'string' || password.length < Number(settings.password_min_length)) {
        return `Password must contain at least ${settings.password_min_length} characters.`;
    }
    if (Number(settings.password_require_uppercase) && (!/[A-Z]/.test(password) || !/[a-z]/.test(password))) {
        return 'Password must include uppercase and lowercase letters.';
    }
    if (Number(settings.password_require_number) && !/\d/.test(password)) {
        return 'Password must include at least one number.';
    }
    return null;
}

module.exports = { defaults, getSettings, loadSettings, updateSettings, validatePassword };
