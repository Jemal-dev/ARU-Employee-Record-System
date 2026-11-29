(() => {
    const originalFetch = window.fetch.bind(window);
    const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS']);

    async function getCsrfToken() {
        const response = await originalFetch('/api/auth/csrf-token', {
            method: 'GET',
            credentials: 'same-origin',
            cache: 'no-store',
            headers: { Accept: 'application/json' }
        });
        if (!response.ok) throw new Error('Could not verify this request. Reload the page and try again.');
        const result = await response.json();
        if (typeof result.csrfToken !== 'string') throw new Error('Could not verify this request. Reload the page and try again.');
        return result.csrfToken;
    }

    window.fetch = async (input, init = {}) => {
        const requestMethod = input instanceof Request ? input.method : 'GET';
        const method = String(init.method || requestMethod).toUpperCase();
        const requestUrl = new URL(input instanceof Request ? input.url : input, window.location.href);
        const isApiRequest = requestUrl.origin === window.location.origin && requestUrl.pathname.startsWith('/api/');
        if (!isApiRequest || safeMethods.has(method)) return originalFetch(input, init);

        const token = await getCsrfToken();
        const headers = new Headers(init.headers || (input instanceof Request ? input.headers : undefined));
        headers.set('X-CSRF-Token', token);
        return originalFetch(input, { ...init, method, headers });
    };
})();
