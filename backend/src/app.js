const path = require('path');
const fs = require('node:fs/promises');
const express = require('express');
const helmet = require('helmet');
const session = require('express-session');
const MySQLStore = require('express-mysql-session')(session);

const { validateRuntimeConfig } = require('./config/runtimeConfig');
const runtimeConfig = validateRuntimeConfig();
const isProduction = runtimeConfig.isProduction;

const db = require('./config/database');
const { buildSessionOptions, createPersistentSessionStore } = require('./config/sessionConfig');
const { maxRequestJsonBytes } = require('./config/uploadLimits');
const { errorHandler } = require('./middleware/errorHandler');
const { createApplicationInitializer } = require('./utils/applicationInitialization');
const { createHealthHandlers, registerLivenessEndpoint } = require('./utils/healthChecks');
const { createResourceCloser } = require('./utils/gracefulShutdown');

const app = express();
const PORT = runtimeConfig.port;
const authRoutes = require('./api/auth/routes');
const employeeRoutes = require('./api/employees/routes');
const departmentRoutes = require('./api/departments/routes');
const leaveRoutes = require('./api/leave/routes');
const attendanceRoutes = require('./api/attendance/routes');
const payrollRoutes = require('./api/payroll/routes');
const documentRoutes = require('./api/documents/routes');
const reportRoutes = require('./api/reports/routes');
const userRoutes = require('./api/users/routes');
const settingsRoutes = require('./api/settings/routes');
const staffRoutes = require('./api/staff/routes');
const hrMessagingRoutes = require('./api/hr-messaging/routes');
const { getSettings, loadSettings } = require('./services/settingsService');
const auditWrites = require('./middleware/auditMiddleware');
const { requirePageRole } = require('./middleware/pageAccess');
const { addNonceToInlineResources } = require('./utils/nonceHtml');
const { generateCspNonce, setReportOnlyCspHeader } = require('./utils/cspPolicy');
const cspReportRoutes = require('./api/security/cspReportRoutes');
const { issueCsrfToken, requireCsrfToken } = require('./middleware/csrfProtection');
const {
    requireLogin,
    requireRole
} = require('./middleware/authMiddleware');

// Share the TLS-configured application pool: express-mysql-session 3.0.3
// filters out its own `ssl` option, so it cannot safely create another pool.
const sessionStore = createPersistentSessionStore(MySQLStore, db);

// Same-origin frontend and API: CORS is intentionally not enabled.
app.set('trust proxy', runtimeConfig.trustProxyHops);
app.use(helmet({
    // CSP remains report-only per HTML response until the report stream is reviewed.
    contentSecurityPolicy: false,
    strictTransportSecurity: isProduction ? { maxAge: 31536000 } : false
}));

// Vercel's default function request limit is 4.5 MiB. Leave room for JSON
// metadata and base64 encoding of the app's supported file uploads.
app.use(express.json({ limit: maxRequestJsonBytes }));
app.use(express.urlencoded({ extended: true }));
const frontendRoot = path.join(__dirname, '..', '..', 'frontend');
const generatedAssetRoot = path.join(__dirname, '..', '..', 'public');
const assetRoot = process.env.VERCEL
    ? generatedAssetRoot
    : frontendRoot;
const styleRoot = process.env.VERCEL
    ? path.join(generatedAssetRoot, 'css')
    : path.join(frontendRoot, 'src', 'styles');
const scriptRoot = process.env.VERCEL
    ? path.join(generatedAssetRoot, 'js')
    : path.join(frontendRoot, 'src', 'js');
app.use('/assets', express.static(path.join(assetRoot, 'assets')));
app.use('/css', express.static(styleRoot));
app.use('/js', express.static(scriptRoot));
if (!process.env.VERCEL) {
    app.use('/css', express.static(path.join(generatedAssetRoot, 'css')));
}

// Browser CSP reports are untrusted telemetry, separate from state-changing
// API routes, so the existing API CSRF middleware and session checks stay intact.
app.use('/_csp', cspReportRoutes);

// Session configuration
// Vercel imports this app without the local listener startup path. Hold each
// request until database-backed session storage has been verified.
// Process liveness intentionally precedes database-backed initialization and sessions.
const healthHandlers = registerLivenessEndpoint(app, db);

app.use((req, res, next) => {
    initializeApplication().then(() => next(), next);
});

app.use(session(buildSessionOptions({
    store: sessionStore,
    secret: process.env.SESSION_SECRET,
    nodeEnv: process.env.NODE_ENV
})));

// Apply the administrator-configured timeout to each authenticated session.
app.use((req, res, next) => {
    if (req.session && req.session.user) {
        req.session.cookie.maxAge = req.session.rememberMe
            ? 30 * 24 * 60 * 60 * 1000
            : getSettings().session_timeout_minutes * 60 * 1000;
    }
    next();
});

app.use(auditWrites);

// Keep static assets public while serving HTML pages through explicit access
// rules. A broad frontend static mount would expose private pages directly.
const sendPage = (file) => async (req, res) => {
    try {
        const html = await fs.readFile(path.join(frontendRoot, file), 'utf8');
        const nonce = generateCspNonce();
        const withNonce = addNonceToInlineResources(html, nonce);
        const withCsrfClient = withNonce.replace(
            /<\/head>/i,
            `    <script src="/assets/js/csrf.js" nonce="${nonce}"></script>\n</head>`
        );
        if (withCsrfClient === html) return res.sendStatus(500);
        setReportOnlyCspHeader(res, nonce);
        res.set('Cache-Control', 'no-store');
        return res.type('html').send(withCsrfClient);
    } catch (error) {
        console.error('Frontend page could not be read:', path.basename(file));
        return res.sendStatus(500);
    }
};

// Public authentication and account recovery pages.
for (const page of [
    'src/pages/auth/login.html',
    'src/pages/auth/register.html',
    'src/pages/auth/verify-email.html',
    'src/pages/auth/forgot-password.html',
    'src/pages/auth/reset-password.html'
]) {
    app.get(`/${path.basename(page)}`, sendPage(page));
}
app.get('/', sendPage('src/pages/auth/index.html'));
app.get('/index.html', sendPage('src/pages/auth/index.html'));

// A session-bound synchronizer token protects login and all other API writes.
app.get('/api/auth/csrf-token', issueCsrfToken);
app.use('/api', requireCsrfToken);

// Authenticated pages. Administrative records and tools are admin-only;
// staff use the dedicated self-service dashboard.
const privatePages = {
    '/dashboard.html': { file: 'src/pages/dashboard/dashboard.html', roles: ['admin'] },
    '/staff-dashboard.html': { file: 'src/pages/dashboard/staff-dashboard.html', roles: ['staff', 'admin'] },
    '/pages/contact-hr.html': { file: 'src/pages/hr/contact-hr.html', roles: ['staff'] },
    '/pages/employees.html': { file: 'src/pages/employees/employees.html', roles: ['admin'] },
    '/pages/add-employee.html': { file: 'src/pages/employees/add-employee.html', roles: ['admin'] },
    '/pages/edit-employee.html': { file: 'src/pages/employees/edit-employee.html', roles: ['admin'] },
    '/pages/employee-profile.html': { file: 'src/pages/employees/employee-profile.html', roles: ['admin'] },
    '/pages/departments.html': { file: 'src/pages/departments/departments.html', roles: ['admin'] },
    '/pages/positions.html': { file: 'src/pages/positions/positions.html', roles: ['admin'] },
    '/pages/attendance.html': { file: 'src/pages/workforce/attendance.html', roles: ['admin'] },
    '/pages/leave.html': { file: 'src/pages/workforce/leave.html', roles: ['admin'] },
    '/pages/payroll.html': { file: 'src/pages/workforce/payroll.html', roles: ['admin'] },
    '/pages/documents.html': { file: 'src/pages/workforce/documents.html', roles: ['admin'] },
    '/pages/reports.html': { file: 'src/pages/administration/reports.html', roles: ['admin'] },
    '/pages/settings.html': { file: 'src/pages/administration/settings.html', roles: ['admin'] },
    '/pages/users.html': { file: 'src/pages/administration/users.html', roles: ['admin'] },
    '/pages/hr-inbox.html': { file: 'src/pages/hr/hr-inbox.html', roles: ['admin'] }
};
for (const [route, page] of Object.entries(privatePages)) {
    app.get(route, requirePageRole(...page.roles), sendPage(page.file));
}

// Authentication routes
app.use('/api/auth', authRoutes);
app.use('/api/employees', employeeRoutes);
app.use('/api/departments', departmentRoutes);
app.use('/api/leave', leaveRoutes);
app.use('/api/attendance', attendanceRoutes);
app.use('/api/payroll', payrollRoutes);
app.use('/api/documents', documentRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/users', userRoutes);
app.use('/api/settings', settingsRoutes);
app.use('/api/staff', staffRoutes);
app.use('/api/hr', hrMessagingRoutes);

// Protected route: logged-in users only
app.get('/api/test/profile', requireLogin, (req, res) => {
    res.status(200).json({
        status: 'success',
        message: 'You are successfully authenticated.',
        user: req.session.user
    });
});

// Staff and Admin access
app.get('/api/test/staff', requireRole('staff', 'admin'), (req, res) => {
    res.status(200).json({
        status: 'success',
        message: 'You have permission to access staff resources.'
    });
});

// Admin only access
app.get('/api/test/admin', requireRole('admin'), (req, res) => {
    res.status(200).json({
        status: 'success',
        message: 'Administrator access granted.'
    });
});

// Admin Dashboard Statistics
app.get('/api/dashboard/stats', requireRole('admin'), async (req, res) => {

    try {

        // Count total employees
        const [employeeRows] = await db.promise().query(
            'SELECT COUNT(*) AS total FROM employees'
        );

        // Count actual academic and administrative departments
const [departmentRows] = await db.promise().query(
    'SELECT COUNT(*) AS total FROM departments'
);

        // Count positions
        const [positionRows] = await db.promise().query(
            'SELECT COUNT(*) AS total FROM positions'
        );

        // Count active employees
        const [activeRows] = await db.promise().query(
            "SELECT COUNT(*) AS total FROM employees WHERE employment_status = 'Active'"
        );

        const [expiringContractCountRows] = await db.promise().query(
            `SELECT COUNT(*) AS total
             FROM employees
             WHERE contract_end_date >= CURDATE()
               AND contract_end_date <= DATE_ADD(CURDATE(), INTERVAL 60 DAY)`
        );

        const [expiringContracts] = await db.promise().query(
            `SELECT e.employee_id, e.employee_code, e.first_name, e.last_name,
                    e.contract_end_date, d.department_name, p.position_title,
                    DATEDIFF(e.contract_end_date, CURDATE()) AS days_remaining
             FROM employees e
             JOIN departments d ON d.department_id = e.department_id
             JOIN positions p ON p.position_id = e.position_id
             WHERE e.contract_end_date >= CURDATE()
               AND e.contract_end_date <= DATE_ADD(CURDATE(), INTERVAL 60 DAY)
             ORDER BY e.contract_end_date, e.last_name, e.first_name`
        );

        // Get employee status distribution
        const [statusRows] = await db.promise().query(
            `SELECT employment_status, COUNT(*) AS total
             FROM employees
             GROUP BY employment_status`
        );

        const [employmentTypeRows] = await db.promise().query(
            `SELECT employment_type, COUNT(*) AS total
             FROM employees
             WHERE employment_type IS NOT NULL
             GROUP BY employment_type
             ORDER BY FIELD(employment_type, 'Permanent', 'Contract', 'Part-time')`
        );

        // Get employee counts by department
const [departmentCounts] = await db.promise().query(
    `SELECT d.department_id, d.department_name, COUNT(e.employee_id) AS total_employees
     FROM departments d
     LEFT JOIN employees e ON e.department_id = d.department_id
     GROUP BY d.department_id, d.department_name
     ORDER BY total_employees DESC, d.department_name`
);

        // Get recently registered employees
        const [recentEmployees] = await db.promise().query(
            `SELECT
                e.employee_code,
                e.first_name,
                e.last_name,
                d.department_name,
                p.position_title,
                e.employment_status
             FROM employees e
             INNER JOIN departments d
                ON e.department_id = d.department_id
             INNER JOIN positions p
                ON e.position_id = p.position_id
             ORDER BY e.created_at DESC
             LIMIT 5`
        );

        res.status(200).json({

            status: 'success',

           data: {
    totalEmployees: Number(employeeRows[0].total),

    totalDepartments: Number(departmentRows[0].total),

    totalPositions: Number(positionRows[0].total),

    activeEmployees: Number(activeRows[0].total),

    expiringContracts: Number(expiringContractCountRows[0].total),

    expiringContractRecords: expiringContracts.map(employee => ({
        ...employee,
        days_remaining: Number(employee.days_remaining)
    })),

    statusDistribution: statusRows,

    employmentTypeDistribution: employmentTypeRows.map(item => ({
        employment_type: item.employment_type,
        total: Number(item.total)
    })),

    departments: departmentCounts.map(department => ({
        department_id: department.department_id,
        department_name: department.department_name,
        total_employees: Number(department.total_employees)
    })),

    recentEmployees: recentEmployees
}

        });

    } catch (error) {

        console.error('Dashboard statistics error:', error.message);

        res.status(500).json({
            status: 'error',
            message: 'Unable to load dashboard statistics.'
        });

    }

});

// Existing database readiness endpoint retained for current consumers.
app.get('/api/health', healthHandlers.readiness);

// Keep unmatched paths and rejected async handlers inside a generic response
// boundary. Route-specific handlers keep their existing response bodies.
app.use((req, res, next) => {
    const error = new Error('Not found');
    error.status = 404;
    next(error);
});
app.use(errorHandler);

const initializeApplication = createApplicationInitializer(async () => {
    await sessionStore.onReady();
    // Session table creation is disabled for the app account. Verify
    // the DBA-provisioned table before serving requests.
    await db.promise().query('SELECT session_id FROM sessions LIMIT 0');
    try {
        await loadSettings();
    } catch (error) {
        console.error('Settings table is unavailable; using defaults. Run the settings migration.', error.code || 'database unavailable');
    }
});

const closeResources = createResourceCloser({ sessionStore, databasePool: db });

async function startServer() {
    await initializeApplication();
    return new Promise((resolve, reject) => {
        const listener = app.listen(PORT, () => {
            console.log(`Server running at http://localhost:${PORT}`);
            resolve(listener);
        });
        listener.once('error', reject);
    });
}

// Vercel imports the Express application as a function. The local launcher
// performs readiness checks and opens the listener separately.
app.initializeApplication = initializeApplication;
app.startServer = startServer;
app.closeResources = closeResources;
module.exports = app;
