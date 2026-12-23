'use strict';

const express = require('express');
const rateLimit = require('../../middleware/rateLimit');
const { sanitizeCspReport } = require('../../utils/cspReport');

const router = express.Router();

router.post(
    '/report',
    rateLimit({ windowMs: 15 * 60 * 1000, max: 100, message: 'Report limit reached.' }),
    express.json({
        type: ['application/csp-report', 'application/reports+json'],
        limit: '16kb'
    }),
    (req, res) => {
        const report = sanitizeCspReport(req.body);
        if (report) console.warn('CSP report-only violation:', JSON.stringify(report));
        res.set('Cache-Control', 'no-store');
        return res.sendStatus(204);
    }
);

module.exports = router;
