// Protect frontend pages
const pageAuth = (req, res, next) => {

    if (!req.session || !req.session.user) {
        return res.redirect('/login.html');
    }

    next();
};


// Check whether the user is logged in
const requireLogin = (req, res, next) => {

    if (!req.session || !req.session.user) {
        return res.status(401).json({
            status: 'error',
            message: 'Please log in to access this resource.'
        });
    }

    next();
};


// Check user role and permissions
const requireRole = (...allowedRoles) => {

    return (req, res, next) => {

        if (!req.session || !req.session.user) {
            return res.status(401).json({
                status: 'error',
                message: 'Authentication required.'
            });
        }

        const userRole = req.session.user.role;

        if (!allowedRoles.includes(userRole)) {
            return res.status(403).json({
                status: 'error',
                message: 'You do not have permission to access this resource.'
            });
        }

        next();
    };
};


module.exports = {
    pageAuth,
    requireLogin,
    requireRole
};