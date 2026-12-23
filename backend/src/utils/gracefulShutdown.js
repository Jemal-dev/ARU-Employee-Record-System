'use strict';

function closeHttpServer(server, timeoutMs, logger) {
    if (!server || typeof server.close !== 'function' || !server.listening) return Promise.resolve();

    return new Promise((resolve, reject) => {
        let settled = false;
        const finish = (error) => {
            if (settled) return;
            settled = true;
            clearTimeout(timeout);
            if (error) reject(error);
            else resolve();
        };
        const timeout = setTimeout(() => {
            logger.warn('Graceful shutdown timed out; closing remaining HTTP connections.');
            if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
        }, timeoutMs);
        timeout.unref?.();
        server.close(finish);
    });
}

function registerGracefulShutdown({ server, closeResources, processLike = process, logger = console, timeoutMs = 10000 }) {
    let shutdownPromise;

    async function shutdown(signal) {
        if (shutdownPromise) return shutdownPromise;
        shutdownPromise = (async () => {
            logger.info(`Received ${signal}; shutting down gracefully.`);
            let failed = false;
            try {
                await closeHttpServer(server, timeoutMs, logger);
            } catch {
                failed = true;
                logger.error('HTTP server shutdown failed.');
            }
            try {
                await closeResources();
            } catch {
                failed = true;
                logger.error('Backend resource cleanup failed.');
            }
            if (failed) processLike.exitCode = 1;
        })();
        return shutdownPromise;
    }

    const onSigint = () => { void shutdown('SIGINT'); };
    const onSigterm = () => { void shutdown('SIGTERM'); };
    processLike.on('SIGINT', onSigint);
    processLike.on('SIGTERM', onSigterm);
    return { shutdown, onSigint, onSigterm };
}

function createResourceCloser({ sessionStore, databasePool }) {
    let closePromise;
    return function closeResources() {
        if (!closePromise) {
            closePromise = (async () => {
                const errors = [];
                try { await sessionStore.close(); } catch { errors.push('session store'); }
                try {
                    await new Promise((resolve, reject) => {
                        databasePool.end(error => error ? reject(error) : resolve());
                    });
                } catch { errors.push('database pool'); }
                if (errors.length) throw new Error(`Failed to close ${errors.join(' and ')}.`);
            })();
        }
        return closePromise;
    };
}

module.exports = { registerGracefulShutdown, createResourceCloser };
