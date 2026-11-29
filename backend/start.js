'use strict';

// Local-only environment loading. Vercel imports backend/server.js directly
// and receives configuration from its project environment variables.
require('dotenv').config({ path: require('node:path').join(__dirname, '.env') });

const app = require('./server');

app.startServer().catch((error) => {
    console.error('Application startup failed:', error.code || 'startup error');
    process.exit(1);
});
