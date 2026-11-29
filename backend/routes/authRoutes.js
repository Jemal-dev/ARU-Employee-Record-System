const express = require('express');
const rateLimit = require('../middleware/rateLimit');

const router = express.Router();

const {
    registerUser,
    verifyEmail,
    resendVerification,
    requestPasswordReset,
    resetPassword,
    getPasswordPolicy,
    loginUser,
    logoutUser
} = require('../controllers/authController');

const {
    requireLogin
} = require('../middleware/authMiddleware');

// Registration
router.post('/register', rateLimit({ windowMs: 60 * 60 * 1000, max: 8, message: 'Too many registration attempts. Please try again later.' }), registerUser);
router.post('/verify-email', rateLimit({ max: 20, message: 'Too many verification attempts. Request a new link later.' }), verifyEmail);
router.post('/verification/resend', rateLimit({ max: 4, message: 'Too many verification emails requested. Please try again later.' }), resendVerification);
router.post('/password/forgot', rateLimit({ max: 4, message: 'Too many reset requests. Please try again later.' }), requestPasswordReset);
router.post('/password/reset', rateLimit({ max: 8, message: 'Too many password reset attempts. Please request a new link later.' }), resetPassword);
router.get('/password-policy', getPasswordPolicy);

// Login
router.post('/login', rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 20,
    message: 'Too many sign-in attempts from this network. Please try again later.'
}), loginUser);

// Get current logged-in user
router.get('/me', requireLogin, (req, res) => {
    res.status(200).json({
        status: 'success',
        user: req.session.user
    });
});

// Logout
router.post('/logout', requireLogin, logoutUser);

module.exports = router;
