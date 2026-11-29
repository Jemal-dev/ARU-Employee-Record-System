const db = require('../config/database');

async function addPayrollRecords() {
    try {
        await db.promise().query(`
            CREATE TABLE IF NOT EXISTS payroll_records (
                payroll_id INT AUTO_INCREMENT PRIMARY KEY,
                employee_id INT NOT NULL,
                payroll_month CHAR(7) NOT NULL,
                gross_pay DECIMAL(12,2) NOT NULL,
                deductions DECIMAL(12,2) NOT NULL DEFAULT 0.00,
                net_pay DECIMAL(12,2) NOT NULL,
                status ENUM('Pending', 'Paid') NOT NULL DEFAULT 'Pending',
                recorded_by INT NULL,
                paid_at DATETIME NULL,
                created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                UNIQUE KEY uq_payroll_employee_month (employee_id, payroll_month),
                INDEX idx_payroll_month_status (payroll_month, status),
                CONSTRAINT fk_payroll_employee FOREIGN KEY (employee_id)
                    REFERENCES employees(employee_id) ON DELETE CASCADE,
                CONSTRAINT fk_payroll_recorder FOREIGN KEY (recorded_by)
                    REFERENCES users(user_id) ON DELETE SET NULL
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        `);
        console.log('Payroll records table is ready.');
    } catch (error) {
        console.error('Could not create payroll records table:', error.code || error.message);
        process.exitCode = 1;
    } finally {
        await db.promise().end();
    }
}

addPayrollRecords();
