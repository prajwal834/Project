const recoveryForm = document.getElementById('forgotPasswordForm');
const recoveryChannel = document.getElementById('recoveryChannel');
const recoveryPhoneField = document.getElementById('recoveryPhoneField');
const recoveryPhone = document.getElementById('recoveryPhone');
const recoveryStatus = document.getElementById('recoveryStatus');

function updateRecoveryChannel() {
  const usesPhone = recoveryChannel.value === 'phone';
  recoveryPhoneField.hidden = !usesPhone;
  recoveryPhone.required = usesPhone;
  if (!usesPhone) recoveryPhone.value = '';
}

recoveryChannel.addEventListener('change', updateRecoveryChannel);

recoveryForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = recoveryForm.querySelector('button[type="submit"]');
  button.disabled = true;
  recoveryStatus.textContent = 'Sending recovery instructions…';
  recoveryStatus.removeAttribute('data-error');

  try {
    const email = document.getElementById('recoveryEmail').value.trim().toLowerCase();
    const channel = recoveryChannel.value;
    const result = await recoveryApiRequest('/api/auth/forgot-password', {
      email,
      channel,
      phone: recoveryPhone.value.trim(),
    });
    recoveryStatus.textContent = result.message;
    sessionStorage.setItem('placementPasswordRecovery', JSON.stringify({ email, channel }));
    window.location.assign('reset-password.html');
  } catch (error) {
    recoveryStatus.textContent = error.message || 'Password recovery is unavailable. Try again later.';
    recoveryStatus.dataset.error = 'true';
  } finally {
    button.disabled = false;
  }
});

updateRecoveryChannel();
