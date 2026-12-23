'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { calculatePositionSummary } = require('../../frontend/src/js/positions');

test('position summary counts distinct valid titles and each assigned employee once', () => {
    const summary = calculatePositionSummary([
        { employee_id: 101, position_title: ' Analyst ', employment_status: 'Active' },
        { employee_id: '102', position_title: 'analyst', employment_status: 'On Leave' },
        { employee_id: 102, position_title: 'Conflicting duplicate', employment_status: 'Active' },
        { employee_id: 103, position_title: 'Engineer', employment_status: 'Active' },
        { employee_id: 104, position_title: '   ', employment_status: 'Active' },
        { employee_id: 'invalid', position_title: 'Unidentified record', employment_status: 'Active' },
        null
    ]);

    assert.deepEqual(summary, {
        positions: [
            { title: 'Analyst', total: 2, active: 1, other: 1 },
            { title: 'Engineer', total: 1, active: 1, other: 0 }
        ],
        positionTitles: 2,
        employeesAssigned: 3,
        activeEmployees: 2,
        otherStatuses: 1
    });
});

test('empty employee data returns zero totals and malformed data is unavailable', () => {
    assert.deepEqual(calculatePositionSummary([]), {
        positions: [], positionTitles: 0, employeesAssigned: 0, activeEmployees: 0, otherStatuses: 0
    });
    assert.throws(() => calculatePositionSummary(undefined), /Employee data is unavailable/);
    assert.throws(() => calculatePositionSummary({ employees: [] }), /Employee data is unavailable/);
});
