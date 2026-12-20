type PullToRefreshOptions = {
  canStart?: () => boolean;
  confirmRefresh?: () => boolean;
  label?: (phase: 'pull' | 'release') => string;
};

export function installPullToRefresh(options: PullToRefreshOptions = {}) {
  if (!window.matchMedia('(display-mode: standalone)').matches && !(navigator as Navigator & { standalone?: boolean }).standalone) return;

  const root = document.documentElement;
  root.classList.add('standalone-refresh');
  const indicator = document.createElement('div');
  indicator.className = 'pull-to-refresh';
  indicator.setAttribute('role', 'status');
  indicator.hidden = true;
  document.body.append(indicator);

  const threshold = 80;
  let start: { x: number; y: number } | undefined;
  let armed = false;

  function reset() {
    start = undefined;
    armed = false;
    indicator.hidden = true;
    indicator.textContent = '';
  }

  function canPull() {
    return window.scrollY <= 0 && !document.querySelector('dialog[open], [aria-modal="true"]')
      && (options.canStart?.() ?? true);
  }

  document.addEventListener('touchstart', (event) => {
    reset();
    if (event.touches.length !== 1 || !canPull()) return;
    const target = event.target;
    if (target instanceof Element && target.closest('input, select, textarea, [contenteditable], [role="slider"]')) return;

    // Leave gestures inside independent scrolling regions to those regions.
    for (let node = target instanceof Element ? target : null; node && node !== document.body && node !== root; node = node.parentElement) {
      if (node.scrollHeight > node.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(node).overflowY)) return;
    }

    const touch = event.touches[0];
    start = { x: touch.clientX, y: touch.clientY };
  }, { passive: true });

  document.addEventListener('touchmove', (event) => {
    if (!start) return;
    if (event.touches.length !== 1 || !canPull() || event.defaultPrevented || !event.cancelable) {
      reset();
      return;
    }

    const touch = event.touches[0];
    const distance = touch.clientY - start.y;
    const sideways = Math.abs(touch.clientX - start.x);
    if (distance < -8 || (sideways > 8 && sideways >= distance)) {
      reset();
      return;
    }

    armed = distance >= threshold;
    if (distance <= 0) {
      indicator.hidden = true;
      return;
    }

    event.preventDefault();
    if (distance < 12 && indicator.hidden) return;
    const label = armed ? (options.label?.('release') ?? 'Release to refresh')
      : (options.label?.('pull') ?? 'Pull to refresh');
    if (indicator.textContent !== label) indicator.textContent = label;
    indicator.hidden = false;
  }, { passive: false });

  document.addEventListener('touchend', (event) => {
    const shouldRefresh = armed && event.touches.length === 0 && canPull();
    reset();
    if (shouldRefresh && (options.confirmRefresh?.() ?? true)) {
      window.location.reload();
    }
  }, { passive: true });

  document.addEventListener('touchcancel', reset, { passive: true });
}
