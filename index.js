'use strict';

// Import Express directly so Vercel recognizes this root file as the app entry.
const express = require('express');
const app = require('./backend/server');

const expressAppMethods = ['handle', 'use', 'listen'];
if (
    typeof express !== 'function' ||
    typeof app !== 'function' ||
    !expressAppMethods.every(method => typeof app[method] === 'function')
) {
    throw new TypeError('backend/server must export an Express-compatible application.');
}

module.exports = app;
