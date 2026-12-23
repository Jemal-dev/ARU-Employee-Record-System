'use strict';

const express = require('express');
const db = require('../../config/database');
const { requireRole } = require('../../middleware/authMiddleware');
const { sendTextNotification } = require('../../services/emailService');
const messaging = require('../../services/hrMessagingService');

const router = express.Router();
router.use(requireRole('admin'));

function reportError(res, label, error) {
    console.error(`${label}:`, error.code || 'HR_MESSAGING_ERROR');
    return res.status(500).json({ status: 'error', message: 'Unable to complete this HR inbox request.' });
}

router.get('/conversations', async (req, res) => {
    try {
        const conversations = await messaging.listAdminConversations(db, { status: req.query.status, search: req.query.search });
        if (conversations?.error) return res.status(400).json({ status: 'error', message: conversations.error });
        return res.json({ status: 'success', conversations });
    } catch (error) { return reportError(res, 'HR inbox list error', error); }
});

router.get('/conversations/:conversationId', async (req, res) => {
    const conversationId = Number(req.params.conversationId);
    if (!Number.isSafeInteger(conversationId) || conversationId < 1) return res.status(400).json({ status: 'error', message: 'Invalid conversation.' });
    try {
        const conversation = await messaging.readConversation(db, { conversationId, admin: true });
        if (!conversation) return res.status(404).json({ status: 'error', message: 'Conversation not found.' });
        return res.json({ status: 'success', conversation });
    } catch (error) { return reportError(res, 'HR conversation read error', error); }
});

router.post('/conversations/:conversationId/messages', async (req, res) => {
    const conversationId = Number(req.params.conversationId);
    if (!Number.isSafeInteger(conversationId) || conversationId < 1) return res.status(400).json({ status: 'error', message: 'Invalid conversation.' });
    try {
        const result = await messaging.addReply({
            db, conversationId, senderUserId: req.session.user.userId, senderRole: 'admin',
            senderName: req.session.user.username || 'Human Resources', message: req.body.message, sendNotification: sendTextNotification
        });
        if (result.status !== 201) return res.status(result.status).json({ status: 'error', message: result.message });
        return res.status(201).json({ status: 'success', message: 'Reply sent.', notifications: result.notifications });
    } catch (error) { return reportError(res, 'HR reply error', error); }
});

router.patch('/conversations/:conversationId/status', async (req, res) => {
    const conversationId = Number(req.params.conversationId);
    if (!Number.isSafeInteger(conversationId) || conversationId < 1) return res.status(400).json({ status: 'error', message: 'Invalid conversation.' });
    try {
        const result = await messaging.setConversationStatus(db, conversationId, req.body.status);
        if (result.status !== 200) return res.status(result.status).json({ status: 'error', message: result.message });
        return res.json({ status: 'success', message: 'Conversation status updated.', conversationStatus: result.conversationStatus });
    } catch (error) { return reportError(res, 'HR status update error', error); }
});

module.exports = router;
