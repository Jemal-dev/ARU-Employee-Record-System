const db = require('../config/database');

async function addAuditLogs() {
    try {
        await db.promise().query(`
            CREATE TABLE IF NOT EXISTS audit_logs (
                audit_id BIGINT AUTO_INCREMENT PRIMARY KEY,
                user_id INT NULL,
                username VARCHAR(50) NOT NULL,
                role VARCHAR(20) NULL,
                method VARCHAR(10) NOT NULL,
                endpoint VARCHAR(255) NOT NULL,
                status_code SMALLINT NOT NULL,
                ip_address VARCHAR(45) NULL,
                created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                INDEX idx_audit_created (created_at),
                INDEX idx_audit_user_created (user_id, created_at),
                CONSTRAINT fk_audit_user FOREIGN KEY (user_id)
                    REFERENCES users(user_id) ON DELETE SET NULL
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        `);
        console.log('Audit log table is ready.');
    } catch (error) {
        console.error('Could not create audit log table:', error.code || error.message);
        process.exitCode = 1;
    } finally {
        await db.promise().end();
    }
}

addAuditLogs();
