const profileForm = document.getElementById('pendingRoleProfileForm');
const profileStatus = document.getElementById('pendingProfileStatus');
const saveProfileButton = document.getElementById('savePendingProfileButton');
let currentUser;

function setPendingStatus(message, isError = false) {
  profileStatus.textContent = message;
  profileStatus.dataset.error = String(isError);
}

function dashboardForRole(role) {
  return {
    student: 'student-dashboard.html#profile',
    hr: 'hr-dashboard.html',
    officer: 'officer-dashboard.html',
  }[role] || 'index.html';
}

async function initializePendingPage() {
  try {
    const result = await authApiRequest('/api/auth/session');
    currentUser = result.user;
    if (currentUser.accessStatus !== 'pending') {
      window.location.replace(dashboardForRole(currentUser.role));
      return;
    }
    if (!['hr', 'officer'].includes(currentUser.role)) {
      window.location.replace('index.html');
      return;
    }

    const isOfficer = currentUser.role === 'officer';
    document.getElementById('pendingHeading').textContent =
      isOfficer ? 'Complete your TPO profile' : 'Complete your company profile';
    document.getElementById('pendingFormHeading').textContent =
      isOfficer ? 'Institute and college' : 'Company information';
    document.getElementById('pendingName').value = currentUser.name || '';
    document.getElementById('pendingOrganizationField').hidden = false;
    document.getElementById('pendingOrganizationField').querySelector('input').required = true;
    document.getElementById('pendingOrganization').value = currentUser.organization || '';
    if (isOfficer) {
      document.getElementById('pendingOrganizationLabel').textContent = 'Institute name';
      document.getElementById('pendingCollegeField').hidden = false;
      document.getElementById('pendingCollege').required = true;
      document.getElementById('pendingCollege').value = currentUser.college || '';
    }

    const emailSent = sessionStorage.getItem('placementAdminEmailSent');
    const notificationStatus = document.getElementById('pendingNotificationStatus');
    notificationStatus.textContent = emailSent === 'true'
      ? 'The administrator has been emailed, and your request is available in the admin review queue.'
      : emailSent === 'false'
        ? 'Your request is available in the admin review queue. Email notification is not configured; an administrator can review it in the portal.'
        : 'Your request is available in the administrator review queue.';
  } catch (error) {
    if (error.message === 'Sign in to continue.') {
      window.location.replace('/?auth=required');
      return;
    }
    setPendingStatus(error.message || 'Could not load your account.', true);
  }
}

profileForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!currentUser) return;
  saveProfileButton.disabled = true;
  setPendingStatus('Saving your profile…');
  const body = {
    name: document.getElementById('pendingName').value.trim(),
    email: currentUser.email,
    organization: document.getElementById('pendingOrganization').value.trim(),
  };
  if (currentUser.role === 'officer') {
    body.college = document.getElementById('pendingCollege').value.trim();
  }
  try {
    const result = await authApiRequest('/api/auth/profile', { method: 'PATCH', body });
    currentUser = result.user;
    sessionStorage.setItem('placementCurrentUser', JSON.stringify(currentUser));
    setPendingStatus('Profile saved. Your account is still pending administrator approval.');
  } catch (error) {
    setPendingStatus(error.message || 'Could not save your profile.', true);
  } finally {
    saveProfileButton.disabled = false;
  }
});

document.getElementById('pendingLogoutButton').addEventListener('click', async () => {
  try {
    await authApiRequest('/api/auth/logout', { method: 'POST' });
    sessionStorage.removeItem('placementCurrentUser');
    sessionStorage.removeItem('placementAdminEmailSent');
    window.location.replace('index.html');
  } catch (error) {
    setPendingStatus(error.message || 'Could not sign out securely.', true);
  }
});

initializePendingPage();
