// The main page's decoration: a little road at the bottom with grey line-drawn cars driving
// both ways, and the opening animation where the search box, settings button and "From"
// button fly in and kick up some dirt when they land. Purely visual: hidden from screen
// readers, and turned off (cars parked, no fly-in) under "Reduce Motion".

const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---- Cars ---------------------------------------------------------------------------------
// Side views facing right, drawn in a 120×48 box. Wheels are separate so they can spin.
const wheel = (cx: number) =>
  `<g class="wheel"><circle cx="${cx}" cy="38" r="7.5"/><path d="M${cx - 7.5} 38 H${cx + 7.5} M${cx} 30.5 V45.5"/></g>`;

const CARS = {
  sedan: `<path class="body" d="M6 35 V28 Q7 24 16 23 L32 21.5 L44 12 Q48 9 56 9 H78 Q86 9 92 15 L99 21.5 L110 23.5 Q116 25 116 30 V35 Z
      M47 20.5 L55 13 H68 V20.5 Z M72 20.5 V13 H80 Q85 13 89 17 L92 20.5 Z"/>${wheel(30)}${wheel(94)}`,
  hatch: `<path class="body" d="M8 35 V27 Q9 23 18 22 L36 20 L50 10 Q54 8 62 8 H86 Q94 8 98 14 L104 22 Q110 24 110 29 V35 Z
      M52 19 L60 12 H74 V19 Z M78 19 V12 H86 Q91 12 94 15 L97 19 Z"/>${wheel(30)}${wheel(90)}`,
  truck: `<path class="body" d="M4 35 V22 H62 V8 H88 Q94 8 98 14 L104 22 L113 24 Q117 25 117 30 V35 Z
      M66 20 V12 H86 Q90 12 93 16 L96 20 Z M10 22 V27 H58 V22"/>${wheel(26)}${wheel(98)}`,
  van: `<path class="body" d="M6 35 V12 Q6 6 14 6 H84 Q92 6 97 13 L106 23 Q114 25 114 30 V35 Z
      M14 12 H34 V21 H14 Z M40 12 H62 V21 H40 Z M68 12 H84 Q88 12 91 16 L95 21 H68 Z"/>${wheel(28)}${wheel(92)}`,
};
type CarKind = keyof typeof CARS;

const carSvg = (kind: CarKind) =>
  `<svg class="car-svg" viewBox="0 0 120 48" aria-hidden="true">${CARS[kind]}</svg>`;

/** Lanes: top one drives right, bottom one drives left. Same speed within a lane keeps the gaps. */
const LANES: { dir: 'right' | 'left'; seconds: number; cars: CarKind[] }[] = [
  { dir: 'right', seconds: 15, cars: ['sedan', 'truck', 'hatch'] },
  { dir: 'left', seconds: 12, cars: ['van', 'sedan'] },
];

export function mountRoadScene(host: HTMLElement) {
  const lanes = LANES.map((lane, li) => {
    const cars = lane.cars.map((kind, i) => {
      const delay = -(lane.seconds / lane.cars.length) * i - li * 2.3;
      return `<div class="car drive-${lane.dir}" style="--dur:${lane.seconds}s;--delay:${delay.toFixed(2)}s">${carSvg(kind)}</div>`;
    }).join('');
    return `<div class="scene-lane lane-${lane.dir}">${cars}</div>`;
  }).join('');
  host.innerHTML = `<div class="scene-road">
      <div class="scene-line edge"></div><div class="scene-line center"></div><div class="scene-line edge"></div>
    </div>${lanes}`;
}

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
