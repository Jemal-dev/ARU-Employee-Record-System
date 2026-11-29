const crypto = require('node:crypto');

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function issueCsrfToken(req, res) {
    if (!req.session) return res.sendStatus(503);
    if (!req.session.csrfToken) req.session.csrfToken = crypto.randomBytes(32).toString('hex');
    res.set('Cache-Control', 'no-store');
    res.set('Vary', 'Cookie');
    return res.json({ csrfToken: req.session.csrfToken });
}

function requireCsrfToken(req, res, next) {
    if (SAFE_METHODS.has(req.method)) return next();

    const expected = req.session?.csrfToken;
    const supplied = req.get('X-CSRF-Token');
    if (typeof expected !== 'string' || typeof supplied !== 'string' ||
        !/^[a-f0-9]{64}$/i.test(supplied)) {
        return res.status(403).json({ status: 'error', message: 'Request verification failed. Reload the page and try again.' });
    }

    const expectedBytes = Buffer.from(expected, 'hex');
    const suppliedBytes = Buffer.from(supplied, 'hex');
    if (expectedBytes.length !== suppliedBytes.length || !crypto.timingSafeEqual(expectedBytes, suppliedBytes)) {
        return res.status(403).json({ status: 'error', message: 'Request verification failed. Reload the page and try again.' });
    }
    return next();
}

module.exports = { issueCsrfToken, requireCsrfToken };
