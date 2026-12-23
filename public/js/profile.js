(function () {
  'use strict';

  const { toast, showAlert, formatTimestamp } = window.RadioUI;

  async function init() {
    const user = await window.RadioAuth.requireSession();
    if (!user) return;
    window.RadioAuth.wireLogoutButtons();

    const nameInput = document.getElementById('profile-name');
    const studentIdEl = document.getElementById('profile-student-id');
    const emailEl = document.getElementById('profile-email');
    const roleEl = document.getElementById('profile-role');
    const verifiedEl = document.getElementById('profile-verified');
    const createdEl = document.getElementById('profile-created');
    const form = document.getElementById('profile-form');
    const alertBox = document.getElementById('profile-alert');

    const adminLink = document.getElementById('admin-nav-link');
    if (adminLink && user.role === 'admin') adminLink.classList.remove('hidden');

    function populate(p) {
      nameInput.value = p.name || '';
      studentIdEl.textContent = p.studentId || 'N/A (Admin)';
      emailEl.textContent = p.email;
      roleEl.textContent = p.role.toUpperCase();
      verifiedEl.textContent = p.emailVerified ? 'Verified' : 'Pending';
      createdEl.textContent = formatTimestamp(p.createdAt);
    }

    try {
      const data = await window.RadioAPI.get('/api/profile');
      populate(data.profile);
    } catch (err) {
      showAlert(alertBox, err.message);
    }

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      showAlert(alertBox, '');
      try {
        const data = await window.RadioAPI.patch('/api/profile', { name: nameInput.value.trim() });
        populate(data.profile);
        toast('Profile updated!', 'success');
        showAlert(alertBox, 'Your name has been updated.', 'success');
      } catch (err) {
        showAlert(alertBox, err.message);
      }
    });
  }

  init();
})();
