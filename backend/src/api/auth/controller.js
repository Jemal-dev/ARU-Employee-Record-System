const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const db = require('../../config/database');
const { getSettings, validatePassword } = require('../../services/settingsService');
const { sendAccountLink } = require('../../services/emailService');
const { validateUniversityEmail, emailDeliveryFailureMessage, safeEmailDeliveryErrorCode } = require('../../services/universityEmail');
const { createUnverifiedAccount, consumeEmailVerificationToken, isAccountEmailVerified } = require('../../services/accountVerification');

const tokenDigest = token => crypto.createHash('sha256').update(token).digest('hex');
const appOrigin = () => (process.env.APP_ORIGIN || `http://localhost:${process.env.PORT || 5000}`).replace(/\/$/, '');

async function issueEmailToken(userId, purpose, minutes) {
    const token = crypto.randomBytes(32).toString('hex');
    await db.promise().execute('DELETE FROM auth_email_tokens WHERE expires_at <= NOW()');
    await db.promise().execute('DELETE FROM auth_email_tokens WHERE user_id = ? AND purpose = ?', [userId, purpose]);
    await db.promise().execute(
        'INSERT INTO auth_email_tokens (token_hash, user_id, purpose, expires_at) VALUES (?, ?, ?, DATE_ADD(NOW(), INTERVAL ? MINUTE))',
        [tokenDigest(token), userId, purpose, minutes]
    );
    return token;
}

async function sendVerification(user) {
    const token = await issueEmailToken(user.user_id, 'verify_email', 60);
    const url = `${appOrigin()}/verify-email.html?token=${encodeURIComponent(token)}`;
    await sendAccountLink({ to: user.email, subject: 'Verify your Arsi University account', heading: 'Verify your university email', explanation: 'Confirm your email address to activate your staff account. This link expires in 60 minutes.', url, buttonText: 'Verify email' });
}


// ========================================
// REGISTER NEW STAFF ACCOUNT
// ========================================

const registerUser = async (req, res) => {
    let userCreated = false;
    try {
        const username = typeof req.body.username === 'string' ? req.body.username.trim() : '';
        const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
        const employeeCode = typeof req.body.employee_code === 'string' ? req.body.employee_code.trim() : '';
        const password = req.body.password;
        if (!username || !email || !employeeCode || !password) return res.status(400).json({ status: 'error', message: 'All fields are required.' });
        if (username.length < 3 || username.length > 50) return res.status(400).json({ status: 'error', message: 'Username must contain 3 to 50 characters.' });
        const emailValidation = await validateUniversityEmail(email);
        if (!emailValidation.valid) return res.status(emailValidation.status).json({ status: 'error', code: emailValidation.code, message: emailValidation.message });
        const passwordError = validatePassword(password);
        if (passwordError) return res.status(400).json({ status: 'error', message: passwordError });

        const [existingUsers] = await db.promise().execute(
            'SELECT user_id FROM users WHERE username = ? OR email = ?',
            [username, email]
        );
        if (existingUsers.length) return res.status(409).json({ status: 'error', message: 'Username or email already exists. If this is your account, sign in or request password recovery.' });

        // A staff account can only claim the employee record matching both its code and university email.
        const [employeeRows] = await db.promise().execute(
            `SELECT e.employee_id FROM employees e
             LEFT JOIN users u ON u.employee_id = e.employee_id
             WHERE UPPER(e.employee_code) = UPPER(?) AND LOWER(e.university_email) = LOWER(?)
               AND e.employment_status = 'Active' AND u.user_id IS NULL LIMIT 1`,
            [employeeCode, email]
        );
        if (!employeeRows.length) return res.status(400).json({ status: 'error', message: 'The Staff ID and university email could not be matched to an available active employee record. Contact HR if they do not match.' });

        const hashedPassword = await bcrypt.hash(password, 12);
        const [created] = await createUnverifiedAccount(db.promise(), {
            username, email, passwordHash: hashedPassword, role: 'staff', employeeId: employeeRows[0].employee_id
        });
        userCreated = true;
        await sendVerification({ user_id: created.insertId, email });
        return res.status(201).json({
            status: 'success',
            message: 'Account created. Check your university email for a verification link before signing in.'
        });
    } catch (error) {
        console.error('Registration error:', userCreated ? safeEmailDeliveryErrorCode(error) : (error.code || 'REGISTRATION_FAILED'));
        if (userCreated) return res.status(502).json({ status: 'error', code: safeEmailDeliveryErrorCode(error), message: emailDeliveryFailureMessage(error, { accountCreated: true }) });
        return res.status(500).json({
            status: 'error',
            message: error.code === 'ER_DUP_ENTRY' ? 'That username, email, or employee record is already linked to an account.' : error.message.includes('Email delivery is not configured') ? error.message : 'Unable to create the account. Please try again.'
        });
    }
};

const verifyEmail = async (req, res) => {
    const token = typeof req.body.token === 'string' ? req.body.token : '';
    if (!/^[a-f0-9]{64}$/i.test(token)) return res.status(400).json({ status: 'error', message: 'This verification link is invalid or expired. Request a new one.' });
    const connection = await db.promise().getConnection();
    try {
        await connection.beginTransaction();
        const digest = tokenDigest(token);
        const verified = await consumeEmailVerificationToken(connection, digest);
        if (!verified) { await connection.rollback(); return res.status(400).json({ status: 'error', message: 'This verification link is invalid or expired. Request a new one.' }); }
        await connection.commit();
        return res.json({ status: 'success', message: 'Email verified. You can now sign in.' });
    } catch (error) {
        await connection.rollback();
        console.error('Email verification error:', error.code || error.message);
        return res.status(500).json({ status: 'error', message: 'Unable to verify this email right now.' });
    } finally {
        connection.release();
    }
};

const resendVerification = async (req, res) => {
    const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const emailValidation = await validateUniversityEmail(email);
    if (!emailValidation.valid) return res.status(emailValidation.status).json({ status: 'error', code: emailValidation.code, message: emailValidation.message });
    const message = 'If this address has an unverified university account, a new verification link will be sent.';
    try {
        const [rows] = await db.promise().execute(
            `SELECT user_id, email FROM users WHERE email = ? AND email_verified = 0 LIMIT 1`,
            [email]
        );
        if (rows.length) await sendVerification(rows[0]);
        return res.json({ status: 'success', message });
    } catch (error) {
        console.error('Verification resend error:', safeEmailDeliveryErrorCode(error));
        return res.status(502).json({ status: 'error', code: safeEmailDeliveryErrorCode(error), message: emailDeliveryFailureMessage(error) });
    }
};

const requestPasswordReset = async (req, res) => {
    const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const message = 'If an eligible account exists, we will attempt to send reset instructions. If they do not arrive, the university email may be incorrect, inactive, or not registered. Check it or contact Human Resources.';
    const emailValidation = await validateUniversityEmail(email);
    if (!emailValidation.valid) return res.status(emailValidation.status).json({ status: 'error', code: emailValidation.code, message: emailValidation.message });
    try {
        const [rows] = await db.promise().execute(
            'SELECT user_id, email FROM users WHERE email = ? AND email_verified = 1 AND account_status = \'active\' LIMIT 1',
            [email]
        );
        if (rows.length) {
            const token = crypto.randomBytes(32).toString('hex');
            await db.promise().execute('DELETE FROM auth_email_tokens WHERE user_id = ? AND purpose = \'reset_password\'', [rows[0].user_id]);
            await db.promise().execute('DELETE FROM auth_email_tokens WHERE expires_at <= NOW()');
            await db.promise().execute(
                `INSERT INTO auth_email_tokens (token_hash, user_id, purpose, expires_at)
                 VALUES (?, ?, 'reset_password', DATE_ADD(NOW(), INTERVAL 30 MINUTE))`,
                [tokenDigest(token), rows[0].user_id]
            );
            await sendAccountLink({ to: rows[0].email, subject: 'Reset your Arsi University account password', heading: 'Reset your password', explanation: 'Use this one-time link to choose a new password. It expires in 30 minutes.', url: `${appOrigin()}/reset-password.html?token=${encodeURIComponent(token)}`, buttonText: 'Reset password' });
        }
    } catch (error) {
        console.error('Password reset request error:', safeEmailDeliveryErrorCode(error));
    }
    return res.json({ status: 'success', message });
};

const resetPassword = async (req, res) => {
    const token = typeof req.body.token === 'string' ? req.body.token : '';
    const password = req.body.password;
    if (!/^[a-f0-9]{64}$/i.test(token)) return res.status(400).json({ status: 'error', message: 'This reset link is invalid or expired. Request another.' });
    const passwordError = validatePassword(password);
    if (passwordError) return res.status(400).json({ status: 'error', message: passwordError });
    const passwordHash = await bcrypt.hash(password, 12);
    const connection = await db.promise().getConnection();
    try {
        await connection.beginTransaction();
        const digest = tokenDigest(token);
        const [rows] = await connection.execute(
            `SELECT user_id FROM auth_email_tokens
             WHERE token_hash = ? AND purpose = 'reset_password' AND expires_at > NOW() LIMIT 1 FOR UPDATE`,
            [digest]
        );
        if (!rows.length) { await connection.rollback(); return res.status(400).json({ status: 'error', message: 'This reset link is invalid or expired. Request another.' }); }
        await connection.execute('UPDATE users SET password_hash = ?, failed_login_count = 0, locked_until = NULL WHERE user_id = ?', [passwordHash, rows[0].user_id]);
        await connection.execute('DELETE FROM auth_email_tokens WHERE token_hash = ?', [digest]);
        await connection.execute(
            `DELETE FROM sessions
             WHERE JSON_UNQUOTE(JSON_EXTRACT(data, '$.user.userId')) = ?`,
            [String(rows[0].user_id)]
        );
        await connection.commit();
        return res.json({ status: 'success', message: 'Password updated. Sign in with your new password.' });
    } catch (error) {
        await connection.rollback();
        console.error('Password reset error:', error.code || error.message);
        return res.status(500).json({ status: 'error', message: 'Unable to reset the password right now.' });
    } finally {
        connection.release();
    }
};

const getPasswordPolicy = (req, res) => res.json({ status: 'success', policy: {
    minLength: Number(getSettings().password_min_length),
    requireUppercase: Boolean(Number(getSettings().password_require_uppercase)),
    requireNumber: Boolean(Number(getSettings().password_require_number))
} });


// ========================================
// LOGIN USER USING EMAIL OR STAFF ID
// ========================================

const loginUser = async (req, res) => {
    try {

        // Accept username, staff ID, or email address
        const identifier = (
            typeof req.body.identifier === 'string'
                ? req.body.identifier
                : typeof req.body.email === 'string'
                    ? req.body.email
                    : ''
        ).trim();

        const password = req.body.password;
        const rememberMe = req.body.rememberMe === true;

        // Check required fields
        if (!identifier || typeof password !== 'string' || !password) {
            return res.status(400).json({
                status: 'error',
                message: 'Staff ID/email and password are required.'
            });
        }


        // Find user using email or employee ID
        const [users] = await db.promise().execute(

            `SELECT
                u.user_id,
                u.username,
                u.email,
                u.email_verified,
                u.password_hash,
                u.role,
                u.account_status,
                u.failed_login_count,
                u.locked_until,
                u.employee_id,
                e.employee_code

             FROM users u

             LEFT JOIN employees e
                ON u.employee_id = e.employee_id

                WHERE LOWER(u.username) = LOWER(?)
                OR LOWER(u.email) = LOWER(?)
                OR UPPER(e.employee_code) = UPPER(?)
             ORDER BY CASE WHEN LOWER(u.username) = LOWER(?) THEN 0
                           WHEN LOWER(u.email) = LOWER(?) THEN 1 ELSE 2 END
             LIMIT 1`,

            [identifier, identifier, identifier, identifier, identifier]

        );


        // Check whether user exists
        if (users.length === 0) {
            return res.status(401).json({
                status: 'error',
                message: 'Invalid Staff ID/email or password.'
            });
        }

        const user = users[0];

        if (user.locked_until && new Date(user.locked_until).getTime() > Date.now()) {
            const secondsLeft = Math.ceil((new Date(user.locked_until).getTime() - Date.now()) / 1000);
            const minutesLeft = Math.max(1, Math.ceil(secondsLeft / 60));
            return res.status(423).json({
                status: 'error',
                message: `This account is temporarily locked. Try again in about ${minutesLeft} minute${minutesLeft === 1 ? '' : 's'}.`
            });
        }

        if (user.locked_until) {
            await db.promise().execute('UPDATE users SET failed_login_count = 0, locked_until = NULL WHERE user_id = ?', [user.user_id]);
            user.failed_login_count = 0;
            user.locked_until = null;
        }


        // Verify password
        const passwordMatch = await bcrypt.compare(
            password,
            user.password_hash
        );

        if (!passwordMatch) {
            const settings = getSettings();
            const nextFailures = Number(user.failed_login_count || 0) + 1;
            if (nextFailures >= Number(settings.max_login_attempts)) {
                await db.promise().execute(
                    `UPDATE users SET failed_login_count = 0,
                        locked_until = DATE_ADD(NOW(), INTERVAL ${Number(settings.lockout_minutes)} MINUTE)
                     WHERE user_id = ?`,
                    [user.user_id]
                );
                return res.status(423).json({
                    status: 'error',
                    message: `Too many failed sign-in attempts. This account is locked for ${settings.lockout_minutes} minutes.`
                });
            }
            await db.promise().execute('UPDATE users SET failed_login_count = ? WHERE user_id = ?', [nextFailures, user.user_id]);
            return res.status(401).json({
                status: 'error',
                message: 'Invalid Staff ID/email or password.'
            });
        }


        // Check account status
        if (user.account_status !== 'active') {
            return res.status(403).json({
                status: 'error',
                message: 'Your account is inactive.'
            });
        }

        if (!isAccountEmailVerified(user)) {
            return res.status(403).json({ status: 'error', message: 'Verify your university email before signing in. Enter your university email below to request a new verification link.' });
        }

        await db.promise().execute('UPDATE users SET failed_login_count = 0, locked_until = NULL WHERE user_id = ?', [user.user_id]);


        // Create a new session
        req.session.regenerate((error) => {

            if (error) {
                console.error('Session error:', error.message);

                return res.status(500).json({
                    status: 'error',
                    message: 'Unable to create login session.'
                });
            }


            // Store authenticated user information
            req.session.user = {
                userId: user.user_id,
                username: user.username,
                email: user.email,
                role: user.role,
                employeeId: user.employee_id,
                employeeCode: user.employee_code
            };
            req.session.rememberMe = rememberMe;
            req.session.cookie.maxAge = rememberMe
                ? 30 * 24 * 60 * 60 * 1000
                : getSettings().session_timeout_minutes * 60 * 1000;


            // Save session in MySQL
            req.session.save((saveError) => {

                if (saveError) {
                    console.error('Session save error:', saveError.message);

                    return res.status(500).json({
                        status: 'error',
                        message: 'Unable to save login session.'
                    });
                }

                return res.status(200).json({
                    status: 'success',
                    message: 'Login successful.',
                    user: req.session.user
                });

            });

        });

    } catch (error) {

        console.error('Login error:', error.message);

        return res.status(500).json({
            status: 'error',
            message: 'An internal server error occurred.'
        });

    }
};


// ========================================
// LOGOUT USER
// ========================================

const logoutUser = (req, res) => {

    req.session.destroy((error) => {

        if (error) {
            console.error('Logout error:', error.message);

            return res.status(500).json({
                status: 'error',
                message: 'Unable to log out.'
            });
        }

        res.clearCookie('aru.sid', {
            path: '/',
            httpOnly: true,
            sameSite: 'lax',
            secure: process.env.NODE_ENV === 'production'
        });

        return res.status(200).json({
            status: 'success',
            message: 'Logout successful.'
        });

    });
};


// ========================================
// EXPORT CONTROLLER FUNCTIONS
// ========================================

module.exports = {
    registerUser,
    verifyEmail,
    resendVerification,
    requestPasswordReset,
    resetPassword,
    getPasswordPolicy,
    loginUser,
    logoutUser
};
