'use strict';

class ConfigurationError extends Error {
    constructor(message) {
        super(message);
        this.name = 'ConfigurationError';
    }
}

function configurationError(message) {
    return new ConfigurationError(message);
}

function requiredValue(env, name, { allowEmpty = false } = {}) {
    const value = env[name];
    if (value === undefined || (!allowEmpty && value === '')) {
        throw configurationError(`Missing required configuration: ${name}.`);
    }
    return value;
}

function portValue(value, name) {
    if (typeof value !== 'string' || !/^\d+$/.test(value)) {
        throw configurationError(`${name} must be a whole-number port from 1 to 65535.`);
    }
    const port = Number(value);
    if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
        throw configurationError(`${name} must be a whole-number port from 1 to 65535.`);
    }
    return port;
}

function nonNegativeInteger(value, name) {
    if (typeof value !== 'string' || !/^\d+$/.test(value)) {
        throw configurationError(`${name} must be a non-negative whole number.`);
    }
    const number = Number(value);
    if (!Number.isSafeInteger(number)) throw configurationError(`${name} must be a non-negative whole number.`);
    return number;
}

function validateRuntimeConfig(env = process.env) {
    const nodeEnv = env.NODE_ENV === undefined ? 'development' : env.NODE_ENV;
    if (!['development', 'production', 'test'].includes(nodeEnv)) {
        throw configurationError('NODE_ENV must be development, production, or test.');
    }
    const isProduction = nodeEnv === 'production';
    const port = env.PORT === undefined ? 5000 : portValue(env.PORT, 'PORT');
    const databaseHost = env.DB_HOST === undefined && !isProduction
        ? '127.0.0.1'
        : requiredValue(env, 'DB_HOST');
    const databasePort = env.DB_PORT === undefined && !isProduction
        ? 3306
        : portValue(requiredValue(env, 'DB_PORT'), 'DB_PORT');
    const databaseUser = requiredValue(env, 'DB_USER');
    const databaseName = requiredValue(env, 'DB_NAME');

    if (isProduction) requiredValue(env, 'DB_PASSWORD');
    else if (env.DB_PASSWORD === undefined) throw configurationError('Missing required configuration: DB_PASSWORD (an empty value is allowed for local development).');

    const sessionSecret = requiredValue(env, 'SESSION_SECRET');
    if (Buffer.byteLength(sessionSecret, 'utf8') < 32) {
        throw configurationError('SESSION_SECRET must contain at least 32 characters.');
    }

    const proxyHops = env.TRUST_PROXY_HOPS === undefined
        ? (env.VERCEL ? 1 : 0)
        : nonNegativeInteger(env.TRUST_PROXY_HOPS, 'TRUST_PROXY_HOPS');

    if (env.SMTP_PORT !== undefined && env.SMTP_PORT !== '') portValue(env.SMTP_PORT, 'SMTP_PORT');

    let appOrigin;
    if (env.APP_ORIGIN === undefined && !isProduction) {
        appOrigin = `http://localhost:${port}`;
    } else {
        const configuredOrigin = requiredValue(env, 'APP_ORIGIN');
        try {
            const parsed = new URL(configuredOrigin);
            if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password ||
                parsed.pathname !== '/' || parsed.search || parsed.hash) {
                throw new Error();
            }
            appOrigin = parsed.origin;
        } catch {
            throw configurationError('APP_ORIGIN must be a valid HTTP or HTTPS origin.');
        }
        if (isProduction && !appOrigin.startsWith('https://')) {
            throw configurationError('APP_ORIGIN must use HTTPS in production.');
        }
    }

    return {
        isProduction,
        port,
        databaseHost,
        databasePort,
        databaseUser,
        databaseName,
        trustProxyHops: proxyHops,
        appOrigin
    };
}

module.exports = { ConfigurationError, validateRuntimeConfig };
