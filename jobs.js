function createJobElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

let jobListings = [];

function renderJobListings(search = '') {
  const list = document.getElementById('jobListingList');
  const count = document.getElementById('jobListingCount');
  const term = search.trim().toLowerCase();
  const matches = jobListings.filter((job) =>
    [job.title, job.company, job.location, job.type].some((value) => String(value || '').toLowerCase().includes(term)));
  count.textContent = `${matches.length} ${matches.length === 1 ? 'job' : 'jobs'}`;
  list.replaceChildren();

  if (!matches.length) {
    const empty = createJobElement('p', 'empty-state', term ? 'No jobs match your search.' : 'No job listings are available.');
    list.append(empty);
    return;
  }

  matches.forEach((job) => {
    const company = String(job.company || 'Company');
    const jobType = String(job.type || 'Opportunity').replace(/^Sample listing\s*[·-]\s*/i, '');
    const row = createJobElement('article', 'job-row');
    const logo = createJobElement('div', 'company-logo small', company.slice(0, 2).toUpperCase());
    const details = createJobElement('div', 'job-copy');
    details.append(
      createJobElement('h3', '', job.title || 'Open role'),
      createJobElement('p', '', `${company} · ${job.location || 'Location not specified'}`),
      createJobElement('span', '', jobType),
    );
    if (job.isSample) details.append(createJobElement('strong', 'sample-job-badge', 'Sample listing'));
    row.append(logo, details);
    list.append(row);
  });
}

async function initializeJobsPage() {
  const session = await authApiRequest('/api/auth/session');
  if (session.user.role !== 'student') {
    window.location.replace('student-dashboard.html#overview');
    return;
  }
  sessionStorage.setItem('placementCurrentUser', JSON.stringify(session.user));
  jobListings = await placementDatabase.getAll('jobs');
  renderJobListings();
}

document.getElementById('jobSearch').addEventListener('input', (event) => {
  renderJobListings(event.currentTarget.value);
});

document.getElementById('logoutButton').addEventListener('click', async () => {
  try {
    await authApiRequest('/api/auth/logout', { method: 'POST' });
    sessionStorage.removeItem('placementCurrentUser');
    window.location.replace('index.html');
  } catch (error) {
    document.getElementById('jobListingStatus').textContent = error.message || 'Could not sign out securely.';
  }
});

initializeJobsPage().catch((error) => {
  if (error.message === 'Sign in to continue.') {
    window.location.replace('index.html?auth=required');
    return;
  }
  document.getElementById('jobListingCount').textContent = 'Jobs unavailable';
  document.getElementById('jobListingStatus').textContent = error.message || 'Could not load the jobs.';
});
