function readStorage(key, fallback) {
  try {
    const value = sessionStorage.getItem(key);
    return value ? JSON.parse(value) : fallback;
  } catch {
    sessionStorage.removeItem(key);
    return fallback;
  }
}

const currentUser = readStorage('placementCurrentUser', null);
if (!currentUser) window.location.replace('index.html');
const authenticatedUser = currentUser || { name: 'Account', role: 'student' };
const normalizedUserRole = String(authenticatedUser.role || 'student').toLowerCase();
const userRole = normalizedUserRole === 'recruiter' ? 'hr' : normalizedUserRole;
const roleDetails = {
  student: {
    label: 'Student',
    title: 'Build your professional presence.',
    description: 'Present your strengths, discover relevant roles and prepare for your next placement opportunity.',
    headline: 'Computer Science student | Future software engineer',
    skills: ['JavaScript', 'Data structures', 'React', 'SQL'],
  },
  officer: {
    label: 'College placement officer',
    title: 'Coordinate stronger campus outcomes.',
    description: 'Review candidate eligibility, manage employer relationships and guide students toward suitable opportunities.',
    headline: 'Placement officer | Campus hiring and student success',
    skills: ['Placement strategy', 'Employer relations', 'Data analytics', 'Compliance'],
  },
  hr: {
    label: 'Company HR',
    title: 'Find the right campus talent.',
    description: 'Define eligibility, evaluate candidates and build a focused pipeline for your company’s open roles.',
    headline: 'Company HR | Campus recruitment and talent acquisition',
    skills: ['Talent acquisition', 'Candidate evaluation', 'Interview planning', 'ATS management'],
  },
};
const activeRole = roleDetails[userRole] || roleDetails.student;

let companies = [];
let jobs = [];
let candidates = [];

const profileStorageKey = `placementProfile:${currentUser?.email || userRole}`;
const storedProfile = readStorage(profileStorageKey, {});
const savedProfile = {
  name: authenticatedUser.name || 'Account',
  headline: activeRole.headline,
  organization: authenticatedUser.organization || (userRole === 'student' ? 'Open to opportunities' : 'Organization pending'),
  location: 'Vadodara, India',
  skills: activeRole.skills,
  ...storedProfile,
  headline: storedProfile.headline || activeRole.headline,
  skills: storedProfile.skills?.length ? storedProfile.skills : activeRole.skills,
  organization: userRole === 'student' ? 'Open to opportunities' : storedProfile.organization || storedProfile.college || authenticatedUser.organization || 'Organization pending',
};

const profileDialog = document.getElementById('profileDialog');
const profileForm = document.getElementById('profileForm');
const companyGrid = document.getElementById('companyGrid');
const jobFeed = document.getElementById('jobFeed');
const companySearch = document.getElementById('companySearch');
const evaluationPanel = document.getElementById('evaluationPanel');
const candidateList = document.getElementById('candidateList');
const minimumMarks = document.getElementById('minimumMarks');
const minimumCgpa = document.getElementById('minimumCgpa');
const maximumBacklogs = document.getElementById('maximumBacklogs');
const roleBadge = document.getElementById('roleBadge');
const skillSearch = document.getElementById('skillSearch');
const roleWorkspace = document.getElementById('roleWorkspace');
const workspaceEyebrow = document.getElementById('workspaceEyebrow');
const workspaceTitle = document.getElementById('workspaceTitle');
const workspaceDescription = document.getElementById('workspaceDescription');
const workspaceBadge = document.getElementById('workspaceBadge');
const workspaceMetrics = document.getElementById('workspaceMetrics');

function showToast(message) {
  document.querySelector('.toast')?.remove();
  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.textContent = message;
  document.body.appendChild(toast);
  setTimeout(() => {
    toast.classList.add('is-leaving');
    toast.addEventListener('animationend', () => toast.remove(), { once: true });
  }, 2600);
}

function updateProfile(profile) {
  document.getElementById('profileName').textContent = profile.name;
  document.getElementById('profileHeadline').textContent = profile.headline;
  document.getElementById('profileOrganization').textContent = profile.organization;
  document.getElementById('profileLocation').textContent = profile.location;
  document.getElementById('profileRole').textContent = activeRole.label;
  document.getElementById('profileAvatar').textContent = profile.name.split(' ').map((part) => part[0]).join('').slice(0, 2).toUpperCase();
  document.getElementById('profileSkills').innerHTML = profile.skills.map((skill) => `<span>${skill.trim()}</span>`).join('');
  document.getElementById('profilePercent').textContent = `${Math.min(96, 68 + profile.skills.length * 3)}%`;
  document.getElementById('profileHint').textContent = `${profile.skills.length} skills listed. Keep building your profile.`;
}

function renderCompanies(search = '') {
  const filtered = companies.filter((company) => company.name.toLowerCase().includes(search.toLowerCase()) || company.sector.toLowerCase().includes(search.toLowerCase()));
  companyGrid.innerHTML = filtered.length ? filtered.map((company) => `
    <article class="company-tile">
      <div class="company-logo ${company.color}">${company.initials}</div>
      <div><h3>${company.name}</h3><p>${company.sector}</p></div>
      <span class="opening-count">${company.openings} openings</span>
      <button class="follow-btn" type="button" data-company="${company.name}">Follow</button>
    </article>`).join('') : '<p class="empty-state">No companies match your search.</p>';

  document.querySelectorAll('.follow-btn').forEach((button) => {
    button.addEventListener('click', () => {
      button.textContent = button.textContent === 'Follow' ? 'Following' : 'Follow';
      button.classList.toggle('following');
      showToast(`${button.dataset.company} updated in your network.`);
    });
  });
}

function renderJobs() {
  jobFeed.innerHTML = jobs.map((job) => `
    <article class="job-row">
      <div class="company-logo small">${job.company.slice(0, 2)}</div>
      <div class="job-copy"><h3>${job.title}</h3><p>${job.company} · ${job.location}</p><span>${job.type}</span></div>
      <div class="job-match"><strong>${job.match}</strong><span>match</span></div>
      <button class="apply-btn" type="button" data-job="${job.title}">Apply</button>
    </article>`).join('');

  document.querySelectorAll('.apply-btn').forEach((button) => {
    button.addEventListener('click', () => {
      button.textContent = 'Applied';
      button.classList.add('applied');
      showToast(`Application started for ${button.dataset.job}.`);
    });
  });
}

function renderEvaluation(search = '') {
  if (!evaluationPanel) return;
  const canEvaluate = userRole === 'hr' || userRole === 'officer';
  evaluationPanel.hidden = !canEvaluate;
  if (!canEvaluate) return;

  roleBadge.textContent = userRole === 'hr' ? 'Company HR' : 'College placement officer';
  const marksLimit = Number(minimumMarks.value);
  const cgpaLimit = Number(minimumCgpa.value);
  const backlogLimit = Number(maximumBacklogs.value);
  const evaluations = readStorage('placementEvaluations', {});
  const searchTerm = search.trim().toLowerCase();
  const visibleCandidates = candidates.filter((candidate) => `${candidate.name} ${candidate.course} ${candidate.skills}`.toLowerCase().includes(searchTerm));

  candidateList.innerHTML = visibleCandidates.length ? visibleCandidates.map((candidate) => {
    const eligible = candidate.marks >= marksLimit && candidate.cgpa >= cgpaLimit && candidate.backlogs <= backlogLimit;
    const recorded = evaluations[candidate.id];
    const status = recorded || (eligible ? 'Eligible' : 'Not eligible');
    const statusClass = status === 'Shortlisted' || status === 'Eligible' ? 'status-good' : status === 'Rejected' || status === 'Not eligible' ? 'status-bad' : 'status-pending';
    return `<article class="candidate-row">
      <span class="person-avatar candidate-avatar">${candidate.initials}</span>
      <div class="candidate-copy"><strong>${candidate.name}</strong><span>${candidate.course}</span><small>${candidate.skills}</small></div>
      <div class="candidate-metrics"><span><b>${candidate.marks}%</b> marks</span><span><b>${candidate.cgpa}</b> CGPA</span><span><b>${candidate.backlogs}</b> backlogs</span></div>
      <div class="candidate-decision"><span class="placement-status">${candidate.placement}</span><span class="eligibility-status ${statusClass}">${status}</span><div><button class="decision-btn shortlist" type="button" data-candidate="${candidate.id}" data-decision="Shortlisted">Shortlist</button><button class="decision-btn reject" type="button" data-candidate="${candidate.id}" data-decision="Rejected">Reject</button></div></div>
    </article>`;
  }).join('') : '<p class="empty-state">No student matches that skill or name.</p>';

  document.querySelectorAll('.decision-btn').forEach((button) => {
    button.addEventListener('click', () => {
      const saved = readStorage('placementEvaluations', {});
      saved[button.dataset.candidate] = button.dataset.decision;
      sessionStorage.setItem('placementEvaluations', JSON.stringify(saved));
      renderEvaluation();
      showToast(`${button.dataset.decision} decision recorded.`);
    });
  });
}

function renderRoleWorkspace() {
  const isOfficer = userRole === 'officer';
  const isHr = userRole === 'hr';
  roleWorkspace.hidden = !isOfficer && !isHr;
  if (!isOfficer && !isHr) return;

  if (isOfficer) {
    workspaceEyebrow.textContent = 'Institution operations';
    workspaceTitle.textContent = 'Manage campus placement outcomes';
    workspaceDescription.textContent = 'Monitor student readiness, employer participation, and placement progress across your institution.';
    workspaceBadge.textContent = 'Placement officer';
    workspaceMetrics.innerHTML = '<div><strong>1,284</strong><span>Registered students</span></div><div><strong>86%</strong><span>Eligible for drives</span></div><div><strong>42</strong><span>Active employers</span></div><div><strong>71.6%</strong><span>Offer conversion</span></div>';
    return;
  }

  workspaceEyebrow.textContent = 'Recruitment operations';
  workspaceTitle.textContent = 'Build your campus hiring pipeline';
  workspaceDescription.textContent = 'Compare eligible student profiles, manage open roles, and move the strongest candidates into interviews.';
  workspaceBadge.textContent = 'Company HR';
  workspaceMetrics.innerHTML = '<div><strong>248</strong><span>Applications</span></div><div><strong>86</strong><span>Eligible profiles</span></div><div><strong>12</strong><span>Open roles</span></div><div><strong>24</strong><span>Interviews scheduled</span></div>';
}

document.querySelectorAll('button').forEach((button) => {
  button.addEventListener('click', () => {
    if (button.classList.contains('icon-button')) showToast('You are all caught up.');
  });
});

document.getElementById('editProfileButton').addEventListener('click', () => {
  document.getElementById('dashboardTitle').textContent = activeRole.title;
  document.getElementById('dashboardDescription').textContent = activeRole.description;
  document.getElementById('editName').value = savedProfile.name;
  document.getElementById('editHeadline').value = savedProfile.headline;
  document.getElementById('editOrganization').value = savedProfile.organization;
  document.getElementById('editLocation').value = savedProfile.location;
  document.getElementById('editSkills').value = savedProfile.skills.join(', ');
  profileDialog.showModal();
});

document.getElementById('closeDialog').addEventListener('click', () => profileDialog.close());

profileForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const profile = {
    name: document.getElementById('editName').value.trim(),
    headline: document.getElementById('editHeadline').value.trim(),
    organization: document.getElementById('editOrganization').value.trim(),
    location: document.getElementById('editLocation').value.trim(),
    skills: document.getElementById('editSkills').value.split(',').map((skill) => skill.trim()).filter(Boolean),
  };
  sessionStorage.setItem(profileStorageKey, JSON.stringify(profile));
  updateProfile(profile);
  profileDialog.close();
  showToast('Your professional profile has been updated.');
});

companySearch.addEventListener('input', (event) => renderCompanies(event.target.value));

document.getElementById('logoutButton').addEventListener('click', async () => {
  try {
    await authApiRequest('/api/auth/logout', { method: 'POST' });
    sessionStorage.removeItem('placementCurrentUser');
    window.location.replace('index.html');
  } catch (error) {
    showToast(error.message || 'Could not sign out securely. Try again.');
  }
});

document.getElementById('evaluateButton')?.addEventListener('click', () => {
  renderEvaluation();
  showToast('Eligibility reviewed against the current criteria.');
});

skillSearch?.addEventListener('input', (event) => renderEvaluation(event.target.value));

async function initializeDashboard() {
  [companies, jobs, candidates] = await Promise.all([
    placementDatabase.getAll('companies'),
    placementDatabase.getAll('jobs'),
    placementDatabase.getAll('candidates'),
  ]);
  updateProfile(savedProfile);
  document.getElementById('dashboardTitle').textContent = activeRole.title;
  document.getElementById('dashboardDescription').textContent = activeRole.description;
  renderCompanies();
  renderJobs();
  renderEvaluation();
  renderRoleWorkspace();
}

initializeDashboard();
