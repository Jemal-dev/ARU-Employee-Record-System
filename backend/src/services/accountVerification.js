'use strict';

const UNVERIFIED_EMAIL_STATUS = 0;
const VERIFIED_EMAIL_STATUS = 1;

function isAccountEmailVerified(user) {
    return Number(user?.email_verified) === VERIFIED_EMAIL_STATUS;
}

async function createUnverifiedAccount(connection, { username, email, passwordHash, role, employeeId }) {
    return connection.execute(
        `INSERT INTO users (username, email, email_verified, password_hash, role, employee_id)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [username, email, UNVERIFIED_EMAIL_STATUS, passwordHash, role, employeeId]
    );
}

async function consumeEmailVerificationToken(connection, tokenHash) {
    const [rows] = await connection.execute(
        `SELECT user_id FROM auth_email_tokens
         WHERE token_hash = ? AND purpose = 'verify_email' AND expires_at > NOW() LIMIT 1 FOR UPDATE`,
        [tokenHash]
    );
    if (!rows.length) return false;
    await connection.execute('UPDATE users SET email_verified = ? WHERE user_id = ?', [VERIFIED_EMAIL_STATUS, rows[0].user_id]);
    await connection.execute('DELETE FROM auth_email_tokens WHERE token_hash = ?', [tokenHash]);
    return true;
}

module.exports = { UNVERIFIED_EMAIL_STATUS, VERIFIED_EMAIL_STATUS, isAccountEmailVerified, createUnverifiedAccount, consumeEmailVerificationToken };
