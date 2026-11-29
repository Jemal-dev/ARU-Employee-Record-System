const express = require('express');
const router = express.Router();

const db = require('../config/database');

const { requireRole } = require('../middleware/auth');


// ========================================
// GET DASHBOARD STATISTICS
// ADMINISTRATOR ONLY
// ========================================

router.get('/stats', requireRole('admin'), async (req, res) => {

    try {

        // 1. Get total and active employees
        const [summaryRows] = await db.promise().execute(

            `SELECT
                COUNT(*) AS totalEmployees,
                COALESCE(
                    SUM(
                        CASE
                            WHEN employment_status = 'Active'
                            THEN 1
                            ELSE 0
                        END
                    ), 0
                ) AS activeEmployees
             FROM employees`

        );


        // 2. Get employee distribution by employment status
        const [statusRows] = await db.promise().execute(

            `SELECT
                employment_status,
                COUNT(*) AS total
             FROM employees
             GROUP BY employment_status`

        );


        // 3. Get employee counts for all organizational units
        const [unitRows] = await db.promise().execute(

            `SELECT
                o.unit_id,
                o.unit_name,
                o.unit_type,
                COUNT(e.employee_id) AS total_employees

             FROM organizational_units o

             LEFT JOIN departments d
                ON o.unit_id = d.unit_id

             LEFT JOIN employees e
                ON d.department_id = e.department_id

             GROUP BY
                o.unit_id,
                o.unit_name,
                o.unit_type

             ORDER BY o.unit_id`

        );


        // 4. Get total number of actual departments
        const [departmentRows] = await db.promise().execute(

            `SELECT COUNT(*) AS totalDepartments
             FROM departments
             WHERE subunit_type = 'Department'`

        );


        // 5. Prepare response data
        const summary = summaryRows[0];

        const dashboardData = {

            totalEmployees: Number(summary.totalEmployees),

            activeEmployees: Number(summary.activeEmployees),

            totalDepartments: Number(
                departmentRows[0].totalDepartments
            ),

            statusDistribution: statusRows.map(item => ({

                employment_status: item.employment_status,

                total: Number(item.total)

            })),

            organizationalUnits: unitRows.map(item => ({

                unit_id: item.unit_id,

                unit_name: item.unit_name,

                unit_type: item.unit_type,

                total_employees: Number(item.total_employees)

            }))

        };


        return res.status(200).json({

            status: 'success',

            data: dashboardData

        });


    } catch (error) {

        console.error('Dashboard statistics error:', error.message);

        return res.status(500).json({

            status: 'error',

            message: 'Unable to load dashboard statistics.'

        });

    }

});


module.exports = router;