const placementThemes = [
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
  { id: 'premium', label: 'Premium' },
];

let themeTransitionRunning = false;

function updatePlacementThemeState(selectedTheme) {
  document.body.dataset.theme = selectedTheme;
  localStorage.setItem('placementTheme', selectedTheme);
  document.querySelectorAll('[data-theme-choice]').forEach((button) => {
    const isSelected = button.dataset.themeChoice === selectedTheme;
    button.classList.toggle('active', isSelected);
    button.setAttribute('aria-checked', String(isSelected));
  });
}

function getThemeRebuildSequence() {
  const orderedItems = [
    document.querySelector('.theme-toggle'),
    document.getElementById('soundToggle'),
    document.querySelector('#alerts .activity-item.alert'),
    document.querySelector('#alerts .activity-item.neutral'),
    document.querySelector('#alerts .activity-item.good'),
    document.querySelector('#alerts'),
    ...Array.from(document.querySelectorAll('.page-shell .panel, .page-shell .job-card, .page-shell .match-item, .page-shell .stat-box, .page-shell .feature-card, .page-shell .role-section, .page-shell .auth-card'))
  ];

  return orderedItems.filter(Boolean);
}

function rebuildThemeSections() {
  getThemeRebuildSequence().forEach((section, index) => {
    section.classList.remove('theme-rebuild-item');
    const staggerDelay = 180 + index * 210;
    section.style.setProperty('--theme-rebuild-delay', `${staggerDelay}ms`);
    section.style.animationDelay = `${staggerDelay}ms`;
    requestAnimationFrame(() => section.classList.add('theme-rebuild-item'));
    section.addEventListener('animationend', () => {
      section.classList.remove('theme-rebuild-item');
      section.style.removeProperty('--theme-rebuild-delay');
      section.style.animationDelay = '';
    }, { once: true });
  });
}

function runThemeDissolve(nextTheme) {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    updatePlacementThemeState(nextTheme);
    return;
  }

  themeTransitionRunning = true;
  const themeToggle = document.querySelector('.theme-toggle');
  const soundToggle = document.getElementById('soundToggle');
  [themeToggle, soundToggle].filter(Boolean).forEach((element) => {
    element.classList.add('theme-dissolve-item');
  });

  window.setTimeout(() => {
    updatePlacementThemeState(nextTheme);
    [themeToggle, soundToggle].filter(Boolean).forEach((element) => {
      element.classList.remove('theme-dissolve-item');
    });
    rebuildThemeSections();
    themeTransitionRunning = false;
  }, 420);
}

function applyPlacementTheme(theme) {
  const selectedTheme = placementThemes.some((item) => item.id === theme) ? theme : 'premium';
  const currentTheme = document.body.dataset.theme;
  const isUserThemeChange = Boolean(currentTheme && currentTheme !== selectedTheme);

  if (isUserThemeChange && !themeTransitionRunning) {
    runThemeDissolve(selectedTheme);
    return;
  }

  updatePlacementThemeState(selectedTheme);
}

function setupPlacementTheme() {
  const themeToggle = document.createElement('button');
  themeToggle.className = 'theme-toggle';
  themeToggle.type = 'button';
  themeToggle.textContent = 'Theme';
  themeToggle.setAttribute('aria-haspopup', 'true');
  themeToggle.setAttribute('aria-expanded', 'false');

  const themeMenu = document.createElement('div');
  themeMenu.className = 'theme-menu';
  themeMenu.setAttribute('role', 'menu');
  themeMenu.innerHTML = placementThemes
    .map((theme) => `<button type="button" role="menuitemradio" data-theme-choice="${theme.id}" aria-checked="false">${theme.label}</button>`)
    .join('');

  themeToggle.addEventListener('click', () => {
    const isOpen = themeMenu.classList.toggle('is-open');
    themeToggle.setAttribute('aria-expanded', String(isOpen));
  });

  themeMenu.querySelectorAll('[data-theme-choice]').forEach((button) => {
    button.addEventListener('click', () => {
      applyPlacementTheme(button.dataset.themeChoice);
      themeMenu.classList.remove('is-open');
      themeToggle.setAttribute('aria-expanded', 'false');
    });
  });

  document.addEventListener('click', (event) => {
    if (!themeMenu.contains(event.target) && event.target !== themeToggle) {
      themeMenu.classList.remove('is-open');
      themeToggle.setAttribute('aria-expanded', 'false');
    }
  });

  document.body.append(themeToggle, themeMenu);
  updatePlacementThemeState(localStorage.getItem('placementTheme') || 'premium');
}

setupPlacementTheme();
