const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('../../config/database');
const { requireRole } = require('../../middleware/authMiddleware');
const { validatePassword } = require('../../services/settingsService');
const { isValidUniversityEmailSyntax, validateUniversityEmail } = require('../../services/universityEmail');
const { createUnverifiedAccount } = require('../../services/accountVerification');

const router = express.Router();
const validRoles = ['admin', 'staff'];
router.get('/', requireRole('admin'), async (req, res) => {
    try {
        const [users] = await db.promise().query(
            `SELECT u.user_id, u.username, u.email, u.email_verified, u.role, u.account_status,
                    u.employee_id, e.employee_code,
                    CONCAT_WS(' ', e.first_name, e.last_name) AS employee_name,
                    DATE_FORMAT(u.created_at, '%Y-%m-%d') AS created_at,
                    (u.locked_until > NOW()) AS is_locked
             FROM users u LEFT JOIN employees e ON e.employee_id = u.employee_id
             ORDER BY u.created_at DESC, u.username`
        );
        return res.json({ status: 'success', users });
    } catch (error) {
        console.error('User list error:', error.code || error.message);
        return res.status(500).json({ status: 'error', message: 'Unable to load user accounts.' });
    }
});

router.get('/options/employees', requireRole('admin'), async (req, res) => {
    try {
        const [employees] = await db.promise().query(
            `SELECT e.employee_id, e.employee_code, e.first_name, e.last_name
             FROM employees e LEFT JOIN users u ON u.employee_id = e.employee_id
             WHERE u.user_id IS NULL AND e.employment_status <> 'Inactive'
             ORDER BY e.last_name, e.first_name`
        );
        return res.json({ status: 'success', employees });
    } catch (error) {
        console.error('Unlinked employee options error:', error.code || error.message);
        return res.status(500).json({ status: 'error', message: 'Unable to load employees.' });
    }
});

router.post('/', requireRole('admin'), async (req, res) => {
    const username = typeof req.body.username === 'string' ? req.body.username.trim() : '';
    const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = req.body.password;
    const role = req.body.role;
    const hasEmployeeId = Object.hasOwn(req.body, 'employee_id');
    const employeeId = req.body.employee_id ? Number(req.body.employee_id) : null;
    const passwordError = validatePassword(password);
    if (username.length < 3 || username.length > 50 || !validRoles.includes(role) || passwordError ||
        (hasEmployeeId && employeeId !== null && (!Number.isInteger(employeeId) || employeeId < 1))) {
        return res.status(400).json({ status: 'error', message: passwordError || 'Enter a valid username, an @arsiun.edu.et university email, role, and optional employee.' });
    }
    const emailValidation = await validateUniversityEmail(email);
    if (!emailValidation.valid) return res.status(emailValidation.status).json({ status: 'error', code: emailValidation.code, message: emailValidation.message });
    try {
        const hashedPassword = await bcrypt.hash(password, 12);
        const [result] = await createUnverifiedAccount(db.promise(), { username, email, passwordHash: hashedPassword, role, employeeId });
        return res.status(201).json({ status: 'success', message: 'User account created and remains unverified. The user must request and click a verification link from Login before signing in. This page does not send email.', userId: result.insertId });
    } catch (error) {
        console.error('Create user error:', error.code || error.message);
        if (error.code === 'ER_DUP_ENTRY') return res.status(409).json({ status: 'error', message: 'Username, email, or employee is already linked to an account.' });
        if (error.code === 'ER_NO_REFERENCED_ROW_2') return res.status(400).json({ status: 'error', message: 'Choose a valid employee.' });
        return res.status(500).json({ status: 'error', message: 'Unable to create user account.' });
    }
});

router.put('/:userId', requireRole('admin'), async (req, res) => {
    const userId = Number(req.params.userId);
    const hasUsername = Object.hasOwn(req.body, 'username');
    const username = typeof req.body.username === 'string' ? req.body.username.trim() : '';
    const hasEmail = Object.hasOwn(req.body, 'email');
    const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const role = req.body.role;
    const accountStatus = req.body.account_status;
    const hasEmployeeId = Object.hasOwn(req.body, 'employee_id');
    const employeeId = req.body.employee_id ? Number(req.body.employee_id) : null;
    if (!Number.isInteger(userId) || userId < 1 || (hasUsername && (username.length < 3 || username.length > 50)) ||
        (hasEmail && !isValidUniversityEmailSyntax(email)) || !validRoles.includes(role) || !['active', 'inactive'].includes(accountStatus) ||
        (hasEmployeeId && employeeId !== null && (!Number.isInteger(employeeId) || employeeId < 1))) {
        return res.status(400).json({ status: 'error', message: 'Enter a valid username, university email, role, account status, and employee link.' });
    }
    try {
        const [existing] = await db.promise().execute('SELECT user_id, role, account_status, email FROM users WHERE user_id = ?', [userId]);
        if (!existing.length) return res.status(404).json({ status: 'error', message: 'User account not found.' });
        const current = existing[0];
        const emailChanged = hasEmail && email !== String(current.email).toLowerCase();
        if (emailChanged) {
            const emailValidation = await validateUniversityEmail(email);
            if (!emailValidation.valid) return res.status(emailValidation.status).json({ status: 'error', code: emailValidation.code, message: emailValidation.message });
        }
        if (userId === Number(req.session.user.userId) && (role !== 'admin' || accountStatus !== 'active')) {
            return res.status(400).json({ status: 'error', message: 'You cannot deactivate or remove administrator access from your own account.' });
        }
        if (current.role === 'admin' && current.account_status === 'active' && (role !== 'admin' || accountStatus !== 'active')) {
            const [[admins]] = await db.promise().query("SELECT COUNT(*) AS total FROM users WHERE role = 'admin' AND account_status = 'active'");
            if (Number(admins.total) <= 1) return res.status(409).json({ status: 'error', message: 'At least one active administrator account must remain.' });
        }
        const fields = ['role = ?', 'account_status = ?'];
        const values = [role, accountStatus];
        if (hasUsername) { fields.push('username = ?'); values.push(username); }
        if (hasEmail) { fields.push('email = ?'); values.push(email); }
        if (emailChanged) fields.push('email_verified = 0');
        if (hasEmployeeId) { fields.push('employee_id = ?'); values.push(employeeId); }
        values.push(userId);
        const [result] = await db.promise().execute(
            `UPDATE users SET ${fields.join(', ')} WHERE user_id = ?`, values
        );
        return res.json({ status: 'success', message: emailChanged ? 'Account updated. The new email must be verified before the user can sign in.' : result.affectedRows ? 'User account updated.' : 'User account is already up to date.', emailVerificationRequired: emailChanged });
    } catch (error) {
        console.error('Update user error:', error.code || error.message);
        if (error.code === 'ER_DUP_ENTRY') return res.status(409).json({ status: 'error', message: 'That username, email, or employee is already linked to another account.' });
        if (error.code === 'ER_NO_REFERENCED_ROW_2') return res.status(400).json({ status: 'error', message: 'Choose a valid employee.' });
        return res.status(500).json({ status: 'error', message: 'Unable to update user account.' });
    }
});

router.patch('/:userId/password', requireRole('admin'), async (req, res) => {
    const userId = Number(req.params.userId);
    const password = req.body.password;
    const passwordError = validatePassword(password);
    if (!Number.isInteger(userId) || userId < 1 || passwordError) {
        return res.status(400).json({ status: 'error', message: passwordError || 'Invalid user account.' });
    }
    try {
        const hashedPassword = await bcrypt.hash(password, 12);
        const [result] = await db.promise().execute(
            `UPDATE users SET password_hash = ?, failed_login_count = 0, locked_until = NULL
             WHERE user_id = ?`,
            [hashedPassword, userId]
        );
        if (!result.affectedRows) return res.status(404).json({ status: 'error', message: 'User account not found.' });
        return res.json({ status: 'success', message: 'Password reset and sign-in lock cleared.' });
    } catch (error) {
        console.error('Admin password reset error:', error.code || error.message);
        return res.status(500).json({ status: 'error', message: 'Unable to reset password.' });
    }
});

router.delete('/:userId', requireRole('admin'), async (req, res) => {
    const userId = Number(req.params.userId);
    if (!Number.isInteger(userId) || userId < 1) {
        return res.status(400).json({ status: 'error', message: 'Invalid user account.' });
    }

    const connection = await db.promise().getConnection();
    try {
        await connection.beginTransaction();
        const [users] = await connection.execute(
            'SELECT user_id, username, role, account_status FROM users WHERE user_id = ? FOR UPDATE',
            [userId]
        );
        if (!users.length) {
            await connection.rollback();
            return res.status(404).json({ status: 'error', message: 'User account not found.' });
        }

        const target = users[0];
        if (userId === Number(req.session.user.userId)) {
            await connection.rollback();
            return res.status(400).json({ status: 'error', message: 'You cannot delete the account you are currently signed in with.' });
        }

        if (target.role === 'admin' && target.account_status === 'active') {
            const [admins] = await connection.execute(
                "SELECT user_id FROM users WHERE role = 'admin' AND account_status = 'active' FOR UPDATE"
            );
            if (admins.length <= 1) {
                await connection.rollback();
                return res.status(409).json({ status: 'error', message: 'At least one active administrator account must remain.' });
            }
        }

        await connection.execute(
            "DELETE FROM sessions WHERE JSON_UNQUOTE(JSON_EXTRACT(data, '$.user.userId')) = ?",
            [String(userId)]
        );
        await connection.execute('DELETE FROM users WHERE user_id = ?', [userId]);
        await connection.commit();
        return res.json({ status: 'success', message: `Account for ${target.username} deleted. Their employee and historical records were kept.` });
    } catch (error) {
        await connection.rollback();
        console.error('Delete user error:', error.code || error.message);
        return res.status(500).json({ status: 'error', message: 'Unable to delete the user account.' });
    } finally {
        connection.release();
    }
});

module.exports = router;
