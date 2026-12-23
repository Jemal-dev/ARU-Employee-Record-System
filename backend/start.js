'use strict';

// Local-only environment loading. Vercel imports backend/server.js directly
// and receives configuration from its project environment variables.
require('dotenv').config({ path: require('node:path').join(__dirname, '.env') });

const { ConfigurationError } = require('./src/config/runtimeConfig');
const app = require('./server');
const { registerGracefulShutdown } = require('./src/utils/gracefulShutdown');

app.startServer().then(server => {
    registerGracefulShutdown({ server, closeResources: app.closeResources });
}).catch((error) => {
    console.error('Application startup failed:', error instanceof ConfigurationError
        ? error.message
        : error.code || 'startup error');
    process.exit(1);
});
