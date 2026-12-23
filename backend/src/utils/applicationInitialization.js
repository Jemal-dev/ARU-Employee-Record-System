'use strict';

function createApplicationInitializer(initialize) {
    let initializationPromise;

    return function initializeApplication() {
        if (!initializationPromise) {
            const attempt = Promise.resolve().then(initialize);
            initializationPromise = attempt.catch(error => {
                initializationPromise = undefined;
                throw error;
            });
        }
        return initializationPromise;
    };
}

module.exports = { createApplicationInitializer };
