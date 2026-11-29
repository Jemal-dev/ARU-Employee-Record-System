const db = require('../config/database');

async function addEmployeeDocumentsLibrary() {
    try {
        await db.promise().query(`
            CREATE TABLE IF NOT EXISTS employee_documents (
                document_id INT AUTO_INCREMENT PRIMARY KEY,
                employee_id INT NOT NULL,
                file_name VARCHAR(255) NOT NULL,
                document_type ENUM('Contract', 'Education', 'ID', 'Leave', 'Other') NOT NULL DEFAULT 'Other',
                mime_type VARCHAR(50) NOT NULL,
                file_data LONGBLOB NOT NULL,
                uploaded_by INT NULL,
                source_employee_id INT NULL UNIQUE,
                created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                INDEX idx_employee_documents_employee (employee_id),
                INDEX idx_employee_documents_type_date (document_type, created_at),
                CONSTRAINT fk_employee_documents_employee FOREIGN KEY (employee_id)
                    REFERENCES employees(employee_id) ON DELETE CASCADE,
                CONSTRAINT fk_employee_documents_uploader FOREIGN KEY (uploaded_by)
                    REFERENCES users(user_id) ON DELETE SET NULL
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        `);
        await db.promise().query(`
            INSERT INTO employee_documents
                (employee_id, file_name, document_type, mime_type, file_data, source_employee_id)
            SELECT e.employee_id,
                   COALESCE(NULLIF(e.document_name, ''), CONCAT(e.employee_code, '-document')),
                   CASE
                       WHEN LOWER(COALESCE(e.document_name, '')) LIKE '%contract%' THEN 'Contract'
                       WHEN LOWER(COALESCE(e.document_name, '')) LIKE '%degree%'
                         OR LOWER(COALESCE(e.document_name, '')) LIKE '%certificate%' THEN 'Education'
                       WHEN LOWER(COALESCE(e.document_name, '')) LIKE '%id%' THEN 'ID'
                       WHEN LOWER(COALESCE(e.document_name, '')) LIKE '%leave%' THEN 'Leave'
                       ELSE 'Other'
                   END,
                   COALESCE(e.document_mime, 'application/pdf'), e.document_data, e.employee_id
            FROM employees e
            WHERE e.document_data IS NOT NULL
              AND NOT EXISTS (
                  SELECT 1 FROM employee_documents d WHERE d.source_employee_id = e.employee_id
              )
        `);
        console.log('Employee document library is ready. Existing attachments were carried over.');
    } catch (error) {
        console.error('Could not create employee document library:', error.code || error.message);
        process.exitCode = 1;
    } finally {
        await db.promise().end();
    }
}

addEmployeeDocumentsLibrary();
