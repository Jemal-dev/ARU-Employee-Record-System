'use strict';

function createHealthHandlers(database) {
    return {
        liveness(_req, res) {
            return res.status(200).json({ status: 'success' });
        },
        async readiness(_req, res) {
            try {
                await database.promise().query('SELECT 1');
                return res.status(200).json({ status: 'success', message: 'Service is healthy.' });
            } catch (error) {
                console.error('Health check failed:', error.code || 'database unavailable');
                return res.status(503).json({ status: 'error', message: 'Service is unavailable.' });
            }
        }
    };
}

function registerLivenessEndpoint(app, database) {
    const handlers = createHealthHandlers(database);
    app.get('/api/health/live', handlers.liveness);
    return handlers;
}

module.exports = { createHealthHandlers, registerLivenessEndpoint };
