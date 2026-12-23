'use strict';

function stringField(value, maxLength = 160) {
    if (typeof value !== 'string' && typeof value !== 'number') return undefined;
    return String(value).replace(/[\u0000-\u001f\u007f]/g, '').slice(0, maxLength);
}

function sanitizeUri(value) {
    const uri = stringField(value, 2048);
    if (!uri) return undefined;
    if (/^(?:inline|eval|wasm-eval)$/i.test(uri)) return uri;
    if (/^data:/i.test(uri)) return 'data:';
    if (/^blob:/i.test(uri)) return 'blob:';

    try {
        const parsed = new URL(uri);
        return `${parsed.origin}${parsed.pathname}`.slice(0, 512);
    } catch {
        return uri.split(/[?#]/, 1)[0].slice(0, 512);
    }
}

function pick(report, ...keys) {
    for (const key of keys) {
        if (report && report[key] !== undefined && report[key] !== null) return report[key];
    }
    return undefined;
}

function safeDirective(value) {
    const directive = stringField(value, 80);
    return directive && /^[A-Za-z0-9-]+$/.test(directive) ? directive : undefined;
}

function sanitizeCspReport(payload) {
    const envelope = Array.isArray(payload)
        ? payload.find(item => item && (item.type === 'csp-violation' || item.body))
        : payload;
    if (!envelope || typeof envelope !== 'object') return null;

    const report = envelope['csp-report'] || envelope.body || envelope;
    if (!report || typeof report !== 'object' || Array.isArray(report)) return null;

    const record = {
        documentUri: sanitizeUri(pick(report, 'document-uri', 'documentURL', 'documentUri')),
        blockedUri: sanitizeUri(pick(report, 'blocked-uri', 'blockedURL', 'blockedUri')),
        sourceFile: sanitizeUri(pick(report, 'source-file', 'sourceFile')),
        effectiveDirective: safeDirective(pick(report, 'effective-directive', 'effectiveDirective')),
        violatedDirective: safeDirective(pick(report, 'violated-directive', 'violatedDirective')),
        disposition: safeDirective(pick(report, 'disposition')),
        lineNumber: Number.isSafeInteger(Number(pick(report, 'line-number', 'lineNumber')))
            ? Number(pick(report, 'line-number', 'lineNumber'))
            : undefined,
        columnNumber: Number.isSafeInteger(Number(pick(report, 'column-number', 'columnNumber')))
            ? Number(pick(report, 'column-number', 'columnNumber'))
            : undefined,
        statusCode: Number.isSafeInteger(Number(pick(report, 'status-code', 'statusCode')))
            ? Number(pick(report, 'status-code', 'statusCode'))
            : undefined
    };

    for (const key of Object.keys(record)) {
        if (record[key] === undefined || record[key] === '') delete record[key];
    }
    return Object.keys(record).length ? record : null;
}

module.exports = { sanitizeCspReport };
