const express = require('express');
const db = require('../../config/database');
const { requireRole } = require('../../middleware/authMiddleware');
const { getSettings, updateSettings } = require('../../services/settingsService');

const router = express.Router();
router.use(requireRole('admin'));

router.get('/', (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({
        status: 'success',
        security: getSettings(),
        notifications: { emailConfigured: Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS) }
    });
});

router.put('/security', async (req, res) => {
    const body = req.body || {};
    const numeric = {
        session_timeout_minutes: [5, 240], password_min_length: [8, 32],
        password_require_uppercase: [0, 1], password_require_number: [0, 1],
        max_login_attempts: [3, 10], lockout_minutes: [5, 60]
    };
    const values = {};
    for (const [key, [min, max]] of Object.entries(numeric)) {
        const value = Number(body[key]);
        if (!Number.isInteger(value) || value < min || value > max) {
            return res.status(400).json({ status: 'error', message: `Invalid ${key.replaceAll('_', ' ')}. Allowed range: ${min}–${max}.` });
        }
        values[key] = value;
    }
    try {
        const security = await updateSettings(values, req.session.user.userId);
        return res.json({ status: 'success', message: 'Security settings saved.', security });
    } catch (error) {
        console.error('Save settings error:', error.code || error.message);
        return res.status(500).json({ status: 'error', message: 'Unable to save security settings.' });
    }
});

router.get('/audit', async (req, res) => {
    const requested = Number(req.query.limit || 50);
    const limit = Number.isInteger(requested) ? Math.min(200, Math.max(1, requested)) : 50;
    try {
        const [rows] = await db.promise().execute(
            `SELECT audit_id, username, role, method, endpoint, status_code, ip_address,
                    DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s') AS created_at
             FROM audit_logs ORDER BY created_at DESC, audit_id DESC LIMIT ?`, [limit]
        );
        return res.json({ status: 'success', entries: rows });
    } catch (error) {
        console.error('Settings audit list error:', error.code || error.message);
        return res.status(500).json({ status: 'error', message: 'Unable to load the audit log. Confirm the audit-log migration has been run.' });
    }
});

router.get('/backup', async (req, res) => {
    const tables = [
        ['departments', 'SELECT * FROM departments'], ['positions', 'SELECT * FROM positions'],
        ['employees', 'SELECT * FROM employees'],
        ['users', 'SELECT user_id, username, email, email_verified, role, employee_id, account_status, created_at FROM users'],
        ['system_settings', 'SELECT setting_key, setting_value, updated_by, updated_at FROM system_settings'],
        ['leave_requests', 'SELECT * FROM leave_requests'], ['attendance_records', 'SELECT * FROM attendance_records'],
        ['payroll_records', 'SELECT * FROM payroll_records'], ['employee_documents', 'SELECT * FROM employee_documents'],
        ['audit_logs', 'SELECT * FROM audit_logs']
    ];
    try {
        const data = {};
        for (const [name, sql] of tables) {
            const [rows] = await db.promise().query(sql);
            data[name] = rows;
        }
        const backup = {
            application: 'ARU Employee Record System',
            exportedAt: new Date().toISOString(),
            note: 'User password hashes and live session records are excluded. Binary employee photos and document files are base64 encoded.',
            data
        };
        const date = new Date().toISOString().slice(0, 10);
        res.set({ 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename="aru-data-export-${date}.json"`, 'Cache-Control': 'no-store' });
        const encodeBinary = value => {
            if (Buffer.isBuffer(value)) return value.toString('base64');
            if (Array.isArray(value)) return value.map(encodeBinary);
            if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, encodeBinary(item)]));
            return value;
        };
        return res.send(JSON.stringify(encodeBinary(backup)));
    } catch (error) {
        console.error('Data export error:', error.code || error.message);
        return res.status(500).json({ status: 'error', message: 'Unable to create the data export. Confirm all database migrations have been run.' });
    }
});

module.exports = router;
