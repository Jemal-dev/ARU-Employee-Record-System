// ARU Employee Record System
// Dashboard JavaScript

document.addEventListener('DOMContentLoaded', () => {
    loadDashboard();
});


// Load administrator information and dashboard data
async function loadDashboard() {

    try {
        await loadAdminProfile();
        await loadDashboardStats();

    } catch (error) {
        console.error('Dashboard error:', error.message);
    }
}


// Load logged-in administrator
async function loadAdminProfile() {

    const response = await fetch('/api/auth/me', {
        credentials: 'same-origin'
    });

    if (response.status === 401 || response.status === 403) {
        window.location.href = 'login.html';
        return;
    }

    if (!response.ok) {
        throw new Error('Unable to load administrator information.');
    }

    const result = await response.json();
    const user = result.user;

    if (user.role !== 'admin') {
        window.location.href = 'login.html';
        return;
    }

    document.querySelector('.admin-details h3').textContent =
        user.username;

    document.querySelector('.admin-details span').textContent =
        'Administrator';

    document.querySelector('.admin-avatar').textContent =
        user.username.charAt(0).toUpperCase();
}


// Load dashboard statistics
async function loadDashboardStats() {

    const response = await fetch('/api/dashboard/stats', {
        credentials: 'same-origin'
    });

    if (response.status === 401 || response.status === 403) {
        window.location.href = 'login.html';
        return;
    }

    if (!response.ok) {
        throw new Error('Unable to load dashboard statistics.');
    }

    const result = await response.json();
    const data = result.data;

    // Update statistics cards
    document.getElementById('totalEmployees').textContent =
        data.totalEmployees;

    document.getElementById('totalDepartments').textContent =
        data.totalDepartments;

    document.getElementById('totalPositions').textContent =
        data.totalPositions;

    document.getElementById('activeEmployees').textContent =
        data.activeEmployees;

    // Display recent employees
    displayRecentEmployees(data.recentEmployees);

    // Display employee chart
    drawEmployeeChart(data.statusDistribution);
}


// Display recent employee records
function displayRecentEmployees(employees) {

    const tableBody = document.getElementById('recentEmployees');

    tableBody.innerHTML = '';

    if (!employees || employees.length === 0) {

        const row = document.createElement('tr');
        const cell = document.createElement('td');

        cell.colSpan = 5;
        cell.textContent = 'No employee records available.';

        row.appendChild(cell);
        tableBody.appendChild(row);

        return;
    }

    employees.forEach(employee => {

        const row = document.createElement('tr');

        const values = [
            employee.employee_code,
            `${employee.first_name} ${employee.last_name}`,
            employee.department_name,
            employee.position_title,
            employee.employment_status
        ];

        values.forEach(value => {

            const cell = document.createElement('td');

            cell.textContent = value || '-';

            row.appendChild(cell);

        });

        tableBody.appendChild(row);

    });
}


// Draw employee status chart
function drawEmployeeChart(statusData) {

    const canvas = document.getElementById('employeeChart');

    if (!canvas) return;

    const context = canvas.getContext('2d');

    const width = canvas.clientWidth || 500;
    const height = 260;

    const pixelRatio = window.devicePixelRatio || 1;

    canvas.width = width * pixelRatio;
    canvas.height = height * pixelRatio;

    context.scale(pixelRatio, pixelRatio);

    context.clearRect(0, 0, width, height);

    if (!statusData || statusData.length === 0) {

        context.font = '14px Arial';
        context.fillStyle = '#64748b';
        context.textAlign = 'center';

        context.fillText(
            'No employee data available yet.',
            width / 2,
            height / 2
        );

        return;
    }

    const colors = [
        '#2563eb',
        '#16a34a',
        '#f59e0b'
    ];

    const maxValue = Math.max(
        ...statusData.map(item => Number(item.total)),
        1
    );

    statusData.forEach((item, index) => {

        const y = 35 + index * 65;
        const barWidth = (Number(item.total) / maxValue) * (width - 150);

        context.font = '13px Arial';
        context.fillStyle = '#334155';
        context.textAlign = 'left';

        context.fillText(
            item.employment_status,
            5,
            y + 15
        );

        context.fillStyle = colors[index % colors.length];

        context.fillRect(
            110,
            y,
            Math.max(barWidth, 4),
            24
        );

        context.fillStyle = '#334155';

        context.fillText(
            item.total,
            120 + barWidth,
            y + 17
        );

    });
}


// Logout administrator
document.getElementById('logoutBtn').addEventListener('click', async () => {

    const logoutBtn = document.getElementById('logoutBtn');

    try {

        logoutBtn.disabled = true;

        const response = await fetch('/api/auth/logout', {
            method: 'POST',
            credentials: 'same-origin'
        });

        if (!response.ok) {
            throw new Error('Logout failed.');
        }

        window.location.href = 'login.html';

    } catch (error) {

        console.error('Logout error:', error.message);

        alert('Unable to log out. Please try again.');

        logoutBtn.disabled = false;

    }

});