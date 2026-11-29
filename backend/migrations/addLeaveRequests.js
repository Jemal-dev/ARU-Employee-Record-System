const db = require('../config/database');

async function addLeaveRequests() {
    try {
        await db.promise().query(`
            CREATE TABLE IF NOT EXISTS leave_requests (
                leave_request_id INT AUTO_INCREMENT PRIMARY KEY,
                employee_id INT NOT NULL,
                leave_type ENUM('Annual leave', 'Sick leave', 'Maternity leave', 'Study leave', 'Casual leave') NOT NULL,
                start_date DATE NOT NULL,
                end_date DATE NOT NULL,
                days INT NOT NULL,
                reason TEXT NULL,
                status ENUM('Pending', 'Approved', 'Declined') NOT NULL DEFAULT 'Pending',
                reviewed_by INT NULL,
                reviewed_at DATETIME NULL,
                review_note VARCHAR(500) NULL,
                created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                CONSTRAINT fk_leave_employee FOREIGN KEY (employee_id)
                    REFERENCES employees(employee_id) ON DELETE CASCADE,
                CONSTRAINT fk_leave_reviewer FOREIGN KEY (reviewed_by)
                    REFERENCES users(user_id) ON DELETE SET NULL,
                INDEX idx_leave_status_dates (status, start_date, end_date),
                INDEX idx_leave_employee (employee_id)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        `);
        console.log('Leave request table is ready.');
    } catch (error) {
        console.error('Could not create leave request table:', error.code || error.message);
        process.exitCode = 1;
    } finally {
        await db.promise().end();
    }
}

addLeaveRequests();
