let placementAudioContext;
let placementSoundEnabled = localStorage.getItem('placementSoundEnabled') !== 'false';

function ensurePlacementAudio() {
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) return null;
  placementAudioContext ||= new AudioContextClass();
  if (placementAudioContext.state === 'suspended') placementAudioContext.resume();
  return placementAudioContext;
}

function playPlacementTone(startFrequency, endFrequency, volume, duration) {
  if (!placementSoundEnabled) return;
  const audioContext = ensurePlacementAudio();
  if (!audioContext) return;
  const now = audioContext.currentTime;
  const oscillator = audioContext.createOscillator();
  const gain = audioContext.createGain();
  oscillator.type = 'sine';
  oscillator.frequency.setValueAtTime(startFrequency, now);
  oscillator.frequency.exponentialRampToValueAtTime(endFrequency, now + duration * 0.75);
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(volume, now + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
  oscillator.connect(gain);
  gain.connect(audioContext.destination);
  oscillator.start(now);
  oscillator.stop(now + duration);
}

function playPlacementClickSound() {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  playPlacementTone(520, 760, 0.1, 0.13);
}

function playPlacementHoverSound() {
  playPlacementTone(680, 820, 0.075, 0.08);
}

function getPlacementSoundTarget(element) {
  return element.closest?.('button, a, input, select, textarea, [role="button"]');
}

function updatePlacementSoundToggle(button) {
  button.textContent = placementSoundEnabled ? 'Sound on' : 'Sound off';
  button.setAttribute('aria-pressed', String(placementSoundEnabled));
  button.setAttribute('aria-label', placementSoundEnabled ? 'Turn sound effects off' : 'Turn sound effects on');
  button.classList.toggle('is-muted', !placementSoundEnabled);
}

function setupPlacementSound() {
  const soundToggle = document.createElement('button');
  soundToggle.id = 'soundToggle';
  soundToggle.className = 'sound-toggle';
  soundToggle.type = 'button';
  updatePlacementSoundToggle(soundToggle);
  soundToggle.addEventListener('click', () => {
    placementSoundEnabled = !placementSoundEnabled;
    localStorage.setItem('placementSoundEnabled', String(placementSoundEnabled));
    updatePlacementSoundToggle(soundToggle);
  });
  document.body.appendChild(soundToggle);

  let hoveredTarget = null;
  document.addEventListener('pointerover', (event) => {
    const target = getPlacementSoundTarget(event.target);
    if (!target || target.disabled || target === hoveredTarget) return;
    hoveredTarget = target;
    playPlacementHoverSound();
  });
  document.addEventListener('pointerout', (event) => {
    const target = getPlacementSoundTarget(event.target);
    if (target && !target.contains(event.relatedTarget)) hoveredTarget = null;
  });
  document.addEventListener('click', (event) => {
    const target = getPlacementSoundTarget(event.target);
    if (target && !target.disabled) playPlacementClickSound();
  });
  document.addEventListener('pointerdown', ensurePlacementAudio, { once: true });
}

setupPlacementSound();
