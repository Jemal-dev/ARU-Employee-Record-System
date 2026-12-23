'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const test = require('node:test');
const tls = require('node:tls');

const { buildDatabaseTlsOptions } = require('../src/config/databaseTls');
const {
    SESSION_COOKIE_MAX_AGE_MS,
    SESSION_STORE_MAX_AGE_MS,
    buildSessionOptions,
    buildSessionStoreOptions,
    createPersistentSessionStore
} = require('../src/config/sessionConfig');
const { errorHandler } = require('../src/middleware/errorHandler');
const { requireLogin, requireRole } = require('../src/middleware/authMiddleware');
const { requirePageRole } = require('../src/middleware/pageAccess');
const { issueCsrfToken, requireCsrfToken } = require('../src/middleware/csrfProtection');
const { addNonceToInlineResources } = require('../src/utils/nonceHtml');
const { generateCspNonce, setReportOnlyCspHeader } = require('../src/utils/cspPolicy');
const { sanitizeCspReport } = require('../src/utils/cspReport');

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

test('production database TLS uses trusted roots when no CA is configured', () => {
    const options = buildDatabaseTlsOptions({ nodeEnv: 'production', ca: '' });

    assert.equal(options.ca, undefined);
    assert.equal(options.rejectUnauthorized, true);
    assert.equal(options.verifyIdentity, true);
    assert.doesNotThrow(() => tls.createSecureContext(options));
});

test('production database TLS preserves custom CA validation and verification', () => {
    const rootCa = tls.rootCertificates[0];
    const escapedCa = rootCa.replace(/\n/g, '\\n');
    const options = buildDatabaseTlsOptions({ nodeEnv: 'production', ca: escapedCa });

    assert.equal(options.ca, rootCa);
    assert.equal(options.rejectUnauthorized, true);
    assert.equal(options.verifyIdentity, true);
    assert.equal(buildDatabaseTlsOptions({ nodeEnv: 'development', ca: '' }), undefined);
    assert.throws(
        () => buildDatabaseTlsOptions({ nodeEnv: 'production', ca: 'not-a-certificate' }),
        /valid PEM certificate authority/
    );
});

test('production startup allows omitted DB_SSL_CA while keeping other database settings required', () => {
    const env = {
        ...process.env,
        NODE_ENV: 'production',
        DB_HOST: 'tidb.example.test',
        DB_PORT: '4000',
        DB_USER: 'test-user',
        DB_PASSWORD: 'test-password',
        DB_NAME: 'test-database',
        SESSION_SECRET: 'test-only-session-secret-with-at-least-32-characters',
        APP_ORIGIN: 'https://aru.example.test'
    };
    delete env.DB_SSL_CA;

    const result = spawnSync(process.execPath, ['-e', "require('./server'); process.exit(0)"], {
        cwd: path.join(__dirname, '..'),
        env,
        encoding: 'utf8'
    });

    assert.equal(result.status, 0, result.error?.message || result.stderr);

    delete env.DB_PASSWORD;
    const missingRequiredResult = spawnSync(process.execPath, ['-e', "require('./server'); process.exit(0)"], {
        cwd: path.join(__dirname, '..'),
        env,
        encoding: 'utf8'
    });
    assert.notEqual(missingRequiredResult.status, 0);
    assert.match(missingRequiredResult.stderr, /DB_PASSWORD/);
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

test('HTML nonce preparation marks inline scripts and styles without changing external assets', () => {
    const nonce = 'YWJjMTIzK2RlbW8=';
    const html = '<script>run()</script><script src="/app.js"></script><style>body{color:red}</style>';
    const prepared = addNonceToInlineResources(html, nonce);

    assert.equal(prepared, '<script nonce="YWJjMTIzK2RlbW8=">run()</script><script src="/app.js" nonce="YWJjMTIzK2RlbW8="></script><style nonce="YWJjMTIzK2RlbW8=">body{color:red}</style>');
    assert.throws(() => addNonceToInlineResources(html, 'invalid nonce'), /valid response nonce/);
});

test('each CSP response nonce is cryptographically random and report-only policy is nonce-bound', () => {
    const firstNonce = generateCspNonce();
    const secondNonce = generateCspNonce();
    const headers = {};
    const response = { set(name, value) { headers[name] = value; return this; } };

    assert.match(firstNonce, /^[A-Za-z0-9+/]+={0,2}$/);
    assert.notEqual(firstNonce, secondNonce);
    setReportOnlyCspHeader(response, firstNonce);

    assert.ok(headers['Content-Security-Policy-Report-Only'].includes(`'nonce-${firstNonce}'`));
    assert.match(headers['Content-Security-Policy-Report-Only'], /default-src 'self'/);
    assert.match(headers['Content-Security-Policy-Report-Only'], /object-src 'none'/);
    assert.match(headers['Content-Security-Policy-Report-Only'], /img-src 'self' data: blob:/);
    assert.match(headers['Content-Security-Policy-Report-Only'], /report-uri \/_csp\/report/);
    assert.doesNotMatch(headers['Content-Security-Policy-Report-Only'], /unsafe-(?:inline|eval)/);
    assert.equal(headers['Content-Security-Policy'], undefined);
});

test('CSP report logging strips query secrets and omits untrusted report samples', () => {
    const report = sanitizeCspReport({
        'csp-report': {
            'document-uri': 'https://aru.example/reset-password.html?token=private-token',
            'blocked-uri': 'https://third-party.example/script.js?key=private-key',
            'effective-directive': 'script-src',
            'source-file': 'https://aru.example/pages/reports.html?session=private',
            'script-sample': 'private inline script content'
        }
    });

    assert.deepEqual(report, {
        documentUri: 'https://aru.example/reset-password.html',
        blockedUri: 'https://third-party.example/script.js',
        sourceFile: 'https://aru.example/pages/reports.html',
        effectiveDirective: 'script-src'
    });
    assert.equal(sanitizeCspReport({ unexpected: 'payload' }), null);
});
