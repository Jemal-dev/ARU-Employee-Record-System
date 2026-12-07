const express = require('express');
const db = require('../config/database');
const { requireRole } = require('../middleware/authMiddleware');

const router = express.Router();
router.use(requireRole('staff'));
const leaveTypes = ['Annual leave', 'Sick leave', 'Maternity leave', 'Study leave', 'Casual leave'];
const isDate = value => {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
};

async function employeeEmailSelects(connection) {
    const [rows] = await connection.execute(
        `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'employees'
           AND COLUMN_NAME IN ('contact_email', 'university_email', 'email')`
    );
    const columns = new Set(rows.map(row => row.COLUMN_NAME));
    return {
        contactEmail: columns.has('contact_email') ? 'e.contact_email' : (columns.has('email') ? 'e.email' : 'NULL'),
        universityEmail: columns.has('university_email') ? 'e.university_email' : 'NULL',
        linkEmail: columns.has('university_email') ? 'e.university_email' : (columns.has('email') ? 'e.email' : null)
    };
}

function linkedEmployeeId(req, res) {
    const employeeId = Number(req.session.user.employeeId);
    if (!Number.isInteger(employeeId) || employeeId < 1) {
        res.status(409).json({ status: 'error', message: 'Your account is not linked to an employee record. Contact Human Resources.' });
        return null;
    }
    return employeeId;
}

router.post('/link-employee', async (req, res) => {
    const employeeCode = typeof req.body.employee_code === 'string' ? req.body.employee_code.trim() : '';
    if (!employeeCode || employeeCode.length > 30) return res.status(400).json({ status: 'error', message: 'Enter your Staff ID.' });
    try {
        const [users] = await db.promise().execute('SELECT employee_id, email, email_verified, account_status FROM users WHERE user_id = ? AND role = \'staff\' LIMIT 1', [req.session.user.userId]);
        if (!users.length) return res.status(404).json({ status: 'error', message: 'Staff account not found.' });
        if (users[0].account_status !== 'active') return res.status(403).json({ status: 'error', message: 'Your account is not active.' });
        if (!Number(users[0].email_verified)) return res.status(403).json({ status: 'error', message: 'Verify your university email before linking an employee record.' });
        if (users[0].employee_id) return res.status(409).json({ status: 'error', message: 'Your account is already linked to an employee record.' });
        const emailSelects = await employeeEmailSelects(db.promise());
        if (!emailSelects.linkEmail) return res.status(500).json({ status: 'error', message: 'Employee email fields are unavailable. Contact Human Resources.' });
        const [employees] = await db.promise().execute(
            `SELECT e.employee_id FROM employees e
             LEFT JOIN users linked ON linked.employee_id = e.employee_id
             WHERE UPPER(e.employee_code) = UPPER(?) AND LOWER(${emailSelects.linkEmail}) = LOWER(?)
               AND e.employment_status = 'Active' AND linked.user_id IS NULL LIMIT 1`,
            [employeeCode, users[0].email]
        );
        if (!employees.length) return res.status(400).json({ status: 'error', message: 'The Staff ID could not be matched to an available active record with your verified email. Contact HR if the details are incorrect.' });
        const [result] = await db.promise().execute('UPDATE users SET employee_id = ? WHERE user_id = ? AND employee_id IS NULL', [employees[0].employee_id, req.session.user.userId]);
        if (!result.affectedRows) return res.status(409).json({ status: 'error', message: 'Your account was linked in another session. Refresh and sign in again.' });
        req.session.user.employeeId = employees[0].employee_id;
        return res.json({ status: 'success', message: 'Your account is now linked to your employee record.' });
    } catch (error) {
        console.error('Staff employee link error:', error.code || error.message);
        return res.status(500).json({ status: 'error', message: 'Unable to link your employee record.' });
    }
});

router.get('/me', async (req, res) => {
    const employeeId = linkedEmployeeId(req, res);
    if (!employeeId) return;
    try {
        const emailSelects = await employeeEmailSelects(db.promise());
        const [rows] = await db.promise().execute(
            `SELECT e.employee_code, e.first_name, e.last_name,
                    ${emailSelects.contactEmail} AS contact_email,
                    ${emailSelects.universityEmail} AS university_email, e.phone,
                    e.employment_status, e.employment_type,
                    DATE_FORMAT(e.hire_date, '%Y-%m-%d') AS hire_date,
                    d.department_name, p.position_title
             FROM employees e
             LEFT JOIN departments d ON d.department_id = e.department_id
             LEFT JOIN positions p ON p.position_id = e.position_id
             WHERE e.employee_id = ? LIMIT 1`,
            [employeeId]
        );
        if (!rows.length) return res.status(404).json({ status: 'error', message: 'Your employee record could not be found. Contact Human Resources.' });
        return res.json({ status: 'success', employee: rows[0] });
    } catch (error) {
        console.error('Staff profile error:', error.code || error.message);
        return res.status(500).json({ status: 'error', message: 'Unable to load your employee profile.' });
    }
});

router.get('/leave', async (req, res) => {
    const employeeId = linkedEmployeeId(req, res);
    if (!employeeId) return;
    try {
        const [requests] = await db.promise().execute(
            `SELECT leave_request_id, leave_type,
                    DATE_FORMAT(start_date, '%Y-%m-%d') AS start_date,
                    DATE_FORMAT(end_date, '%Y-%m-%d') AS end_date,
                    days, reason, status, review_note,
                    DATE_FORMAT(created_at, '%Y-%m-%d') AS requested_date
             FROM leave_requests WHERE employee_id = ? ORDER BY created_at DESC`,
            [employeeId]
        );
        return res.json({ status: 'success', requests });
    } catch (error) {
        console.error('Staff leave list error:', error.code || error.message);
        return res.status(500).json({ status: 'error', message: 'Unable to load your leave requests.' });
    }
});

router.post('/leave', async (req, res) => {
    const employeeId = linkedEmployeeId(req, res);
    if (!employeeId) return;
    const { leave_type: leaveType, start_date: startDate, end_date: endDate } = req.body;
    const days = Number(req.body.days);
    const reason = typeof req.body.reason === 'string' ? req.body.reason.trim() : '';
    const today = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Africa/Nairobi' }).format(new Date());
    if (!leaveTypes.includes(leaveType) || !isDate(startDate) || !isDate(endDate) || startDate < today || startDate > endDate || !Number.isInteger(days) || days < 1 || days > 365) {
        return res.status(400).json({ status: 'error', message: 'Choose a leave type, future dates, and a valid number of days.' });
    }
    if (reason.length > 2000) return res.status(400).json({ status: 'error', message: 'Reason must be 2,000 characters or fewer.' });
    try {
        const [overlaps] = await db.promise().execute(
            `SELECT leave_request_id FROM leave_requests
             WHERE employee_id = ? AND status IN ('Pending', 'Approved')
               AND start_date <= ? AND end_date >= ? LIMIT 1`,
            [employeeId, endDate, startDate]
        );
        if (overlaps.length) return res.status(409).json({ status: 'error', message: 'You already have a pending or approved request during those dates.' });
        const [result] = await db.promise().execute(
            `INSERT INTO leave_requests (employee_id, leave_type, start_date, end_date, days, reason)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [employeeId, leaveType, startDate, endDate, days, reason || null]
        );
        return res.status(201).json({ status: 'success', message: 'Leave request submitted for HR review.', requestId: result.insertId });
    } catch (error) {
        console.error('Staff leave request error:', error.code || error.message);
        return res.status(500).json({ status: 'error', message: 'Unable to submit your leave request.' });
    }
});

router.delete('/leave/:requestId', async (req, res) => {
    const employeeId = linkedEmployeeId(req, res);
    if (!employeeId) return;
    const requestId = Number(req.params.requestId);
    if (!Number.isInteger(requestId) || requestId < 1) return res.status(400).json({ status: 'error', message: 'Invalid leave request.' });
    try {
        const [result] = await db.promise().execute(
            `DELETE FROM leave_requests WHERE leave_request_id = ? AND employee_id = ? AND status = 'Pending'`,
            [requestId, employeeId]
        );
        if (!result.affectedRows) return res.status(409).json({ status: 'error', message: 'Only your pending requests can be withdrawn.' });
        return res.json({ status: 'success', message: 'Pending leave request withdrawn.' });
    } catch (error) {
        console.error('Staff leave withdrawal error:', error.code || error.message);
        return res.status(500).json({ status: 'error', message: 'Unable to withdraw the request.' });
    }
});

module.exports = router;
