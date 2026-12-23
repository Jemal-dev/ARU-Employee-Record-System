const express = require('express');
const db = require('../../config/database');
const { requireRole } = require('../../middleware/authMiddleware');
const { maxDocumentBytes, maxCombinedEmployeeFilesBytes } = require('../../config/uploadLimits');
const { validateUniversityEmail, validateRequiredUniversityEmail } = require('../../services/universityEmail');

const router = express.Router();

async function employeeEmailSelects(connection) {
    const [rows] = await connection.execute(
        `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'employees'
           AND COLUMN_NAME IN ('contact_email', 'university_email', 'email')`
    );
    const columns = new Set(rows.map(row => row.COLUMN_NAME));
    return {
        contactEmail: columns.has('contact_email') ? 'e.contact_email' : 'NULL',
        universityEmail: columns.has('university_email') ? 'e.university_email' : 'NULL',
        legacyEmail: columns.has('email') ? 'e.email' : 'NULL'
    };
}

function isValidOptionalEmail(value, { university = false } = {}) {
    if (value === undefined || value === null || (typeof value === 'string' && !value.trim())) return true;
    if (typeof value !== 'string' || value.trim().length > 150 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())) return false;
    return !university || value.trim().toLowerCase().endsWith('@arsiun.edu.et');
}

async function findEmployeeDuplicate(connection, employeeCode, contactEmail, universityEmail, excludeEmployeeId = null) {
    const suffix = excludeEmployeeId ? ' AND employee_id <> ?' : '';
    const withExcludedId = value => excludeEmployeeId ? [value, excludeEmployeeId] : [value];
    const [staffIdRows] = await connection.execute(
        `SELECT employee_id FROM employees WHERE employee_code = ?${suffix} LIMIT 1`,
        withExcludedId(String(employeeCode || '').trim())
    );
    if (staffIdRows.length) return `An employee with Staff ID "${String(employeeCode).trim()}" already exists.`;
    for (const [field, value, label] of [
        ['contact_email', contactEmail, 'personal contact email'],
        ['university_email', universityEmail, 'university email']
    ]) {
        const normalized = typeof value === 'string' ? value.trim() : '';
        if (!normalized) continue;
        const [rows] = await connection.execute(
            `SELECT employee_id FROM employees WHERE LOWER(${field}) = LOWER(?)${suffix} LIMIT 1`,
            withExcludedId(normalized)
        );
        if (rows.length) return `An employee with this ${label} already exists.`;
    }
    return null;
}

function decodeEmployeePhoto(dataUrl) {
    if (!dataUrl) return { photo: null, error: null };
    if (typeof dataUrl !== 'string') return { photo: null, error: 'Choose a JPG or PNG image.' };
    const match = dataUrl.match(/^data:(image\/(?:jpeg|png));base64,([A-Za-z0-9+/]+={0,2})$/);
    if (!match) return { photo: null, error: 'Choose a JPG or PNG image.' };
    const data = Buffer.from(match[2], 'base64');
    if (!data.length || data.length > 2 * 1024 * 1024) {
        return { photo: null, error: 'The photo must be 2 MB or smaller.' };
    }
    const isJpeg = match[1] === 'image/jpeg' && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
    const isPng = match[1] === 'image/png' && data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    if (!isJpeg && !isPng) return { photo: null, error: 'The selected file is not a valid JPG or PNG image.' };
    return { photo: { data, mime: match[1] }, error: null };
}

function decodeEmployeeDocument(dataUrl) {
    if (!dataUrl) return { document: null, error: null };
    if (typeof dataUrl !== 'string') return { document: null, error: 'Choose a PDF, JPG, or PNG document.' };
    const match = dataUrl.match(/^data:(application\/pdf|image\/(?:jpeg|png));base64,([A-Za-z0-9+/]+={0,2})$/);
    if (!match) return { document: null, error: 'Choose a PDF, JPG, or PNG document.' };
    const data = Buffer.from(match[2], 'base64');
    if (!data.length || data.length > maxDocumentBytes) {
        return { document: null, error: `The document must be ${maxDocumentBytes / 1024 / 1024} MB or smaller.` };
    }
    const mime = match[1];
    const isJpeg = mime === 'image/jpeg' && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
    const isPng = mime === 'image/png' && data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    const isPdf = mime === 'application/pdf' && data.subarray(0, 5).toString() === '%PDF-';
    if (!isJpeg && !isPng && !isPdf) return { document: null, error: 'The selected file is not a valid PDF, JPG, or PNG.' };
    return { document: { data, mime }, error: null };
}

router.get('/options', requireRole('admin'), async (req, res) => {
    try {
        const [departments] = await db.promise().query(
            'SELECT department_id, department_name FROM departments ORDER BY department_name'
        );
        return res.json({ status: 'success', departments, maxDocumentBytes, maxCombinedEmployeeFilesBytes });
    } catch (error) {
        console.error('Employee form options error:', error.code || error.message);
        return res.status(500).json({ status: 'error', message: 'Unable to load departments.' });
    }
});

router.get('/', requireRole('admin'), async (req, res) => {
    try {
        const emailSelects = await employeeEmailSelects(db.promise());
        const [employees] = await db.promise().query(
            `SELECT e.employee_id, e.employee_code, e.first_name, e.last_name,
                    ${emailSelects.contactEmail} AS contact_email,
                    ${emailSelects.universityEmail} AS university_email,
                    ${emailSelects.legacyEmail} AS legacy_email,
                    e.phone, e.employment_status, e.employment_type,
                    (e.photo_data IS NOT NULL) AS has_photo,
                    d.department_name,
                    DATE_FORMAT(e.contract_end_date, '%Y-%m-%d') AS contract_end_date,
                    CASE WHEN e.contract_end_date >= CURDATE()
                              AND e.contract_end_date <= DATE_ADD(CURDATE(), INTERVAL 60 DAY)
                         THEN DATEDIFF(e.contract_end_date, CURDATE()) ELSE NULL END AS contract_days_remaining,
                    p.position_title
             FROM employees e
             JOIN departments d ON d.department_id = e.department_id
             JOIN positions p ON p.position_id = e.position_id
             ORDER BY e.last_name, e.first_name`
        );
        return res.json({ status: 'success', employees });
    } catch (error) {
        console.error('Employee list error:', error.code || error.message);
        return res.status(500).json({ status: 'error', message: 'Unable to load employees.' });
    }
});

router.get('/:employeeId', requireRole('admin'), async (req, res) => {
    const employeeId = Number(req.params.employeeId);
    if (!Number.isInteger(employeeId) || employeeId < 1) {
        return res.status(400).json({ status: 'error', message: 'Invalid employee ID.' });
    }
    try {
        const emailSelects = await employeeEmailSelects(db.promise());
        const [rows] = await db.promise().execute(
            `SELECT e.employee_id, e.employee_code, e.first_name, e.last_name,
                    e.gender, DATE_FORMAT(e.date_of_birth, '%Y-%m-%d') AS date_of_birth,
                    e.phone, ${emailSelects.contactEmail} AS contact_email,
                    ${emailSelects.universityEmail} AS university_email,
                    ${emailSelects.legacyEmail} AS legacy_email,
                    e.address, DATE_FORMAT(e.hire_date, '%Y-%m-%d') AS hire_date,
                    DATE_FORMAT(e.contract_end_date, '%Y-%m-%d') AS contract_end_date,
                    e.employment_status, e.employment_type, e.department_id,
                    (e.photo_data IS NOT NULL) AS has_photo,
                    e.education_level, e.field_of_study, e.institution, e.graduation_year,
                    (e.document_data IS NOT NULL) AS has_document, e.document_name,
                    d.department_name, p.position_title
             FROM employees e
             JOIN departments d ON d.department_id = e.department_id
             JOIN positions p ON p.position_id = e.position_id
             WHERE e.employee_id = ?`,
            [employeeId]
        );
        if (!rows.length) return res.status(404).json({ status: 'error', message: 'Employee not found.' });
        return res.json({ status: 'success', employee: rows[0] });
    } catch (error) {
        console.error('Employee detail error:', error.code || error.message);
        return res.status(500).json({ status: 'error', message: 'Unable to load employee details.' });
    }
});

router.delete('/:employeeId', requireRole('admin'), async (req, res) => {
    const employeeId = Number(req.params.employeeId);
    if (!Number.isInteger(employeeId) || employeeId < 1) {
        return res.status(400).json({ status: 'error', message: 'Invalid employee ID.' });
    }
    try {
        const [result] = await db.promise().execute(
            'DELETE FROM employees WHERE employee_id = ?',
            [employeeId]
        );
        if (!result.affectedRows) {
            return res.status(404).json({ status: 'error', message: 'Employee not found.' });
        }
        return res.json({ status: 'success', message: 'Employee record deleted.' });
    } catch (error) {
        console.error('Delete employee error:', error.code || error.message);
        return res.status(500).json({ status: 'error', message: 'Unable to delete the employee record.' });
    }
});

router.get('/:employeeId/photo', requireRole('admin'), async (req, res) => {
    const employeeId = Number(req.params.employeeId);
    if (!Number.isInteger(employeeId) || employeeId < 1) return res.sendStatus(400);
    try {
        const [rows] = await db.promise().execute(
            'SELECT photo_data, photo_mime FROM employees WHERE employee_id = ?',
            [employeeId]
        );
        if (!rows.length || !rows[0].photo_data) return res.sendStatus(404);
        res.set('Content-Type', rows[0].photo_mime || 'image/jpeg');
        res.set('Cache-Control', 'private, no-store');
        res.set('X-Content-Type-Options', 'nosniff');
        return res.send(rows[0].photo_data);
    } catch (error) {
        console.error('Employee photo error:', error.code || error.message);
        return res.sendStatus(500);
    }
});

router.get('/:employeeId/document', requireRole('admin'), async (req, res) => {
    const employeeId = Number(req.params.employeeId);
    if (!Number.isInteger(employeeId) || employeeId < 1) return res.sendStatus(400);
    try {
        const [rows] = await db.promise().execute(
            'SELECT document_data, document_mime, document_name FROM employees WHERE employee_id = ?',
            [employeeId]
        );
        if (!rows.length || !rows[0].document_data) return res.sendStatus(404);
        res.set('Content-Type', rows[0].document_mime || 'application/pdf');
        res.set('Content-Disposition', `attachment; filename="${String(rows[0].document_name || 'employee-document').replace(/["\r\n]/g, '')}"`);
        res.set('Cache-Control', 'private, no-store');
        res.set('X-Content-Type-Options', 'nosniff');
        return res.send(rows[0].document_data);
    } catch (error) {
        console.error('Employee document error:', error.code || error.message);
        return res.sendStatus(500);
    }
});

router.post('/', requireRole('admin'), async (req, res) => {
    const {
        employee_code, first_name, last_name, gender, date_of_birth,
        phone, contact_email, university_email, address, hire_date, contract_end_date, employment_type, employment_status,
        department_id, position_title, photo_data, education_level,
        field_of_study, institution, graduation_year, document_data, document_name
    } = req.body;

    const required = [employee_code, first_name, last_name, hire_date, department_id, position_title, employment_type];
    if (required.some(value => typeof value !== 'string' || !value.trim())) {
        return res.status(400).json({ status: 'error', message: 'Complete all required fields.' });
    }
    if (!isValidOptionalEmail(contact_email)) {
        return res.status(400).json({ status: 'error', message: 'Enter a valid personal email address, such as example123@gmail.com.' });
    }
    const universityEmailValidation = await validateRequiredUniversityEmail(university_email);
    if (!universityEmailValidation.valid) return res.status(universityEmailValidation.status).json({ status: 'error', code: universityEmailValidation.code, message: universityEmailValidation.message });
    const { photo, error: photoError } = decodeEmployeePhoto(photo_data);
    if (photoError) return res.status(400).json({ status: 'error', message: photoError });
    const { document, error: documentError } = decodeEmployeeDocument(document_data);
    if (documentError) return res.status(400).json({ status: 'error', message: documentError });
    if ((photo?.data.length || 0) + (document?.data.length || 0) > maxCombinedEmployeeFilesBytes) {
        return res.status(400).json({ status: 'error', message: 'The combined photo and document size is too large for one request.' });
    }

    const connection = await db.promise().getConnection();
    try {
        await connection.beginTransaction();

        const duplicateMessage = await findEmployeeDuplicate(connection, employee_code, contact_email, university_email);
        if (duplicateMessage) {
            await connection.rollback();
            return res.status(409).json({ status: 'error', message: `${duplicateMessage} This employee was not added.` });
        }

        const [departments] = await connection.execute(
            'SELECT department_id FROM departments WHERE department_id = ?',
            [Number(department_id)]
        );
        const departmentId = departments[0]?.department_id;
        if (!departmentId) {
            await connection.rollback();
            return res.status(400).json({ status: 'error', message: 'Choose a valid department.' });
        }

        const [positions] = await connection.execute(
            'SELECT position_id FROM positions WHERE position_title = ?',
            [position_title.trim()]
        );
        let positionId = positions[0]?.position_id;
        if (!positionId) {
            const [created] = await connection.execute(
                'INSERT INTO positions (position_title) VALUES (?)',
                [position_title.trim()]
            );
            positionId = created.insertId;
        }

        const [createdEmployee] = await connection.execute(
            `INSERT INTO employees
                (employee_code, first_name, last_name, gender, date_of_birth, phone, contact_email, university_email, address,
                 hire_date, contract_end_date, employment_type, employment_status, department_id, position_id,
                 photo_data, photo_mime, education_level, field_of_study, institution, graduation_year,
                 document_data, document_mime, document_name)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                employee_code.trim(), first_name.trim(), last_name.trim(), gender || null,
                date_of_birth || null, phone?.trim() || null, contact_email?.trim() || null, university_email?.trim().toLowerCase() || null,
                address?.trim() || null, hire_date, contract_end_date || null, employment_type,
                employment_status || 'Active', departmentId, positionId,
                photo?.data || null, photo?.mime || null,
                education_level?.trim() || null, field_of_study?.trim() || null,
                institution?.trim() || null, graduation_year || null,
                document?.data || null, document?.mime || null,
                document ? String(document_name || 'employee-document').slice(0, 255) : null
            ]
        );

        await connection.commit();
        return res.status(201).json({
            status: 'success',
            message: 'Employee added successfully.',
            employeeId: createdEmployee.insertId
        });
    } catch (error) {
        await connection.rollback();
        console.error('Add employee error:', error.code || error.message);
        if (error.code === 'ER_DUP_ENTRY') {
            const duplicateMessage = await findEmployeeDuplicate(connection, employee_code, contact_email, university_email).catch(() => null);
            return res.status(409).json({ status: 'error', message: `${duplicateMessage || 'An employee with this Staff ID or email already exists.'} This employee was not added.` });
        }
        return res.status(500).json({
            status: 'error',
            message: 'Unable to save the employee. Please try again or contact an administrator.'
        });
    } finally {
        connection.release();
    }
});

router.put('/:employeeId', requireRole('admin'), async (req, res) => {
    const employeeId = Number(req.params.employeeId);
    if (!Number.isInteger(employeeId) || employeeId < 1) {
        return res.status(400).json({ status: 'error', message: 'Invalid employee ID.' });
    }
    const {
        employee_code, first_name, last_name, gender, date_of_birth,
        phone, contact_email, university_email, address, hire_date, contract_end_date, employment_type, employment_status,
        department_id, position_title, photo_data, education_level,
        field_of_study, institution, graduation_year, document_data, document_name
    } = req.body;
    const required = [employee_code, first_name, last_name, hire_date, department_id, position_title, employment_type];
    if (required.some(value => value === undefined || value === null || !String(value).trim())) {
        return res.status(400).json({ status: 'error', message: 'Complete all required fields.' });
    }
    if (!isValidOptionalEmail(contact_email)) {
        return res.status(400).json({ status: 'error', message: 'Enter a valid personal email address, such as example123@gmail.com.' });
    }
    const universityEmailValidation = await validateUniversityEmail(university_email, { optional: true });
    if (!universityEmailValidation.valid) return res.status(universityEmailValidation.status).json({ status: 'error', code: universityEmailValidation.code, message: universityEmailValidation.message });
    const { photo, error: photoError } = decodeEmployeePhoto(photo_data);
    if (photoError) return res.status(400).json({ status: 'error', message: photoError });
    const { document, error: documentError } = decodeEmployeeDocument(document_data);
    if (documentError) return res.status(400).json({ status: 'error', message: documentError });
    if ((photo?.data.length || 0) + (document?.data.length || 0) > maxCombinedEmployeeFilesBytes) {
        return res.status(400).json({ status: 'error', message: 'The combined photo and document size is too large for one request.' });
    }
    const connection = await db.promise().getConnection();
    try {
        await connection.beginTransaction();
        const [existing] = await connection.execute(
            `SELECT e.employee_id, u.email AS linked_email
             FROM employees e LEFT JOIN users u ON u.employee_id = e.employee_id
             WHERE e.employee_id = ?`, [employeeId]
        );
        if (!existing.length) {
            await connection.rollback();
            return res.status(404).json({ status: 'error', message: 'Employee not found.' });
        }
        if (existing[0].linked_email && String(existing[0].linked_email).toLowerCase() !== String(university_email || '').trim().toLowerCase()) {
            await connection.rollback();
            return res.status(409).json({ status: 'error', message: 'This employee has a linked account. The university email must match that account; update the account email through account management.' });
        }
        const duplicateMessage = await findEmployeeDuplicate(connection, employee_code, contact_email, university_email, employeeId);
        if (duplicateMessage) {
            await connection.rollback();
            return res.status(409).json({ status: 'error', message: duplicateMessage });
        }
        const [departments] = await connection.execute('SELECT department_id FROM departments WHERE department_id = ?', [Number(department_id)]);
        if (!departments.length) {
            await connection.rollback();
            return res.status(400).json({ status: 'error', message: 'Choose a valid department.' });
        }
        const [positions] = await connection.execute('SELECT position_id FROM positions WHERE position_title = ?', [position_title.trim()]);
        let positionId = positions[0]?.position_id;
        if (!positionId) {
            const [created] = await connection.execute('INSERT INTO positions (position_title) VALUES (?)', [position_title.trim()]);
            positionId = created.insertId;
        }
        await connection.execute(
            `UPDATE employees SET employee_code = ?, first_name = ?, last_name = ?, gender = ?,
             date_of_birth = ?, phone = ?, contact_email = ?, university_email = ?, address = ?, hire_date = ?, contract_end_date = ?,
             employment_type = ?, employment_status = ?, department_id = ?, position_id = ?,
             photo_data = COALESCE(?, photo_data), photo_mime = COALESCE(?, photo_mime),
             education_level = ?, field_of_study = ?, institution = ?, graduation_year = ?,
             document_data = COALESCE(?, document_data), document_mime = COALESCE(?, document_mime),
             document_name = COALESCE(?, document_name)
             WHERE employee_id = ?`,
            [employee_code.trim(), first_name.trim(), last_name.trim(), gender || null,
             date_of_birth || null, phone?.trim() || null, contact_email?.trim() || null, university_email?.trim().toLowerCase() || null,
             address?.trim() || null, hire_date, contract_end_date || null, employment_type, employment_status || 'Active',
             Number(department_id), positionId, photo?.data || null, photo?.mime || null,
             education_level?.trim() || null, field_of_study?.trim() || null,
             institution?.trim() || null, graduation_year || null,
             document?.data || null, document?.mime || null,
             document ? String(document_name || 'employee-document').slice(0, 255) : null,
             employeeId]
        );
        await connection.commit();
        return res.json({ status: 'success', message: 'Employee details updated.' });
    } catch (error) {
        await connection.rollback();
        console.error('Update employee error:', error.code || error.message);
        if (error.code === 'ER_DUP_ENTRY') {
            const duplicateMessage = await findEmployeeDuplicate(connection, employee_code, contact_email, university_email, employeeId).catch(() => null);
            return res.status(409).json({ status: 'error', message: duplicateMessage || 'An employee with this Staff ID or email already exists.' });
        }
        return res.status(500).json({ status: 'error', message: 'Unable to update employee details.' });
    } finally {
        connection.release();
    }
});

module.exports = router;
