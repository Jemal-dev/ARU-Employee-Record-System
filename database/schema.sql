-- Organizational unit IDs are project-owned internal IDs, not official
-- university identifiers. Stable mapping and seed names are in
-- organizational-seed.json and represented in organizational-seed.sql for
-- fresh installations. The migration loads the JSON mapping for existing DBs.
CREATE TABLE
    organizational_units (
        unit_id INT NOT NULL,
        unit_name VARCHAR(150) NOT NULL,
        unit_type VARCHAR(30) NOT NULL,
        parent_unit_id INT NULL,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (unit_id),
        INDEX idx_organizational_units_parent (parent_unit_id),
        CONSTRAINT fk_organizational_units_parent
            FOREIGN KEY (parent_unit_id) REFERENCES organizational_units (unit_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 1. Departments Table
CREATE TABLE
    departments (
        department_id INT AUTO_INCREMENT PRIMARY KEY,
        department_name VARCHAR(100) NOT NULL UNIQUE,
        head_name VARCHAR(150) NULL,
        description VARCHAR(255),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        unit_id INT NOT NULL,
        subunit_type VARCHAR(30) NOT NULL DEFAULT 'Department',
        INDEX idx_departments_unit (unit_id),
        CONSTRAINT fk_departments_unit
            FOREIGN KEY (unit_id) REFERENCES organizational_units (unit_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Programs are distinct from departments and job positions. The seed row's
-- program_type remains NULL until the category is officially confirmed.
CREATE TABLE
    programs (
        program_id INT AUTO_INCREMENT PRIMARY KEY,
        program_name VARCHAR(150) NOT NULL,
        program_type VARCHAR(30) NULL,
        unit_id INT NOT NULL,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE KEY uq_programs_unit_name (unit_id, program_name),
        INDEX idx_programs_unit (unit_id),
        CONSTRAINT fk_programs_unit
            FOREIGN KEY (unit_id) REFERENCES organizational_units (unit_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2. Positions Table
CREATE TABLE
    positions (
        position_id INT AUTO_INCREMENT PRIMARY KEY,
        position_title VARCHAR(100) NOT NULL UNIQUE,
        description VARCHAR(255),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );

-- 3. Employees Table
CREATE TABLE
    employees (
        employee_id INT AUTO_INCREMENT PRIMARY KEY,
        employee_code VARCHAR(30) NOT NULL UNIQUE,
        first_name VARCHAR(50) NOT NULL,
        last_name VARCHAR(50) NOT NULL,
        gender VARCHAR(20),
        date_of_birth DATE,
        phone VARCHAR(30),
        contact_email VARCHAR(150) UNIQUE,
        university_email VARCHAR(150) UNIQUE,
        address VARCHAR(255),
        hire_date DATE NOT NULL,
        contract_end_date DATE NULL,
        employment_type ENUM ('Permanent', 'Contract', 'Part-time') NULL,
        photo_data LONGBLOB NULL,
        photo_mime VARCHAR(20),
        education_level VARCHAR(100),
        field_of_study VARCHAR(150),
        institution VARCHAR(150),
        graduation_year YEAR NULL,
        document_data LONGBLOB NULL,
        document_mime VARCHAR(50),
        document_name VARCHAR(255),
        employment_status ENUM ('Active', 'Inactive', 'On Leave') DEFAULT 'Active',
        department_id INT NOT NULL,
        position_id INT NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        FOREIGN KEY (department_id) REFERENCES departments (department_id),
        FOREIGN KEY (position_id) REFERENCES positions (position_id)
    );

-- 4. Users Table
CREATE TABLE
    users (
        user_id INT AUTO_INCREMENT PRIMARY KEY,
        username VARCHAR(50) NOT NULL UNIQUE,
        email VARCHAR(150) NOT NULL UNIQUE,
        email_verified TINYINT(1) NOT NULL DEFAULT 1,
        password_hash VARCHAR(255) NOT NULL,
        role ENUM ('admin', 'staff') DEFAULT 'staff',
        employee_id INT UNIQUE,
        account_status ENUM ('active', 'inactive') DEFAULT 'active',
        failed_login_count INT NOT NULL DEFAULT 0,
        locked_until DATETIME,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (employee_id) REFERENCES employees (employee_id) ON DELETE SET NULL
    );

-- One-time email verification and password recovery tokens
CREATE TABLE
    auth_email_tokens (
        token_hash CHAR(64) PRIMARY KEY,
        user_id INT NOT NULL,
        purpose ENUM ('verify_email', 'reset_password') NOT NULL,
        expires_at DATETIME NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_auth_email_tokens_user_purpose (user_id, purpose),
        INDEX idx_auth_email_tokens_expiry (expires_at),
        FOREIGN KEY (user_id) REFERENCES users (user_id) ON DELETE CASCADE
    );

-- 5. System Settings Table
CREATE TABLE
    system_settings (
        setting_key VARCHAR(80) PRIMARY KEY,
        setting_value VARCHAR(255) NOT NULL,
        updated_by INT,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        FOREIGN KEY (updated_by) REFERENCES users (user_id) ON DELETE SET NULL
    );

-- 6. Leave Requests Table
CREATE TABLE
    leave_requests (
        leave_request_id INT AUTO_INCREMENT PRIMARY KEY,
        employee_id INT NOT NULL,
        leave_type ENUM ('Annual leave', 'Sick leave', 'Maternity leave', 'Study leave', 'Casual leave') NOT NULL,
        start_date DATE NOT NULL,
        end_date DATE NOT NULL,
        days INT NOT NULL,
        reason TEXT,
        status ENUM ('Pending', 'Approved', 'Declined') NOT NULL DEFAULT 'Pending',
        reviewed_by INT,
        reviewed_at DATETIME,
        review_note VARCHAR(500),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (employee_id) REFERENCES employees (employee_id) ON DELETE CASCADE,
        FOREIGN KEY (reviewed_by) REFERENCES users (user_id) ON DELETE SET NULL
    );

-- 7. Attendance Records Table
CREATE TABLE
    attendance_records (
        attendance_id INT AUTO_INCREMENT PRIMARY KEY,
        employee_id INT NOT NULL,
        attendance_date DATE NOT NULL,
        check_in TIME,
        check_out TIME,
        status ENUM ('Present', 'Late', 'Absent', 'On Leave') NOT NULL,
        notes VARCHAR(500),
        recorded_by INT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        UNIQUE KEY uq_attendance_employee_date (employee_id, attendance_date),
        INDEX idx_attendance_date_status (attendance_date, status),
        FOREIGN KEY (employee_id) REFERENCES employees (employee_id) ON DELETE CASCADE,
        FOREIGN KEY (recorded_by) REFERENCES users (user_id) ON DELETE SET NULL
    );


-- 8. Payroll Records Table
CREATE TABLE
    payroll_records (
        payroll_id INT AUTO_INCREMENT PRIMARY KEY,
        employee_id INT NOT NULL,
        payroll_month CHAR(7) NOT NULL,
        gross_pay DECIMAL(12, 2) NOT NULL,
        deductions DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
        net_pay DECIMAL(12, 2) NOT NULL,
        status ENUM ('Pending', 'Paid') NOT NULL DEFAULT 'Pending',
        recorded_by INT,
        paid_at DATETIME,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        UNIQUE KEY uq_payroll_employee_month (employee_id, payroll_month),
        INDEX idx_payroll_month_status (payroll_month, status),
        FOREIGN KEY (employee_id) REFERENCES employees (employee_id) ON DELETE CASCADE,
        FOREIGN KEY (recorded_by) REFERENCES users (user_id) ON DELETE SET NULL
    );

-- 9. Employee Documents Table
CREATE TABLE
    employee_documents (
        document_id INT AUTO_INCREMENT PRIMARY KEY,
        employee_id INT NOT NULL,
        file_name VARCHAR(255) NOT NULL,
        document_type ENUM ('Contract', 'Education', 'ID', 'Leave', 'Other') NOT NULL DEFAULT 'Other',
        mime_type VARCHAR(50) NOT NULL,
        file_data LONGBLOB NOT NULL,
        uploaded_by INT,
        source_employee_id INT UNIQUE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_employee_documents_employee (employee_id),
        INDEX idx_employee_documents_type_date (document_type, created_at),
        FOREIGN KEY (employee_id) REFERENCES employees (employee_id) ON DELETE CASCADE,
        FOREIGN KEY (uploaded_by) REFERENCES users (user_id) ON DELETE SET NULL
    );

-- 10. Audit Logs Table
CREATE TABLE
    audit_logs (
        audit_id BIGINT AUTO_INCREMENT PRIMARY KEY,
        user_id INT,
        username VARCHAR(50) NOT NULL,
        role VARCHAR(20),
        method VARCHAR(10) NOT NULL,
        endpoint VARCHAR(255) NOT NULL,
        status_code SMALLINT NOT NULL,
        ip_address VARCHAR(45),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_audit_created (created_at),
        INDEX idx_audit_user_created (user_id, created_at),
        FOREIGN KEY (user_id) REFERENCES users (user_id) ON DELETE SET NULL
    );

-- Persistent express-mysql-session store. Runtime auto-creation is disabled;
-- provision this table through schema installation before starting the app.
CREATE TABLE IF NOT EXISTS sessions (
    session_id VARCHAR(128) COLLATE utf8mb4_bin NOT NULL,
    expires INT UNSIGNED NOT NULL,
    data MEDIUMTEXT COLLATE utf8mb4_bin,
    PRIMARY KEY (session_id),
    INDEX idx_sessions_expires (expires)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
