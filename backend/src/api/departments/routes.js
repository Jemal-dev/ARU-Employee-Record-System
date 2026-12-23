const express = require('express');
const db = require('../../config/database');
const { requireRole } = require('../../middleware/authMiddleware');

const router = express.Router();

function readDepartmentFields(body = {}) {
    return {
        name: typeof body.department_name === 'string' ? body.department_name.trim() : '',
        description: typeof body.description === 'string' ? body.description.trim() : '',
        headName: typeof body.head_name === 'string' ? body.head_name.trim() : ''
    };
}

function validateDepartment(fields) {
    if (!fields.name || fields.name.length > 100) {
        return 'Enter a department name of 1 to 100 characters.';
    }
    if (fields.headName.length > 150 || fields.description.length > 255) {
        return 'Department head must be 150 characters or fewer and description 255 characters or fewer.';
    }
    return null;
}

router.get('/', requireRole('admin'), async (req, res) => {
    try {
        const [departments] = await db.promise().query(
            `SELECT d.department_id, d.department_name, d.head_name, d.description,
                    COUNT(DISTINCT e.employee_id) AS staff_count
             FROM departments d
             LEFT JOIN employees e ON e.department_id = d.department_id
             GROUP BY d.department_id, d.department_name, d.head_name, d.description
             ORDER BY d.department_name`
        );
        return res.json({
            status: 'success',
            departments: departments.map(item => ({ ...item, staff_count: Number(item.staff_count) })),
            totalDepartments: departments.length
        });
    } catch (error) {
        console.error('Department list error:', error.code || error.message);
        return res.status(500).json({ status: 'error', message: 'Unable to load departments.' });
    }
});

router.post('/', requireRole('admin'), async (req, res) => {
    const fields = readDepartmentFields(req.body);
    const validationError = validateDepartment(fields);
    if (validationError) return res.status(400).json({ status: 'error', message: validationError });

    try {
        const [result] = await db.promise().execute(
            'INSERT INTO departments (department_name, head_name, description) VALUES (?, ?, ?)',
            [fields.name, fields.headName || null, fields.description || null]
        );
        return res.status(201).json({ status: 'success', message: 'Department created.', departmentId: result.insertId });
    } catch (error) {
        console.error('Create department error:', error.code || error.message);
        if (error.code === 'ER_DUP_ENTRY') return res.status(409).json({ status: 'error', message: 'A department with that name already exists.' });
        return res.status(500).json({ status: 'error', message: 'Unable to create department.' });
    }
});

router.put('/:departmentId', requireRole('admin'), async (req, res) => {
    const departmentId = Number(req.params.departmentId);
    const fields = readDepartmentFields(req.body);
    const validationError = validateDepartment(fields);
    if (!Number.isInteger(departmentId) || departmentId < 1) {
        return res.status(400).json({ status: 'error', message: 'Enter a valid department ID.' });
    }
    if (validationError) return res.status(400).json({ status: 'error', message: validationError });

    try {
        const [existing] = await db.promise().execute(
            'SELECT department_id FROM departments WHERE department_id = ?',
            [departmentId]
        );
        if (!existing.length) return res.status(404).json({ status: 'error', message: 'Department not found.' });

        const [duplicates] = await db.promise().execute(
            'SELECT department_id FROM departments WHERE department_name = ? AND department_id <> ? LIMIT 1',
            [fields.name, departmentId]
        );
        if (duplicates.length) return res.status(409).json({ status: 'error', message: 'A department with that name already exists.' });

        await db.promise().execute(
            'UPDATE departments SET department_name = ?, head_name = ?, description = ? WHERE department_id = ?',
            [fields.name, fields.headName || null, fields.description || null, departmentId]
        );
        return res.json({ status: 'success', message: 'Department updated.' });
    } catch (error) {
        console.error('Update department error:', error.code || error.message);
        if (error.code === 'ER_DUP_ENTRY') return res.status(409).json({ status: 'error', message: 'A department with that name already exists.' });
        return res.status(500).json({ status: 'error', message: 'Unable to update department.' });
    }
});

router.delete('/:departmentId', requireRole('admin'), async (req, res) => {
    const departmentId = Number(req.params.departmentId);
    if (!Number.isInteger(departmentId) || departmentId < 1) {
        return res.status(400).json({ status: 'error', message: 'Enter a valid department ID.' });
    }

    try {
        const [departments] = await db.promise().execute(
            'SELECT department_id FROM departments WHERE department_id = ?',
            [departmentId]
        );
        if (!departments.length) return res.status(404).json({ status: 'error', message: 'Department not found.' });

        const [employees] = await db.promise().execute(
            'SELECT COUNT(*) AS employee_count FROM employees WHERE department_id = ?',
            [departmentId]
        );
        if (Number(employees[0].employee_count) > 0) {
            return res.status(409).json({ status: 'error', message: 'This department has assigned employees and cannot be deleted.' });
        }

        const [result] = await db.promise().execute(
            'DELETE FROM departments WHERE department_id = ?',
            [departmentId]
        );
        if (!result.affectedRows) return res.status(404).json({ status: 'error', message: 'Department not found.' });
        return res.json({ status: 'success', message: 'Department deleted.' });
    } catch (error) {
        console.error('Delete department error:', error.code || error.message);
        if (error.code === 'ER_ROW_IS_REFERENCED_2' || error.code === 'ER_ROW_IS_REFERENCED') {
            return res.status(409).json({ status: 'error', message: 'This department is referenced by existing records and cannot be deleted.' });
        }
        return res.status(500).json({ status: 'error', message: 'Unable to delete department.' });
    }
});

router.put('/:departmentId/head', requireRole('admin'), async (req, res) => {
    const departmentId = Number(req.params.departmentId);
    const headName = typeof req.body.head_name === 'string' ? req.body.head_name.trim() : '';
    if (!Number.isInteger(departmentId) || departmentId < 1 || headName.length > 150) {
        return res.status(400).json({ status: 'error', message: 'Enter a valid department head name.' });
    }
    try {
        const [result] = await db.promise().execute(
            'UPDATE departments SET head_name = ? WHERE department_id = ?',
            [headName || null, departmentId]
        );
        if (!result.affectedRows) {
            const [exists] = await db.promise().execute(
                'SELECT department_id FROM departments WHERE department_id = ?', [departmentId]
            );
            if (!exists.length) return res.status(404).json({ status: 'error', message: 'Department not found.' });
        }
        return res.json({ status: 'success', message: 'Department head updated.' });
    } catch (error) {
        console.error('Update department head error:', error.code || error.message);
        return res.status(500).json({ status: 'error', message: 'Unable to update department head.' });
    }
});

module.exports = router;
