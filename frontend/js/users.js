(() => {
    const byId = id => document.getElementById(id);
    const tableBody = byId('userRows');
    const accountDialog = byId('accountDialog');
    const passwordDialog = byId('passwordDialog');
    let users = [];
    let employeeOptions = [];
    let currentUserId = null;
    let editingUserId = null;
    let resettingUserId = null;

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
        byId('pageMessage').textContent = text;
        byId('pageMessage').className = `rounded-xl px-4 py-3 text-sm ${success ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-700'}`;
    }

    function setFormMessage(id, text = '') {
        const element = byId(id);
        element.textContent = text;
        element.classList.toggle('hidden', !text);
    }

    function setEmployeeOptions(select, selectedId = null) {
        const options = [...employeeOptions];
        const existing = selectedId
            ? users.find(user => Number(user.employee_id) === Number(selectedId))
            : null;
        if (existing && !options.some(employee => Number(employee.employee_id) === Number(selectedId))) {
            options.push({
                employee_id: existing.employee_id,
                employee_code: existing.employee_code,
                first_name: existing.employee_name || 'Linked employee',
                last_name: ''
            });
        }
        select.innerHTML = '<option value="">No linked employee</option>' + options.map(employee => {
            const name = `${employee.first_name || ''} ${employee.last_name || ''}`.trim();
            return `<option value="${Number(employee.employee_id)}">${escapeHtml(name)} (${escapeHtml(employee.employee_code)})</option>`;
        }).join('');
        select.value = selectedId ? String(selectedId) : '';
    }

    function matchesFilters(user) {
        const query = byId('userSearch').value.trim().toLocaleLowerCase();
        const role = byId('roleFilter').value;
        const status = byId('statusFilter').value;
        const text = [user.username, user.email, user.employee_name, user.employee_code, user.role, user.account_status].join(' ').toLocaleLowerCase();
        return (!query || text.includes(query)) && (!role || user.role === role) && (!status || user.account_status === status);
    }

    function renderUsers() {
        const filtered = users.filter(matchesFilters);
        byId('emptyState').classList.toggle('hidden', filtered.length > 0);
        tableBody.classList.toggle('hidden', filtered.length === 0);
        tableBody.innerHTML = filtered.map(user => {
            const id = Number(user.user_id);
            const self = id === currentUserId;
            const active = user.account_status === 'active';
            const verified = Number(user.email_verified) === 1;
            const locked = Number(user.is_locked) === 1;
            const employee = user.employee_name
                ? `${escapeHtml(user.employee_name)} <span class="text-slate-400">(${escapeHtml(user.employee_code)})</span>`
                : '<span class="text-slate-400">Not linked</span>';
            return `<tr data-user-id="${id}" data-self="${self}">
                <td class="px-4 py-4"><strong class="block text-slate-900">${escapeHtml(user.username)}</strong><span class="mt-1 block break-all text-xs text-slate-500">${escapeHtml(user.email)}</span><span class="mt-1 block text-[11px] text-slate-400">Created ${escapeHtml(user.created_at || '—')}</span></td>
                <td class="px-4 py-4 text-slate-700">${employee}</td>
                <td class="px-4 py-4"><span class="rounded-full px-3 py-1.5 text-xs font-bold ${user.role === 'admin' ? 'bg-violet-50 text-violet-800' : 'bg-blue-50 text-blue-800'}">${user.role === 'admin' ? 'Admin' : 'Staff'}</span></td>
                <td class="px-4 py-4"><span class="rounded-full px-3 py-1.5 text-xs font-bold ${active ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-100 text-slate-600'}">${active ? 'Active' : 'Inactive'}</span>${verified ? '' : '<span class="mt-2 block text-xs font-semibold text-amber-700">Email not verified</span>'}</td>
                <td class="px-4 py-4">${locked ? '<span class="text-xs font-semibold text-rose-700">Temporarily locked</span>' : '<span class="text-xs text-slate-500">Normal</span>'}</td>
                <td class="min-w-[340px] px-4 py-4 text-right"><div class="flex flex-wrap justify-end gap-1.5">
                    <button type="button" data-action="edit" class="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-blue-200 bg-blue-50/40 px-3 py-1.5 text-xs font-semibold text-blue-700 transition hover:bg-blue-100"><svg class="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z"/></svg>Edit</button>
                    <button type="button" data-action="toggle" class="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"><svg class="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 2v10"/><path d="M5.6 5.6a9 9 0 1 0 12.8 0"/></svg>${active ? 'Deactivate' : 'Activate'}</button>
                    <button type="button" data-action="password" class="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-amber-200 bg-amber-50/50 px-3 py-1.5 text-xs font-semibold text-amber-800 transition hover:bg-amber-100"><svg class="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="15" r="4"/><path d="m10.8 12.2 8-8 3 3-2 2-2-2-2 2 2 2-2 2"/></svg>Reset password</button>
                    <button type="button" data-action="delete" ${self ? 'disabled title="You cannot delete your signed-in account."' : ''} class="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-rose-200 bg-rose-50/40 px-3 py-1.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-40"><svg class="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2m3 0-1 14H6L5 6m4 4v6m6-6v6"/></svg>Delete</button>
                </div></td>
            </tr>`;
        }).join('');
        byId('totalCount').textContent = users.length.toLocaleString();
        byId('activeCount').textContent = users.filter(user => user.account_status === 'active').length.toLocaleString();
        byId('unverifiedCount').textContent = users.filter(user => Number(user.email_verified) !== 1).length.toLocaleString();
        byId('userSummary').textContent = `${users.length} accounts · ${users.filter(user => user.role === 'admin').length} admins · ${users.filter(user => user.role === 'staff').length} staff`;
    }

    async function loadUsers({ clearMessage = true } = {}) {
        tableBody.classList.remove('hidden');
        tableBody.innerHTML = '<tr><td colspan="6" class="px-5 py-10 text-center text-slate-500">Loading accounts...</td></tr>';
        byId('emptyState').classList.add('hidden');
        if (clearMessage) byId('pageMessage').className = 'hidden rounded-xl px-4 py-3 text-sm';
        try {
            const [accountData, employeeData, profile] = await Promise.all([
                request('/api/users'),
                request('/api/users/options/employees'),
                request('/api/test/profile')
            ]);
            users = accountData.users || [];
            employeeOptions = employeeData.employees || [];
            currentUserId = Number(profile.user?.userId ?? profile.data?.user?.userId);
            byId('currentUsername').textContent = profile.user?.username ?? profile.data?.user?.username ?? 'Administrator';
            renderUsers();
        } catch (error) {
            users = [];
            tableBody.classList.add('hidden');
            byId('emptyState').classList.remove('hidden');
            byId('emptyState').innerHTML = `<p class="font-semibold text-rose-700">Unable to load accounts</p><p class="mt-1 text-sm text-slate-500">${escapeHtml(error.message)}</p>`;
            byId('userSummary').textContent = 'Account data could not be loaded.';
            showMessage(error.message);
        }
    }

    function openCreateDialog() {
        editingUserId = null;
        const form = byId('accountForm');
        form.reset();
        form.elements.namedItem('role').value = 'staff';
        form.elements.namedItem('account_status').value = 'active';
        form.elements.namedItem('username').readOnly = false;
        form.elements.namedItem('email').readOnly = false;
        byId('dialogTitle').textContent = 'Add user account';
        byId('saveAccountBtn').textContent = 'Create account';
        byId('passwordField').classList.remove('hidden');
        form.elements.namedItem('password').required = true;
        form.elements.namedItem('account_status').closest('label').classList.add('hidden');
        setEmployeeOptions(form.elements.namedItem('employee_id'));
        setFormMessage('formMessage');
        accountDialog.showModal();
    }

    function openEditDialog(user) {
        editingUserId = Number(user.user_id);
        const form = byId('accountForm');
        form.reset();
        form.elements.namedItem('username').value = user.username;
        form.elements.namedItem('email').value = user.email;
        form.elements.namedItem('role').value = user.role;
        form.elements.namedItem('account_status').value = user.account_status;
        form.elements.namedItem('username').readOnly = false;
        form.elements.namedItem('email').readOnly = false;
        byId('dialogTitle').textContent = `Edit ${user.username}`;
        byId('saveAccountBtn').textContent = 'Save changes';
        byId('passwordField').classList.add('hidden');
        form.elements.namedItem('password').required = false;
        form.elements.namedItem('account_status').closest('label').classList.remove('hidden');
        setEmployeeOptions(form.elements.namedItem('employee_id'), user.employee_id);
        setFormMessage('formMessage');
        accountDialog.showModal();
    }

    async function saveAccount(event) {
        event.preventDefault();
        const form = event.currentTarget;
        const payload = Object.fromEntries(new FormData(form));
        payload.username = payload.username.trim();
        payload.email = payload.email.trim().toLowerCase();
        payload.employee_id = payload.employee_id || null;
        if (!editingUserId) delete payload.account_status;
        setFormMessage('formMessage');
        const submit = byId('saveAccountBtn');
        submit.disabled = true;
        try {
            if (editingUserId) {
                const oldUser = users.find(user => Number(user.user_id) === editingUserId);
                const emailChanged = oldUser && oldUser.email.toLowerCase() !== payload.email;
                delete payload.password;
                const result = await request(`/api/users/${editingUserId}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
                let verificationMessage = '';
                let verificationFailed = false;
                if (emailChanged) {
                    try {
                        const verification = await request('/api/auth/verification/resend', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: payload.email }) });
                        verificationMessage = ` The email changed and must be verified. ${verification.message || 'A verification request was submitted.'}`;
                    } catch (error) {
                        verificationFailed = true;
                        verificationMessage = ` The email changed and must be verified; the verification request could not be submitted: ${error.message}`;
                    }
                }
                accountDialog.close();
                showMessage(`${result.message}${verificationMessage}`, !verificationFailed);
            } else {
                const result = await request('/api/users', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
                form.reset();
                accountDialog.close();
                showMessage(`${result.message} No invitation email is sent by this page.`, true);
            }
            await loadUsers({ clearMessage: false });
        } catch (error) {
            setFormMessage('formMessage', error.message);
        } finally { submit.disabled = false; }
    }

    tableBody.addEventListener('click', async event => {
        const button = event.target.closest('button[data-action]');
        const row = event.target.closest('tr[data-user-id]');
        if (!button || !row) return;
        const user = users.find(item => Number(item.user_id) === Number(row.dataset.userId));
        if (!user) return;
        const action = button.dataset.action;
        try {
            if (action === 'edit') openEditDialog(user);
            if (action === 'toggle') {
                const nextStatus = user.account_status === 'active' ? 'inactive' : 'active';
                const label = nextStatus === 'inactive' ? 'deactivate' : 'activate';
                if (!window.confirm(`Are you sure you want to ${label} ${user.username}'s account?`)) return;
                await request(`/api/users/${Number(user.user_id)}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ role: user.role, account_status: nextStatus }) });
                showMessage(`Account ${nextStatus === 'active' ? 'activated' : 'deactivated'}.`, true);
                await loadUsers({ clearMessage: false });
            }
            if (action === 'password') {
                resettingUserId = Number(user.user_id);
                byId('passwordForm').reset();
                byId('passwordUserLabel').textContent = `Set a new temporary password for ${user.username}.`;
                setFormMessage('passwordMessage');
                passwordDialog.showModal();
            }
            if (action === 'delete') {
                if (Number(user.user_id) === currentUserId) return;
                const confirmed = window.confirm(`Delete the account for ${user.username} (${user.email})? Their employee record and historical records are kept, but this account and its active sessions will be removed. This cannot be undone.`);
                if (!confirmed) return;
                button.disabled = true;
                const result = await request(`/api/users/${Number(user.user_id)}`, { method: 'DELETE' });
                showMessage(result.message, true);
                await loadUsers({ clearMessage: false });
            }
        } catch (error) { showMessage(error.message); }
        finally { if (button.isConnected) button.disabled = false; }
    });

    byId('passwordForm').addEventListener('submit', async event => {
        event.preventDefault();
        const password = new FormData(event.currentTarget).get('password');
        try {
            const result = await request(`/api/users/${resettingUserId}/password`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password }) });
            passwordDialog.close();
            event.currentTarget.reset();
            showMessage(result.message, true);
            await loadUsers({ clearMessage: false });
        } catch (error) { setFormMessage('passwordMessage', error.message); }
    });

    byId('addUserBtn').addEventListener('click', openCreateDialog);
    byId('accountForm').addEventListener('submit', saveAccount);
    byId('refreshBtn').addEventListener('click', loadUsers);
    byId('userSearch').addEventListener('input', renderUsers);
    byId('roleFilter').addEventListener('change', renderUsers);
    byId('statusFilter').addEventListener('change', renderUsers);
    byId('closeDialog').addEventListener('click', () => accountDialog.close());
    byId('cancelDialog').addEventListener('click', () => accountDialog.close());
    byId('closePasswordDialog').addEventListener('click', () => passwordDialog.close());
    byId('cancelPasswordDialog').addEventListener('click', () => passwordDialog.close());
    byId('menuBtn').addEventListener('click', () => {
        byId('sidebar').classList.remove('-translate-x-full');
        byId('sidebarOverlay').classList.remove('hidden');
    });
    byId('sidebarOverlay').addEventListener('click', () => {
        byId('sidebar').classList.add('-translate-x-full');
        byId('sidebarOverlay').classList.add('hidden');
    });
    byId('logoutBtn').addEventListener('click', async () => {
        try {
            await request('/api/auth/logout', { method: 'POST' });
            window.location.href = '/login.html';
        } catch (error) { showMessage(error.message); }
    });

    loadUsers();
})();
