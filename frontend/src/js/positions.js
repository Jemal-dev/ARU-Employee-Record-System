function calculatePositionSummary(employees) {
    if (!Array.isArray(employees)) throw new TypeError('Employee data is unavailable.');

    const grouped = new Map();
    const seenEmployeeIds = new Set();
    for (const employee of employees) {
        if (!employee || typeof employee !== 'object') continue;
        const employeeId = Number(employee.employee_id);
        if (!Number.isSafeInteger(employeeId) || employeeId < 1) continue;

        const title = String(employee.position_title || '').trim();
        if (!title || seenEmployeeIds.has(employeeId)) continue;
        seenEmployeeIds.add(employeeId);

        const key = title.toLocaleLowerCase();
        if (!grouped.has(key)) grouped.set(key, { title, total: 0, active: 0, other: 0 });
        const position = grouped.get(key);
        position.total += 1;
        if (employee.employment_status === 'Active') position.active += 1;
        else position.other += 1;
    }

    const positions = [...grouped.values()].sort((a, b) => a.title.localeCompare(b.title));
    return {
        positions,
        positionTitles: positions.length,
        employeesAssigned: positions.reduce((sum, position) => sum + position.total, 0),
        activeEmployees: positions.reduce((sum, position) => sum + position.active, 0),
        otherStatuses: positions.reduce((sum, position) => sum + position.other, 0)
    };
}

if (typeof module !== 'undefined' && module.exports) module.exports = { calculatePositionSummary };

(() => {
    if (typeof document === 'undefined') return;
    const rows = document.getElementById('positionRows');
    const search = document.getElementById('positionSearch');
    const message = document.getElementById('pageMessage');
    let positions = [];

    const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, character => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[character]));

    async function request(url, options = {}) {
        const response = await fetch(url, { credentials: 'same-origin', ...options });
        const raw = await response.text();
        let data = {};
        try { data = raw ? JSON.parse(raw) : {}; }
        catch { throw new Error(`Unexpected server response (HTTP ${response.status}).`); }
        if (response.status === 401) {
            window.location.href = '/login.html';
            throw new Error('Administrator sign-in is required.');
        }
        if (!response.ok) throw new Error(data.message || `Request failed (HTTP ${response.status}).`);
        return data;
    }

    function showMessage(text, success = false) {
        message.textContent = text;
        message.className = `rounded-xl px-4 py-3 text-sm ${success ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-700'}`;
    }

    function render() {
        const query = search.value.trim().toLocaleLowerCase();
        const filter = document.getElementById('assignmentFilter').value;
        const filtered = positions.filter(position => {
            const matchesText = position.title.toLocaleLowerCase().includes(query);
            const matchesAssignment = filter === 'all' || (filter === 'active' && position.active > 0) || (filter === 'no-active' && position.active === 0);
            return matchesText && matchesAssignment;
        });
        document.getElementById('emptyState').classList.toggle('hidden', filtered.length > 0);
        rows.classList.toggle('hidden', filtered.length === 0);
        rows.innerHTML = filtered.map((position, index) => `
            <tr class="transition-colors hover:bg-blue-50/40">
                <td class="px-5 py-4 text-xs font-medium tabular-nums text-slate-400">${index + 1}</td>
                <td class="px-5 py-4"><span class="font-semibold text-slate-900">${escapeHtml(position.title)}</span></td>
                <td class="px-5 py-4"><span class="inline-flex min-w-10 items-center justify-center rounded-full bg-blue-50 px-3 py-1.5 text-xs font-bold tabular-nums text-blue-800">${position.total}</span></td>
                <td class="px-5 py-4"><span class="inline-flex min-w-10 items-center justify-center rounded-full bg-emerald-50 px-3 py-1.5 text-xs font-semibold tabular-nums text-emerald-800" aria-label="${position.active} active employees">${position.active}</span></td>
                <td class="px-5 py-4"><span class="inline-flex min-w-10 items-center justify-center rounded-full bg-slate-100 px-3 py-1.5 text-xs font-semibold tabular-nums text-slate-700" aria-label="${position.other} non-active employees">${position.other}</span></td>
            </tr>`).join('');
    }

    async function loadPositions() {
        rows.classList.remove('hidden');
        rows.innerHTML = '<tr><td colspan="5" class="px-5 py-10 text-center text-slate-500">Loading positions...</td></tr>';
        document.getElementById('emptyState').classList.add('hidden');
        message.className = 'hidden rounded-xl px-4 py-3 text-sm';
        try {
            // There is no dedicated positions endpoint. The current employee-list API
            // is used to show only titles assigned to existing employee records.
            const data = await request('/api/employees');
            const summary = calculatePositionSummary(data.employees);
            positions = summary.positions;
            document.getElementById('positionCount').textContent = summary.positionTitles.toLocaleString();
            document.getElementById('assignedCount').textContent = summary.employeesAssigned.toLocaleString();
            document.getElementById('activeEmployeeCount').textContent = summary.activeEmployees.toLocaleString();
            document.getElementById('otherEmployeeCount').textContent = summary.otherStatuses.toLocaleString();
            document.getElementById('positionSummary').textContent = `${summary.positionTitles.toLocaleString()} distinct position titles represented across ${summary.employeesAssigned.toLocaleString()} employee records.`;
            render();
        } catch (error) {
            positions = [];
            document.getElementById('positionCount').textContent = '\u2014';
            document.getElementById('assignedCount').textContent = '\u2014';
            document.getElementById('activeEmployeeCount').textContent = '\u2014';
            document.getElementById('otherEmployeeCount').textContent = '\u2014';
            document.getElementById('positionSummary').textContent = 'Position data could not be loaded.';
            rows.classList.add('hidden');
            document.getElementById('emptyState').classList.remove('hidden');
            document.getElementById('emptyState').innerHTML = `<span class="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-rose-50 text-xl text-rose-700" aria-hidden="true">!</span><p class="mt-3 font-semibold text-rose-700">Unable to load positions</p><p class="mt-1 text-sm text-slate-600">${escapeHtml(error.message)} Please try again or contact an administrator if the problem continues.</p>`;
        }
    }

    search.addEventListener('input', render);
    document.getElementById('assignmentFilter').addEventListener('change', render);
    document.getElementById('refreshBtn').addEventListener('click', loadPositions);
    document.getElementById('menuBtn').addEventListener('click', () => {
        document.getElementById('sidebar').classList.remove('-translate-x-full');
        document.getElementById('sidebarOverlay').classList.remove('hidden');
    });
    document.getElementById('sidebarOverlay').addEventListener('click', () => {
        document.getElementById('sidebar').classList.add('-translate-x-full');
        document.getElementById('sidebarOverlay').classList.add('hidden');
    });
    document.getElementById('logoutBtn').addEventListener('click', async () => {
        try {
            await request('/api/auth/logout', { method: 'POST' });
            window.location.href = '/login.html';
        } catch (error) { showMessage(error.message); }
    });

    loadPositions();
})();
