const express = require('express');
const db = require('../../config/database');
const { requireRole } = require('../../middleware/authMiddleware');
const { maxDocumentBytes } = require('../../config/uploadLimits');

const router = express.Router();
const maxFileBytes = maxDocumentBytes;
const allowedTypes = ['Contract', 'Education', 'ID', 'Leave', 'Other'];

function decodeDocument(dataUrl) {
    if (typeof dataUrl !== 'string') return { error: 'Choose a PDF, JPG, or PNG file.' };
    const match = dataUrl.match(/^data:(application\/pdf|image\/(?:jpeg|png));base64,([A-Za-z0-9+/]+={0,2})$/);
    if (!match) return { error: 'Only PDF, JPG, and PNG files are allowed.' };
    const data = Buffer.from(match[2], 'base64');
    if (!data.length || data.length > maxFileBytes) return { error: `The file must be ${maxFileBytes / 1024 / 1024} MB or smaller.` };
    const mime = match[1];
    const validPdf = mime === 'application/pdf' && data.subarray(0, 5).toString() === '%PDF-';
    const validJpeg = mime === 'image/jpeg' && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
    const validPng = mime === 'image/png' && data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    if (!validPdf && !validJpeg && !validPng) return { error: 'The selected file does not match its file type.' };
    return { data, mime };
}

function cleanFileName(value) {
    if (typeof value !== 'string') return '';
    return value.replace(/[\\/\u0000-\u001f]/g, '').trim().slice(0, 255);
}

router.get('/options', requireRole('admin'), async (req, res) => {
    try {
        const [employees] = await db.promise().query(
            `SELECT employee_id, employee_code, first_name, last_name
             FROM employees WHERE employment_status <> 'Inactive'
             ORDER BY last_name, first_name`
        );
        return res.json({ status: 'success', employees, maxFileBytes });
    } catch (error) {
        console.error('Document employee options error:', error.code || error.message);
        return res.status(500).json({ status: 'error', message: 'Unable to load employees.' });
    }
});

router.get('/', requireRole('admin'), async (req, res) => {
    try {
        const [documents] = await db.promise().query(
            `SELECT d.document_id, d.employee_id, d.file_name, d.document_type,
                    d.mime_type, OCTET_LENGTH(d.file_data) AS file_size,
                    DATE_FORMAT(d.created_at, '%Y-%m-%d') AS added_date,
                    e.employee_code, e.first_name, e.last_name
             FROM employee_documents d
             JOIN employees e ON e.employee_id = d.employee_id
             ORDER BY d.created_at DESC, d.document_id DESC`
        );
        const [[summary]] = await db.promise().query(
            `SELECT COUNT(*) AS document_count, COALESCE(SUM(OCTET_LENGTH(file_data)), 0) AS storage_bytes
             FROM employee_documents`
        );
        return res.json({
            status: 'success',
            documents: documents.map(document => ({ ...document, file_size: Number(document.file_size) })),
            summary: { count: Number(summary.document_count), storageBytes: Number(summary.storage_bytes) }
        });
    } catch (error) {
        console.error('Document list error:', error.code || error.message);
        return res.status(500).json({ status: 'error', message: 'Unable to load employee documents.' });
    }
});

router.post('/', requireRole('admin'), async (req, res) => {
    const employeeId = Number(req.body.employee_id);
    const fileName = cleanFileName(req.body.file_name);
    const documentType = req.body.document_type;
    const { data, mime, error } = decodeDocument(req.body.file_data);
    if (!Number.isInteger(employeeId) || employeeId < 1 || !fileName || !allowedTypes.includes(documentType)) {
        return res.status(400).json({ status: 'error', message: 'Choose an employee, file name, and document type.' });
    }
    if (error) return res.status(400).json({ status: 'error', message: error });
    try {
        const [employees] = await db.promise().execute(
            "SELECT employee_id FROM employees WHERE employee_id = ? AND employment_status <> 'Inactive'",
            [employeeId]
        );
        if (!employees.length) return res.status(400).json({ status: 'error', message: 'Choose an active employee.' });
        const [result] = await db.promise().execute(
            `INSERT INTO employee_documents
                (employee_id, file_name, document_type, mime_type, file_data, uploaded_by)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [employeeId, fileName, documentType, mime, data, req.session.user.userId]
        );
        return res.status(201).json({ status: 'success', message: 'Document uploaded.', documentId: result.insertId });
    } catch (dbError) {
        console.error('Upload employee document error:', dbError.code || dbError.message);
        return res.status(500).json({ status: 'error', message: 'Unable to upload the document.' });
    }
});

router.get('/:documentId/download', requireRole('admin'), async (req, res) => {
    const documentId = Number(req.params.documentId);
    if (!Number.isInteger(documentId) || documentId < 1) return res.sendStatus(400);
    try {
        const [rows] = await db.promise().execute(
            'SELECT file_name, mime_type, file_data FROM employee_documents WHERE document_id = ?',
            [documentId]
        );
        if (!rows.length) return res.sendStatus(404);
        const fileName = cleanFileName(rows[0].file_name) || 'employee-document';
        res.set('Content-Type', rows[0].mime_type);
        res.set('Content-Disposition', `attachment; filename="${fileName.replace(/["\r\n]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(fileName)}`);
        res.set('Cache-Control', 'private, no-store');
        res.set('X-Content-Type-Options', 'nosniff');
        return res.send(rows[0].file_data);
    } catch (error) {
        console.error('Download employee document error:', error.code || error.message);
        return res.sendStatus(500);
    }
});

router.delete('/:documentId', requireRole('admin'), async (req, res) => {
    const documentId = Number(req.params.documentId);
    if (!Number.isInteger(documentId) || documentId < 1) return res.status(400).json({ status: 'error', message: 'Invalid document ID.' });
    try {
        const [result] = await db.promise().execute('DELETE FROM employee_documents WHERE document_id = ?', [documentId]);
        if (!result.affectedRows) return res.status(404).json({ status: 'error', message: 'Document not found.' });
        return res.json({ status: 'success', message: 'Document deleted.' });
    } catch (error) {
        console.error('Delete employee document error:', error.code || error.message);
        return res.status(500).json({ status: 'error', message: 'Unable to delete the document.' });
    }
});

module.exports = router;
