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


        // 3. Get total number of departments
        const [departmentRows] = await db.promise().execute(

            `SELECT COUNT(*) AS totalDepartments
             FROM departments`

        );


        // 4. Prepare response data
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
