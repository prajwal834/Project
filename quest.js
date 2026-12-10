const languageOptions = ['JavaScript', 'Python', 'SQL', 'Other'];
let currentUser = null;
let questTemplates = [];

function createElement(tagName, className, text) {
  const element = document.createElement(tagName);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function setStatus(message, isError = false) {
  const status = document.getElementById('questStatus');
  status.textContent = message;
  status.dataset.error = String(isError);
}

function formatDate(value) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString();
}

function addNavigationLink(nav, href, text, isActive = false) {
  const link = createElement('a', isActive ? 'active' : '', text);
  link.href = href;
  if (isActive) link.setAttribute('aria-current', 'page');
  nav.append(link);
}

function configureRolePage(user) {
  const isPending = user.accessStatus === 'pending';
  const dashboardLink = isPending ? 'pending-access.html' : {
    student: 'index.html',
    hr: 'hr-dashboard.html#overview',
    officer: 'officer-dashboard.html#overview',
  }[user.role];
  if (!dashboardLink) throw new Error('This account role cannot use quests.');

  const roleLabels = {
    student: {
      subtitle: 'Student Quest',
      eyebrow: 'Student opportunities',
      heading: 'Quest',
      description: 'Solve coding problems, submit your work, and earn points when it is verified.',
    },
    hr: {
      subtitle: 'Recruiter Quest',
      eyebrow: 'Company HR',
      heading: 'Quest',
      description: 'Publish coding challenges for students and review their submitted solutions.',
    },
    officer: {
      subtitle: 'TPO Quest',
      eyebrow: 'Placement office',
      heading: 'Quest',
      description: 'Publish tests for students in your college group and review their solutions.',
    },
  }[user.role];
  const labels = isPending
    ? {
      subtitle: 'Approval pending',
      eyebrow: 'Quest preview',
      heading: 'Quest',
      description: 'Browse published challenges while your HR or TPO account is reviewed. Quest activity is read-only until approval.',
    }
    : roleLabels;

  document.getElementById('questHomeLink').href = dashboardLink;
  document.getElementById('questBrandSubtitle').textContent = labels.subtitle;
  document.getElementById('questEyebrow').textContent = labels.eyebrow;
  document.getElementById('questHeading').textContent = labels.heading;
  document.getElementById('questDescription').textContent = labels.description;
  document.title = `${labels.heading} | PlacementPilot`;

  const nav = document.getElementById('questNav');
  nav.replaceChildren();
  addNavigationLink(nav, dashboardLink, 'Dashboard');
  if (isPending) {
    document.getElementById('availableQuestHeading').textContent = 'Published quests';
  } else if (user.role === 'student') {
    addNavigationLink(nav, 'student-dashboard.html#profile', 'My profile');
    addNavigationLink(nav, 'jobs.html', 'Jobs');
    document.getElementById('availableQuestHeading').textContent = 'Available quests';
  } else if (user.role === 'hr') {
    addNavigationLink(nav, 'hr-dashboard.html#candidates', 'Candidates');
    document.getElementById('createQuestHeading').textContent = 'Send a quest';
    document.getElementById('questAudienceNote').textContent = 'HR quests are available to all students.';
  } else {
    addNavigationLink(nav, 'officer-dashboard.html#students', 'Students');
    document.getElementById('createQuestHeading').textContent = 'Create a college quest';
    document.getElementById('questAudienceNote').textContent = 'This test is visible only to students whose saved college matches your TPO college.';
    document.getElementById('collegeGroupSection').hidden = false;
    const collegeInput = document.getElementById('collegeGroupName');
    collegeInput.value = user.college || user.organization || '';
    collegeInput.placeholder = 'Enter your college name';
    collegeInput.readOnly = Boolean(user.college);
    document.getElementById('collegeGroupForm').querySelector('button[type="submit"]').disabled = Boolean(user.college);
    document.getElementById('collegeGroupHelp').textContent = user.college
      ? 'This TPO account is assigned to this college. Contact an administrator if it needs to change.'
      : 'Set your college once to form a private group from students with the matching college.';
    document.getElementById('leaderboardScope').textContent = 'College ranking';
  }
  if (user.role !== 'officer') {
    document.getElementById('leaderboardScope').textContent = 'Global ranking';
  }

  if (isPending) {
    document.getElementById('createQuestSection').hidden = true;
    document.getElementById('managedQuestSection').hidden = true;
    document.getElementById('studentQuestSection').hidden = false;
    document.getElementById('collegeGroupSection').hidden = true;
    document.getElementById('rankingButton').hidden = true;
    return;
  }

  document.getElementById('createQuestSection').hidden = user.role === 'student';
  document.getElementById('managedQuestSection').hidden = user.role === 'student';
  document.getElementById('studentQuestSection').hidden = user.role !== 'student';
  document.getElementById('createQuestForm').querySelector('button[type="submit"]').disabled =
    user.role === 'officer' && !user.college;
}

function renderTemplatePreview(template) {
  const preview = document.getElementById('questTemplatePreview');
  preview.replaceChildren();
  if (!template) return;
  preview.append(
    createElement('span', 'quest-category', template.category),
    createElement('h3', '', template.title),
    createElement('p', '', template.prompt),
    createElement('strong', 'quest-points', `${template.points} ranking points`),
  );
}

function renderTemplateOptions(templates) {
  questTemplates = templates;
  const select = document.getElementById('questTemplate');
  select.replaceChildren();
  templates.forEach((template) => {
    const option = createElement('option', '', `${template.category} · ${template.title} (${template.points} pts)`);
    option.value = template.key;
    select.append(option);
  });
  renderTemplatePreview(templates[0]);
  select.addEventListener('change', () => {
    renderTemplatePreview(templates.find((template) => template.key === select.value));
  });
  if (!templates.length) {
    document.getElementById('createQuestForm').querySelector('button[type="submit"]').disabled = true;
    setStatus('No starter problems are available.', true);
  }
}

function renderEmpty(container, title, detail) {
  const empty = createElement('div', 'empty-quest');
  empty.append(createElement('strong', '', title), createElement('span', '', detail));
  container.replaceChildren(empty);
}

function renderStudentQuests(quests, allowSubmission = true) {
  const list = document.getElementById('questList');
  list.replaceChildren();
  if (!quests.length) {
    renderEmpty(list, 'No quests yet', 'New challenges published by HR or your TPO will appear here.');
    return;
  }

  quests.forEach((quest) => {
    const card = createElement('article', 'quest-card');
    const header = createElement('div', 'quest-card-heading');
    const titleBlock = createElement('div');
    titleBlock.append(
      createElement('span', 'quest-category', quest.Category),
      createElement('h3', '', quest.Title),
    );
    const state = !allowSubmission
      ? createElement('span', 'quest-state pending', 'View only')
      : quest.VerifiedAt
        ? createElement('span', 'quest-state verified', `Verified · +${quest.PointsAwarded || 0} pts`)
        : quest.SubmissionId
          ? createElement('span', 'quest-state pending', 'Submitted · awaiting review')
          : createElement('span', 'quest-state open', 'Not submitted');
    header.append(titleBlock, state);

    const prompt = createElement('p', 'quest-prompt', quest.Prompt);
    const meta = createElement('div', 'quest-meta');
    meta.append(
      createElement('span', '', `${quest.Points} points`),
      createElement('span', '', `From ${quest.CreatorName || 'Placement team'}`),
    );
    if (formatDate(quest.CreatedAt)) meta.append(createElement('span', '', `Published ${formatDate(quest.CreatedAt)}`));
    card.append(header, prompt, meta);

    if (!allowSubmission) {
      card.append(createElement('p', 'quest-note', 'Solutions, rankings, and student information are available after administrator approval.'));
      list.append(card);
      return;
    }

    if (quest.VerifiedAt) {
      const saved = createElement('pre', 'quest-solution');
      saved.append(createElement('code', '', quest.Solution || ''));
      card.append(saved, createElement('p', 'quest-note', `Verified on ${formatDate(quest.VerifiedAt)}. Your solution is locked.`));
    } else {
      const form = createElement('form', 'quest-solution-form');
      const languageLabel = createElement('label', '', 'Solution language');
      const language = document.createElement('select');
      language.name = 'language';
      languageOptions.forEach((name) => {
        const option = createElement('option', '', name);
        option.value = name;
        language.append(option);
      });
      language.value = quest.Language || (quest.Title.includes('SQL') ? 'SQL' : 'JavaScript');
      languageLabel.append(language);

      const solutionLabel = createElement('label', '', 'Your solution');
      const solution = document.createElement('textarea');
      solution.name = 'solution';
      solution.maxLength = 20000;
      solution.rows = 10;
      solution.required = true;
      solution.placeholder = 'Paste your code and a short explanation here.';
      solution.value = quest.Solution || '';
      solutionLabel.append(solution);
      const submit = createElement('button', 'gold-btn', quest.SubmissionId ? 'Update solution' : 'Submit solution');
      submit.type = 'submit';
      form.append(languageLabel, solutionLabel, createElement('p', 'quest-note', 'Solutions are reviewed by the publisher; code is not executed by the website.'), submit);
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        submit.disabled = true;
        try {
          await authApiRequest(`/api/quests/${quest.QuestId}/submissions`, {
            method: 'POST',
            body: { language: language.value, solution: solution.value },
          });
          setStatus('Solution submitted. It can be updated until the reviewer verifies it.');
          await loadQuestData();
        } catch (error) {
          setStatus(error.message || 'Could not submit the solution.', true);
          submit.disabled = false;
        }
      });
      card.append(form);
    }
    list.append(card);
  });
}

function renderSubmission(quest, submission) {
  const card = createElement('article', 'quest-submission');
  const heading = createElement('div', 'quest-card-heading');
  const identity = createElement('div');
  identity.append(
    createElement('strong', '', submission.StudentName || 'Student'),
    createElement('span', 'quest-meta', submission.StudentCollege || 'College not set'),
  );
  const status = submission.VerifiedAt
    ? createElement('span', 'quest-state verified', `Verified · +${submission.PointsAwarded || 0} pts`)
    : createElement('span', 'quest-state pending', 'Awaiting verification');
  heading.append(identity, status);
  const details = createElement('p', 'quest-note', `${submission.Language || 'Language not specified'}${formatDate(submission.SubmittedAt) ? ` · Submitted ${formatDate(submission.SubmittedAt)}` : ''}`);
  const solution = createElement('pre', 'quest-solution');
  solution.append(createElement('code', '', submission.Solution || ''));
  card.append(heading, details, solution);
  if (!submission.VerifiedAt) {
    const verify = createElement('button', 'gold-btn', `Verify and award ${quest.Points} points`);
    verify.type = 'button';
    verify.addEventListener('click', async () => {
      verify.disabled = true;
      try {
        await authApiRequest(`/api/quests/${quest.QuestId}/submissions/${submission.SubmissionId}/verify`, { method: 'POST', body: {} });
        setStatus('Solution verified. Ranking points were awarded once.');
        await loadQuestData();
      } catch (error) {
        setStatus(error.message || 'Could not verify the solution.', true);
        verify.disabled = false;
      }
    });
    card.append(verify);
  }
  return card;
}

function renderManagedQuests(quests) {
  const list = document.getElementById('managedQuestList');
  list.replaceChildren();
  if (!quests.length) {
    renderEmpty(list, 'No quests published yet', 'Choose one of the starter problems above to publish your first challenge.');
    return;
  }

  const grouped = new Map();
  quests.forEach((row) => {
    if (!grouped.has(row.QuestId)) {
      grouped.set(row.QuestId, { ...row, submissions: [] });
    }
    if (row.SubmissionId) grouped.get(row.QuestId).submissions.push(row);
  });

  grouped.forEach((quest) => {
    const card = createElement('article', 'quest-card');
    const header = createElement('div', 'quest-card-heading');
    const title = createElement('div');
    title.append(createElement('span', 'quest-category', quest.Category), createElement('h3', '', quest.Title));
    header.append(title, createElement('span', 'quest-points', `${quest.Points} points`));
    card.append(header, createElement('p', 'quest-prompt', quest.Prompt));
    const submissions = createElement('div', 'quest-submission-list');
    if (!quest.submissions.length) {
      submissions.append(createElement('p', 'quest-note', 'No student submissions yet.'));
    } else {
      quest.submissions.forEach((submission) => submissions.append(renderSubmission(quest, submission)));
    }
    card.append(submissions);
    list.append(card);
  });
}

function renderCollegeGroup(students) {
  const list = document.getElementById('collegeStudentList');
  document.getElementById('collegeGroupCount').textContent = `${students.length} students`;
  list.replaceChildren();
  if (!students.length) {
    renderEmpty(list, 'No students in this group yet', 'Students are added automatically when their saved college matches your TPO college.');
    return;
  }
  students.forEach((student) => {
    const row = createElement('article', 'quest-roster-row');
    row.append(createElement('span', 'quest-avatar', initials(student.FullName)), createElement('strong', '', student.FullName));
    list.append(row);
  });
}

function initials(name) {
  return String(name || 'Student').trim().split(/\s+/).map((part) => part[0]).join('').slice(0, 2).toUpperCase();
}

async function loadQuestData() {
  const result = await authApiRequest('/api/quests');
  if (currentUser.role === 'student' || currentUser.accessStatus === 'pending') {
    renderStudentQuests(result.quests || [], currentUser.accessStatus !== 'pending');
  }
  else renderManagedQuests(result.quests || []);
  if (currentUser.role === 'officer') renderCollegeGroup(result.students || []);
}

async function loadLeaderboard() {
  const list = document.getElementById('leaderboardList');
  list.replaceChildren();
  try {
    const result = await authApiRequest('/api/quests/leaderboard');
    const rankings = result.rankings || [];
    const yourRanking = document.getElementById('yourRanking');
    yourRanking.replaceChildren();
    const yourTitle = createElement('strong', '', 'Your ranking');
    const yourEntry = rankings.find((student) => student.UserId === currentUser.id);
    yourRanking.append(yourTitle);
    if (yourEntry) {
      yourRanking.append(createElement(
        'span',
        '',
        `#${yourEntry.RankNum} · ${yourEntry.Points} points · ${yourEntry.VerifiedQuests} verified`,
      ));
    }
    if (!rankings.length) {
      renderEmpty(list, 'No verified solutions yet', 'Points appear here after a reviewer verifies a student solution.');
      return;
    }
    const table = document.createElement('table');
    table.className = 'quest-ranking-table';
    const head = document.createElement('thead');
    const headRow = document.createElement('tr');
    ['Rank', 'Student', 'College', 'Points', 'Verified'].forEach((label) => {
      headRow.append(createElement('th', '', label));
    });
    head.append(headRow);
    const body = document.createElement('tbody');
    rankings.forEach((student) => {
      const row = document.createElement('tr');
      if (student.UserId === currentUser.id) row.className = 'current-user';
      row.append(
        createElement('td', '', `#${student.RankNum}`),
        createElement('td', '', student.FullName),
        createElement('td', '', student.College || '—'),
        createElement('td', '', String(student.Points)),
        createElement('td', '', String(student.VerifiedQuests)),
      );
      body.append(row);
    });
    table.append(head, body);
    const tableWrap = createElement('div', 'quest-ranking-table-wrap');
    tableWrap.append(table);
    list.append(tableWrap);
  } catch (error) {
    setStatus(error.message || 'Could not load the rankings.', true);
    document.getElementById('yourRanking').replaceChildren();
    renderEmpty(list, 'Rankings unavailable', 'Try again after the database connection is restored.');
  }
}

async function loadQuestTemplates() {
  const result = await authApiRequest('/api/quests/templates');
  renderTemplateOptions(result.templates || []);
}

async function initializeQuestPage() {
  const session = await authApiRequest('/api/auth/session');
  currentUser = session.user;
  sessionStorage.setItem('placementCurrentUser', JSON.stringify(currentUser));
  configureRolePage(currentUser);

  if (currentUser.role !== 'student' && currentUser.accessStatus !== 'pending') await loadQuestTemplates();
  await loadQuestData();
}

const rankingButton = document.getElementById('rankingButton');
const rankingPanel = document.getElementById('leaderboardPanel');
const rankingBackdrop = document.getElementById('rankingBackdrop');
const questTopbar = rankingButton.closest('.dashboard-topbar');

function positionRankingSidebar() {
  const buttonRect = rankingButton.getBoundingClientRect();
  const panelWidth = Math.min(560, window.innerWidth - 24);
  const maxRight = Math.max(12, window.innerWidth - panelWidth - 12);
  const right = Math.min(maxRight, Math.max(12, window.innerWidth - buttonRect.right));
  const top = Math.min(buttonRect.bottom + 8, Math.max(12, window.innerHeight - 300));
  rankingPanel.style.right = `${right}px`;
  rankingPanel.style.top = `${Math.max(12, top)}px`;
}

function setRankingSidebarOpen(open) {
  rankingPanel.hidden = !open;
  rankingBackdrop.hidden = !open;
  questTopbar.classList.toggle('ranking-open', open);
  rankingButton.setAttribute('aria-expanded', String(open));
  if (open) {
    positionRankingSidebar();
    document.getElementById('closeRankingButton').focus();
    loadLeaderboard();
  } else {
    rankingButton.focus();
  }
}

rankingButton.addEventListener('click', () => setRankingSidebarOpen(rankingPanel.hidden));
document.getElementById('closeRankingButton').addEventListener('click', () => setRankingSidebarOpen(false));
rankingBackdrop.addEventListener('click', () => setRankingSidebarOpen(false));
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !rankingPanel.hidden) setRankingSidebarOpen(false);
});
window.addEventListener('resize', () => {
  if (!rankingPanel.hidden) positionRankingSidebar();
});

document.getElementById('refreshRankingButton').addEventListener('click', loadLeaderboard);

document.getElementById('createQuestForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = event.currentTarget.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    await authApiRequest('/api/quests', {
      method: 'POST',
      body: { templateKey: document.getElementById('questTemplate').value },
    });
    setStatus(currentUser.role === 'officer'
      ? 'College test published to your student group.'
      : 'Quest published to all students.');
    await loadQuestData();
  } catch (error) {
    setStatus(error.message || 'Could not publish the quest.', true);
  } finally {
    button.disabled = currentUser.role === 'officer' && !currentUser.college;
  }
});

document.getElementById('collegeGroupForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const college = document.getElementById('collegeGroupName').value.trim();
  if (!college) {
    setStatus('Enter your college name to manage its student group.', true);
    return;
  }
  const button = event.currentTarget.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    const result = await authApiRequest('/api/auth/profile', {
      method: 'PATCH',
      body: { name: currentUser.name, email: currentUser.email, college },
    });
    currentUser = result.user;
    sessionStorage.setItem('placementCurrentUser', JSON.stringify(currentUser));
    document.getElementById('collegeGroupName').readOnly = true;
    document.getElementById('collegeGroupHelp').textContent =
      'This TPO account is assigned to this college. Contact an administrator if it needs to change.';
    document.getElementById('createQuestForm').querySelector('button[type="submit"]').disabled = false;
    setStatus('College saved. The group now includes students with the matching college name.');
    await loadQuestData();
  } catch (error) {
    setStatus(error.message || 'Could not save your TPO college.', true);
  } finally {
    button.disabled = Boolean(currentUser.college);
  }
});

document.getElementById('logoutButton').addEventListener('click', async () => {
  try {
    await authApiRequest('/api/auth/logout', { method: 'POST' });
    sessionStorage.removeItem('placementCurrentUser');
    window.location.replace('index.html');
  } catch (error) {
    setStatus(error.message || 'Could not sign out securely. Try again.', true);
  }
});

initializeQuestPage().catch((error) => {
  if (error.message === 'Sign in to continue.') {
    window.location.replace('index.html?auth=required');
    return;
  }
  setStatus(error.message || 'Could not load quests.', true);
});
