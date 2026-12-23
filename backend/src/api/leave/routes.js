const express = require('express');
const db = require('../../config/database');
const { requireRole } = require('../../middleware/authMiddleware');

const router = express.Router();
const leaveTypes = ['Annual leave', 'Sick leave', 'Maternity leave', 'Study leave', 'Casual leave'];
const isDate = value => {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const parsed = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
};

router.get('/options', requireRole('admin'), async (req, res) => {
    try {
        const [employees] = await db.promise().query(
            `SELECT employee_id, employee_code, first_name, last_name
             FROM employees ORDER BY last_name, first_name`
        );
        return res.json({ status: 'success', employees });
    } catch (error) {
        console.error('Leave employee options error:', error.code || error.message);
        return res.status(500).json({ status: 'error', message: 'Unable to load employees.' });
    }
});

router.get('/', requireRole('admin'), async (req, res) => {
    try {
        const [requests] = await db.promise().query(
            `SELECT lr.leave_request_id, lr.employee_id, lr.leave_type,
                    DATE_FORMAT(lr.start_date, '%Y-%m-%d') AS start_date,
                    DATE_FORMAT(lr.end_date, '%Y-%m-%d') AS end_date,
                    lr.days, lr.reason, lr.status, lr.review_note,
                    DATE_FORMAT(lr.created_at, '%Y-%m-%d') AS requested_date,
                    DATE_FORMAT(lr.reviewed_at, '%Y-%m-%d') AS reviewed_at,
                    e.employee_code, e.first_name, e.last_name, d.department_name
             FROM leave_requests lr
             JOIN employees e ON e.employee_id = lr.employee_id
             JOIN departments d ON d.department_id = e.department_id
             ORDER BY FIELD(lr.status, 'Pending', 'Approved', 'Declined'), lr.created_at DESC`
        );
        const [summaryRows] = await db.promise().query(
            `SELECT
                SUM(status = 'Pending') AS pending,
                SUM(status = 'Approved' AND YEAR(reviewed_at) = YEAR(CURDATE())
                    AND MONTH(reviewed_at) = MONTH(CURDATE())) AS approved_this_month,
                COUNT(DISTINCT CASE WHEN status = 'Approved' AND start_date <= CURDATE()
                    AND end_date >= CURDATE() THEN employee_id END) AS on_leave_today
             FROM leave_requests`
        );
        const summary = summaryRows[0];
        return res.json({
            status: 'success',
            requests,
            summary: {
                pending: Number(summary.pending || 0),
                approvedThisMonth: Number(summary.approved_this_month || 0),
                onLeaveToday: Number(summary.on_leave_today || 0)
            }
        });
    } catch (error) {
        console.error('Leave request list error:', error.code || error.message);
        return res.status(500).json({ status: 'error', message: 'Unable to load leave requests.' });
    }
});

router.post('/', requireRole('admin'), async (req, res) => {
    const employeeId = Number(req.body.employee_id);
    const leaveType = req.body.leave_type;
    const startDate = req.body.start_date;
    const endDate = req.body.end_date;
    const days = Number(req.body.days);
    const reason = typeof req.body.reason === 'string' ? req.body.reason.trim() : '';
    if (!Number.isInteger(employeeId) || employeeId < 1 || !leaveTypes.includes(leaveType) ||
        !isDate(startDate) || !isDate(endDate) || startDate > endDate || !Number.isInteger(days) || days < 1 || days > 365) {
        return res.status(400).json({ status: 'error', message: 'Choose an employee, leave type, dates, and a valid leave duration.' });
    }
    if (reason.length > 2000) return res.status(400).json({ status: 'error', message: 'Reason must be 2,000 characters or fewer.' });

    try {
        const [employees] = await db.promise().execute('SELECT employee_id FROM employees WHERE employee_id = ?', [employeeId]);
        if (!employees.length) return res.status(400).json({ status: 'error', message: 'Choose a valid employee.' });
        const [overlaps] = await db.promise().execute(
            `SELECT leave_request_id FROM leave_requests
             WHERE employee_id = ? AND status IN ('Pending', 'Approved')
               AND start_date <= ? AND end_date >= ? LIMIT 1`,
            [employeeId, endDate, startDate]
        );
        if (overlaps.length) return res.status(409).json({ status: 'error', message: 'This employee already has a pending or approved request during those dates.' });
        const [result] = await db.promise().execute(
            `INSERT INTO leave_requests (employee_id, leave_type, start_date, end_date, days, reason)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [employeeId, leaveType, startDate, endDate, days, reason || null]
        );
        return res.status(201).json({ status: 'success', message: 'Leave request recorded.', requestId: result.insertId });
    } catch (error) {
        console.error('Create leave request error:', error.code || error.message);
        return res.status(500).json({ status: 'error', message: 'Unable to record leave request.' });
    }
});

router.patch('/:requestId/review', requireRole('admin'), async (req, res) => {
    const requestId = Number(req.params.requestId);
    const status = req.body.status;
    if (!Number.isInteger(requestId) || requestId < 1 || !['Approved', 'Declined'].includes(status)) {
        return res.status(400).json({ status: 'error', message: 'Choose Approve or Decline for a valid request.' });
    }
    try {
        const [result] = await db.promise().execute(
            `UPDATE leave_requests
             SET status = ?, reviewed_by = ?, reviewed_at = NOW(),
                 review_note = ?
             WHERE leave_request_id = ? AND status = 'Pending'`,
            [status, req.session.user.userId, typeof req.body.review_note === 'string' ? req.body.review_note.trim().slice(0, 500) || null : null, requestId]
        );
        if (!result.affectedRows) return res.status(409).json({ status: 'error', message: 'This request is no longer pending. Refresh the page and try again.' });
        return res.json({ status: 'success', message: `Leave request ${status.toLowerCase()}.` });
    } catch (error) {
        console.error('Review leave request error:', error.code || error.message);
        return res.status(500).json({ status: 'error', message: 'Unable to update the leave request.' });
    }
});

module.exports = router;
