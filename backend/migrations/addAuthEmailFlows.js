const db = require('../config/database');

async function addAuthEmailFlows() {
    try {
        const [columns] = await db.promise().query(
            `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users'
               AND COLUMN_NAME = 'email_verified'`
        );
        if (!columns.length) {
            await db.promise().query(
                'ALTER TABLE users ADD COLUMN email_verified TINYINT(1) NOT NULL DEFAULT 1 AFTER email'
            );
        }
        await db.promise().query(`
            CREATE TABLE IF NOT EXISTS auth_email_tokens (
                token_hash CHAR(64) PRIMARY KEY,
                user_id INT NOT NULL,
                purpose ENUM('verify_email', 'reset_password') NOT NULL,
                expires_at DATETIME NOT NULL,
                created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                INDEX idx_auth_email_tokens_user_purpose (user_id, purpose),
                INDEX idx_auth_email_tokens_expiry (expires_at),
                CONSTRAINT fk_auth_email_tokens_user FOREIGN KEY (user_id)
                    REFERENCES users(user_id) ON DELETE CASCADE
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        `);
        console.log('Email verification and password recovery tables are ready.');
    } catch (error) {
        console.error('Could not initialize email verification and recovery:', error.code || error.message);
        process.exitCode = 1;
    } finally {
        await db.promise().end();
    }
}

addAuthEmailFlows();
