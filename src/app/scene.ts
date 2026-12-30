// The main page's opening animation: the search box, settings button and "From" button fly
// in and kick up some dirt when they land. Hidden from screen readers, off under Reduce Motion.
// (The 3D highway flyover behind the page lives in flyover.ts.)

const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---- Fly-in with a little dirt ------------------------------------------------------------
const DIRT = ['#8b6b4a', '#a3835e', '#6e5237', '#b89a74', '#5c4330'];

/** A puff of dirt from the bottom corners of `el`, sprayed outwards and falling back down. */
function kickUpDirt(el: HTMLElement, layer: HTMLElement) {
  const r = el.getBoundingClientRect();
  const y = r.bottom - 2;
  for (const side of [-1, 1] as const) {
    const x0 = side < 0 ? r.left + 6 : r.right - 6;
    // a soft dust cloud
    const cloud = document.createElement('span');
    cloud.className = 'dust';
    cloud.style.left = `${x0}px`; cloud.style.top = `${y}px`;
    layer.append(cloud);
    cloud.animate(
      [{ transform: 'translate(-50%,-50%) scale(.3)', opacity: 0.55 }, { transform: `translate(calc(-50% + ${side * 26}px),-70%) scale(1.5)`, opacity: 0 }],
      { duration: 650, easing: 'cubic-bezier(.2,.7,.3,1)' },
    ).onfinish = () => cloud.remove();
    // the grains
    for (let i = 0; i < 9; i++) {
      const g = document.createElement('span');
      g.className = 'dirt';
      const size = 2.5 + Math.random() * 4;
      g.style.width = g.style.height = `${size}px`;
      g.style.background = DIRT[i % DIRT.length]!;
      g.style.left = `${x0 + (Math.random() - 0.5) * 10}px`;
      g.style.top = `${y - size / 2}px`;
      layer.append(g);
      const dx = side * (18 + Math.random() * 70);
      const up = 14 + Math.random() * 42;
      const fall = 6 + Math.random() * 18;
      g.animate(
        [
          { transform: 'translate(0,0) rotate(0deg)', opacity: 1 },
          { transform: `translate(${dx * 0.45}px,${-up}px) rotate(${side * 120}deg)`, opacity: 1, offset: 0.4 },
          { transform: `translate(${dx}px,${fall}px) rotate(${side * 260}deg)`, opacity: 0 },
        ],
        { duration: 520 + Math.random() * 300, easing: 'cubic-bezier(.25,.6,.45,1)' },
      ).onfinish = () => g.remove();
    }
  }
}

/** Fly each element in from its side; when it lands it squashes and kicks up dirt. */
export function playIntro(items: { el: HTMLElement; from: 'left' | 'right'; delay: number }[]) {
  if (reduceMotion()) return;
  const layer = document.createElement('div');
  layer.className = 'dirt-layer';
  layer.setAttribute('aria-hidden', 'true');
  document.body.append(layer);
  const FLY = 640, LAND = 0.72; // landing happens 72% of the way through the animation
  let last = 0;
  for (const { el, from, delay } of items) {
    el.classList.add('fly-in', `fly-from-${from}`);
    el.style.animationDelay = `${delay}ms`;
    el.style.animationDuration = `${FLY}ms`;
    setTimeout(() => kickUpDirt(el, layer), delay + FLY * LAND);
    el.addEventListener('animationend', () => {
      el.classList.remove('fly-in', `fly-from-${from}`);
      el.style.animationDelay = el.style.animationDuration = '';
    }, { once: true });
    last = Math.max(last, delay + FLY + 900);
  }
  setTimeout(() => layer.remove(), last);
}
