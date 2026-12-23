'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const {
    isValidUniversityEmailSyntax,
    validateUniversityEmail,
    validateRequiredUniversityEmail,
    isRecipientNotFoundError,
    emailDeliveryFailureMessage,
    safeEmailDeliveryErrorCode
} = require('../src/services/universityEmail');
const {
    UNVERIFIED_EMAIL_STATUS,
    VERIFIED_EMAIL_STATUS,
    isAccountEmailVerified,
    createUnverifiedAccount,
    consumeEmailVerificationToken
} = require('../src/services/accountVerification');

test('university email syntax accepts normal addresses at the exact university domain', () => {
    assert.equal(isValidUniversityEmailSyntax('user.name+staff@arsiun.edu.et'), true);
    assert.equal(isValidUniversityEmailSyntax('USER@ARSIUN.EDU.ET'), true);
    assert.equal(isValidUniversityEmailSyntax(' user@arsiun.edu.et '), true);
});

test('university email syntax rejects malformed addresses and other domains', () => {
    for (const value of [
        '', 'user@@arsiun.edu.et', '.user@arsiun.edu.et',
        'user.@arsiun.edu.et', 'user..name@arsiun.edu.et', 'user@sub.arsiun.edu.et',
        'user@example.com', 'user @arsiun.edu.et', `${'a'.repeat(65)}@arsiun.edu.et`,
        `${'a'.repeat(141)}@arsiun.edu.et`
    ]) assert.equal(isValidUniversityEmailSyntax(value), false, value);
});

test('optional employee university email may be empty without a DNS lookup', async () => {
    const result = await validateUniversityEmail('', { optional: true, resolveMx: () => { throw new Error('must not run'); } });
    assert.deepEqual(result, { valid: true, skipped: true });
});

test('new employee creation rejects missing university email before DNS validation', async () => {
    for (const value of [undefined, null, '', '   ']) {
        const result = await validateRequiredUniversityEmail(value, { resolveMx: () => { throw new Error('must not run'); } });
        assert.equal(result.valid, false);
        assert.equal(result.status, 400);
        assert.equal(result.code, 'UNIVERSITY_EMAIL_REQUIRED');
        assert.equal(result.message, 'University email is required.');
    }
});

test('edit employee university email may remain empty for existing records', async () => {
    const result = await validateUniversityEmail('', { optional: true, resolveMx: () => { throw new Error('must not run'); } });
    assert.equal(result.valid, true);
    assert.equal(result.skipped, true);
});

test('MX lookup accepts a valid mail exchanger without asserting mailbox existence', async () => {
    let queriedDomain;
    const result = await validateUniversityEmail('user@arsiun.edu.et', {
        resolveMx: async domain => { queriedDomain = domain; return [{ exchange: 'mx1.arsiun.edu.et', priority: 10 }]; }
    });
    assert.equal(queriedDomain, 'arsiun.edu.et');
    assert.deepEqual(result, { valid: true, normalizedEmail: 'user@arsiun.edu.et' });
});

test('no MX records are reported as an invalid mail domain', async () => {
    const result = await validateUniversityEmail('user@arsiun.edu.et', { resolveMx: async () => [] });
    assert.equal(result.valid, false);
    assert.equal(result.status, 400);
    assert.equal(result.code, 'UNIVERSITY_EMAIL_DOMAIN_NO_MX');
});

test('DNS no-data response is reported as no MX records', async () => {
    const result = await validateUniversityEmail('user@arsiun.edu.et', {
        resolveMx: async () => { const error = new Error('no records'); error.code = 'ENODATA'; throw error; }
    });
    assert.equal(result.code, 'UNIVERSITY_EMAIL_DOMAIN_NO_MX');
    assert.equal(result.status, 400);
});

test('DNS timeout is retryable and is not reported as an invalid email', async () => {
    const result = await validateUniversityEmail('user@arsiun.edu.et', { resolveMx: () => new Promise(() => {}), timeoutMs: 5 });
    assert.equal(result.valid, false);
    assert.equal(result.status, 503);
    assert.equal(result.code, 'UNIVERSITY_EMAIL_DNS_UNAVAILABLE');
    assert.match(result.message, /try again shortly/i);
});

test('other DNS resolver failures are retryable', async () => {
    const result = await validateUniversityEmail('user@arsiun.edu.et', {
        resolveMx: async () => { const error = new Error('resolver unavailable'); error.code = 'ECONNREFUSED'; throw error; }
    });
    assert.equal(result.status, 503);
    assert.equal(result.code, 'UNIVERSITY_EMAIL_DNS_UNAVAILABLE');
});

test('550 5.1.10 RecipientNotFound receives the safe user-facing explanation', () => {
    const error = { code: 'EENVELOPE', responseCode: 550, response: '550 5.1.10 RecipientNotFound: mailbox unavailable' };
    assert.equal(isRecipientNotFoundError(error), true);
    assert.equal(safeEmailDeliveryErrorCode(error), 'SMTP_RECIPIENT_NOT_FOUND');
    const message = emailDeliveryFailureMessage(error, { accountCreated: true });
    assert.match(message, /incorrect, inactive, or not registered/i);
    assert.match(message, /remains unverified/i);
    assert.doesNotMatch(message, /mailbox unavailable|EENVELOPE|550/);
});

test('new account helper explicitly stores an unverified status', async () => {
    for (const role of ['staff', 'admin']) {
        let query;
        let values;
        const connection = { execute: async (sql, params) => { query = sql; values = params; return [{ insertId: 12 }, []]; } };
        await createUnverifiedAccount(connection, { username: 'user', email: 'user@arsiun.edu.et', passwordHash: 'opaque', role, employeeId: 9 });
        assert.match(query, /email_verified/);
        assert.equal(values[2], UNVERIFIED_EMAIL_STATUS);
    }
    assert.equal(UNVERIFIED_EMAIL_STATUS, 0);
});

test('login eligibility requires a verified email status', () => {
    assert.equal(isAccountEmailVerified({ email_verified: 0 }), false);
    assert.equal(isAccountEmailVerified({ email_verified: 1 }), true);
});

test('only a valid verification token lookup changes an account to verified', async () => {
    for (const [tokenFound, expectedVerified] of [[false, false], [true, true]]) {
        const calls = [];
        const connection = { execute: async (sql, params) => {
            calls.push({ sql, params });
            if (sql.startsWith('SELECT user_id')) return [tokenFound ? [{ user_id: 7 }] : [], []];
            return [{ affectedRows: 1 }, []];
        } };
        const result = await consumeEmailVerificationToken(connection, 'digest');
        assert.equal(result, tokenFound);
        const updates = calls.filter(call => call.sql.startsWith('UPDATE users'));
        assert.equal(updates.length, expectedVerified ? 1 : 0);
        if (expectedVerified) assert.equal(updates[0].params[0], VERIFIED_EMAIL_STATUS);
    }
});
