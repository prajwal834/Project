const resetForm = document.getElementById('resetPasswordForm');
const resetStatus = document.getElementById('resetStatus');
const recoveryCodeStep = document.getElementById('recoveryCodeStep');
const newPasswordStep = document.getElementById('newPasswordStep');
const resetInstructions = document.getElementById('resetInstructions');
const verifyCodeButton = document.getElementById('verifyRecoveryCode');
const resetSubmitButton = document.getElementById('updatePasswordButton');
const resetEmail = document.getElementById('resetEmail');
const resetCode = document.getElementById('resetCode');
const recoveryCodeLabel = document.getElementById('recoveryCodeLabel');
let recoveryGrant = '';

let recoveryDetails;
try {
  recoveryDetails = JSON.parse(sessionStorage.getItem('placementPasswordRecovery'));
} catch {
  recoveryDetails = null;
}

if (!recoveryDetails || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recoveryDetails.email) || !['email', 'phone'].includes(recoveryDetails.channel)) {
  resetForm.hidden = false;
  recoveryCodeStep.hidden = true;
  resetInstructions.textContent = 'Start from the password recovery page to request a new code.';
  resetStatus.textContent = 'No active recovery request was found. ';
  const recoveryLink = document.createElement('a');
  recoveryLink.href = 'forgot-password.html';
  recoveryLink.textContent = 'Request a recovery code';
  resetStatus.append(recoveryLink);
} else {
  const recoveryChannel = recoveryDetails.channel;
  resetForm.hidden = false;
  resetEmail.value = recoveryDetails.email;
  recoveryCodeLabel.textContent = recoveryChannel === 'email'
    ? 'Enter the six-digit code sent to your registered email'
    : 'Enter the six-digit OTP sent to your verified phone';
  resetInstructions.textContent = recoveryChannel === 'email'
    ? 'Check your registered email and enter the recovery code. It expires in 10 minutes.'
    : 'Enter the OTP sent to your verified phone. It expires in 10 minutes.';

  verifyCodeButton.addEventListener('click', async () => {
    if (!resetEmail.reportValidity() || !resetCode.reportValidity()) return;
    verifyCodeButton.disabled = true;
    resetStatus.textContent = 'Verifying recovery code…';
    resetStatus.removeAttribute('data-error');
    try {
      const result = await recoveryApiRequest('/api/auth/verify-reset-code', {
        email: resetEmail.value.trim().toLowerCase(),
        channel: recoveryChannel,
        code: resetCode.value.trim(),
      });
      if (typeof result.grant !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(result.grant)) {
        throw new Error('The recovery server returned an invalid verification response. Request a new code.');
      }
      recoveryGrant = result.grant;
      recoveryCodeStep.hidden = true;
      newPasswordStep.hidden = false;
      resetCode.required = false;
      document.getElementById('resetTitle').textContent = 'Choose a new password';
      resetInstructions.textContent = 'Your recovery code is verified. Choose and confirm a new password.';
      resetStatus.textContent = '';
    } catch (error) {
      resetStatus.textContent = error.message || 'Could not verify the recovery code. Try again.';
      resetStatus.dataset.error = 'true';
    } finally {
      verifyCodeButton.disabled = false;
    }
  });

  resetForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!recoveryGrant) {
      resetStatus.textContent = 'Verify the recovery code before choosing a new password.';
      resetStatus.dataset.error = 'true';
      return;
    }
    const newPassword = document.getElementById('newPassword').value;
    const confirmPassword = document.getElementById('confirmPassword').value;
    if (newPassword !== confirmPassword) {
      resetStatus.textContent = 'The new passwords do not match.';
      resetStatus.dataset.error = 'true';
      return;
    }

    resetSubmitButton.disabled = true;
    resetStatus.textContent = 'Updating your password…';
    resetStatus.removeAttribute('data-error');
    try {
      const result = await recoveryApiRequest('/api/auth/reset-password', {
        channel: recoveryChannel,
        email: resetEmail.value.trim().toLowerCase(),
        grant: recoveryGrant,
        password: newPassword,
        confirmPassword,
      });
      sessionStorage.removeItem('placementPasswordRecovery');
      recoveryGrant = '';
      resetForm.hidden = true;
      resetStatus.textContent = `${result.message} `;
      const signInLink = document.createElement('a');
      signInLink.href = 'index.html';
      signInLink.textContent = 'Sign in';
      resetStatus.append(signInLink);
    } catch (error) {
      resetStatus.textContent = error.message || 'Could not update your password. Try again later.';
      resetStatus.dataset.error = 'true';
    } finally {
      resetSubmitButton.disabled = false;
    }
  });
}
