(() => {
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
            <tr class="transition hover:bg-blue-50/50">
                <td class="px-5 py-4 text-slate-400">${index + 1}</td>
                <td class="px-5 py-4"><span class="font-semibold text-slate-900">${escapeHtml(position.title)}</span></td>
                <td class="px-5 py-4"><span class="rounded-full bg-blue-50 px-3 py-1.5 text-xs font-bold text-blue-800">${position.total}</span></td>
                <td class="px-5 py-4 text-emerald-700">${position.active}</td>
                <td class="px-5 py-4 text-slate-600">${position.other}</td>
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
            const grouped = new Map();
            for (const employee of data.employees || []) {
                const title = String(employee.position_title || '').trim();
                if (!title) continue;
                const key = title.toLocaleLowerCase();
                if (!grouped.has(key)) grouped.set(key, { title, total: 0, active: 0, other: 0 });
                const item = grouped.get(key);
                item.total += 1;
                if (employee.employment_status === 'Active') item.active += 1;
                else item.other += 1;
            }
            positions = [...grouped.values()].sort((a, b) => a.title.localeCompare(b.title));
            document.getElementById('positionCount').textContent = positions.length.toLocaleString();
            document.getElementById('assignedCount').textContent = positions.reduce((sum, item) => sum + item.total, 0).toLocaleString();
            document.getElementById('positionSummary').textContent = `${positions.length} position titles currently assigned across ${positions.reduce((sum, item) => sum + item.total, 0)} employees.`;
            render();
        } catch (error) {
            positions = [];
            document.getElementById('positionCount').textContent = '—';
            document.getElementById('assignedCount').textContent = '—';
            document.getElementById('positionSummary').textContent = 'Position data could not be loaded.';
            rows.classList.add('hidden');
            document.getElementById('emptyState').classList.remove('hidden');
            document.getElementById('emptyState').innerHTML = `<p class="font-semibold text-rose-700">Unable to load positions</p><p class="mt-1 text-sm text-slate-500">${escapeHtml(error.message)} The employee-list query also depends on the unresolved organizational-unit schema.</p>`;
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
