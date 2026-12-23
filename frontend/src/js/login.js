const loginForm = document.getElementById('loginForm');

const loginMessage = document.getElementById('loginMessage');

const loginBtn = document.getElementById('loginBtn');

const passwordInput = document.getElementById('password');

const togglePassword = document.getElementById('togglePassword');


// Show and hide password
togglePassword.addEventListener('click', () => {

    const isPassword = passwordInput.type === 'password';

    passwordInput.type = isPassword ? 'text' : 'password';

    togglePassword.textContent = isPassword ? 'Hide' : 'Show';

});


// Login form submission
loginForm.addEventListener('submit', async (event) => {

    event.preventDefault();

    loginMessage.textContent = '';
    loginMessage.className = 'message';

    const email = document.getElementById('email').value.trim();

    const password = passwordInput.value;

    loginBtn.disabled = true;
    loginBtn.textContent = 'Signing in...';

    try {

        const response = await fetch('/api/auth/login', {

            method: 'POST',

            headers: {
                'Content-Type': 'application/json'
            },

            credentials: 'same-origin',

            body: JSON.stringify({
                email,
                password
            })

        });

        const result = await response.json();

        if (!response.ok) {

            throw new Error(
                result.message || 'Unable to sign in.'
            );

        }

        loginMessage.textContent = 'Login successful!';
        loginMessage.className = 'message success';

        if (result.user.role === 'admin') {

            window.location.href = 'dashboard.html';

        } else {

            loginMessage.textContent =
                'Login successful. The Staff dashboard is not available yet.';

            loginBtn.disabled = false;
            loginBtn.textContent = 'Sign In';

        }

    } catch (error) {

        loginMessage.textContent = error.message;
        loginMessage.className = 'message error';

        loginBtn.disabled = false;
        loginBtn.textContent = 'Sign In';

    }

});
