const path = require('path');
const fs = require('node:fs/promises');
const express = require('express');
const helmet = require('helmet');
const session = require('express-session');
const MySQLStore = require('express-mysql-session')(session);

const isProduction = process.env.NODE_ENV === 'production';
const proxyHops = Number(process.env.TRUST_PROXY_HOPS || (process.env.VERCEL ? '1' : 0));
if (!Number.isInteger(proxyHops) || proxyHops < 0) {
    throw new Error('TRUST_PROXY_HOPS must be a non-negative integer.');
}
if (isProduction) {
    const required = ['DB_HOST', 'DB_PORT', 'DB_USER', 'DB_PASSWORD', 'DB_NAME', 'DB_SSL_CA', 'SESSION_SECRET', 'APP_ORIGIN'];
    const missing = required.filter(key => !process.env[key]);
    if (missing.length) throw new Error(`Missing required production configuration: ${missing.join(', ')}.`);
    if (Buffer.byteLength(process.env.SESSION_SECRET, 'utf8') < 32) {
        throw new Error('SESSION_SECRET must contain at least 32 characters in production.');
    }
    let appOrigin;
    try { appOrigin = new URL(process.env.APP_ORIGIN); } catch { throw new Error('APP_ORIGIN must be a valid HTTPS URL in production.'); }
    if (appOrigin.protocol !== 'https:') throw new Error('APP_ORIGIN must use HTTPS in production.');
}

const db = require('./config/database');
const { buildSessionOptions, createPersistentSessionStore } = require('./config/sessionConfig');
const { maxRequestJsonBytes } = require('./config/uploadLimits');
const { errorHandler } = require('./middleware/errorHandler');

const app = express();
const PORT = process.env.PORT || 5000;
const authRoutes = require('./routes/authRoutes');
const employeeRoutes = require('./routes/employeeRoutes');
const departmentRoutes = require('./routes/departmentRoutes');
const leaveRoutes = require('./routes/leaveRoutes');
const attendanceRoutes = require('./routes/attendanceRoutes');
const payrollRoutes = require('./routes/payrollRoutes');
const documentRoutes = require('./routes/documentRoutes');
const reportRoutes = require('./routes/reportRoutes');
const userRoutes = require('./routes/userRoutes');
const settingsRoutes = require('./routes/settingsRoutes');
const staffRoutes = require('./routes/staffRoutes');
const { getSettings, loadSettings } = require('./services/settingsService');
const auditWrites = require('./middleware/auditMiddleware');
const { requirePageRole } = require('./middleware/pageAccess');
const { issueCsrfToken, requireCsrfToken } = require('./middleware/csrfProtection');
const {
    requireLogin,
    requireRole
} = require('./middleware/authMiddleware');

// Share the TLS-configured application pool: express-mysql-session 3.0.3
// filters out its own `ssl` option, so it cannot safely create another pool.
const sessionStore = createPersistentSessionStore(MySQLStore, db);
let appInitialization;

// Same-origin frontend and API: CORS is intentionally not enabled.
app.set('trust proxy', proxyHops);
app.use(helmet({
    // Existing pages use inline scripts/styles and Tailwind's CDN. Enforcing a
    // strict CSP here would break them; add a nonce-based policy after bundling.
    contentSecurityPolicy: false,
    strictTransportSecurity: isProduction ? { maxAge: 31536000 } : false
}));

// Vercel's default function request limit is 4.5 MiB. Leave room for JSON
// metadata and base64 encoding of the app's supported file uploads.
app.use(express.json({ limit: maxRequestJsonBytes }));
app.use(express.urlencoded({ extended: true }));
const frontendRoot = path.join(__dirname, '..', 'frontend');
const assetRoot = process.env.VERCEL
    ? path.join(__dirname, '..', 'public')
    : frontendRoot;
app.use('/assets', express.static(path.join(assetRoot, 'assets')));
app.use('/css', express.static(path.join(assetRoot, 'css')));
app.use('/js', express.static(path.join(assetRoot, 'js')));

// Session configuration
// Vercel imports this app without the local listener startup path. Hold each
// request until database-backed session storage has been verified.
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
        const withCsrfClient = html.replace(/<\/head>/i, '    <script src="/assets/js/csrf.js"></script>\n</head>');
        if (withCsrfClient === html) return res.sendStatus(500);
        res.set('Cache-Control', 'no-store');
        return res.type('html').send(withCsrfClient);
    } catch (error) {
        console.error('Frontend page could not be read:', path.basename(file));
        return res.sendStatus(500);
    }
};

// Public authentication and account recovery pages.
for (const page of [
    'login.html',
    'register.html',
    'verify-email.html',
    'forgot-password.html',
    'reset-password.html'
]) {
    app.get(`/${page}`, sendPage(page));
}
app.get('/', sendPage('index.html'));
app.get('/index.html', sendPage('index.html'));

// A session-bound synchronizer token protects login and all other API writes.
app.get('/api/auth/csrf-token', issueCsrfToken);
app.use('/api', requireCsrfToken);

// Authenticated pages. Administrative records and tools are admin-only;
// staff use the dedicated self-service dashboard.
const privatePages = {
    '/dashboard.html': { file: 'dashboard.html', roles: ['admin'] },
    '/staff-dashboard.html': { file: 'staff-dashboard.html', roles: ['staff', 'admin'] },
    '/pages/employees.html': { file: 'pages/employees.html', roles: ['admin'] },
    '/pages/add-employee.html': { file: 'pages/add-employee.html', roles: ['admin'] },
    '/pages/edit-employee.html': { file: 'pages/edit-employee.html', roles: ['admin'] },
    '/pages/employee-profile.html': { file: 'pages/employee-profile.html', roles: ['admin'] },
    '/pages/departments.html': { file: 'pages/departments.html', roles: ['admin'] },
    '/pages/positions.html': { file: 'pages/positions.html', roles: ['admin'] },
    '/pages/attendance.html': { file: 'pages/attendance.html', roles: ['admin'] },
    '/pages/leave.html': { file: 'pages/leave.html', roles: ['admin'] },
    '/pages/payroll.html': { file: 'pages/payroll.html', roles: ['admin'] },
    '/pages/documents.html': { file: 'pages/documents.html', roles: ['admin'] },
    '/pages/reports.html': { file: 'pages/reports.html', roles: ['admin'] },
    '/pages/settings.html': { file: 'pages/settings.html', roles: ['admin'] },
    '/pages/users.html': { file: 'pages/users.html', roles: ['admin'] }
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

        // Direct counts use only a unit's own departments. Total counts include
        // descendant units; distinct employee IDs prevent duplicate counting.
        const [organizationalUnitCounts] = await db.promise().query(
            `WITH RECURSIVE unit_hierarchy (ancestor_id, descendant_id) AS (
                SELECT unit_id, unit_id FROM organizational_units
                UNION DISTINCT
                SELECT tree.ancestor_id, child.unit_id
                FROM unit_hierarchy tree
                INNER JOIN organizational_units child ON child.parent_unit_id = tree.descendant_id
             )
             SELECT unit.unit_id, unit.unit_name, unit.unit_type,
                    COUNT(DISTINCT CASE
                        WHEN department.unit_id = unit.unit_id THEN employee.employee_id
                        ELSE NULL
                    END) AS direct_employees,
                    COUNT(DISTINCT employee.employee_id) AS total_employees
             FROM organizational_units unit
             LEFT JOIN unit_hierarchy tree ON tree.ancestor_id = unit.unit_id
             LEFT JOIN departments department
                ON department.unit_id = tree.descendant_id
               AND department.subunit_type = 'Department'
             LEFT JOIN employees employee ON employee.department_id = department.department_id
             GROUP BY unit.unit_id, unit.unit_name, unit.unit_type
             ORDER BY unit.unit_id`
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

    organizationalUnits: organizationalUnitCounts.map(unit => ({
        unit_id: Number(unit.unit_id),
        unit_name: unit.unit_name,
        unit_type: unit.unit_type,
        direct_employees: Number(unit.direct_employees),
        total_employees: Number(unit.total_employees)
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

// Database health check
app.get('/api/health', async (req, res) => {
    try {
        await db.promise().query('SELECT 1');
        res.status(200).json({ status: 'success', message: 'Service is healthy.' });

    } catch (error) {
        console.error('Health check failed:', error.code || 'database unavailable');
        res.status(503).json({ status: 'error', message: 'Service is unavailable.' });
    }
});

// Keep unmatched paths and rejected async handlers inside a generic response
// boundary. Route-specific handlers keep their existing response bodies.
app.use((req, res, next) => {
    const error = new Error('Not found');
    error.status = 404;
    next(error);
});
app.use(errorHandler);

function initializeApplication() {
    if (!appInitialization) {
        appInitialization = (async () => {
            await sessionStore.onReady();
            // Session table creation is disabled for the app account. Verify
            // the DBA-provisioned table before serving requests.
            await db.promise().query('SELECT session_id FROM sessions LIMIT 0');
            try {
                await loadSettings();
            } catch (error) {
                console.error('Settings table is unavailable; using defaults. Run the settings migration.', error.code || 'database unavailable');
            }
        })();
    }
    return appInitialization;
}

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
module.exports = app;
