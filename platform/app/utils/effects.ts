// Feedback that isn't part of a page's markup: heart bursts, counting a
// number up, and a picture shown big. Browser only.

const BURST_COLORS = ['var(--pink)', 'var(--red)', 'var(--yellow)', 'var(--violet)', 'var(--blue)'];

const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Hearts flying out of a point (or the middle of an element). */
export function burst(at?: Element | { x: number; y: number } | null, count = 14) {
  if (reducedMotion()) return;
  let x = innerWidth / 2;
  let y = innerHeight / 2;
  if (at instanceof Element) {
    const r = at.getBoundingClientRect();
    x = r.left + r.width / 2;
    y = r.top + r.height / 2;
  } else if (at) ({ x, y } = at);
  const host = document.createElement('div');
  host.className = 'burst';
  host.setAttribute('aria-hidden', 'true');
  host.style.left = `${x}px`;
  host.style.top = `${y}px`;
  for (let i = 0; i < count; i++) {
    const angle = (Math.PI * 2 * i) / count + Math.random() * 0.5;
    const dist = 60 + Math.random() * 90;
    const s = document.createElement('span');
    s.textContent = '♥';
    s.style.setProperty('--x', `${Math.cos(angle) * dist}px`);
    s.style.setProperty('--y', `${Math.sin(angle) * dist - 30}px`);
    s.style.setProperty('--r', `${(Math.random() - 0.5) * 120}deg`);
    s.style.setProperty('--s', `${14 + Math.random() * 18}px`);
    s.style.setProperty('--c', BURST_COLORS[i % BURST_COLORS.length]!);
    host.append(s);
  }
  document.body.append(host);
  setTimeout(() => host.remove(), 1000);
}

/** Counts from one number to another, calling show(n) each frame. */
export function countTo(from: number, to: number, show: (n: number) => void, ms = 700) {
  if (from === to || reducedMotion()) {
    show(to);
    return;
  }
  const start = performance.now();
  const step = (now: number) => {
    const t = Math.min(1, (now - start) / ms);
    const eased = 1 - (1 - t) ** 3;
    show(Math.round(from + (to - from) * eased));
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/** A picture shown big over the page; a click or Escape closes it. */
export function lightbox(src: string) {
  const box = document.createElement('div');
  box.className = 'lightbox';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', 'Picture');
  const img = document.createElement('img');
  img.src = src;
  img.alt = '';
  box.append(img);
  const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
  const close = () => {
    box.remove();
    removeEventListener('keydown', onKey);
  };
  box.addEventListener('click', close);
  addEventListener('keydown', onKey);
  document.body.append(box);
}

/** Replays a CSS animation class on an element (c-nope, c-pop, bump). */
export function replay(el: Element | null | undefined, className: string) {
  if (!el) return;
  el.classList.remove(className);
  void (el as HTMLElement).offsetWidth;
  el.classList.add(className);
}
