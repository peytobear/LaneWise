// Small UI motion helpers: gliding segmented pills, skeleton placeholders that hand off to
// real content, and a menu that grows out of the button that opened it. All of it respects
// "Reduce Motion" (the CSS turns the animations off; the logic still works).

// ---- Tap pill glide ---------------------------------------------------------------------
/** A radio group styled as segmented buttons: the pill slides to the chosen option. */
export function initSegmented(group: HTMLElement) {
  const place = (animate: boolean) => {
    const checked = group.querySelector<HTMLInputElement>('input:checked');
    const label = checked?.closest('label');
    if (!label) { group.style.setProperty('--pill-w', '0px'); return; }
    if (!animate) group.classList.add('no-glide');
    group.style.setProperty('--pill-x', `${label.offsetLeft}px`);
    group.style.setProperty('--pill-w', `${label.offsetWidth}px`);
    if (!animate) requestAnimationFrame(() => group.classList.remove('no-glide'));
  };
  group.addEventListener('change', () => place(true));
  new ResizeObserver(() => place(false)).observe(group);
  place(false);
  return { refresh: () => place(false) };
}

// ---- Skeleton handoff -------------------------------------------------------------------
export type SkeletonKind = 'row' | 'card' | 'line';

/** Fill `el` with shimmering placeholders while its content loads. */
export function showSkeleton(el: HTMLElement, kind: SkeletonKind, count: number) {
  el.dataset.skeleton = '1';
  el.setAttribute('aria-busy', 'true');
  const one = kind === 'card'
    ? '<li class="skel-card"><span class="skel skel-w30 skel-h22"></span><span class="skel skel-w60"></span><span class="skel skel-w45"></span></li>'
    : kind === 'row'
      ? '<li class="skel-row"><span class="skel skel-w55"></span><span class="skel skel-w80 skel-sub"></span></li>'
      : '<div class="skel-line"><span class="skel skel-w90"></span></div>';
  el.innerHTML = Array.from({ length: count }, () => one).join('');
}

/**
 * Call right after real content was rendered into `el`. If it was showing a skeleton, the new
 * items fade and rise in, one after another, so the placeholder hands off instead of popping.
 */
export function handoff(el: HTMLElement) {
  el.removeAttribute('aria-busy');
  if (!el.dataset.skeleton) return;
  delete el.dataset.skeleton;
  [...el.children].forEach((c, i) => {
    const h = c as HTMLElement;
    h.style.setProperty('--i', String(Math.min(i, 8)));
    h.classList.add('handoff-in');
    h.addEventListener('animationend', () => h.classList.remove('handoff-in'), { once: true });
  });
}

// ---- Origin-aware menu ------------------------------------------------------------------
export interface MenuItem { label: string; action: () => void; danger?: boolean }

let openMenuEl: HTMLElement | null = null;
let closeOpenMenu: (() => void) | null = null;

/**
 * A small menu anchored to `anchor`. It opens below the button (or above when there isn't
 * room), aligned to whichever side of the screen the button is on, and grows out of the
 * button itself, so it's clear what it belongs to.
 */
export function openMenu(anchor: HTMLElement, items: MenuItem[]) {
  closeOpenMenu?.();
  const menu = document.createElement('div');
  menu.className = 'menu';
  menu.setAttribute('role', 'menu');
  for (const it of items) {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('role', 'menuitem');
    b.className = it.danger ? 'menu-item danger-text' : 'menu-item';
    b.textContent = it.label;
    b.addEventListener('click', () => { close(); it.action(); });
    menu.append(b);
  }
  document.body.append(menu);

  const a = anchor.getBoundingClientRect();
  // Untransformed size: the menu starts scaled down, so getBoundingClientRect() would be too small.
  const m = { width: menu.offsetWidth, height: menu.offsetHeight };
  const vw = window.innerWidth, vh = window.innerHeight, gap = 6, pad = 8;
  const below = a.bottom + gap + m.height <= vh - pad || a.top - gap - m.height < pad;
  const alignRight = a.left + a.width / 2 > vw / 2;
  const left = Math.min(Math.max(pad, alignRight ? a.right - m.width : a.left), vw - m.width - pad);
  const top = below ? a.bottom + gap : a.top - gap - m.height;
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
  // Grow from the point of the menu nearest the button's centre.
  const ox = Math.min(Math.max(a.left + a.width / 2 - left, 0), m.width);
  menu.style.transformOrigin = `${ox}px ${below ? 0 : m.height}px`;
  menu.classList.add(below ? 'from-top' : 'from-bottom');
  requestAnimationFrame(() => menu.classList.add('open'));

  anchor.setAttribute('aria-expanded', 'true');
  const onDown = (e: PointerEvent) => { if (!menu.contains(e.target as Node) && e.target !== anchor) close(); };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') { close(); anchor.focus(); }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const bs = [...menu.querySelectorAll<HTMLButtonElement>('button')];
      const i = bs.indexOf(document.activeElement as HTMLButtonElement);
      bs[(i + (e.key === 'ArrowDown' ? 1 : bs.length - 1)) % bs.length]?.focus();
      e.preventDefault();
    }
  };
  const close = () => {
    if (openMenuEl !== menu) return;
    openMenuEl = null; closeOpenMenu = null;
    anchor.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', onDown, true);
    document.removeEventListener('keydown', onKey);
    window.removeEventListener('resize', close);
    menu.classList.remove('open');
    menu.classList.add('closing');
    const done = () => menu.remove();
    menu.addEventListener('transitionend', done, { once: true });
    setTimeout(done, 250); // in case transitions are off (Reduce Motion)
  };
  setTimeout(() => {
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', close);
  });
  openMenuEl = menu;
  closeOpenMenu = close;
  menu.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
}

/** Close the open menu, if any (e.g. when the screen changes). */
export function closeMenus() { closeOpenMenu?.(); }
