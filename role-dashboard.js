const pageRole = document.body.dataset.role;
const currentUser = (() => {
  try {
    return JSON.parse(sessionStorage.getItem('placementCurrentUser'));
  } catch {
    return null;
  }
})();
if (!currentUser) window.location.replace('index.html');

const studentOnboardingDialog = document.getElementById('studentOnboardingDialog');
const studentOnboardingForm = document.getElementById('studentOnboardingForm');
const roleOnboardingDialog = document.getElementById('roleOnboardingDialog');
const roleOnboardingForm = document.getElementById('roleOnboardingForm');
const studentEditDialog = document.getElementById('studentEditDialog');
const studentEditForm = document.getElementById('studentEditForm');
const phoneNumberPattern = /^[0-9]{7,15}$/;

function populateCountrySelector(id, selectedCode = '+91') {
  const selector = document.getElementById(id);
  if (!selector) return;
  selector.innerHTML = countryCodes.map(([country, code]) => `<option value="${code}">${country} (${code})</option>`).join('');
  selector.value = countryCodes.some(([, code]) => code === selectedCode) ? selectedCode : '+91';
}

function splitPhoneNumber(phone) {
  const match = countryCodes
    .map(([, code]) => code)
    .sort((first, second) => second.length - first.length)
    .find((code) => phone?.startsWith(code));
  return match ? { countryCode: match, phoneNumber: phone.slice(match.length).trim().replace(/\D/g, '') } : { countryCode: '+91', phoneNumber: '' };
}

function addSearchControl(id, placeholder, target, filter) {
  if (document.getElementById(id) || !target) return;
  const input = document.createElement('input');
  input.id = id;
  input.className = 'field-search';
  input.type = 'search';
  input.placeholder = placeholder;
  input.addEventListener('input', () => filter(input.value.trim().toLowerCase()));
  target.parentElement.insertBefore(input, target);
}

function setupSkillPicker(formId) {
  const form = document.getElementById(formId);
  const fieldset = form?.querySelector('.skill-fieldset');
  if (!fieldset || fieldset.dataset.ready) return fieldset;

  const skills = Array.from(fieldset.querySelectorAll('input[name="skills"]')).map((input) => input.value);
  const selected = new Set();
  fieldset.dataset.ready = 'true';
  fieldset.innerHTML = '<legend>Skills</legend><input class="field-search skill-search-input" type="search" placeholder="Search skills" /><div class="skill-suggestions"></div><div class="selected-skills"></div>';
  const searchInput = fieldset.querySelector('.skill-search-input');
  const suggestions = fieldset.querySelector('.skill-suggestions');
  const selectedSkills = fieldset.querySelector('.selected-skills');

  function render() {
    const search = searchInput.value.trim().toLowerCase();
    const visibleSkills = search ? skills.filter((skill) => skill.toLowerCase().includes(search)) : skills.filter((skill) => ['Python', 'Java'].includes(skill));
    suggestions.innerHTML = visibleSkills.filter((skill) => !selected.has(skill)).map((skill) => `<button type="button" class="skill-suggestion">${skill}</button>`).join('');
    selectedSkills.innerHTML = Array.from(selected).map((skill) => `<span class="selected-skill">${skill}<button type="button" aria-label="Remove ${skill}" data-skill="${skill}">×</button><input type="hidden" name="skills" value="${skill}" /></span>`).join('');
    suggestions.querySelectorAll('.skill-suggestion').forEach((button) => button.addEventListener('click', () => { selected.add(button.textContent); searchInput.value = ''; render(); }));
    selectedSkills.querySelectorAll('button').forEach((button) => button.addEventListener('click', () => { selected.delete(button.dataset.skill); render(); }));
  }

  searchInput.addEventListener('input', render);
  fieldset._setSkills = (values) => { values.forEach((skill) => { if (skills.includes(skill)) selected.add(skill); }); render(); };
  render();
  return fieldset;
}

function setupStudentSearches() {
  setupSkillPicker('studentEditForm');
  setupSkillPicker('studentOnboardingForm');
}

function setupOnboardingPhoneVerification(phoneInput, getPhone, watchedInputs = [phoneInput]) {
  const codeInput = document.getElementById('onboardingPhoneCode');
  const codeField = document.getElementById('onboardingPhoneCodeField');
  const status = document.getElementById('onboardingPhoneStatus');
  const sendButton = document.getElementById('sendOnboardingPhoneCode');
  const verifyButton = document.getElementById('verifyOnboardingPhoneCode');
  if (!phoneInput || !codeInput || !codeField || !status || !sendButton || !verifyButton) {
    return { isVerified: () => false };
  }

  let requestedPhone = '';
  function phoneStatusText() {
    return currentUser.phoneVerified && currentUser.phoneNumber === getPhone()
      ? 'This phone number is already verified for SMS password recovery.'
      : 'Verification is optional. Email password recovery remains available if you skip.';
  }
  status.textContent = phoneStatusText();

  function resetCodeState() {
    requestedPhone = '';
    codeInput.value = '';
    codeInput.required = false;
    codeField.hidden = true;
    verifyButton.hidden = true;
    status.textContent = phoneStatusText();
    status.removeAttribute('data-error');
  }

  watchedInputs.forEach((input) => {
    input.addEventListener('input', resetCodeState);
    input.addEventListener('change', resetCodeState);
  });

  sendButton.addEventListener('click', async () => {
    if (!phoneInput.reportValidity()) return;
    const phone = getPhone();
    if (!/^\+[1-9]\d{7,14}$/.test(phone)) {
      status.textContent = 'Enter a phone number in international format, including the country code.';
      status.dataset.error = 'true';
      return;
    }

    requestedPhone = '';
    codeInput.value = '';
    codeInput.required = false;
    codeField.hidden = true;
    verifyButton.hidden = true;
    sendButton.disabled = true;
    status.textContent = 'Sending verification code…';
    status.removeAttribute('data-error');
    try {
      const result = await authApiRequest('/api/auth/profile/phone-code', {
        method: 'POST',
        body: { phone },
      });
      requestedPhone = phone;
      codeField.hidden = false;
      verifyButton.hidden = false;
      status.textContent = result.message;
    } catch (error) {
      status.textContent = error.message || 'Could not send the verification code.';
      status.dataset.error = 'true';
    } finally {
      sendButton.disabled = false;
    }
  });

  verifyButton.addEventListener('click', async () => {
    const phone = getPhone();
    const code = codeInput.value.trim();
    if (!phone || phone !== requestedPhone) {
      status.textContent = 'Send a new verification code for this phone number.';
      status.dataset.error = 'true';
      return;
    }
    if (!/^\d{6}$/.test(code)) {
      status.textContent = 'Enter the six-digit verification code.';
      status.dataset.error = 'true';
      return;
    }

    verifyButton.disabled = true;
    status.textContent = 'Verifying phone number…';
    status.removeAttribute('data-error');
    try {
      const result = await authApiRequest('/api/auth/profile/phone', {
        method: 'POST',
        body: { phone, code },
      });
      Object.assign(currentUser, result.user);
      sessionStorage.setItem('placementCurrentUser', JSON.stringify(currentUser));
      codeInput.value = '';
      codeInput.required = false;
      codeField.hidden = true;
      verifyButton.hidden = true;
      requestedPhone = '';
      status.textContent = 'Phone verified and saved for password recovery.';
    } catch (error) {
      status.textContent = error.message || 'Could not verify the phone number.';
      status.dataset.error = 'true';
    } finally {
      verifyButton.disabled = false;
    }
  });

  return {
    isVerified: (phone) => Boolean(currentUser.phoneVerified && currentUser.phoneNumber === phone),
  };
}

function readFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve({ name: file.name, type: file.type, data: reader.result });
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function nameInitials(name) {
  return String(name).split(' ').map((part) => part[0]).join('').slice(0, 2).toUpperCase();
}

async function ensureStudentProfile() {
  if (pageRole !== 'student' || !currentUser || !studentOnboardingDialog || !studentOnboardingForm) return;

  setupStudentSearches();
  const profileKey = `profile:${currentUser.email}`;
  const existingProfile = await placementDatabase.get('profiles', profileKey);
  if (existingProfile && (currentUser.phoneVerified || existingProfile.phoneSetupSkipped)) return;

  const savedPhone = splitPhoneNumber(currentUser.phoneNumber || existingProfile?.phone || '');
  populateCountrySelector('onboardingCountryCode', savedPhone.countryCode);
  studentOnboardingForm.querySelectorAll('input[name="skills"]').forEach((input) => { input.required = false; });
  document.getElementById('onboardingName').value = currentUser.name || '';
  document.getElementById('onboardingPhone').value = savedPhone.phoneNumber;
  document.getElementById('onboardingCollege').value = existingProfile?.college || '';
  document.getElementById('onboardingPassout').value = existingProfile?.passoutYear || '';
  document.getElementById('onboardingQualification').value = existingProfile?.qualification || '';
  document.getElementById('onboardingBranch').value = existingProfile?.branch || '';
  const savedSkills = Array.isArray(existingProfile?.skills)
    ? existingProfile.skills
    : String(existingProfile?.skills || '').split(',').map((skill) => skill.trim()).filter(Boolean);
  document.getElementById('studentOnboardingForm').querySelector('.skill-fieldset')._setSkills(savedSkills);
  document.getElementById('studentOnboardingForm').querySelector('textarea[name="bio"]').value = existingProfile?.bio || '';
  document.querySelectorAll('#studentOnboardingForm input[name^="semester"]').forEach((input, index) => {
    input.value = existingProfile?.semesterCgpa?.[index] ?? '';
  });
  const pictureInput = document.getElementById('onboardingPicture');
  const resumeInput = document.getElementById('onboardingResume');
  if (existingProfile?.picture?.data) pictureInput.required = false;
  if (existingProfile?.resume?.data) resumeInput.required = false;
  const countryCode = document.getElementById('onboardingCountryCode');
  const phoneInput = document.getElementById('onboardingPhone');
  const phoneVerification = setupOnboardingPhoneVerification(
    phoneInput,
    () => `${countryCode.value}${phoneInput.value.trim()}`,
    [countryCode, phoneInput],
  );
  studentOnboardingDialog.showModal();
  await new Promise((resolve) => {
    studentOnboardingDialog.addEventListener('cancel', () => resolve(), { once: true });
    studentOnboardingForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const formData = new FormData(studentOnboardingForm);
      const pictureFile = formData.get('picture');
      const bannerFile = formData.get('banner');
      const resumeFile = formData.get('resume');
      if ((!existingProfile?.picture?.data && (!(pictureFile instanceof File) || !pictureFile.size))
        || (!existingProfile?.resume?.data && (!(resumeFile instanceof File) || !resumeFile.size))) return;

      const skills = formData.getAll('skills');
      if (!skills.length) {
        showToast('Select at least one skill.');
        return;
      }
      const phone = `${formData.get('countryCode')}${formData.get('phoneNumber').trim()}`;
      if (currentUser.phoneVerified && !phoneVerification.isVerified(phone)) {
        showToast('Use the verified recovery phone or verify this new number.');
        return;
      }
      const profile = {
        ...(existingProfile || {}),
        id: profileKey,
        email: currentUser.email,
        name: formData.get('name').trim(),
        phone: `${formData.get('countryCode')} ${formData.get('phoneNumber').trim()}`,
        phoneSetupSkipped: !currentUser.phoneVerified,
        college: formData.get('college').trim(),
        qualification: formData.get('qualification').trim(),
        branch: formData.get('branch').trim(),
        passoutYear: Number(formData.get('passoutYear')),
        semesterCgpa: [1, 2, 3, 4].map((semester) => Number(formData.get(`semester${semester}`))),
        skills,
        bio: formData.get('bio').trim(),
        picture: pictureFile instanceof File && pictureFile.size ? await readFile(pictureFile) : existingProfile?.picture,
        banner: bannerFile instanceof File && bannerFile.size ? await readFile(bannerFile) : existingProfile?.banner || null,
        resume: resumeFile instanceof File && resumeFile.size ? await readFile(resumeFile) : existingProfile?.resume,
        createdAt: new Date().toISOString(),
      };

      try {
        const accountUpdate = await authApiRequest('/api/auth/profile', {
          method: 'PATCH',
          body: {
            name: profile.name,
            email: currentUser.email,
            organization: profile.college,
            college: profile.college,
          },
        });
        await placementDatabase.put('profiles', profile);
        Object.assign(currentUser, accountUpdate.user);
        sessionStorage.setItem('placementCurrentUser', JSON.stringify(currentUser));
        studentOnboardingDialog.close();
        resolve();
      } catch (error) {
        showToast(error.message || 'Could not save your profile. Try again.');
      }
    }, { once: true });
  });
}

async function ensureRoleProfile() {
  if (pageRole === 'student' || !currentUser || !roleOnboardingDialog || !roleOnboardingForm) return;

  const profileKey = `profile:${currentUser.email}`;
  const existingProfile = await placementDatabase.get('profiles', profileKey);
  if (existingProfile && (currentUser.phoneVerified || existingProfile.phoneSetupSkipped)) return;

  const setField = (id, value) => {
    const element = document.getElementById(id);
    if (element) element.value = value || '';
  };
  const phoneInput = document.getElementById('onboardingPhone');
  setField('onboardingName', existingProfile?.name || currentUser.name);
  setField('onboardingOrganization', existingProfile?.organization || currentUser.organization);
  setField('onboardingQualification', existingProfile?.qualification);
  setField('onboardingAddress', existingProfile?.address);
  setField('onboardingPhone', currentUser.phoneNumber || existingProfile?.phone);
  if (pageRole === 'hr') {
    setField('onboardingHiringRoles', existingProfile?.hiringRoles);
    setField('onboardingWebsite', existingProfile?.website);
  } else {
    setField('onboardingCollege', existingProfile?.college);
    setField('onboardingDepartment', existingProfile?.department);
  }
  const phoneVerification = setupOnboardingPhoneVerification(phoneInput, () => phoneInput.value.trim());
  roleOnboardingDialog.showModal();

  await new Promise((resolve) => {
    roleOnboardingDialog.addEventListener('cancel', () => resolve(), { once: true });
    roleOnboardingForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const formData = new FormData(roleOnboardingForm);
      const phone = formData.get('phoneNumber').trim();
      if (currentUser.phoneVerified && !phoneVerification.isVerified(phone)) {
        showToast('Use the verified recovery phone or verify this new number.');
        return;
      }

      const profile = {
        ...(existingProfile || {}),
        id: profileKey,
        email: currentUser.email,
        role: pageRole,
        name: formData.get('name').trim(),
        organization: formData.get('organization').trim(),
        qualification: formData.get('qualification').trim(),
        phone,
        phoneSetupSkipped: !currentUser.phoneVerified,
        address: formData.get('address').trim(),
        ...(pageRole === 'hr'
          ? {
              hiringRoles: formData.get('hiringRoles').trim(),
              website: formData.get('website').trim(),
            }
          : {
              college: formData.get('college').trim(),
              department: formData.get('department').trim(),
            }),
        createdAt: existingProfile?.createdAt || new Date().toISOString(),
      };

      try {
        const accountUpdate = await authApiRequest('/api/auth/profile', {
          method: 'PATCH',
          body: {
            name: profile.name,
            email: currentUser.email,
            organization: profile.organization,
            ...(pageRole === 'officer' ? { college: profile.college } : {}),
          },
        });
        await placementDatabase.put('profiles', profile);
        Object.assign(currentUser, accountUpdate.user);
        sessionStorage.setItem('placementCurrentUser', JSON.stringify(currentUser));
        roleOnboardingDialog.close();
        resolve();
      } catch (error) {
        showToast(error.message || 'Could not save your profile. Try again.');
      }
    }, { once: true });
  });
}

function renderStudentAccount() {
  if (pageRole !== 'student' || !currentUser) return;
  const name = currentUser.name || 'Student';
  const nameElement = document.getElementById('studentProfileName');
  const avatarElement = document.getElementById('studentProfileAvatar');
  const collegeElement = document.getElementById('studentProfileCollege');
  if (nameElement) nameElement.textContent = name;
  if (avatarElement) avatarElement.textContent = name.split(' ').map((part) => part[0]).join('').slice(0, 2).toUpperCase();
  if (collegeElement && currentUser.organization) collegeElement.textContent = currentUser.organization;
}

function renderStudentProfile(profile) {
  renderStudentAccount();
  const skills = Array.isArray(profile?.skills) ? profile.skills.filter(Boolean) : String(profile?.skills || '').split(',').map((skill) => skill.trim()).filter(Boolean);
  const skillsElement = document.getElementById('studentProfileSkills');
  if (skillsElement) skillsElement.innerHTML = skills.map((skill) => `<span>${skill}</span>`).join('');
  const avatarElement = document.getElementById('studentProfileAvatar');
  if (avatarElement) {
    const initials = nameInitials(profile?.name || currentUser.name || 'Student');
    let imageElement = document.getElementById('studentProfileAvatarImage');
    let initialsElement = document.getElementById('studentProfileInitials');
    if (!imageElement) {
      avatarElement.textContent = '';
      imageElement = document.createElement('img');
      imageElement.id = 'studentProfileAvatarImage';
      imageElement.alt = 'Profile photo';
      initialsElement = document.createElement('span');
      initialsElement.id = 'studentProfileInitials';
      avatarElement.append(imageElement, initialsElement);
    }
    if (imageElement && profile?.picture?.data) {
      imageElement.src = profile.picture.data;
      imageElement.hidden = false;
      if (initialsElement) initialsElement.hidden = true;
    } else {
      if (imageElement) {
        imageElement.removeAttribute('src');
        imageElement.hidden = true;
      }
      if (initialsElement) {
        initialsElement.hidden = false;
        initialsElement.textContent = initials;
      }
    }
  }
  const coverElement = document.getElementById('studentProfileCover');
  if (coverElement) coverElement.style.backgroundImage = profile?.banner?.data ? `url(${profile.banner.data})` : '';
  const bioElement = document.getElementById('studentProfileBio');
  if (bioElement) bioElement.textContent = profile?.bio || '';
  const resumeElement = document.getElementById('studentProfileResume');
  const resumeBox = document.getElementById('studentProfileResumeBox');
  const resumeName = document.getElementById('studentProfileResumeName');
  if (resumeElement && resumeBox) {
    const hasResume = Boolean(profile?.resume?.data);
    resumeBox.hidden = !hasResume;
    resumeElement.href = profile?.resume?.data || '#';
    resumeElement.download = profile?.resume?.name || 'resume';
    if (resumeName) resumeName.textContent = profile?.resume?.name || 'Resume';
  }
  const completedFields = [
    profile?.name,
    profile?.phone,
    profile?.college,
    profile?.qualification,
    profile?.branch,
    profile?.passoutYear,
    profile?.semesterCgpa?.length === 4,
    profile?.bio,
    profile?.resume?.data,
    profile?.picture?.data,
    profile?.banner?.data,
  ].filter(Boolean).length;
  const strength = Math.min(100, Math.round(((completedFields + (skills.length ? 1 : 0)) / 12) * 100));
  const strengthElement = document.getElementById('studentProfileStrength');
  const hintElement = document.getElementById('studentProfileHint');
  if (strengthElement) strengthElement.textContent = `${strength}%`;
  if (hintElement) hintElement.textContent = `${skills.length} skills listed`;
  const strengthRing = document.querySelector('.profile-progress .progress-ring');
  if (strengthRing) strengthRing.style.setProperty('--profile-strength', `${strength}%`);
  const snapshot = {
    profileViews: 12 + (skills.length * 3),
    applications: profile?.applications?.length || 0,
    shortlists: profile?.shortlists?.length || 0,
    interviews: profile?.interviews?.length || 0,
  };
  [['studentProfileViews', snapshot.profileViews], ['studentApplications', snapshot.applications], ['studentShortlists', snapshot.shortlists], ['studentInterviews', snapshot.interviews]].forEach(([id, value]) => {
    const element = document.getElementById(id);
    if (element) element.textContent = value;
  });
}

async function setupStudentEditor() {
  if (pageRole !== 'student' || !currentUser || !studentEditDialog || !studentEditForm) return;
  setupStudentSearches();
  const profileKey = `profile:${currentUser.email}`;
  const profile = await placementDatabase.get('profiles', profileKey);
  const phone = splitPhoneNumber(profile?.phone || '');
  populateCountrySelector('editStudentCountryCode', phone.countryCode);
  document.getElementById('editStudentName').value = profile?.name || currentUser.name || '';
  document.getElementById('editStudentPhone').value = phone.phoneNumber;
  document.getElementById('editStudentEmail').value = currentUser.email || '';
  document.getElementById('editStudentQualification').value = profile?.qualification || '';
  const savedSkills = Array.isArray(profile?.skills) ? profile.skills : String(profile?.skills || '').split(',').map((skill) => skill.trim()).filter(Boolean);
  document.getElementById('studentEditForm').querySelector('.skill-fieldset')._setSkills(savedSkills);
  document.getElementById('editStudentBio').value = profile?.bio || '';
  const pictureInput = document.getElementById('editStudentPicture');
  const picturePreview = document.getElementById('editStudentPicturePreview');
  if (picturePreview && profile?.picture?.data) picturePreview.src = profile.picture.data;
  pictureInput?.addEventListener('change', () => {
    const [pictureFile] = pictureInput.files || [];
    if (!pictureFile || !picturePreview) return;
    picturePreview.src = URL.createObjectURL(pictureFile);
  });
  let selectedBannerExample = null;
  const bannerColors = {
    one: ['#171612', '#d4b57c', '#adcf9d'],
    two: ['#10231d', '#adcf9d', '#e9d7ad'],
    three: ['#102033', '#7dd3fc', '#d4b57c'],
    four: ['#321d19', '#f2b880', '#d4b57c'],
    five: ['#321d2a', '#e8a7b8', '#f2d283'],
    six: ['#102c35', '#7dd3fc', '#9be8e1'],
    seven: ['#172b21', '#adcf9d', '#d4b57c'],
    eight: ['#0a0d18', '#a7b5d8', '#d4b57c'],
  };
  document.querySelectorAll('[data-banner-example]').forEach((button) => {
    button.addEventListener('click', () => {
      const colors = bannerColors[button.dataset.bannerExample];
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1400" height="360"><rect width="1400" height="360" fill="${colors[0]}"/><path d="M0 300L300 40l260 250L850 0l550 280v80H0z" fill="${colors[1]}" opacity=".72"/><path d="M0 330L420 100l240 150L1010 30l390 190v140H0z" fill="${colors[2]}" opacity=".42"/></svg>`;
      selectedBannerExample = { name: `banner-${button.dataset.bannerExample}.svg`, type: 'image/svg+xml', data: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}` };
      document.querySelectorAll('[data-banner-example]').forEach((item) => item.classList.remove('selected'));
      button.classList.add('selected');
    });
  });

  document.getElementById('editProfileButton')?.addEventListener('click', () => studentEditDialog.showModal());
  document.getElementById('closeStudentEdit')?.addEventListener('click', () => studentEditDialog.close());
  studentEditForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      const formData = new FormData(studentEditForm);
    const name = formData.get('name').trim();
    const phoneNumber = formData.get('phoneNumber').trim();
    const phone = `${formData.get('countryCode')} ${phoneNumber}`;
    const email = formData.get('email').trim().toLowerCase();
    const qualification = formData.get('qualification').trim();
    const skills = [...new Set(formData.getAll('skills').map((skill) => skill.trim()).filter(Boolean))];
    const bio = formData.get('bio').trim();
    const pictureFile = formData.get('picture');
    const bannerFile = formData.get('banner');
    const resumeFile = formData.get('resume');
    if (!skills.length) {
      showToast('Select at least one skill.');
      return;
    }
    if (!phoneNumberPattern.test(phoneNumber)) {
      showToast('Enter 7 to 15 digits for the phone number.');
      return;
    }
    if (!(pictureFile instanceof File) || !pictureFile.size) {
      if (!profile?.picture?.data) {
        showToast('Add a profile picture to complete your profile.');
        return;
      }
    }
    const bannerData = selectedBannerExample || ((bannerFile instanceof File && bannerFile.size) ? await readFile(bannerFile) : profile?.banner);
    if (!bannerData?.data) {
      if (!profile?.banner?.data) {
        showToast('Add a profile banner to complete your profile.');
        return;
      }
    }
    const oldEmail = currentUser.email;
    const updatedProfile = { ...(profile || {}), id: `profile:${email}`, email, name, phone, qualification, skills, bio };
    if (pictureFile instanceof File && pictureFile.size) updatedProfile.picture = await readFile(pictureFile);
    if (bannerData?.data) updatedProfile.banner = bannerData;
    if (resumeFile instanceof File && resumeFile.size) updatedProfile.resume = await readFile(resumeFile);
    const accountUpdate = await authApiRequest('/api/auth/profile', {
      method: 'PATCH',
      body: { name, email },
    });
    if (email !== oldEmail) await placementDatabase.delete('profiles', profileKey);
    await placementDatabase.put('profiles', updatedProfile);
    Object.assign(currentUser, accountUpdate.user);
    sessionStorage.setItem('placementCurrentUser', JSON.stringify(currentUser));
    studentEditDialog.close();
    renderStudentProfile(updatedProfile);
      showToast('Your profile has been updated.');
    } catch (error) {
      console.error('Profile save failed:', error);
      showToast(error.message || 'Profile could not be saved. Please try again.');
    }
  });
}

let candidates = [];
let companies = [];

function showToast(message) {
  document.querySelector('.toast')?.remove();
  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.textContent = message;
  document.body.appendChild(toast);
  setTimeout(() => {
    toast.classList.add('is-leaving');
    toast.addEventListener('animationend', () => toast.remove(), { once: true });
  }, 2500);
}

async function renderStudentRequests() {
  const list = document.getElementById('studentRequestList');
  if (!list || !currentUser) return;
  const requests = (await placementDatabase.getAll('requests')).filter((request) => request.studentEmail === currentUser.email);
  const requestCount = document.getElementById('requestCount');
  if (requestCount) requestCount.textContent = requests.filter((request) => request.status === 'Pending').length;
  list.innerHTML = requests.length ? requests.map((request) => `<article class="request-row"><div><strong>${request.title}</strong><span>${request.company} · ${request.hrName}</span><p>${request.message || 'The company would like to review your profile.'}</p></div><div class="request-actions"><span class="request-status ${request.status.toLowerCase()}">${request.status}</span>${request.status === 'Pending' ? `<button type="button" class="request-btn accept" data-request="${request.id}" data-status="Accepted">Accept</button><button type="button" class="request-btn decline" data-request="${request.id}" data-status="Declined">Decline</button>` : ''}</div></article>`).join('') : '<p class="empty-state">No selection requests yet.</p>';
  list.querySelectorAll('.request-btn').forEach((button) => button.addEventListener('click', async () => {
    const request = await placementDatabase.get('requests', Number(button.dataset.request));
    await placementDatabase.put('requests', { ...request, status: button.dataset.status });
    renderStudentRequests();
    showToast(`Request ${button.dataset.status.toLowerCase()}.`);
  }));
}

let collegeGroupStudents = [];
let savedCollegeFriends = [];

function renderStudentGroupCard(student, isSaved, isFriendList = false) {
  const row = document.createElement('article');
  row.className = 'friend-row';
  const avatar = document.createElement('span');
  avatar.className = 'person-avatar';
  avatar.textContent = nameInitials(student.FullName || 'Student');
  const identity = document.createElement('div');
  const name = document.createElement('strong');
  name.textContent = student.FullName || 'Student';
  const college = document.createElement('span');
  college.textContent = student.College || 'College not set';
  identity.append(name, college);
  const button = document.createElement('button');
  button.type = 'button';
  button.className = isFriendList ? 'connect-btn remove-friend-btn' : 'connect-btn';
  button.textContent = isFriendList ? 'Remove' : isSaved ? 'Added' : 'Add friend';
  button.disabled = !isFriendList && isSaved;
  button.addEventListener('click', async () => {
    button.disabled = true;
    try {
      await authApiRequest(`/api/students/friends/${student.UserId}`, {
        method: isFriendList ? 'DELETE' : 'POST',
        ...(isFriendList ? {} : { body: {} }),
      });
      showToast(isFriendList ? 'Friend removed from your list.' : 'Student added to your friends.');
      await loadCollegeGroup();
    } catch (error) {
      showToast(error.message || 'Could not update your friends list.');
      button.disabled = false;
    }
  });
  row.append(avatar, identity, button);
  return row;
}

function renderCollegeGroup(search = '') {
  const list = document.getElementById('collegeStudentList');
  const count = document.getElementById('collegeStudentCount');
  if (!list || !count) return;
  const value = search.trim().toLowerCase();
  const filtered = collegeGroupStudents.filter((student) => String(student.FullName || '').toLowerCase().includes(value));
  count.textContent = `${collegeGroupStudents.length} students`;
  list.replaceChildren();
  if (!filtered.length) {
    const empty = document.createElement('p');
    empty.className = 'empty-state';
    empty.textContent = value ? 'No students in your college group match that search.' : 'No other students in your college group yet.';
    list.append(empty);
    return;
  }
  filtered.forEach((student) => list.append(renderStudentGroupCard(student, Boolean(student.IsFriend))));
}

function renderSavedCollegeFriends() {
  const list = document.getElementById('savedFriendList');
  if (!list) return;
  list.replaceChildren();
  if (!savedCollegeFriends.length) {
    const empty = document.createElement('p');
    empty.className = 'empty-state';
    empty.textContent = 'No friends added yet.';
    list.append(empty);
    return;
  }
  savedCollegeFriends.forEach((student) => list.append(renderStudentGroupCard(student, true, true)));
}

async function loadCollegeGroup(search = document.getElementById('collegeStudentSearch')?.value || '') {
  try {
    const result = await authApiRequest('/api/students/college-group');
    collegeGroupStudents = result.students || [];
    savedCollegeFriends = result.friends || [];
    renderCollegeGroup(search);
    renderSavedCollegeFriends();
  } catch (error) {
    collegeGroupStudents = [];
    savedCollegeFriends = [];
    renderCollegeGroup(search);
    renderSavedCollegeFriends();
    showToast(error.message || 'Could not load your college group.');
  }
}

function setupFriendSearch() {
  const search = document.getElementById('collegeStudentSearch');
  if (!search) return;
  search.addEventListener('input', () => renderCollegeGroup(search.value));
}

function setupStudentDashboardNavigation() {
  const nav = document.querySelector('.dashboard-nav');
  if (!nav) return;
  const links = Array.from(nav.querySelectorAll('a'));
  const sectionLinks = links.filter((link) => link.hasAttribute('data-student-section'));
  const activate = (activeLink) => links.forEach((link) => {
    const active = link === activeLink;
    link.classList.toggle('active', active);
    if (active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });

  sectionLinks.forEach((link) => {
    link.addEventListener('click', (event) => {
      const target = document.getElementById(link.dataset.studentSection);
      if (!target) return;
      event.preventDefault();
      history.pushState(null, '', link.hash);
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      activate(link);
    });
  });

  const initialLink = sectionLinks.find((link) => link.hash === window.location.hash)
    || links.find((link) => link.getAttribute('href') === 'index.html');
  if (initialLink) activate(initialLink);
}

function setupRequestShortcut() {
  document.getElementById('topRequestButton')?.addEventListener('click', () => document.getElementById('selectionRequests')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
}

function setupHrRequestForm() {
  if (pageRole !== 'hr' || document.getElementById('hrRequestForm')) return;
  const main = document.querySelector('main');
  if (!main) return;
  main.insertAdjacentHTML('afterbegin', '<section class="dashboard-card request-composer"><div class="card-heading"><div><span class="eyebrow subtle">Candidate outreach</span><h2>Send selection request</h2></div></div><form id="hrRequestForm" class="request-form"><input name="studentEmail" type="email" placeholder="Student email address" required /><input name="title" placeholder="Role or opportunity" required /><input name="company" placeholder="Company name" required /><textarea name="message" rows="2" placeholder="Message to the student"></textarea><button class="gold-btn" type="submit">Send request</button></form></section>');
  document.getElementById('hrRequestForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    await placementDatabase.add('requests', { studentEmail: formData.get('studentEmail').trim().toLowerCase(), title: formData.get('title').trim(), company: formData.get('company').trim(), message: formData.get('message').trim(), hrEmail: currentUser.email, hrName: currentUser.name, status: 'Pending', createdAt: new Date().toISOString() });
    event.currentTarget.reset();
    showToast('Selection request sent.');
  });
}

function renderCandidates(search = '') {
  const list = document.getElementById('candidateList');
  if (!list) return;
  const value = search.toLowerCase().trim();
  const filtered = candidates.filter((candidate) => `${candidate.name} ${candidate.course} ${candidate.skills}`.toLowerCase().includes(value));
  list.innerHTML = filtered.length ? filtered.map((candidate) => `<article class="candidate-row"><span class="person-avatar candidate-avatar">${candidate.initials}</span><div class="candidate-copy"><strong>${candidate.name}</strong><span>${candidate.course}</span><small>${candidate.skills}</small></div><div class="candidate-metrics"><span><b>${candidate.marks}%</b> marks</span><span><b>${candidate.cgpa}</b> CGPA</span><span><b>${candidate.backlogs}</b> backlogs</span></div><div class="candidate-decision"><span class="placement-status">${candidate.placement}</span><span class="eligibility-status ${candidate.marks >= 65 && candidate.cgpa >= 7.5 && candidate.backlogs === 0 ? 'status-good' : 'status-bad'}">${candidate.marks >= 65 && candidate.cgpa >= 7.5 && candidate.backlogs === 0 ? 'Eligible' : 'Not eligible'}</span><div><button class="decision-btn shortlist" type="button">Shortlist</button><button class="decision-btn reject" type="button">Reject</button></div></div></article>`).join('') : '<p class="empty-state">No student matches that search.</p>';
  list.querySelectorAll('.decision-btn').forEach((button) => button.addEventListener('click', () => showToast(`${button.textContent} decision recorded.`)));
}

function renderCompanies() {
  const grid = document.getElementById('companyGrid');
  if (!grid) return;
  grid.innerHTML = companies.map((company) => `<article class="company-tile"><div class="company-logo ${company.color}">${company.initials}</div><div><h3>${company.name}</h3><p>${company.sector}</p></div><span class="opening-count">${company.openings} openings</span><button class="follow-btn" type="button">Follow</button></article>`).join('');
  grid.querySelectorAll('.follow-btn').forEach((button) => button.addEventListener('click', () => { button.textContent = 'Following'; button.classList.add('following'); }));
}

document.getElementById('skillSearch')?.addEventListener('input', (event) => renderCandidates(event.target.value));
document.getElementById('logoutButton')?.addEventListener('click', async () => {
  try {
    await authApiRequest('/api/auth/logout', { method: 'POST' });
    sessionStorage.removeItem('placementCurrentUser');
    window.location.replace('index.html');
  } catch (error) {
    showToast(error.message || 'Could not sign out securely. Try again.');
  }
});
async function initializeRoleDashboard() {
  if (!currentUser) return;
  await ensureStudentProfile();
  await ensureRoleProfile();
  const studentProfile = currentUser?.email ? await placementDatabase.get('profiles', `profile:${currentUser.email}`) : null;
  renderStudentProfile(studentProfile);
  await setupStudentEditor();
  if (pageRole === 'student') {
    setupStudentDashboardNavigation();
    setupFriendSearch();
    await loadCollegeGroup();
    setupRequestShortcut();
    await renderStudentRequests();
  }
  setupHrRequestForm();
  [candidates, companies] = await Promise.all([
    placementDatabase.getAll('candidates'),
    placementDatabase.getAll('companies'),
  ]);
  renderCandidates();
  renderCompanies();
}

initializeRoleDashboard();
