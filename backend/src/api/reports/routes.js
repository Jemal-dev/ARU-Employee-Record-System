const express = require('express');
const db = require('../../config/database');
const { requireRole } = require('../../middleware/authMiddleware');

const router = express.Router();
const reportDefinitions = {
    'staff-list': {
        title: 'Staff list',
        columns: ['Staff ID', 'First name', 'Last name', 'Personal Contact Email', 'University Email', 'Department', 'Position', 'Status', 'Hire date'],
        query: `SELECT e.employee_code AS 'Staff ID', e.first_name AS 'First name', e.last_name AS 'Last name',
                       e.contact_email AS 'Personal Contact Email', e.university_email AS 'University Email',
                       d.department_name AS Department, p.position_title AS Position,
                       e.employment_status AS Status, DATE_FORMAT(e.hire_date, '%Y-%m-%d') AS 'Hire date'
                FROM employees e JOIN departments d ON d.department_id = e.department_id
                JOIN positions p ON p.position_id = e.position_id`,
        dateColumn: 'e.hire_date', departmentColumn: 'e.department_id'
    },
    'leave-summary': {
        title: 'Leave summary',
        columns: ['Staff ID', 'Employee', 'Department', 'Leave type', 'Start date', 'End date', 'Days', 'Status'],
        query: `SELECT e.employee_code AS 'Staff ID', CONCAT(e.first_name, ' ', e.last_name) AS Employee,
                       d.department_name AS Department, lr.leave_type AS 'Leave type',
                       DATE_FORMAT(lr.start_date, '%Y-%m-%d') AS 'Start date',
                       DATE_FORMAT(lr.end_date, '%Y-%m-%d') AS 'End date', lr.days AS Days, lr.status AS Status
                FROM leave_requests lr JOIN employees e ON e.employee_id = lr.employee_id
                JOIN departments d ON d.department_id = e.department_id`,
        dateColumn: 'lr.start_date', departmentColumn: 'e.department_id'
    },
    'contract-expiry': {
        title: 'Contract expiry',
        columns: ['Staff ID', 'Employee', 'Department', 'Position', 'Employment type', 'Contract end date', 'Status'],
        query: `SELECT e.employee_code AS 'Staff ID', CONCAT(e.first_name, ' ', e.last_name) AS Employee,
                       d.department_name AS Department, p.position_title AS Position,
                       e.employment_type AS 'Employment type', DATE_FORMAT(e.contract_end_date, '%Y-%m-%d') AS 'Contract end date',
                       e.employment_status AS Status
                FROM employees e JOIN departments d ON d.department_id = e.department_id
                JOIN positions p ON p.position_id = e.position_id
                WHERE e.contract_end_date IS NOT NULL`,
        dateColumn: 'e.contract_end_date', departmentColumn: 'e.department_id'
    },
    attendance: {
        title: 'Attendance',
        columns: ['Date', 'Staff ID', 'Employee', 'Department', 'Status', 'Check in', 'Check out', 'Notes'],
        query: `SELECT DATE_FORMAT(a.attendance_date, '%Y-%m-%d') AS Date,
                       e.employee_code AS 'Staff ID', CONCAT(e.first_name, ' ', e.last_name) AS Employee,
                       d.department_name AS Department, a.status AS Status, a.check_in AS 'Check in',
                       a.check_out AS 'Check out', a.notes AS Notes
                FROM attendance_records a JOIN employees e ON e.employee_id = a.employee_id
                JOIN departments d ON d.department_id = e.department_id`,
        dateColumn: 'a.attendance_date', departmentColumn: 'e.department_id'
    },
    'payroll-summary': {
        title: 'Payroll summary',
        columns: ['Payroll month', 'Staff ID', 'Employee', 'Position', 'Gross pay (ETB)', 'Deductions (ETB)', 'Net pay (ETB)', 'Status'],
        query: `SELECT pr.payroll_month AS 'Payroll month', e.employee_code AS 'Staff ID',
                       CONCAT(e.first_name, ' ', e.last_name) AS Employee, p.position_title AS Position,
                       pr.gross_pay AS 'Gross pay (ETB)', pr.deductions AS 'Deductions (ETB)',
                       pr.net_pay AS 'Net pay (ETB)', pr.status AS Status
                FROM payroll_records pr JOIN employees e ON e.employee_id = pr.employee_id
                JOIN positions p ON p.position_id = e.position_id`,
        monthColumn: 'pr.payroll_month', departmentColumn: 'e.department_id'
    },
    'audit-log': {
        title: 'Audit log',
        columns: ['Date and time', 'User', 'Role', 'Action', 'Endpoint', 'Result', 'IP address'],
        query: `SELECT DATE_FORMAT(a.created_at, '%Y-%m-%d %H:%i:%s') AS 'Date and time', a.username AS User,
                       a.role AS Role, CONCAT(a.method, ' ', a.endpoint) AS Action, a.endpoint AS Endpoint,
                       a.status_code AS Result, a.ip_address AS 'IP address'
                FROM audit_logs a LEFT JOIN users u ON u.user_id = a.user_id
                LEFT JOIN employees e ON e.employee_id = u.employee_id`,
        dateColumn: 'a.created_at', departmentColumn: 'e.department_id', dateTime: true
    }
};
const validDate = value => {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const parsed = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
};

router.get('/options', requireRole('admin'), async (req, res) => {
    try {
        const [departments] = await db.promise().query('SELECT department_id, department_name FROM departments ORDER BY department_name');
        return res.json({ status: 'success', departments });
    } catch (error) {
        console.error('Report options error:', error.code || error.message);
        return res.status(500).json({ status: 'error', message: 'Unable to load report filters.' });
    }
});

router.get('/:type', requireRole('admin'), async (req, res) => {
    const definition = reportDefinitions[req.params.type];
    if (!definition) return res.status(404).json({ status: 'error', message: 'Unknown report type.' });
    const { from, to } = req.query;
    const departmentId = req.query.department ? Number(req.query.department) : null;
    if ((from && !validDate(from)) || (to && !validDate(to)) || (from && to && from > to) ||
        (departmentId !== null && (!Number.isInteger(departmentId) || departmentId < 1))) {
        return res.status(400).json({ status: 'error', message: 'Choose valid report filters.' });
    }
    let departmentName = '';
    if (departmentId !== null) {
        try {
            const [departments] = await db.promise().execute(
                'SELECT department_name FROM departments WHERE department_id = ? LIMIT 1',
                [departmentId]
            );
            if (!departments.length) return res.status(400).json({ status: 'error', message: 'Choose a valid department.' });
            departmentName = departments[0].department_name;
        } catch (error) {
            console.error('Report department filter error:', error.code || error.message);
            return res.status(500).json({ status: 'error', message: 'Unable to validate the report department.' });
        }
    }
    let sql = definition.query;
    const conditions = [];
    const params = [];
    if (definition.dateColumn) {
        if (from) { conditions.push(`${definition.dateColumn} >= ?`); params.push(from); }
        if (to && definition.dateTime) { conditions.push(`${definition.dateColumn} < DATE_ADD(?, INTERVAL 1 DAY)`); params.push(to); }
        else if (to) { conditions.push(`${definition.dateColumn} <= ?`); params.push(to); }
    } else if (definition.monthColumn) {
        if (from) { conditions.push(`${definition.monthColumn} >= ?`); params.push(from.slice(0, 7)); }
        if (to) { conditions.push(`${definition.monthColumn} <= ?`); params.push(to.slice(0, 7)); }
    }
    if (departmentId !== null && definition.departmentColumn) {
        conditions.push(`${definition.departmentColumn} = ?`);
        params.push(departmentId);
    }
    if (conditions.length) sql += sql.toLowerCase().includes(' where ') ? ' AND ' : ' WHERE ';
    if (conditions.length) sql += conditions.join(' AND ');
    sql += ' ORDER BY 1 DESC';
    try {
        const [rows] = await db.promise().execute(sql, params);
        return res.json({
            status: 'success',
            type: req.params.type,
            title: definition.title,
            columns: definition.columns,
            rows,
            generatedAt: new Date().toISOString(),
            filterNote: `${from || 'Any date'} to ${to || 'Any date'}${departmentName ? ` · Department: ${departmentName}` : ''}`
        });
    } catch (error) {
        console.error('Report generation error:', error.code || error.message);
        return res.status(500).json({ status: 'error', message: 'Unable to generate this report.' });
    }
});

module.exports = router;
