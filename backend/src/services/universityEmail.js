'use strict';

const dns = require('node:dns').promises;

const UNIVERSITY_DOMAIN = 'arsiun.edu.et';
const UNIVERSITY_EMAIL_PATTERN = /^[A-Z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[A-Z0-9!#$%&'*+/=?^_`{|}~-]+)*@arsiun\.edu\.et$/i;
const MAX_EMAIL_LENGTH = 150;
const DEFAULT_MX_TIMEOUT_MS = 5000;

function isValidUniversityEmailSyntax(value) {
    if (typeof value !== 'string') return false;
    const email = value.trim();
    if (!email || email.length > MAX_EMAIL_LENGTH) return false;
    const at = email.lastIndexOf('@');
    if (at < 1 || at > 64) return false;
    return UNIVERSITY_EMAIL_PATTERN.test(email);
}

function hasUsableMxRecords(records) {
    return Array.isArray(records) && records.some(record =>
        record && typeof record.exchange === 'string' && record.exchange.trim() !== '' && record.exchange.trim() !== '.' &&
        Number.isInteger(Number(record.priority)) && Number(record.priority) >= 0 && Number(record.priority) <= 65535
    );
}

async function resolveUniversityMx(resolveMx, timeoutMs) {
    let timeout;
    try {
        return await Promise.race([
            Promise.resolve().then(() => resolveMx(UNIVERSITY_DOMAIN)),
            new Promise((_, reject) => {
                timeout = setTimeout(() => {
                    const error = new Error('DNS lookup timed out.');
                    error.code = 'ETIMEOUT';
                    reject(error);
                }, timeoutMs);
            })
        ]);
    } finally {
        clearTimeout(timeout);
    }
}

async function validateUniversityEmail(value, { optional = false, resolveMx = dns.resolveMx, timeoutMs = DEFAULT_MX_TIMEOUT_MS } = {}) {
    const email = typeof value === 'string' ? value.trim() : '';
    if (optional && !email) return { valid: true, skipped: true };
    if (!isValidUniversityEmailSyntax(email)) {
        return {
            valid: false,
            status: 400,
            code: 'INVALID_UNIVERSITY_EMAIL',
            message: 'Enter a valid university email address ending in @arsiun.edu.et.'
        };
    }

    try {
        const records = await resolveUniversityMx(resolveMx, timeoutMs);
        if (!hasUsableMxRecords(records)) {
            return {
                valid: false,
                status: 400,
                code: 'UNIVERSITY_EMAIL_DOMAIN_NO_MX',
                message: 'The university email domain has no valid mail records. Check the address or contact Human Resources.'
            };
        }
        return { valid: true, normalizedEmail: email.toLowerCase() };
    } catch (error) {
        if (error?.code === 'ENODATA' || error?.code === 'ENOTFOUND') {
            return {
                valid: false,
                status: 400,
                code: 'UNIVERSITY_EMAIL_DOMAIN_NO_MX',
                message: 'The university email domain has no valid mail records. Check the address or contact Human Resources.'
            };
        }
        return {
            valid: false,
            status: 503,
            code: 'UNIVERSITY_EMAIL_DNS_UNAVAILABLE',
            message: 'We could not check the university email domain mail records right now. Please try again shortly.'
        };
    }
}

async function validateRequiredUniversityEmail(value, options = {}) {
    if (typeof value !== 'string' || !value.trim()) {
        return {
            valid: false,
            status: 400,
            code: 'UNIVERSITY_EMAIL_REQUIRED',
            message: 'University email is required.'
        };
    }
    return validateUniversityEmail(value, options);
}

function isRecipientNotFoundError(error) {
    const response = typeof error?.response === 'string' ? error.response : '';
    const message = typeof error?.message === 'string' ? error.message : '';
    return Number(error?.responseCode) === 550 && /5\.1\.10[\s:-]*recipientnotfound|recipientnotfound[\s:-]*5\.1\.10/i.test(`${response} ${message}`);
}

function emailDeliveryFailureMessage(error, { accountCreated = false } = {}) {
    const prefix = accountCreated ? 'The account was created and remains unverified, but the verification email was rejected. ' : 'The verification email was rejected. ';
    if (isRecipientNotFoundError(error)) {
        return `${prefix}The university email address may be incorrect, inactive, or not registered. Check it or contact Human Resources.`;
    }
    return `${accountCreated ? 'The account was created and remains unverified, but' : 'The'} email could not be sent right now. Please try again shortly or contact Human Resources.`;
}

function safeEmailDeliveryErrorCode(error) {
    return isRecipientNotFoundError(error) ? 'SMTP_RECIPIENT_NOT_FOUND' : 'EMAIL_DELIVERY_FAILED';
}

module.exports = {
    UNIVERSITY_DOMAIN,
    isValidUniversityEmailSyntax,
    validateUniversityEmail,
    validateRequiredUniversityEmail,
    isRecipientNotFoundError,
    emailDeliveryFailureMessage,
    safeEmailDeliveryErrorCode
};
