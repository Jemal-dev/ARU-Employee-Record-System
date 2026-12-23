const express = require('express');
const db = require('../../config/database');
const { requireRole } = require('../../middleware/authMiddleware');

const router = express.Router();
const validMonth = value => typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
const parseMoney = value => {
    const text = String(value ?? '');
    if (!/^\d{1,10}(\.\d{1,2})?$/.test(text)) return null;
    const amount = Number(text);
    return Number.isFinite(amount) ? amount : null;
};

router.get('/options', requireRole('admin'), async (req, res) => {
    try {
        const [employees] = await db.promise().query(
            `SELECT e.employee_id, e.employee_code, e.first_name, e.last_name, p.position_title
             FROM employees e JOIN positions p ON p.position_id = e.position_id
             WHERE e.employment_status <> 'Inactive'
             ORDER BY e.last_name, e.first_name`
        );
        return res.json({ status: 'success', employees });
    } catch (error) {
        console.error('Payroll employee options error:', error.code || error.message);
        return res.status(500).json({ status: 'error', message: 'Unable to load employees.' });
    }
});

router.get('/', requireRole('admin'), async (req, res) => {
    const month = req.query.month;
    if (!validMonth(month)) return res.status(400).json({ status: 'error', message: 'Choose a valid payroll month.' });
    try {
        const [records] = await db.promise().execute(
            `SELECT pr.payroll_id, pr.employee_id, pr.payroll_month,
                    pr.gross_pay, pr.deductions, pr.net_pay, pr.status,
                    DATE_FORMAT(pr.paid_at, '%Y-%m-%d %H:%i') AS paid_at,
                    e.employee_code, e.first_name, e.last_name, p.position_title
             FROM payroll_records pr
             JOIN employees e ON e.employee_id = pr.employee_id
             JOIN positions p ON p.position_id = e.position_id
             WHERE pr.payroll_month = ?
             ORDER BY e.last_name, e.first_name`,
            [month]
        );
        const [summaryRows] = await db.promise().execute(
            `SELECT COALESCE(SUM(gross_pay), 0) AS gross_total,
                    COALESCE(SUM(net_pay), 0) AS net_total,
                    SUM(status = 'Pending') AS pending
             FROM payroll_records WHERE payroll_month = ?`,
            [month]
        );
        const [[activeRow]] = await db.promise().query(
            "SELECT COUNT(*) AS total FROM employees WHERE employment_status <> 'Inactive'"
        );
        return res.json({
            status: 'success', month,
            records: records.map(item => ({
                ...item,
                gross_pay: Number(item.gross_pay),
                deductions: Number(item.deductions),
                net_pay: Number(item.net_pay)
            })),
            summary: {
                grossTotal: Number(summaryRows[0].gross_total || 0),
                netTotal: Number(summaryRows[0].net_total || 0),
                pending: Number(summaryRows[0].pending || 0),
                activeEmployees: Number(activeRow.total || 0)
            }
        });
    } catch (error) {
        console.error('Payroll list error:', error.code || error.message);
        return res.status(500).json({ status: 'error', message: 'Unable to load payroll records.' });
    }
});

router.post('/', requireRole('admin'), async (req, res) => {
    const employeeId = Number(req.body.employee_id);
    const month = req.body.payroll_month;
    const grossPay = parseMoney(req.body.gross_pay);
    const deductions = parseMoney(req.body.deductions ?? '0');
    if (!Number.isInteger(employeeId) || employeeId < 1 || !validMonth(month) || grossPay === null || deductions === null || grossPay <= 0 || deductions > grossPay) {
        return res.status(400).json({ status: 'error', message: 'Enter an employee, valid month, gross pay, and deductions no greater than gross pay.' });
    }
    try {
        const [employees] = await db.promise().execute(
            "SELECT employee_id FROM employees WHERE employee_id = ? AND employment_status <> 'Inactive'",
            [employeeId]
        );
        if (!employees.length) return res.status(400).json({ status: 'error', message: 'Choose an active employee.' });
        const netPay = Number((grossPay - deductions).toFixed(2));
        const [result] = await db.promise().execute(
            `INSERT INTO payroll_records
                (employee_id, payroll_month, gross_pay, deductions, net_pay, recorded_by)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [employeeId, month, grossPay, deductions, netPay, req.session.user.userId]
        );
        return res.status(201).json({ status: 'success', message: 'Payroll entry created as pending.', payrollId: result.insertId });
    } catch (error) {
        console.error('Create payroll entry error:', error.code || error.message);
        if (error.code === 'ER_DUP_ENTRY') return res.status(409).json({ status: 'error', message: 'This employee already has a payroll entry for that month.' });
        return res.status(500).json({ status: 'error', message: 'Unable to create payroll entry.' });
    }
});

router.put('/:payrollId', requireRole('admin'), async (req, res) => {
    const payrollId = Number(req.params.payrollId);
    const grossPay = parseMoney(req.body.gross_pay);
    const deductions = parseMoney(req.body.deductions ?? '0');
    if (!Number.isInteger(payrollId) || payrollId < 1 || grossPay === null || deductions === null || grossPay <= 0 || deductions > grossPay) {
        return res.status(400).json({ status: 'error', message: 'Enter valid payroll amounts.' });
    }
    try {
        const [result] = await db.promise().execute(
            `UPDATE payroll_records SET gross_pay = ?, deductions = ?, net_pay = ?
             WHERE payroll_id = ? AND status = 'Pending'`,
            [grossPay, deductions, Number((grossPay - deductions).toFixed(2)), payrollId]
        );
        if (!result.affectedRows) {
            const [rows] = await db.promise().execute('SELECT status FROM payroll_records WHERE payroll_id = ?', [payrollId]);
            if (!rows.length) return res.status(404).json({ status: 'error', message: 'Payroll entry not found.' });
            if (rows[0].status !== 'Pending') return res.status(409).json({ status: 'error', message: 'Paid payroll entries cannot be changed.' });
        }
        return res.json({ status: 'success', message: 'Payroll entry updated.' });
    } catch (error) {
        console.error('Update payroll entry error:', error.code || error.message);
        return res.status(500).json({ status: 'error', message: 'Unable to update payroll entry.' });
    }
});

router.patch('/:payrollId/pay', requireRole('admin'), async (req, res) => {
    const payrollId = Number(req.params.payrollId);
    if (!Number.isInteger(payrollId) || payrollId < 1) return res.status(400).json({ status: 'error', message: 'Invalid payroll entry.' });
    try {
        const [result] = await db.promise().execute(
            `UPDATE payroll_records SET status = 'Paid', paid_at = NOW()
             WHERE payroll_id = ? AND status = 'Pending'`,
            [payrollId]
        );
        if (!result.affectedRows) return res.status(409).json({ status: 'error', message: 'This entry is already paid or no longer exists.' });
        return res.json({ status: 'success', message: 'Payroll entry marked as paid.' });
    } catch (error) {
        console.error('Pay payroll entry error:', error.code || error.message);
        return res.status(500).json({ status: 'error', message: 'Unable to mark payroll as paid.' });
    }
});

router.delete('/:payrollId', requireRole('admin'), async (req, res) => {
    const payrollId = Number(req.params.payrollId);
    if (!Number.isInteger(payrollId) || payrollId < 1) return res.status(400).json({ status: 'error', message: 'Invalid payroll entry.' });
    try {
        const [result] = await db.promise().execute(
            "DELETE FROM payroll_records WHERE payroll_id = ? AND status = 'Pending'",
            [payrollId]
        );
        if (!result.affectedRows) return res.status(404).json({ status: 'error', message: 'Pending payroll entry not found.' });
        return res.json({ status: 'success', message: 'Payroll entry deleted.' });
    } catch (error) {
        console.error('Delete payroll entry error:', error.code || error.message);
        return res.status(500).json({ status: 'error', message: 'Unable to delete payroll entry.' });
    }
});

module.exports = router;
