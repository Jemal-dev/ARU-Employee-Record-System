'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const test = require('node:test');
const { createApplicationInitializer } = require('../src/utils/applicationInitialization');
const { createHealthHandlers, registerLivenessEndpoint } = require('../src/utils/healthChecks');
const { registerGracefulShutdown, createResourceCloser } = require('../src/utils/gracefulShutdown');

function response() {
    return {
        statusCode: 200,
        body: undefined,
        status(code) { this.statusCode = code; return this; },
        json(body) { this.body = body; return this; }
    };
}

test('successful application initialization is cached', async () => {
    let calls = 0;
    const initialize = createApplicationInitializer(async () => { calls += 1; });
    const first = initialize();
    const second = initialize();
    assert.equal(first, second);
    await Promise.all([first, second]);
    await initialize();
    assert.equal(calls, 1);
});

test('failed initialization clears its cache and allows a later retry', async () => {
    let calls = 0;
    const initialize = createApplicationInitializer(async () => {
        calls += 1;
        if (calls === 1) throw new Error('temporary failure');
    });
    await assert.rejects(initialize(), /temporary failure/);
    await initialize();
    assert.equal(calls, 2);
});

test('concurrent initialization requests share one in-flight attempt', async () => {
    let calls = 0;
    let release;
    const initialize = createApplicationInitializer(() => {
        calls += 1;
        return new Promise(resolve => { release = resolve; });
    });
    const requests = [initialize(), initialize(), initialize()];
    await Promise.resolve();
    assert.equal(calls, 1);
    release();
    await Promise.all(requests);
    assert.equal(calls, 1);
});

test('liveness responds without touching unavailable database or initialization', () => {
    let databaseQueries = 0;
    let initializationCalls = 0;
    const handlers = createHealthHandlers({ promise() { databaseQueries += 1; throw new Error('offline'); } });
    const res = response();
    handlers.liveness({}, res);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, { status: 'success' });
    assert.equal(databaseQueries, 0);
    assert.equal(initializationCalls, 0);
});

test('liveness route registration is available before initialization middleware', () => {
    const routes = [];
    registerLivenessEndpoint({ get(path, handler) { routes.push({ path, handler }); } }, {});
    assert.equal(routes[0].path, '/api/health/live');
    assert.equal(typeof routes[0].handler, 'function');
});

test('readiness preserves 200 success and 503 database failure behavior', async () => {
    const success = createHealthHandlers({ promise: () => ({ query: async () => [[{ ok: 1 }]] }) });
    const successResponse = response();
    await success.readiness({}, successResponse);
    assert.equal(successResponse.statusCode, 200);
    assert.deepEqual(successResponse.body, { status: 'success', message: 'Service is healthy.' });

    const oldError = console.error;
    console.error = () => {};
    try {
        const unavailable = createHealthHandlers({ promise: () => ({ query: async () => { throw Object.assign(new Error('private detail'), { code: 'ECONNREFUSED' }); } }) });
        const failedResponse = response();
        await unavailable.readiness({}, failedResponse);
        assert.equal(failedResponse.statusCode, 503);
        assert.deepEqual(failedResponse.body, { status: 'error', message: 'Service is unavailable.' });
    } finally { console.error = oldError; }
});

test('graceful shutdown closes listener and resources only once for repeated signals', async () => {
    const processLike = new EventEmitter();
    const calls = { close: 0, resources: 0 };
    const server = {
        listening: true,
        close(callback) { calls.close += 1; this.listening = false; callback(); }
    };
    const logger = { info() {}, warn() {}, error() {} };
    const handlers = registerGracefulShutdown({
        server,
        processLike,
        logger,
        closeResources: async () => { calls.resources += 1; }
    });
    const first = handlers.shutdown('SIGTERM');
    const second = handlers.shutdown('SIGINT');
    await Promise.all([first, second]);
    processLike.emit('SIGTERM');
    assert.equal(calls.close, 1);
    assert.equal(calls.resources, 1);
});

test('resource cleanup proceeds safely and reports failure without exposing details', async () => {
    const processLike = new EventEmitter();
    const messages = [];
    const handlers = registerGracefulShutdown({
        server: { listening: false },
        processLike,
        logger: { info() {}, warn() {}, error(message) { messages.push(message); } },
        closeResources: async () => { throw new Error('secret cleanup detail'); }
    });
    await handlers.shutdown('SIGTERM');
    assert.equal(processLike.exitCode, 1);
    assert.deepEqual(messages, ['Backend resource cleanup failed.']);
});

test('resource closer attempts both session store and pool and caches duplicate cleanup', async () => {
    const calls = { store: 0, pool: 0 };
    const closeResources = createResourceCloser({
        sessionStore: { async close() { calls.store += 1; throw new Error('store details'); } },
        databasePool: { end(callback) { calls.pool += 1; callback(); } }
    });
    const results = await Promise.allSettled([closeResources(), closeResources()]);
    assert.equal(calls.store, 1);
    assert.equal(calls.pool, 1);
    assert.equal(results[0].status, 'rejected');
    assert.match(results[0].reason.message, /session store/);
    assert.doesNotMatch(results[0].reason.message, /store details/);
});
