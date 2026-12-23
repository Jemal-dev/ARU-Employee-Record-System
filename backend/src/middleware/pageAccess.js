function requirePageRole(...roles) {
    return (req, res, next) => {
        if (!req.session || !req.session.user) return res.redirect('/login.html');
        if (!roles.includes(req.session.user.role)) {
            if (req.session.user.role === 'staff') return res.redirect('/staff-dashboard.html');
            return res.sendStatus(403);
        }
        next();
    };
}

module.exports = { requirePageRole };
