const express = require('express');
const db = require('../../config/database');
const { requireRole } = require('../../middleware/authMiddleware');

const router = express.Router();
const statuses = ['Present', 'Late', 'Absent', 'On Leave'];
const isDate = value => {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
};
const normalizeTime = value => {
    if (value === '' || value == null) return null;
    if (typeof value !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return undefined;
    return `${value}:00`;
};

router.get('/options', requireRole('admin'), async (req, res) => {
    try {
        const [employees] = await db.promise().query(
            `SELECT employee_id, employee_code, first_name, last_name
             FROM employees WHERE employment_status <> 'Inactive'
             ORDER BY last_name, first_name`
        );
        return res.json({ status: 'success', employees });
    } catch (error) {
        console.error('Attendance options error:', error.code || error.message);
        return res.status(500).json({ status: 'error', message: 'Unable to load employees.' });
    }
});

router.get('/', requireRole('admin'), async (req, res) => {
    try {
        const [[dateRow]] = await db.promise().query("SELECT DATE_FORMAT(CURDATE(), '%Y-%m-%d') AS today");
        const today = dateRow.today;
        const todayDate = new Date(`${today}T00:00:00Z`);
        const weekday = todayDate.getUTCDay();
        const startOffset = weekday === 0 ? -6 : weekday === 6 ? -5 : -((weekday + 6) % 7);
        const monday = new Date(todayDate);
        monday.setUTCDate(monday.getUTCDate() + startOffset);
        const weekDates = Array.from({ length: 5 }, (_, index) => {
            const date = new Date(monday);
            date.setUTCDate(date.getUTCDate() + index);
            return date.toISOString().slice(0, 10);
        });
        const weekStart = weekDates[0];
        const weekEnd = weekDates[4];

        const [summaryRows] = await db.promise().execute(
            `SELECT
                SUM(status = 'Present') AS present,
                SUM(status = 'Late') AS late,
                SUM(status = 'Absent') AS absent,
                COUNT(*) AS marked
             FROM attendance_records WHERE attendance_date = ?`,
            [today]
        );
        const [[leaveRow]] = await db.promise().execute(
            `SELECT COUNT(DISTINCT employee_id) AS total FROM (
                SELECT employee_id FROM leave_requests
                WHERE status = 'Approved' AND start_date <= ? AND end_date >= ?
                UNION
                SELECT employee_id FROM attendance_records
                WHERE attendance_date = ? AND status = 'On Leave'
             ) AS leave_staff`,
            [today, today, today]
        );
        const [[staffRow]] = await db.promise().query(
            "SELECT COUNT(*) AS total FROM employees WHERE employment_status <> 'Inactive'"
        );
        const [lateArrivals] = await db.promise().execute(
            `SELECT a.attendance_id, a.employee_id, a.check_in,
                    e.employee_code, e.first_name, e.last_name, d.department_name
             FROM attendance_records a
             JOIN employees e ON e.employee_id = a.employee_id
             JOIN departments d ON d.department_id = e.department_id
             WHERE a.attendance_date = ? AND a.status = 'Late'
             ORDER BY a.check_in DESC, e.last_name, e.first_name LIMIT 10`,
            [today]
        );
        const [latestRecords] = await db.promise().execute(
            `SELECT a.attendance_id, a.employee_id,
                    DATE_FORMAT(a.attendance_date, '%Y-%m-%d') AS attendance_date,
                    a.check_in, a.check_out, a.status,
                    a.notes, e.employee_code, e.first_name, e.last_name, d.department_name
             FROM attendance_records a
             JOIN employees e ON e.employee_id = a.employee_id
             JOIN departments d ON d.department_id = e.department_id
             WHERE a.attendance_date = ?
             ORDER BY (a.check_in IS NOT NULL) DESC, a.check_in DESC, e.last_name`,
            [today]
        );
        const [weekRows] = await db.promise().execute(
            `SELECT DATE_FORMAT(attendance_date, '%Y-%m-%d') AS day,
                    SUM(status = 'Present') AS present,
                    SUM(status = 'Late') AS late,
                    COUNT(*) AS marked
             FROM attendance_records
             WHERE attendance_date BETWEEN ? AND ?
             GROUP BY attendance_date ORDER BY attendance_date`,
            [weekStart, weekEnd]
        );
        const weekMap = new Map(weekRows.map(row => [row.day, row]));
        const summary = summaryRows[0];
        const weekdayNames = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
        const weekly = weekDates.map((day, index) => {
            const stats = weekMap.get(day) || {};
            const present = Number(stats.present || 0) + Number(stats.late || 0);
            const marked = Number(stats.marked || 0);
            const totalStaff = Number(staffRow.total || 0);
            return { day, label: weekdayNames[index], present, marked, percentage: totalStaff ? Math.round((present / totalStaff) * 100) : 0 };
        });
        return res.json({
            status: 'success', today,
            summary: {
                present: Number(summary.present || 0), late: Number(summary.late || 0),
                absent: Number(summary.absent || 0), onLeave: Number(leaveRow.total || 0),
                marked: Number(summary.marked || 0)
            },
            weekly, lateArrivals, latestRecords
        });
    } catch (error) {
        console.error('Attendance summary error:', error.code || error.message);
        return res.status(500).json({ status: 'error', message: 'Unable to load attendance records.' });
    }
});

function validateRecord(body) {
    const employeeId = Number(body.employee_id);
    const date = body.attendance_date;
    const status = body.status;
    const checkIn = normalizeTime(body.check_in);
    const checkOut = normalizeTime(body.check_out);
    if (!Number.isInteger(employeeId) || employeeId < 1 || !isDate(date) || !statuses.includes(status)) {
        return { error: 'Choose an employee, a valid date, and an attendance status.' };
    }
    if (checkIn === undefined || checkOut === undefined) return { error: 'Enter valid 24-hour check-in and check-out times.' };
    if (checkIn && checkOut && checkOut < checkIn) return { error: 'Check-out time must be after check-in time.' };
    if (['Present', 'Late'].includes(status) && !checkIn) return { error: 'Enter a check-in time for present or late attendance.' };
    if (['Absent', 'On Leave'].includes(status) && (checkIn || checkOut)) return { error: `${status} records cannot have check-in or check-out times.` };
    const notes = typeof body.notes === 'string' ? body.notes.trim() : '';
    if (notes.length > 500) return { error: 'Notes must be 500 characters or fewer.' };
    return { value: { employeeId, date, status, checkIn, checkOut, notes: notes || null } };
}

router.post('/', requireRole('admin'), async (req, res) => {
    const validated = validateRecord(req.body);
    if (validated.error) return res.status(400).json({ status: 'error', message: validated.error });
    const { employeeId, date, status, checkIn, checkOut, notes } = validated.value;
    try {
        const [employees] = await db.promise().execute(
            "SELECT employee_id FROM employees WHERE employee_id = ? AND employment_status <> 'Inactive' AND ? <= CURDATE()",
            [employeeId, date]
        );
        if (!employees.length) return res.status(400).json({ status: 'error', message: 'Choose an active employee and a date that is not in the future.' });
        const [result] = await db.promise().execute(
            `INSERT INTO attendance_records
                (employee_id, attendance_date, check_in, check_out, status, notes, recorded_by)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [employeeId, date, checkIn, checkOut, status, notes, req.session.user.userId]
        );
        return res.status(201).json({ status: 'success', message: 'Attendance recorded.', attendanceId: result.insertId });
    } catch (error) {
        console.error('Create attendance record error:', error.code || error.message);
        if (error.code === 'ER_DUP_ENTRY') return res.status(409).json({ status: 'error', message: 'Attendance is already recorded for this employee on that date. Edit the existing record instead.' });
        return res.status(500).json({ status: 'error', message: 'Unable to save attendance.' });
    }
});

router.put('/:attendanceId', requireRole('admin'), async (req, res) => {
    const attendanceId = Number(req.params.attendanceId);
    if (!Number.isInteger(attendanceId) || attendanceId < 1) return res.status(400).json({ status: 'error', message: 'Invalid attendance record.' });
    const validated = validateRecord(req.body);
    if (validated.error) return res.status(400).json({ status: 'error', message: validated.error });
    const { employeeId, date, status, checkIn, checkOut, notes } = validated.value;
    try {
        const [employees] = await db.promise().execute(
            "SELECT employee_id FROM employees WHERE employee_id = ? AND employment_status <> 'Inactive' AND ? <= CURDATE()",
            [employeeId, date]
        );
        if (!employees.length) return res.status(400).json({ status: 'error', message: 'Choose an active employee and a date that is not in the future.' });
        const [result] = await db.promise().execute(
            `UPDATE attendance_records
             SET employee_id = ?, attendance_date = ?, check_in = ?, check_out = ?, status = ?, notes = ?, recorded_by = ?
             WHERE attendance_id = ?`,
            [employeeId, date, checkIn, checkOut, status, notes, req.session.user.userId, attendanceId]
        );
        if (!result.affectedRows) {
            const [existing] = await db.promise().execute('SELECT attendance_id FROM attendance_records WHERE attendance_id = ?', [attendanceId]);
            if (!existing.length) return res.status(404).json({ status: 'error', message: 'Attendance record not found.' });
        }
        return res.json({ status: 'success', message: 'Attendance record updated.' });
    } catch (error) {
        console.error('Update attendance record error:', error.code || error.message);
        if (error.code === 'ER_DUP_ENTRY') return res.status(409).json({ status: 'error', message: 'That employee already has a record for this date.' });
        return res.status(500).json({ status: 'error', message: 'Unable to update attendance.' });
    }
});

router.delete('/:attendanceId', requireRole('admin'), async (req, res) => {
    const attendanceId = Number(req.params.attendanceId);
    if (!Number.isInteger(attendanceId) || attendanceId < 1) return res.status(400).json({ status: 'error', message: 'Invalid attendance record.' });
    try {
        const [result] = await db.promise().execute('DELETE FROM attendance_records WHERE attendance_id = ?', [attendanceId]);
        if (!result.affectedRows) return res.status(404).json({ status: 'error', message: 'Attendance record not found.' });
        return res.json({ status: 'success', message: 'Attendance record deleted.' });
    } catch (error) {
        console.error('Delete attendance record error:', error.code || error.message);
        return res.status(500).json({ status: 'error', message: 'Unable to delete attendance.' });
    }
});

module.exports = router;
