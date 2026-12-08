'use strict';

const crypto = require('node:crypto');

function generateCspNonce() {
    return crypto.randomBytes(18).toString('base64');
}

function buildReportOnlyCsp(nonce) {
    if (typeof nonce !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(nonce)) {
        throw new TypeError('A valid response nonce is required.');
    }

    return [
        "default-src 'self'",
        "base-uri 'self'",
        "object-src 'none'",
        "frame-ancestors 'none'",
        "form-action 'self'",
        `script-src 'self' 'nonce-${nonce}'`,
        `style-src 'self' 'nonce-${nonce}' https://fonts.googleapis.com`,
        "font-src 'self' https://fonts.gstatic.com",
        "img-src 'self' data: blob:",
        "connect-src 'self'",
        'report-uri /_csp/report'
    ].join('; ');
}

function setReportOnlyCspHeader(response, nonce) {
    const policy = buildReportOnlyCsp(nonce);
    response.set('Content-Security-Policy-Report-Only', policy);
    return policy;
}

module.exports = { generateCspNonce, buildReportOnlyCsp, setReportOnlyCspHeader };
