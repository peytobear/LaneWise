// Main page backdrop: a drone flying over, under and around a 3D highway interchange.
// A six-lane highway, an overpass with four curving ramps, sign gantries, streetlights,
// trees and buildings, with traffic moving everywhere. The camera follows a looping path:
// high and wide, down along the lanes, under the bridge and the signs, up and around, and
// across the overpass. The sky and lighting match the real sun where you last were.
// Loaded on demand (Three.js is big), paused while hidden or searching, a still frame under
// Reduce Motion.
import {
  BoxGeometry, BufferGeometry, CanvasTexture, CatmullRomCurve3, Color, ConeGeometry, CylinderGeometry,
  DirectionalLight, DoubleSide, Float32BufferAttribute, Fog, HemisphereLight, InstancedMesh, Matrix4,
  Mesh, MeshBasicMaterial, MeshStandardMaterial, Object3D, PerspectiveCamera, PlaneGeometry, Scene,
  SphereGeometry, SRGBColorSpace, Vector3, WebGLRenderer, BackSide,
} from 'three';
import { skyColors, sunPosition } from './sun';

const HALF = 420; // the highway runs from z = -HALF to +HALF
const LOOP_SECONDS = 56; // one full drone loop

// ---- helpers ------------------------------------------------------------------------------
/** Deterministic random, so the scenery is the same every time. */
function rng(seed: number) { return () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646; }

/** A thick flat strip that follows a 3D curve: ramps. */
function ribbon(curve: CatmullRomCurve3, width: number, depth: number, segs: number): BufferGeometry {
  const pos: number[] = [], idx: number[] = [];
  const up = new Vector3(0, 1, 0);
  for (let i = 0; i <= segs; i++) {
    const t = i / segs, p = curve.getPointAt(t), tan = curve.getTangentAt(t);
    const side = new Vector3().crossVectors(tan, up).normalize().multiplyScalar(width / 2);
    const l = p.clone().add(side), r = p.clone().sub(side);
    pos.push(l.x, l.y, l.z, r.x, r.y, r.z, l.x, l.y - depth, l.z, r.x, r.y - depth, r.z);
  }
  for (let i = 0; i < segs; i++) {
    const a = i * 4, b = a + 4;
    idx.push(a, b, a + 1, a + 1, b, b + 1); // top
    idx.push(a + 2, a + 3, b + 2, a + 3, b + 3, b + 2); // bottom
    idx.push(a, a + 2, b, a + 2, b + 2, b); // left side
    idx.push(a + 1, b + 1, a + 3, a + 3, b + 1, b + 3); // right side
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** A green highway sign with a white border, a destination and an arrow. */
function signTexture(lines: string[], arrow: 'up' | 'upright' | 'down'): CanvasTexture {
  const c = document.createElement('canvas'); c.width = 512; c.height = 220;
  const x = c.getContext('2d')!;
  x.fillStyle = '#0b6b3a'; x.fillRect(0, 0, 512, 220);
  x.strokeStyle = '#fff'; x.lineWidth = 8; x.beginPath(); x.roundRect(10, 10, 492, 200, 18); x.stroke();
  x.fillStyle = '#fff'; x.font = 'bold 50px system-ui, sans-serif'; x.textBaseline = 'middle';
  lines.forEach((t, i) => x.fillText(t, 40, 70 + i * 70));
  // arrow on the right
  x.save(); x.translate(430, 110); x.rotate(arrow === 'up' ? 0 : arrow === 'upright' ? Math.PI / 4 : Math.PI);
  x.beginPath(); x.moveTo(0, -60); x.lineTo(34, -18); x.lineTo(12, -18); x.lineTo(12, 55); x.lineTo(-12, 55); x.lineTo(-12, -18); x.lineTo(-34, -18); x.closePath(); x.fill();
  x.restore();
  const t = new CanvasTexture(c); t.colorSpace = SRGBColorSpace; t.anisotropy = 4;
  return t;
}

// ---- the scene ----------------------------------------------------------------------------
export interface Flyover { setActive(on: boolean): void; destroy(): void; /** testing: jump to a point in the loop (0–1) */ seek(u: number): void }

export function mountFlyover(host: HTMLElement, opts: { dark: boolean; at: [number, number] | null; still: boolean }): Flyover | null {
  let renderer: WebGLRenderer;
  try {
    renderer = new WebGLRenderer({ antialias: true, powerPreference: 'low-power' });
  } catch { return null; } // no WebGL: the page simply stays plain
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.outputColorSpace = SRGBColorSpace;
  host.append(renderer.domElement);

  // Time of day from the real sun where you last were; otherwise from the app's theme.
  const sun = opts.at ? sunPosition(new Date(), opts.at[1], opts.at[0]) : null;
  const elevation = sun ? sun.elevation : opts.dark ? -20 : 35;
  const sky = skyColors(elevation, sun?.morning ?? false);
  const night = elevation < -4, dusk = elevation < 6;

  const scene = new Scene();
  const fogColor = new Color(sky.horizon).lerp(new Color(sky.sky), 0.35);
  if (night) fogColor.lerp(new Color('#3a4766'), 0.45); // a moonlit haze rather than black
  scene.background = fogColor;
  scene.fog = new Fog(fogColor, 260, 820);

  // Sky dome: top colour overhead, horizon colour at the horizon.
  const dome = new SphereGeometry(900, 32, 16);
  const top = new Color(sky.top), mid = new Color(sky.sky), hor = new Color(sky.horizon);
  const cols: number[] = [];
  const pa = dome.getAttribute('position');
  for (let i = 0; i < pa.count; i++) {
    const y = pa.getY(i) / 900;
    const c = y < 0 ? hor.clone() : y < 0.18 ? hor.clone().lerp(mid, y / 0.18) : mid.clone().lerp(top, (y - 0.18) / 0.82);
    cols.push(c.r, c.g, c.b);
  }
  dome.setAttribute('color', new Float32BufferAttribute(cols, 3));
  scene.add(new Mesh(dome, new MeshBasicMaterial({ vertexColors: true, side: BackSide, fog: false })));

  // Light
  scene.add(new HemisphereLight(new Color(sky.sky), new Color(night ? '#2a3440' : '#6b705c'), night ? 3.2 : 1.15));
  const sunLight = new DirectionalLight(new Color(dusk ? sky.horizon : '#fff6e5'), night ? 0.35 : dusk ? 1.6 : 2.2);
  const az = ((sun?.azimuth ?? 200) * Math.PI) / 180, el = (Math.max(elevation, night ? 35 : 10) * Math.PI) / 180;
  sunLight.position.set(Math.sin(az) * Math.cos(el) * 300, Math.sin(el) * 300, -Math.cos(az) * Math.cos(el) * 300);
  scene.add(sunLight);

  const mat = (c: string, extra: Partial<ConstructorParameters<typeof MeshStandardMaterial>[0]> = {}) =>
    new MeshStandardMaterial({ color: c, roughness: 0.9, metalness: 0, flatShading: true, ...extra });
  const asphalt = mat(night ? '#454c58' : '#525a66');
  const concrete = mat(night ? '#7a8089' : '#c3c7cc');
  const paint = new MeshBasicMaterial({ color: night ? '#d9dde3' : '#f4f4f0' });
  const yellow = new MeshBasicMaterial({ color: '#f2c230' });

  // Ground
  const ground = new Mesh(new PlaneGeometry(2400, 2400), mat(night ? '#2c3d31' : dusk ? '#7d8a63' : '#9db07f'));
  ground.rotation.x = -Math.PI / 2; ground.position.y = -0.05;
  scene.add(ground);

  // Highway: 6 lanes, median barrier, shoulders, dashed lane lines
  const hw = new Mesh(new BoxGeometry(32, 0.1, HALF * 2), asphalt); scene.add(hw);
  const barrier = new Mesh(new BoxGeometry(0.7, 1.1, HALF * 2), concrete); barrier.position.y = 0.55; scene.add(barrier);
  for (const x of [-14.1, 14.1]) { const l = new Mesh(new BoxGeometry(0.22, 0.02, HALF * 2), paint); l.position.set(x, 0.07, 0); scene.add(l); }
  for (const x of [-1.6, 1.6]) { const l = new Mesh(new BoxGeometry(0.22, 0.02, HALF * 2), yellow); l.position.set(x, 0.07, 0); scene.add(l); }
  const DASH = 12, dashCount = Math.floor((HALF * 2) / DASH) * 4;
  const dashes = new InstancedMesh(new BoxGeometry(0.18, 0.02, 3.2), paint, dashCount);
  const m4 = new Matrix4(); let di = 0;
  for (const x of [-9.3, -5.5, 5.5, 9.3]) for (let z = -HALF; z < HALF && di < dashCount; z += DASH) dashes.setMatrixAt(di++, m4.makeTranslation(x, 0.07, z));
  dashes.count = di; scene.add(dashes);

  // Overpass along x at z = 0, deck top at y = 7
  const DECK = 7;
  const deck = new Mesh(new BoxGeometry(HALF * 2, 1.2, 16), concrete); deck.position.set(0, DECK - 0.6, 0); scene.add(deck);
  const deckTop = new Mesh(new BoxGeometry(HALF * 2, 0.05, 14.6), asphalt); deckTop.position.set(0, DECK + 0.02, 0); scene.add(deckTop);
  for (const z of [-7.6, 7.6]) { const r = new Mesh(new BoxGeometry(HALF * 2, 0.9, 0.35), concrete); r.position.set(0, DECK + 0.45, z); scene.add(r); }
  const cl = new Mesh(new BoxGeometry(HALF * 2, 0.02, 0.2), yellow); cl.position.set(0, DECK + 0.06, 0); scene.add(cl);
  const opDashes = new InstancedMesh(new BoxGeometry(3.2, 0.02, 0.16), paint, Math.ceil((HALF * 2) / DASH) * 2);
  let oi = 0;
  for (const z of [-3.6, 3.6]) for (let x = -HALF; x < HALF; x += DASH) opDashes.setMatrixAt(oi++, m4.makeTranslation(x, DECK + 0.06, z));
  opDashes.count = oi; scene.add(opDashes);
  const pillarGeo = new CylinderGeometry(0.9, 1.1, DECK - 1.2, 10);
  const pillarXs: number[] = [];
  for (let x = 24; x < HALF; x += 38) pillarXs.push(x, -x);
  const pillars = new InstancedMesh(pillarGeo, concrete, pillarXs.length * 2);
  let pi = 0;
  for (const x of pillarXs) for (const z of [-4.5, 4.5]) pillars.setMatrixAt(pi++, m4.makeTranslation(x, (DECK - 1.2) / 2, z));
  scene.add(pillars);

  // Four ramps between the highway and the overpass (a diamond interchange)
  const ramps = [1, -1].flatMap((sx) => [1, -1].map((sz) => new CatmullRomCurve3([
    new Vector3(sx * 13.5, 0.06, sz * 100), new Vector3(sx * 19, 1.2, sz * 64), new Vector3(sx * 32, 3.8, sz * 36),
    new Vector3(sx * 50, 6.3, sz * 15), new Vector3(sx * 74, DECK + 0.02, sz * 4.5),
  ])));
  const rampPillars: Matrix4[] = [];
  for (const c of ramps) {
    scene.add(new Mesh(ribbon(c, 6, 0.9, 60), asphalt));
    for (let t = 0.3; t < 0.98; t += 0.14) { const p = c.getPointAt(t); rampPillars.push(new Matrix4().compose(new Vector3(p.x, (p.y - 0.9) / 2, p.z), new Object3D().quaternion, new Vector3(0.7, (p.y - 0.9) / (DECK - 1.2), 0.7))); }
  }
  const rp = new InstancedMesh(pillarGeo, concrete, rampPillars.length);
  rampPillars.forEach((m, i) => rp.setMatrixAt(i, m)); scene.add(rp);

  // Sign gantries with green highway signs
  const gantry = (z: number, facing: 1 | -1, signs: [string[], 'up' | 'upright' | 'down', number][]) => {
    for (const x of [-16.5, 16.5]) { const post = new Mesh(new BoxGeometry(0.5, 9, 0.5), concrete); post.position.set(x, 4.5, z); scene.add(post); }
    const beam = new Mesh(new BoxGeometry(34, 0.7, 0.7), concrete); beam.position.set(0, 9, z); scene.add(beam);
    for (const [lines, arrow, x] of signs) {
      const s = new Mesh(new PlaneGeometry(6.3, 2.7), new MeshBasicMaterial({ map: signTexture(lines, arrow), side: DoubleSide, fog: true }));
      s.position.set(x, 8.2, z + facing * 0.45); if (facing < 0) s.rotation.y = Math.PI;
      scene.add(s);
    }
  };
  // Each gantry spans the lanes its traffic uses: -z traffic on the +x side, +z on the -x side.
  gantry(-140, 1, [[['Exit 14', 'Downtown'], 'upright', 11.2], [['North', 'Lakeview'], 'up', 4.6]]);
  gantry(160, -1, [[['Exit 15', 'Airport'], 'upright', -11.2], [['South', 'Harbor'], 'up', -4.6]]);

  // Streetlights along the median
  const lightZ: number[] = []; for (let z = -HALF + 25; z < HALF; z += 50) if (Math.abs(z) > 14) lightZ.push(z);
  const poles = new InstancedMesh(new CylinderGeometry(0.14, 0.18, 10, 6), concrete, lightZ.length);
  const arms = new InstancedMesh(new BoxGeometry(7, 0.18, 0.18), concrete, lightZ.length);
  const lamps = new InstancedMesh(new BoxGeometry(1.1, 0.25, 0.5), new MeshBasicMaterial({ color: night || dusk ? '#ffe3a1' : '#e6e6e6' }), lightZ.length * 2);
  lightZ.forEach((z, i) => {
    poles.setMatrixAt(i, m4.makeTranslation(0, 5, z)); arms.setMatrixAt(i, m4.makeTranslation(0, 9.9, z));
    lamps.setMatrixAt(i * 2, m4.makeTranslation(-3.3, 9.75, z)); lamps.setMatrixAt(i * 2 + 1, m4.makeTranslation(3.3, 9.75, z));
  });
  scene.add(poles, arms, lamps);

  // Trees and buildings, kept clear of the roads
  const rand = rng(7);
  const rampPts = ramps.flatMap((c) => c.getSpacedPoints(20));
  const clear = (x: number, z: number, r: number) => Math.abs(x) > 24 + r && Math.abs(z) > 14 + r && rampPts.every((p) => Math.hypot(p.x - x, p.z - z) > 9 + r);
  const treeM: Matrix4[] = [];
  while (treeM.length < 420) {
    const x = (rand() - 0.5) * 900, z = (rand() - 0.5) * 900;
    if (!clear(x, z, 2)) continue;
    const s = 0.7 + rand() * 0.9;
    treeM.push(new Matrix4().compose(new Vector3(x, 3 * s, z), new Object3D().quaternion, new Vector3(s, s, s)));
  }
  const trees = new InstancedMesh(new ConeGeometry(2.2, 6, 7), mat(night ? '#22392a' : '#3f6b3a'), treeM.length);
  treeM.forEach((m, i) => trees.setMatrixAt(i, m)); scene.add(trees);
  const bldM: { m: Matrix4; c: Color }[] = [];
  const bldColors = night ? ['#2a313c', '#323a46', '#252b33'] : ['#d6d3cc', '#b9bfc8', '#e3ddd2', '#a9b3bf'];
  while (bldM.length < 70) {
    const x = (rand() - 0.5) * 1000, z = (rand() - 0.5) * 1000;
    if (Math.abs(x) < 110 || !clear(x, z, 14)) continue;
    const w = 14 + rand() * 22, d = 14 + rand() * 22, h = 8 + rand() * rand() * 70;
    bldM.push({ m: new Matrix4().compose(new Vector3(x, h / 2, z), new Object3D().quaternion, new Vector3(w, h, d)), c: new Color(bldColors[bldM.length % bldColors.length]) });
  }
  const blds = new InstancedMesh(new BoxGeometry(1, 1, 1), mat('#ffffff', { emissive: night ? new Color('#1a1608') : new Color('#000') }), bldM.length);
  bldM.forEach(({ m, c }, i) => { blds.setMatrixAt(i, m); blds.setColorAt(i, c); }); scene.add(blds);

  // ---- traffic ----------------------------------------------------------------------------
  type Car = { kind: 'hw'; x: number; z: number; dir: 1 | -1; v: number }
    | { kind: 'op'; x: number; z: number; dir: 1 | -1; v: number }
    | { kind: 'ramp'; c: number; t: number; v: number; up: boolean };
  const cars: Car[] = [];
  // Right-hand traffic: heading +z uses the lanes on the -x side.
  for (const [x, dir, v] of [[-3.6, 1, 30], [-7.4, 1, 26], [-11.2, 1, 22], [3.6, -1, 31], [7.4, -1, 27], [11.2, -1, 23]] as [number, 1 | -1, number][])
    for (let i = 0; i < 8; i++) cars.push({ kind: 'hw', x, z: -HALF + (i + rand() * 0.6) * (HALF * 2 / 8), dir, v: v * (0.92 + rand() * 0.16) });
  for (const [z, dir, v] of [[-5.4, -1, 18], [-1.9, -1, 15], [1.9, 1, 16], [5.4, 1, 19]] as [number, 1 | -1, number][])
    for (let i = 0; i < 5; i++) cars.push({ kind: 'op', x: -HALF + (i + rand()) * (HALF * 2 / 5), z, dir, v });
  ramps.forEach((_, c) => { for (let i = 0; i < 2; i++) cars.push({ kind: 'ramp', c, t: i / 2 + rand() * 0.2, v: 0.07, up: c % 2 === 0 }); });

  const palette = ['#e5e7eb', '#1f2937', '#9ca3af', '#2563eb', '#dc2626', '#f8fafc', '#0f766e', '#ca8a04', '#475569', '#7c3aed'];
  const body = new InstancedMesh(new BoxGeometry(1.95, 1.0, 4.5), mat('#ffffff', { roughness: 0.5, metalness: 0.2 }), cars.length);
  const cabin = new InstancedMesh(new BoxGeometry(1.7, 0.75, 2.3), mat('#1d2633', { roughness: 0.3, metalness: 0.4 }), cars.length);
  const heads = new InstancedMesh(new BoxGeometry(1.6, 0.22, 0.08), new MeshBasicMaterial({ color: night || dusk ? '#fff4cf' : '#e9eef5' }), cars.length);
  const tails = new InstancedMesh(new BoxGeometry(1.6, 0.22, 0.08), new MeshBasicMaterial({ color: '#e11d2b' }), cars.length);
  cars.forEach((_, i) => body.setColorAt(i, new Color(palette[(i * 7) % palette.length])));
  scene.add(body, cabin, heads, tails);
  const BODY = new Matrix4().makeTranslation(0, 0.75, 0), CAB = new Matrix4().makeTranslation(0, 1.6, -0.35);
  const HEAD = new Matrix4().makeTranslation(0, 0.8, 2.27), TAIL = new Matrix4().makeTranslation(0, 0.8, -2.27);
  const dummy = new Object3D(), tmp = new Matrix4(), ahead = new Vector3();

  function moveCars(dt: number) {
    cars.forEach((car, i) => {
      if (car.kind === 'ramp') {
        car.t += car.v * dt; if (car.t > 1) car.t -= 1;
        const t = car.up ? car.t : 1 - car.t;
        const c = ramps[car.c]!;
        dummy.position.copy(c.getPointAt(t));
        ahead.copy(c.getTangentAt(t)).multiplyScalar(car.up ? 1 : -1).add(dummy.position);
      } else if (car.kind === 'hw') {
        car.z += car.dir * car.v * dt; if (car.z > HALF) car.z -= HALF * 2; else if (car.z < -HALF) car.z += HALF * 2;
        dummy.position.set(car.x, 0.05, car.z); ahead.set(car.x, 0.05, car.z + car.dir);
      } else {
        car.x += car.dir * car.v * dt; if (car.x > HALF) car.x -= HALF * 2; else if (car.x < -HALF) car.x += HALF * 2;
        dummy.position.set(car.x, DECK + 0.05, car.z); ahead.set(car.x + car.dir, DECK + 0.05, car.z);
      }
      dummy.lookAt(ahead); dummy.updateMatrix();
      body.setMatrixAt(i, tmp.multiplyMatrices(dummy.matrix, BODY));
      cabin.setMatrixAt(i, tmp.multiplyMatrices(dummy.matrix, CAB));
      heads.setMatrixAt(i, tmp.multiplyMatrices(dummy.matrix, HEAD));
      tails.setMatrixAt(i, tmp.multiplyMatrices(dummy.matrix, TAIL));
    });
    for (const m of [body, cabin, heads, tails]) m.instanceMatrix.needsUpdate = true;
  }

  // ---- the drone ----------------------------------------------------------------------------
  const path = new CatmullRomCurve3([
    new Vector3(70, 52, 190), // high and wide
    new Vector3(26, 16, 110), // diving towards the highway
    new Vector3(5.5, 4.2, 48), // skimming the lanes
    new Vector3(5.2, 3.4, 0), // under the overpass
    new Vector3(5.5, 4.4, -70),
    new Vector3(4.5, 5.2, -140), // under the sign gantry
    new Vector3(-30, 20, -200), // climbing away, banking left
    new Vector3(-120, 46, -90), // orbit
    new Vector3(-110, 18, 22), // drop towards the bridge
    new Vector3(-50, 10.5, 2), // along the overpass deck
    new Vector3(20, 11, -2), // across, above the highway
    new Vector3(90, 34, -40), // up and out
    new Vector3(140, 60, 80),
  ], true, 'catmullrom', 0.5);
  const camera = new PerspectiveCamera(55, 1, 0.5, 1500);
  const center = new Vector3(0, 4, 0), look = new Vector3(), want = new Vector3();
  let time = opts.still ? LOOP_SECONDS * 0.02 : 0, first = true;

  function placeCamera(dt: number) {
    const u = (((time / LOOP_SECONDS) % 1) + 1) % 1;
    const p = path.getPointAt(u);
    camera.position.copy(p);
    // Low: look ahead along the path. High: look towards the interchange.
    want.copy(path.getPointAt((u + 0.014) % 1));
    want.lerp(center, Math.min(0.8, Math.max(0, (p.y - 7) / 30)));
    if (first) { look.copy(want); first = false; } else look.lerp(want, 1 - Math.exp(-dt * 2.5));
    camera.lookAt(look);
  }

  function resize() {
    const w = host.clientWidth, h = host.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.updateProjectionMatrix();
  }
  const ro = new ResizeObserver(() => { resize(); if (opts.still || !active) render(0); });
  ro.observe(host);
  resize();

  function render(dt: number) { moveCars(dt); placeCamera(dt); renderer.render(scene, camera); }

  let active = true, raf = 0, last = performance.now();
  const frame = (now: number) => {
    raf = requestAnimationFrame(frame);
    const dt = Math.max(0, Math.min(0.05, (now - last) / 1000)); last = now; // first rAF stamp can predate "last"
    if (!active) return;
    time += dt;
    render(dt);
  };
  if (opts.still) render(0); else raf = requestAnimationFrame(frame);

  return {
    setActive(on) { active = on; last = performance.now(); },
    seek(u) { time = u * LOOP_SECONDS; first = true; render(0); },
    destroy() {
      cancelAnimationFrame(raf); ro.disconnect();
      renderer.dispose(); renderer.domElement.remove();
    },
  };
}
