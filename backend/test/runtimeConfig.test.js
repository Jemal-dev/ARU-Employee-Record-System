'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { validateRuntimeConfig } = require('../src/config/runtimeConfig');

function validEnvironment(overrides = {}) {
    return {
        NODE_ENV: 'development',
        DB_HOST: '127.0.0.1',
        DB_PORT: '3306',
        DB_USER: 'local-test-user',
        DB_PASSWORD: '',
        DB_NAME: 'aru_test',
        SESSION_SECRET: 'test-only-secret-with-at-least-32-characters',
        ...overrides
    };
}

test('development configuration preserves local defaults and permits an empty local DB password', () => {
    const config = validateRuntimeConfig(validEnvironment());
    assert.equal(config.port, 5000);
    assert.equal(config.databaseHost, '127.0.0.1');
    assert.equal(config.databasePort, 3306);
    assert.equal(config.trustProxyHops, 0);
    assert.equal(config.appOrigin, 'http://localhost:5000');
    assert.equal(config.isProduction, false);
});

test('missing required configuration is reported without including values', () => {
    const env = validEnvironment();
    delete env.DB_NAME;
    assert.throws(() => validateRuntimeConfig(env), /Missing required configuration: DB_NAME/);
});

test('development rejects missing database password setting but allows an explicit empty password', () => {
    const env = validEnvironment();
    delete env.DB_PASSWORD;
    assert.throws(() => validateRuntimeConfig(env), /DB_PASSWORD/);
    assert.doesNotThrow(() => validateRuntimeConfig(validEnvironment({ DB_PASSWORD: '' })));
});

test('PORT, DB_PORT and optional SMTP_PORT must be numeric ports from 1 through 65535', () => {
    for (const [name, value] of [['PORT', '0'], ['PORT', '65536'], ['PORT', 'abc'], ['DB_PORT', '0'], ['DB_PORT', '3306.5'], ['SMTP_PORT', '65536']]) {
        assert.throws(() => validateRuntimeConfig(validEnvironment({ [name]: value })), new RegExp(name));
    }
    assert.equal(validateRuntimeConfig(validEnvironment({ PORT: '8080', DB_PORT: '3307', SMTP_PORT: '587' })).port, 8080);
});

test('proxy hop count must be a non-negative whole number and explicit empty values are invalid', () => {
    assert.throws(() => validateRuntimeConfig(validEnvironment({ TRUST_PROXY_HOPS: '-1' })), /TRUST_PROXY_HOPS/);
    assert.throws(() => validateRuntimeConfig(validEnvironment({ TRUST_PROXY_HOPS: '' })), /TRUST_PROXY_HOPS/);
    assert.equal(validateRuntimeConfig(validEnvironment({ TRUST_PROXY_HOPS: '2' })).trustProxyHops, 2);
});

test('production requires DB password and HTTPS APP_ORIGIN and validates its required settings', () => {
    const base = validEnvironment({ NODE_ENV: 'production', DB_PASSWORD: 'test-only-password', APP_ORIGIN: 'https://aru.example.test' });
    assert.equal(validateRuntimeConfig(base).appOrigin, 'https://aru.example.test');
    assert.throws(() => validateRuntimeConfig({ ...base, DB_PASSWORD: '' }), /DB_PASSWORD/);
    const missingProductionSetting = { ...base };
    delete missingProductionSetting.DB_USER;
    assert.throws(() => validateRuntimeConfig(missingProductionSetting), /DB_USER/);
    assert.throws(() => validateRuntimeConfig({ ...base, APP_ORIGIN: 'http://aru.example.test' }), /HTTPS/);
    assert.throws(() => validateRuntimeConfig({ ...base, SESSION_SECRET: 'short' }), /SESSION_SECRET/);
});

test('development accepts HTTP origin but rejects malformed or non-origin APP_ORIGIN values', () => {
    assert.equal(validateRuntimeConfig(validEnvironment({ APP_ORIGIN: 'http://localhost:5000' })).appOrigin, 'http://localhost:5000');
    assert.throws(() => validateRuntimeConfig(validEnvironment({ APP_ORIGIN: 'not a URL' })), /APP_ORIGIN/);
    assert.throws(() => validateRuntimeConfig(validEnvironment({ APP_ORIGIN: 'http://localhost:5000/path' })), /APP_ORIGIN/);
    assert.equal(validateRuntimeConfig(validEnvironment({ APP_ORIGIN: 'https://aru.example.test:443/' })).appOrigin, 'https://aru.example.test');
    assert.throws(() => validateRuntimeConfig(validEnvironment({ NODE_ENV: 'staging' })), /NODE_ENV/);
});
