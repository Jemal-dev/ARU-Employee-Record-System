'use strict';

const MAX_SUBJECT_LENGTH = 200;
const MAX_MESSAGE_LENGTH = 10000;

function cleanSubject(value) {
    return typeof value === 'string' ? value.trim().replace(/[\u0000-\u001f\u007f]/g, ' ') : '';
}

function cleanMessage(value) {
    return typeof value === 'string' ? value.replace(/\r\n?/g, '\n').trim() : '';
}

function validateNewConversation(subjectValue, messageValue) {
    const subject = cleanSubject(subjectValue);
    const message = cleanMessage(messageValue);
    if (!subject) return { error: 'Enter a subject.' };
    if (subject.length > MAX_SUBJECT_LENGTH) return { error: `Subject must be ${MAX_SUBJECT_LENGTH} characters or fewer.` };
    if (!message) return { error: 'Enter a message.' };
    if (message.length > MAX_MESSAGE_LENGTH) return { error: `Message must be ${MAX_MESSAGE_LENGTH} characters or fewer.` };
    return { subject, message };
}

function validateMessage(messageValue) {
    const message = cleanMessage(messageValue);
    if (!message) return { error: 'Enter a message.' };
    if (message.length > MAX_MESSAGE_LENGTH) return { error: `Message must be ${MAX_MESSAGE_LENGTH} characters or fewer.` };
    return { message };
}

function validateStatus(value) {
    return ['open', 'in_progress', 'resolved'].includes(value) ? value : null;
}

function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
}

async function notifyRecipients(recipients, sendNotification, payload) {
    if (typeof sendNotification !== 'function' || !recipients.length) return { attempted: 0, sent: 0 };
    const results = await Promise.allSettled(recipients.map(recipient => sendNotification({ to: recipient.email, ...payload })));
    return { attempted: results.length, sent: results.filter(result => result.status === 'fulfilled').length };
}

async function createConversation({ db, staffUserId, employeeId, senderName, subject: subjectValue, message: messageValue, sendNotification }) {
    const validated = validateNewConversation(subjectValue, messageValue);
    if (validated.error) return { status: 400, message: validated.error };
    const connection = await db.promise().getConnection();
    let conversationId;
    try {
        await connection.beginTransaction();
        const [users] = await connection.execute(
            `SELECT user_id, employee_id, username, email FROM users
             WHERE user_id = ? AND role = 'staff' AND account_status = 'active' LIMIT 1 FOR UPDATE`, [staffUserId]
        );
        if (!users.length) { await connection.rollback(); return { status: 403, message: 'An active staff account is required.' }; }
        const [created] = await connection.execute(
            `INSERT INTO hr_conversations (staff_user_id, employee_id, subject)
             VALUES (?, ?, ?)`, [staffUserId, employeeId || users[0].employee_id || null, validated.subject]
        );
        conversationId = created.insertId;
        await connection.execute(
            `INSERT INTO hr_messages (conversation_id, sender_user_id, sender_role, sender_name, message_text)
             VALUES (?, ?, 'staff', ?, ?)`, [conversationId, staffUserId, senderName || users[0].username, validated.message]
        );
        await connection.commit();
        let notifications = { attempted: 0, sent: 0 };
        try {
            const [admins] = await db.promise().execute(
                `SELECT email FROM users WHERE role = 'admin' AND account_status = 'active' AND email IS NOT NULL AND email <> ''`
            );
            notifications = await notifyRecipients(admins, sendNotification, {
                subject: `HR Inbox: ${validated.subject}`,
                text: `A staff member submitted a new HR conversation.\n\nSubject: ${validated.subject}\n\n${validated.message}\n\nOpen the HR Inbox in the ARU Employee Record System to reply.`
            });
        } catch {
            notifications = { attempted: 0, sent: 0, failed: true };
        }
        return { status: 201, conversationId, notifications };
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally { connection.release(); }
}

async function listStaffConversations(db, staffUserId) {
    const [rows] = await db.promise().execute(
        `SELECT c.conversation_id, c.subject, c.status, c.created_at, c.updated_at, c.last_hr_response_at,
                COUNT(m.message_id) AS message_count,
                SUM(CASE WHEN m.sender_role = 'admin' AND m.read_at IS NULL THEN 1 ELSE 0 END) AS unread_replies
         FROM hr_conversations c LEFT JOIN hr_messages m ON m.conversation_id = c.conversation_id
         WHERE c.staff_user_id = ?
         GROUP BY c.conversation_id, c.subject, c.status, c.created_at, c.updated_at, c.last_hr_response_at
         ORDER BY c.updated_at DESC, c.conversation_id DESC`, [staffUserId]
    );
    return rows;
}

async function readConversation(db, { conversationId, staffUserId = null, admin = false }) {
    const connection = await db.promise().getConnection();
    try {
        await connection.beginTransaction();
        const [conversations] = await connection.execute(
            `SELECT c.conversation_id, c.staff_user_id, c.employee_id, c.subject, c.status,
                    c.created_at, c.updated_at, c.last_hr_response_at,
                    u.username AS staff_username, e.employee_code,
                    CONCAT_WS(' ', e.first_name, e.last_name) AS employee_name
             FROM hr_conversations c
             LEFT JOIN users u ON u.user_id = c.staff_user_id
             LEFT JOIN employees e ON e.employee_id = c.employee_id
             WHERE c.conversation_id = ? ${admin ? '' : 'AND c.staff_user_id = ?'} LIMIT 1 FOR UPDATE`,
            admin ? [conversationId] : [conversationId, staffUserId]
        );
        if (!conversations.length) { await connection.rollback(); return null; }
        await connection.execute(
            `UPDATE hr_messages SET read_at = NOW()
             WHERE conversation_id = ? AND read_at IS NULL AND sender_role = ?`,
            [conversationId, admin ? 'staff' : 'admin']
        );
        const [messages] = await connection.execute(
            `SELECT message_id, sender_user_id, sender_role, sender_name, message_text, created_at, read_at
             FROM hr_messages WHERE conversation_id = ? ORDER BY created_at, message_id`, [conversationId]
        );
        await connection.commit();
        return { ...conversations[0], messages };
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally { connection.release(); }
}

async function addReply({ db, conversationId, senderUserId, senderRole, senderName, message: messageValue, sendNotification }) {
    const validated = validateMessage(messageValue);
    if (validated.error) return { status: 400, message: validated.error };
    const connection = await db.promise().getConnection();
    let recipient;
    let conversationSubject = '';
    try {
        await connection.beginTransaction();
        const [conversations] = await connection.execute(
            `SELECT c.conversation_id, c.staff_user_id, c.subject, c.status,
                    u.email AS staff_email, u.username AS staff_username
             FROM hr_conversations c LEFT JOIN users u ON u.user_id = c.staff_user_id
             WHERE c.conversation_id = ? ${senderRole === 'staff' ? 'AND c.staff_user_id = ?' : ''}
             LIMIT 1 FOR UPDATE`,
            senderRole === 'staff' ? [conversationId, senderUserId] : [conversationId]
        );
        if (!conversations.length) { await connection.rollback(); return { status: 404, message: 'Conversation not found.' }; }
        const conversation = conversations[0];
        conversationSubject = conversation.subject;
        if (senderRole === 'staff' && conversation.status === 'resolved') {
            await connection.rollback();
            return { status: 409, message: 'This conversation is resolved. Ask HR to reopen it before replying.' };
        }
        await connection.execute(
            `INSERT INTO hr_messages (conversation_id, sender_user_id, sender_role, sender_name, message_text)
             VALUES (?, ?, ?, ?, ?)`,
            [conversationId, senderUserId, senderRole, String(senderName || (senderRole === 'admin' ? 'Human Resources' : 'Staff')).slice(0, 100), validated.message]
        );
        if (senderRole === 'admin') {
            await connection.execute(`UPDATE hr_conversations SET status = IF(status = 'resolved', status, 'in_progress'), last_hr_response_at = NOW() WHERE conversation_id = ?`, [conversationId]);
            recipient = conversation.staff_email ? { email: conversation.staff_email } : null;
        } else {
            await connection.execute(`UPDATE hr_conversations SET status = 'open' WHERE conversation_id = ?`, [conversationId]);
        }
        await connection.commit();
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally { connection.release(); }

    const notifications = senderRole === 'admin' && recipient ? await notifyRecipients([recipient], sendNotification, {
        subject: `HR replied: ${conversationSubject}`,
        text: `Human Resources replied to your conversation “${conversationSubject}”. Sign in to the ARU Employee Record System to read the reply.`
    }) : { attempted: 0, sent: 0 };
    return { status: 201, notifications };
}

async function setConversationStatus(db, conversationId, status) {
    const normalized = validateStatus(status);
    if (!normalized) return { status: 400, message: 'Choose Open, In Progress, or Resolved.' };
    await db.promise().execute('UPDATE hr_conversations SET status = ? WHERE conversation_id = ?', [normalized, conversationId]);
    const [rows] = await db.promise().execute('SELECT conversation_id FROM hr_conversations WHERE conversation_id = ? LIMIT 1', [conversationId]);
    return rows.length ? { status: 200, conversationStatus: normalized } : { status: 404, message: 'Conversation not found.' };
}

async function listAdminConversations(db, { status, search }) {
    const values = [];
    const filters = [];
    const normalizedStatus = status ? validateStatus(status) : null;
    if (status && !normalizedStatus) return { error: 'Choose Open, In Progress, or Resolved.' };
    if (normalizedStatus) { filters.push('c.status = ?'); values.push(normalizedStatus); }
    const term = typeof search === 'string' ? search.trim().slice(0, 100) : '';
    if (term) {
        filters.push('(c.subject LIKE ? OR u.username LIKE ? OR e.employee_code LIKE ? OR CONCAT_WS(\' \', e.first_name, e.last_name) LIKE ? OR m.message_text LIKE ?)');
        values.push(...Array(5).fill(`%${term}%`));
    }
    const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '';
    const [rows] = await db.promise().execute(
        `SELECT c.conversation_id, c.subject, c.status, c.created_at, c.updated_at, c.last_hr_response_at,
                c.staff_user_id, c.employee_id, u.username AS staff_username,
                e.employee_code, CONCAT_WS(' ', e.first_name, e.last_name) AS employee_name,
                COUNT(m.message_id) AS message_count,
                SUM(CASE WHEN m.sender_role = 'staff' AND m.read_at IS NULL THEN 1 ELSE 0 END) AS unread_messages,
                SUM(CASE WHEN m.sender_role = 'admin' AND m.read_at IS NULL THEN 1 ELSE 0 END) AS unread_hr_replies
         FROM hr_conversations c LEFT JOIN users u ON u.user_id = c.staff_user_id
         LEFT JOIN employees e ON e.employee_id = c.employee_id
         LEFT JOIN hr_messages m ON m.conversation_id = c.conversation_id
         ${where}
         GROUP BY c.conversation_id, c.subject, c.status, c.created_at, c.updated_at,
                  c.last_hr_response_at, c.staff_user_id, c.employee_id, u.username, e.employee_code, e.first_name, e.last_name
         ORDER BY unread_messages DESC, c.updated_at DESC, c.conversation_id DESC`, values
    );
    return rows;
}

module.exports = {
    MAX_SUBJECT_LENGTH, MAX_MESSAGE_LENGTH, validateNewConversation, validateMessage, validateStatus, escapeHtml,
    createConversation, listStaffConversations, readConversation, addReply, setConversationStatus, listAdminConversations
};
