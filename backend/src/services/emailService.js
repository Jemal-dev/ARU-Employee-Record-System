const nodemailer = require('nodemailer');
const dns = require('node:dns');
const net = require('node:net');

let transporter;

function connectUsingSystemDns(options, callback) {
    const connectionTimeout = Number(options.connectionTimeout) || 120000;
    const startedAt = Number(options.connectStartedAt) || Date.now();
    const remainingTimeout = Math.max(1, connectionTimeout - (Date.now() - startedAt));
    let completed = false;
    let socket;

    const finish = (error, socketOptions) => {
        if (completed) {
            socketOptions?.connection?.destroy();
            return;
        }
        completed = true;
        clearTimeout(timeout);
        callback(error, socketOptions);
    };

    const timeout = setTimeout(() => {
        socket?.destroy();
        const error = new Error('SMTP connection timed out.');
        error.code = 'ETIMEDOUT';
        finish(error);
    }, remainingTimeout);

    dns.lookup(options.host, { all: true }, (lookupError, addresses) => {
        if (completed) return;
        if (lookupError) return finish(lookupError);
        if (!addresses.length) {
            const error = new Error('SMTP hostname did not resolve to an address.');
            error.code = 'ENOTFOUND';
            return finish(error);
        }

        let nextAddress = 0;
        let lastError;
        const connectNextAddress = () => {
            if (completed) return;
            if (nextAddress >= addresses.length) return finish(lastError);

            const address = addresses[nextAddress++];
            const socketOptions = {
                host: address.address,
                port: Number(options.port),
                family: address.family
            };
            if (options.localAddress) socketOptions.localAddress = options.localAddress;

            try {
                socket = net.connect(socketOptions);
            } catch (error) {
                lastError = error;
                return connectNextAddress();
            }

            const onError = error => {
                socket.removeListener('connect', onConnect);
                socket.destroy();
                lastError = error;
                connectNextAddress();
            };
            const onConnect = () => {
                socket.removeListener('error', onError);
                socket.setTimeout(0);
                finish(null, { connection: socket });
            };

            socket.once('error', onError);
            socket.once('connect', onConnect);
        };

        connectNextAddress();
    });
}

function getTransporter() {
    if (transporter) return transporter;
    if (!process.env.SMTP_HOST || !process.env.SMTP_USER || !process.env.SMTP_PASS) {
        throw new Error('Email delivery is not configured. Set SMTP_HOST, SMTP_USER, and SMTP_PASS.');
    }
    const port = Number(process.env.SMTP_PORT || 587);
    transporter = nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port,
        secure: port === 465,
        requireTLS: port === 587,
        servername: process.env.SMTP_HOST,
        getSocket: connectUsingSystemDns,
        auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
    });
    return transporter;
}

async function sendAccountLink({ to, subject, heading, explanation, url, buttonText }) {
    const from = process.env.SMTP_FROM || process.env.SMTP_USER;
    const safeHeading = String(heading).replace(/[<>]/g, '');
    const safeExplanation = String(explanation).replace(/[<>]/g, '');
    await getTransporter().sendMail({
        from,
        to,
        subject,
        text: `${safeHeading}\n\n${safeExplanation}\n\n${url}\n\nIf you did not request this, you can ignore this email.`,
        html: `<!doctype html><html><body style="margin:0;background:#f1f5f9;font-family:Arial,sans-serif;color:#172554"><main style="max-width:560px;margin:32px auto;padding:32px;background:#fff;border-radius:16px"><p style="font-size:12px;font-weight:bold;letter-spacing:1px;color:#0757e8">ARSI UNIVERSITY · EMPLOYEE RECORD SYSTEM</p><h1 style="font-size:24px">${safeHeading}</h1><p style="line-height:1.6;color:#475569">${safeExplanation}</p><p style="margin:28px 0"><a href="${url}" style="background:#0757e8;color:#fff;text-decoration:none;padding:13px 20px;border-radius:9px;font-weight:bold">${buttonText}</a></p><p style="font-size:12px;color:#64748b">If you did not request this, you can ignore this email.</p></main></body></html>`
    });
}

async function sendTextNotification({ to, subject, text }) {
    const from = process.env.SMTP_FROM || process.env.SMTP_USER;
    await getTransporter().sendMail({ from, to, subject: String(subject).slice(0, 200), text: String(text) });
}

module.exports = { sendAccountLink, sendTextNotification };
