'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const messaging = require('../src/services/hrMessagingService');
const { requireRole } = require('../src/middleware/authMiddleware');

function response() {
    return { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
}

function conversationDb({ staff = [{ user_id: 12, employee_id: 25, username: 'staff-user', email: 'staff@example.test' }], conversationRows = [{ conversation_id: 4, staff_user_id: 12, subject: 'Benefits', status: 'open', staff_email: 'staff@example.test' }] } = {}) {
    const calls = [];
    let conversationInsert = 40;
    const connection = {
        async beginTransaction() { calls.push({ op: 'begin' }); },
        async commit() { calls.push({ op: 'commit' }); },
        async rollback() { calls.push({ op: 'rollback' }); },
        release() { calls.push({ op: 'release' }); },
        async execute(sql, params = []) {
            calls.push({ sql, params });
            if (sql.includes('FROM users') && sql.includes('FOR UPDATE')) return [staff, []];
            if (sql.includes('FROM hr_conversations') && sql.includes('FOR UPDATE')) return [conversationRows, []];
            if (sql.includes('INSERT INTO hr_conversations')) return [{ insertId: conversationInsert++ }, []];
            if (sql.includes('INSERT INTO hr_messages')) return [{ insertId: calls.length }, []];
            if (sql.includes('SELECT user_id FROM auth_email_tokens')) return [[], []];
            if (sql.startsWith('SELECT conversation_id FROM hr_conversations')) return [[{ conversation_id: params[0] }], []];
            return [{ affectedRows: 1 }, []];
        }
    };
    const pool = { promise: () => ({ getConnection: async () => connection, execute: async (sql, params = []) => {
        calls.push({ sql, params });
        if (sql.includes('SELECT email FROM users')) return [[{ email: 'hr@example.test' }], []];
        if (sql.includes('FROM hr_conversations c LEFT JOIN hr_messages')) return [[], []];
        if (sql.includes('FROM hr_conversations c LEFT JOIN users')) return [[], []];
        if (sql.startsWith('SELECT conversation_id FROM hr_conversations')) return [[{ conversation_id: params[0] }], []];
        return [{ affectedRows: 1 }, []];
    } }) };
    return { db: pool, calls };
}

test('staff creates a conversation and HR notification delivery failure does not undo the saved conversation', async () => {
    const { db, calls } = conversationDb();
    const result = await messaging.createConversation({
        db, staffUserId: 12, employeeId: 25, senderName: 'staff-user', subject: 'Benefits question', message: 'Please help.',
        sendNotification: async () => { throw new Error('SMTP unavailable'); }
    });
    assert.equal(result.status, 201);
    assert.equal(result.conversationId, 40);
    assert.equal(result.notifications.attempted, 1);
    assert.equal(result.notifications.sent, 0);
    assert.ok(calls.some(call => call.sql?.startsWith('INSERT INTO hr_conversations')));
    assert.ok(calls.some(call => call.sql?.startsWith('INSERT INTO hr_messages')));
    assert.ok(calls.some(call => call.op === 'commit'));
});

test('staff conversation creation rejects empty and invalid message content', async () => {
    const { db, calls } = conversationDb();
    for (const [subject, message, expected] of [['', 'body', 'Enter a subject.'], ['Subject', '  ', 'Enter a message.'], ['s'.repeat(201), 'body', 'Subject must be 200 characters or fewer.'], ['Subject', 'm'.repeat(10001), 'Message must be 10000 characters or fewer.']]) {
        const result = await messaging.createConversation({ db, staffUserId: 12, subject, message });
        assert.equal(result.status, 400);
        assert.equal(result.message, expected);
    }
    assert.equal(calls.some(call => call.sql?.startsWith('INSERT INTO hr_conversations')), false);
});

test('staff cannot view or reply to another staff member conversation', async () => {
    const { db } = conversationDb({ conversationRows: [] });
    assert.equal(await messaging.readConversation(db, { conversationId: 4, staffUserId: 13 }), null);
    const reply = await messaging.addReply({ db, conversationId: 4, senderUserId: 13, senderRole: 'staff', message: 'Private reply' });
    assert.deepEqual(reply, { status: 404, message: 'Conversation not found.' });
});

test('admin can open an HR conversation and opening it marks staff messages read', async () => {
    const { db, calls } = conversationDb();
    const opened = await messaging.readConversation(db, { conversationId: 4, admin: true });
    assert.equal(opened.conversation_id, 4);
    const readUpdate = calls.find(call => call.sql?.includes('UPDATE hr_messages SET read_at'));
    assert.equal(readUpdate.params[1], 'staff');
});

test('staff opening a conversation marks HR replies read and sees full message history', async () => {
    const { db, calls } = conversationDb();
    const connection = await db.promise().getConnection();
    connection.execute = async (sql, params = []) => {
        calls.push({ sql, params });
        if (sql.includes('FROM hr_conversations') && sql.includes('FOR UPDATE')) return [[{ conversation_id: 4, staff_user_id: 12, subject: 'Benefits' }], []];
        if (sql.includes('FROM hr_messages WHERE conversation_id')) return [[{ message_id: 8, sender_role: 'admin', message_text: 'We can help.' }], []];
        return [{ affectedRows: 1 }, []];
    };
    const opened = await messaging.readConversation(db, { conversationId: 4, staffUserId: 12 });
    assert.equal(opened.messages.length, 1);
    const readUpdate = calls.find(call => call.sql?.includes('UPDATE hr_messages SET read_at'));
    assert.equal(readUpdate.params[1], 'admin');
});

test('admin replies are saved, record response time update, and notify the staff account', async () => {
    const { db, calls } = conversationDb();
    const notified = [];
    const result = await messaging.addReply({ db, conversationId: 4, senderUserId: 1, senderRole: 'admin', senderName: 'admin-user', message: 'We have replied.', sendNotification: async payload => notified.push(payload) });
    assert.equal(result.status, 201);
    assert.equal(notified.length, 1);
    assert.equal(notified[0].to, 'staff@example.test');
    assert.ok(calls.some(call => call.sql?.includes('last_hr_response_at = NOW()')));
});

test('resolved staff conversation requires HR to reopen it before staff replies', async () => {
    const { db } = conversationDb({ conversationRows: [{ conversation_id: 4, staff_user_id: 12, subject: 'Benefits', status: 'resolved' }] });
    const result = await messaging.addReply({ db, conversationId: 4, senderUserId: 12, senderRole: 'staff', message: 'Follow-up' });
    assert.equal(result.status, 409);
    assert.match(result.message, /ask HR to reopen/i);
});

test('admin status workflow validates, updates and supports reopen', async () => {
    const { db } = conversationDb();
    assert.equal((await messaging.setConversationStatus(db, 4, 'resolved')).conversationStatus, 'resolved');
    assert.equal((await messaging.setConversationStatus(db, 4, 'open')).conversationStatus, 'open');
    assert.equal((await messaging.setConversationStatus(db, 4, 'invalid')).status, 400);
});

test('admin inbox search/status filters use parameterized SQL and expose unread count fields', async () => {
    const { db, calls } = conversationDb();
    await messaging.listAdminConversations(db, { status: 'open', search: 'AU-42' });
    const query = calls.find(call => call.sql?.includes('unread_messages'));
    assert.ok(query.sql.includes('c.status = ?'));
    assert.ok(query.sql.includes('m.message_text LIKE ?'));
    assert.deepEqual(query.params, ['open', '%AU-42%', '%AU-42%', '%AU-42%', '%AU-42%', '%AU-42%']);
    assert.equal(messaging.validateStatus('in_progress'), 'in_progress');
    assert.equal(messaging.validateStatus('waiting'), null);
});

test('unauthenticated and non-admin requests are denied by existing role middleware', () => {
    const middleware = requireRole('admin');
    const unauthenticated = response();
    middleware({ session: null }, unauthenticated, () => assert.fail('must not pass'));
    assert.equal(unauthenticated.statusCode, 401);
    const staff = response();
    middleware({ session: { user: { role: 'staff' } } }, staff, () => assert.fail('must not pass'));
    assert.equal(staff.statusCode, 403);
});

test('message HTML escaping preserves text without rendering markup', () => {
    assert.equal(messaging.escapeHtml('<script>&"\''), '&lt;script&gt;&amp;&quot;&#39;');
});
