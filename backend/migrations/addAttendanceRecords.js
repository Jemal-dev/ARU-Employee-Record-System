const db = require('../config/database');

async function addAttendanceRecords() {
    try {
        await db.promise().query(`
            CREATE TABLE IF NOT EXISTS attendance_records (
                attendance_id INT AUTO_INCREMENT PRIMARY KEY,
                employee_id INT NOT NULL,
                attendance_date DATE NOT NULL,
                check_in TIME NULL,
                check_out TIME NULL,
                status ENUM('Present', 'Late', 'Absent', 'On Leave') NOT NULL,
                notes VARCHAR(500) NULL,
                recorded_by INT NULL,
                created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                UNIQUE KEY uq_attendance_employee_date (employee_id, attendance_date),
                INDEX idx_attendance_date_status (attendance_date, status),
                CONSTRAINT fk_attendance_employee FOREIGN KEY (employee_id)
                    REFERENCES employees(employee_id) ON DELETE CASCADE,
                CONSTRAINT fk_attendance_recorder FOREIGN KEY (recorded_by)
                    REFERENCES users(user_id) ON DELETE SET NULL
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        `);
        console.log('Attendance record table is ready.');
    } catch (error) {
        console.error('Could not create attendance record table:', error.code || error.message);
        process.exitCode = 1;
    } finally {
        await db.promise().end();
    }
}

addAttendanceRecords();
