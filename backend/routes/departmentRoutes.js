const express = require('express');
const db = require('../config/database');
const { requireRole } = require('../middleware/authMiddleware');

const router = express.Router();

router.get('/options', requireRole('admin'), async (req, res) => {
    try {
        const [units] = await db.promise().query(
            `SELECT unit_id, unit_name, unit_type FROM organizational_units
             WHERE unit_type IN ('College', 'School') ORDER BY unit_name`
        );
        return res.json({ status: 'success', units });
    } catch (error) {
        console.error('Department options error:', error.code || error.message);
        return res.status(500).json({ status: 'error', message: 'Unable to load organizational units.' });
    }
});

router.get('/', requireRole('admin'), async (req, res) => {
    try {
        const [departments] = await db.promise().query(
            `SELECT d.department_id, d.department_name, d.head_name, d.subunit_type, d.description,
                    o.unit_id, o.unit_name, o.unit_type,
                    COUNT(e.employee_id) AS staff_count
             FROM departments d
             JOIN organizational_units o ON o.unit_id = d.unit_id
             LEFT JOIN employees e ON e.department_id = d.department_id
             WHERE o.unit_type IN ('College', 'School') AND d.subunit_type = 'Department'
             GROUP BY d.department_id, d.department_name, d.subunit_type, d.description,
                      d.head_name, o.unit_id, o.unit_name, o.unit_type
             ORDER BY o.unit_name, d.department_name`
        );
        const [summary] = await db.promise().query(
            `SELECT COUNT(*) AS totalDepartments, COUNT(DISTINCT d.unit_id) AS totalUnits
             FROM departments d JOIN organizational_units o ON o.unit_id = d.unit_id
             WHERE o.unit_type IN ('College', 'School') AND d.subunit_type = 'Department'`
        );
        return res.json({
            status: 'success',
            departments: departments.map(item => ({ ...item, staff_count: Number(item.staff_count) })),
            totalDepartments: Number(summary[0].totalDepartments),
            totalUnits: Number(summary[0].totalUnits)
        });
    } catch (error) {
        console.error('Department list error:', error.code || error.message);
        return res.status(500).json({ status: 'error', message: 'Unable to load departments.' });
    }
});

router.post('/', requireRole('admin'), async (req, res) => {
    const name = typeof req.body.department_name === 'string' ? req.body.department_name.trim() : '';
    const unitId = Number(req.body.unit_id);
    const subunitType = 'Department';
    const description = typeof req.body.description === 'string' ? req.body.description.trim() : '';
    const headName = typeof req.body.head_name === 'string' ? req.body.head_name.trim() : '';
    if (!name || name.length > 100 || !Number.isInteger(unitId) || unitId < 1) {
        return res.status(400).json({ status: 'error', message: 'Enter a department name and choose an organizational unit.' });
    }
    if (headName.length > 150) return res.status(400).json({ status: 'error', message: 'Head name must be 150 characters or fewer.' });
    try {
        const [units] = await db.promise().execute("SELECT unit_id FROM organizational_units WHERE unit_id = ? AND unit_type IN ('College', 'School')", [unitId]);
        if (!units.length) return res.status(400).json({ status: 'error', message: 'Choose a valid organizational unit.' });
        const [result] = await db.promise().execute(
            'INSERT INTO departments (unit_id, department_name, head_name, subunit_type, description) VALUES (?, ?, ?, ?, ?)',
            [unitId, name, headName || null, subunitType, description || null]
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
    const name = typeof req.body.department_name === 'string' ? req.body.department_name.trim() : '';
    const unitId = Number(req.body.unit_id);
    const description = typeof req.body.description === 'string' ? req.body.description.trim() : '';
    const headName = typeof req.body.head_name === 'string' ? req.body.head_name.trim() : '';

    if (!Number.isInteger(departmentId) || departmentId < 1) {
        return res.status(400).json({ status: 'error', message: 'Enter a valid department ID.' });
    }
    if (!name || name.length > 100 || !Number.isInteger(unitId) || unitId < 1) {
        return res.status(400).json({ status: 'error', message: 'Enter a department name and choose an organizational unit.' });
    }
    if (headName.length > 150 || description.length > 255) {
        return res.status(400).json({ status: 'error', message: 'Department head must be 150 characters or fewer and description 255 characters or fewer.' });
    }

    try {
        const [departments] = await db.promise().execute(
            `SELECT department_id FROM departments
             WHERE department_id = ? AND subunit_type = 'Department'`,
            [departmentId]
        );
        if (!departments.length) return res.status(404).json({ status: 'error', message: 'Academic department not found.' });

        const [units] = await db.promise().execute(
            "SELECT unit_id FROM organizational_units WHERE unit_id = ? AND unit_type IN ('College', 'School')",
            [unitId]
        );
        if (!units.length) return res.status(400).json({ status: 'error', message: 'Choose a valid College or School.' });

        const [duplicates] = await db.promise().execute(
            'SELECT department_id FROM departments WHERE department_name = ? AND department_id <> ? LIMIT 1',
            [name, departmentId]
        );
        if (duplicates.length) return res.status(409).json({ status: 'error', message: 'A department with that name already exists.' });

        await db.promise().execute(
            `UPDATE departments SET department_name = ?, head_name = ?, description = ?, unit_id = ?
             WHERE department_id = ? AND subunit_type = 'Department'`,
            [name, headName || null, description || null, unitId, departmentId]
        );
        return res.json({ status: 'success', message: 'Department updated.' });
    } catch (error) {
        console.error('Update department error:', error.code || error.message);
        if (error.code === 'ER_DUP_ENTRY') return res.status(409).json({ status: 'error', message: 'A department with that name already exists.' });
        if (error.code === 'ER_NO_REFERENCED_ROW_2') return res.status(400).json({ status: 'error', message: 'Choose a valid organizational unit.' });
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
            `SELECT department_id FROM departments
             WHERE department_id = ? AND subunit_type = 'Department'`,
            [departmentId]
        );
        if (!departments.length) return res.status(404).json({ status: 'error', message: 'Academic department not found.' });

        const [employees] = await db.promise().execute(
            'SELECT COUNT(*) AS employee_count FROM employees WHERE department_id = ?',
            [departmentId]
        );
        if (Number(employees[0].employee_count) > 0) {
            return res.status(409).json({ status: 'error', message: 'This department has assigned employees and cannot be deleted.' });
        }

        const [result] = await db.promise().execute(
            `DELETE FROM departments WHERE department_id = ? AND subunit_type = 'Department'`,
            [departmentId]
        );
        if (!result.affectedRows) return res.status(404).json({ status: 'error', message: 'Academic department not found.' });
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
        const [departments] = await db.promise().execute(
            `SELECT d.department_id FROM departments d
             JOIN organizational_units o ON o.unit_id = d.unit_id
             WHERE d.department_id = ? AND d.subunit_type = 'Department' AND o.unit_type IN ('College', 'School')`,
            [departmentId]
        );
        if (!departments.length) return res.status(404).json({ status: 'error', message: 'Academic department not found.' });
        await db.promise().execute(
            `UPDATE departments d JOIN organizational_units o ON o.unit_id = d.unit_id
             SET d.head_name = ?
             WHERE d.department_id = ? AND d.subunit_type = 'Department' AND o.unit_type IN ('College', 'School')`,
            [headName || null, departmentId]
        );
        return res.json({ status: 'success', message: 'Department head updated.' });
    } catch (error) {
        console.error('Update department head error:', error.code || error.message);
        return res.status(500).json({ status: 'error', message: 'Unable to update department head.' });
    }
});

module.exports = router;
