const db = require('../config/database');

const auditWrites = (req, res, next) => {
    const methods = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
    if (!req.path.startsWith('/api/') || !methods.has(req.method)) return next();

    const initialUser = req.session?.user || null;
    res.on('finish', () => {
        const user = req.session?.user || initialUser;
        const username = String(user?.username || 'Guest').slice(0, 50);
        const role = user?.role ? String(user.role).slice(0, 20) : null;
        const endpoint = String(req.originalUrl.split('?')[0]).slice(0, 255);
        db.promise().execute(
            `INSERT INTO audit_logs (user_id, username, role, method, endpoint, status_code, ip_address)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [user?.userId || null, username, role, req.method, endpoint, res.statusCode, req.ip || null]
        ).catch(error => {
            console.error('Audit log write error:', error.code || error.message);
        });
    });
    return next();
};

module.exports = auditWrites;
