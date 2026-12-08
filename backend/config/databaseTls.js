'use strict';

const tls = require('node:tls');

function buildDatabaseTlsOptions({ nodeEnv = process.env.NODE_ENV, ca = process.env.DB_SSL_CA } = {}) {
    if (!ca) {
        if (nodeEnv === 'production') {
            return {
                rejectUnauthorized: true,
                verifyIdentity: true
            };
        }
        return undefined;
    }

    const certificateAuthority = String(ca).replace(/\\n/g, '\n').trim();
    const certificateBlocks = certificateAuthority.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g);
    if (!certificateBlocks || certificateAuthority.replace(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g, '').trim()) {
        throw new Error('DB_SSL_CA must contain a valid PEM certificate authority.');
    }
    try {
        tls.createSecureContext({ ca: certificateAuthority });
    } catch {
        throw new Error('DB_SSL_CA must contain a valid PEM certificate authority.');
    }

    return {
        ca: certificateAuthority,
        rejectUnauthorized: true,
        verifyIdentity: true
    };
}

module.exports = { buildDatabaseTlsOptions };
