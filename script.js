const loginTab = document.getElementById('loginTab');
const registerTab = document.getElementById('registerTab');
const authTitle = document.getElementById('authTitle');
const loginForm = document.getElementById('loginForm');
const registerForm = document.getElementById('registerForm');
const registerRole = document.getElementById('registerRole');
const loginRole = document.getElementById('loginRole');
let audioContext;
let toastTimer;
let soundEnabled = localStorage.getItem('placementSoundEnabled') !== 'false';

const roleData = {
  student: {
    headline: 'Your placement journey, intelligently guided.',
    text: 'Track skills, refine your resume and stay aligned with the roles that best match your profile and ambitions.',
    items: ['Resume intelligence', 'Skill gap analysis', 'Company Recruiter Quest'],
  },
  hr: {
    headline: 'Build a sharper, faster hiring pipeline.',
    text: 'Screen candidates with precision, compare skill depth and keep your entire hiring workflow beautifully organized.',
    items: ['Job posting', 'Candidate shortlisting', 'Interview scheduling'],
  },
  officer: {
    headline: 'See your full placement ecosystem in real time.',
    text: 'Monitor institutional outcomes, trend performance and keep every placement strategy data-backed and strategic.',
    items: ['Performance analytics', 'Outcome forecasting', 'Trend reporting'],
  },
};

const roleHeadline = document.getElementById('roleHeadline');
const roleText = document.getElementById('roleText');
const roleList = document.getElementById('roleList');
const headerCta = document.getElementById('headerCta');

function playClickSound() {
  if (!soundEnabled) return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) return;

  audioContext ||= new AudioContextClass();
  if (audioContext.state === 'suspended') audioContext.resume();
  const now = audioContext.currentTime;
  const oscillator = audioContext.createOscillator();
  const gain = audioContext.createGain();

  oscillator.type = 'sine';
  oscillator.frequency.setValueAtTime(520, now);
  oscillator.frequency.exponentialRampToValueAtTime(760, now + 0.08);
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(0.07, now + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);
  oscillator.connect(gain);
  gain.connect(audioContext.destination);
  oscillator.start(now);
  oscillator.stop(now + 0.13);
}

function playHoverSound() {
  if (!soundEnabled) return;
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) return;

  audioContext ||= new AudioContextClass();
  if (audioContext.state === 'suspended') audioContext.resume();
  const now = audioContext.currentTime;
  const oscillator = audioContext.createOscillator();
  const gain = audioContext.createGain();

  oscillator.type = 'sine';
  oscillator.frequency.setValueAtTime(680, now);
  oscillator.frequency.exponentialRampToValueAtTime(820, now + 0.06);
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(0.04, now + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.07);
  oscillator.connect(gain);
  gain.connect(audioContext.destination);
  oscillator.start(now);
  oscillator.stop(now + 0.08);
}

function updateSoundToggle(button) {
  button.textContent = soundEnabled ? 'Sound on' : 'Sound off';
  button.setAttribute('aria-pressed', String(soundEnabled));
  button.setAttribute('aria-label', soundEnabled ? 'Turn sound effects off' : 'Turn sound effects on');
  button.classList.toggle('is-muted', !soundEnabled);
}

function setupSoundToggle() {
  const button = document.createElement('button');
  button.id = 'soundToggle';
  button.className = 'sound-toggle';
  button.type = 'button';
  updateSoundToggle(button);
  button.addEventListener('click', () => {
    soundEnabled = !soundEnabled;
    localStorage.setItem('placementSoundEnabled', String(soundEnabled));
    updateSoundToggle(button);
    if (soundEnabled) playClickSound();
  });
  document.body.appendChild(button);
}

function showToast(message) {
  document.querySelector('.toast')?.remove();
  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.textContent = message;
  document.body.appendChild(toast);

  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.classList.add('is-leaving');
    toast.addEventListener('animationend', () => toast.remove(), { once: true });
  }, 2800);
}

function bindScrollTargets() {
  document.querySelectorAll('[data-scroll-target]').forEach((button) => {
    button.addEventListener('click', () => {
      const selector = button.dataset.scrollTarget;
      const target = document.querySelector(selector);
      if (!target) return;
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });
}

function addRevealAnimations() {
  const revealItems = document.querySelectorAll('.feature-card, .panel, .role-section, .hero-copy, .auth-card, .trust-bar, .insight-strip, .stat-box');

  revealItems.forEach((item, index) => {
    item.classList.add('reveal');
    item.style.setProperty('--reveal-delay', `${Math.min(index * 70, 280)}ms`);
  });

  if (!('IntersectionObserver' in window)) {
    revealItems.forEach((item) => item.classList.add('visible'));
    return;
  }

  const observer = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      entry.target.classList.toggle('visible', entry.isIntersecting);
    });
  }, { threshold: 0.16, rootMargin: '-8% 0px -12% 0px' });

  revealItems.forEach((item) => observer.observe(item));
}

function animateCounter(element) {
  if (!element || element.dataset.animated === 'true') return;

  const target = Number(element.dataset.target || 0);
  const decimals = Number(element.dataset.decimals || 0);
  const suffix = element.dataset.suffix || '';
  const duration = 1400;
  const startTime = performance.now();

  const update = (currentTime) => {
    const progress = Math.min((currentTime - startTime) / duration, 1);
    const eased = 1 - Math.pow(1 - progress, 3);
    const value = target * eased;
    const display = `${value.toFixed(decimals)}${suffix}`;
    element.textContent = display;

    if (progress < 1) {
      requestAnimationFrame(update);
    } else {
      element.textContent = `${target.toFixed(decimals)}${suffix}`;
      element.dataset.animated = 'true';
    }
  };

  requestAnimationFrame(update);
}

function observeCounters() {
  const counters = document.querySelectorAll('[data-target]');
  const observer = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) {
        animateCounter(entry.target);
        observer.unobserve(entry.target);
      }
    });
  }, { threshold: 0.45 });

  counters.forEach((counter) => observer.observe(counter));
}

function addPointerMotion() {
  const interactiveCards = document.querySelectorAll('.auth-card, .feature-card, .panel, .stat-box, .strip-box, .match-item, .job-card, .activity-item');

  interactiveCards.forEach((card) => {
    card.addEventListener('pointermove', (event) => {
      const rect = card.getBoundingClientRect();
      const x = (event.clientX - rect.left) / rect.width;
      const y = (event.clientY - rect.top) / rect.height;
      const rotateY = (x - 0.5) * 12;
      const rotateX = (0.5 - y) * 12;
      card.style.transform = `perspective(1200px) rotateX(${rotateX}deg) rotateY(${rotateY}deg) translateY(-4px)`;
      card.style.boxShadow = `0 18px 34px rgba(0,0,0,0.22), ${(-rotateY * 2).toFixed(2)}px ${(-rotateX * 2).toFixed(2)}px 18px rgba(212,181,124,0.08)`;
    });

    card.addEventListener('pointerleave', () => {
      card.style.transform = '';
      card.style.boxShadow = '';
    });
  });

  const shell = document.querySelector('.page-shell');
  if (!shell) return;

  shell.addEventListener('pointermove', (event) => {
    const rect = shell.getBoundingClientRect();
    const px = (event.clientX - rect.left) / rect.width;
    const py = (event.clientY - rect.top) / rect.height;
    const dx = (px - 0.5) * 18;
    const dy = (py - 0.5) * 18;
    shell.style.setProperty('--mouse-x', `${dx}px`);
    shell.style.setProperty('--mouse-y', `${dy}px`);
  });
}

function addRipple(event) {
  const target = event.currentTarget;
  const ripple = document.createElement('span');
  const bounds = target.getBoundingClientRect();
  ripple.className = 'ripple';
  ripple.style.left = `${event.clientX - bounds.left}px`;
  ripple.style.top = `${event.clientY - bounds.top}px`;
  target.appendChild(ripple);
  ripple.addEventListener('animationend', () => ripple.remove(), { once: true });
}

document.querySelectorAll('button').forEach((button) => {
  button.addEventListener('click', (event) => {
    addRipple(event);
    playClickSound();
  });
});

let hoveredButton = null;
document.addEventListener('pointerover', (event) => {
  const button = event.target.closest?.('button');
  if (!button || button.disabled || button === hoveredButton) return;
  hoveredButton = button;
  playHoverSound();
});

document.addEventListener('pointerdown', () => {
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (AudioContextClass && !audioContext) audioContext = new AudioContextClass();
  if (audioContext?.state === 'suspended') audioContext.resume();
}, { once: true });

document.addEventListener('pointerout', (event) => {
  const button = event.target.closest?.('button');
  if (button && !button.contains(event.relatedTarget)) hoveredButton = null;
});

setupSoundToggle();

function switchMode(mode) {
  const isLogin = mode === 'login';
  authTitle.textContent = isLogin ? 'Sign in' : 'Create account';

  loginTab.classList.toggle('active', isLogin);
  registerTab.classList.toggle('active', !isLogin);
  loginForm.classList.toggle('hidden', !isLogin);
  registerForm.classList.toggle('hidden', isLogin);
}

function normalizeRole(role) {
  return role === 'recruiter' ? 'hr' : role;
}

function dashboardForRole(role) {
  const pages = {
    student: 'student-dashboard.html#profile',
    officer: 'officer-dashboard.html',
    hr: 'hr-dashboard.html',
  };
  return pages[normalizeRole(role)] || pages.student;
}

function pageForUser(user) {
  return user.accessStatus === 'pending' ? 'pending-access.html' : dashboardForRole(user.role);
}

function openLoginForm() {
  switchMode('login');
  window.location.hash = 'login';
  document.getElementById('login').scrollIntoView({ behavior: 'smooth', block: 'center' });
  document.getElementById('loginEmail').focus({ preventScroll: true });
}

function renderRole(role) {
  const payload = roleData[role];
  roleHeadline.textContent = payload.headline;
  roleText.textContent = payload.text;
  roleList.innerHTML = payload.items.map((item) => `<li>${item}</li>`).join('');
}

async function authenticate(endpoint, details) {
  const authResult = await authApiRequest(`/api/auth/${endpoint}`, { method: 'POST', body: details });
  const result = await authApiRequest('/api/auth/session');
  if (!result.user) throw new Error('The server did not return an authenticated session.');
  return { user: result.user, adminEmailSent: authResult.adminEmailSent === true };
}

document.querySelectorAll('.role-tab').forEach((button) => {
  button.addEventListener('click', () => {
    document.querySelectorAll('.role-tab').forEach((btn) => btn.classList.remove('active'));
    button.classList.add('active');
    renderRole(button.dataset.role);
  });
});

bindScrollTargets();
addRevealAnimations();
observeCounters();

headerCta.addEventListener('click', async () => {
  headerCta.disabled = true;
  try {
    const session = await authApiRequest('/api/auth/session');
    if (!session.user) {
      openLoginForm();
      return;
    }
    sessionStorage.setItem('placementCurrentUser', JSON.stringify(session.user));
    window.location.href = pageForUser(session.user);
  } catch (error) {
    if (error.message === 'Sign in to continue.') {
      openLoginForm();
      return;
    }
    showToast(error.message || 'Could not verify your sign-in. Please try again.');
  } finally {
    headerCta.disabled = false;
  }
});

loginTab.addEventListener('click', () => switchMode('login'));
registerTab.addEventListener('click', () => switchMode('register'));

loginForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const email = document.getElementById('loginEmail').value.trim().toLowerCase();
  const password = document.getElementById('loginPassword').value;
  const selectedRole = loginRole.value;
  const rememberMe = document.getElementById('rememberMe').checked;

  try {
    const { user } = await authenticate('login', { email, password, role: selectedRole, rememberMe });
    sessionStorage.removeItem('placementAdminEmailSent');
    sessionStorage.setItem('placementCurrentUser', JSON.stringify(user));
    window.location.href = pageForUser(user);
  } catch (error) {
    showToast(error.message || 'Could not sign in. Check that the app and database are running.');
  }
});

registerForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const name = document.getElementById('registerName').value.trim();
  const email = document.getElementById('registerEmail').value.trim().toLowerCase();
  const password = document.getElementById('registerPassword').value;
  const role = registerRole.value;

  if (!name || !email || !password) {
    showToast('Please complete all registration fields.');
    return;
  }

  try {
    const result = await authenticate('register', { name, email, password, role });
    const user = result.user;
    sessionStorage.setItem('placementCurrentUser', JSON.stringify(user));
    if (user.accessStatus === 'pending') {
      sessionStorage.setItem('placementAdminEmailSent', String(result.adminEmailSent));
    }
    window.location.href = pageForUser(user);
  } catch (error) {
    showToast(error.message || 'Could not create your account. Check that the app and database are running.');
  }
});

renderRole('student');
switchMode('login');
if (new URLSearchParams(window.location.search).get('auth') === 'required') openLoginForm();
