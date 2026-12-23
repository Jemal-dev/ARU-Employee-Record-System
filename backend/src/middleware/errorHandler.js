'use strict';

function validStatus(value) {
    return Number.isInteger(value) && value >= 400 && value <= 599;
}

function safeToken(value, fallback) {
    return typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value)
        ? value
        : fallback;
}

function responseMessage(status) {
    if (status === 401) return 'Authentication required.';
    if (status === 403) return 'Request was not authorized.';
    if (status === 404) return 'Not found.';
    if (status === 413) return 'Request body is too large.';
    if (status === 415) return 'Unsupported request content.';
    if (status < 500) return 'The request could not be processed.';
    return 'An internal error occurred.';
}

function errorHandler(error, req, res, next) {
    if (res.headersSent) return next(error);

    const candidateStatus = error?.statusCode ?? error?.status;
    const status = validStatus(candidateStatus) ? candidateStatus : 500;
    const diagnostic = {
        status,
        method: safeToken(req.method, 'UNKNOWN'),
        route: safeToken(req.route?.path, safeToken(req.baseUrl, 'unmatched')),
        code: safeToken(error?.code, safeToken(error?.name, 'Error'))
    };

    // Never log error.message, stack, query, request body, or credentials.
    console.error('Request failed', JSON.stringify(diagnostic));

    const message = responseMessage(status);
    if (req.path?.startsWith('/api/')) {
        return res.status(status).json({ status: 'error', message });
    }
    return res.status(status).type('text/plain').send(message);
}

module.exports = { errorHandler };
