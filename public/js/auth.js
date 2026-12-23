(function (global) {
  'use strict';

  async function getCurrentUser() {
    try {
      const data = await global.RadioAPI.get('/api/auth/me');
      return data.user;
    } catch (_err) {
      return null;
    }
  }

  async function requireSession(requiredRole = null) {
    const user = await getCurrentUser();
    if (!user) {
      const target = requiredRole === 'admin' ? '/login.html?tab=admin' : '/login.html';
      global.location.replace(target);
      return null;
    }
    if (requiredRole && user.role !== requiredRole) {
      if (user.role === 'admin') {
        global.location.replace('/admin/dashboard.html');
      } else {
        global.location.replace('/radio.html');
      }
      return null;
    }
    return user;
  }

  async function logout(redirect = '/login.html') {
    try {
      await global.RadioAPI.post('/api/auth/logout');
    } catch (_err) {
      // ignore
    }
    global.location.href = redirect;
  }

  function wireLogoutButtons() {
    document.querySelectorAll('[data-logout]').forEach((btn) => {
      btn.addEventListener('click', () => logout('/login.html'));
    });
  }

  global.RadioAuth = {
    getCurrentUser,
    requireSession,
    logout,
    wireLogoutButtons,
  };
})(window);
