'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const tls = require('node:tls');

const { buildDatabaseTlsOptions } = require('../config/databaseTls');
const {
    SESSION_COOKIE_MAX_AGE_MS,
    SESSION_STORE_MAX_AGE_MS,
    buildSessionOptions,
    buildSessionStoreOptions,
    createPersistentSessionStore
} = require('../config/sessionConfig');
const { errorHandler } = require('../middleware/errorHandler');
const { requireLogin, requireRole } = require('../middleware/authMiddleware');
const { requirePageRole } = require('../middleware/pageAccess');
const { issueCsrfToken, requireCsrfToken } = require('../middleware/csrfProtection');

function mockResponse() {
    return {
        statusCode: 200,
        body: undefined,
        contentType: undefined,
        redirectTo: undefined,
        status(code) { this.statusCode = code; return this; },
        json(body) { this.body = body; return this; },
        type(value) { this.contentType = value; return this; },
        send(body) { this.body = body; return this; },
        redirect(path) { this.redirectTo = path; return this; }
    };
}

test('production database TLS requires a valid CA and verifies chain and host identity', () => {
    const rootCa = tls.rootCertificates[0];
    const escapedCa = rootCa.replace(/\n/g, '\\n');
    const options = buildDatabaseTlsOptions({ nodeEnv: 'production', ca: escapedCa });

    assert.equal(options.ca, rootCa);
    assert.equal(options.rejectUnauthorized, true);
    assert.equal(options.verifyIdentity, true);
    assert.equal(buildDatabaseTlsOptions({ nodeEnv: 'development', ca: '' }), undefined);
    assert.throws(
        () => buildDatabaseTlsOptions({ nodeEnv: 'production', ca: '' }),
        /DB_SSL_CA is required/
    );
    assert.throws(
        () => buildDatabaseTlsOptions({ nodeEnv: 'production', ca: 'not-a-certificate' }),
        /valid PEM certificate authority/
    );
});

test('session store uses the shared pool and requires a pre-created table', () => {
    const pool = { marker: 'same tls-enabled mysql2 pool' };
    class FakeStore {
        constructor(options, connection) { this.options = options; this.connection = connection; }
    }
    const store = createPersistentSessionStore(FakeStore, pool);

    assert.equal(store.connection, pool);
    assert.equal(store.options.createDatabaseTable, false);
    assert.equal(store.options.clearExpired, true);
    assert.equal(store.options.expiration, SESSION_STORE_MAX_AGE_MS);
    assert.equal(store.options.endConnectionOnClose, false);
    assert.equal(buildSessionStoreOptions().checkExpirationInterval, 15 * 60 * 1000);
});

test('session cookie keeps existing timeout and enables HTTPS-only production cookies', () => {
    const store = {};
    const production = buildSessionOptions({ store, secret: 'test-only-secret', nodeEnv: 'production' });
    const development = buildSessionOptions({ store, secret: 'test-only-secret', nodeEnv: 'development' });

    assert.equal(production.store, store);
    assert.equal(production.resave, false);
    assert.equal(production.saveUninitialized, false);
    assert.equal(production.name, 'aru.sid');
    assert.equal(production.cookie.httpOnly, true);
    assert.equal(production.cookie.sameSite, 'lax');
    assert.equal(production.cookie.secure, true);
    assert.equal(production.cookie.maxAge, SESSION_COOKIE_MAX_AGE_MS);
    assert.equal(development.cookie.secure, false);
});

test('central error handler preserves status and does not reveal error details', () => {
    const originalError = console.error;
    const logLines = [];
    console.error = (...parts) => logLines.push(parts.join(' '));
    try {
        const req = { method: 'GET', route: { path: '/private' }, baseUrl: '/api', path: '/api/private' };
        const res = mockResponse();
        const secretDiagnostic = 'database password and SQL stack must stay private';
        errorHandler(Object.assign(new Error(secretDiagnostic), {
            status: 500,
            code: 'ER_ACCESS_DENIED_ERROR',
            stack: secretDiagnostic
        }), req, res, () => assert.fail('next should not be called'));

        assert.equal(res.statusCode, 500);
        assert.deepEqual(res.body, { status: 'error', message: 'An internal error occurred.' });
        assert.equal(logLines.length, 1);
        assert.match(logLines[0], /ER_ACCESS_DENIED_ERROR/);
        assert.doesNotMatch(logLines[0], /database password|SQL stack|must stay private/);
    } finally {
        console.error = originalError;
    }
});

test('central error handler returns appropriate client status without message leakage', () => {
    const req = { method: 'POST', baseUrl: '/api', path: '/api/upload' };
    const res = mockResponse();
    errorHandler(Object.assign(new Error('parser details'), { statusCode: 413 }), req, res, () => {});
    assert.equal(res.statusCode, 413);
    assert.deepEqual(res.body, { status: 'error', message: 'Request body is too large.' });
});

test('CSRF middleware allows safe methods, validates session tokens, and rejects missing tokens', () => {
    let nextCalled = false;
    requireCsrfToken({ method: 'GET' }, mockResponse(), () => { nextCalled = true; });
    assert.equal(nextCalled, true);

    const token = 'a'.repeat(64);
    const validResponse = mockResponse();
    requireCsrfToken({
        method: 'POST', session: { csrfToken: token }, get: () => token
    }, validResponse, () => { nextCalled = true; });
    assert.equal(nextCalled, true);

    const invalidResponse = mockResponse();
    requireCsrfToken({ method: 'DELETE', session: {}, get: () => undefined }, invalidResponse, () => {});
    assert.equal(invalidResponse.statusCode, 403);
});

test('CSRF token issuance is session-bound and not cacheable', () => {
    const req = { session: {} };
    const res = mockResponse();
    res.headers = {};
    res.set = (name, value) => { res.headers[name] = value; return res; };
    issueCsrfToken(req, res);
    assert.match(req.session.csrfToken, /^[a-f0-9]{64}$/);
    assert.equal(res.headers['Cache-Control'], 'no-store');
    assert.equal(res.body.csrfToken, req.session.csrfToken);
});

test('authentication middleware distinguishes unauthenticated and disallowed roles', () => {
    const anonymousResponse = mockResponse();
    requireLogin({ session: null }, anonymousResponse, () => {});
    assert.equal(anonymousResponse.statusCode, 401);

    const staffResponse = mockResponse();
    requireRole('admin')({ session: { user: { role: 'staff' } } }, staffResponse, () => {});
    assert.equal(staffResponse.statusCode, 403);

    let adminAllowed = false;
    requireRole('admin')({ session: { user: { role: 'admin' } } }, mockResponse(), () => { adminAllowed = true; });
    assert.equal(adminAllowed, true);
});

test('page authorization redirects anonymous and staff users away from admin pages', () => {
    const anonymousResponse = mockResponse();
    requirePageRole('admin')({ session: null }, anonymousResponse, () => {});
    assert.equal(anonymousResponse.redirectTo, '/login.html');

    const staffResponse = mockResponse();
    requirePageRole('admin')({ session: { user: { role: 'staff' } } }, staffResponse, () => {});
    assert.equal(staffResponse.redirectTo, '/staff-dashboard.html');

    let adminAllowed = false;
    requirePageRole('admin')({ session: { user: { role: 'admin' } } }, mockResponse(), () => { adminAllowed = true; });
    assert.equal(adminAllowed, true);
});
