'use strict';

const SESSION_COOKIE_MAX_AGE_MS = 30 * 60 * 1000;
const SESSION_STORE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

function buildSessionStoreOptions() {
    return {
        createDatabaseTable: false,
        clearExpired: true,
        checkExpirationInterval: 15 * 60 * 1000,
        expiration: SESSION_STORE_MAX_AGE_MS,
        endConnectionOnClose: false
    };
}

function buildSessionOptions({ store, secret, nodeEnv = process.env.NODE_ENV }) {
    return {
        name: 'aru.sid',
        store,
        secret,
        resave: false,
        saveUninitialized: false,
        cookie: {
            httpOnly: true,
            sameSite: 'lax',
            secure: nodeEnv === 'production',
            maxAge: SESSION_COOKIE_MAX_AGE_MS
        }
    };
}

function createPersistentSessionStore(Store, databasePool) {
    return new Store(buildSessionStoreOptions(), databasePool);
}

module.exports = {
    SESSION_COOKIE_MAX_AGE_MS,
    SESSION_STORE_MAX_AGE_MS,
    buildSessionOptions,
    buildSessionStoreOptions,
    createPersistentSessionStore
};
